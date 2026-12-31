"""Recompute a subset of the measurements from individual observations.
No NumPy, browser, WebGL, Blender, original project tree or network required.
This checks the retained observations. It does not rerender the source files.
"""
import csv
import hashlib
import json
import math
from pathlib import Path
from statistics import fmean


ROOT=Path(__file__).resolve().parents[3]
DOC=ROOT/'docs/research/waifu-motion'
OUT=ROOT/'output/motion30'
OBS=OUT/'observations'


def check(value,why):
    if not value:raise ValueError(why)


def close(actual,want,label,tol=1e-7):
    if not math.isclose(actual,want,abs_tol=tol,rel_tol=1e-10):
        raise ValueError(f'{label} = {actual}, expected {want}')


def observations(label):
    with (OBS/(label+'.csv')).open(encoding='utf-8',newline='')as source:
        for row in csv.DictReader(source):yield row


def percentile(ordered,prob):
    at=prob*(len(ordered)-1)
    lower=math.floor(at)
    return ordered[lower]+(ordered[math.ceil(at)]-ordered[lower])*(at-lower)


def visual(stats):
    ref=stats['visuals']['library-v9']['metrics']
    rows=list(observations('quality'))
    for label,k in (('home','axis-opal-home'),('eye','axis-opal-eye'),('native','axis-opal')):
        group=[a for a in rows if a[label+'_mae']]
        check(len(group)==ref[k]['count'],label+' count')
        for metric in ['iou','mae']:
            values=sorted(float(a[label+'_'+metric])for a in group)
            seq=[values[0],percentile(values,.5),fmean(values),percentile(values,.95),percentile(values,.99),values[-1]]
            for j,x in enumerate(seq):close(x,ref[k][metric][j],k+' '+metric,tol=5.1e-9)
            print(f'{label:6} {len(group):6} samples  {metric:3} mean {seq[2]:.8f}  min {seq[0]:.6f}  max {seq[-1]:.6f}')


def timing(stats,name):
    ref=stats['cadence'][name]
    t=[]
    keys=[]
    last=None
    for v in observations(name):
        t.append(float(v['ms']))
        key=(int(v['step']),v['pose'],v['part'],float(v['speed']))
        if not keys or keys[-1]!=key:keys.append(key)
        if last and name!='desk24':
            elapsed=float(last['phase_ms'])+1000/30
            duration=1000/24/float(last['speed'])
            advanced=elapsed>=duration-.00015
            close(elapsed-duration*advanced,float(v['phase_ms']),name+' clock '+str(len(t)),.0003)
            n=int(last['step'])
            check(key[0]in ((n+1,1)if advanced else(n,)),name+' discontinuous decision')
        last=v
    intervals=sorted(b-a for a,b in zip(t,t[1:]))
    check(len(t)==ref['frames']and intervals[0]>=0,name+' frame count')
    hz=1000*(len(t)-1)/(t[-1]-t[0])
    q=percentile(intervals,.99)
    close(hz,ref['fps'],name+' FPS')
    close(q,ref['interval']['p99'],name+' P99')
    close(intervals[-1],ref['interval']['max'],name+' max')
    large=sum(v>100 for v in intervals)
    check(large==ref['over']['100'],name+' long gaps')
    print(f'{name:12} {len(t):6} frames  {hz:.5f} Hz  P99 {q:.2f} ms  max {intervals[-1]:.2f} ms  >100 ms {large}')
    return keys


def landing(stats,kind):
    q=stats['travel']['falls'][kind]
    paired=[]
    for method,label in zip(['old','new'],['before','after']):
        values={}
        for row in observations('fall-'+method+'-'+kind):
            clock=int(row['step'])-q['at']+float(row['u'])
            if row['part']!='exit'or clock<28 or clock>q['contact']:continue
            check(clock not in values,kind+' duplicate clock')
            values[clock]=tuple(float(row[k])for k in ('x','bottom','head_x','head_y'))
        check(len(values)==q['rows'],kind+' missing samples')
        holds=sum(a[1]==b[1]for a,b in zip(values.values(),list(values.values())[1:]))
        d=list(values.values())
        acc=[sum((a[i]+c[i]-2*b[i])**2 for i in (2,3))for a,b,c in zip(d,d[1:],d[2:])]
        rms=math.sqrt(fmean(acc))
        close(rms,q[label]['head']['accelRms'],kind+' acceleration')
        check(holds==q[label]['bottomHolds'],kind+' holds')
        print(f'{kind:6} {label:7} bottom holds {holds}  head second difference RMS {rms:.4f}')
        paired.append(values)
    a,b=paired
    check(a.keys()==b.keys(),kind+' unpaired clocks')
    for k in a:
        if k%1==0:check(a[k]==b[k],kind+' changed integer '+str(k))


def physical(stats):
    source=stats['baseline']['files']['gemini-gemini']['bytes']
    actor=OUT/'portable/gemini.wpack'
    size=actor.stat().st_size
    check(size==stats['bytes']['opal']==sum(stats['containers']['opal']['sizes'].values()),'actor count')
    check(hashlib.sha256(actor.read_bytes()).hexdigest()==stats['containers']['opal']['sha256'],'actor hash')
    delta=OUT/'portable/additional.wpdelta'
    check(delta.stat().st_size==stats['growth']['opal-plus']['delta'],'patch size')
    print(f'{source:,} B (recorded T1.8) -> {size:,} B (verified)  {source/size:.3f}x  {-100*(1-size/source):.5f}%')


def verify():
    manifest=ROOT/'SHA256SUMS.txt'
    if not manifest.is_file():return
    count=0
    for row in manifest.read_text(encoding='utf-8').splitlines():
        digest,part=row.split('  ',1)
        target=(ROOT/part).resolve()
        check(ROOT in target.parents,part)
        check(hashlib.sha256(target.read_bytes()).hexdigest()==digest,part)
        count+=1
    print('Manifest verified',count)


if __name__=='__main__':
    verify()
    stats=json.loads((DOC/'measurements.json').read_text(encoding='utf-8'))
    physical(stats)
    visual(stats)
    series={}
    names=['desk24','opal30','hour-final','opal-run','opal-light','lag-free','lag-pace']
    for name in names:
        series[name]=timing(stats,name)
    shared=min(len(series['desk24']),len(series['opal30']))
    check(shared==stats['transitions']['opal30']['shared'],'common length')
    check(series['desk24'][:shared]==series['opal30'][:shared],'common events')
    print('Common original events',shared)
    if 'opal-profile'in stats['cadence']:
        candidate=timing(stats,'opal-profile')
        n=min(len(series['desk24']),len(candidate))
        check(n==stats['transitions']['opal-profile']['shared'],'profile count')
        check(series['desk24'][:n]==candidate[:n],'profile order')
        print('Combined settings, common original events',n)
    delayed=series['lag-free']
    check(series['lag-pace'][:len(delayed)]==delayed,'recovery changed events')
    check({k[3]for k in series['opal-light']} >= {1,.85},'missing light rate')
    print('Common interrupted events',len(delayed))
    for kind in ('short','deep'):landing(stats,kind)
    print('All retained measurements verified.')
