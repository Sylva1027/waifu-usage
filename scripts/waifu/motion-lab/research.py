"""Build an offline review set. Only include whitelisted project outputs.
Keep original character archives, caches, app data and browser captures local."""
from pathlib import Path
import csv, hashlib, json, os, sys, zipfile
from corpus import OUT, read
from replay import ROOT,DOC,OBS
from trajectory import raw

LAB=Path(__file__).resolve().parent
ART=Path(os.environ['MOTION_AUTHOR'])
FALLS=['fall-'+v+'-'+k for k in ('short','deep')for v in ('old','new')]
RUNS=['desk24','opal30','hour-final','opal-run','opal-light','lag-free','lag-pace']
if (OUT/'sustained-opal-profile.json').is_file():RUNS.append('opal-profile')


def export(partial):
    OBS.mkdir(exist_ok=True)
    if not partial or not (OBS/'quality.csv').exists():
        with (OBS/'quality.csv').open('w',encoding='utf-8',newline='')as f:
            w=csv.writer(f,lineterminator='\n')
            keys=['home','eye','native']
            w.writerow(['clip','step','blink']+[k+'_'+m for k in keys for m in ('iou','mae')])
            x=read(OUT/'checks/library-v9.json')
            assert x['columns'][1:3]==['iou','mae']
            for q in x['rows']:
                w.writerow([q['a'],q['b'],int(q['eye'])]+[v for k in ('axis-opal-home','axis-opal-eye','axis-opal')for v in q['pairs'].get(k,[0,None,None])[1:3]])
    for name in RUNS+FALLS:
        if partial and name in ('opal-light','lag-free','lag-pace'):continue
        r=raw(name)
        fields=['ms','step','pose','part','u','speed','phase_ms']
        if name in FALLS:fields.extend(['x','bottom','head_x','head_y'])
        with (OBS/(name+'.csv')).open('w',encoding='utf-8',newline='')as f:
            w=csv.writer(f,lineterminator='\n')
            w.writerow(fields)
            for a in r['frames']:
                assert a[1]=='gemini'
                w.writerow([a[0],*a[2:8]]+(a[10:14]if name in FALLS else[]))
    print('Individual observations',sum(f.stat().st_size for f in OBS.glob('*.csv')))


def put(z,name,data):
    item=zipfile.ZipInfo(name,date_time=(2026,12,27,15,16,42))
    item.compress_type=zipfile.ZIP_DEFLATED
    item.create_system=3
    item.external_attr=0o100644<<16
    z.writestr(item,data,compresslevel=7)


def entries():
    # Include the editable prop project and its test variant. No original project
    # files are ever selected. Never include the current archive in itself.
    yield 'README.md',(LAB/'review.md.in').read_bytes()
    def add(path):
        if not path.is_file()or path.is_symlink():raise FileNotFoundError(path)
        return path.relative_to(ROOT).as_posix(),path.read_bytes()
    for path in sorted(LAB.rglob('*')):
        if path.is_file()and path.suffix in {'.md','.mjs','.py','.ps1','.html','.css','.svg','.json','.in'}:
            yield add(path)
    for path in sorted(DOC.glob('*')):
        if path.suffix in {'.md','.json'}:yield add(path)
    for name in ('gemini.wpack','additional.wpdelta'):
        yield add(OUT/'portable'/name)
    for name in RUNS+FALLS+['quality']:yield add(OBS/(name+'.csv'))
    for name in ('author-budget.md','edits/fan/author-budget.md'):
        yield add(OUT/name)
    for name in ('Atelier-30.blend','Fan-edit.blend'):yield add(ART/'props'/name)


def archive():
    dest=OUT/'Waifu-Motion-Measurements.zip'
    checks={}
    with zipfile.ZipFile(dest,'w')as z:
        for k,data in entries():
            assert k not in checks and not k.startswith('/')and '..'not in k.split('/')
            put(z,k,data)
            checks[k]=hashlib.sha256(data).hexdigest()
        put(z,'SHA256SUMS.txt',''.join(v+'  '+k+'\n'for k,v in sorted(checks.items())).encode())
    with zipfile.ZipFile(dest)as z:
        assert z.testzip()is None
        for k,v in checks.items():assert hashlib.sha256(z.read(k)).hexdigest()==v
    info=dict(bytes=dest.stat().st_size,files=len(checks)+1,sha256=hashlib.sha256(dest.read_bytes()).hexdigest())
    (OUT/'measurements-archive.json').write_text(json.dumps(info,indent=2)+'\n',encoding='utf-8')
    print(info)


if __name__=='__main__':
    if not __debug__:raise RuntimeError('Assertions must be enabled')
    partial='--partial'in sys.argv
    export(partial)
    if not partial:archive()
