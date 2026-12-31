"""Two-sided GLM model. A learned tree predicts the object's rigid motion.
PCA is spatial per patch across all takes. Coefficient quantizers are tied to
the actual spatial amplitude of their atom. Patches stay individually seekable.
"""
from glm_source import *
from skin import quat,rot,unit,conj,mul
from packet import Packet
from collections import defaultdict
from math import sqrt

def joint_order(poses):
    # A sample is enough to choose the prediction tree. Parent-child errors
    # are then measured over ALL times in a closed loop including quantization.
    n,t=len(poses),poses.shape[1]
    ix=np.linspace(0,t-1,min(100,t),dtype=int)
    R=poses[:,ix,:,:3].astype('f8')
    C=poses[:,ix][:,:,:,3].astype('f8')
    B=R@R[:,:1].swapaxes(-1,-2)
    drift=C-(B@C[:,:1,:,None])[...,0]
    data=np.concatenate((B.reshape(n,-1)*1.55,drift.reshape(n,-1)),axis=1)
    a=np.einsum('ij,ij->i',data,data)
    dist=np.maximum(0,a[:,None]+a[None,:]-2*(data@data.T))
    j=int(np.argmin(np.sqrt(dist).sum(0)))
    best=np.full(n,np.inf)
    via=np.full(n,-1,dtype=int)
    taken=np.zeros(n,dtype=bool)
    order=[]
    depth=np.zeros(n,dtype=int)
    for i in range(n):
        parent=int(via[j])
        order.append((int(j),parent))
        depth[j]=depth[parent]+1 if parent>=0 else 1
        taken[j]=True
        d=dist[j]+(depth[j]*.00023)**2
        update=(d<best)&~taken
        best[update]=d[update];via[update]=j
        j=int(np.argmin(np.where(taken,np.inf,best)))
    return order,int(depth.max())

def encode_rigid(frames,face,base):
    count,n=frames.shape[:2]
    order,depth=joint_order(frames)
    orientation=np.empty((count,n,4),'f8')
    pivots=np.empty((count,n,3),'f8')
    motion=[]
    err=np.zeros((count,3))
    qs=.000070*base;cs=.00039*base
    for j,p in order:
        r=frames[j,:,:,:3]
        t=frames[j,:,:,3]
        q=quat(r.astype('f8'))
        W=3 if face[j] else 1
        quantum=np.array([qs]*4+[cs]*3)/W
        if p>=0:
            back=conj(orientation[p])
            rq=mul(back,q)
            dt=rot(back,t-pivots[p])
        else:rq=q;dt=t
        rq*=np.where(rq[:,3:]<0,-1,1)
        row=np.column_stack((rq,dt))
        z=np.rint(row/quantum).astype('i4')
        raw=z*quantum
        lq=unit(raw[:,:4]);dx=raw[:,4:]
        if p>=0:
            orientation[j]=unit(mul(orientation[p],lq))
            pivots[j]=pivots[p]+rot(orientation[p],dx)
        else:orientation[j]=lq;pivots[j]=dx
        motion.append(z.T)
        dist=np.linalg.norm(t-pivots[j],axis=1)
        mismatch=1-abs(np.sum(q*orientation[j],axis=1))
        err[j]=dist.max(),dist.mean(),2*np.sqrt(2*np.maximum(mismatch,0)).max()
    print('rigid',count,n,depth,err.max(0),flush=True)
    return np.vstack(motion),dict(order=order,qt=qs,ct=cs,depth=depth,peak=err.max(0).tolist())
def summary(stream):
    return {'size':int(stream.nbytes),'empty':float((stream==0).mean()),'rows':len(stream)}
