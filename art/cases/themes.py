LIGHT={};T={}
def theme(f):T[f.__name__]=f;return f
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
