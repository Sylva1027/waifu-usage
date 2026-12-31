"""Assemble a source-rig player for the Gemini G production. No evaluated vertex cache."""
from corpus import OUT,T,PLAN,read,save,TEST
from skin import D,data,prepare
from boundaries import CUTS
import lap as lap_support
from packet import Packet,quant
from collections import defaultdict
from pathlib import Path
import time, numpy as np, sys, os, hashlib, json
from functools import lru_cache

TAKES=list(dict.fromkeys(row['take'] for row in PLAN.values()))
L=T/'gemlook18'
GR=OUT/'graph'
@lru_cache(None)
def meta(t):return read(D/(t+'.json'))
@lru_cache(None)
def graph(t):return read(GR/(t+'.json'))

def programs():
    # Group by topology of the expression, then turn only varying literals into uniforms.
    # No artist-supplied source code is evaluated in the player.
    buckets=defaultdict(list)
    for t in TAKES:
        for k,g in graph(t)['graphs'].items():
            sig=(tuple(tuple(r) if r[0] not in ('constant','track') else ('param',) for r in g['nodes']),tuple(g['out']))
            buckets[sig].append((t,k,g))
    outputs=[]
    bindings=defaultdict(dict)
    uniform=0
    for (sig,xyz),rows in buckets.items():
        for t,k,g in rows:bindings[t][k]=[len(outputs),[]]
        nodes=[]
        for i,expr in enumerate(sig):
            if expr[0]!='param':
                nodes.append(expr);continue
            v=[g['nodes'][i] for _,_,g in rows]
            if all(d[0]=='constant' and d[1]==v[0][1] for d in v):
                nodes.append(v[0]);continue
            for d,(t,k,g) in zip(v,rows):
                bindings[t][k][1].append([uniform,d])
            nodes.append(['param',uniform])
            uniform+=1
        outputs.append(dict(nodes=nodes,xyz=xyz))
    # A single shader dispatches several independent graph variants. Retain the
    # modifier order from every mesh, including floor contact before seat shaping.
    from graphlib import TopologicalSorter
    deps=TopologicalSorter()
    for i in range(len(outputs)):deps.add(i)
    for t in TAKES:
        for stack in graph(t)['stacks'].values():
            ids=[bindings[t][k][0] for k in stack if k in bindings[t]]
            for a,b in zip(ids,ids[1:]):deps.add(b,a)
    order=list(deps.static_order())
    for entries in bindings.values():
        for info in entries.values():info[0]=order.index(info[0])
    return [outputs[i] for i in order],bindings,uniform

def rig(path,modern=False):
    order={}
    labels=[]
    for t in ['stride',*TAKES]:
        m=meta(t)
        for o in m['objects']:
            name=o['name']
            if name in order:
                prior=order[name]
                for k in ('count','mode','groups','weight','file'):assert prior.get(k)==o.get(k)
                if o.get('base')!=prior.get('base'):
                    assert name=='Cranium' and np.abs(data(o['base'])-data(prior['base'])).max()<.00005
            else:
                order[name]=o
                labels.append(name)
    pack=Packet()
    objects=[];vertices=[];weights=[];tail=0;count=0
    for name,o in order.items():
        n=o['count']
        if o['mode']=='tail':
            objects.append([count,n,0,0,0,1,3,[],tail])
            vertices.append(np.zeros((n,3),'i2'))
            weights.append(np.zeros((n,2),'u2'))
            tail+=n
        else:
            x=data(o['base']).reshape(-1,3).astype('f8')
            w=data(o['weight']).reshape(n,-1).astype('f8')
            w/=w.sum(1,keepdims=True)
            v=np.zeros((n,2),'u2')
            v[:,0]=quant(w[:,0],65535,'u2')
            if w.shape[1]>1:
                v[:,1]=np.minimum(65535-v[:,0],quant(w[:,1],65535,'u2'))
            # Preserve the original influence order for the DQ sign convention.
            kind=0 if w.shape[1]==1 else 1 if o['mode']=='linear' else 2
            centre=np.rint((x.min(0)+x.max(0))*8)/16
            scale=min(16384,2**int(np.floor(np.log2(32766./max(.01,float(abs(x-centre).max()))))))
            objects.append([count,n,*centre.tolist(),1/scale,kind,o['groups'],-1])
            vertices.append(quant(x-centre,scale))
            weights.append(v)
        count+=n
    assert tail==23840
    pack.add('p',np.concatenate(vertices),3)
    pack.add('w',np.concatenate(weights),2)
    ops,bindings,num=programs()
    scales=np.linalg.norm(np.load(D/'stride.npz')['bones'][0,:,:,0],axis=1)
    scales=np.round(np.r_[1.,scales.astype('f8')],5)
    extra={}
    if modern:
        from local import pivots
        P,C=pivots('stride')
        for t in TAKES:
            a,c=pivots(t)
            assert np.array_equal(a,P) and np.array_equal(c,C)
        extra.update(parents=P.tolist(),pivot=C.tolist(),lap=lap_support.template_data(pack,labels))
    pack.finish(path/'rig.bin',labels=labels,objects=objects,bones=meta('stride')['bones'],n=count,
                scales=scales.tolist(),ops=ops,uniforms=num,**extra)
    return {name:i for i,name in enumerate(labels)},objects,bindings,scales

