"""Project new productions onto a frozen tail space. Never update the installed basis."""
from build import *
from tail import project,metrics
from skin import tail_raw
from retune import packet_read
EXTRA=['curl','doze','pounce','climb','wedge','standtrack']
A=OUT/'appendage'
def project_extra(rank):
    B=np.load(OUT/'tail'/'basis.npy')[:rank]
    P=project(B)
    stats={}
    for t in EXTRA:
        parts=[o for o in meta(t)['objects'] if o['mode']=='tail']
        assert [o['name'] for o in parts]==[o['name']for o in meta('stride')['objects']if o['mode']=='tail']
        raw=[tail_raw(t,o) for o in parts]
        start=read(OUT/'inspect_nodes'/(t+'.json'))['start']
        frames=np.asarray(read(A/(t+'.frames.json')))
        idx=np.clip(frames-int(start),0,len(raw[0])-1)
        x=np.concatenate([a[idx]for a in raw],axis=1)
        x=x.transpose(0,2,1).reshape(-1,x.shape[1]).copy()
        centre=x.mean(1,dtype='f8').astype('f4')
        x-=centre[:,None]
        w=x@P
        r=x-w@B.astype('f4')
        score=metrics(r)
        stats[t]=score
        print(t,rank,score,flush=True)
        np.savez(OUT/'tail'/f'{t}.{rank}.npz',w=w.reshape(-1,3,rank),centre=centre.reshape(-1,3),frames=frames)
    save(A/f'projection-{rank}.json',stats)
if __name__=='__main__':
    for rank in [104,136]:project_extra(rank)
