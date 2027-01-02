LIGHT={};T={}
def theme(f):T[f.__name__]=f;return f
def snow():
    sn=N('snow');sn.set(color='#f3f8fc',rough=.62,sss=.5,ssr=(.5,.7,1),sscale=.07,normal=sn.bump(sn.math('ADD',sn.noise(34,8,.7),sn.noise(9,4)),.5,.03))
    from mathutils import noise as mn
    def cap(x,y,z,h,res,drip,seed):
        bm=bmesh.new();bmesh.ops.create_grid(bm,x_segments=int((x[1]-x[0])*res),y_segments=int((y[1]-y[0])*res),size=1)
        me=bpy.data.meshes.new('snow');cx,cy=sum(x)/2,sum(y)/2;hx,hy=(x[1]-x[0])/2,(y[1]-y[0])/2
        for v in bm.verts:
            u,w=v.co.x,v.co.y;X,Y=cx+u*hx,cy+w*hy;q=Vector((X+seed,Y,seed));e=min((1-abs(u))*hx,(1-abs(w))*hy);k=min(1,e/.16);k=math.sqrt(max(0,1-(1-k)**2))
            amp=h*(.75+.55*mn.noise(q*1.6)+.25*mn.noise(q*4.5)+.1*mn.noise(q*11));o=.07*mn.noise(q*3.3)*(1-k)
            v.co=(X+(o if abs(u)>.97 else 0),Y+(o if abs(w)>.97 else 0),z+amp*k-(1-k)*drip*(.5+.9*mn.noise(q*4.1)))
        bm.to_mesh(me);bm.free();return obj('snow',me,sn.m)
    cap((-W+.01,W-.01),(-D+.01,D-.01),H+.45,.15,34,.24,3)
    for i,x in enumerate(RX):cap((x-.085,x+.085),(-D-.165,-D+.1),H+.455,.06,60,.05,9+i)
    for a0,a1,s in((-W-.08,RX[0]-.07,1),(RX[0]+.07,LX[0]-.15,2),(RX[1]+.07,RX[2]-.07,4),(RX[3]+.07,W+.09,5)):cap((a0,a1),(-D-.1,-D+.02),H+.1,.05,60,.05,s)
    cap((W+.0,W+.1),(-D-.08,D+.08),H+.1,.05,60,.05,12)
    for x in LX:cap((x-.14,x+.14),(-D-.17,-D-.03),H+.1,.03,80,.02,x)
    cap((1.45-.12,1.45+.12),(-D-.21,-D-.09),H-.205,.035,90,.02,8)
    return cap
@theme
def recruit():
    def camo(n):
        v=n.warp(.5,1.6);a=n.noise(1.5,2,.4,vec=v);b=n.noise(1.9,2,.4,vec=n.scalev((1.0,1.3,1.6),v));c=n.noise(2.6,2,.4,vec=n.scalev((1.4,1,1.1),v))
        x=n.mix(n.ramp(a,(.49,0.),(.5,1.)),'#59603a','#33402a');x=n.mix(n.ramp(b,(.55,0.),(.56,1.)),x,'#8b7d55');return n.mix(n.ramp(c,(.58,0.),(.59,1.)),x,'#17190f')
    body=painted('b',camo,chip='#8f9082',rough=.62,dirt=.65);rib=painted('r','#3d4529','#2d331f',chip='#90917f',rough=.6,dirt=.7);tr=painted('t','#1d2016',chip='#77776b',rough=.6)
    shell(body,rib,tr,metalm('m','#4a4c48',.42,'#2a2a26'),corners=metalm('c','#54564f',.45,'#2b2b25'),pad=metalm('p','#8a7340',.35,'#4b3d20'))
    n=N('paint');w=n.ramp(n.noise(11,9,.75),(.38,0.),(.47,1.));tp=n.add('ShaderNodeBsdfTransparent');mx=n.add('ShaderNodeMixShader');n.set(color='#d8d3bd',rough=.8);n.t.links.new(w,mx.inputs[0]);n.t.links.new(tp.outputs[0],mx.inputs[1]);n.t.links.new(n.b.outputs[0],mx.inputs[2]);n.t.links.new(mx.outputs[0],n.out.inputs[0])
    y=-D*.99-.012;v=[];cz=.82
    for i in range(10):
        r=.34 if i%2==0 else .34*.382;a=math.pi/2+i*math.pi/5;v.append((math.cos(a)*r,y+(.005),cz+math.sin(a)*r))
    me=bpy.data.meshes.new('star');me.from_pydata(v,[],[tuple(reversed(range(10)))]);obj('star',me,n.m)