def build(recipe,name,quality=1.,rt=1.):
    source=dest/recipe
    key=read(source/'conf.json')
    tags=key['tags'];shots=metadata()
    folder=dest/name
    folder.mkdir(exist_ok=True)
    n=sum(shots[t]['frames']for t in tags)
    start=time.monotonic()
    all_stats=read(source/'all-stats.json')
    assert len(all_stats)==len(blocks) and all(d['j']==j for j,d in enumerate(all_stats))
    frame=np.empty((blocks[-1]['i']+1,n,3,4),'f4')
    face=np.zeros(len(frame),bool)
    pig=[];weight=[];mode=[];scales=[];markers=[];top=[]
    ix=0
    for j,b in enumerate(blocks):
        src=np.load(source/f'{j}.npz')
        npoints=b['n']
        head=b['i']
        if not b['j']:
            frame[head]=src['R']
            face[head]=b['name'].startswith('F2.')
        else:assert np.array_equal(frame[head],src['R'])
        pig.append(src['base'])
        results=all_stats[j]['results']
        rank=[k['rank']for k in results]
        top.append([head,npoints,*rank])
        for i,k in enumerate(results):
            z=src['mode'+str(i)]
            c=src['c'+str(i)]
            assert c.shape==(n,k['rank'])
            if len(z):
                amp=np.sqrt((z.astype('f8')**2).sum(1)/npoints)
                peak=np.abs(z).max(1)
                geom=np.maximum(amp,peak*.38)
                q=np.maximum(abs(c).max(0)/32750.,quality*.875*k['eps']/sqrt(len(z))/geom).astype('f4')
                code=np.rint(c/q).astype('i2')
                weight.append(code.T.copy())
                scales.append(q)
                mode.append(z.reshape(-1,3))
            hit=src['hit'+str(i)]
            if len(hit):
                delta=src['patch'+str(i)]
                # Encode global time and vertex as separate deltas.
                markers.append(np.column_stack((hit//npoints,2*(hit%npoints+ix)+i,delta.astype('i4'))))
        src.close()
        ix+=npoints
    print('opened',len(tags),n,'frames',ix,'vertices',round(time.monotonic()-start,1),flush=True)
    def packet(label):
        return Packet(),folder/(label+'.bin')
    P,path=packet('bind')
    P.add('base',np.vstack(pig),6)
    P.add('block',np.asarray(top,'<u2'),4)
    P.add('face',face.astype('u1'))
    P.add('gain',np.hstack(scales),1,0)
    P.add('patch',np.asarray([k['weight'] for s in all_stats for k in s['results']],'f4'),1,0)
    P.finish(path,vertex=ix,blocks=len(blocks))
    # Split packets to stay within memory limits during planar packing.
    counts=[];sizes=[]
    stack=[];nump=0
    def flush():
        nonlocal stack,nump
        if not stack:return
        P,path=packet('mode'+str(len(counts)))
        P.add('mode',np.vstack(stack),3)
        P.finish(path)
        counts.append(nump)
        stack=[];nump=0
    for z in mode:
        stack.append(z);nump+=len(z)
        if nump>=1250000:flush()
    flush();mode.clear()
    pose,meta=encode_rigid(frame,face,rt)
    del frame
    co=np.vstack(weight);weight.clear()
    assert co.shape[1]==n
    edits=np.vstack(markers).astype('<i4')if markers else np.empty((0,5),'<i4')
    if len(edits):edits=edits[np.lexsort((edits[:,1],edits[:,0]))]
    # Lift shared identical time series out of the sampled stream. Constants
    # are known at bind time. Varying rows are int16 deltas about a midpoint.
    P,path=packet('parent')
    P.add('order',np.array(meta.pop('order'),'<i2'),2)
    fixed=np.rint((pose.max(1)+pose.min(1))*.5).astype('i4')
    moving=np.flatnonzero(pose.max(1)!=pose.min(1))
    P.add('fixed',fixed,7)
    P.add('moving',moving.astype('u2'))
    pose=pose[moving]-fixed[moving,None]
    small=np.max(abs(pose),axis=1)<32767
    P.add('small',small.astype('u1'))
    P.finish(path,**meta)
    slots=np.unique(edits[:,1]//2)
    P,path=packet('patch')
    P.add('slot',slots.astype('<i4'))
    P.finish(path)
    print('modes',sum(counts),'motion',summary(co),'pose',summary(pose),'patches',len(edits),len(slots),flush=True)
    ptr=0
    for tag in tags:
        frames=shots[tag]['frames']
        s=slice(ptr,ptr+frames)
        P,path=packet(tag)
        # Store component/pose rows consecutively and restore on read.
        P.add('fine',pose[small,s].astype('i2'),1,2)
        P.add('big',pose[~small,s],1,2)
        P.add('coeff',co[:,s],1,2)
        fix=edits[(edits[:,0]>=ptr)&(edits[:,0]<ptr+frames)].copy()
        fix[:,0]-=ptr
        P.add('points',fix[:,:2],2)
        P.add('deltas',fix[:,2:].astype('i2'),3)
        P.finish(path,frames=frames,tag=tag)
        ptr+=frames
    assert ptr==n
    info=dict(name=name,recipe=recipe,quality=quality,rt=rt,ids=tags,frames=n,pose=summary(pose),coeff=summary(co),
           vectors=sum(counts),sizes=counts,slots=len(slots),patches=len(edits),hierarchy=meta,elapsed=time.monotonic()-start)
    save(folder/'codec.json',info)
    print('time',round(info['elapsed'],3),flush=True)
if __name__=='__main__':build(sys.argv[1],sys.argv[2],*map(float,sys.argv[3:]))
