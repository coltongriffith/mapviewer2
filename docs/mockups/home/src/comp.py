import numpy as np
from PIL import Image, ImageEnhance
from scipy import ndimage as ndi
sat=Image.open('sat.png').convert('RGB'); M=np.asarray(Image.open('mask.png')).astype(np.float32)/255
W,H=sat.size
inside=ImageEnhance.Contrast(ImageEnhance.Color(sat).enhance(1.12)).enhance(1.10)
I=np.asarray(inside).astype(np.float32)
S=np.asarray(sat).astype(np.float32)
grey=S.mean(-1,keepdims=True)
ground=(grey+(S-grey)*0.35)*0.62+255*0.38
binm=M>0.5
dist=ndi.distance_transform_edt(~binm)
halo=260.0
ga=np.clip(1-dist/halo,0,1)**1.6*0.62
# canvas RGBA (premultiplied composition on transparent)
out=np.zeros((H,W,4),np.float32)
def over(rgb,a):
    a=a[...,None]; out[...,:3]=rgb*a+out[...,:3]*(1-a); out[...,3:]=a+out[...,3:]*(1-a)
# shadow
sh=ndi.gaussian_filter(np.roll(binm.astype(np.float32),36,0),40)*0.42
over(np.zeros((H,W,3)),sh)
# ground halo
over(ground,ga*(1-M))
# slab (depth) in brand slate
slab=np.zeros((H,W),np.float32)
for k in range(1,18): slab=np.maximum(slab,np.roll(M,k,0))
over(np.broadcast_to(np.array([20,33,38],np.float32),(H,W,3)),slab*(1-M)*0.95)
# warm glow
glow=ndi.gaussian_filter(ndi.binary_dilation(binm,iterations=14).astype(np.float32),34)*0.55
over(np.broadcast_to(np.array([255,186,90],np.float32),(H,W,3)),glow*(1-M))
# inside imagery
over(I,M)
# rim + keyline
rim=(ndi.binary_dilation(binm,iterations=9)&~ndi.binary_dilation(binm,iterations=2)).astype(np.float32)
rim=ndi.gaussian_filter(rim,1.2)
over(np.broadcast_to(np.array([255,226,150],np.float32),(H,W,3)),rim*0.95)
key=(ndi.binary_dilation(binm,iterations=2)&~binm).astype(np.float32)
over(np.broadcast_to(np.array([20,33,38],np.float32),(H,W,3)),key)
# inner claim-boundary hairlines (registry tenure lines inside) skipped: dissolved block
a=np.clip(out[...,3:],1e-6,1); rgb=out[...,:3]/a
img=np.concatenate([np.clip(rgb,0,255),np.clip(out[...,3:]*255,0,255)],-1).astype(np.uint8)
im=Image.fromarray(img,'RGBA')
bb=im.getbbox(); im=im.crop(bb)
im.save('block_full.png')
sm=im.resize((1600,int(1600*im.height/im.width)),Image.LANCZOS); sm.save('block_1600.png')
bg=Image.new('RGB',sm.size,(11,21,23)); bg.paste(sm,(0,0),sm); bg.resize((800,int(800*sm.height/sm.width))).save('chk_dark.png')
bg2=Image.new('RGB',sm.size,(255,255,255)); bg2.paste(sm,(0,0),sm); bg2.resize((800,int(800*sm.height/sm.width))).save('chk_white.png')
print(bb, sm.size)
