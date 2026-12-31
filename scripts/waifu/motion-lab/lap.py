"""Derive the original knee canopy from pivot geometry. Check all authored offsets."""
from corpus import T,PLAN,OUT,read,save
from skin import D,prepare
from packet import quant
import numpy as np
TAKES=list(dict.fromkeys(row['take'] for row in PLAN.values()))
GR=OUT/'graph'
def meta(t):return read(D/(t+'.json'))
def graph(t):return read(GR/(t+'.json'))
from local import pivots
from skin import deform,apply_graph
def ease(a,b,x):
    u=np.clip((x-a)/(b-a),0,1)
    return u*u*(3-2*u)
def plan(t):
    g=graph(t)
    parts=[o for o in meta(t)['objects'] if 'G · Bent knee support' in g['stacks'].get(o['name'],[])]
    if not parts:return [],[],None
    geo=np.load(GR/(t+'.npz'))
    use=sorted({int(a.split('#')[-1])for a in geo.files if '#' in a})
    return parts,use,geo
def basis(x):
    v=x[1:3,:2].mean(axis=0)-x[0,:2]
    u=v/np.linalg.norm(v)
    return np.array([[*u,0],[u[1],-u[0],0],[0,0,1.]])
def template():
    raw=np.load(T.parent/'gemini-G/records/lap/release-232.npz')
    ref=raw['rig']
    return {key:(raw[key]-ref[0])@basis(ref).T for key in raw.files if key!='rig'}
def arguments(t):
    parts,frames,geo=plan(t)
    if not parts:return
    raw=np.load(D/(t+'.npz'))
    keys=np.searchsorted(raw['times'],np.array(frames)*5)
    M=raw['bones'][keys]
    joints=[meta(t)['bones'].index(key)-1 for key in ['Pelvis','Knee.R','Knee.L']]
    A=M[:,joints]
    pt=pivots(t)[1][joints]
    points=(A[:,:,:,:3]@pt[None,:,:,None])[...,0]+A[:,:,:,3]
    params=[]
    groups=np.split(np.array(frames),np.flatnonzero(np.diff(frames)>1)+1)
    bounds={n:(g[0],g[-1]) for g in groups for n in g}
    for p,f in zip(points,frames):
        R=basis(p);a=p[0]
        knees=(p[1:]-a)@R.T
        x,_,z=knees.mean(axis=0)
        first,last=bounds[f]
        power=min(ease(first-1,first+4,f),1-ease(last-4,last+1,f))
        params.append([*a,*R[0,:2],x,z,knees[0,2]-knees[1,2],power])
    return frames,np.array(params)
def compute(src,ref,id,params):
    a,b,c,d,e,L,H,D,S=params
    basis=np.array([[d,e,0],[e,-d,0],[0,0,1.]])
    center=np.array([a,b,c])
    if id:
        v,l,_=((src-center)@basis.T).T
        z=(np.arange(len(src))%520//40)/12 if id==1 else np.ones(len(src))
        k=ease(-.095,.30,v)*ease(.04,.96,z)*S
        goal=c+.135-.493*z+.022*np.cos(l*13)
        delta=np.minimum(.093,np.maximum(0,.41-v))
        return np.stack([delta*d,delta*e,np.minimum(0,goal-src[:,2])],1)*k[:,None]
    v,l,h=ref.T
    k=S*ease(-.12,.32,v)*(1-.83*ease(.57,1,abs(l)))
    x=v+(L-.75)*ease(.08,.94,v)*.82
    z=np.maximum(-.18,H+np.clip(l/.45,-1,1)*D*.48)
    side=1-.88*ease(.48,.88,abs(l))
    y=h+side*((z+.114)*ease(.18,L-.035,x)-(.20+.185*ease(-.04,.54,z))*ease(L+.145,L+.59,x)+.028*np.cos(l*12)*ease(.07,L-.07,x))
    return ((np.stack([x,l,y],1)@basis+center)-src)*k[:,None]
def classify(name):return 1 if name=='V3 Lining' else 2 if name=='G · Lining seam' else 0
def template_data(pack,labels):
    table=[]
    src=template()
    ref=[]
    for name in sorted(p['name'] for p in plan('join')[0]):
        ix=labels.index(name)
        ref.append(quant(src[name],16384))
        table.append([ix,classify(name)])
    pack.add('lap',np.concatenate(ref),3)
    return table
def curve(t):
    frames,params=arguments(t)
    runs=np.split(np.arange(len(frames)),np.flatnonzero(np.diff(frames)>1)+1)
    windows=[[frames[int(ix[0])],params[ix].tolist()] for ix in runs]
    return windows[0] if len(windows)==1 else windows
def verify(t):
    ref=template()
    parts,frames,geo=plan(t)
    raw=np.load(D/(t+'.npz'))
    keys=np.searchsorted(raw['times'],np.array(frames)*5)
    bone=prepare(raw['bones'][keys])
    values=raw['values'][keys]
    g=graph(t);slots=geo['slots'][:,keys]
    _,params=arguments(t)
    stuff=[]
    for o in parts:
        name=o['name'];field=ref[name];ix=np.arange(o['count'])
        pos=deform(o,ix,bone,values)
        input=pos
        for tag in g['stacks'][name][:-1]:
            input=apply_graph(g['graphs'][tag],slots,input)
        for u,(frame,args) in enumerate(zip(frames,params)):
            d=compute(input[u],field,classify(name),args)
            key=name+'#'+str(frame)
            orig=geo[key] if key in geo.files else np.zeros_like(d)
            dist=np.linalg.norm(d-orig,axis=1)
            stuff.append([float(dist.max()),float((dist@dist)/len(dist)),frame,name,len(dist)])
    print(t,'peak',sorted(stuff,reverse=True)[:3],'rms',np.sqrt(np.mean([v[1] for v in stuff])),flush=True)
    return stuff
if __name__=='__main__':
    save(OUT/'lap-validation.json',{t:verify(t) for t in TAKES if plan(t)[0]})
