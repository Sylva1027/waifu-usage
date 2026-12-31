"""Keep source keys. Add a shape correction only if the joint path bends off its chord.
Input samples are Blender knots with dyadic times. The 30 Hz validation instants
are disjoint from these fitting samples except at the original keys.
"""
from local import *
from packet import quant

class Spline:
    def __init__(self,t,pack):
        self.t=t
        self.pack=pack
        self.source=load(t)
        self.mid=load(t,'.mid')
        self.quarter=load(t,'.quarters')
        self.k=self.source['times']%5==0
        self.frames=self.source['times'][self.k]//5
        self.where=np.flatnonzero(np.diff(self.frames)==1)
        self.keep=~np.isin(self.frames[self.where],CUTS.get(t,[]))
        self.params={}
        self.fine=None
        plan=read(OUT/('fine-plan.json' if any(r['take']==t for r in PLAN.values()) else 'extra-plan.json'))
        if t in plan:
            self.fine=load(t,'.fine')
            self.at=np.searchsorted(self.frames,plan[t])
            self.local=np.searchsorted(self.where,self.at)
            assert np.array_equal(self.where[self.local],self.at)
            assert np.array_equal(self.fine['times'].reshape(len(self.at),-1)[:,0],np.array(plan[t])*5+5/16)

    def fields(self,key):
        y=self.source[key][self.k]
        return [y,self.mid[key],self.quarter[key],self.fine[key] if self.fine else None]

    def joints(self,detail):
        p,c=pivots(self.t)
        sides=[encode(v,self.t) if v is not None else (None,None) for v in self.fields('bones')]
        q,dx=map(list,zip(*sides))
        q[0]=sign_continuous(q[0])
        for i,ix in enumerate([self.where,np.repeat(self.where,2),np.repeat(self.at,12) if self.fine else None],1):
            if q[i] is not None:
                q[i]=orient(q[i],q[0][ix])
        keys=np.max(abs(np.concatenate([v for v in dx if v is not None])),axis=(0,2))>.00001
        offsets=np.where(keys)[0]
        self.add('q',q,65520 if detail else 32760,.000010 if detail else .000033,4)
        self.add('t',[v[:,keys] if v is not None else None for v in dx],32768 if detail else 16384,.000025 if detail else .000080,3)
        return offsets.tolist()

    def add(self,key,fields,scale,eps,d=1):
        v,m,quarter,extra=fields
        n=len(v);w=self.where;ok=self.keep
        x=v.astype('f8').reshape(n,-1)
        cols=x.shape[1]
        half=m.astype('f8').reshape(len(w),cols)
        q=quarter.astype('f8').reshape(len(w),2,cols)
        left=x[w];right=x[w+1]
        q0=q[:,0];q1=q[:,1]
        mid=half-.5*(left+right)
        lo=q0-(.75*left+.25*right+.75*mid)
        hi=q1-(.25*left+.75*right+.75*mid)
        p=self.params[key]=dict(scale=scale)
        def store(label,engine,rate=scale,order=1):
            kind='i4' if abs(engine).max(initial=0)*rate>32766 else 'i2'
            self.pack.add(label,quant(engine,rate,kind),cols,order)
        store(key,x,scale,2)
        for label,src in [('c',mid),('l',lo),('r',hi)]:
            arr=np.zeros_like(x)
            arr[w[ok]]=np.where(abs(src[ok])>=eps,src[ok],0)
            if arr.any():store(key+label,arr)
        if extra is None:return
        rows=np.zeros((len(self.at),17,cols),'f8')
        rows[:,[j for j in range(1,16) if j%4]]=extra.reshape(len(self.at),12,cols)
        a=self.local
        rows[:,0]=left[a];rows[:,4]=q0[a];rows[:,8]=half[a];rows[:,12]=q1[a];rows[:,16]=right[a]
        # Nonuniform sources can be singular around an IK pole. For a large angular arc
        # keep the continuous lift within the interval, even if the next key has opposite sign.
        if key=='q':
            for i in range(len(rows)):
                rows[i]=sign_continuous(rows[i].reshape(17,-1,4)).reshape(17,-1)
        control=np.linspace(0.,1.,17)[None,:,None]
        h=4*control*(1-control)
        approx=(left[a,None]*(1-control)+right[a,None]*control
            +h*(mid[a,None]+(control-.5)*((control-.75)*lo[a,None]+(control-.25)*hi[a,None])/.09375))
        delta=rows-approx
        active=np.abs(delta).reshape(len(rows),17,-1,d).max(axis=(1,3))>=eps*3.5
        if not active.any():return
        details=[];keys=[]
        for i in range(len(rows)):
            if not active[i].any():continue
            columns=np.flatnonzero(np.repeat(active[i],d))
            keys.append([int(self.at[i]),columns.tolist()])
            details.append(rows[i][:,columns])
        values=np.concatenate(details,axis=1)
        kind='i4' if abs(values).max()*scale>32766 else 'i2'
        self.pack.add(key+'f',quant(values,scale,kind),values.shape[1],2)
        p.update(fine=keys,cols=values.shape[1])
