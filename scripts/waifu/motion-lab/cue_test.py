"""Audit how much of the final tail is specified by the nine historical acting cues.

Run as its own process since the old project's 'score' module owns that name.
All old tracks and source jobs are read-only. Rigid alignment is a diagnostic
oracle; it is *not* an animation codec or a runtime input.
"""
from tail_study import segments
from corpus import T, OUT, read, save
from packet import Packet,quant
from pathlib import Path
import numpy as np
import os, sys, time

R=T.parent/'gemini-tail-R'
sys.path.insert(0,str(R))
from bend import Cue,drive
from action import reference
folder=OUT/'cue'
folder.mkdir(exist_ok=True)
scales=np.array([8192,64,64,64,64,64,8192,8192,64])
def error(x,y,movable=False):
    if movable:
        a=x-x.mean(1,keepdims=True)
        b=y-y.mean(1,keepdims=True)
        u,s,v=np.linalg.svd(a.transpose(0,2,1)@b)
        rot=u@v
        u[:,:,-1]*=np.sign(np.linalg.det(rot))[:,None]
        x=(a@(u@v))+y.mean(1,keepdims=True)
    e=np.linalg.norm(x-y,axis=2)
    return [float(np.sqrt(np.mean(e**2))),float(np.percentile(e,99)),float(e.max())]
def assess():
    stats={}
    for k,f,part,raw,i in segments():
        root=R/'takes'/k
        if not (root/'tracks.npz').exists():continue
        h=read(root/'done.json')
        n=f-h['first']
        with np.load(root/'tracks.npz')as z:
            if n.min()<0 or n.max()>=len(z['old']):
                stats[k]=dict(fail='range',n=len(f));continue
            a,b,q=[z[t][n].astype('f8') for t in ('old','new','controls')]
        code=h['job'].get('style',k)
        centers=raw[next(j for j,t in enumerate(part)if t['name']=='V3 Tail main')][i,:5232].reshape(len(i),109,48,3).mean(2,dtype='f8')
        control=quant(q,scales)
        stable=np.broadcast_to(a[0],a.shape)
        def play(ref,ctl):
            return np.stack([drive(reference(code,int(num),x),Cue(*values))for num,x,values in zip(f,ref,ctl)])
        exact=play(a,q);curve=play(a,control/scales)
        static=play(stable,control/scales)
        stats[k]=dict(n=len(f),replay=error(exact,b),quantized=error(curve,b),final=error(curve,centers,True),
                      constant=error(static,centers,True),oldOnly=error(a,centers,True))
        data=Packet();data.add('controls',control,9,2)
        data.finish(folder/(k+'.control.bin'),frame=f.tolist(),code=code)
        data=Packet();data.add('old',quant(a,32768,'i4'),327,2)
        data.finish(folder/(k+'.guide.bin'))
        print(k,len(f),*[round(x[2],6)for x in list(stats[k].values())[1:]],flush=True)
    save(folder/'study.json',stats)
if __name__=='__main__':assess()
