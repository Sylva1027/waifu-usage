"""Produce a compact public evidence ledger from the measurements, with no home
page contents, desktop screenshots, account metadata or addresses. Missing future
experiments are omitted. Regenerate only after the corresponding check finishes.
"""
from corpus import OUT, read, T, PLAN, TEST
import numpy as np
from pathlib import Path
import json,sys,collections
def has(k):return (OUT/(k+'.json')).is_file()
def get(k):return read(OUT/(k+'.json'))
def pick(x,keys):return {k:x[k]for k in keys.split() if k in x}
def clean(x):
    if isinstance(x,float):return round(x,10)
    if isinstance(x,list):return list(map(clean,x))
    if isinstance(x,dict):return {k:clean(v)for k,v in x.items()}
    return x

def accounting():
    # Read each object once even if many logical paths alias its compressed bytes.
    path=T/'study18'/'dist-fast'
    info=read(path/'current.json')['roles']['gemini']
    with (path/('gemini-'+info['version']+'.wpack')).open('rb') as f:
        f.seek(-12,2)
        assert f.read(8)==b'WAIFU870'
        n=int.from_bytes(f.read(4),'little')
        f.seek(-12-n,2)
        rows=json.loads(f.read(n))['objects']
    by=collections.Counter({'index':n+12})
    keys={'/gem18/'+k+'.bin.zst.bin'for k in PLAN}
    for row in rows:
        k=row['urls'][0]
        category='segments' if k in keys else 'common' if k.startswith('/gem18/') else k.split('/')[1]
        by[category]+=row['encoded']
    assert sum(by.values())==info['bytes']
    current=get('bundle-opal')
    size=current['sizes']
    control=sum(size[k]for k in ('rig','shapes','tail','face','ink','poses','schedule'))
    assert sum(size.values())==current['bytes']
    return dict(fast=by,opal=size,controlInclusive=control,ratio=info['bytes']/current['bytes'],
        fractionRemoved=1-current['bytes']/info['bytes'],segments=len(keys))

def geometry(name):
    x=get(name)
    result={}
    for k,m in x['stats'].items():
        v=pick(m,'count rms quantiles exceed')
        v['max']=m['worst'][0]
        result[k]=v
    return {'frames':x['frames'],'pixels800':result}

def visuals(name):
    x=get(name+'-metrics')
    y=pick(x,'dpr zoom msaa hidden summary clips open closed')
    y['range']=['min','median','mean','p95','p99','max']
    y['metrics']={k:{**pick(v,'count iou mae gradient premul above15'),'worst':v['extreme']['mae'][0]}for k,v in x['metrics'].items()if k.endswith(('eye','home'))or k.startswith('axis-')}
    return y

def traces(name):
    x=get('sustained-'+name)
    return pick(x,'seconds first frames fps interval theme role viewport miss missedPresent holds between recovery errors issues peakGpu peakQueue bitmaps release over changes cache current objects control spans diagnostics')

def partitions():
    rows=get('checks/library-v9')['rows']
    takes=get('raw-opal/schedule')['segments']
    groups=collections.defaultdict(list)
    for row in rows:
        mark='closed' if row['eye'] else 'body'
        name=takes[row['tag']]['take']
        prior='heldFromInitialFit' if name in TEST else 'initialFit'
        pair=row['pairs']['axis-opal-home']
        for key in (mark,mark+'/'+prior,'clip/'+row['a']):groups[key].append(pair)
    out={}
    for key,entry in groups.items():
        x=np.array(entry)
        out[key]=dict(n=len(x),iou=float(x[:,1].mean()),mae=float(x[:,2].mean()),
                peak=float(x[:,2].max()),gradient=float(x[:,3].mean()),over20=float(x[:,6].mean()))
    return out

def engines(name):
    x=get('checks/'+name)
    return {'summary':x['summary'],'people':{k:pick(v,'unique firstSeekTicks warmSeekMs paintMs loop mismatch edges wh')for k,v in x['people'].items()}}

def ink(name):
    x=get('ink-'+name)
    data=pick(x,'name takes compared skipped cases levels')
    data['stats']=pick(x['stats'],'open closed remesh')
    data['worst']=x['peaks'][:3]
    return data