class ShapeBank(dict):
    """Assign a stable ID on first use. Archive imports override the lookup."""
    def __missing__(self,k):
        i=len(self)
        self[k]=i
        return i

def motion(t,ids,objects,binding,scales,path,shape_bank,rank,mode):
    m=meta(t)
    g=graph(t)
    bend=np.load(GR/(t+'.npz'))
    pack=Packet()
    modern=mode not in ('hi','eco')
    extra_meta={}
    if modern:
        from splines import Spline
        spline=Spline(t,pack)
        extra_meta.update(moving=spline.joints(mode=='arc'),spline=spline.params)
    source=np.load(D/(t+'.npz'))
    times=source['times']
    keys=np.where(times%5==0)[0]
    frames=times[keys]//5
    mid=np.load(D/(t+'.mid.npz'))
    where=np.searchsorted(times[keys],mid['times'].astype('i4')-2)
    assert np.array_equal(where,np.where(np.diff(frames)==1)[0])
    n=len(frames)
    lo,hi=frames.min(),frames.max()
    assert n<=hi-lo+1
    def motion_channels(s,ix):
        A,q,tr,sc=prepare(s['bones'][ix])
        assert np.max(abs(sc[...,0]-scales))<.00001
        # Same hemisphere along time. World pose of each deforming bone, not its Euler channels.
        q=q[:,1:]
        q[1:]*=np.cumprod(np.where((q[1:]*q[:-1]).sum(-1,keepdims=True)<0,-1.,1.),axis=0)
        return q,tr[:,1:],s['values'][ix],s['camera'][ix],s['delta'][ix]
    q,p,val,cam,dt=motion_channels(source,keys)
    qm,pm,vm,cm,dm=motion_channels(mid,slice(None))
    # Sparse interpolation corrections. The player uses the same local time in either direction.
    qm*=np.where((qm*q[where]).sum(-1,keepdims=True)<0,-1.,1.)
    parts=spline.fields('values') if modern else [val,vm]
    expr=np.concatenate([v for v in parts if v is not None],axis=0)
    used={}
    dense=[]
    nodes=[];changes=[]
    bend_list=[]
    stream=0; extra=0; blend_scale=32760
    for o in m['objects']:
        name=o['name'];i=ids[name]
        events=[];fields=[];affects_lids=False
        for j,h,label in o.get('shapes',[]):
            series=quant(expr[:,j],blend_scale)
            blink=' open ' in label and label.startswith(('P0 ','P12 '))
            close=blink and ' open 0.0 ' in label
            if not np.any(series) and not close:continue
            key=series.tobytes()
            if key not in used:
                used[key]=len(dense)
                dense.append(series)
            events.append([shape_bank[h],used[key],int(close) if blink else -1])
            affects_lids|=blink
        for stage in g['stacks'].get(name,[]):
            if stage in binding:fields.append(binding[stage][0])
            else:
                assert stage=='G · Bent knee support'
                if modern:
                    if 'lap' not in extra_meta:extra_meta['lap']=lap_support.curve(t)
                    continue
                pairs=[]
                for key in bend.files:
                    if key.startswith(name+'#'):
                        f=int(key.split('#')[-1])
                        if f<lo-1 or f>hi+1:continue
                        x=bend[key]
                        assert len(x)==o['count']
                        span=np.flatnonzero(np.max(np.abs(x),axis=1)>1/65536)
                        if len(span):
                            a=int(span[0]);b=int(span[-1]+1)
                            pack.add('b'+str(len(bend_list)),quant(x[a:b],16384),3)
                            pairs.append([f,len(bend_list),a,b])
                            bend_list.append([i,f])
                if pairs:
                    extra+=o['count']
                    nodes.append([i,pairs])
        if events:stream+=o['count']
        if events or fields:dense_item=[i,events,fields]
        else:continue
        # Keep only material-space morphs here. World corrections run after contact.
        changes.append(dense_item)
    params=[]
    slots=bend['slots']
    knots=np.load(GR/(t+'.knots.npy')) if modern and len(slots) else None
    for j,rows in binding.values():
        for slot,(kind,x) in rows:
            if kind=='constant':params.append([slot,x])
            else:
                r=pack.add('s'+str(slot),slots[x,keys].astype('f4'),1,0)
                if modern:pack.add('k'+r,knots[x],1,0)
                params.append([slot,r])
    def encode(key,y,z,scale,limit,kind='i2'):
        x=y.reshape(n,-1)
        inter=z.reshape(len(z),-1)
        out=quant(x,scale,kind)
        cols=out.shape[1]
        pack.add(key,out,cols,2)
        if limit is None:return
        d=np.zeros((n,cols),'f4')
        d[where]=inter-(x[where]+x[where+1])*.5
        d[np.abs(d)<limit]=0
        if not np.any(d):return
        maxscale=min(scale,int(32766/np.max(np.abs(d))))
        pack.add(key+'c',quant(d,maxscale),cols,1)
        corrections[key]=maxscale
    corrections={}
    shape_weights=np.stack(dense,axis=1).astype('f4')/blend_scale
    if modern:
        levels=np.split(shape_weights,np.cumsum([len(v) for v in parts if v is not None]))
        spline.add('m',levels[:3]+[levels[3] if levels[3].size else None],blend_scale,.00012)
        spline.add('camera',spline.fields('camera'),65536,.000035)
        spline.add('offset',spline.fields('delta'),65536,.000030)
    else:
        multiplier={'hi':1,'eco':4}[mode]
        encode('q',q,qm,32760,.000026*multiplier)
        encode('t',p,pm,16384,.00009*multiplier,'i4')
        encode('m',shape_weights[:n],shape_weights[n:],blend_scale,.00038*multiplier)
        encode('camera',cam,cm,65536,.00007*multiplier,'i4')
        encode('offset',dt,dm,32768,.00012*multiplier,'i4')
    tail=np.load(OUT/'tail'/f'{t}.{rank}.npz')
    assert np.array_equal(frames,tail['frames'])
    w=tail['w']*32767
    # Common absolute contribution step. Only the largest samples need >16 bits.
    quant_tail=32768 if mode=='arc' else 16384 if mode!='eco' else 8192
    pack.add('coef',quant(w,quant_tail,'i4'),rank*3,2)
    pack.add('origin',quant(tail['centre'],16384,'i4'),3,2)
    pack.finish(path/(t+'.pose.bin'),take=t,frames=frames.tolist(),cols=len(dense),changes=changes,
        params=params,post=nodes,stream=stream,world=extra,corrections=corrections,tailScale=quant_tail,**extra_meta)
    return dict(n=n,shape=len(dense),stream=stream,world=extra)

