"""Lossless spatial redundancy test on GLM's quantized global modes.
The on-wire transformations already have exact inverses in packet.mjs.
No retraining or new shader. The original GLM reference packet remains untouched.
"""
from glm_source import dest,read,save
from retune import packet_read
from lattice import predict
from predict import adapt
from packet import Packet
import numpy as np
import time,sys
from shutil import copyfile


def groups(root,conf):
    data=packet_read(root/'bind.bin')[0]
    rows=data['block'].reshape(-1,4).astype(int)
    pieces={'bind':[int(q[1])for q in rows]}
    batch=[]
    k=n=0
    for _,count,r,s in rows:
        for f in (r,s):
            if not f:continue
            batch.append(int(f*count))
            n+=count*f
            if n==conf['sizes'][k]:
                pieces['mode'+str(k)]=batch
                k+=1
                batch=[];n=0
    assert not batch and k==len(conf['sizes'])
    return pieces


def convert(source,target,sizes,field,method):
    d,m,l=packet_read(source)
    assert not m.get('spatial')
    # Fit a single stride per patch and type, shared by its modes.
    y=d[field]
    cols=l[field][2]
    if 'lift' in method:
        spans=adapt(y.reshape(-1,cols),sizes,list(range(cols)))
        if spans:m['lift']={field:spans}
    if 'spatial' in method:
        ops=predict(y,cols,sizes)
        if ops:m['spatial']={field:ops}
    p=Packet()
    for k,x in d.items():
        p.add(k,x,*l[k][2:])
    p.finish(target,**m)


def build(base,name,method,subset=None):
    root=dest/base
    copy=dest/name
    assert root!=copy
    copy.mkdir(parents=True,exist_ok=True)
    conf=read(root/'codec.json')
    conf.update(name=name,predictor=method,parent=base)
    split=groups(root,conf)
    start=time.monotonic()
    for key,sizes in split.items():
        if subset and key not in subset:continue
        f=key+'.bin'
        convert(root/f,copy/f,sizes,'base' if key=='bind' else 'mode',method)
        print(name,key,round(time.monotonic()-start,1),flush=True)
    if not subset:
        for k in ['parent','patch',*conf['ids']]:
            copyfile(root/(k+'.bin'),copy/(k+'.bin'))
    save(copy/'codec.json',conf)


if __name__=='__main__':
    build(*sys.argv[1:4],subset=sys.argv[4:])
