"""Typed planar streams with exact modulo first/second differences, outer byte compression.
Reader is web/packet.mjs. Labels and shapes are in an ordinary UTF-8 JSON header.
"""
import json,struct
import numpy as np

class Packet:
    def __init__(self):
        self.fields={}
        self.chunks=[]
    def add(self,name,x,cols=1,diff=1):
        a=np.ascontiguousarray(x)
        assert name not in self.fields
        n=a.size
        assert n%cols==0 and diff in [0,1,2] and a.dtype.str[1:] in ['i2','u2','i4','u4','u1','i1','f4']
        self.fields[name]=[a.dtype.str[1:],n,cols,diff]
        if not diff:
            y=a.tobytes()
        else:
            v=a.astype('i4').reshape(-1,cols).T.copy()
            for _ in range(diff):v[:,1:]-=v[:,:-1]
            # Interpret the signed difference in the same width as the stored integer.
            shift=32-8*a.itemsize
            v=(v<<shift)>>shift
            z=(v<<1)^(v>>31)
            y=b''.join((z>>i).astype('u1').tobytes() for i in range(0,a.itemsize*8,8))
        self.chunks.append(y)
        return name
    def finish(self,path,**meta):
        raw=json.dumps([self.fields,meta],ensure_ascii=False,allow_nan=False,separators=(',',':')).encode()
        with open(path,'wb') as f:
            f.write(struct.pack('<4sI',b'WM30',len(raw)))
            f.write(raw)
            for chunk in self.chunks:f.write(chunk)
def quant(x,scale,kind='<i2'):
    q=np.rint(x*scale)
    assert np.isfinite(q).all()
    if q.size:assert q.min()>=np.iinfo(kind).min and q.max()<=np.iinfo(kind).max,(q.min(),q.max(),kind)
    return q.astype(kind)
