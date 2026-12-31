"""Try to restore missing tail input from already-transmitted bones or pre-simulation shape controls."""
from cue_test import *
from skin import prepare,dual,norm
from local import load
from collections import Counter
def guide(k,f,h,compiled):
    binding=np.load(folder/(k+'.binding.npz'))
    meta=read(folder/(k+'.binding.json'))
    d=load(k)
    mask=d['times']%5==0
    assert np.array_equal(f,d['times'][mask]//5)
    delta=d['delta'][mask]
    if k=='hold':
        # The pre-R source only carries a neutral skeleton. The release bank
        # constructed these 11 plumes at run time in gemini-p1-2/hold/pose_hold.py.
        # Transmit a root per pose. No archived centreline after that root is used.
        p=binding['p6'][:5232].reshape(109,48,3).mean(1,dtype='f8')
        arc=np.linalg.norm(np.diff(p,axis=0),axis=1)
        t=np.r_[0.,arc.cumsum()]/arc.sum()
        u=(t[:-1]+t[1:])*.5
        a=np.deg2rad(np.interp(u,[0,.18,.43,.65,.85,1],[59,31,11,12,35,149]))
        e=np.deg2rad(np.interp(u,[0,.15,.42,.7,.86,1],[6,-42,-68,-57,-7,54])+3*(f[:,None]-6))
        dr=np.stack([np.sin(a)*np.cos(e),-np.cos(a)*np.cos(e),np.sin(e)],2)
        with np.load(R/'takes'/k/'tracks.npz')as z:anchor=z['old'][f-h['first'],:1]
        if compiled:
            packet=Packet();packet.add('root',quant(anchor,65536,'i4'),3,2);packet.finish(folder/(k+'.driver.bin'))
            anchor=np.rint(anchor*65536)/65536
        return 'analytic',anchor+np.cumsum(np.pad(dr*arc[None,:,None],((0,0),(1,0),(0,0))),axis=1)
    if 'values' in binding:
        group='morph'
        z=f-meta['frames'][0]
        if z.min()<0 or z.max()>=len(binding['values']):return None
        w=binding['values'][z].copy()
        x=binding['centres']
        a=binding['matrices'][z,:3]
        if compiled:
            w=np.rint(w*4096)/4096
            a=np.rint(a*65536)/65536
            x=np.rint(x*32768)/32768
        if 'relative'in meta:
            weights=np.zeros_like(w);weights[:,0]=1
            for j,target in enumerate(meta['relative'][1:],1):
                weights[:,target]-=w[:,j]
                weights[:,j]+=w[:,j]
            w=weights
        else:w[:,0]=1-w[:,1:].sum(1)
        y=(w@x.reshape(len(x),-1)).reshape(-1,109,3)
        if compiled:
            p=Packet()
            p.add('C',quant(x,32768,'i4'),327,1)
            p.finish(folder/(k+'.basis.bin'))
            p=Packet()
            p.add('A',quant(a,65536,'i4'),12,2)
            p.add('selection',quant(w,4096),len(x),2)
            p.finish(folder/(k+'.driver.bin'))
        return group,y@a[:,:,:3].transpose(0,2,1)+a[:,None,:,3]
    # For an armature-driven tail, recover the guide from the *final* G skeleton.
    names=read(OUT/'rig_export'/(k+'.json'))['bones']
    ix=[names.index(c)for c in meta['objects'][6]['groups']]
    _,q,v,s=prepare(d['bones'][mask].astype('f8'))
    w=binding['w6'][:5232].astype('f8')
    pos=binding['p6'][:5232].astype('f8')
    if compiled:
        pos=np.rint(pos*16384)/16384
        w=np.rint(w*16384);w/=w.sum(1,keepdims=True)
        p=Packet()
        p.add('p',quant(pos,16384,'i4'),3,1)
        p.add('w',quant(w[:,:2],16384),2,1)
        p.finish(folder/(k+'.basis.bin'))
    def calc(seq):
        return dual(q[seq][:,ix],v[seq][:,ix],s[seq][:,ix],w,pos).reshape(-1,109,48,3).mean(2)
    pred=np.concatenate([calc(l)for l in np.array_split(np.arange(len(f)),max(1,len(f)//16))])
    return 'bone',(pred-delta[:,None,:,3])@delta[:,:,:3]
def check():
    results={}
    for k,f,part,raw,i in segments():
        root=R/'takes'/k
        if not (root/'tracks.npz').exists():continue
        h=read(root/'done.json')
        n=f-h['first']
        with np.load(root/'tracks.npz')as z:
            original,b,ctrl=[z[t][n].astype('f8')for t in ('old','new','controls')]
        a=guide(k,f,h,False)
        if not a:
            results[k]=dict(fail='range',n=len(f))
            continue
        group,y=a
        _,c=guide(k,f,h,True)
        code=h['job'].get('style',k)
        controls=np.rint(ctrl*scales)/scales
        def play(ref,ctl,refine=True):
            return np.stack([drive(reference(code,int(num),x) if refine else x,Cue(*values))for num,x,values in zip(f,ref,ctl)])
        # The landing archive predates the special reference splice. Keep the
        # earlier exact-replay diagnostic in study.json and record this exception.
        x=play(c,controls,k!='landing')
        centers=raw[next(j for j,t in enumerate(part)if t['name']=='V3 Tail main')][i,:5232].reshape(len(i),109,48,3).mean(2,dtype='f8')
        results[k]=dict(n=len(f),group=group,recovered=error(y,original),quant=error(c,original),replay=error(x,b),final=error(x,centers,True),
                raw=error(play(original,ctrl,False),b),loose=error(c,original,True))
        print(k,len(f),group,*[round(x[2],6)for x in list(results[k].values())[2:]],flush=True)
    save(folder/'recovered.json',results)
if __name__=='__main__':check()
