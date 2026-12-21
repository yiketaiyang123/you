# -*- coding: utf-8 -*-
"""Build a fixed-stage variant of 星纹技能牌交互试演·天穹降临.html.
The original file is left untouched. Every replacement asserts its target exists."""
import io, sys, os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
src = ROOT / 'outputs' / '星纹技能牌交互试演·天穹降临.html'
dst = ROOT / 'outputs' / '星纹技能牌交互试演·天穹降临·固定场景版.html'
s = io.open(src, encoding='utf-8').read()
orig_len = len(s)

# 固定场景参数（可被命令行覆盖）：俯角 0.20rad(≈11.5°)、焦距 1120px（CSS 像素）。
# 这组值能让 1280×800 这类常见桌面窗口的 1268×352 战场区容纳全部 19 人；
# 窗口再变宽变高只会露出更多地面，人物像素高度不变。
pitch = float(sys.argv[1]) if len(sys.argv) > 1 else 0.20
focal = float(sys.argv[2]) if len(sys.argv) > 2 else 1120.0
panW = 1400.0
panH = 700.0

def rep(old, new, count=1):
    global s
    n = s.count(old)
    assert n == count, f'expected {count} got {n}: {old[:80]!r}'
    s = s.replace(old, new)

# ---- 1. fixed camera rig: pitch / focal / anchor offsets -------------------------------
old = """function arrange(mid,foe,ally,top,w,h,cy,feet){
 const W=bg.clientWidth,H=bg.clientHeight;
 if(!W||!H)return;
 woods.style.height='26%';woods.style.width='160%';woods.style.left='-30%';
 pic.style.width=pic.style.height=Math.min(W*.32,H*.39)+'px';
 const pitch=Math.atan(.387*H/(.398*W)),S=Math.sin(pitch),C=Math.cos(pitch),D=10*C/.34;
 // Camera at (-D cos(pitch) sin(yaw), D sin(pitch), D cos(pitch) cos(yaw)).
 // Optical axis points to the origin. The image has no roll.
 metrics=(yaw,zoom,pan,lift)=>{
 const a=yaw*rad,c=Math.cos(a),s=Math.sin(a),f=.02942*W*D,ox=W*(.5+pan+.036*zoom),oy=H*(.5+lift+.04*zoom);
 return ([X,Y,Z])=>{
 const x=c*X-s*Z,z=s*X+c*Z,depth=D/zoom-C*z-S*Y;
 return {x:ox+f*x/depth,y:oy+f*(S*z-C*Y)/depth,scale:f/depth,depth}
 }}"""
new = """// 固定场景：镜头俯角、焦距、镜头距离都是常数；窗口尺寸只决定能看到战场的哪一块。
 // 取景中心随窗口中心平移，pan / lift / zoom 只是固定像素量的运镜。
 const FIXED={pitch:__PITCH__,focal:__FOCAL__,panW:__PANW__,panH:__PANH__};
 function arrange(mid,foe,ally,top,w,h,cy,feet){
 const W=bg.clientWidth,H=bg.clientHeight;
 if(!W||!H)return;
 woods.style.height='26%';woods.style.width='160%';woods.style.left='-30%';
 pic.style.width=pic.style.height=Math.min(W*.32,H*.39)+'px';
 const pitch=FIXED.pitch,S=Math.sin(pitch),C=Math.cos(pitch),D=10*C/.34;
 // Camera at (-D cos(pitch) sin(yaw), D sin(pitch), D cos(pitch) cos(yaw)).
 // Optical axis points to the origin. The image has no roll.
 metrics=(yaw,zoom,pan,lift)=>{
 const a=yaw*rad,c=Math.cos(a),s=Math.sin(a),f=FIXED.focal,ox=W*.5+(pan+.036*zoom)*FIXED.panW,oy=H*.5+(lift+.04*zoom)*FIXED.panH;
 return ([X,Y,Z])=>{
 const x=c*X-s*Z,z=s*X+c*Z,depth=D/zoom-C*z-S*Y;
 return {x:ox+f*x/depth,y:oy+f*(S*z-C*Y)/depth,scale:f/depth,depth}
 }}"""
new = new.replace('__PITCH__', repr(pitch)).replace('__FOCAL__', repr(focal)).replace('__PANW__', repr(panW)).replace('__PANH__', repr(panH))
rep(old, new)

# ---- 2. unit sprite height: no aspect-ratio factor (fixed px per world unit) ------------
rep("const size=scale*(own?1.16:1.56)*Math.min(1.12,2.12*H/W);",
    "const size=scale*(own?1.16:1.56);")

