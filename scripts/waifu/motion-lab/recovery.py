"""Cross-check entrainment under deliberately missed frame callbacks."""
from trajectory import raw,clock
from corpus import OUT,save
from analyze import compare
import numpy as np

def motion(r):
    rows=r['frames']
    t=np.array([v[0]-rows[0][0]for v in rows])
    d=t-np.arange(len(t))*1000/30
    dt=np.diff(t)
    return dict(frameCount=len(t),clock=clock(r),fps=1000/float(np.mean(dt)),
                lagMax=float(max(d)),lagEnd=float(d[-1]),lagTail=float(np.median(d[-120:])),
                shortest=float(min(dt)),p99=float(np.quantile(dt,.99)),
                gaps=[[int(i+1),float(dt[i]),float(d[i+1])]for i in np.flatnonzero(dt>65)],
                peak1s=int(max(np.searchsorted(t,t+1000-1e-5)-np.arange(len(t)))),
                sample=[float(np.median(d[i:i+15]))for i in range(0,len(d),15)])

if __name__=='__main__':
    a,b=raw('lag-free'),raw('lag-pace')
    assert a['fixture']==b['fixture']
    match=compare(a,b)
    assert match['synchronized']
    assert [r[1:8]for r in a['frames']]==[r[1:8]for r in b['frames'][:len(a['frames'])]]
    q=dict(before=motion(a),after=motion(b),match=match)
    for k,v in list(q.items())[:2]:
        print(k,{t:m for t,m in v.items()if t!='sample'})
    save(OUT/'recovery.json',q)
