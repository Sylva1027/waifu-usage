"""Compare semantic poses on the original decision clock, independent of submission cadence."""
from corpus import OUT,read,save
import numpy as np, sys

def stat(v):
    v=np.asarray(v,dtype='f8')
    if not len(v):return None
    return dict(n=len(v),mean=float(v.mean()),min=float(v.min()),p50=float(np.median(v)),
            p95=float(np.quantile(v,.95)),p99=float(np.quantile(v,.99)),max=float(v.max()))
def transitions(f):
    return [r for i,r in enumerate(f) if i==0 or r[1:4]!=f[i-1][1:4]]
def analyze(r):
    f=r['frames'];first=f[0][0];p=np.array([a[0] for a in f])
    key=transitions(f)
    source=np.array([1000/(24*float(i[6] or 1))for i in key])
    wall=np.array([v[0]-first for v in key])
    should=np.cumsum(np.r_[0,source[:-1]])
    error=wall-should
    d=np.diff(p)
    return dict(first=first,frames=len(f),count=len(key),elapsed=float(p[-1]-p[0]),rate=1000*(len(p)-1)/(p[-1]-p[0]),
         period=stat(d),subframes=r['subframes'],holds=r['holds'],errors=r['errors'],issues=r['issues'],
         p50FPS=1000/np.median(d),stalls={str(th):int((d>th).sum())for th in [50.5,67,100,200]},offset=stat(error),
         declared=stat([row[7] for row in key]),release=r.get('release'),viewport=r['viewport'],states=r['events'][:10],
         cache=r['sample'].get('peakBytes'),gpu=r['sample'].get('peakGpu'),dropped=r['missedPresent'])
def compare(a,b):
    x=transitions(a['frames']);y=transitions(b['frames'])
    bad=[i for i,(u,v) in enumerate(zip(x,y)) if u[1:5]!=v[1:5]or u[6]!=v[6]]
    hit=bad[0] if bad else min(len(x),len(y))
    dif=[(v[0]-y[0][0])-(u[0]-x[0][0])for u,v in zip(x[:hit],y[:hit])]
    return dict(shared=hit,different=len(bad),synchronized=not bad,
             firstMismatch=([x[hit][:7],y[hit][:7]] if bad else None),skew=stat(dif),counts=[len(x),len(y)])
if __name__=='__main__':
    a,b=[read(OUT/'checks'/(k+'.json'))for k in sys.argv[1:3]]
    s=dict(old=analyze(a),new=analyze(b),match=compare(a,b))
    save(OUT/('compare-'+sys.argv[2]+'.json'),s)
    print(s['match'])
    for k in ['old','new']:print(k,s[k]['rate'],s[k]['offset'],s[k]['stalls'])
