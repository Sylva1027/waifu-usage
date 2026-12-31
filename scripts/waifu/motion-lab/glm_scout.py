"""Estimate fields which can be represented without temporally dense modes.
Uses a regular temporal subset for model selection only. No size or quality claim.
"""
from glm_source import *
from collections import defaultdict
def main(limit):
    shots=metadata()
    selected=[k for k in home if cache_path(k).exists()]
    m=[(sample(k,shots[k]['frames']),shots[k]['frames'])for k in selected]
    print('sources',len(selected), 'sampled frames',sum(min(n,limit) for _,n in m),flush=True)
    def at(x,n,j):
        R,p,q=channel(x,n,j)
        return np.concatenate((p,q),axis=2)[np.linspace(0,n-1,min(n,limit),dtype=int)].reshape(-1,len(p[0]),2,3)
    stats=[]
    for j,b in enumerate(blocks):
        p=np.concatenate([at(x,n,j)for x,n in m])
        row=[b['n'],b['g'],b['name'],j]
        for c,rms in enumerate([.00054 if b['g']!='010' else .00028,.009]):
            x=p[:,:,c].reshape(len(p),-1)
            x=x-x.mean(0,dtype='f8').astype('f4')
            peak=abs(x).max()
            r=[0,0,0]
            if peak>rms:
                ctr=x if len(x)<x.shape[1]else x.T.copy()
                a=np.linalg.eigvalsh((ctr@ctr.T).astype('f8'))
                tail=np.cumsum(a.clip(min=0))
                r=[int(len(a)-np.searchsorted(tail,(v*rms)**2*len(x)*b['n']))for v in (.7,2,4)]
            row.extend([float(peak),*r])
        stats.append(row)
    save(dest/f'scout-{len(m)}.json',stats)
    report(stats)
def report(data):
    bins=defaultdict(list)
    for n,g,name,j,x,p0,p1,p2,y,q0,q1,q2 in data:
        tag=name.split('.')[0] if name.startswith(('Parts','F2','B310')) else g
        item=[n,int(n*(p0==0)),p0,q0,n*p0,n*q0,n*p1,n*q1,n*p2,n*q2]
        for key in [tag,'Total']:bins[key].append(item)
    for k,items in bins.items():
        print(k,len(items),*np.sum(items,axis=0))
if __name__=='__main__':main(int(sys.argv[1]))
