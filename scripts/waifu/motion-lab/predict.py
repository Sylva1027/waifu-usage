"""Lossless lifts for clustered material attributes and signed coordinates.
Fits discrete 1/16 slopes on quantized data without a floating point decoder.
A slope prediction never becomes a new keyframe or a cross-file dependency.
"""
from lattice import predict
from retune import packet_read
from packet import Packet
from corpus import OUT
import sys,time
import numpy as np
from shutil import copyfile

def flat(root,name):
    d,m,l=packet_read(root/name)
    for k,spans in m.pop('spatial',{}).items():
        a=d[k].reshape(-1,l[k][2])
        for start,n,s in spans:
            for i in range(start+s,start+n,s):
                a[i:min(i+s,start+n)]+=a[i-s:min(i,start+n-s)]
    return d,m,l

def adapt(y,sizes,order):
    steps=[];i=0
    for n in sizes:
        start=i;i+=n
        if n<96:continue
        v=y[start:i].astype('i4')
        sub=np.arange(1,n) if n<=600 else np.linspace(1,n-1,600,dtype=int)
        for end in range(len(order)-1,0,-1):
            b=order[end]
            dst=v[:,b]
            dy=dst[sub]-dst[sub-1]
            init=np.log2(1.2+abs(dy)).mean()
            if init<.45:continue
            choice=None;minimum=init
            for a in order[:end]:
                src=v[:,a]
                dx=src[sub]-src[sub-1]
                ok=abs(dx)>=2
                if ok.sum()<16:continue
                ratio=(dy[ok]/dx[ok])*16
                center=np.quantile(ratio,[.15,.32,.5,.68,.85])
                slopes=np.unique(np.clip(np.rint(center[:,None]+[-1,0,1]),-63,63).astype('i4'))
                residual=dy[None,:]-((slopes[:,None]*src[sub]+8)>>4)+((slopes[:,None]*src[sub-1]+8)>>4)
                score=np.log2(1.2+abs(residual)).mean(1)
                j=score.argmin()
                if score[j]<minimum:
                    minimum=score[j];choice=(a,int(slopes[j]))
            if choice and (init-minimum)*n>94 and minimum<init*.95:
                a,slope=choice
                steps.append([start,n,a,b,slope])
                v[:,b]-=(slope*v[:,a]+8)>>4
        y[start:i]=v
    assert i==len(y)
    return steps[::-1]

def reverse_temporal(d,m,l):
    # An integer midpoint departure predicts the acceleration of a cubic.
    # Only use triples where every omitted quaternion component is unchanged.
    if 'qc' not in d or 'xyz' not in d:return None
    w=l['signs'][2];n=len(m['frames'])
    signs=d['signs'].reshape(n,w)
    corr=d['qc'].astype('i4').reshape(n,w,4)
    select=(np.arange(4)!=((signs&3)[:,:,None]))
    cc=corr[select].reshape(n,w,3)
    yes=(signs[2:]==signs[1:-1])&(signs[2:]==signs[:-2])
    approx=np.zeros((n,w,3),'i4')
    approx[2:]=np.where(yes[:,:,None],-4*(cc[:-2]+cc[1:-1]),0)
    # Express the residual of the second difference directly.
    z=d['xyz'].reshape(n,w,3)
    diff=np.diff(z.astype('i4'),axis=0,n=2,prepend=np.zeros((2,w,3),'i4'))
    if np.log2(1.5+abs(diff-approx)).sum()+w>=np.log2(1.5+abs(diff)).sum():return None
    d['xyz']=(diff-approx).cumsum(0).cumsum(0).astype('i2')
    return True

def static(root,dest,name):
    d,m,l=flat(root,name)
    if name=='materials.bin':
        sizes=[k[0] for k in m['spans']]
        fields={'ink':[1,0,2,5,3,4]}
    else:
        sizes=[k[1] for k in m['objects']]
        fields={'p':[0,1,2],'w':[0,1]}
    lift={};spatial={}
    out=Packet()
    for k,y in d.items():
        if k in fields:
            changes=adapt(y.reshape(-1,l[k][2]),sizes,fields[k])
            if changes:lift[k]=changes
            ops=predict(y,l[k][2],sizes)
            if ops:spatial[k]=ops
        out.add(k,y,*l[k][2:])
    out.finish(dest/name,**m,spatial=spatial,lift=lift)
    print(name,'lifts',sum(map(len,lift.values())),flush=True)

def build(src,tgt,allfields=False):
    root=OUT/('raw-'+src);dest=OUT/('raw-'+tgt)
    assert dest!=root
    dest.mkdir(exist_ok=True)
    t=time.monotonic()
    for file in root.iterdir():
        name=file.name
        if name in ['materials.bin','rig.bin']:
            static(root,dest,name)
        elif allfields and name.endswith('.pose.bin'):
            d,m,l=packet_read(file)
            if reverse_temporal(d,m,l):
                out=Packet()
                for k,y in d.items():out.add(k,y,*l[k][2:])
                out.finish(dest/name,**m,acceleration=True)
            else:copyfile(file,dest/name)
        else:copyfile(file,dest/name)
    print('seconds',round(time.monotonic()-t,3))
if __name__=='__main__':build(*sys.argv[1:])
