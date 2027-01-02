# Paints the finished case pictures in new colours, for the cases without a model look of their own in themes.py.
# python art/cases/recolor.py   (needs Pillow and numpy; reads and writes public/assets/cases)
import os
import numpy as np
from PIL import Image

DIR=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','public','assets','cases')
# new case: (from, which hues change (degrees from, to) or None for all, new hue, saturation x, brightness x)
LOOKS={
 'penny':('recruit',None,38,.95,1.12),
 'pocket':('breach',(95,200),205,.75,1.1),
 'scrap':('recruit',None,215,.28,1.05),
 'rookie':('breach',(95,200),22,1.15,1.35),
 'glock':('breach',(95,200),268,.75,1.25),
 'deagle':('dragon',(190,260),33,.95,1.15),
 'sidearm':('breach',(95,200),350,1.0,1.1),
 'spray':('recruit',None,188,1.15,1.1),
 'scout':('phantom',(225,290),196,.95,1.0),
 'carbine':('dragon',(190,260),88,.85,.95),
 'kalash':('dragon',(190,260),2,.95,1.0),
 'sniper':('phantom',(225,290),150,.95,.95),
 'shank':('eagle',(18,65),16,1.0,1.0),
 'gloves':('phantom',(225,290),335,.9,1.05),
 'blade':('eagle',(18,65),205,.22,1.2),
 'crown':('eagle',(18,65),345,.85,1.05),
}

def paint(src,hues,hue,sat,val):
 im=Image.open(os.path.join(DIR,src+'.webp')).convert('RGBA');a=im.getchannel('A')
 h,s,v=[np.asarray(c,dtype=float) for c in im.convert('RGB').convert('HSV').split()]
 deg=h*360/255
 if hues:
  lo,hi=hues;edge=12
  m=np.clip((deg-lo+edge)/edge,0,1)*np.clip((hi+edge-deg)/edge,0,1)
 else:m=np.ones_like(h)
 # keep small differences in hue, so camouflage and scales do not turn flat
 mid=np.median(deg[(m>.9)&(s>60)&(np.asarray(a)>200)])
 new=np.stack([((hue+(deg-mid)*.35)%360)*255/360,np.clip(s*sat,0,255),np.clip(v*val,0,255)],-1).astype('uint8')
 old=np.asarray(im.convert('RGB'),dtype=float);rgb=np.asarray(Image.fromarray(new,'HSV').convert('RGB'),dtype=float)
 m=m[...,None];out=Image.fromarray((old*(1-m)+rgb*m).round().astype('uint8'),'RGB');out.putalpha(a);return out

if __name__=='__main__':
 for name,look in LOOKS.items():paint(*look).save(os.path.join(DIR,name+'.webp'),quality=86,method=6)