def geometry(ids,objects,path,lines=None,reference_only=False):
    # Authored per-segment quad triangulations and the original material parameters.
    from shutil import copyfile
    V=L/'web'
    common=Packet()
    common.add('paint',np.fromfile(V/'shared.paint','u1'),1,0)
    from surface import Surface
    surface=Surface(L/'cache') if lines else None
    if not surface:common.add('tris',np.fromfile(V/'shared.indices','u1'),1,0)
    curves=OUT/(lines or 'lines')
    pig=read(V/'pigments.json')
    packs={}
    extra_colors=set()
    for tag,b in PLAN.items():
        m=read(V/(tag+'.mesh.json'))
        extra_colors.update(tuple(rgb)for _,_,rgb in m.get('ranges',[]) if isinstance(rgb,list))
        for label,color in m.get('flat',{}).items():
            if label.startswith('Spun ink '):
                assert pig['constants'].setdefault(label,color)==color
        t=b['take']
        z=meta(t)
        rr=[]
        for o in z['objects']:
            to,n=objects[ids[o['name']]][:2]; src=o['start']
            if rr and to==rr[-1][1]+rr[-1][2] and src==rr[-1][0]+rr[-1][2]:
                rr[-1][2]+=n
            else:rr.append([src,to,n])
        patch=V/(tag+'.indices')
        body={key:m[key] for key in ('batches','segments','flat','ranges','patch','vertices','triangles') if key in m}
        body['mapping']=rr
        sig=hashlib.sha256(patch.read_bytes()+json.dumps(body,sort_keys=True).encode()).hexdigest()
        if sig not in packs:
            packs[sig]=len(packs)
            out=Packet()
            if surface:body=surface.emit(tag,out,body)
            else:out.add('patch',np.fromfile(patch,'u1'),1,0)
            out.finish(path/('mesh'+str(packs[sig])+'.bin'),**body)
        b['mesh']=packs[sig]
        if not reference_only:copyfile(curves/(tag+'.bin'),path/(tag+'.ink.bin'))
    if surface:surface.finish(common)
    assert len(extra_colors)==1
    common.finish(path/'materials.bin',pigments=pig,extra=next(iter(extra_colors)))
    if not reference_only:copyfile(curves/'face.bin',path/'face.bin')
    save(path/'schedule.json',dict(segments=PLAN,cuts=CUTS,**read(V/'home.json')))
    print('mesh variants',len(packs))