@theme
def frost():
    LIGHT.update(bounces=12,key=1.15,world=.8)
    def ice(nm,tint='#a5d6ee',deep='#2f86b8'):
        n=N(nm);v=n.warp(.35,2.2);cr=n.ramp(n.voro(2.3,'DISTANCE_TO_EDGE',v),(0,1.),(.035,0.));fr=n.ramp(n.noise(5,10,.78,1.5),(.5,0.),(.68,1.));fine=n.ramp(n.noise(26,8,.7,2.5),(.5,0.),(.62,1.))
        up=n.up(.3,.55,7,.9);f=n.math('MAXIMUM',n.math('MAXIMUM',n.math('MULTIPLY',cr,.5),n.math('MULTIPLY',fr,fine)),up)
        n.set(color=n.mix(f,n.mix(n.ramp(n.noise(1.8,4),(.35,0.),(.7,1.)),tint,deep),'#f4fbff'),trans=n.math('MULTIPLY',n.math('SUBTRACT',1,f),.72),rough=n.ramp(f,(0,.1),(1,.75)),ior=1.2,sss=.25,ssr=(.3,.6,.9),sscale=.25,normal=n.bump(n.math('ADD',n.noise(3.2,7,.6),f),.5,.05));return n.m
    a=ice('i');b=ice('r','#c9ebfa','#62b2dc');m=metalm('m','#d5e0e8',.22,'#8fa3b0')
    P=shell(a,b,ice('t','#7cc0e2','#2a7bab'),m,pad=m)
    core=N('core');core.set(color=core.mix(core.noise(2.5,6),'#0c4c78','#4fb0e0'),rough=.5,em='#1d86c4',ems=.12);box('core',(-W+.22,W-.22),(-D+.25,D-.22),(.1,H+.25),core.m,.15)
    snow()
@theme
def tiger():
    LIGHT.update(key=1.1,target=(.02,0,.9))
    skin=N('skin');skin.set(color='#7a3a10',rough=.9);gold=metalm('g','#e0a63a',.25,'#7d4a10');blk=painted('k','#17130f',chip='#6a5233',rough=.45)
    P=shell(skin.m,blk,gold,gold,corners=gold,pad=gold)
    f=bpy.data.materials.new('fur');f.use_nodes=True;n=N('furm')
    at=n.add('ShaderNodeAttribute',attribute_name='root');at.attribute_type='GEOMETRY';v=at.outputs['Vector'];x,y,z=n.sep(v)
    q=n.add('ShaderNodeVectorMath',operation='MULTIPLY_ADD');n.t.links.new(n.noise(1.7,3,.5,vec=v,out='Color'),q.inputs[0]);q.inputs[1].default_value=(.9,.9,.9);n.t.links.new(v,q.inputs[2]);X,Y,Z=n.sep(q.outputs[0])
    arg=n.math('ADD',n.math('MULTIPLY',Z,15),n.math('ADD',n.math('MULTIPLY',n.math('ABSOLUTE',x),-5),n.math('MULTIPLY',y,-3)))
    st=n.math('ADD',n.math('SINE',arg),n.math('MULTIPLY',n.math('SUBTRACT',n.noise(2.6,3,vec=v),.5),2.2));st=n.ramp(n.math('ADD',n.math('MULTIPLY',st,.4),.4),(.62,0.),(.7,1.))
    base=n.mix(n.ramp(z,(.02,1.),(.5,0.)),n.mix(n.noise(3,3,vec=v),'#f08a1c','#d9620a'),'#f6dcb0')
    n.set(color=n.mix(st,base,'#0f0a07'),rough=.55,spec=.35,sheen=.3)
    def keep(p,nn):
        ok=~((p[:,1]<-D+.06)&(np.abs(p[:,0])<.82)&(p[:,2]<.29)) & ~((p[:,0]>W-.2)&(np.abs(p[:,1])<.49)&(p[:,2]>.69)&(p[:,2]<1.25)&(nn[:,0]<2)) & (p[:,1]<D-.1) & (nn[:,2]>-.5) & (p[:,1]<.97)
        return ok
    p,nr=evalpts(P['body'],230000,keep);fur(p,nr,n.m,.085,.0042,.55)
    p,nr=evalpts(P['lid'],190000,keep);fur(p,nr,n.m,.075,.0042,.35)
@theme
def breach():
    def haz(n):
        x,y,z=n.sep(n.pos);s=n.math('SINE',n.math('MULTIPLY',n.math('ADD',n.math('ADD',x,y),z),21));return n.mix(n.ramp(s,(.49,0.),(.51,1.)),'#e9b70d','#131313')
    body=painted('b','#15704a','#0c4a30',chip='#a9b0b2',rough=.38,dirt=.75);rib=painted('r',haz,chip='#9a9da0',rough=.42,dirt=.6);tr=painted('t','#1b1e1d',chip='#8b8f8f',rough=.5);m=metalm('m','#8f969a',.3,'#3c4043')
    P=shell(body,rib,tr,m,lid=body,strip=tr,corners=m,pad=metalm('pp','#d9a514',.35,'#6b4c0c'))
    steel=metalm('s','#9aa1a5',.34,'#4a4e50');hole=N('h');hole.set(color='#050505',rough=.9);ring=metalm('rr','#d6dadc',.2)
    y=-D*.985
    box('pl',(-.62,.62),(y-.05,y+.1),(.36,1.24),steel,.03);z0=.8
    for x in(-.54,.54):
        for z in(.44,1.16):cyl('bolt',(x,y-.06,z),.042,.04,metalm('bo','#6f7578',.3),seg=6,bevel=.008)
    def shot(x,z,r):
        yy=y-.052;v=[];fs=[];k=22
        for i in range(k):
            a=i*2*math.pi/k;j=R.uniform(.8,1.3);v+=[(x+math.cos(a)*r*.5,yy+.01,z+math.sin(a)*r*.5),(x+math.cos(a)*r*.8*j,yy-.045*j,z+math.sin(a)*r*.8*j),(x+math.cos(a)*r*1.8*j,yy-.002,z+math.sin(a)*r*1.8*j)]
        for i in range(k):
            a=i*3;b=(i+1)%k*3;fs+=[(a,b,b+1,a+1),(a+1,b+1,b+2,a+2)]
        me=bpy.data.meshes.new('sh');me.from_pydata(v,[],fs);obj('sh',me,ring);cyl('ho',(x,yy+.004,z),r*.62,.012,hole.m,bevel=0)
    for x,z,r in((-.3,.98,.055),(-.05,.74,.07),(.24,1.02,.05),(.33,.6,.06),(-.36,.56,.045)):shot(x,z,r)
