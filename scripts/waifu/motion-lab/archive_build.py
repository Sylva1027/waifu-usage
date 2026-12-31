"""Add off-catalogue takes to a published pack without rebuilding its shared dictionaries."""
from archive_tail import A,EXTRA
from build import *
from retune import packet_read
from local import pivots
from surface import Surface
import archive_ink
from shutil import copyfile
from hashlib import sha256

def frozen(ids):
    class Bank(dict):
        def __init__(self):
            self.new={}
        def __missing__(self,h):
            a=quant(data(h),32767)
            key=sha256(a.tobytes()).digest()
            i=ids.get(key)
            if i is None:
                i=count+len(self.new)
                self.new[i]=a
            self[h]=i
            return i
    count=ids['count']
    return Bank()

def maps(t,rig):
    parts=meta(t)['objects']
    lut={o['name']:o for o in meta('stride')['objects']}
    for k in TAKES:
        for item in meta(k)['objects']:lut.setdefault(item['name'],item)
    locked={}
    for o in parts:
        key=o['name']
        a=lut[key]
        for field in ('count','groups','weight','mode','file'):
            assert o.get(field)==a.get(field),(t,key,field)
        if a.get('base')!=o.get('base'):
            # Numerical differences smaller than a single mesh quantization interval.
            assert np.max(abs(data(a['base'])-data(o['base'])))<.00005,(t,key)
        i=rig['labels'].index(key)
        locked[key]=[o['start'],rig['objects'][i][0],o['count']]
    assert all(np.array_equal(x,y)for x,y in zip(pivots(t),pivots('stride')))
    return list(locked.values())
def add_materials(surf,t,dst,rig,attr,pigment,index):
    mesh=read(A/(t+'.mesh.json'))
    mapping=maps(t,rig)
    rgb=np.fromfile(A/(t+'.attr16'),'u2').reshape(-1,6)
    for x,y,n in mapping:assert np.array_equal(rgb[x:x+n],attr[y:y+n]),(t,x,y,n)
    body={k:mesh[k] for k in ('vertices','triangles','batches')}
    values=read(A/(t+'.materials.json'))
    flat={}
    for row in body['batches']:
        label=row['label']
        if label not in pigment['modes'] and label not in pigment['constants']:
            assert values[label]['Emission'][0]=='EMISSION'
            flat[label]=values[label]['Emission'][2][0][1][:3]
    if flat:body['flat']=flat
    packet=Packet()
    body=surf.emit(t,packet,dict(body,mapping=mapping))
    packet.finish(dst/('mesh'+str(index)+'.bin'),**body)
    return mapping
def build_extra(variant,name):
    initial=time.monotonic()
    src=OUT/('raw-'+variant);dst=OUT/('raw-'+name)
    dst.mkdir(exist_ok=True)
    files=list(src.glob('*'))
    assert src!=dst and all(p.is_file()for p in files)
    for f in files:copyfile(f,dst/f.name)
    db=read(src/'schedule.json')
    colours=read(L/'web'/'pigments.json')
    rig=packet_read(src/'rig.bin')[1]
    shape,info,_=packet_read(src/'shapes.bin')
    registry={sha256(x.tobytes()).digest():int(k)for k,x in shape.items()}
    registry['count']=info['count']
    ids={name:i for i,name in enumerate(rig['labels'])}
    surface=Surface(A)
    surface.base=packet_read(src/'materials.bin')[0]['fixed']
    v=np.fromfile(L/'web'/'shared.paint','u1').reshape(6,2,-1).astype('u2')
    attr=np.zeros((rig['n'],6),'u2')
    attr[:,4]=60494
    attr[:v.shape[2]]=(v[:,0]+(v[:,1]<<8)).T
    first=1+max(row['mesh'] for row in db['segments'].values())
    direct=os.environ.get('MOTION_CONTROLS')=='1'
    faces=None if direct else archive_ink.load(src)
    # Refuse to rebuild the installed shader for a previously unknown expression.
    previous=len(TAKES)
    try:
        TAKES.extend(EXTRA)
        ops,bindings,num=programs()
        assert num==rig['uniforms']and json.loads(json.dumps(ops))==rig['ops']
    finally:del TAKES[previous:]
    stats={};witness=[]
    for j,t in enumerate(EXTRA):
        clock=time.monotonic()
        frames=read(A/(t+'.frames.json'))
        assert t not in db['clips'] and t not in db['segments']
        face={'patched':0}if direct else archive_ink.export(t,faces,dst)
        ix=first+j
        mapping=add_materials(surface,t,dst,rig,attr,colours,ix)
        bank=frozen(registry)
        stats[t]=motion(t,ids,rig['objects'],bindings[t],np.asarray(rig['scales']),dst,bank,136,variant)
        if bank.new:
            file=dst/(t+'.pose.bin')
            d,m,types=packet_read(file)
            out=Packet()
            for k,value in d.items():out.add(k,value,*types[k][2:])
            for k,a in bank.new.items():out.add('extra'+str(k),a,3)
            out.finish(file,**m)
        db['clips'][t]=[[t,i] for i in range(len(frames))]
        db['segments'][t]=dict(take=t,first=frames[0],last=frames[-1],frames=len(frames),mesh=ix)
        stats[t].update(newShapes=len(bank.new),face=face,ms=round(1000*(time.monotonic()-clock)))
        if direct:continue
        p=np.load(D/(t+'.npz'));at=p['idx']
        order=np.full(len(at),-1,np.int32)
        for start,to,n in mapping:
            a,b=np.searchsorted(at,[start,start+n])
            order[a:b]=at[a:b]+to-start
        assert order.min()>=0 and len(np.unique(order))==len(order)
        assert len(p['times'])>len(frames)
        witness.append(dict(take=t,indices=order.tolist(),times=p['times'].tolist()))
        print(t,len(frames),len(bank.new),face['patched'],stats[t]['ms'],flush=True)
    db['additional']=EXTRA
    if not direct:save(OUT/'other'/'witness-extra.json',witness)
    save(dst/'schedule.json',db)
    save(A/('addition-'+variant+'.json'),dict(actions=stats,totalMs=round(1000*(time.monotonic()-initial))))
if __name__=='__main__':build_extra(*sys.argv[1:3])
