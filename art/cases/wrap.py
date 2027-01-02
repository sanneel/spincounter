# Gives the finished 3D cases a new wrap: another pattern on the body, other metal, and a stencil on the front.
# python art/cases/wrap.py [id ...]   (needs Pillow 11.3+ and numpy; writes public/assets/cases/<id>.webp, then run web.py)
# All cases in themes.py are drawn from the same spot, so the metal of one fits the body of another.
import os,sys
import numpy as np
from PIL import Image,ImageFilter

ASSETS=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','public','assets')
W,H=828,601
FRONT=((75,222),(592,285),(565,572),(92,482)); SIDE=((592,285),(748,212),(724,455),(565,572))
STENCIL=((208,262),(440,290),(437,462),(212,428))
PLATE=((168,212),(470,240),(470,470),(168,425))
def rgb(h):return np.array([int(h[i:i+2],16) for i in(0,2,4)],float)/255
def case(name):
 if name=='gold':  # the eagle's metal on the right, the dragon's on the left: neither has anything of its own there
  out=case('dragon');out.paste(case('eagle').crop((603,0,W,H)),(603,0));return out
 return Image.open(os.path.join(ASSETS,'cases',name+'.webp')).convert('RGBA')
def arr(im):return np.asarray(im,float)/255
def blur(a,r):return np.asarray(Image.fromarray((np.clip(a,0,1)*255).astype('uint8')).filter(ImageFilter.GaussianBlur(r)),float)/255
# picture pixel -> place on a face, 0..1 both ways
def face(quad):
 A=[];b=[]
 for (x,y),(u,v) in zip(quad,((0,0),(1,0),(1,1),(0,1))):
  A+=[[x,y,1,0,0,0,-u*x,-u*y],[0,0,0,x,y,1,-v*x,-v*y]];b+=[u,v]
 m=np.append(np.linalg.solve(np.array(A,float),np.array(b,float)),1).reshape(3,3)
 y,x=np.mgrid[0:H,0:W];p=np.tensordot(m,np.stack([x,y,np.ones_like(x)]),1);return p[0]/p[2],p[1]/p[2]
def inside(quad):u,v=face(quad);return (u>=0)&(u<=1)&(v>=0)&(v<=1)

# ---- patterns: u, v in case heights -> colour. Everything is drawn from a fixed seed, so a case always looks the same.
def noise(u,v,f,seed,octaves=4):
 out=0;amp=1;tot=0
 for o in range(octaves):
  g=np.random.default_rng(seed*31+o).random((64,64));x=u*f;y=v*f;i=np.floor(x).astype(int);j=np.floor(y).astype(int);a=x-i;b=y-j;a=a*a*(3-2*a);b=b*b*(3-2*b)
  q=lambda p,r:g[(j+r)%64,(i+p)%64]
  out=out+amp*((q(0,0)*(1-a)+q(1,0)*a)*(1-b)+(q(0,1)*(1-a)+q(1,1)*a)*b);tot+=amp;amp*=.5;f*=2
 return out/tot
def ramp(t,cs):
 c=np.stack([rgb(x) for x in cs]);t=np.clip(t,0,1)*(len(cs)-1);i=np.minimum(t.astype(int),len(cs)-2);k=(t-i)[...,None];return c[i]*(1-k)+c[i+1]*k
def pick(i,cs):return np.stack([rgb(x) for x in cs])[i%len(cs)]
def cells(u,v,f,seed):
 g=np.random.default_rng(seed).random((64,64,2));x=u*f;y=v*f;i=np.floor(x).astype(int);j=np.floor(y).astype(int);d=np.full(u.shape+(9,),9.);ids=np.zeros(u.shape+(9,),int);k=0
 for a in(-1,0,1):
  for b in(-1,0,1):
   p=g[(j+b)%64,(i+a)%64];d[...,k]=np.hypot(i+a+p[...,0]-x,j+b+p[...,1]-y);ids[...,k]=((i+a)*7+(j+b)*13);k+=1
 s=np.sort(d,-1);return s[...,0],s[...,1]-s[...,0],np.take_along_axis(ids,d.argmin(-1)[...,None],-1)[...,0]