@theme
def blaze():
    LIGHT.update(key=.75,world=.35,exp=.35)
    def lava(nm,sc=2.4,wid=.05,amt=26,rock='#1a1412'):
        n=N(nm);v=n.warp(.42,2.3);d=n.voro(sc,'DISTANCE_TO_EDGE',v);d2=n.voro(sc*2.7,'DISTANCE_TO_EDGE',v);hot=n.ramp(n.noise(1.5,4),(.42,.05),(.66,1.))
        c=n.ramp(d,(0,1.),(wid,.28),(wid*2.4,0.));c2=n.math('MULTIPLY',n.ramp(d2,(0,1.),(.03,0.)),.22);k=n.math('MULTIPLY',n.math('MAXIMUM',c,c2),hot)
        h=n.math('ADD',n.ramp(d,(0,0.),(.16,1.)),n.math('MULTIPLY',n.noise(12,10,.7),.5))
        n.set(color=n.mix(n.noise(8,8,.7),rock,'#3a2a24'),rough=.82,em=n.ramp(k,(0,'#000000'),(.22,'#b80e02'),(.55,'#ff4a06'),(1,'#ffc04a')),ems=n.math('MULTIPLY',k,amt),normal=n.bump(h,1,.09));return n.m
    a=lava('l',1.7,.022,7);rib=painted('r','#2a1512','#160b0a',chip='#a13a1a',rough=.55);m=metalm('m','#6b3a2c',.35,'#251410');red=painted('rd','#8f1210','#5c0908',chip='#d98a50',rough=.35)
    P=shell(a,red,painted('t','#1a1110',chip='#8a4028',rough=.5),m,lid=a,strip=red,corners=m,pad=m,logo=metalm('lg','#ffb26a',.2))
    em=glow('e','#ff7a1a',12)
    for i in range(26):
        x=R.uniform(-1.6,1.7);z=R.uniform(.1,2.2);s=R.uniform(.006,.016);cyl('em',(x,-D-R.uniform(.12,.5),z),s,s,em,seg=8,bevel=0)
@theme
def dragon():
    LIGHT.update(key=1.1)
    gold=metalm('g','#e7b04a',.22,'#7c4d14');ms=[]
    for c,d in(('#1746c8','#0a1e6e'),('#1c5ae0','#0c2a86'),('#0f37a6','#08175a'),('#2a78f0','#123c9c')):
        n=N('sc');x=n.add('ShaderNodeTexCoord');z=n.sep(x.outputs['Object'])[2];n.set(color=n.mix(n.ramp(n.math('MULTIPLY',z,-4),(.0,0.),(1.,1.)),d,c),metal=.55,rough=n.ramp(n.noise(10,6),(.3,.18),(.8,.38)),coat=.8,coatr=.08,normal=n.bump(n.noise(50,5),.12,.008));ms.append(n.m)
    base=painted('b','#0b1d5c','#071340',chip='#4d6fd0',rough=.3,coat=.6,dirt=.3)
    P=shell(base,gold,painted('t','#0a1236',chip='#c8963c',rough=.35),gold,lid=base,strip=gold,corners=gold,pad=gold,logo=gold)
    me=[]
    for m in ms:q=plate(.2,.24,.3,.055,12,10,.5);q.materials.append(m);[setattr(p,'use_smooth',True) for p in q.polygons];me.append(q)
    for a,b in panels():
        if b-a<.2:continue
        n=max(2,round((b-a)/.19));g=(b-a)/n;cover(me,ms,(a+g/2,b-g/2+.001,.3 if abs(a+b)<.2 else .15,H-.1),g,.24,front,.03)
    cover(me,ms,(-D+.15,D-.12,.15,H-.1),.19,.24,sideR,.03,lambda y,z:abs(y)<.6 and .70<z<1.49)
