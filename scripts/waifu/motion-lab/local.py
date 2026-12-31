"""Local joint space with pivot-preserving forward kinematics and adaptive corrections."""
from pathlib import Path
from functools import lru_cache
from corpus import OUT,read,save,PLAN
from skin import D,rot,mul,conj,norm,prepare,unit
from boundaries import CUTS
import numpy as np, sys
R=OUT/'rotation'
B=OUT/'corrected'
@lru_cache(None)
def pivots(t):
    k=read(R/f'{t}.json')
    source=read(D/f'{t}.json')
    active=k['active']
    centres=np.load(R/f'{t}.npz')['rest'][active,:3,3]
    parents=[active.index(k['parents'][i])+1 if k['parents'][i] in active else 0 for i in active]
    assert all(j>=p for j,p in enumerate(parents)) and source['bones'][1:]==[k['names'][i] for i in active]
    return np.array(parents),centres

def load(t,suffix=''):
    name=t+suffix+'.npz'
    return np.load((B if (B/name).exists() else D)/name)

def sign_continuous(q):
    return q*np.concatenate([np.ones_like(q[:1,:,:1]),np.cumprod(np.where((q[1:]*q[:-1]).sum(-1,keepdims=True)<0,-1.,1.),axis=0)])
def orient(q,ref):
    return q*np.where((q*ref).sum(-1,keepdims=True)<0,-1.,1.)
def encode(bones,t):
    _,q,tr,s=prepare(bones)
    P,C=pivots(t)
    # The origin of a bone is invariant under its own rotation.
    h=rot(q[:,1:],C*s[:,1:])+tr[:,1:]
    off=rot(conj(q[:,P]),h-tr[:,P])/s[:,P]-C
    local=mul(conj(q[:,P]),q[:,1:])
    return local,off
def decode(rel,offset,scales,t):
    P,C=pivots(t)
    out=np.zeros((len(rel),len(P)+1,4))
    out[:,0,3]=1
    tr=np.zeros((len(rel),len(P)+1,3))
    for i,p in enumerate(P):
        out[:,i+1]=mul(out[:,p],rel[:,i])
        tr[:,i+1]=tr[:,p]+rot(out[:,p],scales[p]*(C[i]+offset[:,i]))-rot(out[:,i+1],scales[i+1]*C[i])
    return out,tr

def channels(t):
    src=load(t);times=src['times'];keys=np.where(times%5==0)[0]
    frames=times[keys]//5
    mid=load(t,'.mid')
    where=np.where(np.diff(frames)==1)[0]
    assert np.array_equal(frames[where]*5+2.5,mid['times'])
    q,dx=encode(src['bones'][keys],t)
    q=sign_continuous(q)
    qm,dm=encode(mid['bones'],t)
    qm=orient(qm,q[where])
    ok=~np.isin(frames[where],CUTS.get(t,[]))
    return q,dx,qm,dm,where,ok,frames

def inspect(t):
    q,dx,qm,dm,where,ok,frames=channels(t)
    src=load(t);sel=src['times']%5==0
    _,ref,tr,sc=prepare(src['bones'][sel])
    r,v=decode(q,dx,np.round(sc[0],5),t)
    assert np.max(abs(v-tr))<.00004 and np.max(abs(orient(r,ref)-ref))<1.e-6
    def metric(a,b,c):return np.linalg.norm((a+b)*.5-c,axis=-1).max(-1)
    err=metric(q[where],q[where+1],qm)
    d=metric(dx[where],dx[where+1],dm)
    qa=load(t,'.quarters')
    qp,dp=encode(qa['bones'],t)
    qp=orient(qp.reshape(len(where),2,-1,4),q[where,None])
    dp=dp.reshape(len(where),2,-1,3)
    def curvature(x,m):
        left=x[where,None];right=x[where+1,None]
        return left+(right-left)*np.array([.25,.75])[None,:,None,None]+.75*(m[:,None]-.5*(left+right))
    e1=norm(unit(curvature(q,qm))-qp).max(axis=(1,2,3))
    e2=norm(curvature(dx,dm)-dp).max(axis=(1,2,3))
    fine=ok&((e1>.00045)|(e2>.00125)|(err>.018))
    result={'max_t':float(d[ok].max(initial=0)), 'max_q':float(err[ok].max(initial=0)),
        'rot':float(e1[ok].max(initial=0)),'pos':float(e2[ok].max(initial=0)),
        'fine':frames[where[fine]].tolist(),'knots':int((ok&((e1>.00005)|(e2>.00013))).sum())}
    return result
if __name__=='__main__' and len(sys.argv)>1:
    stats={t:inspect(t) for t in sys.argv[1:]}
    save(OUT/'extra-plan.json',{t:v['fine'] for t,v in stats.items() if v['fine']})
elif __name__=='__main__':
    stats={t:inspect(t) for t in dict.fromkeys(v['take']for v in PLAN.values())}
    save(OUT/'local.json',stats)
    p={t:v['fine'] for t,v in stats.items() if v['fine']}
    save(OUT/'fine-plan.json',p)
    print(len(p),sum(len(d) for d in p.values()),sum(v['knots'] for v in stats.values()))
    print(sorted([(s['rot'],k,s['pos'],len(s['fine']))for k,s in stats.items()],reverse=True)[:10])
