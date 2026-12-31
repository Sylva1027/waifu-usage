"""Joint, whole-library factorization with one global rest coordinate frame.
Input is MDD aligned at object level, including the shading normals. The pilot
fits a subset. Only a validated all-channel reconstruction can be shipped.
"""
from glm_source import *
import math, hashlib
from concurrent.futures import as_completed
from collections import Counter,defaultdict

def setup(tags,recipe,ratio):
    global config,takes,work,total,table,reference,scale
    scale=ratio
    M=metadata()
    config={key:M[key]['frames']for key in tags}
    total=sum(config.values())
    takes=[(sample(key,n),n)for key,n in config.items()]
    work=dest/recipe
    work.mkdir(exist_ok=True)
    table=[0,*np.cumsum(list(config.values())).tolist()]
    reference=np.fromfile(root/'study15/work/seated-fit/base.bin','<i2').reshape(-1,6)
    assert len(reference)==npoints
def stas(x):
    a=x.reshape(-1,3)
    d=np.einsum('ij,ij->i',a,a)
    return [math.sqrt(float(d.max())),math.sqrt(float(d.mean(dtype='f8')))]
def eigvec(x,thresh,rng,step):
    t,m=x.shape
    d=min(t,m)
    # Form a low-rank sample in the smaller dimension, then project all
    # frames onto it. A second pass checks energy including the unseen part.
    if d<=140:
        if t>m:
            s,V=np.linalg.eigh((x.T@x).astype('f8'))
            return s[::-1].clip(min=0),V.T[::-1].astype('f4')
        s,U=np.linalg.eigh((x@x.T).astype('f8'))
        V=U.T[::-1].astype('f4')@x
        return s[::-1].clip(min=0),V/(np.linalg.norm(V,axis=1,keepdims=True)+1.e-12)
    # Randomized thin SVD with one power iteration, time samples as rows.
    # Work in the spatial range. Precision is judged on the actual residual.
    k=min(d,step)
    R=rng.standard_normal((k,t),dtype='f4')
    Y=R@x
    Q,_=np.linalg.qr(Y.T,mode='reduced')
    Z=x@Q
    A,_=np.linalg.qr(Z,mode='reduced')
    V=A.T@x
    s,U=np.linalg.eigh((V@V.T).astype('f8'))
    modes=U.T[::-1].astype('f4')@V
    return s[::-1].clip(min=0),modes/(np.linalg.norm(modes,axis=1,keepdims=True)+1.e-12)
