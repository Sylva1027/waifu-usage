"""Actual bytes, decoded pixels and fresh seeks. Do not infer full-pack size by multiplication."""
from corpus import read,save,OUT
from collections import defaultdict
import sys,numpy as np
def metrics(rows):
    items=[i for a in rows for i in a['items']]
    mean=lambda seq:round(float(np.mean(seq)),6)
    return dict(bytes=sum(a['bytes'] for a in rows),n=len(items),frames=sum(a['frames'] for a in rows),
        MAE=mean([x['full'][2]for x in items]),home=mean([x['home'][2]for x in items]),
        iou=mean([x['home'][1]for x in items]),gradient=mean([x['full'][3]for x in items]),
        light=mean([x['light']for x in items]),dark=mean([x['dark']for x in items]),
        first=mean([x['first']for x in rows]),avgDepth=mean([x['depth']['mean']for x in rows]),
        seek=mean([x['seek']['mean']for x in rows]),worstP95=max(x['seek']['p95']for x in rows),
        compose=mean([x['compose']['mean']for x in rows]))
if __name__=='__main__':
    name=sys.argv[1]if len(sys.argv)>1 else 'video-all'
    cases=defaultdict(list)
    for row in read(OUT/'checks'/(name+'.json'))['rows']:
        assert row['available'],row
        cases[row['key'].split('-')[-1]].append(row)
    out={k:metrics(rows)for k,rows in cases.items()}
    save(OUT/(name+'-stats.json'),out)
    for k,v in out.items():
        print(k,*[round(z,3) for z in v.values()])
