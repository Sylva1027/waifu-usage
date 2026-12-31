"""Align GPU board and browser host samples using the same UTC epoch as performance.timeOrigin."""
import csv, os, json, sys
from pathlib import Path
import numpy as np

base=Path(os.environ['MOTION_OUT'])/'checks'
def describe(x):
    return dict(mean=float(x.mean()),median=float(np.median(x)),p95=float(np.quantile(x,.95)),lo=float(x.min()),hi=float(x.max()))
def aligned(rows,name,left=15,right=50):
    trace=json.loads((base/(name+'.json')).read_text())
    assert trace['done'] and not (trace['initiallyHidden'] or trace['errors'] or trace['issues'])
    assert not any(event=='visibility' for _,event,*rest in trace['events'])
    # Initial navigation can stall before JS is active. Use the first UI mutation for the off leg.
    offset=trace['origin']+(trace['first'] or trace['events'][0][0])
    choices=[row for row in rows if left*1000<=row['ms']-offset<right*1000]
    x={k:np.asarray([a[k] for a in choices]) for k in choices[0]}
    assert abs(len(choices)-(right-left))<=2 and np.diff(x['ms']).max()<1600
    elapsed=(x['wall'][-1]-x['wall'][0])*1e-3
    frames=trace['frames']
    d=np.diff([v[0] for v in frames])
    return dict(name=name,elapsed=elapsed,n=len(choices),start=offset,summary=trace['summary'],
                startup=offset-trace['origin'],over67=int((d>67).sum()),over100=int((d>100).sum()),first=trace['first'],
                nextPaint=trace.get('nextPaint'),missing=trace.get('sample',{}).get('missing'),release=trace.get('release'),
                missedPresent=trace['missedPresent'],peakQueue=trace.get('sample',{}).get('peakBytes'),
                watts=describe(x['watts']),gpu=describe(x['util']),boardMiB=describe(x['mib']),
                clock=describe(x['mhz']),hostPrivateMiB=describe(x['private']/1048576),hostResidentMiB=describe(x['resident']/1048576),
                cores=float((x['cpu'][-1]-x['cpu'][0])/elapsed))
def summarize(file='gpu-paired',prefix='power',choice='mint',left=15,right=50):
    with (base/(file+'.csv')).open(newline='') as f:
        rows=[{k:float(v) for k,v in r.items()}for r in csv.DictReader(f)]
    order=['off','p9','fast',choice]
    data=[aligned(rows,f'{prefix}-{i}-{version}',left,right)for i,version in enumerate(order+order[::-1])]
    keys='watts gpu boardMiB hostPrivateMiB hostResidentMiB clock'.split()
    combined={}
    for i,variant in enumerate(order):
        pair=[data[i],data[-1-i]]
        combined[variant]={k:float(np.mean([r[k]['mean'] for r in pair])) for k in keys}
        combined[variant]['cores']=float(np.mean([r['cores'] for r in pair]))
    result=dict(window=[left,right],data=data,combined=combined)
    (base.parent/(file+'-results.json')).write_text(json.dumps(result,allow_nan=False,indent=2))
    for r in data:
        print(r['name'],r['n'],*[round(x,3)for x in [r['summary']['rate'],r['summary'].get('p99',0),r['summary'].get('max',0),r['watts']['mean'],r['watts']['median'],r['gpu']['mean'],r['cores'],r['boardMiB']['mean'],r['hostPrivateMiB']['mean']]])
    print(json.dumps(combined,indent=1))
if __name__=='__main__':summarize(*sys.argv[1:4])
