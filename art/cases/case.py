# Draws a case as a PNG with a clear background, in the current folder:
#   pip install bpy fonttools brotli pillow
#   python art/cases/case.py tiger .72 48      (name from themes.py, size, samples)
# The site uses it 828 pixels wide, as public/assets/cases/<id>.webp.
import warnings;warnings.filterwarnings("ignore")
import bpy,bmesh,sys,math,random,os,tempfile
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
import numpy as np
from mathutils import Vector,Matrix
HERE=os.path.dirname(os.path.abspath(__file__));FONT=os.path.join(tempfile.mkdtemp(),'wide.ttf')
f=TTFont(HERE+'/../../public/fonts/archivo-wide-italic.woff2');instantiateVariableFont(f,{a.axisTag:a.maxValue for a in f['fvar'].axes},inplace=True);f.flavor=None;f.save(FONT)
name=sys.argv[1];scale=float(sys.argv[2]) if len(sys.argv)>2 else 1;samples=int(sys.argv[3]) if len(sys.argv)>3 else 96
bpy.ops.wm.read_factory_settings(use_empty=True)
S=bpy.context.scene;R=random.Random(7);rng=np.random.default_rng(7)
def col(h,a=1):
    h=h.lstrip('#');c=[int(h[i:i+2],16)/255 for i in(0,2,4)];return tuple(x/12.92 if x<=.04045 else((x+.055)/1.055)**2.4 for x in c)+(a,)

