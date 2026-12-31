"""Measure exactly one minute of appended performances with a real clip boundary at 360."""
from retune import packet_read
from packet import Packet
from archive_tail import EXTRA
from corpus import OUT,read,save
from shutil import copyfile
import numpy as np

def prefix(src,dst,n):
    data,meta,layout=packet_read(src)
    pack=Packet()
    if 'spline' in meta:
        total=len(meta['frames'])
        meta['frames']=meta['frames'][:n]
    else:
        total=len(meta['hidden'])
        meta['hidden']=meta['hidden'][:n]
        assert not meta['local'] and not meta['tri']
    for key,v in data.items():
        _,size,w,d=layout[key]
        if key.endswith('f') and key[:-1] in meta.get('spline',{}):
            table=meta['spline'][key[:-1]]
            rows=table['fine']
            keep=np.concatenate([np.full(len(ids),t<n-1)for t,ids in rows])
            assert len(keep)==w
            v=v.reshape(-1,w)[:,keep]
            if not np.any(keep):
                del table['fine'],table['cols']
                continue
            table.update(fine=[pair for pair in rows if pair[0]<n-1],cols=int(keep.sum()))
            w=table['cols']
        else:
            assert size==total*w,(key,size,total,w)
            v=v[:n*w].copy()
            if key in ['qc','ql','qr','tc','tl','tr']:v[-w:]=0
        pack.add(key,v,w,d)
    pack.finish(dst,**meta)
def minute(src,dst):
    dst.mkdir(exist_ok=True)
    db=read(src/'schedule.json')
    keep=['doze','pounce','climb','wedge']
    skip=set()
    for t in db['additional']:
        if t in keep:continue
        ix=db['segments'][t]['mesh']
        skip.update({t+'.ink.bin',t+'.pose.bin','mesh'+str(ix)+'.bin'})
        del db['segments'][t],db['clips'][t]
    db['additional']=keep
    db['clips']['wedge']=db['clips']['wedge'][:360]
    db['segments']['wedge'].update(frames=360,last=360)
    assert sum(len(db['clips'][k])for k in keep)==1440
    for file in src.iterdir():
        if file.name=='schedule.json' or file.name in skip:continue
        if file.name.startswith('wedge.'):prefix(file,dst/file.name,360)
        else:copyfile(file,dst/file.name)
    save(dst/'schedule.json',db)
if __name__=='__main__':
    minute(OUT/'raw-plus',OUT/'raw-minute')
