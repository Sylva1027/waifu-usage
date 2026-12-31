"""Spatial coordinates shared by every tail frame. XYZ treated identically, with a separate centre."""
from tail_study import segments
from corpus import OUT,TEST,save
import numpy as np, time, sys
DD=OUT/'tail'
DD.mkdir(exist_ok=True)
def load(task,ix=None):
    _,frames,parts,raw,index=task
    if ix is not None:index=index[ix]
    y=np.concatenate([a[index] for a in raw],axis=1)
    y=y.transpose(0,2,1).copy().reshape(len(index)*3,-1)
    centre=y.mean(1,dtype='f8',keepdims=True).astype('f4')
    return y-centre,centre
def basis(x,count):
    v,u=np.linalg.eigh((x@x.T).astype('f8'))
    rows=u.T[::-1][:count].astype('f4')@x
    return rows/np.sqrt((rows*rows).sum(1,keepdims=True))
def rounded_basis(rows):
    return np.rint(32767*rows/np.abs(rows).max(1,keepdims=True)).astype('<i2')
def project(q):
    # Use the actual quantized basis when fitting. The inverse is common across all clips.
    x=q.astype('f8')
    return (x.T@np.linalg.inv(x@x.T)).astype('f4')
def metrics(r):
    d=(r.reshape(len(r)//3,3,-1)**2).sum(1)
    return dict(peak=float(d.max()**.5),rms=float(d.mean()**.5),p99frame=float(np.quantile(np.sqrt(d.max(1)),.99)),at=[int(n) for n in np.unravel_index(np.argmax(d),d.shape)])
def run():
    start=time.perf_counter()
    tasks=list(segments())
    # Exactly one frozen training sample set, no samples from held-out productions.
    rng=np.random.default_rng(2473)
    xs=[load(task, np.sort(rng.choice(len(task[1]),min(12,len(task[1])),replace=False)))[0] for task in tasks if task[0] not in TEST]
    rows=basis(np.concatenate(xs),104)
    a=rounded_basis(rows)
    P=project(a)
    print('train',len(xs),sum(map(len,xs))//3,time.perf_counter()-start,flush=True)
    missing=[]
    for task in tasks:
        x,_=load(task)
        r=x-((x@P)@a.astype('f4'))
        err=metrics(r)
        # Find frames with a new direction, including outliers on familiar garments.
        d=np.max(np.abs(r.reshape(len(x)//3,-1)),axis=1)
        idx=np.argsort(-d)[:min(len(d),9)]
        missing.append(r.reshape(len(d),3,-1)[idx].reshape(-1,r.shape[1]))
    # Append orthogonal corrections without modifying the training rows.
    x=np.concatenate(missing)
    rows2=basis(x,64)
    b=rounded_basis(rows2)
    B=np.concatenate([a,b])
    keys=[48,80,104,120,136,168]
    projectors={r:project(B[:r]) for r in keys}
    stats={}
    print('augmented',time.perf_counter()-start,flush=True)
    for task in tasks:
        t,frames,parts,_,_=task
        stats[t]={}
        x,centre=load(task)
        for rank in keys:
            w=x@projectors[rank]
            err=metrics(x-w@B[:rank].astype('f4'))
            stats[t][rank]=err
            np.savez(DD/f'{t}.{rank}.npz',w=w.reshape(-1,3,rank),centre=centre.reshape(-1,3),frames=frames)
    save(DD/'report.json',stats)
    np.save(DD/'basis.npy',B)
    for r in keys:
        for test in [False,True]:
            group=sorted([(d[r]['peak'],t,d[r]['rms']) for t,d in stats.items() if (t in TEST)==test])
            print(r,'test' if test else 'train', 'peak',group[-1], 'mean per-take rms',np.mean([q[2] for q in group]))
    print('seconds',time.perf_counter()-start)
if __name__=='__main__':run()