def line(d,w):return np.clip(1.5-np.abs(d)/w,0,1)[...,None]
def over(a,b,m):return a*(1-m)+b*m

def dunes(u,v,c):t=(v*9+noise(u,v,2.2,3)*5+np.sin(u*3))%1;return ramp(np.abs(t*2-1),c)
def hexes(u,v,c):
 x=u*9;y=v*9/.866;r=np.floor(y).astype(int);best=None
 for dr in(-1,0,1):
  for dx in(-1,0,1):
   q=r+dr;cx=np.floor(x-(q%2)*.5).astype(int)+dx;d=np.hypot(x-(cx+.5+(q%2)*.5),(y-(q+.5))*.866);i=(cx*5+q*3)
   if best is None:best=[d,np.full_like(d,9),i]
   else:
    n=d<best[0];best[1]=np.where(n,best[0],np.minimum(best[1],d));best[2]=np.where(n,i,best[2]);best[0]=np.where(n,d,best[0])
 return over(pick(best[2],c[:-1]),rgb(c[-1]),line(best[1]-best[0],.09))
def patches(u,v,c):
 a=noise(u,v,3,5,5);b=noise(u,v,7,9,5);o=ramp(noise(u,v,14,2),c[:2]);o=over(o,rgb(c[2]),np.clip((a-.5)*14,0,1)[...,None]);return over(o,rgb(c[3]),np.clip((b-.58)*12,0,1)[...,None])
def circuit(u,v,c):
 o=np.zeros(u.shape+(3,))+rgb(c[0]);g=np.random.default_rng(4).integers(0,4,(64,64));x=u*11;y=v*11;i=np.floor(x).astype(int);j=np.floor(y).astype(int);a=x-i-.5;b=y-j-.5;k=g[j%64,i%64]
 d=np.select([k==0,k==1,k==2],[np.abs(a),np.abs(b),np.abs(np.hypot(a-.5*np.sign(a+b),b-.5*np.sign(a+b))-.5)],np.hypot(a,b)-.18)
 o=over(o,rgb(c[1]),np.exp(-np.abs(d)*9)[...,None]*.55);return over(o,rgb(c[2]) ,line(d,.06))
def stripes(u,v,c):
 t=(u+v*.7)*5+noise(u,v,3,8)*.25;return pick(np.floor(t).astype(int),c)
def brushed(u,v,c):t=noise(u*.35,v*9,3,6,5);return ramp((t-.25)*1.8,c)
def graffiti(u,v,c):
 o=np.zeros(u.shape+(3,))+rgb(c[0])
 for n,x in enumerate(c[1:]):
  d,_,_=cells(u,v,2.6+n*.8,20+n);o=over(o,rgb(x),np.clip((.34+noise(u,v,9,n)*.16-d)*16,0,1)[...,None])
 return o
def tribal(u,v,c):
 a=np.abs(((u*3.2)%1)-.5)*2;t=(v*5+a*1.6);i=np.floor(t).astype(int);return over(pick(i,c[:-1]),rgb(c[-1]),line((t%1)-.5,.09))
def shells(u,v,c):
 y=v*7;j=np.floor(y).astype(int);x=u*7+(j%2)*.5;i=np.floor(x).astype(int);d=np.hypot(x-i-.5,(y-j));o=ramp(d,c[:2]);return over(o,rgb(c[2]),line(d-.5,.05))
def waves(u,v,c):t=v*7+np.sin(u*9+noise(u,v,2,3)*6)*.35;return pick(np.floor(t*1.6).astype(int),c)
def smoke(u,v,c):
 a=noise(u,v,2.5,7,5);b=noise(u+a*1.6,v+a*1.1,3,11,5);return ramp((b-.28)*2.3,c)