@theme
def phantom():
    LIGHT.update(key=.95,world=.5,bounces=10)
    def smoke(n):
        v=n.warp(1.1,1.1);return n.ramp(n.noise(1.9,8,.6,1.4,vec=v),(.3,'#0a0316'),(.5,'#2a0b58'),(.62,'#6a1fd0'),(.74,'#b76bff'))
    body=painted('b',smoke,wear=False,rough=.16,coat=1,dirt=.0,grain=3);rib=painted('r','#120a1e','#08040f',chip='#8f62d8',rough=.25,coat=.7,dirt=.2);m=metalm('m','#a79ac0',.18,'#4a3d66');gl=glow('gl','#a044ff',9)
    P=shell(body,rib,painted('t','#0d0716',chip='#7c50c8',rough=.3),m,lid=body,strip=rib,corners=m,pad=m,logo=metalm('lg','#e6d8ff',.15))
    for x in RX:box('ln',(x-.014,x+.014),(-D-.092,-D-.07),(.02,H-.1),gl,.005)
    for x in RX:box('ln2',(x-.014,x+.014),(-D-.157,-D-.13),(H+.17,H+.4),gl,.005)
    for z in(H+.015,):
        box('seam',(-W-.06,W+.06),(-D-.06,D+.06),(z-.01,z+.016),gl,.004)
    cm=[]
    for c,d in(('#7a1cff','#a65cff'),('#5a0fe0','#8c3cff'),('#9a3cff','#c58cff')):
        n=N('cry');n.set(color=n.mix(n.noise(4,5),c,d),trans=.55,rough=.06,ior=1.5,em=c,ems=.5,coat=.5,normal=n.bump(n.noise(6,3),.15,.02));cm.append(n.m)
    def crystal(at,dr,r,l):
        k=6;v=[];a0=R.random()*6
        for zz,rr in((0,.75),(l*.72,1.),(l,0)):
            if rr:v+=[(math.cos(a0+i*math.pi/3)*r*rr*(1+.15*((i*7)%3-1)),math.sin(a0+i*math.pi/3)*r*rr,zz) for i in range(k)]
            else:v.append((r*.15,0,zz))
        f=[(i,(i+1)%k,(i+1)%k+k,i+k) for i in range(k)]+[(i+k,(i+1)%k+k,2*k) for i in range(k)]
        me=bpy.data.meshes.new('c');me.from_pydata(v,[],f);o=obj('c',me,R.choice(cm));[setattr(p,'use_smooth',False) for p in me.polygons];b=o.modifiers.new('b','BEVEL');b.width=.006;b.segments=2
        o.location=at;o.rotation_euler=Vector(dr).to_track_quat('Z','Y').to_euler()
    def cluster(c,axis,n,r,l,spread):
        for i in range(n):
            o=Vector((R.gauss(0,1),R.gauss(0,1),R.gauss(0,1)));o-=o.dot(Vector(axis))*Vector(axis);o*=spread*.45;d=Vector(axis)+o*(1.9 if spread else 0)*.9;q=1/(1+o.length*3.2);crystal(Vector(c)+o-Vector(axis)*.04,d,r*R.uniform(.6,1.1)*(.55+.45*q),l*R.uniform(.6,1.1)*q)
    cluster((-.95,.1,H+.42),(-.15,0,1),15,.085,.5,.34);cluster((.55,.45,H+.42),(.12,.1,1),11,.07,.36,.3)
    cluster((1.38,-D+.02,.12),(.45,-1,.35),9,.065,.3,.2);cluster((-1.45,-D+.02,.16),(-.7,-1,.35),8,.06,.28,.18)
    y=-D*.985
    for q in range(4):
        v=[];k=16;c=(math.cos(math.pi/4+q*math.pi/2)*.055,math.sin(math.pi/4+q*math.pi/2)*.055)
        pt=[c]+[(c[0]+math.cos(q*math.pi/2+i/k*math.pi/2)*.3,c[1]+math.sin(q*math.pi/2+i/k*math.pi/2)*.3) for i in range(k+1)]
        bm=bmesh.new();f=bm.faces.new([bm.verts.new((a,y-.005,.8+b)) for a,b in pt]);e=bmesh.ops.extrude_face_region(bm,geom=[f]);[setattr(w.co,'y',y-.06) for w in e['geom'] if isinstance(w,bmesh.types.BMVert)]
        bmesh.ops.recalc_face_normals(bm,faces=bm.faces);me=bpy.data.meshes.new('em');bm.to_mesh(me);bm.free();obj('em',me,cm[0] if q else glow('e2','#d9a6ff',4),.012)
    tube('ring',[(math.cos(i/24*2*math.pi)*.42,y-.03,.8+math.sin(i/24*2*math.pi)*.42) for i in range(24)],.022,m,True)
