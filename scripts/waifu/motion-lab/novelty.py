"""Flag near duplicates. Compare rig origin positions and sampled tail centres, not labels."""
from archive_tail import *
from local import load,pivots
from skin import tail_raw
def anchors(t):
    x=load(t)
    keys=x['times']%5==0
    R=x['bones'][keys].astype('f8')
    joint=np.einsum('nmij,mj->nmi',R[:,:,:,:3],pivots(t)[1])+R[:,:,:,3]
    tail=next(o for o in meta(t)['objects']if o['name']=='V3 Tail main')
    pc=tail_raw(t,tail)
    ix=np.clip(x['times'][keys]//5-int(read(OUT/'inspect_nodes'/(t+'.json'))['start']),0,len(pc)-1)
    line=pc[ix,:5232].reshape(len(ix),109,48,3).mean(2)[:,::9]
    M=x['delta'][keys]
    tail=line@M[:,:,:3].transpose(0,2,1)+M[:,None,:,3]
    z=np.concatenate([joint,tail],axis=1)
    return ((z-z[:,:1])/np.sqrt(z.shape[1])).reshape(len(R),-1)
def nearest(test,ref):
    d2=(test**2).sum(1,keepdims=True)-2*test@ref.T+(ref**2).sum(1)
    return np.maximum(0,d2.min(1))**.5
if __name__=='__main__':
    initial=np.concatenate([anchors(t)for t in TAKES])
    x={t:anchors(t)for t in EXTRA}
    orders=[]
    for order in [EXTRA,EXTRA[::-1]]:
        ref=initial;result={}
        for name in order:
            y=x[name]
            near=nearest(y,ref)
            ref=np.concatenate([ref,y])
            result[name]=dict(n=len(y),distinct={str(e):int(np.sum(near>e))for e in [1.e-5,.001,.01,.025,.05]},
                median=float(np.median(near)))
        print(result)
        orders.append(result)
    save(A/'novelty.json',orders)