# materials
class N:
    def __init__(s,nm):
        s.m=bpy.data.materials.new(nm);s.m.use_nodes=True;s.t=s.m.node_tree;s.t.nodes.clear()
        s.out=s.t.nodes.new('ShaderNodeOutputMaterial');s.b=s.t.nodes.new('ShaderNodeBsdfPrincipled');s.t.links.new(s.b.outputs[0],s.out.inputs[0])
        s.pos=s.add('ShaderNodeNewGeometry').outputs['Position']
    def add(s,t,**k):
        n=s.t.nodes.new(t)
        for a,b in k.items():setattr(n,a,b)
        return n
    def put(s,inp,v):
        if hasattr(v,'is_output'):s.t.links.new(v,inp)
        elif isinstance(v,str):inp.default_value=col(v)
        else:inp.default_value=v
    def set(s,**k):
        M=dict(color='Base Color',metal='Metallic',rough='Roughness',normal='Normal',trans='Transmission Weight',ior='IOR',coat='Coat Weight',coatr='Coat Roughness',sss='Subsurface Weight',ssr='Subsurface Radius',sscale='Subsurface Scale',em='Emission Color',ems='Emission Strength',spec='Specular IOR Level',sheen='Sheen Weight')
        for a,v in k.items():s.put(s.b.inputs[M[a]],v)
        return s
    def noise(s,sc,detail=6,rough=.55,dist=0,vec=None,out='Factor'):
        n=s.add('ShaderNodeTexNoise');n.inputs['Scale'].default_value=sc;n.inputs['Detail'].default_value=detail;n.inputs['Roughness'].default_value=rough;n.inputs['Distortion'].default_value=dist;s.t.links.new(vec or s.pos,n.inputs['Vector'])
        return n.outputs[0] if out=='Factor' else n.outputs['Color']
    def voro(s,sc,feature='F1',vec=None,out='Distance',rand=1):
        n=s.add('ShaderNodeTexVoronoi',feature=feature);n.inputs['Scale'].default_value=sc;n.inputs['Randomness'].default_value=rand;s.t.links.new(vec or s.pos,n.inputs['Vector']);return n.outputs[out]
    def ramp(s,f,*stops,interp='LINEAR'):
        n=s.add('ShaderNodeValToRGB');e=n.color_ramp.elements;n.color_ramp.interpolation=interp
        while len(e)<len(stops):e.new(.5)
        for x,(p,c) in zip(e,sorted(stops)):x.position=p
        for x,(p,c) in zip(e,sorted(stops)):x.color=col(c) if isinstance(c,str) else (c,c,c,1)
        s.t.links.new(f,n.inputs[0]);return n.outputs[0]
    def mix(s,f,a,b):
        n=s.add('ShaderNodeMix',data_type='RGBA');s.put(n.inputs[0],f);s.put(n.inputs[6],a);s.put(n.inputs[7],b);return n.outputs[2]
    def math(s,op,a,b=0):
        n=s.add('ShaderNodeMath',operation=op);s.put(n.inputs[0],a);s.put(n.inputs[1],b);return n.outputs[0]
    def bump(s,h,strength=.3,dist=.02,n0=None):
        n=s.add('ShaderNodeBump');n.inputs['Strength'].default_value=strength;n.inputs['Distance'].default_value=dist;s.t.links.new(h,n.inputs['Height'])
        if n0:s.t.links.new(n0,n.inputs['Normal'])
        return n.outputs[0]
    def warp(s,amount,sc):
        a=s.add('ShaderNodeVectorMath',operation='MULTIPLY_ADD');s.t.links.new(s.noise(sc,4,out='Color'),a.inputs[0]);a.inputs[1].default_value=(amount,)*3;s.t.links.new(s.pos,a.inputs[2]);return a.outputs[0]
    def scalev(s,v,vec=None):
        a=s.add('ShaderNodeVectorMath',operation='MULTIPLY');s.t.links.new(vec or s.pos,a.inputs[0]);a.inputs[1].default_value=v;return a.outputs[0]
    def sep(s,v):
        n=s.add('ShaderNodeSeparateXYZ');s.t.links.new(v,n.inputs[0]);return n.outputs
    def edge(s,r=.03,lo=.02,hi=.14,ns=9):
        # worn edges: where the rounded normal differs from the real one
        g=s.add('ShaderNodeNewGeometry');b=s.add('ShaderNodeBevel',samples=6);b.inputs[0].default_value=r
        d=s.add('ShaderNodeVectorMath',operation='DOT_PRODUCT');s.t.links.new(g.outputs['True Normal'],d.inputs[0]);s.t.links.new(b.outputs[0],d.inputs[1])
        e=s.math('SUBTRACT',1,d.outputs['Value']);e=s.math('ADD',e,s.math('MULTIPLY',s.math('SUBTRACT',s.noise(ns,8,.7),.5),.45))
        return s.ramp(e,(lo+.03,0.),(hi+.06,1.))
    def up(s,lo=.35,hi=.6,ns=6,amp=.5):
        g=s.add('ShaderNodeNewGeometry');z=s.sep(g.outputs['Normal'])[2]
        return s.ramp(s.math('ADD',z,s.math('MULTIPLY',s.math('SUBTRACT',s.noise(ns,8,.65),.5),amp)),(lo,0.),(hi,1.))
def painted(nm,base,dark=None,chip='#8d9196',rough=.42,wear=True,grain=60,coat=0,dirt=.5,metal=0):
    n=N(nm);c=base(n) if callable(base) else n.mix(n.ramp(n.noise(1.6,5),(.35,0.),(.7,1.)),dark or base,base)
    c=n.mix(n.math('MULTIPLY',n.ramp(n.noise(4,9,.7),(.48,0.),(.72,1.)),dirt),c,n.mix(.72,c,'#0a0907'))
    r=n.ramp(n.noise(9,8,.7),(.3,max(0,rough-.12)),(.75,min(1,rough+.18)))
    h=n.noise(grain,4)
    if wear:
        e=n.edge();c=n.mix(e,c,chip);n.set(metal=n.math('MAXIMUM',n.math('MULTIPLY',e,.85),metal))
    else:n.set(metal=metal)
    n.set(color=c,rough=r,normal=n.bump(h,.12,.01),coat=coat,coatr=.12);return n.m
