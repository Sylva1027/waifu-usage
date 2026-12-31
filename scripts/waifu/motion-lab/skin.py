"""Independent NumPy reference for linear, dual-quaternion, and PC2 deformation."""
from corpus import OUT, read, save
from pathlib import Path
import numpy as np
import functools, os, sys, math, time
D=OUT/'rig_export'

def norm(x):return np.sqrt(np.sum(x*x,axis=-1,keepdims=True))
def unit(x):return x/np.maximum(norm(x),1.e-13)
def conj(x):return x*np.array([-1.,-1.,-1.,1.])
def mul(a,b):
    return np.concatenate([np.cross(a[...,:3],b[...,:3])+a[...,3:]*b[...,:3]+a[...,:3]*b[...,3:],
                  a[...,3:]*b[...,3:]-(a[...,:3]*b[...,:3]).sum(-1,keepdims=True)],axis=-1)
def rot(q,x):
    v=q[...,:3]
    return x+2*np.cross(v,np.cross(v,x)+q[...,3:]*x)
def quat(M):
    # xyzw. Select the best-conditioned column of 4 * q q^T.
    r=M[...,:3,:3]
    tr=np.trace(r,axis1=-2,axis2=-1)
    a=np.empty((*tr.shape,4,4))
    a[...,:3,:3]=r+r.swapaxes(-2,-1)+(1-tr)[...,None,None]*np.eye(3)
    a[...,3,3]=1+tr
    a[...,:3,3]=a[...,3,:3]=np.stack([r[...,2,1]-r[...,1,2],r[...,0,2]-r[...,2,0],r[...,1,0]-r[...,0,1]],-1)
    idx=np.diagonal(a,axis1=-2,axis2=-1).argmax(-1)
    q=unit(np.take_along_axis(a,idx[...,None,None],axis=-2)[...,0,:])
    return q*np.where(q[...,3:]<0,-1.,1.)
def prepare(x):
    A=np.zeros((len(x),x.shape[1]+1,3,4))
    A[:,0,:,:3]=np.eye(3)
    A[:,1:]=x
    scale=norm(A[:,:,:,0])
    q=quat(A[:,:,:,:3]/scale[...,None])
    t=A[:,:,:,3]
    return A,q,t,scale

@functools.lru_cache(maxsize=2600)
def data(key):return np.fromfile(D/'shared'/key,dtype='<f4')
def tail_raw(t,o):
    files=read(D/(t+'.sources.json'))
    rel=next(r for r in files if r.endswith('/'+o['file']))
    f=Path(os.environ['MOTION_AUTHOR'])/'mirror'/rel
    hdr=f.open('rb').read(32)
    assert hdr.startswith(b'POINTCACHE2') and int.from_bytes(hdr[16:20],'little')==o['count']
    return np.memmap(f,dtype='<f4',mode='r',offset=32).reshape(-1,o['count'],3)
