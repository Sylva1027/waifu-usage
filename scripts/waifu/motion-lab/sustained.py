"""Foreground trace summary. Never interpret a submitted frame as a hardware scanout."""
from corpus import OUT,read,save
from analyze import stat
from collections import Counter
import numpy as np
import sys


def stalls(r,t,d):
    # Match intervals by intersection, not nearest timestamps. A long rAF gap
    # may contain a long task, or both independent timers may keep firing.
    gaps=[(float(t[i]),float(t[i+1])) for i in np.flatnonzero(d>100)]
    def matched(rows):
        return sum(any(c<b and e>a for c,e in rows)for a,b in gaps)
    diagnostics={'over100':len(gaps),'rAFMax':r.get('rafMax'),'rAFOver70':len(r.get('slow',[]))}
    probes=r.get('probes',{})
    for label,seq in [('rAF',r.get('slow',[])),('tasks',r.get('tasks',[])),*probes.items()]:
        q=[(v[0],v[1]) for v in seq if v[1]>0]
        marked=[(start,start+span) if label in ('tasks','animation') else (start-span,start) for start,span in q]
        diagnostics[label]={'n':len(q),'peak':max((v[1]for v in q),default=0),'overlap':matched(marked)}
    if r.get('telemetry'):
        seq=r['telemetry']
        for label,i in [('usedJS',1),('allocatedJS',2),('elements',3)]:
            q=[v[i]for v in seq if v[i]is not None]
            if q:diagnostics[label]=[q[0],min(q),max(q),q[-1]]
        diagnostics['startWorker']=bool(probes.get('worker')and probes['worker'][0][1]==0)
    diagnostics['fiveMinutes']=[]
    for start in range(0,int(t[-1]-t[0]),300000):
        q=d[(t[1:]-t[0]>=start)&(t[1:]-t[0]<start+300000)]
        if len(q)>30: diagnostics['fiveMinutes'].append(dict(start=start/1000,n=len(q),fps=1000/q.mean(),
            p99=float(np.quantile(q,.99)),peak=float(q.max()),over100=int((q>100).sum())))
    return diagnostics


def trace(name):
    r=read(OUT/'checks'/(name+'.json'))
    if not r.get('done'):
        raise ValueError(name+' is in progress')
    if r.get('chunks'):
        r['frames']=[v for key in r['chunks'] for v in read(OUT/'checks'/(key+'.json'))]
    f=r['frames']
    assert len(f)>1 and len(f)==r['summary']['count']
    t=np.asarray([a[0] for a in f])
    d=np.diff(t)
    assert np.all(d>=0)
    assert abs(1000/d.mean()-r['summary']['rate'])<.001
    sample=r['sample']
    stats=dict(first=r['first'],seconds=(t[-1]-t[0])/1000,fps=1000/d.mean(),interval=stat(d),frames=len(f),
            theme=r['theme'],role=r['role'],viewport=r['viewport'],miss=sample['missing'],
            missedPresent=r['missedPresent'],holds=r['holds'],between=r['subframes'],
            recovery=sample.get('recovery',[]),errors=r['errors'],issues=r['issues'],
            peakGpu=sample['peakGpu'],peakQueue=sample['peakQueue'],bitmaps=sample['peakBytes'],release=r.get('release'),
            over={str(q):int((d>q).sum())for q in [50,50.5,67,100,200,500]},
            states=dict(Counter(a[4] for a in f)),changes=sample['totalChanges'],
            spans=[[float(t[i]-t[0]),float(d[i]),f[i][3],f[i+1][3]]for i in np.argsort(-d)[:6]])
    stats['windows']=[]
    stats['diagnostics']=stalls(r,t,d)
    if r['role']=='gemini' and not r.get('exercise') and not r.get('input') and r['version'] not in ('fast','axis'):
        # In a foreground, noninterrupted native playback this measures how
        # far the actual deadline moved from an uninterrupted 30 Hz clock.
        drift=t-t[0]-np.arange(len(t))*(1000/30)
        stats['diagnostics']['clock']={
            'secondsBehind':float(drift[-1]/1000),
            'totalExcessOver100':float(np.sum(d[d>100]-1000/30)/1000),
            'peakMs':float(drift.max()),'lowMs':float(drift.min())}
    for i in range(0,len(f)-1,1800):
        a=d[i:i+1800]
        if len(a)<60:break
        stats['windows'].append([i,len(a),1000/a.mean(),float(np.quantile(a,.99)),float(a.max())])
    for key in ['cache','current','objects','control']:
        v=[s['gpu'].get(key)for _,s,*rest in r['states'] if s and s.get('gpu')]
        v=[k for k in v if k is not None]
        if v:stats[key]=[v[0],min(v),max(v),v[-1]]
    return stats


if __name__=='__main__':
    for name in sys.argv[1:]:
        s=trace(name)
        print(name,round(s['fps'],5),s['frames'],round(s['interval']['p99'],3),s['over'],s['miss'],s.get('cache'),s.get('current'))
        save(OUT/('sustained-'+name+'.json'),s)
