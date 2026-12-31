"""Compare actual GPU output to independently evaluated Blender geometry in camera pixels."""
from build import *
from local import load
from collections import Counter
def project(x,c):
    return ((x-c[:,None,6:9])@c[:,:6].reshape(-1,2,3).transpose(0,2,1))*800/c[:,None,9,None]

def load_result(run,mode,t,data):
    tag=OUT/'checks'/(f'{run}-{mode}-{t.lower()}')
    n=len(data['idx'])
    parts=[];camera=[]
    for k in range(0,len(data['times']),512):
        raw=np.fromfile(f'{tag}-{k}.bin','<f4')
        a=len(data['times'][k:k+512])
        assert raw.size==a*(3*n+10)
        parts.append(raw[:a*n*3].reshape(a,n,3))
        camera.append(raw[a*n*3:].reshape(a,10))
    return np.concatenate(parts),np.concatenate(camera)

class Summary:
    def __init__(self):
        self.groups=defaultdict(list);self.events={};self.detail={}
    def add(self,key,x,t,tm,indices,labels):
        if not len(x) or not x.size:return
        flat=x.ravel()
        self.groups[key].append(flat)
        i,j=np.unravel_index(int(np.argmax(x)),x.shape)
        self.events.setdefault(key,[]).append([float(x[i,j]),t,float(tm[i]/5),int(indices[j]),labels[j]])
    def finish(self):
        final={}
        for key,values in self.groups.items():
            a=np.concatenate(values)
            assert np.isfinite(a).all()
            p=np.percentile(a,[50,95,99,99.9,99.99])
            final[key]=dict(count=len(a),rms=float(np.mean(a*a,dtype='f8')**.5),mean=float(a.mean()),
                       quantiles=p.tolist(),worst=sorted(self.events[key],reverse=True)[:12],
                       exceed={str(s):int((a>s).sum()) for s in [.05,.1,.25,.5,1.,2.,4.]})
        return final

def assess(run,mode):
    summary=Summary();deltas=[];worst=[];counts=Counter()
    for t in TAKES:
        data=np.load(D/(t+'.npz')) if run=='probe1' else load(t)
        ti=data['times'];ids=data['idx']
        m=meta(t)
        labels=np.array([o['name'] for o in m['objects']])[np.searchsorted([o['start'] for o in m['objects']],ids,side='right')-1]
        mask=np.array([o['mode']=='tail' for o in m['objects']])[np.searchsorted([o['start'] for o in m['objects']],ids,side='right')-1]
        v,c=load_result(run,mode,t,data)
        src=project(data['witness'],data['camera'])
        test=project(v,c)
        e=test-src
        err=np.linalg.norm(e,axis=2)
        sub=(ti%5!=0)
        cut=sub&np.isin(ti//5,CUTS.get(t,[]))
        for key,select in [('key',~sub),('added',sub&~cut),('excluded',cut)]:
            counts[key]+=int(select.sum())
            if not select.any():continue
            summary.add(key,err[select],t,ti[select],ids,labels)
            if key=='added':
                summary.add('tail',err[select][:,mask],t,ti[select],ids[mask],labels[mask])
                summary.add('skin',err[select][:,~mask],t,ti[select],ids[~mask],labels[~mask])
                if t in TEST:summary.add('partition',err[select],t,ti[select],ids,labels)
            for i in np.flatnonzero(select):
                j=int(np.argmax(err[i]))
                worst.append([float(err[i,j]),t,int(ti[i]),key,int(ids[j]),str(labels[j]),float(np.mean(err[i]**2)**.5)])
        # First and second differences of the position error on uninterrupted spans.
        hz30=(ti-ti[0])%4==0
        f=ti[hz30]
        good=(np.diff(f)==4)
        for b in CUTS.get(t,[]):good&=~((f[:-1]<(b+1)*5)&(f[1:]>b*5))
        for k in [1,2]:
            if k==2:good=good[:-1]&good[1:]
            d=np.linalg.norm(np.diff(e[hz30],axis=0,n=k),axis=2)
            summary.add('velocity' if k==1 else 'accel',d[good],t,f[k:][good],ids,labels)
        data.close()
    stats=summary.finish()
    save(OUT/f'{run}-{mode}.json',dict(stats=stats,frames=counts,worst=sorted([v for v in worst if v[3]!='excluded'],reverse=True)[:200]))
    print(run,mode,dict(counts),flush=True)
    for k,v in stats.items():
        print(k,*(round(i,5) for i in [v['rms'],v['quantiles'][1],v['quantiles'][3]]),v['exceed']['1.0'],v['worst'][0],flush=True)
if __name__=='__main__':
    if sys.argv[1].startswith('catalog'):
        from archive_tail import EXTRA
        TAKES=EXTRA
    for mode in sys.argv[2:]:assess(sys.argv[1],mode)
