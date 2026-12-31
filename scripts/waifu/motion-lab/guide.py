"""Read a verified copy of a pre-cache Blender take and its original small pose skeleton."""
from pathlib import Path
import hashlib,shutil,sys,os,subprocess,concurrent.futures
from corpus import T,OUT,read,save
R=T.parent/'gemini-tail-R'
A=Path(os.environ['MOTION_AUTHOR'])/'historical'
O=OUT/'cue'
def digest(f):
    with f.open('rb')as stream:return hashlib.file_digest(stream,'sha256').hexdigest()
def take(k):
    assert k.isalnum()
    a=read(R/'takes'/k/'done.json')
    src=Path(a['source'])
    target=A/(k+'.blend')
    assert src.suffix=='.blend' and src.resolve().drive.lower()=='e:'
    if not target.exists():shutil.copyfile(src,target)
    assert digest(target)==digest(src)==a['sourceHash']
    with (O/(k+'.binding.log')).open('w',encoding='utf8')as stream:
        subprocess.run([os.environ['BLENDER'],'-b','--factory-startup','--disable-autoexec','-t','2',str(target),
            '--python-exit-code','1','-P',str(Path(__file__).with_name('capture_guide.py')),'--',k],
            stdout=stream,stderr=subprocess.STDOUT,check=True)
    v=read(O/(k+'.binding.json'))
    print(k,v['armature'],v['objects'][6]['mods'],len(v['objects'][6]['keys']),flush=True)
if __name__=='__main__':
    A.mkdir(exist_ok=True,parents=True);O.mkdir(exist_ok=True,parents=True)
    with concurrent.futures.ThreadPoolExecutor(max_workers=3)as pool:list(pool.map(take,sys.argv[1:]))