# ---- 3. spell-origin height & leap sprite: same fixed factor removed --------------------
rep("const loc=e=>S.project(S.world(e)),center=e=>{let p=realmStage.fly.get(e)||loc(e);return {...p,y:p.y-Math.min(1.12,2.12*H/W)*p.scale*(A.includes(e)?.57:.75)}}",
    "const loc=e=>S.project(S.world(e)),center=e=>{let p=realmStage.fly.get(e)||loc(e);return {...p,y:p.y-p.scale*(A.includes(e)?.57:.75)}}")
rep("w=p.scale*(src.friend?1.16:1.56)*(1+v*.36)*Math.min(1.12,2.12*H/W),h=w*src.sp.height/src.sp.width",
    "w=p.scale*(src.friend?1.16:1.56)*(1+v*.36),h=w*src.sp.height/src.sp.width")

# ---- 4. painted backdrop: fixed-size matte (no CSS stretch, no resize-dependent redraw) --
rep(".shared-circle .land{position:absolute;inset:0;width:100%;height:100%;image-rendering:pixelated;transform-origin:50% 24%;will-change:transform}",
    ".shared-circle .land{position:absolute;inset:auto;left:50%;top:0;width:2600px;height:900px;margin-left:-1300px;image-rendering:pixelated;transform-origin:50% 24%;will-change:transform}")
old_paint = """function paint(){
 if(!(atlas.naturalWidth&&W&&active>=0))return;
 const w=atlas.naturalWidth/2,h=atlas.naturalHeight/2,x=active%2*w+2,y=Math.floor(active/2)*h+2;
 const horizon=[.321,.311,.295,.318][active],line=Math.round(land.height*.176);
 if(active===1){
 const mid=land.width/2,half=Math.min(mid*.22,line*.51);
 g.drawImage(atlas,x,y,314,h*horizon,0,0,mid-half,line);
 g.drawImage(atlas,x+314,y,148,h*horizon,mid-half-.5,0,2*half+1,line);
 g.drawImage(atlas,x+462,y,w-466,h*horizon,mid+half-.5,0,mid-half+1,line);
 }else g.drawImage(atlas,x,y,w-4,h*horizon,0,0,land.width,line);
 g.drawImage(atlas,x,y+h*horizon,w-4,h*(1-horizon)-4,0,line,land.width,land.height-line);
 }"""
new_paint = """const LAND_W=2600,LAND_H=900,LAND_LINE=132;
 land.width=LAND_W;land.height=LAND_H;
 function paint(){
 if(!(atlas.naturalWidth&&W&&active>=0))return;
 const w=atlas.naturalWidth/2,h=atlas.naturalHeight/2,x=active%2*w+2,y=Math.floor(active/2)*h+2;
 const horizon=[.321,.311,.295,.318][active],line=LAND_LINE;
 if(active===1){
 const mid=LAND_W/2,half=Math.min(mid*.22,line*.51);
 g.drawImage(atlas,x,y,314,h*horizon,0,0,mid-half,line);
 g.drawImage(atlas,x+314,y,148,h*horizon,mid-half-.5,0,2*half+1,line);
 g.drawImage(atlas,x+462,y,w-466,h*horizon,mid+half-.5,0,mid-half+1,line);
 }else g.drawImage(atlas,x,y,w-4,h*horizon,0,0,LAND_W,line);
 g.drawImage(atlas,x,y+h*horizon,w-4,h*(1-horizon)-4,0,line,LAND_W,LAND_H-line);
 }"""
rep(old_paint, new_paint)
rep("new ResizeObserver(()=>{W=bg.clientWidth;H=bg.clientHeight;if(!W||!H)return;land.width=Math.min(1050,W);land.height=Math.min(590,H);air.width=W;air.height=H;paint();refresh()}).observe(bg);",
    "new ResizeObserver(()=>{W=bg.clientWidth;H=bg.clientHeight;if(!W||!H)return;air.width=W;air.height=H;paint();refresh()}).observe(bg);")

# ---- 5. title/marker so the variant is easy to recognize ---------------------------------
rep("<title>天穹降临 · 战场试演</title>", "<title>天穹降临 · 战场试演（固定场景版）</title>")

io.open(dst, 'w', encoding='utf-8').write(s)
print('wrote', dst, len(s), 'delta', len(s)-orig_len, 'pitch', pitch, 'focal', focal)
