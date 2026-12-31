"""Compare the actual JS decoder outputs with independent corrected MDD data.
Double precision transforms are not used to hide Float32 rotation errors.
"""
from glm_source import *
from collections import Counter
import math
def open_decoder(variant):
    global model,info,modes,bind,layout,origin
    model=dest/variant/'decoded'
    info=read(model/'index.json')
    bind=np.fromfile(model/'input.i16','<i2').reshape(-1,8)
    layout=np.fromfile(model/'layout.u32','<u4').reshape(-1,4)
    modes=np.memmap(model/'modes.u32',dtype='<u4',mode='r')
    origin=np.column_stack([bind[:,:3]/np.float32(4096),bind[:,4:7]/np.float32(32767)])
    assert len(layout)==len(blocks) and len(bind)==npoints
def unit(q):return q/np.maximum(1e-8,np.linalg.norm(q,axis=-1,keepdims=True))
def rotation(q):
    x,y,z,w=q.T
    return np.stack([1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w),
              2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w),
              2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)],1).reshape(-1,3,3)
def dense(j,rows,edits):
    a,b=ids[j:j+2];count=b-a
    start,p,q,k=map(int,layout[j])
    v=modes[start:start+count*(p+q)].reshape(count,p+q).T
    xyz=np.empty((p+q,count,3),'f4')
    for d in range(3):xyz[:,:,d]=(v.astype('i4')<<(22-10*d))>>22
    r=rows[:,4*k:4*k+8+p+q]
    tr=r[:,4:7]
    mat=rotation(r[:,:4]).swapaxes(1,2)
    def partial(pos):
        flag=0 if pos else 1
        i,w,src=(0,p,0)if pos else (p,q,3)
        x=origin[a:b,src:src+3]
        if w:
            x=x+(r[:,8+i:8+i+w]@xyz[i:i+w].reshape(w,-1)).reshape(len(rows),count,3)
        else:x=np.broadcast_to(x,(len(rows),count,3))
        if len(edits):
            z=edits[edits[:,1]%2==flag]
            if len(z):
                if not w:x=x.copy()
                x[z[:,0].astype('i4'),z[:,1].astype('i4')//2-a]+=z[:,2:]
        return x@mat
    return partial(True)+tr[:,None,:],unit(partial(False))
def check(key):
    cfg=next(a for a in info['results']if a[0]==key)
    _,n,m=cfg
    reference=sample(key,n)
    rows=np.fromfile(model/(key+'.f32'),'<f4').reshape(n,info['copied'])
    edits=np.fromfile(model/(key+'.patch'),'<f4').reshape(-1,5)
    assert len(edits)==m
    ix=np.argsort(edits[:,1])
    edits=edits[ix]
    limits=np.searchsorted(edits[:,1],ids*2)
    results={}
    def add(label,j,x,thresholds):
        assert np.isfinite(x).all()
        d=np.einsum('ijk,ijk->ij',x,x)
        rec=results.setdefault(label,dict(count=0,sum=0,peak=[0],block=[0],thresholds=thresholds,over=[0]*len(thresholds)))
        maximum=math.sqrt(float(d.max()))
        e=float(d.sum(dtype='f8'))
        rms=math.sqrt(e/d.size)
        if maximum>rec['peak'][0]:
            i,a=np.unravel_index(d.argmax(),d.shape)
            rec['peak']=[maximum,key,int(i),int(ids[j]+a),j,blocks[j]['name']]
        if rms>rec['block'][0]:
            rec['block']=[rms,key,j,blocks[j]['name']]
        rec['sum']+=e;rec['count']+=d.size
        for k,lim in enumerate(thresholds):rec['over'][k]+=int(np.count_nonzero(d>lim*lim))
    for j,b in enumerate(blocks):
        p,q=world(reference,n,j)
        y,z=dense(j,rows,edits[limits[j]:limits[j+1]])
        add('position',j,p-y,[.0035,.006,.01,.02])
        add('normal',j,unit(q)-z,[.05,.1,.2])
        if b['name'].startswith('F2.'):add('face',j,p-y,[.00078,.0016,.0035,.006])
        if b['g']=='013':add('skirt',j,p-y,[.0035,.006,.01])
        if b['name'].startswith('B310.'):add('tail',j,p-y,[.0035,.006,.01])
        if b['name'].startswith('Parts.'):add('hair',j,p-y,[.0035,.006,.01])
    return results
def main(name,jobs):
    open_decoder(name)
    start=time.monotonic()
    results={}
    with ProcessPoolExecutor(max_workers=jobs,initializer=open_decoder,initargs=(name,))as pool:
        for k,r in zip(info['results'],pool.map(check,[s[0]for s in info['results']])):
            results[k[0]]=r
            if len(results)%10==0:print(k[0],len(results),round(time.monotonic()-start,2),flush=True)
    total={}
    for label in next(iter(results.values())):
        records=[r[label]for r in results.values()]
        count=sum(r['count']for r in records)
        err=sum(r['sum']for r in records)
        total[label]=dict(count=count,rms=math.sqrt(err/count),peak=max(r['peak']for r in records),
            block=max(r['block']for r in records),limits=records[0]['thresholds'],
            over=np.sum([r['over']for r in records],axis=0).tolist())
    assert total['position']['count']==info['total']*npoints
    save(dest/name/'verified.json',dict(summary=total,parts=results,elapsed=time.monotonic()-start))
    for k,r in total.items():
        print(k,r['count'],round(r['rms'],8),r['peak'],r['over'])
if __name__=='__main__':main(sys.argv[1],int(sys.argv[2]))
