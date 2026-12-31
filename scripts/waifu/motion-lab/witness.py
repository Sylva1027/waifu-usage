"""Map source indices to the player's reordered shared mesh without changing the selection."""
from build import *

def plan():
    path=OUT/'other'
    path.mkdir(exist_ok=True)
    array=[]
    ids,objects,*_=rig(path) # same deterministic object partition as source-rig builds
    for t in TAKES:
        p=np.load(D/(t+'.npz'))
        where=p['idx']
        idx=np.full(len(where),-1,np.int32)
        for o in meta(t)['objects']:
            start=o['start'];v=objects[ids[o['name']]][0]
            i,j=np.searchsorted(where,[start,start+o['count']])
            idx[i:j]=where[i:j]+v-start
        assert idx.min()>=0 and len(np.unique(idx))==len(idx)
        array.append(dict(take=t,indices=idx.tolist(),times=p['times'].tolist()))
    save(path/'witness.json',array)
    print('Probes',sum(len(r['indices'])*len(r['times'])for r in array),'takes',len(array),'max MB',max(len(r['indices'])*len(r['times'])*12 for r in array)/1e6)

if __name__=='__main__':plan()