def build(mode):
    path=OUT/('raw-'+mode)
    path.mkdir(exist_ok=True)
    if mode=='reference':
        # Independent, original triangle streams for verify-static.mjs. No need
        # to rebuild a historical pose codec or a second facial dictionary.
        from retune import compact
        ids,objects,*_=rig(path,True)
        geometry(ids,objects,path,reference_only=True)
        folded=OUT/'raw-duplicate'
        folded.mkdir(exist_ok=True)
        compact(OUT/'raw-grain',folded,14,16,None)
        return
    modern=mode not in ('hi','eco')
    ids,objects,bindings,scales=rig(path,modern)
    bank=ShapeBank()
    rank=168 if mode=='arc' else 80 if mode=='eco' else 136
    result={}
    for t in TAKES:
        result[t]=motion(t,ids,objects,bindings[t],scales,path,bank,rank,mode)
    save(OUT/('build-'+mode+'.json'),result)
    shapes=Packet()
    for key,j in bank.items():shapes.add(str(j),quant(data(key),32767),3)
    shapes.finish(path/'shapes.bin',count=len(bank))
    if modern:
        from shutil import copyfile
        bits=15 if mode=='arc' else 13
        copyfile(OUT/'tail'/f'fiber-{rank}-{bits}.bin',path/'tail.bin')
    else:
        tail=Packet()
        tail.add('q',np.load(OUT/'tail'/'basis.npy')[:rank])
        tail.finish(path/'tail.bin',rank=rank)
    geometry(ids,objects,path,{'grain':'lines-9','silk':'lines-4','draft':'lines-18'}.get(mode),
             reference_only=os.environ.get('MOTION_CONTROLS')=='1')
    print('takes',len(result),'bank',len(bank))
if __name__=='__main__':
    begin=time.monotonic()
    build(sys.argv[1])
    print('seconds',time.monotonic()-begin)
