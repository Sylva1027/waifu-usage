"""Copy each verified take and preserve its relative PC2 paths. Never write to G."""
from corpus import OUT, T, PLAN, read, save
from pathlib import Path
import hashlib, os, shutil, subprocess, sys, concurrent.futures
import time

G=T.parent/'gemini-G'
A=Path(os.environ['MOTION_AUTHOR'])/'mirror'
def digest(p):
    with p.open('rb') as file:
        return hashlib.file_digest(file,'sha256').hexdigest()
def copy(src):
    dst=A/src.relative_to(G)
    dst.parent.mkdir(exist_ok=True,parents=True)
    h=digest(src)
    if not dst.exists():
        shutil.copyfile(src,dst)
    if h!=digest(dst): raise ValueError(str(dst))
    return dst,h
def run(k,script,params):
    src=G/'takes'/k
    manifest=read(src/'audit.json')
    f,h=copy(src/manifest['name'])
    assert h==manifest['sha']
    sources={manifest['name']:h}
    deps=read(G/'records'/'dependencies.json')[k]
    assert h==deps['sha'] and len(deps['files'])==15
    for rel in deps['files']:
        pc=(G/rel).resolve()
        assert pc.is_relative_to(G.resolve()) and pc.suffix=='.pc2'
        sources[rel]=copy(pc)[1]
    log=OUT/(script+('-mid' if 'mid' in params else '-exposure' if 'exposure' in params else ''))
    log.mkdir(exist_ok=True,parents=True)
    save(log/(k+'.sources.json'),sources)
    t=time.perf_counter()
    with (log/(k+'.log')).open('w',encoding='utf8') as file:
        result=subprocess.run([os.environ['BLENDER'],'-b','--factory-startup','--disable-autoexec','-t','2',str(f),
            '--python-exit-code','1','-P',str(Path(__file__).with_name(script+'.py')),'--',k,*params],stdout=file,stderr=subprocess.STDOUT)
    print(k,result.returncode,round(time.perf_counter()-t,2),flush=True)
    if result.returncode: raise RuntimeError('Inspect '+str(log/(k+'.log')))
if __name__=='__main__':
    _,script,j,takes,*params=sys.argv
    all_takes=list(dict.fromkeys(row['take'] for row in PLAN.values()))
    names=all_takes if takes=='all' else takes.split(',')
    additional={'curl','doze','pounce','climb','wedge','standtrack','v4'}
    assert all(n in all_takes or n in additional for n in names)
    clock=time.perf_counter()
    with concurrent.futures.ThreadPoolExecutor(max_workers=int(j)) as pool:
        futures=[pool.submit(run,k,script,params) for k in names]
        for job in concurrent.futures.as_completed(futures):job.result()
    print('wall',time.perf_counter()-clock)
