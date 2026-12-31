"""Paired colour/alpha video transport experiment. Files are local engineering outputs."""
from corpus import OUT,read,save
import numpy as np
from pathlib import Path
import time,subprocess as sp,sys,os,json,struct
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
D=OUT/'checks'
DEST=OUT/'other'/'video'
DEST.mkdir(exist_ok=True,parents=True)
SETTINGS={
    # canvas width before crop, codec, pixel format, CRF, maximum GOP
    'inspect':(800,'vp9','444',16,30),
    'studio':(800,'vp9','420',22,30),
    'near':(400,'vp9','444',18,30),
    'swap':(400,'vp9','420',22,8),
    'local':(400,'vp9','420',22,60),
    'tiny':(256,'vp9','420',24,60),
    'av1':(400,'av1','420',23,60),
    'av1hq':(800,'av1','420',17,30),
    'av1small':(256,'av1','420',24,60),
}
@lru_cache(None)
def geometry(batch,key):
    source=read(D/(batch+'-'+key+'.json'))
    active=np.zeros((800,800),bool)
    total=0
    for name in source['list']:
        a=np.memmap(D/(name+'.bin'),dtype='u1',mode='r').reshape(-1,800,800,4)
        active|=(a[:,::-1,:,3].max(0)>0)
        total+=len(a)
    assert total==source['frames']
    y,x=np.where(active)
    # Round the common bounding box to multiples of 16, leaving 4 px for filtering.
    bounds=lambda a:(max(0,(int(a.min())-4)//16*16),min(800,(int(a.max())+20)//16*16))
    x,r=bounds(x);y,b=bounds(y)
    return source,x,y,r-x,b-y

def encode(batch,key,opt):
    start=time.perf_counter()
    size,codec,fmt,crf,gop=SETTINGS[opt]
    source,x,y,w,h=geometry(batch,key)
    tw=int(np.ceil(w*size/800/2)*2);th=int(np.ceil(h*size/800/2)*2)
    label=f'{batch}-{key}-{opt}'
    output=DEST/(label+'.ivf')
    filters=(f'vflip,crop={w}:{h}:{x}:{y},split=2[c][a];'
             '[c]format=rgb24[colors];[a]alphaextract,format=rgb24[mask];'
             f'[colors][mask]vstack,scale={tw}:{th*2}:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuv{fmt}p')
    info='vp09.01.31.08' if fmt=='444' else 'vp09.00.31.08'
    flags=['-c:v','libvpx-vp9','-row-mt','1','-tile-columns','1','-deadline','good','-cpu-used','4','-b:v','0']
    if codec=='av1':
        info='av01.0.05M.08'
        flags=['-c:v','libsvtav1','-preset','7','-svtav1-params','lp=4:log-level=1']
    cmd=['ffmpeg','-nostdin','-hide_banner','-loglevel','error','-y','-threads','1','-f','rawvideo','-pix_fmt',
         'rgba','-s','800x800','-r','30','-i','pipe:0','-filter_complex_threads','2','-filter_complex',filters,*flags,
         '-threads','5','-g',str(gop),'-crf',str(crf),'-colorspace','bt709','-color_primaries','bt709',
         '-color_trc','bt709','-f','ivf',str(output)]
    with sp.Popen(cmd,stdin=sp.PIPE) as proc:
        for name in source['list']:
            proc.stdin.write((D/(name+'.bin')).read_bytes())
        proc.stdin.close()
        if proc.wait():raise RuntimeError(cmd)
    options=['ffprobe','-v','error','-select_streams','v:0','-show_entries','packet=flags,size','-of','json',str(output)]
    packets=json.loads(sp.check_output(options))['packets']
    assert len(packets)==source['frames']
    keys=[i for i,p in enumerate(packets) if 'K' in p['flags']]
    assert keys[0]==0
    report=dict(batch=batch,key=key,opt=opt,label=label,frames=len(packets),crop=[x,y,w,h],coded=[tw,th*2],
                size=size,codec=info,pixfmt=fmt,crf=crf,gop=gop,keys=keys,bytes=output.stat().st_size,
                seconds=time.perf_counter()-start)
    save(DEST/(label+'.json'),report)
    print(label,len(packets),tw,th,len(keys),report['bytes'],round(report['seconds'],2),flush=True)
    return report

if __name__=='__main__':
    batch=sys.argv[1]
    cases=[(batch,k,m) for k in sys.argv[2].split(',') for m in sys.argv[3].split(',')]
    # Keep renderer benchmarks isolated from CPU-intensive encoding.
    for _,k,_ in cases:geometry(batch,k)
    with ThreadPoolExecutor(max_workers=int(sys.argv[4]) if len(sys.argv)>4 else 2)as pool:
        data=list(pool.map(lambda args:encode(*args),cases))
    save(OUT/('video-'+batch+'-'+sys.argv[2].split(',')[0]+'-'+sys.argv[3].split(',')[0]+'.json'),data)
