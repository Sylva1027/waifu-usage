"""Rate-distortion sweep. Rebuild only the side streams affected by each change."""
from retune import *
from packet import quant
from corpus import save,read
# Locked before measuring these variants. Basis rank stays fixed. The template
# can include archived clips, so a future addition never recodes the base role.
LEVELS={
    'satin': ('mint',16384,1,13,False,1),
    'lilac': ('mint',8192,4,13,True,1),
    'iris': ('mint',4096,4,12,True,1),
    'ochre': ('mist',4096,4,12,True,1),
    'fern': ('mist',2048,8,11,True,1),
    'reed': ('mint',1024,16,11,True,2),
}
def repack(file,target,rate):
    source,tail_scale,shape_step,bits,quat,q_step=rate
    name=file.name
    if name not in ['shapes.bin','tail.bin']and not name.endswith('.pose.bin'):
        copyfile(file,target)
        return
    d,m,l=packet_read(file)
    p=Packet()
    if name=='shapes.bin':
        m['step']=shape_step
        for k,v in d.items():p.add(k,np.rint(v.astype('f8')/shape_step).astype(v.dtype),*l[k][2:])
    elif name=='tail.bin':
        a,b=m['vmax'],(1<<bits)-1
        m['vmax']=b
        d['s']=(d['s'].astype('f8')*(a/b)**2).astype('f4')
        for key in ('rows','modes'):
            d[key]=quant(d[key].astype('f8'),b/a)
        for k,v in d.items():p.add(k,v,*l[k][2:])
    else:
        t=m['take']
        rank=l['coef'][2]//3
        with np.load(OUT/'tail'/f'{t}.{rank}.npz')as y:
            n=len(m['frames'])
            assert np.array_equal(y['frames'][:n],m['frames'])
            d['coef']=quant(y['w'][:n]*32767,tail_scale,'i4')
        m['tailScale']=tail_scale
        for k,v in d.items():
            if k=='q' and quat:
                w=l[k][2]//4
                scale=m['spline']['q']['scale']
                q=v.astype('f8').reshape(-1,4)/scale
                main=np.argmax(abs(q),1)
                ix=np.arange(len(main))
                which=(main+4*(q[ix,main]<0)).astype('u1')
                xyz=q[np.arange(4)[None,:]!=main[:,None]].reshape(-1,3)
                m['omitted']=q_step
                p.add('signs',which,w,1)
                p.add('xyz',quant(xyz,scale/q_step),3*w,2)
            elif k.startswith('extra'):
                p.add(k,np.rint(v.astype('f8')/shape_step).astype(v.dtype),*l[k][2:])
            else:p.add(k,v,*l[k][2:])
        if any(k.startswith('extra') for k in d):m['step']=shape_step
    p.finish(target,**m)
def build(label,src=None,target=None):
    t0=time.monotonic()
    rate=LEVELS[label]
    src=src or rate[0];target=target or label
    folder=OUT/('raw-'+src)
    dest=OUT/('raw-'+target)
    assert src!=target
    dest.mkdir(exist_ok=True)
    for file in folder.iterdir():
        if label=='satin':copyfile(file,dest/file.name)
        else:repack(file,dest/file.name,rate)
    print(src,'->',target,rate,round(time.monotonic()-t0,2),flush=True)
if __name__=='__main__':
    for arg in sys.argv[1:]: build(*arg.split(':'))
