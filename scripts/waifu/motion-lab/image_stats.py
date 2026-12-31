"""Report exact denominators as well as outliers, without saving screen pixels."""
from corpus import read,save,OUT
from collections import defaultdict
import sys,numpy as np
def summarize(run='library-v4'):
    a=read(OUT/'checks'/(run+'.json'))
    rows=a['rows']
    assert len(rows)==a['total']
    labels=a['columns']
    cases=set(k for r in rows for k in r['pairs'])
    result=dict(dpr=a['dpr'],zoom=a['z'],msaa=a['msaa'],hidden=a['hidden'],summary=a['summary'],
                clips=len(set(r['a'] for r in rows)),open=sum(not r['eye']for r in rows),
                closed=sum(r['eye'] for r in rows),metrics={},released=a['release'])
    if run.startswith('library'):
        assert len(rows)==13458 and result['closed']==4363
    for key in sorted(cases):
        points=[r for r in rows if key in r['pairs']]
        matrix=np.array([v['pairs'][key]for v in points])
        stats=dict(count=len(points))
        for i,k in enumerate(labels):
            d=matrix[:,i]
            values=[d.min(),np.median(d),d.mean(),np.quantile(d,.95),np.quantile(d,.99),d.max()]
            stats[k]=[round(float(z),8)for z in values]
        worst={}
        for i in (1,2,3,5,6):
            column=matrix[:,i]
            order=np.argsort(abs(column-1) if i in (1,3) else column)[::-1][:6]
            worst[labels[i]]=[[points[j][field]for field in ('a','b','eye','tag','f')]+[column[j]]for j in order]
        stats['above15']=int(np.sum(matrix[:,2]>1.5))
        stats['extreme']=worst
        result['metrics'][key]=stats
        if key.startswith('axis-'):
            print(key,len(points),stats['iou'][2],stats['mae'][2],stats['mae'][-1],stats['gradient'][2],stats['above15'],stats['extreme']['mae'][0][:3])
    save(OUT/(run+'-metrics.json'),result)
    return result
if __name__=='__main__':summarize(*sys.argv[1:])
