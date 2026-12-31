"""Flatten rigid motion equivariantly, learn a shared basis on xyz tracks, hold out full takes."""
from skin import *
from corpus import PLAN, TEST
from collections import defaultdict

def segments():
    takes=list(dict.fromkeys(row['take'] for row in PLAN.values()))
    for t in takes:
        m=read(D/(t+'.json'))
        parts=[o for o in m['objects'] if o['mode']=='tail']
        with np.load(D/(t+'.npz')) as z:
            times=z['times']; ix=times%5==0
            frames=times[ix]//5
        offset=read(OUT/'inspect_nodes'/(t+'.json'))['start']
        raw=[tail_raw(t,o) for o in parts]
        i=np.clip(frames-int(offset),0,len(raw[0])-1)
        yield t,frames,parts,raw,i

def selection(seed=800, count=140):
    task=list(segments())
    chosen=np.random.default_rng(seed)
    all_parts=task[0][2]
    n=sum(len(v) for t,v,_,_,_ in task)
    train=np.array([t not in TEST for t,f,_,_,_ in task for _ in f])
    tag=np.array([t for t,f,_,_,_ in task for _ in f])
    pool=[chosen.choice(np.flatnonzero(train==g),count,replace=False) for g in [True,False]]
    take=np.concatenate(pool)
    x=[]
    lo=0
    for t,f,b,raw,i in task:
        sel=(take>=lo)&(take<lo+len(f))
        if sel.any():
            stack=np.concatenate([a[i[take[sel]-lo]] for a in raw],axis=1)
            x.append((sel,stack))
        lo+=len(f)
    y=np.empty((2*count,sum(o['count'] for o in all_parts),3),'f4')
    for s,w in x:y[s]=w
    return y,all_parts

def spectral(x,n):
    # Average xyz over vertices so world translations are exactly reproduced.
    y=(x-x.mean(1,keepdims=True)).transpose(0,2,1).reshape(3*len(x),-1)
    a=y[:3*n].astype('f8')
    vals,U=np.linalg.eigh(a@a.T)
    r=U[:,::-1][:,:120].T@a
    rr=unit(r)
    c=y@rr.T
    for k in (8,12,16,24,32,48,64,96):
        res=(y-c[:,:k]@rr[:k]).reshape(len(x),3,-1)
        diff=norm(res.transpose(0,2,1))
        print(k, 'train/test peak and RMS',*[np.round([a.max(),np.mean(a*a)**.5],6) for a in (diff[:n],diff[n:])],flush=True)
def rings(x,parts):
    start=0
    for j,o in enumerate(parts):
        n=o['count'];r=48 if n==10464 else 16
        u=n//(r*2)
        s=x[:,start:start+n].reshape(len(x),2,u,r,3).transpose(0,2,1,3,4).reshape(len(x),u,2*r,3).astype('f8')
        start+=n
        cen=s.mean(2,keepdims=True)
        src=s[:1]-cen[:1]
        w=np.linalg.pinv(src,rcond=1.e-4)@(s-cen)
        diff=norm(s-cen-src@w)
        if j in [0,6,8]:print(o['name'],np.round([diff.max(),np.mean(diff**2)**.5],7),np.max(np.abs(w)))
if __name__=='__main__':
    a,parts=selection()
    print(a.shape)
    rings(a,parts)
    spectral(a,140)
    spectral(a[:,5952:5952+10464],140)