def damask(u,v,c):
 x=((u*4)%1)-.5;y=((v*4+np.floor(u*4)%2*.5)%1)-.5;r=np.hypot(x,y*.8);a=np.arctan2(y,x);d=r-.3-.1*np.cos(a*6);o=np.zeros(u.shape+(3,))+rgb(c[0]);o=over(o,rgb(c[1]),np.clip(-d*22,0,1)[...,None]);return over(o,rgb(c[2]),np.maximum(line(d+.06,.018),line(r-.1,.02)))
def ranges(u,v,c):
 o=np.zeros(u.shape+(3,))+rgb(c[0]);h=noise(u,v,2.2,13,5)*11;return over(o,rgb(c[1]),line((h%1)-.5,.09))
def racing(u,v,c):
 o=np.zeros(u.shape+(3,))+rgb(c[0]);o=over(o,rgb(c[3]),np.clip((noise(u*3,v*3,9,2)-.5)*3,0,1)[...,None]*.5);t=v-.47-(u*.06)
 o=over(o,rgb(c[1]),line(t,.07));return over(o,rgb(c[2]),line(t-.16,.018))
def ice(u,v,c):
 d,e,i=cells(u,v,3.4,31);o=ramp(noise(u,v,4,5)*.7+(i%5)*.08,c[:3]);return over(o,rgb(c[3]),line(e,.045))
def rays(u,v,c):
 a=np.arctan2(v-.75,u-.95);return pick(np.floor((a/np.pi+1)*16).astype(int),c)
def camo(u,v,c):
 n=26;x=np.floor(u*n)/n;y=np.floor(v*n)/n;t=noise(x,y,3.4,17,4);return pick(np.clip(((t-.3)*2.6*len(c)).astype(int),0,len(c)-1),c)
def web(u,v,c):
 x=u-.9;y=v-.35;r=np.hypot(x,y);a=np.arctan2(y,x)/np.pi*9;s=np.abs((a%1)-.5);o=ramp(noise(u,v,4,3),c[:2]);o=over(o,rgb(c[2]),line((.5-s)*r*.35,.006));return over(o,rgb(c[2]),line((((r-.07*np.cos((a%1-.5)*np.pi))*8)%1)-.5,.05))
def scales(u,v,c):
 x=(u+v)*8;y=(u-v)*8;i=np.floor(x).astype(int);j=np.floor(y).astype(int);d=np.maximum(np.abs(x-i-.5),np.abs(y-j-.5));t=noise(u,v,3,23,3);o=ramp((t-.3)*2.4,c[:-1]);return over(o*(1.08-d*.5)[...,None],rgb(c[-1]),line(d-.5,.05))
def fade(u,v,c):return ramp((u*.5+v*.35)*.95-.03+(noise(u,v,2,4)-.5)*.1,c)
def watered(u,v,c):t=noise(u,v,2.4,29,4)*13+v*2;return ramp(np.abs((t%1)*2-1)**.8,c)
def carbon(u,v,c):
 x=u*24;y=v*24;k=((np.floor(x)+np.floor(y))%2)>0;t=np.where(k,(x%1),(y%1));o=ramp(np.sin(t*np.pi),c[:2]);return over(o,rgb(c[2]),line(((u+v)*1.6%1)-.5,.012))
def wings(u,v,c):
 d,e,i=cells(u*1.0,v*1.5,3.2,41);o=ramp(np.clip(d*1.25,0,1),c[:3]);return over(o,rgb(c[3]),np.clip(1.4-e/.1,0,1)[...,None])

