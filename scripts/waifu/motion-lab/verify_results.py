"""Re-read physical archives and completed experiments. No GPU claims from simulation.
Run on the complete local evidence directory. --artifacts skips live experiments.
The long foreground test is reported independently of short controlled tests.
"""
from corpus import OUT, read, save
from reproduce import files, sha
from pathlib import Path
from zipfile import ZipFile
import sys, hashlib

def load(name):
    return read(OUT/(name+'.json'))

def check_archives():
    physical=files(OUT,True)
    assert len(physical)==8
    report=load('reproduction')['rebuilds']
    for key,count in [('clean',8),('controls',5)]:
        row=report[key]['sha256']
        assert len(row)==count and all(row[p]==physical[p]for p in row)
    pkg=load('deliveries')
    assert len(pkg)==3
    for name,info in pkg.items():
        path=OUT/(name+'.zip')
        assert sha(path)==info['sha256'] and path.stat().st_size==info['bytes']
        with ZipFile(path)as z:
            assert z.testzip()is None
            assert sum(q.file_size for q in z.infolist())==info['expanded']
            assert not any('..'in Path(k).parts or Path(k).is_absolute()for k in z.namelist())
            if name.startswith('Gemini-30'):
                actor,=[k for k in z.namelist()if k.endswith('gemini.wpack')]
                assert hashlib.sha256(z.read(actor)).hexdigest()==load('bundle-opal')['sha256']
                assert ('Extended'in name)==any(k.endswith('additional.wpdelta')for k in z.namelist())
    for k in ('base','expanded'):
        x=load('portable-check')[k]
        assert x['wire']==x['identity']>0
        assert x['bytes']==load('bundle-opal'+(''if k=='base'else '-plus'))['bytes']
    for kind in ('minute','plus'):
        s=load('growth-opal-'+kind)
        assert s['net']==s['after']-s['base']
        assert s['delta']==(OUT/'updates'/('opal-'+kind)/'additional.wpdelta').stat().st_size
        assert s['immutable']+s['delta']==s['after']
    return {'physical':len(physical),'archives':len(pkg),'rebuilt':[8,5]}

def check_guide():
    a=load('author-budget')
    b=load('edits/fan/author-budget')
    assert a['hz']==30 and a['steps']==120
    assert [p['id']for p in b['rows']if p['changed']]==['fan']
    for key in ('','edits/fan/'):
        p=load(key+'kit-contact')['summary']
        assert not any(p[k]['intersect']for k in ('after','min','max'))
        assert p['before']['intersect']>0
        assert max(v['slip']for v in load(key+'original/binding')['checks'])<1e-5
    for name in ('postcard','book3'):
        x=load('checks/'+name)
        assert x['summary']['pass']and len(x['people'])==2
        assert all(not p['mismatch']for p in x['people'].values())
    x=load('checks/kit3')['summary']
    assert x['unique']==x['total']==1440 and x['mismatch']==0 and x['worst']>0
    return {'knots':a['points'],'changed':['fan'],'frames':x['total']}

def check_image():
    x=load('library-v9-metrics')
    assert not x['hidden']and x['summary']['count']==13458 and x['summary']['eyes']==4363
    m=x['metrics']
    h=m['axis-opal-home']
    assert h['iou'][2]>=.999 and h['mae'][2]<=.6 and h['mae'][-1]<=1.5
    assert m['axis-opal-eye']['mae'][2]<=.5
    assert x['released']['opal']['after']['current']==0
    probes=load('probe10-opal')
    assert probes['frames']==dict(key=9095,added=8935,excluded=88)
    for y in (probes,load('catalog-opal-opal-plus')):
        p=y['stats']['added']
        assert p['rms']<.04 and p['worst'][0][0]<1
    for name in ('opal','opal-plus-subset'):
        p=load('ink-'+name)
        assert p['stats']['open']['max']<1
    assert load('ink-opal')['stats']['closed']['max']<1
    x=load('exposure-probe10-opal')['groups']['all']
    assert x['observations']==81133925 and x['ratio']<1
    t=load('checks/opal-parity')['summary']
    assert t['count']==199 and t['bad']==0 and t['exceptions']==0
    f=load('checks/framing-v9')['summary']
    assert f['n']==13640 and f['edges']==0
    c=load('checks/cuts-v9')['summary']
    assert c['checks']==8*c['matched'] and c['matched'] and c['failed']==0 and c['peak']==0
    return {'mean':h['mae'][2],'iou':h['iou'][2],'relativeExposure':x['ratio'],'added':probes['frames']['added']}

