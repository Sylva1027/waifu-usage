"""Compile declarative pencil lines from Blender, sharing the skin signals.
No retessellated facial samples. No lookups keyed by the display rate.
"""
from corpus import read, save, OUT, T
from splines import Spline
from retune import packet_read
from packet import Packet, quant
from shutil import copyfile
from collections import Counter
from pathlib import Path
import numpy as np
import time, sys

src=OUT/'ink-source'
D=OUT/'rig_export'
Q=131072

class Shapes:
    def __init__(self,base=None):
        self.base=base
        self.used={}
        self.points=[]
        self.count=0
    def get(self,points):
        k=points.tobytes()
        if self.base is not None and k in self.base.used:return self.base.used[k]
        if k in self.used:return self.used[k]
        slot=self.count if not self.base else -1-self.count
        self.used[k]=slot
        self.count+=len(points)
        self.points.append(points)
        return slot
    def write(self,p):
        if self.points:p.add('pen',np.vstack(self.points),4)

def source_channels(t):
    # Reproduce the encoder's de-duplication in the same traversal order, then
    # require correspondence of the full signal, including quarter-frame knots.
    spline=Spline(t,None)
    data=spline.fields('values')
    expr=np.concatenate([v for v in data if v is not None])
    used={}
    labels={}
    size=sum(len(v)for v in data[:3])
    for o in read(D/(t+'.json'))['objects']:
        for j,h,label in o.get('shapes',[]):
            v=quant(expr[:,j],32760)
            if not np.any(v)and not (' open 0.0 'in label and label.startswith(('P12 ','P0 '))):continue
            index=used.setdefault(v.tobytes(),len(used))
            labels.setdefault(label,set()).add(index)
    table=np.stack([np.frombuffer(k,'<i2')[:size] for k in used])if used else np.empty((0,size),'i2')
    frames=spline.frames
    values=np.load(src/(t+'.npy'))
    mask=spline.k
    # The independently evaluated 30 Hz witnesses are excluded from fitting.
    values=np.concatenate((values[:len(mask)][mask],values[len(mask):]))
    assert len(values)==size
    return spline,labels,table,values

def fit(t,base,pack,summary):
    spline,labels,table,signals=source_channels(t)
    frames=spline.frames
    m=pack
    assert len(table)==m['cols'] and frames[:len(m['frames'])].tolist()==m['frames']
    w=spline.where
    K=len(frames)
    full=4*K
    def grid(x):
        key=x[:K]
        y=np.repeat(key[:,None],4,axis=1)
        y[w,2]=x[K:K+len(w)]
        y[w,1::2]=x[K+len(w):].reshape(-1,2)
        return y.ravel()
    extra={}
    special=src/(t+'.special')
    spin=set()
    lines=[]
    curves=read(src/(t+'.json'))
    if special.exists():
        for item in read(special):
            xs=[z[0]for z in item['visible']if z[1]and z[2]]
            low,high=int(min(xs)),int(max(xs))
            spin.update(range(low,high+1))
            lines.append({**item,'keys':item['controls'],'poly':True})
    lines+=curves
    instructions=[]
    assert len(curves)==24
    for i,r in enumerate(lines):
        spiral=r.get('poly',False)
        if not spiral:
            assert r['res']==4 and r['endpoint'] and r['rings']==8 and r['caps'] and r['order']==4 and set(r['weight'])=={1}
        else:assert r['rings']==10
        data=np.array([row['values'] for row in r['keys']])
        assert np.all(data[:,:,4]==0) and data.shape[1]==r['n']
        data=data[:,:,:4].copy()
        data[:,:,3]*=r['depth']
        v=quant(data,Q,'i4')
        mode=2 if spiral else 1 if r['name'].startswith('Guide Iris outline')else 0
        specs=[mode,r['n'],r['material'],base.get(v[0])]
        if spiral:
            phase=np.zeros((full,len(data)))
            slots={int(f):j for j,f in enumerate(frames)}
            for f,shown,camera,z,channels in r['visible']:
                if int(f)not in slots or not shown or not camera:continue
                for j,a in channels: phase[4*slots[int(f)]+int(4*(f%1)),j]=a
            # A discrete visibility change never interpolates *to* an absent signal.
            for j in range(1,K):
                if frames[j] in spin and frames[j-1]not in spin:continue
                if frames[j]not in spin and frames[j-1]in spin:phase[4*j]=phase[4*j-1]
        for j,h in enumerate(r['keys'][1:],1):
            key=h['name']
            close=int(' open 0.0 ' in key) if ' open 'in key and key.startswith(('P0 ','P12 '))else -1
            if spiral:
                code=quant(phase[:,j],32760)
                observed=None
            else:
                channel=h['channel']
                y=signals[:,channel] if channel>=0 else np.zeros(signals.shape[0])
                observed=quant(y,32760)
                code=grid(observed)
            ref=-1
            if np.any(code):
                if observed is not None:
                    for candidate in sorted(labels.get(key,[])):
                        if np.max(abs(table[candidate].astype('i4')-observed))<=1:
                            ref=candidate;break
                    if ref<0:
                        for candidate,row in enumerate(table):
                            if np.array_equal(observed,row):
                                ref=candidate;break
                if ref<0:
                    summary['separate'][key]+=1
                    ref=-2-extra.setdefault(code.tobytes(),len(extra))
                else:summary['shared']+=1
            elif close!=1:continue
            delta=v[j]-v[0]
            if np.any(delta):specs.append([base.get(delta),ref,close])
        instructions.append(specs)
    table=np.array([np.frombuffer(k,'<i2')for k in extra],'<i2').reshape(-1,K,4)
    return instructions,table,frames,spin

