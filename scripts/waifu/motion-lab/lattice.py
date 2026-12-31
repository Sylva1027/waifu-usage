"""Predict adjacent vertices and spend tail precision according to zone contribution.

These passes operate on the small rig interchange only. They do not touch Blender or
T1.8. Decoding the spatial predictor is exact modulo the original integer width.
"""
from retune import packet_read
from packet import Packet,quant
from corpus import OUT,read,save
from collections import defaultdict
from shutil import copyfile
import numpy as np, sys,time

# template, vertex prediction, tail tolerated component, precision of sections, repeat removal
SPECS={
    'rill': ('iris',True,0,12,False),
    'pool': ('iris',True,.00002,11,True),
    'river':('iris',True,.00006,10,True),
    'spray':('fern',True,.00005,10,True),
    'pearl':('lilac',True,.00003,11,True),
    'jade': ('iris',True,.00006,10,True),
    'amber':('ochre',True,.00006,10,True),
}
def predict(a,cols,sizes):
    full=a.reshape(-1,cols)
    from_row=0;active=[]
    # For each mesh determine the longitudinal stride, including two interleaved layers.
    for n in sizes:
        v=full[from_row:from_row+n]
        first=from_row
        from_row+=n
        if n<72:continue
        d=np.diff(v.astype('i4'),axis=0)
        if not d.any():continue
        entropy=np.log2(1.25+abs(d)).mean()
        if entropy<.45:continue
        # Candidate ring widths. The decision is local to this part of the mesh.
        top=min(n//4,400)
        widths=[j for j in range(1,top+1)if j<=12 or n%j==0 or j<40 or j%8==0]
        sel=np.arange(len(d)) if n<384 else np.linspace(0,len(d)-1,384,dtype=int)
        delta=sel[None,:]-np.array(widths)[:,None]
        v0=d[sel][None,:,:]
        residue=np.where(delta[:,:,None]>0,v0-d[delta],v0)
        scores=np.log2(1.25+abs(residue)).mean((1,2))
        index=int(scores.argmin());s=widths[index]
        if scores[index]+.125>=entropy:continue
        # Forecast against original data. Avoid a recurrence in the encoder.
        y=v.copy()
        v[s:]=y[s:]-y[:-s]
        active.append([first,n,s])
    assert from_row==len(full)
    return active

def rewrite(source,dst,extended=False):
    for key in (['rig','materials','shapes']if extended else ['rig','materials']):
        f=key+'.bin'
        d,m,l=packet_read(source/f);ops={}
        if key=='rig':
            spans=[obj[1]for obj in m['objects']]
            fields=['p','w']
        elif key=='materials':
            spans=[v[0]for v in m['spans']]
            fields=['ink']
        else:
            fields=set(d)
        p=Packet()
        for k,x in d.items():
            if k in fields:
                pred=predict(x,l[k][2],[len(x)//l[k][2]] if key=='shapes' else spans)
                if pred:ops[k]=pred
            p.add(k,x,*l[k][2:])
        p.finish(dst/f,**m,spatial=ops)
        print('predicted',key,sum(map(len,ops.values())),flush=True)

def tailoring(data,meta,rank,max_mov,threshold,bits):
    # A station has pose = (coeff @ rows) * s * modes. For each coefficient
    # use a power-of-two step so a small channel never consumes the budget of a large one.
    old=meta['vmax']
    limit=2**bits-1
    data['modes']=quant(data['modes'].astype('f8'),limit/old)
    data['s']=(data['s'].astype('f8')*(old/limit)).astype('f4')
    meta['vmax']=limit
    cap=np.asarray(max_mov,dtype='f4')
    assert len(cap)==rank
    estimate=data['s'].astype('f8')[:,None]*limit*cap[None,:].astype('f8')
    scale=np.ones_like(estimate)
    for _ in range(14):scale=np.where(2*scale*estimate<=threshold,scale*2,scale)
    y=data['rows'].reshape(-1,rank)
    a=quant(y.astype('f8'),1/scale)
    assert np.max(abs(a.astype('f8')*scale))<=16384
    data['rows']=a
    meta['quant']={'cap':cap.tolist(),'max':threshold}
    print('basis reduction',round(np.log2(scale).mean(),2),'bits/cell',flush=True)
def move_pool(src,dst,takes,d,meta,shared):
    catalog=defaultdict(list);rows={};count=0;rate=None;cols=None
    for t in takes:
        file=t+'.pose.bin'
        x,m,l=packet_read(src/file)
        n=len(m['frames'])
        if rate is None:rate=m['tailScale'];cols=l['coef'][2]
        assert rate==m['tailScale'] and cols==l['coef'][2]
        z=np.column_stack([x['coef'].reshape(n,-1),x['origin'].reshape(n,-1)])
        rows[t]=[r.tobytes()for r in z]
        for key in set(rows[t]):catalog[key].append(t)
        count+=n
    basis={}
    for t in takes:
        for key in rows[t]:
            if shared and len(catalog[key])>=2:basis.setdefault(key,len(basis))
    max_mov=np.abs(np.frombuffer(b''.join(catalog),'<i4').reshape(-1,cols+3)[:,:cols].reshape(-1,cols//3)).max(0)/rate
    if not basis:return max_mov
    full=np.frombuffer(b''.join(basis),'<i4').reshape(-1,cols+3)
    d['bankC']=full[:,:cols]
    d['bankO']=full[:,cols:]
    total=0
    for t in takes:
        file=t+'.pose.bin'
        x,m,l=packet_read(src/file)
        ix=[];local={}
        for row in rows[t]:
            ix.append(-1-basis[row] if row in basis else local.setdefault(row,len(local)))
        if len(local)==len(ix):continue
        p=Packet()
        z=np.frombuffer(b''.join(local),'<i4').reshape(-1,cols+3)
        total+=len(z)
        p.add('link',np.array(ix,'i2'),1,1)
        x['coef']=z[:,:cols]
        x['origin']=z[:,cols:]
        for k,v in x.items():p.add(k,v,*l[k][2:])
        p.finish(dst/file,**m)
    print('tail rows',count,len(basis),len(catalog),flush=True)
    return max_mov
def compile(profile,base=None,target=None):
    srcName,spatial,threshold,bits,shared=SPECS[profile]
    src=OUT/('raw-'+(base or srcName))
    dst=OUT/('raw-'+(target or profile))
    assert src!=dst
    dst.mkdir(exist_ok=True)
    for file in src.iterdir():copyfile(file,dst/file.name)
    if spatial:rewrite(src,dst,profile in ['pearl','jade','amber'])
    if threshold or shared:
        # Use the original 58-take catalogue to fit. Every new clip stays self-contained.
        db=read(src/'schedule.json')
        takes=list(dict.fromkeys(r['take']for r in db['segments'].values()if r['take'] not in db.get('additional',[])))
        d,m,l=packet_read(OUT/'raw-mint'/'tail.bin')
        rank=m['rank']
        cap=move_pool(src,dst,takes,d,m,shared)
        if threshold:tailoring(d,m,rank,cap,threshold,bits)
        p=Packet()
        for k,v in d.items():
            if k.startswith('bank'):p.add(k,v,v.shape[1],2)
            else:p.add(k,v,*l[k][2:])
        p.finish(dst/'tail.bin',**m)
    print('ready',src.name,dst.name,flush=True)
if __name__=='__main__':
    for key in sys.argv[1:]:
        t=time.perf_counter()
        compile(*key.split(':'))
        print('compile',key,round(time.perf_counter()-t,2))
