"""Compare order of differentiation on shot-local GLM pose and mode tracks."""
from glm_source import read, save, dest
from retune import packet_read
from packet import Packet
from shutil import copyfile
import sys

def analyze(base,name,pose_order,coeff_order,*subset):
    source=dest/base
    target=dest/name
    assert source!=target
    target.mkdir(exist_ok=True)
    conf=read(source/'codec.json')
    for k in (subset or conf['ids']):
        x,m,l=packet_read(source/(k+'.bin'))
        p=Packet()
        for field,v in x.items():
            cols,diff=l[field][2:]
            if field in ('fine','big'):diff=pose_order
            if field=='coeff':diff=coeff_order
            p.add(field,v,cols,diff)
        p.finish(target/(k+'.bin'),**m)
    if not subset:
        for k in ['bind','parent','patch',*('mode'+str(i)for i in range(len(conf['sizes'])))]:
            copyfile(source/(k+'.bin'),target/(k+'.bin'))
    conf.update(name=name,orders=[pose_order,coeff_order],trackBase=base)
    save(target/'codec.json',conf)
if __name__=='__main__':
    analyze(*sys.argv[1:3],*map(int,sys.argv[3:5]),*sys.argv[5:])
