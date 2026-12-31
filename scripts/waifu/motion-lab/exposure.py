"""Do displayed poses track the source better between presentations?

Use 120 observations per second at fixed offset .43 of an observation interval.
These times are disjoint from the integer, dyadic, and 30 Hz grids. Compare
zero-order hold on the same uninterrupted source sections. All positions are
synchronous camera projections. No motion fitting is performed in this module.
"""
from score import project,load_result,TAKES,load,CUTS,OUT,save
import sys,math
from collections import defaultdict
import numpy as np

def evaluate(take,run,mode):
    with load(take)as d,load(take,'.exposure')as ref:
        assert np.array_equal(d['idx'],ref['idx'])
        clock=d['times'].astype('i8')
        times=ref['times']
        tick=np.floor(times).astype('i8')
        assert np.allclose(times-tick,.43)
        # Both schedules start at the first authored instant. Quantizing the
        # evaluated 30 Hz pose back to an old key simulates frame repetition.
        native=tick//5*5
        sampled=clock[0]+(tick-clock[0])//4*4
        repeated=sampled//5*5
        usable=np.isin(native,clock)&np.isin(sampled,clock)&np.isin(repeated,clock)
        covered=int(usable.sum())
        for frame in CUTS.get(take,[]):
            usable&=~((repeated<(frame+1)*5)&(times>frame*5))
        keep=np.flatnonzero(usable)
        assert len(keep)
        exact=project(d['witness'],d['camera'])
        gpu=project(*load_result(run,mode,take,d))
        reference=project(ref['witness'][keep],ref['camera'][keep])
        def sample(lookup):
            return np.searchsorted(clock,lookup[keep])
        left=sample(native);right=sample(sampled)
        def error(data,indices):
            diff=data[indices]-reference
            # Use double precision for the statistics only.
            return np.mean(np.square(diff).sum(axis=-1),axis=1,dtype='f8')
        rows=dict(source24=error(exact,left),source30=error(exact,right),
                   player24=error(gpu,left),player30=error(gpu,right),
                   repeat=error(exact,sample(repeated)))
        # Split out high motion, defined independently from either tested player.
        velocity=np.sqrt(np.mean(np.sum((exact[sample(native+5)]-exact[left])**2,axis=-1),axis=1))
        assert np.array_equal(clock[sample(native+5)],native[keep]+5)
        return rows,velocity,dict(count=len(keep),witnesses=int(len(d['idx'])),raw=len(times),
                       excludedMissing=len(times)-covered,excludedCut=covered-len(keep))
def result(run,mode,names=TAKES):
    groups=defaultdict(lambda:defaultdict(list))
    shots={}
    def collect(label,stats,mask):
        if not mask.any():return
        for k,x in stats.items():groups[label][k].append(x[mask])
        groups[label]['weight'].append(np.full(mask.sum(),meta['witnesses']))
    for name in names:
        values,speed,meta=evaluate(name,run,mode)
        shot=shots[name]=dict(**meta,rms={k:math.sqrt(x.mean()) for k,x in values.items()})
        collect('all',values,speed>=0)
        collect('still',values,speed<.1)
        collect('moving',values,(speed>=.1)&(speed<5))
        collect('fast',values,speed>=5)
    summaries={}
    for name,g in groups.items():
        weights=np.concatenate(g.pop('weight'))
        out=summaries[name]=dict(n=len(weights),observations=int(weights.sum()))
        for label,parts in g.items():
            x=np.concatenate(parts)
            assert np.isfinite(x).all()
            out[label]=dict(rms=math.sqrt(np.average(x,weights=weights)),
              frameMedianP95P99Peak=np.percentile(np.sqrt(x),[50,95,99,100]).tolist())
        out['ratio']=out['player30']['rms']/max(1e-12,out['source24']['rms'])
        print(name,len(weights),out['observations'],{k:round(out[k]['rms'],5) for k in g},'ratio',round(out['ratio'],5))
    record=dict(run=run,mode=mode,offset=.43,Hz=120,n=len(names),shots=shots,groups=summaries)
    if len(names)==len(TAKES):save(OUT/f'exposure-{run}-{mode}.json',record)
    return record
if __name__=='__main__':result(sys.argv[1],sys.argv[2],sys.argv[3:] or TAKES)