def build(label,name):
    root=OUT/('raw-'+label)
    dst=OUT/('raw-'+name)
    assert root!=dst
    dst.mkdir(exist_ok=True)
    db=read(root/'schedule.json')
    for f in root.iterdir():
        if f.name!='face.bin' and not f.name.endswith('.ink.bin'):copyfile(f,dst/f.name)
    shapes=Shapes()
    templates=[]
    summary={'shared':0,'separate':Counter()}
    for t in dict.fromkeys(v['take'] for v in db['segments'].values()):
        additional=t in db.get('additional',[])
        store=Shapes(shapes)if additional else shapes
        m=packet_read(root/(t+'.pose.bin'))[1]
        proto,local,frames,spin=fit(t,store,m,summary)
        if not additional:
            if proto not in templates:templates.append(proto)
            idx=templates.index(proto)
        else:idx=proto
        for tag,z in db['segments'].items():
            if z['take']!=t:continue
            path=tag+'.ink.bin'
            if (root/path).exists():
                _,info,_=packet_read(root/path)
                blink=bool(info['frames'][1][0])
            else:
                # The original costume metadata provides visibility bits only.
                # This path does not fit or store a tessellated pencil-line bank.
                info=read((OUT/'appendage' if additional else T/'gemlook18'/'web')/(tag+'.mesh.json'))
                blink=not additional and any(info['curves']['closed'])
            s=np.searchsorted(frames,z['first'])
            n=z['frames']
            assert n>0 and frames[s+n-1]==z['last']
            p=Packet()
            if additional:store.write(p)
            keys=local[:,s:s+n]
            if len(keys):p.add('penkeys',keys)
            local_spin=[j for j,v in enumerate(frames[s:s+n])if v in spin]
            interval=None if not local_spin else [min(local_spin),max(local_spin)]
            if interval:assert local_spin==list(range(interval[0],interval[1]+1))
            p.finish(dst/path,pen=idx,hidden=info.get('hidden',[])[:n],spin=interval,blink=blink,count=n)
    p=Packet()
    shapes.write(p)
    p.finish(dst/'face.bin',pencil=templates,scale=Q)
    summary.update(points=shapes.count,shapes=len(shapes.used),models=len(templates),local=sum(summary['separate'].values()))
    save(OUT/('pencil-'+name+'.json'),summary)
    print(name,shapes.count,len(shapes.used),len(templates),summary['shared'],summary['local'],summary['separate'].most_common(6))

if __name__=='__main__':build(*sys.argv[1:3])
