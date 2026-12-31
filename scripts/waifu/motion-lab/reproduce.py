"""Verify the installed artifacts against cold and direct builds.
Read every physical object, not just the manifests or the totals.
"""
from corpus import read,save,OUT
from pathlib import Path
import hashlib,sys,os

def sha(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f,'sha256').hexdigest()

def files(base,packages):
    found=[]
    for name in ('opal','opal-plus','opal-minute'):
        m=read(base/f'bundle-{name}.json')
        path=base/('dist-'+name)/('gemini-'+m['version']+'.wpack')
        assert path.stat().st_size==m['bytes'] and sha(path)==m['sha256']
        found.append(path)
        if name!='opal':
            found.append(base/'updates'/name/'additional.wpdelta')
    if packages:
        for label in read(base/'deliveries.json'):found.append(base/(label+'.zip'))
    return {p.relative_to(base).as_posix():dict(bytes=p.stat().st_size,sha256=sha(p))for p in found}

def check(tag):
    base=OUT/'rebuilds'/tag
    packages=(base/'deliveries.json').exists()
    reference=files(OUT,packages)
    repeat=files(base,packages)
    if reference!=repeat:
        for f in sorted(set(reference)|set(repeat)):
            if reference.get(f)!=repeat.get(f):print('different',f)
        raise ValueError(tag)
    if (base/'raw-grain/face.bin').exists():
        direct=False
    else:
        direct=True
        assert not (base/'lines-9').exists()
        assert not any((base/'raw-wax').glob('*.ink.bin'))
        assert not list((base/'appendage').glob('*.lines'))
        assert not list((base/'raw-wax-plus').glob('*.ink.bin'))
        assert not list((base/'dist-wax').glob('*.wpack'))
        for f in (base/'rig_export').glob('*.npz'):
            import numpy as np
            with np.load(f)as d:
                if 'witness'in d:assert d['witness'].size==0 and not np.any(d['times']%5)
    print(tag,len(reference),'physical files matched, direct',direct)
    return dict(direct=direct,packages=packages,bytes=sum(k['bytes']for k in reference.values()),sha256=reference)

def changed(a,b):
    x=read(OUT/f'bundle-{a}.json')['parts']
    y=read(OUT/f'bundle-{b}.json')['parts']
    keep=lambda k:k.endswith('.pose.bin')or k.endswith(('rig.bin','shapes.bin','tail.bin','schedule.json','materials.bin')) or k.startswith('/m30/mesh')
    v={k:w for k,w in x.items()if keep(k)}
    assert v=={k:w for k,w in y.items()if keep(k)}
    return dict(files=len(v),bytes=sum(w['bytes']for w in v.values()))

if __name__=='__main__':
    out={'rebuilds':{tag:check(tag) for tag in sys.argv[1:]},
        'shared':{tag:changed('wax'+tag,'opal'+tag)for tag in ('','-plus','-minute')}}
    save(OUT/'reproduction.json',out)