# id: pattern, its colours, whose metal, (hue, saturation x, brightness x) of that metal or None, skin whose shape is stencilled, colour of the stencil
WRAPS={
 'dust':(dunes,('c9a56b','a37b45','dcc08c'),'recruit',(35,.9,1.1),'galilar_cu_galil_candychaos','3a2a18'),
 'mint':(hexes,('7fe0bd','5cc7a2','a5f0d6','35997a'),'recruit',(165,.5,.9),None,None),
 'rust':(patches,('6a6560','84807a','b0562a','5a2a16'),'recruit',(22,.5,.8),None,None),
 'neon':(circuit,('120d26','ff2fa0','5ff4ff'),'recruit',(280,.9,.75),None,None),
 'tango':(stripes,('e8b21c','1b1b1d'),'recruit',(45,.1,.7),'tec_9_red_quartz_field_tested','f4f0e4'),
 'silent':(brushed,('20262c','4b565f','6f7d88'),'recruit',(210,.2,.6),'usp_silencer_cu_usp_cut','ff7a2a'),
 'riot':(graffiti,('1d1d22','ff3d6e','ffd21f','25d0c0','ffffff'),'recruit',(0,.05,.75),None,None),
 'rebel':(tribal,('b5342a','e9d9b8','23324a','121212'),'recruit',(14,.7,.8),None,None),
 'boom':(shells,('e2442c','a31f16','ffb38a'),'gold',None,None,None),
 'pulse':(waves,('2a1b6b','4b2fd0','19c6e8','7a5cff'),'recruit',(255,.7,.9),'p90_neoqueen_well_worn','ffffff'),
 'spectre':(smoke,('15181d','39424d','8d9aa8','e6edf3'),'recruit',(210,.08,1.5),'m4a1_silencer_hy_icarus','e2452b'),
 'royal':(damask,('3a1160','55208a','e8bf55'),'gold',None,None,None),
 'scope':(ranges,('123026','53c48d'),'recruit',(150,.5,.65),None,None),
 'redline':(racing,('17181b','e01f26','f4f4f4','2b2d33'),'recruit',(0,.05,.5),'ak47_cu_ak47_rubber','e8e8ea'),
 'arctic':(ice,('cfeaf6','8cc6e4','5aa0cf','ffffff'),'recruit',(205,.15,2.0),'awp_pit_viper_minimal_wear','17324a'),
 'legend':(rays,('f4b41f','d9711a'),'gold',None,None,None),
 'fang':(camo,('1d2a1c','33472a','56663a','8f9a5c'),'recruit',(95,.5,.7),None,None),
 'wraps':(scales,('1d7f6e','2bb59a','d9b65a','0c3b34'),'gold',None,None,None),
 'flip':(web,('7d0f18','b3202a','0c0c0e'),'recruit',(0,.05,.5),None,None),
 'fade':(fade,('ffd34a','ff8a3c','f0468f','9a3bd6','4a4fe0'),'recruit',(210,.05,1.7),None,None),
 'bayonet':(watered,('2c3138','79848f','d5dde4'),'gold',None,None,None),
 'doppler':(smoke,('08050f','2a0f6b','d11f6e','ff5aa8','1f4be0'),'recruit',(330,.1,.5),None,None),
 'talon':(carbon,('101114','3a3e46','d23bff'),'gold',(290,.9,1.0),None,None),
 'butterfly':(wings,('ffe08a','ff8a1f','c43a10','140a06'),'gold',None,None,None),
}
KNIFE={'fang':'f0ead2','flip':'f4f4f4','fade':'ffffff','bayonet':'d8232c','doppler':'ffffff','talon':'f2d9ff','butterfly':'fff6dc'}

def build():
 b=arr(case('breach'));hsv=np.asarray(case('breach').convert('RGB').convert('HSV'),float)/255;hue=hsv[...,0]*360
 green=np.clip((hue-100)/12,0,1)*np.clip((205-hue)/12,0,1)*np.clip((hsv[...,1]-.28)/.14,0,1)*(b[...,3]>.5)
 plate=inside(PLATE);solid=(green>.5)
 # small scratches belong to the body
 m=np.asarray(Image.fromarray((green*255).astype('uint8')).filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.MinFilter(5)),float)/255
 # the shine on the lid is body too: between the bars on top and the rim
 y,x=np.mgrid[0:H,0:W];lid=(y>np.interp(x,(130,610,745),(122,172,122)))&(y<np.interp(x,(40,600,765),(186,256,168)))
 wide=np.asarray(Image.fromarray((green*255).astype('uint8')).filter(ImageFilter.MaxFilter(23)).filter(ImageFilter.MinFilter(23)),float)/255
 m=np.where(lid,np.maximum(m,wide),m)
 # the panel under the metal plate: its light is worked out from what is around it
 y,x=np.mgrid[0:H,0:W];y=y/H;x=x/W;fit=plate&solid;B=lambda x,y:np.stack([np.ones_like(x),x,y,x*y,x*x,y*y],-1)
 k,*_=np.linalg.lstsq(B(x[fit],y[fit]),hsv[...,2][fit],rcond=None);light=hsv[...,2].copy();hole=inside(((196,262),(432,282),(432,472),(196,436)))
 smooth=np.clip(B(x,y)@k,.08,1);soft=blur(hole.astype(float),3);light=light*(1-soft)+smooth*soft
 return b,np.maximum(m,soft),light/np.median(light[solid])

