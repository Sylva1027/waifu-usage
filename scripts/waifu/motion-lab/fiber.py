"""Factor a global tail subspace into station motion and small local cross sections.
All scores in fit() measure the incremental error against the rank-r global decode.
"""
from build import *
DD=OUT/'tail'

def rings():
    start=0
    for o in meta('stride')['objects']:
        if o['mode']!='tail':continue
        n=o['count'];w=48 if n==10464 else 16
        for i in range(n//(w*2)):
            yield np.arange(w*2)%w+(np.arange(w*2)//w)*(n//2)+start+i*w
        start+=n
    assert start==23840

def fit(rank,max_error,bits=15,write=None):
    begin=time.perf_counter()
    B=np.load(DD/'basis.npy')[:rank].astype('f8')/32767
    W=np.concatenate([np.load(DD/f'{t}.{rank}.npz')['w'].reshape(-1,rank) for t in TAKES]).astype('f8')*32767
    # Fit the cross-section bases only on training actions. Quantize columns separately.
    ix=np.concatenate([np.full(len(np.load(DD/f'{t}.{rank}.npz')['w'])*3,t not in TEST) for t in TAKES])
    C=W[ix].T@W[ix]
    W4=W.astype('f4')
    sample=np.unique(np.r_[np.where(ix)[0][::64],np.argmax(abs(W)*ix[:,None],axis=0)])
    snapshots=W[sample]
    dims=[];err2=0;total=0;maxima=[0.,0.]
    rows=[];vectors=[];scales=[]
    q=2**bits-1
    by_station=[]
    for i,ids in enumerate(rings()):
        X=B[:,ids]
        mu=X.mean(1,keepdims=True)
        y=X-mu
        eig,V=np.linalg.eigh(y.T@C@y)
        count=0
        # Each station stores a separate centre for both material shells.
        # Use the shortest basis which preserves projected positions.
        while count<15:
            count+=1
            v=V[:,::-1][:,:count]
            H=np.concatenate([np.ones((len(ids),1)),v],axis=1)
            J=np.concatenate([mu,y@v],axis=1).T
            scale=np.maximum(1.e-10,abs(J).max(1))
            norm=np.maximum(1.e-10,abs(H).max(0))
            A=np.rint(J/scale[:,None]*q).astype('i2')
            Dq=np.rint(H/norm*q).astype('i2')
            mult=scale*norm/(q*q)
            predicted=(A.astype('f8').T*mult)@Dq.astype('f8').T
            residual=X-predicted
            # Stop according to a fixed training subset. No input from test rows.
            if np.max(abs(snapshots@residual))<=max_error*.5:break
        assert min(A.min(),Dq.min())>=-q
        # Independent full scan in floating point with the reconstructed factors.
        errs=np.sum(((W4@residual.astype('f4')).reshape(-1,3,len(ids)))**2,axis=1)
        for j,subset in enumerate([ix[::3],~ix[::3]]):
            maxima[j]=max(maxima[j],float(np.max(errs[subset]))**.5)
        total+=errs.size;err2+=float(errs.sum())
        dims.append([int(ids[0]),int(ids[len(ids)//2]),len(ids)//2,count+1])
        rows.append(A)
        vectors.append(Dq[:,1:].ravel());scales.append(mult.astype('f4'))
        by_station.append([i,count+1,float(errs.max()**.5)])
    array=np.concatenate(rows)
    local=np.concatenate(vectors)
    scales=np.concatenate(scales)
    # Across neighbouring stations members of a column tend to have like values.
    out=Packet()
    out.add('rows',array,rank,1)
    out.add('modes',local,1,1)
    out.add('s',scales,1,0)
    if write:out.finish(write,rank=rank,stations=dims,vmax=q)
    report=dict(rank=rank,bits=bits,worst=maxima,rms=(err2/total)**.5,vectors=total,
        controls=len(array),coefficients=local.size,largest=sorted(by_station,key=lambda d:-d[-1])[:8])
    print(report,'seconds',time.perf_counter()-begin,flush=True)
    return report

if __name__=='__main__':
    stats=[]
    for rank in map(int,sys.argv[1:]):
        for bits in [15,13]:
            target=DD/f'fiber-{rank}-{bits}.bin'
            stats.append(fit(rank,.0005,bits,target))
    save(DD/'fibers.json',stats)
