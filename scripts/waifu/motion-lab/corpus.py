"""Read the verified T1.8 intermediate representation without loading dense mesh caches."""
from pathlib import Path
import os, json, hashlib, time
import numpy as np

T = Path(os.environ['WAIFU_T1'])
OUT = Path(os.environ['MOTION_OUT'])
W = T / 'gem18' / 'work'
D = OUT / 'source'
def read(path):
    return json.loads(path.read_text(encoding='utf8'))
def save(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(',', ':'), allow_nan=False), encoding='utf8')
PLAN = read(T / 'gem18' / 'plan.json')
# Keep mirrored/speed/cut variants out of the fit. Also hold out major interactions.
TEST = set('stride strideA strideB hopR hopL p11 p12 alignedrest pet alignedpet patchstalk stalk chase patchchase chase0 patchchase0 air land release carry sleepD sleepW'.split())
def is_face(name):
    return name.lower().startswith(('guide', 'lid', 'p0 ', 'p1.', 'p23 ', 'p31 ', 'cranium'))
def prepare():
    D.mkdir(exist_ok=True, parents=True)
    blocks = {}
    parts = {}
    offset = 0
    # Keep a canonical id per named piece and local range. Extra mouth variants
    # never inherit vertex identities from an object at the same offset.
    for tag, seg in PLAN.items():
        meta = read(W / (tag + '.json'))
        assert meta['times'][tag] == [seg['frames'], seg['first'], 24]
        assert not len(meta['actions']) > 1
        v = h = k = 0
        ids = []
        for obj in meta['objects']:
            assert v == obj['start']
            for j in range(0, obj['count'], 1536):
                name = obj['name']
                key = (name, j)
                n, rank = meta['blocks'][len(ids)]
                assert n == min(1536, obj['count'] - j)
                b = blocks.setdefault(key, dict(name=name, j=j, id=len(blocks), size=n, refs={}))
                assert b['size']==n and tag not in b['refs']
                b['refs'][tag] = [v, h, k, rank]
                ids.append(b['id'])
                v += n
                h += 12+4*((rank+1)//2)
                k += n*rank
        assert v==meta['vertices'] and h==meta['headers'][tag]*4 and k==meta['nModes'][tag]
        parts[tag] = dict(**seg, start=offset, ids=ids, vertices=v, width=h, test=seg['take'] in TEST)
        offset += seg['frames']
    save(D / 'parts.json', parts)
    save(D / 'blocks.json', list(blocks.values()))
    print('blocks, vertices, samples, test',len(blocks),sum(b['size'] for b in blocks.values()),offset,sum(s['frames'] for s in parts.values() if s['test']))

class Corpus:
    def __init__(self):
        self.parts=read(D/'parts.json')
        self.blocks=read(D/'blocks.json')
        self.rows={}
        self.binds={}
        self.modes={}
        self.frames=sum(a['frames'] for a in self.parts.values())
        for k, p in self.parts.items():
            self.rows[k]=np.memmap(W/(k+'.raw'), mode='r',dtype='<f4',shape=(p['frames'],p['width']))
            self.binds[k]=np.memmap(W/(k+'.bind'), mode='r',dtype='<i2',shape=(p['vertices'],6))
            self.modes[k]=np.memmap(W/(k+'.modes'), mode='r',dtype='<i4').reshape(-1,2)
    def fields(self, b):
        n=b['size']
        base=None
        for tag,(v,h,k,r) in b['refs'].items():
            p=self.parts[tag]
            rest=self.binds[tag][v:v+n,:3].copy()
            if base is None:
                base=rest
            shift=(rest.astype('f4')-base)*(1/4096)
            data=self.modes[tag][k:k+n*r,0].reshape(r,n)
            shape=np.stack([(data << z)>>22 for z in (22,12,2)],axis=-1).reshape(r,3*n).astype('f4')
            co=self.rows[tag][:,h+12:h+12+2*r:2].copy()
            yield tag, base, shift, co, shape
    def residual(self,b):
        loc=[]; train=[]
        total=sum(self.parts[t]['frames'] for t in b['refs'])
        x=np.zeros((total,3*b['size']),'f4')
        i=0
        for t,base,shift,coeff,shape in self.fields(b):
            count=coeff.shape[0]
            if coeff.shape[1]:
                x[i:i+count]=coeff@shape
            if np.any(shift):
                x[i:i+count]+=shift.ravel()
            train.extend([not self.parts[t]['test']]*count)
            loc.append((t,i,i+count))
            i+=count
        assert i==total
        return base, x, loc, np.array(train)
    def transform(self,t):
        p=self.parts[t]
        start=[self.blocks[i]['refs'][t][1] for i in p['ids']]
        return self.rows[t][:,np.add.outer(start, np.arange(12))].copy().reshape(p['frames'],-1,3,4)

if __name__=='__main__':
    prepare()
    c=Corpus()
    for tag in ('stride_1','air_81','patchstalk_97','wake_301'):
        A=c.transform(tag)
        print(tag,A.shape, np.linalg.det(A[:,:,:,:3]).min(), np.linalg.det(A[:,:,:,:3]).max(),np.abs(A[:,:,:,3]).max())
    for name in ('Hair shoulder wave','V3 Petticoat','V3 Tail main','Guide Iris L','V3 Arm','P0 Tongue'):
        b=next(i for i in c.blocks if i['name']==name)
        t=time.perf_counter()
        q,x,u,tr=c.residual(b)
        print(name,x.shape,round(time.perf_counter()-t,2),np.abs(x).max(),np.mean(x*x)**.5, tr.sum(),flush=True)