def summary():
    baseline=get('baseline')
    s={'baseline':pick(baseline,'files summary life qa'),'accounting':accounting()}
    modes='hi eco arc pulse silk grain draft fold rose mint mist satin lilac iris fern reed rill pool river spray pearl jade amber wax opal opal-plus opal-minute glm-azure glm-frost glm-ocean'.split()
    s['bytes']={k:get('bundle-'+k)['bytes']for k in modes}
    s['containers']={k:pick(get('bundle-'+k),'version sha256 bytes objects urls sizes quality body eyes views sums')for k in ('wax','opal','opal-plus','opal-minute','glm-ocean')}
    s['growth']={k:pick(get('growth-'+k),'base after immutable delta net seconds singles')for k in ('wax-plus','opal-plus','opal-minute')}
    s['growth']['existingMotionDistances']=get('appendage/novelty')
    s['reproduction']=get('reproduction')
    if has('result-check'):s['audit']=get('result-check')
    s['pencil']=pick(get('pencil-opal'),'shared points shapes models local')
    s['ink']={k:ink(k) for k in ('wax','opal','opal-plus-subset')}
    s['position']={k:geometry(k)for k in ('probe1-linear','probe2-pulse','probe5-mint','probe8-jade','probe8-amber','probe9-wax','probe10-opal','catalog-wax-wax-plus','catalog-opal-opal-plus')if has(k)}
    s['persistence']={k:pick(get(k),'offset Hz n groups')for k in ['exposure-probe9-wax','exposure-probe10-opal']if has(k)}
    s['visuals']={k:visuals(k)for k in ['library-v4','library-v7','library-v8','library-v9']if has(k+'-metrics')}
    if has('library-v9-metrics'):s['visualGroups']=partitions()
    s['transitions']={k:get('compare-'+k)['match'] for k in ['fixed30a','light30a','desk30','opal30','opal-light','opal-profile'] if has('compare-'+k)}
    s['cadence']={k:traces(k)for k in 'desk24 desk30 wax-light retry-wax hour-final ocean-live opal24 opal30 opal-light opal-retry opal-hands opal-spring opal-center opal-run opal-idle opal-profile lag-free lag-pace'.split() if has('sustained-'+k)}
    s['startup']={k:{t:pick(v,'n first batch renderer traffic callback') for t,v in get(k+'-results').items()}for k in ('single','fresh') if has(k+'-results')}
    s['input']={}
    if has('trajectory'):s['travel']=get('trajectory')
    if has('recovery'):s['recovery']=get('recovery')
    for name in ['hands-a','hands-b','hands-c','hands-integrated','opal-hands','opal-spring','opal-center']:
        if not has('checks/'+name):continue
        x=get('checks/'+name)['exercise']
        s['input'][name]={**pick(x,'done tests presses changes'),'picks':[pick(b,'ms asked ready')for b in x['picks']]}
        if 'park'in x:s['input'][name]['park']=pick(x['park'],'mode frames')
        if has('input-'+name):s['input'][name]['poses']=get('input-'+name)
    if has('checks/real7'):s['input']['manual']=pick(get('checks/real7').get('input',{}),'presses air')
    s['power']={k:pick(get(k+'-results'),'window combined')for k in ['gpu-paired','gpu-opal'] if has(k+'-results')}
    for k,v in s['power'].items():
        v['windows']=[pick(row,'name n watts gpu boardMiB cores peakQueue missing over67 over100 summary')
                       for row in get(k+'-results')['data']]
    if 'gpu-opal'in s['power']:
        from analyze import compare
        def fetch(run):
            return get('checks/board-'+str(run)+('-fast'if run in [2,5]else '-opal'))
        def cost(q):
            return dict(count=q['summary']['count'],rate=q['summary']['rate'],
                        queue=pick(q['sample'],'made swapped missing peakQueue peakBytes peakGpu'),
                        release=pick(q['release'],'allocations peak current objects traffic error'))
        sealed=s['power']['gpu-opal']
        sealed['paired']=[compare(fetch(i),fetch(j))for i,j in [(2,3),(5,4)]]
        sealed['perRun']={str(i):cost(fetch(i))for i in range(2,6)}
    s['tests']={k:get('checks/'+k)['summary'] for k in 'final-parity framing-v8 opal-parity framing-v9 cuts-v9 kit3'.split()if has('checks/'+k)}
    s['math']={k:get(k) for k in ['verified-wax','checks/static-mint','other/author-check','kit-contact','original/binding']}
    s['procedural']={k:engines(k)for k in ['book3','postcard']}
    s['props']=pick(get('kit-results'),'bytes motionOnly code')
    s['props']['play']=get('checks/kit3')['play']
    s['props']['geometry']=get('checks/kit3')['parts']
    s['props']['stress']=get('original/stress')['auditAll']
    s['props']['budget']=get('author-budget')
    trial='edits/fan/kit-results'
    if has(trial):
        fingerprints=lambda k:{label:v['surfaceHash']for label,v in get(k)['parts'].items()}
        a,b=fingerprints('kit-results'),fingerprints(trial)
        assert [k for k in a if a[k]!=b[k]]==['fan']
        s['props']['revision']={'base':a,'changed':b,'source':get(trial)['origin']}
    if has('checks/plates4'):s['expressions']=get('checks/plates4')['deltas']
    s['guide']=pick(get('cue/cost'),'n control guide basis driver recoveredMax finalMax replayMax input seconds')
    s['procedural']['score']=get('original/checks')['score']
    s['procedural']['descriptions']={k:pick(v,'cost n maxMiss gripError grips seatDrift maxSlip')for k,v in get('original/checks')['people'].items()}
    s['video']=get('video-all-stats')
    s['glm']={k:get('checks/'+k)['summary'] for k in ('glm-azure-all','glm-frost-all','glm-ocean-all')if has('checks/'+k)}
    s['glm']['pages']=get('glm/ocean/decoded/pages')
    s['glm']['geometry']=get('glm/ocean/verified')['summary']
    s['glm']['cost']=get('glm/ocean/sizes')['sums']
    s['entropy']={k:get('range-'+k)['overview']for k in ('wax','glm-ocean')}
    s['deployment']={'worker':get('exhibit/worker'),'checks':get('portable-check'),
        'archives':{k:pick(v,'bytes expanded sha256')for k,v in get('deliveries').items()}}
    return s

if __name__=='__main__':
    root=Path(__file__).resolve().parents[3]
    dest=root/'docs/research/waifu-motion/measurements.json' if '--public'in sys.argv else OUT/'measurements.json'
    obj=summary()
    doc=json.dumps(clean(obj),ensure_ascii=False,indent=2,allow_nan=False)+'\n'
    assert not any(t in doc for t in ['Users\\','E:/','E:\\','localhost','127.0.0.1','@'])
    dest.write_text(doc,encoding='utf8',newline='\n')
    print('exported',dest.name,len(doc),'characters',len(obj),'sections')