def metalm(nm,c,rough=.28,dark=None):
    n=N(nm);d=n.ramp(n.noise(7,9,.7),(.4,0.),(.75,1.));n.set(color=n.mix(d,c,dark or c),metal=1,rough=n.ramp(n.noise(14,8,.7),(.3,max(.05,rough-.1)),(.8,rough+.2)),normal=n.bump(n.noise(70,3),.06,.005));return n.m
def glow(nm,c,s):n=N(nm);n.set(color=c,em=c,ems=s);return n.m

# geometry
def obj(nm,me,m,bevel=0,seg=3,at=None):
    o=bpy.data.objects.new(nm,me);S.collection.objects.link(o)
    if m:me.materials.append(m)
    for p in me.polygons:p.use_smooth=True
    if bevel:
        b=o.modifiers.new('b','BEVEL');b.width=bevel;b.segments=seg;b.limit_method='ANGLE';b.harden_normals=False
        w=o.modifiers.new('w','WEIGHTED_NORMAL');w.keep_sharp=True
    if at:o.location=at
    return o
def box(nm,x,y,z,m,bevel=.02,seg=3,taper=1):
    bm=bmesh.new();v=[]
    for k,zz in enumerate(z):
        t=taper if k==0 else 1;cx,cy=sum(x)/2,sum(y)/2
        for xx,yy in((x[0],y[0]),(x[1],y[0]),(x[1],y[1]),(x[0],y[1])):v.append(bm.verts.new((cx+(xx-cx)*t,cy+(yy-cy)*t,zz)))
    for f in((3,2,1,0),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)):bm.faces.new([v[i] for i in f])
    me=bpy.data.meshes.new(nm);bm.to_mesh(me);bm.free();return obj(nm,me,m,bevel,seg)
def cyl(nm,at,r,d,m,axis='Y',seg=40,bevel=.006):
    bm=bmesh.new();bmesh.ops.create_cone(bm,cap_ends=True,segments=seg,radius1=r,radius2=r,depth=d);me=bpy.data.meshes.new(nm);bm.to_mesh(me);bm.free()
    o=obj(nm,me,m,bevel,2);o.location=at
    if axis=='Y':o.rotation_euler=(math.pi/2,0,0)
    if axis=='X':o.rotation_euler=(0,math.pi/2,0)
    return o
def tube(nm,pts,r,m,cyclic=False,smooth=True):
    cu=bpy.data.curves.new(nm,'CURVE');cu.dimensions='3D';cu.bevel_depth=r;cu.bevel_resolution=6;cu.resolution_u=10
    if smooth:
        sp=cu.splines.new('BEZIER');sp.bezier_points.add(len(pts)-1)
        for b,p in zip(sp.bezier_points,pts):b.co=p;b.handle_left_type=b.handle_right_type='AUTO'
    else:
        sp=cu.splines.new('POLY');sp.points.add(len(pts)-1)
        for b,p in zip(sp.points,pts):b.co=(*p,1)
    sp.use_cyclic_u=cyclic;cu.materials.append(m);o=bpy.data.objects.new(nm,cu);S.collection.objects.link(o);return o
def text(s,size,at,m,ext=.014):
    c=bpy.data.curves.new('t','FONT');c.body=s;c.font=bpy.data.fonts.load(FONT);c.size=size;c.extrude=ext;c.bevel_depth=.004;c.align_x='CENTER';c.align_y='CENTER';c.materials.append(m)
    o=bpy.data.objects.new('t',c);S.collection.objects.link(o);o.location=at;o.rotation_euler=(math.pi/2,0,0);return o