@theme
def eagle():
    LIGHT.update(key=1.05,world=.6)
    gold=metalm('g','#f0b93e',.17,'#8a5310');old=metalm('o','#c98a22',.3,'#5a330a');ms=[metalm('f%d'%i,c,r,d) for i,(c,r,d) in enumerate((('#f3c04c',.2,'#9a6216'),('#e3a52e',.26,'#7b480e'),('#ffd679',.17,'#b27a22')))]
    blk=painted('k','#14110c','#0a0806',chip='#d9a036',rough=.3,coat=.6,dirt=.2);ivory=painted('iv','#efe6d2','#cdbf9f',chip='#d9a036',rough=.3,coat=.5,dirt=.35)
    P=shell(blk,gold,old,gold,lid=blk,strip=gold,corners=gold,pad=gold,logo=gold)
    y=-D*.985
    def feather(w,l,m):
        q=plate(w,l,.62,.03,14,8,1.1);q.materials.append(m);[setattr(p,'use_smooth',True) for p in q.polygons];return q
    def put(x,z,ang,w,l,d):
        o=bpy.data.objects.new('f',feather(w,l,R.choice(ms)));S.collection.objects.link(o);s=o.modifiers.new('s','SOLIDIFY');s.thickness=.012;o.location=(x,y-d,z);o.rotation_euler=(0,ang,0)
    for s in(-1,1):
        for row,(n,l,w,d,zz) in enumerate(((9,.56,.115,.02,.0),(8,.38,.11,.05,.02),(6,.24,.1,.08,.03))):
            for i in range(n):
                t=i/(n-1);a=math.radians(12+98*t);x=s*(.10+.24*t*(1-.15*row));z=1.06+.13*math.sin(t*2.4)+zz-.05*row*.3
                put(x,z,-s*a,w*(1-.15*t),l*(1-.12*abs(t-.55)),d+.002*i)
    gem=N('gem');gem.set(color='#ff5a14',trans=.5,rough=.04,ior=1.6,em='#ff4a08',ems=.7,coat=1)
    def disc(r,z,m,h,seg):
        bm=bmesh.new();bmesh.ops.create_uvsphere(bm,u_segments=seg,v_segments=8,radius=r);me=bpy.data.meshes.new('d');bm.to_mesh(me);bm.free();o=obj('d',me,m);o.location=(0,y-.12,z);o.rotation_euler=(math.pi/2,0,0);o.scale=(1,1,h);return o
    disc(.165,1.02,gold,.55,48);disc(.115,1.02,gem.m,1.05,14)
    for i in range(5):put((i-2)*.055,.97,math.radians(-(i-2)*9),.09,.44-.05*abs(i-2),.085)

# the New Year series
def wave(x0,x1,z,y,amp,step,m,r=.022):
    n=max(2,round((x1-x0)/step));tube('ice',[(x0+(x1-x0)*i/n,y,z+(amp if i%2 else -amp)) for i in range(n+1)],r,m)
