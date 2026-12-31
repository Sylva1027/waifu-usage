"""Compare actual on-demand pose delivery, separately from pointer tracking.
Compute physical lag only while the spring is in control of the tilt. The
on-screen hold coordinate is expressed in the 11-sample authored pose range.
"""
from corpus import OUT, read, save
from itertools import groupby
from collections import defaultdict
import math, numpy as np, sys


def tilt(key):
    if not key.startswith('hold.'):return None
    base,*phase=key.split('~')
    return int(base.split('.')[1])-6+(int(phase[0].split('>')[0])/1e6 if phase else 0.)


def quantiles(rows):
    if not rows:return []
    return [float(q)for q in np.percentile(rows,[50,95,99,100])]


def measure(pick):
    seq=pick.get('inputs',[])
    latency=[]
    attempted,immediate,dropped=0,0,0
    shown=[]
    first=None
    for key,it in groupby(seq,key=lambda row:row[1]):
        bucket=list(it)
        ready=next((a for a in bucket if a[2]),None)
        attempted+=1
        if bucket[0][2]:immediate+=1
        if not ready:
            dropped+=1
            continue
        if first is None:first=ready[0]
        latency.append(ready[0]-bucket[0][0])
        if not shown or shown[-1][1]!=key:shown.append(ready)
    assert attempted==pick['asked'] and immediate==pick['ready']
    assert len(shown)==len(pick['times'])
    weight,error2,maxerr,changed=0.,0.,0.,0
    previous=None
    last=None
    observed=set()
    mode=set()
    for row,next_row in zip(seq,seq[1:]):
        t,key,ok,mood,target,_=row
        mode.add(mood)
        if ok:
            last=tilt(key)
            if last is not None:
                observed.add(key)
                if last!=previous:changed+=1
            previous=last
        if mood=='hold'and key.startswith('hold.') and last is not None:
            delta=abs(last-target)
            span=next_row[0]-t
            weight+=span;error2+=span*delta**2
            maxerr=max(maxerr,delta)
    return dict(gesture=pick['gesture'],first=first,n=len(seq),modes=sorted(mode),firstChoice=immediate,
        requested=attempted,presented=len(shown),superseded=dropped,delay=quantiles(latency),
        overPeriod=sum(v>1000/30 for v in latency),springMs=weight,
        tiltRMS=math.sqrt(error2/max(.001,weight)),peak=maxerr,changes=changed,unique=len(observed))


def offline(pick):
    # No bitmap queue or interpolation of future inputs. The only available
    # information at tick start is the damped spring state at that instant.
    seq=pick['inputs']
    candidates=[]
    for lead in [0,.25,.5,.65,.8,1]:
        previous=-1
        total=duration=0
        for (t,k,_,_,x,v),next_row in zip(seq,seq[1:]):
            if not k.startswith('hold.'):continue
            tick=math.floor(t*.03+1e-6)
            if tick!=previous:
                span=lead/30
                steps=max(1,math.ceil(span*180))
                dt=span/steps
                y=x
                for _ in range(steps):
                    v+=(-135*y-15*v)*dt
                    y=max(-5,min(5,y+v*dt))
                y=math.floor(y*5+.5)/5
                previous=tick
            weight=next_row[0]-t
            total+=weight*(x-y)**2
            duration+=weight
        candidates.append(dict(lead=lead,rms=math.sqrt(total/duration)if duration>0 else None))
    return candidates


def report(name):
    entry=read(OUT/'checks'/(name+'.json'))
    assert entry['done'] and not entry['errors'] and not entry['issues'] and entry['exercise']['done']
    results=[dict(**measure(p),ideal=offline(p))for p in entry['exercise']['picks']if p.get('inputs')]
    assert results
    for r in results:
        print(name,r['gesture'],r['requested'],r['firstChoice'],r['superseded'],r['presented'],
              np.round(r['delay'],3),round(r['tiltRMS'],4),r['modes'])
    save(OUT/('input-'+name+'.json'),results)
    return results

if __name__=='__main__':
    for name in sys.argv[1:]:report(name)