W,D,H=1.5,1.0,1.44
RX=(-1.27,-.80,.80,1.27);LX=(-1.035,1.035);FY=-D
def shell(body,rib,trim,metal,lid=None,strip=None,pad=None,logo=None,bodybevel=.1,corners=None,handle=None,ribw=.07):
    P={}
    b=box('body',(-W,W),(-D,D),(0,H),body,bodybevel,5,.965);P['body']=b
    cut=box('cut',(W-.16,W+.4),(-.44,.44),(.74,1.2),trim,.07,4);cut.hide_render=True
    m=b.modifiers.new('cut','BOOLEAN');m.object=cut;m.operation='DIFFERENCE';m.solver='EXACT';b.modifiers.move(len(b.modifiers)-1,1)
    # handle
    hx=W-.03;tube('handle',[(hx-.05,-.33,1.12),(hx,-.35,1.02),(hx+.02,-.35,.86),(hx+.02,-.27,.80),(hx+.02,0,.79),(hx+.02,.27,.80),(hx+.02,.35,.86),(hx,.35,1.02),(hx-.05,.33,1.12)],.035,handle or metal)
    box('grip',(hx-.025,hx+.065),(-.2,.2),(.745,.835),trim,.03)
    rr=[]
    for a,bb,c,d in((-.5,.5,1.2,1.245),(-.5,.5,.695,.74),(-.5,-.44,.70,1.24),(.44,.5,.70,1.24)):rr.append(box('frame',(W-.05,W+.02),(a,bb),(c,d),trim,.014))
    P['ribs']=[]
    for x in RX:
        P['ribs'].append(box('rib',(x-ribw,x+ribw),(FY-.085,FY+.2),(-.035,H-.03),rib,.03,4))
        P['ribs'].append(box('lrib',(x-ribw,x+ribw),(-D-.15,-D+.32),(H+.09,H+.455),rib,.045,4))
    l=box('lid',(-W-.03,W+.03),(-D-.03,D+.03),(H+.06,H+.42),lid or body,.13,6);P['lid']=l
    P['lip']=[box('lip1',(-W-.09,W+.09),(-D-.09,D+.09),(H-.05,H+.005),trim,.022,3),box('lip2',(-W-.1,W+.1),(-D-.1,D+.1),(H+.03,H+.1),lid or body,.03,3)]
    P['strips']=[box('strip',(-W+.16,W-.16),(y-.06,y+.06),(H+.38,H+.465),strip or rib,.03,3) for y in(-.52,-.17,.18,.53,.84)]
    for x in LX:
        box('lt1',(x-.13,x+.13),(-D-.13,-D-.02),(H+.02,H+.3),metal,.025);box('lt2',(x-.145,x+.145),(-D-.165,-D-.03),(H-.33,H+.1),metal,.03)
        box('lt3',(x-.095,x+.095),(-D-.19,-D-.12),(H-.29,H-.02),metal,.025);cyl('lt4',(x,-D-.19,H-.155),.052,.03,metal);box('lt5',(x-.11,x+.11),(-D-.2,-D-.1),(H+.03,H+.075),metal,.015)
        for s in(-1,1):cyl('lt6',(x+s*.1,-D-.132,H+.255),.017,.02,metal,seg=16,bevel=.004)
    pm=pad or metal;px,py=1.45,-D-.15
    box('pad',(px-.125,px+.125),(py-.065,py+.065),(H-.5,H-.2),pm,.03,4);cyl('key',(px,py-.066,H-.37),.028,.012,metalm('keyhole','#1b1b1b',.5),seg=20)
    tube('shackle',[(px-.075,py,H-.23),(px-.075,py,H-.08),(px-.05,py,H+.0),(px,py,H+.03),(px+.05,py,H+.0),(px+.075,py,H-.08),(px+.075,py,H-.23)],.022,metalm('steel','#b9bcc0',.2))
    if corners:
        for x in(-1,1):box('cap',sorted((x*(W*.965+.035),x*(W-.3))),(-D*.965-.045,-D+.3),(-.03,.24),corners,.05,4)
        box('cap2',(W-.28,W*.965+.035),(D-.3,D*.965+.04),(-.03,.24),corners,.05,4)
    if logo!=0:text('SPINCOUNTER',.165,(0,-D*.97-.04,.17),logo or metalm('chrome','#f4f6f8',.34,'#c9ced3'))
    return P
