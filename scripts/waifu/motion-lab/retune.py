"""Change static precision independently of motion. Discard exact repeats first."""
from pathlib import Path
from corpus import OUT
from packet import Packet
from shutil import copyfile
import struct, json, sys, time
import numpy as np

# source, mesh coordinate bits per unit, skin precision, paint levels in sqrt and linear spaces
OPTIONS={
 'fold':('silk',14,16,None),
 'rose':('silk',14,14,[12,12,12,12,15,12]),
 'mint':('grain',13,13,[10,10,10,10,14,10]),
 'mist':('draft',12,11,[9,9,9,9,12,9]),
}
def packet_read(path):
    with path.open('rb')as f:
        sig,n=struct.unpack('<4sI',f.read(8))
        assert sig==b'WM30'
        layout,info=json.loads(f.read(n))
        data={}
        for k,(kind,length,width,diff)in layout.items():
            dtype=np.dtype(kind)
            if diff:
                z=np.fromfile(f,'u1',dtype.itemsize*length).reshape(dtype.itemsize,width,-1).astype('u4')
                y=np.bitwise_or.reduce(z<<(8*np.arange(dtype.itemsize,dtype='u4')[:,None,None]),axis=0)
                a=((y>>1)^(-(y&1))).view('i4')
                for _ in range(diff):a=a.cumsum(1,dtype='i4')
                data[k]=a.T.copy().ravel().astype(kind)
            else:data[k]=np.fromfile(f,kind,length)
        assert not f.read(1)
        return data,info,layout

def compact(path,folder,precision,skin,bits):
    x,rig,layout=packet_read(path/'rig.bin')
    y,paint,_=packet_read(path/'materials.bin')
    tint=y['paint'].reshape(6,2,-1).astype('u2')
    tint=(tint[:,0]+(tint[:,1]<<8)).T.copy()
    p=x['p'].reshape(-1,3);w=x['w'].reshape(-1,2)
    level=2**skin-1
    if skin<16:
        w[:]=np.rint(w.astype('f8')*(level/65535))
        w[:,1]=np.minimum(level-w[:,0],w[:,1])
    # The reverse is applied only once at decode. Identical shells are copied exactly.
    spans=[];paint_kept=[];w_kept=[];dups=[]
    for idx,row in enumerate(rig['objects']):
        first,n=row[:2]
        if row[6]!=3 and row[5]<2.**(-precision):
            mul=2.**(-precision)/row[5]
            p[first:first+n]=np.rint(p[first:first+n]/mul)
            row[5]*=mul
        if first>=len(tint):continue
        assert first+n<=len(tint)
        r=first+n//2
        a,b=tint[first:r],tint[r:first+n]
        dupe=n%2==0 and np.array_equal(a,b)
        end=r if dupe else first+n
        spans.append([end-first,int(dupe)])
        paint_kept.append(tint[first:end])
        if dupe:
            q=p[r:first+n].astype('i4')-p[first:r]
            if np.abs(q).max()<900 and q.size>120:
                p[r:first+n]=q
                dups.append(idx)
    colors=np.concatenate(paint_kept)
    assert len(tint)==sum(m*(1+k) for m,k in spans)
    out=Packet()
    out.add('fixed',y['fixed'],1,1)
    if bits:
        col=colors.astype('f8')/65535.
        col[:,:3]=np.sqrt(col[:,:3])
        colors=np.rint(col*((1<<np.array(bits))-1)).astype('u2')
    out.add('ink',colors,6,1)
    out.finish(folder/'materials.bin',**paint,spans=spans,bits=bits,vertices=len(tint))
    out=Packet()
    for k,a in x.items():out.add(k,a,*layout[k][2:])
    out.finish(folder/'rig.bin',**rig,second=dups,skin=level)
    print('colors',len(tint),'to',len(colors),'second shells',len(dups))

def build(option):
    name,precision,skin,bits=OPTIONS[option]
    src=OUT/('raw-'+name);dst=OUT/('raw-'+option)
    dst.mkdir(exist_ok=True)
    for file in src.glob('*'):
        if file.name not in ('rig.bin','materials.bin'):copyfile(file,dst/file.name)
    compact(src,dst,precision,skin,bits)
if __name__=='__main__':
    for opt in sys.argv[1:]:
        start=time.monotonic();build(opt)
        print(opt,round(time.monotonic()-start,3))
