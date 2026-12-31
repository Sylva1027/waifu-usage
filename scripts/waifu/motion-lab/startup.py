"""Separate role object cache busters from repeat reloads. Browser and disk stay warm."""
from corpus import OUT,read,save
import sys
import numpy as np
from collections import defaultdict
def launch(prefix):
    a=defaultdict(list)
    for n in range(32):
        p,=(OUT/'checks').glob(f'{prefix}-{n}-*.json')
        r=read(p)
        assert r['done'] and not r['initiallyHidden'] and not r['issues'] and not r['errors']
        assert not any(x[1]=='visibility'for x in r['events'])
        assert r['first'] and r['nextPaint'] and not r['release']['error']
        key=r['version']+('-bypass' if n%8<4 else '-reuse')
        if r.get('nextCallback'):assert r['nextCallback']>=r['first']
        a[key].append([r['first'],r['nextPaint'],r['sample']['first'],r['release']['traffic'],r.get('nextCallback')])
    stats={}
    for k,rows in a.items():
        assert len(rows)==8
        x=np.asarray(rows,dtype='f8')
        q=np.percentile(x,[0,50,95,100],axis=0).T.round(3)
        obs=q[4].tolist() if np.isfinite(q[4]).all() else None
        stats[k]=dict(n=len(rows),first=q[0].tolist(),batch=q[1].tolist(),renderer=q[2].tolist(),traffic=q[3].tolist(),callback=obs,raw=rows)
        print(k,'first',q[0],'next callback',obs,'median traffic',q[3,1])
    save(OUT/(prefix+'-results.json'),stats)
if __name__=='__main__':launch(sys.argv[1])
