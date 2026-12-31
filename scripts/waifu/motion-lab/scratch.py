"""Inventory only the reproducible engineering caches of this trial.
Read both copies of the duplicate take mirrors and record checksums before
archiving. Regenerate one independent GLM segment after redirecting SCRATCH.
This audit never unlinks any file or edits the source trees.
"""
from corpus import OUT, read, save
from reproduce import sha
import os
from pathlib import Path
import glm_source as glm

def trace():
    author=Path(os.environ['MOTION_AUTHOR'])
    result={}
    for name in ('clean','controls'):
        root=author/'rebuilds'/name/'mirror'
        dst=author/'mirror'
        keys={}
        for p in sorted(root.rglob('*')):
            if not p.is_file():continue
            key=p.relative_to(root)
            original=dst/key
            assert original.is_file() and original.resolve().is_relative_to(dst.resolve())
            assert p.resolve().is_relative_to(root.resolve()) and not p.is_symlink()
            assert p.stat().st_size==original.stat().st_size
            checksum=sha(p)
            assert sha(original)==checksum
            keys[key.as_posix()]=[p.stat().st_size,checksum]
        assert keys
        print(name,len(keys),sum(v[0]for v in keys.values()),flush=True)
        result[name]=keys
    assert result['clean']==result['controls']
    shots=glm.metadata()
    files={}
    for key,info in shots.items():
        m=glm.sample(key,info['frames'])
        p=glm.cache_path(key)
        assert p.resolve().is_relative_to(glm.src.resolve())
        files[p.name]=[m.nbytes,sha(p)]
    assert len(files)==62
    print('reference',sum(v[0]for v in files.values()),flush=True)
    result['reference']=files
    key=min(shots,key=lambda k:shots[k]['frames'])
    tmp=OUT/'glm'/'reference-test'
    tmp.mkdir(parents=True,exist_ok=True)
    generate=glm.originals()['generate']
    generate.__globals__['SCRATCH']=tmp
    generate(key)
    sample=tmp/(key+'.bin')
    assert sha(sample)==files[sample.name][1]
    result['sameReference']=sample.name
    print('matching sample',sample.name)
    save(OUT/'scratch-audit.json',result)

if __name__=='__main__':trace()
