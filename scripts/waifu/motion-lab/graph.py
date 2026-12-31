"""Lower the actual post-skin position graphs to scalar arithmetic and sparse vector keys."""
from pathlib import Path
import bpy, numpy as np, sys, json, os
D=Path(os.environ['MOTION_OUT'])
out=D/'graph'
k=sys.argv[-1]
u=np.load(D/'rig_export'/(k+'.npz'))['times']/5
s=bpy.context.scene
stacks={};graphs={};extra={};slots=[];knot=[]
def graph(g):
    curves={f.data_path:f for f in g.animation_data.action.fcurves} if g.animation_data and g.animation_data.action else {}
    mod=next(n for n in g.nodes if n.bl_idname=='GeometryNodeSetPosition')
    assert not mod.inputs['Position'].is_linked and not mod.inputs['Selection'].is_linked
    # Every operand is either an earlier expression, a spatial coordinate, or
    # a uniform. Sorting happens by dependency order, not by translated UI labels.
    nodes=[];memo={}
    def visit(a):
        if not a.is_output and a.is_linked:return visit(a.links[0].from_socket)
        if a in memo:return memo[a]
        n=a.node
        if not a.is_output or n.bl_idname=='ShaderNodeValue':
            curve=curves.get(a.path_from_id('default_value'))
            vals=np.array([curve.evaluate(float(t)) for t in u],'f4') if curve else np.array([a.default_value],'f4')
            if vals.max()==vals.min():expr=['constant',float(vals[0])]
            else:
                expr=['track',len(slots)]
                slots.append(vals)
                # Fit independently of the 30 Hz evaluation times. Blender handles
                # Bezier time remapping before we sample the dyadic stencil.
                knot.append([[curve.evaluate(float(f+j/8)) for j in range(1,8)]
                             for f in u[u%1==0]])
        elif n.bl_idname=='ShaderNodeSeparateXYZ':
            assert n.inputs[0].links[0].from_node.bl_idname=='GeometryNodeInputPosition'
            return ['X','Y','Z'].index(a.name)
        elif n.bl_idname=='ShaderNodeMath':
            assert n.operation in ('ADD','MULTIPLY','SUBTRACT','POWER','SINE','ABSOLUTE','MINIMUM','MAXIMUM','SQRT') and not n.use_clamp,n.operation
            count=1 if n.operation in ('SQRT','SINE','ABSOLUTE') else 2
            expr=[n.operation,*[visit(i) for i in n.inputs[:count]]]
        else:raise ValueError(n.bl_idname)
        memo[a]=3+len(nodes)
        nodes.append(expr)
        return memo[a]
    vector=mod.inputs['Offset'].links[0].from_node
    factor=None
    if vector.bl_idname=='ShaderNodeVectorMath':
        assert vector.operation=='SCALE'
        factor=visit(vector.inputs['Scale'])
        vector=vector.inputs[0].links[0].from_node
    assert vector.bl_idname=='ShaderNodeCombineXYZ'
    xyz=[visit(i) for i in vector.inputs]
    if factor is not None:
        for j,v in enumerate(xyz):
            xyz[j]=len(nodes)+3
            nodes.append(['MULTIPLY',v,factor])
    return dict(nodes=nodes,out=xyz)
for o in s.objects:
    if o.type!='MESH' or o.hide_render:continue
    chain=[]
    for m in o.modifiers:
        if m.type!='NODES' or not m.show_viewport:continue
        g=m.node_group
        chain.append(g.name)
        if g.name=='G · Bent knee support':
            for att in o.data.attributes:
                if att.name.startswith('G.bend.'):
                    f=int(att.name.split('.')[-1])
                    x=np.empty((len(att.data),3),'f4')
                    att.data.foreach_get('vector',x.ravel())
                    if np.any(x):
                        # The runtime solver needs only the support interval.
                        extra[o.name+'#'+str(f)]=1 if os.environ.get('MOTION_CONTROLS')=='1' else x
        elif g.name not in graphs:
            graphs[g.name]=graph(g)
    if chain:stacks[o.name]=chain
np.savez(out/(k+'.npz'),slots=np.asarray(slots,dtype='f4'),**extra)
np.save(out/(k+'.knots.npy'),np.array(knot,dtype='f4'))
(out/(k+'.json')).write_text(json.dumps(dict(stacks=stacks,graphs=graphs),ensure_ascii=False),encoding='utf8')
print('compiled',k,len(graphs),len(slots),len(extra))