def tail(t,o,sel,u,delta):
    raw=tail_raw(t,o)
    offset=read(OUT/'inspect_nodes'/(t+'.json'))['start']
    i=np.clip(u//5-int(offset),0,len(raw)-1)
    z=(u%5/5.)[:,None,None]
    a=raw[i[:,None],sel]*(1-z)+raw[np.minimum(i+1,len(raw)-1)[:,None],sel]*z
    return a@delta[:,:,:3].transpose(0,2,1)+delta[:,None,:,3]
def dual(q,t,s,w,x):
    # Align to the first nonzero influence as Blender does.
    ref=q[:,(w>0).argmax(axis=1)]
    signs=np.where((ref[:,:,None,:]*q[:,None,:,:]).sum(-1)<0,-1.,1.)
    f=w[None]*signs
    b=f@q
    d=0.5*mul(np.pad(t,((0,0),(0,0),(0,1))),q)
    n=norm(b)
    rotq=b/n
    tr=2*mul(f@d/n,conj(rotq))[...,:3]
    return rot(rotq,x*(w@s))+tr

def deform(o,sel,skin,values,lbs=False):
    A,Q,T,S=skin
    pos=data(o['base']).reshape(-1,3)[sel].astype('f8')
    if o.get('shapes'):
        ind=[j for j,_,_ in o['shapes']]
        delta=np.stack([data(h).reshape(-1,3)[sel] for _,h,_ in o['shapes']])
        pos=pos+(values[:,ind]@delta.reshape(len(ind),-1)).reshape(len(values),len(sel),3)
    if 'objectMatrix' in o:
        m=np.array(o['objectMatrix'])
        pos=pos@m[:,:3].T+m[:,3]
    groups=o['groups']
    w=data(o['weight']).reshape(o['count'],-1)[sel].astype('f8')
    w/=w.sum(1,keepdims=True)
    if len(groups)==1:
        a=A[:,groups[0]]
        return pos@a[:,:,:3].swapaxes(1,2)+a[:,None,:,3]
    if o['mode']=='dual' and not lbs:
        return dual(Q[:,groups],T[:,groups],S[:,groups],w,pos)
    a=(w@A[:,groups].reshape(len(A),len(groups),12)).reshape(len(A),len(sel),3,4)
    return (a[:,:,:,:3]*pos[...,None,:]).sum(-1)+a[:,:,:,3]

def apply_graph(g,slots,out):
    register=[out[...,i] for i in range(3)]
    ops={'MULTIPLY':np.multiply,'SUBTRACT':np.subtract,'ADD':np.add,'MINIMUM':np.minimum,
         'MAXIMUM':np.maximum,'ABSOLUTE':np.abs,'SINE':np.sin,'SQRT':np.sqrt,'POWER':np.power}
    for op,*args in g['nodes']:
        if op=='track':v=slots[args[0],:,None]
        elif op=='constant':v=args[0]
        else:v=ops[op](*[register[i] for i in args])
        register.append(v)
    return out+np.stack(np.broadcast_arrays(*[register[i] for i in g['out']]),axis=-1)

def check(take,use_lbs=False,limit=None,post=True):
    meta=read(D/(take+'.json'))
    with np.load(D/(take+'.npz')) as f:
        idx=f['idx']
        sub=slice(None,None,max(1,len(f['times'])//limit)) if limit else slice(None)
        times=f['times'][sub]; ref=f['witness'][sub]
        skin=prepare(f['bones'][sub])
        values=f['values'][sub];delta=f['delta'][sub]
    if post:
        g=read(OUT/'graph'/(take+'.json'))
        graph=np.load(OUT/'graph'/(take+'.npz'))
        slots=graph['slots']
        if len(slots):slots=slots[:,sub]
    result={}
    for o in meta['objects']:
        v=o['start']
        i,j=np.searchsorted(idx,[v,v+o['count']])
        if i==j:continue
        sel=idx[i:j]-v
        if o['mode']=='tail':out=tail(take,o,sel,times,delta)
        else:out=deform(o,sel,skin,values,use_lbs)
        if post:
            for stage in g['stacks'].get(o['name'],[]):
                if stage in g['graphs']:
                    out=apply_graph(g['graphs'][stage],slots,out)
                else:
                    assert stage=='G · Bent knee support'
                    for key in graph.files:
                        if key.startswith(o['name']+'#'):
                            weight=np.maximum(0,1-np.abs(times/5.-int(key.split('#')[-1])))
                            out+=weight[:,None,None]*graph[key][sel]
        err=norm(out-ref[:,i:j])[...,0]
        ti,vi=np.unravel_index(int(np.argmax(err)),err.shape)
        result[o['name']]=[round(float(err.max()),8),round(float(np.mean(err*err)**.5),8),int(times[ti]),int(sel[vi]),o['mode']]
    return result
if __name__=='__main__':
    for t in sys.argv[1:]:
        for flag in [False,True]:
            a=check(t,flag,60)
            print(t,'lbs override',flag,sorted(a.items(),key=lambda p:-p[1][0])[:4],flush=True)
            if not flag:save(D/(t+'.err.json'),a)
