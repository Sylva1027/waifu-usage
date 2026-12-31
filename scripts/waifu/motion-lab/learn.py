"""Shared shape fields, trained independently of motion tracks. No global vertex cache."""
from corpus import Corpus, OUT, is_face, read, save
import numpy as np
import time, os, sys, argparse, concurrent.futures

FIELD = None
def setup():
    global FIELD
    FIELD = Corpus()

def error(x):
    # Per-frame RMS across vertices and worst coordinate. Report vector error separately.
    return np.sqrt(np.einsum('ij,ij->i', x, x) * (3/x.shape[1])), np.maximum(x.max(1), -x.min(1))

def metrics(x, loc):
    rms, peak=error(x)
    at=np.argmax(peak)
    t,i,j=next(row for row in loc if row[1]<=at<row[2])
    return dict(rms=float(np.mean(rms.astype('f8')**2)**.5),worstRms=float(rms.max()),
                worstCoord=float(peak[at]),where=[t,int(at-i)])

def shape_fit(x, subset, eps, scale, limit=88):
    """Select representatives in time, then add directions only where the residual requires it."""
    codes=[]; tracks=[]
    active=np.flatnonzero(subset)
    rms, peak=error(x)
    score=np.maximum(rms/eps, peak/(7*eps))
    need=score[active].max()
    # The last add can quantize a very large first component with its own corrective field.
    while need>1 and len(codes)<limit:
        ix=active[score[active]>.35]
        ix=np.unique(np.r_[ix[np.linspace(0,len(ix)-1,min(144,len(ix)),dtype=int)],
                           active[score[active].argmax()]])
        sample=x[ix]
        vals,u=np.linalg.eigh((sample@sample.T).astype('f8'))
        modes=min(np.count_nonzero(vals>1.e-13),limit-len(codes),24)
        if modes==0: break
        # Use the fewest temporal singular vectors meeting the trial residual.
        weights=u[:,::-1][:,:modes]
        left=np.cumsum(weights**2*vals[::-1][:modes],axis=1)
        good=np.all((sample**2).sum(1)[:,None]-left < (.87*eps)**2*(x.shape[1]/3),axis=0)
        n=int(np.argmax(good)+1) if np.any(good) else modes
        vec=weights[:,:n].T.astype('f4')@sample
        q=np.rint(vec*(scale / np.maximum(np.abs(vec).max(1,keepdims=True),1.e-14))).astype('i2')
        basis=q.astype('f4')
        co=x@np.linalg.pinv(basis.astype('f8')).astype('f4')
        # Absolute units give a deterministic quantization error across all segments.
        step=eps/(scale*max(10, 4*np.sqrt(n)))
        w=np.rint(co/step).astype('i4')
        x-=w.astype('f4')*step@basis
        codes.extend(q)
        tracks.extend((w[:,i],step) for i in range(n))
        rms,peak=error(x)
        score=np.maximum(rms/eps,peak/(7*eps))
        need=score[active].max()
    return codes,tracks

def fit(job):
    bi, variant=job
    b=FIELD.blocks[bi]
    target=OUT/variant
    t0=time.perf_counter()
    eps={'fine':.00058,'mid':.0016,'small':.0034}[variant]
    if is_face(b['name']):eps*=.32
    if 'Finger' in b['name'] or 'Outsole' in b['name']:eps*=.55
    scale=511 if variant!='small' else 127
    if not any(row[-1] for row in b['refs'].values()) and len(b['refs'])==len(FIELD.parts):
        base=next(FIELD.fields(b))[1]
        np.savez(target/f'{bi}.npz',base=base,q=np.empty((0,3*b['size']),'i2'))
        return dict(id=bi,n=b['size'],name=b['name'],train=0,rank=0,ms=round((time.perf_counter()-t0)*1e3))
    base,x,loc,tr=FIELD.residual(b)
    codes,tracks=shape_fit(x,tr,eps,scale)
    first=len(codes)
    a,p=error(x)
    held=~tr
    unseen=dict(rms=float(np.mean(a[held]**2)**.5),peak=float(p[held].max()),
                miss=int(np.count_nonzero((a[held]>eps)|(p[held]>eps*7)))) if held.any() else None
    more,extras=shape_fit(x,held,eps,scale) if held.any() else ([],[])
    codes+=more;tracks+=extras
    q=np.array(codes,'i2').reshape(len(codes),3*b['size'])
    data=dict(base=base,q=q)
    if tracks:
        data.update(w=np.stack([v for v,_ in tracks],axis=1),step=np.array([s for _,s in tracks],'f4'))
    np.savez(target/f'{bi}.npz',**data)
    return dict(id=bi,n=b['size'],name=b['name'],train=first,rank=len(q),held=unseen,eps=eps,**metrics(x,loc),ms=round((time.perf_counter()-t0)*1e3))

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('variant',choices=['small','mid','fine'])
    parser.add_argument('-j',type=int,default=5)
    parser.add_argument('--sample',action='store_true')
    parser.add_argument('--resume',action='store_true')
    args=parser.parse_args()
    target=OUT/args.variant
    target.mkdir(exist_ok=True)
    bv=read(OUT/'source'/'blocks.json')
    chosen=[b for b in bv if b['name'] in {'Hair shoulder wave','V3 Arm','Guide Iris L','Cranium','V3 Petticoat','Hair lower hook','V3 Tail main','P0 Tongue','G · Underfrill'}] if args.sample else bv
    jobs=[(b['id'],args.variant) for b in sorted(chosen,key=lambda b:-b['size']) if not (args.resume and (target/f"{b['id']}.json").is_file())]
    begin=time.perf_counter()
    with concurrent.futures.ProcessPoolExecutor(max_workers=args.j,initializer=setup) as pool:
        for i,done in enumerate(concurrent.futures.as_completed([pool.submit(fit,j) for j in jobs])):
            row=done.result()
            save(target/f"{row['id']}.json",row)
            if args.sample or i%25==0:
                print(i,round(time.perf_counter()-begin,2),row['name'],row['id'],row['train'],row['rank'],round(row.get('worstRms',0),6),row['ms'],flush=True)
    rows=[read(target/f"{b['id']}.json") for b in chosen]
    save(target/('sample.json' if args.sample else 'report.json'),rows)
    for k in ['train','rank']:
        print(k,'max',max(r[k] for r in rows),'fields',sum(r[k] for r in rows),'elements',sum(r[k]*r['n'] for r in rows))
    print('wall',time.perf_counter()-begin)