def wrap(name,base):
 pattern,colours,donor,tint,skin,ink=WRAPS[name];b,m,light=base
 fu,fv=face(FRONT);su,sv=face(SIDE);side=(su>0)
 u=np.where(side,1.72+su*1.05,fu*1.72);v=np.where(side,sv,fv)
 body=np.clip(pattern(u+4,v+4,colours) if pattern not in(fade,racing,rays,web) else pattern(u,v,colours),0,1)
 lit=np.clip(light,0,2.2)[...,None];out=body*np.minimum(lit,1.12)**.9+np.clip(lit-1.12,0,1)*.45
 if skin or name in KNIFE:
  ink=ink or KNIFE[name]
  shape=Image.open(os.path.join(ASSETS,'skins',skin+'.avif')) if skin else Image.open(knife(name))
  a=np.asarray(shape.convert('RGBA').getchannel('A'),float)/255;ys,xs=np.where(a>.5);a=a[ys.min():ys.max()+1,xs.min():xs.max()+1];h,w=a.shape
  pu,pv=face(STENCIL);r=(w/h)/(232/172);px=(pu if r>=1 else (pu-.5)/r+.5)*(w-1);py=((pv-.5)*r+.5 if r>=1 else pv)*(h-1)
  ok=(px>=0)&(px<=w-1)&(py>=0)&(py<=h-1);s=np.where(ok,a[np.clip(py,0,h-1).astype(int),np.clip(px,0,w-1).astype(int)],0);s=blur(s,.8)
  worn=np.clip((noise(u+2,v+2,16,77,4)-.3)*9,0,1);edge=blur(np.clip(blur(s,3)*1.6,0,1),1)
  out=out*(1-.35*(edge*(1-s))[...,None]);out=over(out,rgb(ink)*np.minimum(lit,1.1),(s*(.62+.38*worn)*.96)[...,None])
 d=case(donor);metal=arr(d)[...,:3]
 if tint:
  q=np.asarray(d.convert('RGB').convert('HSV'),float);lock=inside(((545,268),(612,268),(612,400),(545,400)));n=np.stack([np.full((H,W),tint[0]*255/360),np.clip(q[...,1]*tint[1],0,255),np.clip(q[...,2]*tint[2],0,255)],-1)
  n=np.where(lock[...,None],q,n).astype('uint8');metal=arr(Image.fromarray(n,'HSV').convert('RGB'))
 res=np.clip(over(metal,out,m[...,None]),0,1);im=Image.fromarray((res*255).round().astype('uint8'),'RGB');im.putalpha(Image.fromarray((np.minimum(b[...,3],np.maximum(arr(d)[...,3],m))*255).astype('uint8')));return im
def knife(name):
 want={'fang':'survival_knife','flip':'flip_knife','fade':'shadow_daggers_fade','bayonet':'m9_bayonet','doppler':'karambit','talon':'karambit','butterfly':'butterfly_knife'}[name]
 return sorted(os.path.join(ASSETS,'skins',f) for f in os.listdir(os.path.join(ASSETS,'skins')) if f.startswith(want))[0]

if __name__=='__main__':
 base=build()
 for name in sys.argv[1:] or WRAPS:wrap(name,base).save(os.path.join(ASSETS,'cases',name+'.webp'),quality=86,method=6)
