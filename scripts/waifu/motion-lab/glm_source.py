"""Use the corrected project MDD and the latest normal rules as held ground truth.
Outputs stay in the lab. No writes to the artist's caches or reference study.
"""
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
import numpy as np
import os, sys, json, runpy, time, shutil
root=Path(os.environ['WAIFU_T1']).resolve()
dest=Path(os.environ['MOTION_OUT']).resolve()/'glm'
src=dest/'mdd'
src.mkdir(parents=True,exist_ok=True)
def read(p):
    return json.loads(p.read_bytes())
def save(p,o):
    p.write_text(json.dumps(o,ensure_ascii=False,separators=(',',':')), encoding='utf-8')
schedule=read(root/'glm18/web/schedule.json')
home=schedule['parts']
blocks=read(root/'glm16/checks/selection.json')['blocks']
npoints=sum(b['n']for b in blocks)
widths=np.array([12+b['n']*6 for b in blocks],dtype='i8')
offset=np.concatenate(([0],np.cumsum(widths)))
ids=np.cumsum([0]+[b['n']for b in blocks])
assert npoints==446311 and len(home)==62 and len(blocks)==937

def originals():
    return runpy.run_path(str(root/'study17/source.py'))
def metadata():
    return read(dest/'shots.json')
def cache_path(key):
    assert key in home
    return src/(key+'.bin')
def sample(key,n):
    file=cache_path(key)
    assert file.stat().st_size==n*offset[-1]*4,(file,n)
    return np.memmap(file,mode='r',dtype='<f4')
def channel(array,n,j):
    data=array[offset[j]*n:offset[j+1]*n]
    mat=data[:12*n].reshape(n,3,4)
    pos,nor=data[12*n:].reshape(2,n,-1,3)
    return mat,pos,nor
def world(array,n,j):
    r,p,q=channel(array,n,j)
    a=r[:,:,:3].swapaxes(1,2)
    return p@a+r[:,None,:,3],q@a
def generate(key):
    fn=base['generate']
    n=base['SHOTS'][key]['frames']
    fn.__globals__['SCRATCH']=src
    assert src.is_relative_to(dest)
    fn(key)
    m=sample(key,n)
    assert np.isfinite(m[::701]).all()
    return key
def setup():
    global base
    base=originals()
if __name__=='__main__':
    baseline=originals()
    shots={k:baseline['SHOTS'][k]for k in home}
    assert sum(s['frames']for s in shots.values())==7005
    save(dest/'shots.json',shots)
    order=list(dict.fromkeys(['clip','page','44-731','struggle','44-1','44-517','sleep','down','jump','lift','guard','44-787','52-1',*home]))
    keys=[k for k in order if not cache_path(k).exists()]
    needed=4*int(offset[-1])*sum(shots[k]['frames']for k in keys)
    free=shutil.disk_usage(src).free
    print('corrected reference',len(keys),'segments',needed,'bytes',free,'free',flush=True)
    assert free>needed+32*1024**3
    start=time.monotonic()
    with ProcessPoolExecutor(max_workers=int(sys.argv[1]),initializer=setup) as pool:
        done=list(pool.map(generate,keys))
    for key in order:
        sample(key,shots[key]['frames'])
    print('complete',len(done),round(time.monotonic()-start,2))