def panels():
    # free rectangles of the front: between the ribs
    return [(-W+.06,RX[0]-.07),(RX[0]+.07,RX[1]-.07),(RX[1]+.07,RX[2]-.07),(RX[2]+.07,RX[3]-.07),(RX[3]+.07,W-.06)]
def evalpts(o,n,cond=None):
    dg=bpy.context.evaluated_depsgraph_get();e=o.evaluated_get(dg);me=e.to_mesh();me.calc_loop_triangles()
    v=np.empty(len(me.vertices)*3);me.vertices.foreach_get('co',v);v=v.reshape(-1,3);t=np.array([x.vertices for x in me.loop_triangles]);a,b,c=v[t[:,0]],v[t[:,1]],v[t[:,2]]
    nr=np.cross(b-a,c-a);ar=np.linalg.norm(nr,axis=1);nr/=np.maximum(ar,1e-12)[:,None];k=rng.choice(len(t),n,p=ar/ar.sum());r1=np.sqrt(rng.random(n))[:,None];r2=rng.random(n)[:,None]
    p=a[k]*(1-r1)+b[k]*(r1*(1-r2))+c[k]*(r1*r2);e.to_mesh_clear()
    if cond is not None:q=cond(p,nr[k]);return p[q],nr[k][q]
    return p,nr[k]
def fur(pts,nrm,mat,length=.1,rad=.0032,droop=.5,segs=6):
    n=len(pts);h=bpy.data.hair_curves.new('fur');h.add_curves([segs]*n);L=length*(.65+.7*rng.random((n,1)));side=rng.normal(0,.34,(n,3));down=np.array([[.12,0,-1.]])
    t=np.linspace(0,1,segs)[None,:,None];d=nrm+side+down*.25;d/=np.linalg.norm(d,axis=1,keepdims=True)
    P=pts[:,None]+d[:,None]*L[:,None]*t+down[:,None]*(L[:,None]*droop)*t**2
    h.attributes['position'].data.foreach_set('vector',P.reshape(-1).astype('f'))
    r=h.attributes.get('radius') or h.attributes.new('radius','FLOAT','POINT');r.data.foreach_set('value',np.tile(rad*(1-np.linspace(0,1,segs)**1.5*.9),n).astype('f'))
    a=h.attributes.new('root','FLOAT_VECTOR','CURVE');a.data.foreach_set('vector',pts.reshape(-1).astype('f'))
    f=h.attributes.new('rnd','FLOAT','CURVE');f.data.foreach_set('value',rng.random(n).astype('f'))
    h.materials.append(mat);o=bpy.data.objects.new('fur',h);S.collection.objects.link(o);return o
def plate(w,l,point=.55,th=.03,rows=10,cols=8,rib=.5):
    # one scale or feather: hangs down from the origin along -Z, faces -Y
    vs=[];fs=[]
    for i in range(rows+1):
        v=i/rows;half=w/2*(1 if v<point else math.sqrt(max(0,1-((v-point)/(1-point))**2)))*(0.8+.2*math.sin(min(1,v/point)*math.pi/2))
        for j in range(cols+1):
            u=j/cols*2-1;vs.append((u*half,-th*(1-u*u)*(1-.5*v)-th*rib*max(0,1-abs(u)*5)-l*.14*v,-v*l))
    for i in range(rows):
        for j in range(cols):a=i*(cols+1)+j;fs.append((a,a+1,a+cols+2,a+cols+1))
    me=bpy.data.meshes.new('plate');me.from_pydata(vs,[],fs);me.update();return me
def cover(me,mats,rect,w,l,place,jitter=.05,skip=None):
    x0,x1,z0,z1=rect
    row=0;z=z1
    while z>z0+l*.35:
        x=x0+(w/2 if row%2 else 0)
        while x<=x1+1e-6:
            if not(skip and skip(x,z)):
                o=bpy.data.objects.new('p',me[R.randrange(len(me))]);S.collection.objects.link(o);place(o,x,z);o.rotation_euler.rotate_axis('Y',R.uniform(-jitter,jitter));o.scale=(R.uniform(.96,1.06),)*3
            x+=w
        z-=l*.5;row+=1