def ball(at,r,m,sc=(1,1,1),seg=24):
    bm=bmesh.new();bmesh.ops.create_uvsphere(bm,u_segments=seg,v_segments=seg//2,radius=r);me=bpy.data.meshes.new('ball');bm.to_mesh(me);bm.free();o=obj('ball',me,m);o.location=at;o.scale=sc;return o
@theme
def xmas():
    LIGHT.update(key=1.05,world=.7)
    def red(n):
        f=n.ramp(n.math('ADD',n.math('MULTIPLY',n.noise(2.2,9,.75),.75),n.math('MULTIPLY',n.noise(34,6,.8),.3)),(.5,0.),(.58,1.));return n.mix(f,n.mix(n.noise(1.5,4),'#c01a1c','#8c0d10'),'#f2f6fa')
    body=painted('b',red,wear=False,rough=.5,dirt=.15,grain=40);rib=painted('r','#b3171a','#8a0e11',chip='#f2f6fa',rough=.42,dirt=.2);m=metalm('m','#b9bec4',.3,'#70767c')
    shell(body,rib,painted('t','#9c1215',chip='#f2f6fa',rough=.45,dirt=.2),m,lid=painted('l','#b3171a','#8a0e11',chip='#f2f6fa',rough=.42,dirt=.2),corners=m,pad=m)
    snow();w=N('w');w.set(color='#f6fafd',rough=.7,sss=.5,ssr=(.5,.7,1),sscale=.05,normal=w.bump(w.noise(40,8,.7),.5,.02));text('2027',.56,(0,-D-.03,.77),w.m,.035)
@theme
def ginger():
    LIGHT.update(key=1.05,world=.7)
    def cookie(nm,a,b):
        n=N(nm);pore=n.ramp(n.voro(16),(.0,0.),(.3,1.));e=n.edge(.05,.0,.2,6);c=n.mix(n.ramp(n.noise(2,8,.7),(.3,0.),(.75,1.)),a,b);c=n.mix(n.math('MULTIPLY',n.ramp(n.noise(45,6,.8),(.55,0.),(.75,1.)),.5),c,'#5a2608');n.set(color=n.mix(n.math('MULTIPLY',e,.75),c,'#6b2f0c'),rough=.82,sss=.15,ssr=(1,.5,.2),sscale=.05,normal=n.bump(n.math('ADD',n.noise(22,10,.75),n.math('MULTIPLY',pore,.4)),.55,.03));return n.m
    a=cookie('c','#c9782f','#a85a1c');b=cookie('d','#b5641f','#8f4714');ic=N('ic');ic.set(color='#fff7ea',rough=.28,sss=.4,ssr=(1,.8,.6),sscale=.04,coat=.4)
    shell(a,b,b,metalm('m','#d9a04a',.3,'#8a5416'),lid=a,strip=ic.m,pad=metalm('p','#d9a04a',.3,'#8a5416'))
    fy=lambda z,o=0:-D*(.965+.035*z/H)-.012-o
    for x in RX:
        tube('iw',[(x+(.028 if i%2 else -.028),-D-.095,.06+i*.1) for i in range(12)],.02,ic.m);tube('iw',[(x+(.022 if i%2 else -.022),-D-.165,H+.14+i*.07) for i in range(4)],.018,ic.m)
    for a0,a1 in((-.68,.68),):
        wave(a0,a1,H+.24,-D-.04,.035,.12,ic.m);wave(a0,a1,.36,fy(.36),.03,.12,ic.m);wave(a0,a1,1.27,fy(1.27),.03,.12,ic.m)
    for i in range(6):
        q=i*math.pi/3+math.pi/6;c,s0=math.cos(q),math.sin(q);at=lambda r,d=0:(c*r-s0*d,fy(.82+s0*r+c*d),.82+s0*r+c*d)
        tube('fl',[at(.03),at(.17),at(.33)],.023,ic.m)
        for r,l in((.14,.07),(.24,.085)):
            for d in(-1,1):tube('fl',[at(r),at(r+l*.75,d*l)],.018,ic.m)
        ball(at(.37),.03,ic.m)
    cols=('#e0262c','#2fa84a','#f2b01e','#2f7fe0')
    def gum(x,z,c,r=.07,y=None):
        g=N('g');g.set(color=c,rough=.35,sss=.6,ssr=(1,.6,.4),sscale=.06,normal=g.bump(g.noise(120,3),.8,.01));ball((x,y if y is not None else fy(z,.02),z),r,g.m,(1,.75,1))
    gum(0,.82,cols[0],.06)
    for k,(x,z) in enumerate(((-.58,1.08),(.58,1.08),(-.58,.56),(.58,.56))):gum(x,z,cols[k])
    for k in range(7):gum(-1.2+k*.4,H+.45,cols[k%4],.075,-.345)
    sx=lambda z:W*(.965+.035*z/H)+.012
    tube('side',[(sx(z),y,z) for y,z in((-.82,.12),(-.82,1.3),(.82,1.3),(.82,.12))],.022,ic.m,True,False)
    for k in range(9):ball((sx(.28),-.64+k*.16,.28),.03,ic.m)
@theme
def lights():
    LIGHT.update(key=.8,world=.45,exp=.35)
    gold=metalm('g','#d8a545',.25,'#7a4d14');body=painted('b','#0c3b24','#06231a',chip='#d8a545',rough=.25,coat=.7,dirt=.25)
    shell(body,painted('r','#0a2f1d','#051a11',chip='#d8a545',rough=.3,coat=.6,dirt=.2),gold,gold,lid=body,strip=gold,corners=gold,pad=gold)
    wire=N('wire');wire.set(color='#06150d',rough=.45);base=N('bs');base.set(color='#1c1408',rough=.4,metal=.6)
    ms=[]
    for c in('#ff1208','#ff9a00','#06c22c','#0a55ff','#ff1c98'):
        n=N('bulb');n.set(color=c,em=c,ems=1.1,rough=.15,coat=1);ms.append(n.m)
    k=0
    def string(pts,out):
        nonlocal k
        tube('wire',pts,.014,wire.m);P0=[Vector(p) for p in pts];run=0
        for a,b in zip(P0,P0[1:]):
            L=(b-a).length;t=.1-run
            while t<L:
                p=a.lerp(b,t/L);d=Vector(out(p))+Vector((R.uniform(-.5,.5),R.uniform(-.2,.2),R.uniform(-.5,.3)));d.normalize();q=d.to_track_quat('Z','Y').to_euler()
                o=cyl('bs',p+d*.035,.022,.05,base.m,'Z',16,.004);o.rotation_euler=q;o=ball(p+d*.1,.034,ms[k%5],(1,1,1.75),16);o.rotation_euler=q;k+=1;t+=.19
            run=(L-t+.19)%.19
    f,g=-D-.13,W+.07
    def loop(z0,z1,z2,sag):
        n=12;string([(-W-.02+(2*W+.1)*i/n,f,z0+(z1-z0)*i/n-sag*math.sin(i/n*math.pi)+.03*math.sin(i*2.1)) for i in range(n+1)]+[(g,f+.16,z1)]+[(g,-.8+1.75*i/6,z1+(z2-z1)*i/6+.03*math.sin(i*2.6)) for i in range(7)],lambda p:(0,-1,0) if p.y<-D-.05 else (1,0,0))
    loop(1.12,1.0,1.28,.12);loop(.42,1.02,.6,.02);loop(.72,.28,.42,.05)
    top=H+.5
    string([(-1.5,-.7,top)]+[(x,(-.75 if i%2 else .6),top+.02) for i,x in enumerate((-1.1,-.7,-.3,.1,.5,.9,1.3))]+[(W+.1,.2,H+.3)],lambda p:(0,-.3,1))
@theme
def gift():
    LIGHT.update(key=1.05,world=.6)
    def paper(n):
        v=n.scalev((4,4,4.3));d=n.voro(1,'F1',v,rand=.0);d2=n.ramp(d,(.0,1.),(.13,1.),(.14,0.),(.3,0.),(.31,1.),(.345,1.),(.355,0.));return n.mix(d2,n.mix(n.noise(1.4,3),'#b80f1b','#8d0712'),'#e9b64c')
    body=painted('b',paper,wear=False,rough=.28,coat=.6,dirt=.0,grain=8);rib=painted('r','#8d0712','#6a040c',chip='#e9b64c',rough=.3,coat=.5,dirt=.1);gold=metalm('g','#e7b04a',.24,'#8a5a1a')
    sat=N('sat');sat.set(color=sat.mix(sat.noise(3,4),'#ffcf5e','#d99a22'),metal=.6,rough=.3,sheen=.6,normal=sat.bump(sat.noise(6,4,vec=sat.scalev((9,9,1))),.12,.01));rb=sat.m
    shell(body,rib,gold,gold,lid=body,strip=gold,corners=gold,pad=gold,logo=0)
    w=.17
    box('rb',(-w,w),(-D-.03,-D+.1),(-.01,H-.04),rb,.008);box('rb',(-w,w),(-D-.12,-D+.1),(H-.06,H+.12),rb,.03);box('rb',(-w,w),(-D-.05,D+.05),(H+.1,H+.49),rb,.1,5)
    def strip(path,wd,ax):
        v=[];f=[]
        for i,(p,t) in enumerate(path):
            a=Vector(ax)*wd*t/2;p=Vector(p);v+=[p-a,p-a*.33+Vector((0,-.006,.01)),p+a*.33+Vector((0,-.006,.01)),p+a]
        for i in range(len(path)-1):
            for j in range(3):q=i*4+j;f.append((q,q+1,q+5,q+4))
        me=bpy.data.meshes.new('bow');me.from_pydata(v,[],f);o=obj('bow',me,rb);m=o.modifiers.new('s','SOLIDIFY');m.thickness=.014;u=o.modifiers.new('u','SUBSURF');u.levels=u.render_levels=2;return o
    c=Vector((0,-.32,H+.56))
    def loop(ang,ln,ht,wd):
        dx,dy=math.cos(ang),math.sin(ang);pa=[]
        for i in range(15):
            t=i/14;q=t*2*math.pi;r=ln*(1-math.cos(q))/2;z=ht*math.sin(q)*(-1)*(.35+.65*(1-math.cos(q))/2);pa.append(((c.x+dx*r,c.y+dy*r,c.z+.06-z+.12*r),.45+.55*math.sin(t*math.pi)))
        strip(pa,wd,(-dy,dx,0))
    for a,l,h,q in((-.15,.78,.26,.34),(math.pi+.15,.78,.26,.34),(.75,.62,.24,.3),(math.pi-.75,.62,.24,.3),(-.8,.5,.2,.28),(math.pi+.8,.5,.2,.28)):loop(a,l,h,q)
    for a,l in((-.55,.95),(math.pi+.55,.95)):
        dx,dy=math.cos(a),math.sin(a);strip([((c.x+dx*l*t,c.y+dy*l*t,c.z-.02+.07*math.sin(t*7)),.8+.2*t) for t in [i/9 for i in range(10)]],.24,(-dy,dx,0))
    box('knot',(-.12,.12),(c.y-.12,c.y+.12),(c.z-.02,c.z+.2),rb,.07,6)
    text('SPINCOUNTER',.165,(0,-D-.075,.17),metalm('chrome','#fbfcfd',.3,'#cfd4d9'))
@theme
def santa():
    LIGHT.update(key=1.1,world=.65)
    vel=N('v');vel.set(color='#a80a12',rough=.9);gold=metalm('g','#edb844',.2,'#8a5a16');blk=painted('k','#141210','#0a0908',chip='#4a4038',rough=.38,coat=.3,dirt=.2)
    P=shell(vel.m,painted('r','#8c0a10','#690609',chip='#d9a04a',rough=.5,dirt=.2),gold,gold,corners=gold,pad=gold)
    def mat(nm,a,b):
        n=N(nm);at=n.add('ShaderNodeAttribute',attribute_name='root');at.attribute_type='GEOMETRY';n.set(color=n.mix(n.noise(3.5,5,vec=at.outputs['Vector']),a,b),rough=.55,spec=.3,sheen=.5);return n.m
    rf=mat('rf','#c00a14','#86060e');wf=mat('wf','#ffffff','#e9e4dc')
    def keep(p,n):return ~((p[:,1]<-D+.06)&(np.abs(p[:,0])<.82)&(p[:,2]<.29)) & ~((p[:,0]>W-.2)&(np.abs(p[:,1])<.49)&(p[:,2]>.69)&(p[:,2]<1.25)) & (p[:,1]<.97) & (n[:,2]>-.5)
    p,n=evalpts(P['body'],200000,keep);fur(p,n,rf,.035,.0036,.3)
    p,n=evalpts(P['lid'],170000,keep);fur(p,n,rf,.035,.0036,.2)
    def trim(x,y,z,cnt,l=.075):
        b=box('tr',x,y,z,wm.m,.04,4);p,n=evalpts(b,cnt);fur(p,n,wf,l,.0042,.35)
    wm=N('wm');wm.set(color='#f4efe7',rough=.9)
    trim((-.1,.1),(-D-.03,-D+.06),(.3,H-.1),26000)
    for a,b in((RX[0]+.08,LX[0]-.15),(LX[0]+.15,RX[1]-.07),(RX[1]+.07,RX[2]-.07)):trim((a,b),(-D-.13,-D-.02),(H-.06,H+.13),26000 if b-a>1 else 2500)
    trim((-W-.1,RX[0]-.07),(-D-.13,-D-.02),(H-.06,H+.13),4000);trim((W+.02,W+.12),(-D-.05,D),(H-.06,H+.13),30000)
    box('belt',(-W-.03,W+.03),(-D-.115,-D+.2),(.4,.63),blk,.02);box('belt',(W-.1,W+.04),(-D-.1,D),(.4,.63),blk,.02)
    for a,b,c,d in((-.25,.25,.7,.77),(-.25,.25,.27,.34),(-.25,-.18,.27,.77),(.18,.25,.27,.77)):box('bk',(a,b),(-D-.17,-D-.1),(c,d),gold,.022,4)
    box('pin',(-.03,.2),(-D-.175,-D-.11),(.49,.54),gold,.015)
    for x in(.34,.44,.54):cyl('hole',(x,-D-.117,.515),.02,.012,metalm('h','#d9a04a',.3),seg=20,bevel=.003)
@theme
def midnight():
    LIGHT.update(key=.95,world=.5,exp=.3)
    gold=metalm('g','#f0bd52',.18,'#8a5a16')
    n=N('sky');st=n.ramp(n.voro(26),(.0,1.),(.07,1.),(.1,0.));pick=n.ramp(n.noise(5,3),(.5,0.),(.56,1.));g=n.math('MULTIPLY',st,pick);z=n.sep(n.pos)[2]
    n.set(color=n.mix(n.ramp(z,(.0,0.),(1.,1.)),n.mix(n.noise(1.6,6,.6),'#101a4a','#1f1247'),'#060920'),rough=.14,coat=1,coatr=.05,em='#ffd98a',ems=n.math('MULTIPLY',g,3.5));sky=n.m
    shell(sky,painted('r','#080b1e','#04050f',chip='#e9b64c',rough=.25,coat=.8,dirt=.1),gold,gold,lid=sky,strip=gold,corners=gold,pad=gold,logo=gold)
    y=-D*.985;cz=.8;iv=N('iv');iv.set(color='#fff6df',rough=.35,em='#ffe7b0',ems=.35,coat=.5);dk=metalm('dk','#14173a',.3)
    cyl('rim',(0,y-.03,cz),.5,.1,gold,seg=72,bevel=.02);cyl('face',(0,y-.075,cz),.44,.03,iv.m,seg=72,bevel=.004)
    for i in range(60):
        a=i*math.pi/30;big=i%5==0;r0,r1,w=(.33,.41,.014) if big else (.385,.41,.005);o=box('tk',(-w,w),(-.006,.006),(r0,r1),dk,.002,1);o.location=(0,y-.094,cz);o.rotation_euler=(0,a,0)
    def hand(a,l,w,d):o=box('hd',(-w,w),(-.007,.007),(-.07,l),dk,.005,2,.5);o.location=(0,y-d,cz);o.rotation_euler=(0,a,0)
    hand(math.radians(-2.5),.25,.026,.105);hand(math.radians(-30),.37,.016,.12);ball((0,y-.12,cz),.035,gold)
    def burst(at,u,v,r,c,k=18,e=3):
        m=glow('fw',c,e)
        for i in range(k):
            a=i*2*math.pi/k+R.uniform(-.06,.06);l=r*R.uniform(.75,1.05);p=lambda t,dr:Vector(at)+Vector(u)*math.cos(a)*l*t+Vector(v)*(math.sin(a)*l*t-dr)
            tube('fw',[p(.25,0),p(.62,.01),p(1,.05*r/.3)],.0055,m);ball(p(1.06,.055*r/.3),.011,m,seg=8)
    f=lambda z:-D*(.965+.035*z/H)-.01
    burst((-.62,f(1.1),1.12),(1,0,0),(0,0,1),.2,'#ff9a2a');burst((.62,f(.5),.52),(1,0,0),(0,0,1),.18,'#ff4f7a',16);burst((.63,f(1.1),1.15),(1,0,0),(0,0,1),.15,'#6ab8ff',14);burst((-.6,f(.5),.55),(1,0,0),(0,0,1),.17,'#ffd05a',16)
    burst((W*.985+.012,-.68,.42),(0,1,0),(0,0,1),.24,'#ff9a2a');burst((W*.985+.012,.3,.4),(0,1,0),(0,0,1),.28,'#6ab8ff',20);burst((W*.985+.02,.72,1.05),(0,1,0),(0,0,1),.2,'#ff4f7a',16)

# not a case: the snow on the top edge of the limited cards, public/assets/cases/edge.webp
@theme
def edge():
    LIGHT.update(strip=6.3,target=(0,0,0),key=1.5,world=.9)
    from mathutils import noise as mn
    sn=N('snow');sn.set(color='#f3f8fc',rough=.62,sss=.5,ssr=(.5,.7,1),sscale=.07,normal=sn.bump(sn.math('ADD',sn.noise(34,8,.7),sn.noise(9,4)),.5,.03))
    n=340;k=14;v=[];f=[]
    for i in range(n+1):
        x=-3.08+6.16*i/n;e=min(1,(3.08-abs(x))/.16);e=math.sqrt(max(0,1-(1-e)**2));q=Vector((x*.9,3,1));up=(.13+.09*mn.noise(q*1.4)+.03*mn.noise(q*6))*e;dn=(.06+.17*max(0,mn.noise(q*2.3+Vector((7,0,0))))+.05*mn.noise(q*7))*e+.004
        for j in range(k):a=j*2*math.pi/k;s0=math.sin(a);v.append((x,math.cos(a)*.13*e,s0*(up if s0>0 else dn)))
    for i in range(n):
        for j in range(k):a=i*k+j;b=i*k+(j+1)%k;f.append((a,a+k,b+k,b))
    me=bpy.data.meshes.new('edge');me.from_pydata(v,[],f);obj('edge',me,sn.m)
