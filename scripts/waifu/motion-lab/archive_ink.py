"""Fit a previously unseen facial performance without modifying published ink data."""
from archive_tail import A,EXTRA
from retune import packet_read
import curves
from packet import Packet
from corpus import OUT,read,save
from collections import defaultdict
import numpy as np
import sys

def load(common):
    basis,info,_=packet_read(common/'face.bin')
    ids={'mint':'lines-9','mist':'lines-18','rose':'lines-4'}
    keys=read(OUT/ids[common.name[4:]]/'quality.json')
    table={}
    for i,((n,label,scales),row) in enumerate(zip(info['bank'],keys)):
        key=tuple(row['key'])
        assert key[1:]==(label,n)
        matrix=basis['p'+str(i)].reshape(-1,n*3)
        B=matrix[1:].astype('f8')*np.array(scales)[:,None]
        table[key]=i,matrix[0],B,np.linalg.pinv(B,rcond=1.e-10)
    z=basis['tri'].view('u2')
    tri={};refs={}
    for i,(j,n,k) in enumerate(info['tri']):
        values=z[j:j+n]
        if k>=0:values+=z[k:k+n]
        refs.setdefault(n,j)
        tri[values.tobytes()]=i
    return table,tri,refs,z

def export(t,frozen,dst):
    table,tri,refs,z=frozen
    mesh=read(A/(t+'.mesh.json'))
    meta=mesh['curves']
    source=(A/(t+'.lines')).read_bytes()
    out=Packet()
    # Preserve triangles exactly. New diagonals are local exceptions to the frozen dictionary.
    cursor=0;delta=[];supplemental=[];indices=[]
    for off,n in meta['index']:
        key=source[off:off+2*n]
        if key in tri:idx=tri[key]
        else:
            prev=refs.get(n,-1)
            vals=np.frombuffer(key,'<u2')
            if prev!=-1:vals=vals-z[prev:prev+n]
            delta.append(vals.view('i2'))
            idx=len(tri)+len(supplemental)
            supplemental.append([cursor,n,prev]);cursor+=n
        indices.append(idx+1)
    if delta:out.add('more',np.concatenate(delta))
    groups=defaultdict(list)
    for i,row in enumerate(meta['tracks']):
        for order,(geo,idx,label,a) in enumerate(row):
            off,n=meta['shapes'][geo][:2]
            assert a==row[0][3]
            groups[(order,label,n)].append((i,indices[idx],off))
    nframes=len(meta['tracks'])
    ids=np.zeros((nframes,len(groups)),'u2')
    layout=[];pos=0;weights=[];patches={}
    original=0.;worst=0.;fields=0
    for j,key in enumerate(sorted(groups,key=lambda k:table[k][0])):
        id,mu,B,P=table[key]
        points=groups[key];n=key[2]
        y=np.stack([np.frombuffer(source,'<i2',3*n,off) for _,_,off in points])
        x=y.astype('f8')-mu
        w=np.rint(x@P)
        err=np.abs(x-w@B).max()
        original=max(original,err)
        if err>12:
            # Keep a small take-local family only where an existing family is insufficient.
            entries={p.tobytes():i for i,p in enumerate(y)}
            rev={key:i for i,key in enumerate(entries)}
            ref,vec,cols,err=curves.fit(entries,8.)
            out.add('line'+str(id),np.stack([ref,*vec]),3)
            patches[id]=[a for a,b in cols]
            w=np.array([[c[rev[p.tobytes()]] for _,c in cols]for p in y])
        worst=max(worst,err)
        layout.append([id,pos]);pos+=w.shape[1]
        block=np.zeros((nframes,w.shape[1]),'i4')
        assert np.max(abs(w),initial=0)<2**30
        for (i,h,_),v in zip(points,w):
            ids[i,j]=h;block[i]=v
        weights.append(block);fields+=len(points)
    out.add('i0',ids,len(groups))
    if pos:out.add('w0',np.concatenate(weights,axis=1),pos,2)
    out.finish(dst/(t+'.ink.bin'),frames=[[layout,pos],[[],0]],hidden=mesh.get('hidden',[]),local=patches,tri=supplemental)
    return dict(tracks=fields,groups=len(groups),patched=len(patches),extraTriangles=len(delta),
                before=original/16384,after=worst/16384,cols=pos)
if __name__=='__main__':
    src=OUT/('raw-'+sys.argv[1]);dst=OUT/('raw-'+sys.argv[2]);dst.mkdir(exist_ok=True)
    ref=load(src)
    rows={name:export(name,ref,dst) for name in EXTRA}
    print(rows)
    save(A/('ink-'+sys.argv[1]+'.json'),rows)
