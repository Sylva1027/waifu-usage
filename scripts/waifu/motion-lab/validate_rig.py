from skin import *
from corpus import PLAN
import concurrent.futures
def work(t):
    result=check(t)
    direct=check(t,post=False,limit=24)
    linear=check(t,True,limit=24)
    meta=read(D/(t+'.json'))
    peak=lambda z:max(z.items(),key=lambda q:q[1][0])
    return dict(take=t,samples=meta['samples'],count=meta['samples']*meta['proof'],worst=peak(result),
        noContact=peak(direct),forceLinear=peak(linear),failing=[k for k,v in result.items() if v[0]>.0001])
if __name__=='__main__':
    takes=list(dict.fromkeys(row['take'] for row in PLAN.values()))
    with concurrent.futures.ProcessPoolExecutor(6) as pool:
        r=list(pool.map(work,takes))
    save(OUT/'rig-validation.json',r)
    print('total',sum(x['count'] for x in r),'fail',[(x['take'],len(x['failing'])) for x in r if x['failing']])
    for k in ('worst','noContact','forceLinear'):
        a=sorted(r,key=lambda x:-x[k][1][0])
        print(k,[(x['take'],x[k]) for x in a[:4]])
