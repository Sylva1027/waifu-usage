"""Sort once in the compiler. Retain exactly the changed triangle corners on transitions."""
from corpus import read
import numpy as np

class Surface:
    def __init__(self,cache):
        self.cache=cache
        self.base=None
        self.total=self.modified=0
    def read(self,tag,mapping):
        data=np.fromfile(self.cache/(tag+'.tri32'),'<u4')
        order=np.empty(sum(x[2] for x in mapping),'<u4')
        for start,to,n in mapping:
            order[start:start+n]=np.arange(to,to+n)
        return order[data]
    def emit(self,tag,out,body):
        indices=self.read(tag,body['mapping'])
        assert len(indices)==body['triangles']*3
        if self.base is None:self.base=indices.copy()
        if len(indices)>len(self.base):self.base=np.pad(self.base,(0,len(indices)-len(self.base)))
        pos=np.flatnonzero(indices!=self.base[:len(indices)]).astype('<u4')
        delta=(indices[pos]-self.base[pos]).view('<i4')
        assert np.array_equal((self.base[pos]+delta).astype('u4'),indices[pos])
        out.add('at',pos)
        out.add('value',delta,1,0)
        self.total+=len(indices);self.modified+=len(pos)
        return {k:body[k] for k in ('flat','batches','vertices','triangles') if k in body}
    def finish(self,common):
        common.add('fixed',self.base,1,1)
        print('changed corners',self.modified,'total',self.total)