def decompose(x,eps,limit,rng):
    t,m=x.shape
    thresh=eps*eps*t*(m//3)
    atoms=[];coeff=[]
    for stage in range(5):
        energy=float(np.einsum('ij,ij->',x,x,dtype='f8'))
        # A low average can conceal an entire badly fitting frame. For rare
        # errors learn a spatial correction from the affected frames only.
        if energy<thresh*.89:
            amps=x.reshape(t,-1,3)
            norm=np.einsum('ijk,ijk->ij',amps,amps)
            counts=np.count_nonzero(norm>limit*limit,axis=1)
            sel=(counts>0)|(norm.mean(1)>eps*eps*3.3)
            if counts.sum()<max(8,m*t*2e-6) and not np.any(norm.mean(1)>eps*eps*3.3):break
            y=x[sel]
            if not len(y):break
            s,V=eigvec(y,thresh,rng,12)
            target=float(np.einsum('ij,ij->',y,y,dtype='f8'))*.43
            rank=min(len(s),1+int(np.searchsorted(np.cumsum(s),target)))
        else:
            s,V=eigvec(x,thresh,rng,min(96,16*2**stage))
            rank=min(len(s),1+int(np.searchsorted(np.cumsum(s),energy-thresh*.53)))
        V=V[:rank]
        # The cost of a coefficient is the visible displacement it produces
        # over this whole object. Equalize expected variance across columns.
        v=x@V.T
        amount=np.linalg.norm(v,axis=0)/np.float32(math.sqrt(t))
        peak=abs(v).max(0)
        cap=np.maximum(amount,peak*.27)
        width=np.maximum(abs(V).max(1)/511,eps*(.69**stage)*.94/math.sqrt(rank)/np.maximum(cap,1e-8))
        z=np.rint(V/width[:,None]).astype('i2')
        good=abs(z).max(1)>0
        if not np.any(good):break
        z=z[good]
        v=v[:,good]*width[good]
        atoms.append(z)
        coeff.append(v)
        x-=v@z.astype('f4')
    if atoms:
        basis=np.vstack(atoms)
        c=np.hstack(coeff)
    else:
        basis=np.empty((0,m),'i2')
        c=np.empty((t,0),'f4')
    # Patches carry only the few positions or normals the projection missed.
    # Store the three residual components on the outlier grid.
    q=x.reshape(-1,3)
    hit=np.flatnonzero(np.einsum('ij,ij->i',q,q)>limit*limit)
    gain=max(eps*.4,float(abs(q[hit]).max(initial=0))/511)
    correction=np.rint(q[hit]/gain).astype('i2')
    q[hit]-=correction.astype('f4')*gain
    err=stas(x)
    return basis,c,hit.astype('i4'),correction,gain,err
def load(j):
    xyz=blocks[j]['n']
    rt=np.empty((total,3,4),'f4')
    pos=np.empty((total,xyz,3),'f4')
    norm=np.empty_like(pos)
    for t0,(x,n) in zip(table,takes):
        rt[t0:t0+n],pos[t0:t0+n],norm[t0:t0+n]=channel(x,n,j)
    return rt,pos,norm
def solve(j):
    path=work/f'{j}.npz'
    if path.exists():
        with np.load(path)as f:return json.loads(str(f['report']))
    b=blocks[j];n=b['n']
    rt,pos,norm=load(j)
    rng=np.random.default_rng(267+int(j))
    base=reference[ids[j]:ids[j+1]]
    start=time.monotonic()
    info=dict(j=int(j),n=n,name=b['name'],group=b['g'],results=[])
    data=dict(R=rt,base=base)
    face=b['name'].startswith('F2.')
    for i,(x,rest,eps,limit)in enumerate([
            (pos,base[:,:3]/np.float32(4096),.00038 if face else .0013,.00155 if face else .006),
            (norm,base[:,3:]/np.float32(32767),.015,.086)]):
        x-=rest
        eps*=scale;limit*=scale
        a=x.reshape(total,-1)
        u,c,hit,patch,gain,err=decompose(a,eps,limit,rng)
        r=len(u)
        info['results'].append(dict(rank=r,n=r*n,hits=len(hit),weight=gain,peak=err[0],rms=err[1],eps=eps,limit=limit))
        for k,v in dict(mode=u,c=c,hit=hit,patch=patch).items():data[k+str(i)]=v
    info['time']=round(time.monotonic()-start,4)
    temp=path.with_suffix('.tmp')
    with open(temp,'wb')as f:np.savez(f,report=json.dumps(info),**data)
    temp.replace(path)
    return info
def summarize(rows):
    cats=defaultdict(list)
    for x in rows:
        a,b=x['results']
        n=x['n']
        label=x['name'].split('.')[0]if x['name'].startswith(('Parts','F2','B310'))else x['group']
        item=[n,a['n'],b['n'],a['rank'],b['rank'],a['hits'],b['hits'],int(a['rms']>a['eps']),int(b['rms']>b['eps'])]
        for k in [label,'total']:cats[k].append(item)
    for k,v in cats.items():print(k,len(v),*np.sum(v,axis=0))
    for i in [0,1]:
        print('worst',i,sorted([(x['results'][i]['rank'],x['j'])for x in rows],reverse=True)[:6])
def execute(recipe,jobs,selector='all',ratio=1):
    work=dest/recipe
    work.mkdir(exist_ok=True)
    keys=[k for k in home if cache_path(k).exists()]
    assert len(keys)==len(home) or recipe.startswith('pilot')
    conf=dict(tags=keys,ratio=ratio)
    if (work/'conf.json').exists():
        old=read(work/'conf.json')
        if recipe.startswith('pilot'):keys=old['tags'];conf['tags']=keys
        assert old==conf
    else:save(work/'conf.json',conf)
    if selector=='scout':
        examples={0,1,28,110,150,180,241,300,388,408,430,440,450,461,480,490,521,550,604,630,698,716,724,747,800,865,910}
        for g in sorted({b['g']for b in blocks}):
            examples.add(max((i for i,b in enumerate(blocks)if b['g']==g),key=lambda i:blocks[i]['n']))
        tests=sorted(examples)
    elif selector=='all':tests=list(range(len(blocks)))
    else:tests=[int(j)for j in selector.split(',')]
    print(recipe,len(keys),len(tests),flush=True)
    start=time.monotonic()
    with ProcessPoolExecutor(max_workers=jobs,initializer=setup,initargs=(keys,recipe,ratio))as pool:
        rows=[]
        for i,row in enumerate(pool.map(solve,tests)):
            rows.append(row)
            if i%50==9:print(i+1,round(time.monotonic()-start,2),flush=True)
    print('complete',recipe,len(rows),round(time.monotonic()-start,2))
    save(work/(selector+'-stats.json'),rows)
    summarize(rows)
if __name__=='__main__':execute(sys.argv[1],int(sys.argv[2]),*sys.argv[3:4],ratio=float(sys.argv[4])if len(sys.argv)>4 else 1)
