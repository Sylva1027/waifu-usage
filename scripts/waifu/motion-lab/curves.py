"""Keep the authored face ink, independently selectable closed lids and changing triangulation.
Represent each related family of local curves in a common frame attached to the head.
"""
from corpus import *
from skin import D, data
from packet import Packet, quant
from collections import defaultdict
from pathlib import Path
import sys
import time

L=T/'gemlook18'
C=OUT/'lines'
C.mkdir(exist_ok=True)
def collect():
    groups=defaultdict(dict)
    indices={}
    rows={}
    hidden={}
    closeness={}
    for tag,s in PLAN.items():
        mesh=read(L/'web'/(tag+'.mesh.json'))
        c=mesh['curves']
        body=(L/'cache'/(tag+'.lines')).read_bytes()
        take=s['take']
        sets=[]
        for tracks in [c['tracks'],c['closed']]:
            frames=[]
            for a in tracks:
                row=[]
                for order,(p,idx,label,A) in enumerate(a or []):
                    assert A==a[0][3]
                    at,n,_=c['shapes'][p]
                    key=order,label,n
                    part=groups[key]
                    code=part.setdefault(body[at:at+n*6],len(part))
                    off,size=c['index'][idx]
                    index=indices.setdefault(body[off:off+size*2],len(indices))
                    row.append([key,code,index])
                frames.append(row)
            sets.append(frames)
        rows[tag]=sets
        hidden[tag]=mesh.get('hidden',[])
        # Confirm the named blink keys in the source reproduce the closed vertex layer.
        if not any(c['blink']):continue
        sources=read(D/(take+'.json'))
        rig=np.load(D/(take+'.npz'))
        transforms=rig['bones'][np.searchsorted(rig['times'],5*np.arange(s['first'],s['last']+1)),3-1]
        lookup={o['start']:o for o in sources['objects']}
        peak=0.;count=0
        for j,r in enumerate(c['blink']):
            if not r:continue
            for start,shape,A,_ in r:
                o=lookup[start]
                x=data(o['base']).reshape(-1,3).copy()
                for ch,key,name in o['shapes']:
                    if ' open 0.0 ' in name:x+=data(key).reshape(-1,3)
                R=transforms[j]
                y=x@R[:,:3].T+R[:,3]
                a,n,_=c['blinkShapes'][shape]
                ref=np.frombuffer(body,'<i2',count=6*n,offset=a).reshape(n,6)[:,:3]/16384
                A=np.array(A).reshape(3,4)
                ref=ref@A[:,:3].T+A[:,3]
                peak=max(peak,float(np.linalg.norm(y-ref,axis=1).max()))
                count+=len(x)
        closeness[tag]=dict(peak=peak,count=count)
    save(C/'blink.json',closeness)
    return groups,indices,rows,hidden

def fit(a,eps):
    x=np.frombuffer(b''.join(a),'<i2').reshape(len(a),-1).astype('f4')
    mu=np.rint(x.mean(0,dtype='f8')).astype('i2')
    x-=mu
    b=[];weights=[]
    for _ in range(8):
        peak=np.abs(x).max(1)
        if peak.max()<=eps:break
        take=np.flatnonzero(peak>eps*.45)
        ids=np.unique(np.r_[take[np.linspace(0,len(take)-1,min(96,len(take)),dtype=int)],peak.argmax()])
        s=x[ids]
        vals,u=np.linalg.eigh((s@s.T).astype('f8'))
        v=u.T[::-1][:min(len(u),16)].astype('f4')@s
        v=v[np.abs(v).max(1)>.0001]
        if not len(v):break
        q=np.rint(v*(32767/np.abs(v).max(1,keepdims=True))).astype('i2')
        co=x@np.linalg.pinv(q.astype('f8')).astype('f4')
        y=x.copy()
        for j,vec in enumerate(q):
            scale=max(float(np.abs(co[:,j]).max()/32760.),1.e-10)
            w=np.rint(co[:,j]/scale).astype('i2')
            y-=np.outer(w.astype('f4')*scale,vec)
            b.append(vec)
            weights.append((scale,w))
            if np.abs(y[ids]).max()<=eps*.82:break
        x=y
    peak=float(np.abs(x).max())
    return mu,b,weights,peak
