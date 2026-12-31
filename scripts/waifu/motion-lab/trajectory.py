"""Audit the two clocks and CSS-space motion. Read the traces collected by
web/home.mjs without interpolating missing samples or resampling timestamps."""
from corpus import OUT, read, save
from collections import Counter
import numpy as np
import sys


def raw(name):
    r=read(OUT/'checks'/(name+'.json'))
    assert r['done'] and not r['errors'] and not r['issues'] and not r['initiallyHidden'], name
    if r.get('chunks'):
        r['frames']=[v for k in r['chunks'] for v in read(OUT/'checks'/(k+'.json'))]
    assert len(r['frames'])==r['summary']['count']
    return r


def clock(r):
    f=r['frames']
    timing=logic=0
    jumps=Counter()
    largest=[0,None,None]
    for a,b in zip(f,f[1:]):
        # Independently re-integrate the source dwell from the published rate.
        d=1000/(24*a[6])
        elapsed=a[7]+1000/30
        advance=elapsed>=d-.00015
        timing+=abs(elapsed-d*advance-b[7])>.0003
        logic+=(b[2]not in (a[2]+1,1)) if advance else a[2]!=b[2]
        jump=float(np.hypot(a[12]-b[12],a[13]-b[13]))
        if jump>20:jumps[a[4]+'→'+b[4]]+=1
        if jump>largest[0]:largest=[jump,a[3],b[3]]
    return dict(n=len(f)-1,phaseBreaks=timing,stepBreaks=logic,jumpsOver20=dict(jumps),peak=largest)


def metrics(v):
    d=np.diff(v,axis=0)
    speed=np.linalg.norm(d,axis=1)
    accel=np.linalg.norm(np.diff(d,axis=0),axis=1)
    return dict(peak=float(speed.max()),over20=int((speed>20).sum()),
                accelRms=float(np.sqrt(np.mean(accel**2))),accelPeak=float(accel.max()))


def audit(kind):
    a,b=[raw('fall-'+k+'-'+kind)for k in ('old','new')]
    assert a['flight']==b['flight'] and a['fixture']==b['fixture']
    q=b['flight']
    def rows(r):
        # Compare exactly the same 30 Hz poses between release and foot contact.
        # Include both endpoints. The fixture starts at a multiple of four cells.
        frames=[v for v in r['frames']if v[4]=='exit' and 28<=v[2]+v[5]-q['at']<=q['contact']]
        assert frames[0][2]-q['at']==28 and frames[-1][2]-q['at']==q['contact']
        assert frames[0][5]==frames[-1][5]==0
        return frames
    old,new=rows(a),rows(b)
    assert [v[2:8]for v in old]==[v[2:8]for v in new]
    u=np.array([v[5]for v in old])
    x,y=[np.array([v[10:14]for v in f])for f in (old,new)]
    assert len(x)==(q['contact']-28)*5//4+1
    both=[clock(r)for r in (a,b)]
    assert all(not(d['phaseBreaks']or d['stepBreaks'])for d in both)
    def stats(ar):
        return dict(foot=metrics(ar[:,:2]),head=metrics(ar[:,2:]),
                    bottomHolds=int((np.diff(ar[:,1])==0).sum()),bottom=ar[:,1].tolist())
    return dict(**q,rows=len(old),common=int((u==0).sum()),clocks=both,
                commonError=float(abs(x[u==0]-y[u==0]).max()),
                endpointError=float(abs(x[[0,-1]]-y[[0,-1]]).max()),before=stats(x),after=stats(y))


if __name__=='__main__':
    traces=sys.argv[1:]or ['opal30','hour-final','opal-run']
    result={'clocks':{tag:clock(raw(tag))for tag in traces}}
    print(result)
    if not sys.argv[1:]:
        result['falls']={k:audit(k)for k in ('short','deep')}
        for k,v in result['falls'].items():
            print(k,'common',v['common'],v['commonError'],'endpoints',v['endpointError'])
            for opt in ['before','after']:print(opt,v[opt]['head'],v[opt]['foot'],v[opt]['bottomHolds'])
        save(OUT/'trajectory.json',result)