def check_run():
    for name in ('hour-final','opal-run','opal30','opal-hands','opal-spring','opal-center','opal-light','opal-retry',
                 'lag-free','lag-pace','fall-old-short','fall-new-short','fall-old-deep','fall-new-deep'):
        r=load('checks/'+name)
        assert r['done'] and not(r['errors']or r['issues']or r['initiallyHidden'])
        assert not any(q[0]=='visibility'for q in r['events'])
        assert r['release']['current']==r['release']['bitmapBytes']==r['release']['queued']==0
        if name.startswith('opal'): assert r['version']=='opal'
    rows=load('compare-opal30')
    assert load('checks/desk24')['fixture']==load('checks/opal30')['fixture']
    assert rows['match']['synchronized'] and rows['match']['shared']>2800
    d=load('sustained-opal30')
    assert 29.9<=d['fps']<=30.1 and d['interval']['p99']<50
    assert not d['miss']and not d['missedPresent']
    assert len(load('sustained-opal-retry')['recovery'])==4
    startup=load('fresh-results')
    assert len(startup)==4 and all(row['n']==8 for row in startup.values())
    track=load('trajectory')
    for q in track['clocks'].values():
        assert q['phaseBreaks']==q['stepBreaks']==0
    for k,v in track['falls'].items():
        assert v['rows']==(31 if k=='short'else 46)
        assert v['commonError']<=.01 and v['endpointError']<=.01
        assert v['after']['bottomHolds']<v['before']['bottomHolds']
        assert v['after']['head']['accelRms']<v['before']['head']['accelRms']
    for name in ('opal-hands','opal-spring','opal-center'):
        actions=load('checks/'+name)['exercise']
        assert actions['done'] and [q['name']for q in actions['tests']]==['tap','cancel','place','long','shake','theme','glm','gemini','theme','idle']
        assert actions['park']['mode']=='still'and actions['park']['frames']==0
        assert [state[0] for state in actions['changes']]==['glm','gemini']
        inputs=load('input-'+name)
        assert {p['gesture']for p in inputs}=={'cancel','long','place','shake'}
        assert all(p['presented']and p['firstChoice']<=p['requested']for p in inputs)
    pace=load('recovery')
    assert len(load('gpu-opal-results')['data'])==8
    if (OUT/'sustained-opal-profile.json').exists():
        measured=load('sustained-opal-profile')
        assert measured['release']['current']==0 and not(measured['issues']or measured['errors'])
        assert load('compare-opal-profile')['match']['synchronized']
    assert pace['match']['synchronized']and abs(pace['after']['lagTail'])<abs(pace['before']['lagTail'])
    for w in ['before','after']:
        assert not pace[w]['clock']['phaseBreaks'] and not pace[w]['clock']['stepBreaks']
        assert all(any(abs(i-k)<=1 for i,*_ in pace[w]['gaps'])for k in [45,150,300,470])
    long={}
    for tag in ('hour-final','opal-run'):
        r=load('sustained-'+tag)
        long[tag]=dict(seconds=r['seconds'],fps=r['fps'],peak=r['interval']['max'],over100=r['over']['100'],
                miss=r['miss'],withinShortWindowTarget=29.9<=r['fps']<=30.1 and r['interval']['p99']<50)
    return {'foreground':d['fps'],'commonEvents':rows['match']['shared'],'long':long}

if __name__=='__main__':
    if not __debug__:raise RuntimeError('Assertions must be enabled')
    audit={'distribution':check_archives(),'guides':check_guide()}
    if '--artifacts'not in sys.argv:
        audit['visual']=check_image()
        audit['windows']=check_run()
        save(OUT/'result-check.json',audit)
    print(audit)