def encode(eps=4,precision=0,destination=None):
    global C
    if destination:
        C=OUT/destination
        C.mkdir(exist_ok=True)
    clock=time.perf_counter()
    groups,indices,rows,hidden=collect()
    print('read',time.perf_counter()-clock,len(groups),len(indices),flush=True)
    common=Packet()
    bank=[];wts={};offsets={};tri=[];first={};base=[]
    at=0
    # A change in the diagonal chosen for a quad is also retained.
    for key,i in indices.items():
        z=np.frombuffer(key,'<u2')
        if len(z) in first:
            off,initial=first[len(z)]
            v=(z-initial).view('i2')
        else:
            off=-1
            first[len(z)]=(at,z)
            v=z.view('i2')
        tri.append([at,len(z),off])
        at+=len(z)
        base.append(v)
    common.add('tri',np.concatenate(base))
    peaks=[]
    for key,part in groups.items():
        order,label,n=key
        mu,b,w,err=fit(part,eps)
        if precision and w:
            points=np.frombuffer(b''.join(part),'<i2').reshape(len(part),-1)
            # Set precision from peak spatial contribution, independent of the arbitrary
            # coefficient range in each eigenvector. Recheck every authored curve.
            worst=float('inf')
            for fraction in (1.,.5,.25,.125,.0625,0.):
                basis=[];values=[]
                y=np.broadcast_to(mu,points.shape).astype('f4')
                for vec,(scale,column) in zip(b,w):
                    step=max(1,min(32760,round(fraction*precision/(scale*32767))))
                    v=np.rint(vec.astype('f4')/step).astype('i2')
                    u=np.rint(column.astype('f4')/step).astype('i2')
                    factor=scale*step**2
                    basis.append(v)
                    values.append((factor,u))
                    y+=np.outer(u.astype('f4')*factor,v)
                worst=float(abs(y-points).max())
                if worst<=eps*1.25:break
            b=basis;w=values;err=worst
        i=len(bank)
        offsets[key]=i
        common.add('p'+str(i),np.stack([mu,*b]).reshape(-1,3),3)
        scales=[a for a,_ in w]
        co=np.stack([col for _,col in w],axis=1) if w else np.empty((len(part),0),'i2')
        wts[i]=co
        bank.append([n,label,scales])
        peaks.append(dict(key=key,count=len(part),rank=len(w),maxCoord=err/16384))
    save(C/'quality.json',peaks)
    common.finish(C/'face.bin',bank=bank,tri=tri)
    print('fit',time.perf_counter()-clock,'rank',sum(p['rank'] for p in peaks),'peak',max(p['maxCoord'] for p in peaks),flush=True)
    for tag,sets in rows.items():
        pack=Packet()
        frames=[]
        for tracks in sets:
            layout=[];co=[];ix=[];col=0
            groupsHere=sorted({offsets[key] for a in tracks for key,_,_ in a})
            for i in groupsHere:
                dim=wts[i].shape[1]
                layout.append([i,col])
                col+=dim
            n=len(tracks)
            values=np.zeros((n,col),'i2')
            ids=np.zeros((n,len(groupsHere)),'u2')
            lookup={i:(j,z) for j,(i,z) in enumerate(layout)}
            for f,a in enumerate(tracks):
                for key,v,index in a:
                    i=offsets[key]
                    j,z=lookup[i]
                    weights=wts[i][v]
                    values[f,z:z+len(weights)]=weights
                    ids[f,j]=index+1
            if layout:
                pack.add('i'+str(len(frames)),ids,len(layout))
                if col:pack.add('w'+str(len(frames)),values,col)
            frames.append([layout,col])
        pack.finish(C/(tag+'.bin'),frames=frames,hidden=hidden[tag])
    print('encoded',time.perf_counter()-clock)
if __name__=='__main__':
    if len(sys.argv)>1:encode(float(sys.argv[1]),float(sys.argv[2]),sys.argv[3])
    else:encode()