def front(o,x,z):o.location=(x,-D*(.965+.035*z/H)-.004,z)
def sideR(o,y,z):o.location=(W*(.965+.035*z/H)+.004,y,z);o.rotation_euler=(0,0,math.pi/2)

exec(open(HERE+'/themes.py').read())
T[name]()

# light and camera
w=bpy.data.worlds.new('w');S.world=w;w.use_nodes=True;nt=w.node_tree;bg=next(n for n in nt.nodes if n.type=='BACKGROUND');tc=nt.nodes.new('ShaderNodeTexCoord');sp=nt.nodes.new('ShaderNodeSeparateXYZ');rp=nt.nodes.new('ShaderNodeValToRGB')
nt.links.new(tc.outputs['Generated'],sp.inputs[0]);mr=nt.nodes.new('ShaderNodeMapRange');mr.inputs[1].default_value=-1;nt.links.new(sp.outputs[2],mr.inputs[0]);nt.links.new(mr.outputs[0],rp.inputs[0]);nt.links.new(rp.outputs[0],bg.inputs[0])
e=rp.color_ramp.elements;e[0].position=.3;e[0].color=(.05,.05,.055,1);e[1].position=.95;e[1].color=(.75,.8,.9,1);bg.inputs[1].default_value=LIGHT.get('world',.55)
def area(at,to,size,power,c=(1,1,1),sy=None):
    l=bpy.data.lights.new('a','AREA');l.energy=power;l.size=size;l.color=c
    if sy:l.shape='RECTANGLE';l.size_y=sy
    o=bpy.data.objects.new('a',l);S.collection.objects.link(o);o.location=at;o.rotation_euler=(Vector(to)-Vector(at)).to_track_quat('-Z','Y').to_euler()
k=LIGHT.get('key',1)
area((-3.6,-5.6,4.8),(0,0,.9),2.6,560*k,(1,.97,.92));area((6.2,-1.6,3.2),(1.2,0,.9),2.2,270*k,(.86,.92,1));area((.5,3.4,5.2),(0,0,1.7),3.4,420*k);area((-.6,-7.5,1.1),(0,0,.7),4.5,110*k,(1,1,1),.7)
cam=bpy.data.cameras.new('c');cam.lens=92;co=bpy.data.objects.new('c',cam);S.collection.objects.link(co);S.camera=co
az,el,dist=math.radians(27),math.radians(15.5),11.2;tg=Vector(LIGHT.get('target',(.02,0,.9)))
if 'strip' in LIGHT:cam.type='ORTHO';cam.ortho_scale=LIGHT['strip'];az=0;el=math.radians(8)
co.location=tg+Vector((math.sin(az)*math.cos(el),-math.cos(az)*math.cos(el),math.sin(el)))*dist;co.rotation_euler=(tg-co.location).to_track_quat('-Z','Y').to_euler()
S.render.engine='CYCLES';C=S.cycles;C.device='CPU';C.samples=samples;C.use_denoising=True;C.denoiser='OPENIMAGEDENOISE';C.max_bounces=LIGHT.get('bounces',6);C.transmission_bounces=LIGHT.get('bounces',6);C.use_adaptive_sampling=True;C.adaptive_threshold=.02;C.caustics_reflective=False;C.caustics_refractive=False
S.render.film_transparent=True;S.render.resolution_x=int(1380*scale);S.render.resolution_y=int(1002*scale);S.render.image_settings.file_format='PNG';S.render.image_settings.color_mode='RGBA'
if 'strip' in LIGHT:S.render.resolution_y=int(170*scale)
S.view_settings.view_transform='AgX';S.view_settings.look='AgX - Medium High Contrast';S.view_settings.exposure=LIGHT.get('exp',.25)
S.render.filepath=os.path.abspath(name+'.png');bpy.ops.render.render(write_still=True)
