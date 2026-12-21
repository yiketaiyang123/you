'use strict';
/* =====================================================================
   三维战场 · 天穹法阵原型
   一张共用三维场地（圆形石台 + 台沿 + 台阶 + 外围残柱 + 远景环幕），
   中心是多层旋转法阵，19 名交战方站在同一套世界坐标上。
   地点只换贴图、色调、远景与环境色，不重建几何、站位和相机。
   ===================================================================== */
const TAU=Math.PI*2, DEG=Math.PI/180;
const qs=new URLSearchParams(location.search);
const $=s=>document.querySelector(s);
const body=document.body;
const canvas=$('#gl');
const gl=canvas.getContext('webgl',{antialias:true,alpha:false,preserveDrawingBuffer:true})||canvas.getContext('experimental-webgl');
if(!gl){body.insertAdjacentHTML('beforeend','<div style="position:fixed;inset:0;display:grid;place-items:center;background:#080b13;color:#ffd;font:16px system-ui;z-index:99">当前环境不支持 WebGL，无法显示三维战场原型</div>');throw new Error('WebGL unavailable');}

/* ---------------------------------- math ---------------------------------- */
const vsub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const vdot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const vcross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const vnorm=a=>{const l=Math.hypot(a[0],a[1],a[2])||1;return [a[0]/l,a[1]/l,a[2]/l];};
function m4id(){return new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);}
function m4mul(a,b){const o=new Float32Array(16);for(let c=0;c<4;c++)for(let r=0;r<4;r++){let s=0;for(let k=0;k<4;k++)s+=a[k*4+r]*b[c*4+k];o[c*4+r]=s;}return o;}
function m4trans(x,y,z){const o=m4id();o[12]=x;o[13]=y;o[14]=z;return o;}
function m4scale(x,y,z){const o=m4id();o[0]=x;o[5]=y;o[10]=z;return o;}
function m4rotY(a){const c=Math.cos(a),s=Math.sin(a),o=m4id();o[0]=c;o[2]=-s;o[8]=s;o[10]=c;return o;}
function m4perspective(fovy,aspect,near,far){const f=1/Math.tan(fovy/2),o=new Float32Array(16);o[0]=f/aspect;o[5]=f;o[10]=(far+near)/(near-far);o[11]=-1;o[14]=2*far*near/(near-far);return o;}
function m4ortho(l,r,b,t,n,f){const o=new Float32Array(16);o[0]=2/(r-l);o[5]=2/(t-b);o[10]=-2/(f-n);o[12]=-(r+l)/(r-l);o[13]=-(t+b)/(t-b);o[14]=-(f+n)/(f-n);o[15]=1;return o;}
function m4lookAt(eye,center,up){
  const z=vnorm(vsub(eye,center)),x=vnorm(vcross(up,z)),y=vcross(z,x),o=new Float32Array(16);
  o[0]=x[0];o[1]=y[0];o[2]=z[0];o[3]=0;
  o[4]=x[1];o[5]=y[1];o[6]=z[1];o[7]=0;
  o[8]=x[2];o[9]=y[2];o[10]=z[2];o[11]=0;
  o[12]=-vdot(x,eye);o[13]=-vdot(y,eye);o[14]=-vdot(z,eye);o[15]=1;return o;
}
function hash1(n){const s=Math.sin(n*127.1+311.7)*43758.5453;return s-Math.floor(s);}

/* ---------------------------------- world data ---------------------------------- */
// 与插件 battle_camera.js 同一条纵深阵型：每方 锋线3 → 侧翼2 → 后备4/5；z<0 为敌方，z>0 为我方。
const FORMATION=[
  [-2.4,0,-6.5],[0.1,0,-6.0],[2.6,0,-6.6],
  [-5.0,0,-9.3],[4.8,0,-9.5],
  [-7.4,0,-11.4],[-3.3,0,-10.3],[3.0,0,-10.5],[7.2,0,-11.2],
  [-2.4,0,6.5],[0.1,0,6.0],[2.6,0,6.6],
  [-5.0,0,9.3],[4.8,0,9.5],
  [-7.4,0,11.4],[-3.3,0,10.3],[3.0,0,10.5],[7.2,0,11.2],[0,0,12.6]
];
const ENEMY_NAMES=['狼群 1','狼群 2','法师 3','骨卫 4','霜狼 5','法师 6','骨卫 7','霜狼 8','法师 9'];
const ALLY_NAMES=['测试者','队友 2','队友 3','队友 4','队友 5','队友 6','援军 1','援军 2','援军 3','援军 4'];
const ARENA_R=15.7, FLOOR_R=15.0, STEP_R=17.15, MAGIC_R=6.6;

// 四套皮肤：只换贴图取样、色调、远景、雾/天空色与环境粒子颜色。
const SKINS=[
  {tag:'红叶镇',name:'红叶镇 · 古战场花海',qx:0,qy:0,cut:164,
   skyTop:[.10,.035,.06],skyBot:[.42,.13,.12],glow:[1,.42,.25],fog:[.32,.14,.13],fogK:.00022,
   stone:[1.12,1.03,1.00],groundTint:[.70,.60,.60],accent:[1,.62,.34],dust:[1,.55,.3],stars:.25},
  {tag:'时钟塔城',name:'时钟塔城',qx:768,qy:0,cut:159,
   skyTop:[.025,.06,.16],skyBot:[.16,.28,.48],glow:[.35,.55,1],fog:[.11,.18,.32],fogK:.00020,
   stone:[1.02,1.07,1.18],groundTint:[.58,.68,.86],accent:[.56,.80,1.0],dust:[.62,.8,1],stars:.6},
  {tag:'风暴堡',name:'风暴堡 · 怒涛海峡',qx:0,qy:512,cut:151,
   skyTop:[.02,.05,.08],skyBot:[.12,.20,.24],glow:[.4,.62,.72],fog:[.10,.17,.21],fogK:.00025,
   stone:[1.00,1.08,1.13],groundTint:[.62,.78,.86],accent:[.55,.90,.95],dust:[.55,.8,.9],stars:.35},
  {tag:'诸王陵寝',name:'诸王陵寝',qx:768,qy:512,cut:163,
   skyTop:[.06,.09,.18],skyBot:[.26,.32,.48],glow:[.55,.65,.95],fog:[.17,.23,.37],fogK:.00020,
   stone:[1.04,1.06,1.20],groundTint:[.62,.65,.80],accent:[.68,.84,1.0],dust:[.75,.85,1],stars:.8}
];

/* ---------------------------------- GL helpers ---------------------------------- */
gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
gl.disable(gl.CULL_FACE);
function compileShader(type,src){const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(s));return s;}
function makeProgram(vsSrc,fsSrc){
  const pr=gl.createProgram();
  gl.attachShader(pr,compileShader(gl.VERTEX_SHADER,vsSrc));
  gl.attachShader(pr,compileShader(gl.FRAGMENT_SHADER,fsSrc));
  gl.linkProgram(pr);
  if(!gl.getProgramParameter(pr,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(pr));
  const o={pr,u:{},a:{}};
  const nu=gl.getProgramParameter(pr,gl.ACTIVE_UNIFORMS);
  for(let i=0;i<nu;i++){const nm=gl.getActiveUniform(pr,i).name.replace(/\[0\]$/,'');o.u[nm]=gl.getUniformLocation(pr,nm);}
  const na=gl.getProgramParameter(pr,gl.ACTIVE_ATTRIBUTES);
  for(let i=0;i<na;i++){const nm=gl.getActiveAttrib(pr,i).name;o.a[nm]=gl.getAttribLocation(pr,nm);}
  return o;
}
function use(prog,vp){gl.useProgram(prog.pr);if(vp)gl.uniformMatrix4fv(prog.u.uVP,false,vp);}
function uni(prog,name,v){
  const l=prog.u[name];if(l==null||v==null)return;
  if(typeof v==='number')gl.uniform1f(l,v);
  else if(v.length===16)gl.uniformMatrix4fv(l,false,v);
  else if(v.length===9)gl.uniformMatrix3fv(l,false,v);
  else if(v.length===2)gl.uniform2fv(l,v);
  else if(v.length===3)gl.uniform3fv(l,v);
  else if(v.length===4)gl.uniform4fv(l,v);
}
function texImage(source,{repeat=false,mip=false,nearest=false}={}){
  const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,repeat?gl.REPEAT:gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,repeat?gl.REPEAT:gl.CLAMP_TO_EDGE);
  if(nearest){gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);}
  else if(mip){gl.generateMipmap(gl.TEXTURE_2D);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);}
  else{gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);}
  return t;
}
function cvs(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c;}

/* ---------------------------------- shaders ---------------------------------- */
const MESH_VS=`
attribute vec3 aPos; attribute vec3 aNrm; attribute vec2 aUV;
uniform mat4 uModel,uVP;
varying vec3 vWorld,vNrm; varying vec2 vUV;
void main(){ vec4 w=uModel*vec4(aPos,1.0); vWorld=w.xyz; vNrm=mat3(uModel)*aNrm; vUV=aUV; gl_Position=uVP*w; }`;
const MESH_FS=`
precision mediump float;
varying vec3 vWorld,vNrm; varying vec2 vUV;
uniform sampler2D uTex; uniform vec3 uTint,uCam,uFogColor,uLightDir; uniform vec4 uUvRect;
uniform float uFogK,uAlpha,uEmit,uUseTex;
void main(){
  vec2 uv=uUvRect.xy+vUV*uUvRect.zw;
  vec4 t = uUseTex>0.5 ? texture2D(uTex,uv) : vec4(1.0,1.0,1.0,1.0);
  vec3 base=t.rgb*uTint;
  vec3 N=normalize(vNrm);
  float d=max(dot(N,normalize(uLightDir)),0.0);
  float hemi=0.5+0.5*N.y;
  vec3 amb=mix(vec3(0.16,0.20,0.32),vec3(0.46,0.44,0.42),hemi);
  vec3 col=base*(amb*0.95 + d*vec3(1.04,0.93,0.80)*0.92);
  col=mix(col, base*1.08, uEmit);
  float dist=length(uCam-vWorld);
  float f=1.0-exp(-uFogK*dist*dist);
  col=mix(col,uFogColor,clamp(f,0.0,0.88));
  gl_FragColor=vec4(col, t.a*uAlpha);
}`;
const SKY_VS=`attribute vec2 aPos; varying vec2 vUV; void main(){ vUV=aPos*.5+.5; gl_Position=vec4(aPos,0.0,1.0); }`;
const SKY_FS=`
precision mediump float; varying vec2 vUV; uniform vec3 uTop,uBot,uGlow; uniform float uStars;
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
void main(){
  float y=clamp(vUV.y,0.0,1.0);
  vec3 c=mix(uBot,uTop,pow(y,0.8));
  c+=uGlow*pow(max(0.0,1.0-abs(y-0.26)*2.1),3.0)*0.38;
  vec2 g=floor(vUV*vec2(190.0,120.0)); float r=h(g);
  float star=step(0.9955,r)*smoothstep(0.42,1.0,y);
  c+=vec3(0.85,0.9,1.0)*star*(0.35+0.65*h(g+7.3))*uStars;
  gl_FragColor=vec4(c,1.0);
}`;
const CIRCLE_VS=`attribute vec3 aPos; attribute vec2 aUV; uniform mat4 uModel,uVP; varying vec2 vUV; void main(){ vUV=aUV; gl_Position=uVP*uModel*vec4(aPos,1.0); }`;
const CIRCLE_FS=`precision mediump float; varying vec2 vUV; uniform sampler2D uTex; uniform vec4 uColor; uniform float uIntensity; void main(){ vec4 t=texture2D(uTex,vUV); gl_FragColor=vec4(t.rgb*uColor.rgb*uIntensity, t.a*uColor.a); }`;
const QUAD_VS=`attribute vec2 aQuad; uniform mat4 uVP,uModel; varying vec2 vUV; void main(){ vUV=vec2(aQuad.x+0.5,0.5-aQuad.y); gl_Position=uVP*uModel*vec4(aQuad.x,0.0,aQuad.y,1.0); }`;
const QUAD_FS=`precision mediump float; varying vec2 vUV; uniform sampler2D uTex; uniform vec4 uColor; uniform float uAlpha; void main(){ vec4 t=texture2D(uTex,vUV); float a=t.a*uAlpha*uColor.a; if(a<0.008)discard; gl_FragColor=vec4(t.rgb*uColor.rgb, a); }`;
const SPRITE_VS=`
attribute vec2 aQuad; uniform mat4 uVP; uniform vec3 uPos,uRight; uniform vec2 uSize; varying vec2 vUV;
void main(){ vec3 w=uPos+uRight*(aQuad.x*uSize.x)+vec3(0.0,1.0,0.0)*(aQuad.y*uSize.y); vUV=vec2(aQuad.x+0.5,aQuad.y); gl_Position=uVP*vec4(w,1.0); }`;
const SPRITE_FS=`precision mediump float; varying vec2 vUV; uniform sampler2D uTex; uniform float uFlip,uAlpha; uniform vec4 uColor; void main(){ vec2 uv=vUV; if(uFlip>0.5)uv.x=1.0-uv.x; vec4 t=texture2D(uTex,uv); if(t.a<0.5)discard; gl_FragColor=vec4(t.rgb*uColor.rgb,uAlpha*uColor.a); }`;

let meshProg,skyProg,circleProg,quadProg,spriteProg;

/* ---------------------------------- geometry ---------------------------------- */
function newMesh(){return {p:[],n:[],u:[],i:[],vc:0};}
function vtx(m,x,y,z,nx,ny,nz,u,v){m.p.push(x,y,z);m.n.push(nx,ny,nz);m.u.push(u,v);return m.vc++;}
function tri(m,a,b,c){m.i.push(a,b,c);}
function disc(m,y,r,seg=128,c=ARENA_R){
  const ci=vtx(m,0,y,0,0,1,0,0.5,0.5);
  for(let i=0;i<seg;i++){const a=i/seg*TAU;vtx(m,Math.cos(a)*r,y,Math.sin(a)*r,0,1,0,Math.cos(a)*r/(2*c)+.5,Math.sin(a)*r/(2*c)+.5);}
  for(let i=0;i<seg;i++)tri(m,ci,ci+1+i,ci+1+(i+1)%seg);
}
function annulus(m,y,rIn,rOut,seg=128,c=ARENA_R){
  const b=m.vc;
  for(let i=0;i<seg;i++){const a=i/seg*TAU,co=Math.cos(a),si=Math.sin(a);
    vtx(m,co*rIn,y,si*rIn,0,1,0,co*rIn/(2*c)+.5,si*rIn/(2*c)+.5);
    vtx(m,co*rOut,y,si*rOut,0,1,0,co*rOut/(2*c)+.5,si*rOut/(2*c)+.5);
  }
  for(let i=0;i<seg;i++){const a=b+i*2,nx=b+((i+1)%seg)*2;tri(m,a,a+1,nx+1);tri(m,a,nx+1,nx);}
}
function wall(m,r,y0,y1,outward=true,seg=128,uRep=16,vScale=.42){
  const b=m.vc;
  for(let i=0;i<=seg;i++){const a=i/seg*TAU,co=Math.cos(a),si=Math.sin(a),nx=(outward?co:-co),nz=(outward?si:-si),u=i/seg*uRep;
    vtx(m,co*r,y0,si*r,nx,0,nz,u,y0*vScale);
    vtx(m,co*r,y1,si*r,nx,0,nz,u,y1*vScale);
  }
  for(let i=0;i<seg;i++){const a=b+i*2;tri(m,a,a+2,a+3);tri(m,a,a+3,a+1);}
}
function box(m,cx,cy,cz,sx,sy,sz,uv=.42){
  const x0=cx-sx/2,x1=cx+sx/2,y0=cy-sy/2,y1=cy+sy/2,z0=cz-sz/2,z1=cz+sz/2;
  const face=(nx,ny,nz,pts)=>{const b=m.vc;for(const p of pts)vtx(m,p[0],p[1],p[2],nx,ny,nz,p[3]*uv,p[4]*uv);tri(m,b,b+1,b+2);tri(m,b,b+2,b+3);};
  face(1,0,0,[[x1,y0,z0,z0,y0],[x1,y0,z1,z1,y0],[x1,y1,z1,z1,y1],[x1,y1,z0,z0,y1]]);
  face(-1,0,0,[[x0,y0,z1,z1,y0],[x0,y0,z0,z0,y0],[x0,y1,z0,z0,y1],[x0,y1,z1,z1,y1]]);
  face(0,0,1,[[x1,y0,z1,x1,y0],[x0,y0,z1,x0,y0],[x0,y1,z1,x0,y1],[x1,y1,z1,x1,y1]]);
  face(0,0,-1,[[x0,y0,z0,x0,y0],[x1,y0,z0,x1,y0],[x1,y1,z0,x1,y1],[x0,y1,z0,x0,y1]]);
  face(0,1,0,[[x0,y1,z1,x0,z1],[x1,y1,z1,x1,z1],[x1,y1,z0,x1,z0],[x0,y1,z0,x0,z0]]);
  face(0,-1,0,[[x0,y0,z0,x0,z0],[x1,y0,z0,x1,z0],[x1,y0,z1,x1,z1],[x0,y0,z1,x0,z1]]);
}
function cylinder(m,cx,cz,y0,y1,r0,r1,seg=14,uRep=2,vScale=.42){
  const b=m.vc;
  for(let i=0;i<=seg;i++){const a=i/seg*TAU,co=Math.cos(a),si=Math.sin(a),u=i/seg*uRep;
    vtx(m,cx+co*r0,y0,cz+si*r0,co,0,si,u,y0*vScale);
    vtx(m,cx+co*r1,y1,cz+si*r1,co,0,si,u,y1*vScale);
  }
  for(let i=0;i<seg;i++){const a=b+i*2;tri(m,a,a+2,a+3);tri(m,a,a+3,a+1);}
  const ci=vtx(m,cx,y1,cz,0,1,0,cx*.25,cz*.25);
  for(let i=0;i<seg;i++){const a=i/seg*TAU;vtx(m,cx+Math.cos(a)*r1,y1,cz+Math.sin(a)*r1,0,1,0,(cx+Math.cos(a)*r1)*.25,(cz+Math.sin(a)*r1)*.25);}
  for(let i=0;i<seg;i++)tri(m,ci,ci+1+i,ci+1+(i+1)%seg);
}
function groundQuad(m,half,y,tile){
  const a=vtx(m,-half,y,-half,0,1,0,-half/tile,-half/tile),b=vtx(m,half,y,-half,0,1,0,half/tile,-half/tile),
        c=vtx(m,half,y,half,0,1,0,half/tile,half/tile),d=vtx(m,-half,y,half,0,1,0,-half/tile,half/tile);
  tri(m,a,b,c);tri(m,a,c,d);
}
function backdropArc(m,R,a0,a1,y0,y1,seg=64){
  const b=m.vc;
  for(let i=0;i<=seg;i++){const th=a0+(a1-a0)*i/seg,x=R*Math.cos(th),z=R*Math.sin(th),u=i/seg;
    vtx(m,x,y0,z,-Math.cos(th),0,-Math.sin(th),u,0);
    vtx(m,x,y1,z,-Math.cos(th),0,-Math.sin(th),u,1);
  }
  for(let i=0;i<seg;i++){const a=b+i*2;tri(m,a,a+2,a+3);tri(m,a,a+3,a+1);}
}
function buildMesh(m){
  const vb=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,vb);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(m.p),gl.STATIC_DRAW);
  const nb=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,nb);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(m.n),gl.STATIC_DRAW);
  const tb=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,tb);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(m.u),gl.STATIC_DRAW);
  const ib=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ib);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(m.i),gl.STATIC_DRAW);
  return {vb,nb,tb,ib,n:m.i.length};
}
function bindMesh(prog,mesh){
  gl.bindBuffer(gl.ARRAY_BUFFER,mesh.vb);gl.enableVertexAttribArray(prog.a.aPos);gl.vertexAttribPointer(prog.a.aPos,3,gl.FLOAT,false,0,0);
  gl.bindBuffer(gl.ARRAY_BUFFER,mesh.nb);gl.enableVertexAttribArray(prog.a.aNrm);gl.vertexAttribPointer(prog.a.aNrm,3,gl.FLOAT,false,0,0);
  gl.bindBuffer(gl.ARRAY_BUFFER,mesh.tb);gl.enableVertexAttribArray(prog.a.aUV);gl.vertexAttribPointer(prog.a.aUV,2,gl.FLOAT,false,0,0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,mesh.ib);
}

/* ---------------------------------- procedural textures ---------------------------------- */
function makeStoneFloor(){
  const S=1024,c=cvs(S,S),g=c.getContext('2d'),R=S/2,cx=R,cy=R;
  g.fillStyle='#1a1d28';g.fillRect(0,0,S,S);
  // central polished slate
  let gr=g.createRadialGradient(cx,cy,30,cx,cy,R*.52);
  gr.addColorStop(0,'#1d2533');gr.addColorStop(.7,'#1b2130');gr.addColorStop(1,'#232a39');
  g.beginPath();g.arc(cx,cy,R*.50,0,TAU);g.fillStyle=gr;g.fill();
  // faint inner geometric inlays
  for(const rr of [.16,.30,.42,.47]){g.beginPath();g.arc(cx,cy,R*rr,0,TAU);g.strokeStyle='rgba(210,225,255,.06)';g.lineWidth=rr===.42?2.5:1.5;g.stroke();}
  for(let i=0;i<12;i++){const a=i/12*TAU;g.beginPath();g.moveTo(cx+Math.cos(a)*R*.16,cy+Math.sin(a)*R*.16);g.lineTo(cx+Math.cos(a)*R*.48,cy+Math.sin(a)*R*.48);g.strokeStyle='rgba(210,225,255,.045)';g.lineWidth=1.5;g.stroke();}
  // radial flagstone rings
  const bands=[.50,.565,.63,.70,.765,.83,.895,.955,1.0];
  const pal=['#2b3040','#303646','#272c3a','#343a4b','#2d3242','#3a3f50','#262b39'];
  let seed=7;
  const rnd=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
  for(let b=0;b<bands.length-1;b++){
    const r0=bands[b]*R,r1=bands[b+1]*R,count=18+b*4,off=b*.41;
    for(let i=0;i<count;i++){
      const a0=off+i/count*TAU,a1=off+(i+1)/count*TAU;
      const shade=pal[Math.floor(rnd()*pal.length)];
      g.beginPath();g.arc(cx,cy,r1-1.6,a0+.009,a1-.009);g.arc(cx,cy,r0+1.6,a1-.009,a0+.009,true);g.closePath();
      g.fillStyle=shade;g.fill();
      // worn highlight on the outer edge
      g.beginPath();g.arc(cx,cy,r1-4,a0+.02,a1-.03);g.strokeStyle='rgba(225,235,255,.055)';g.lineWidth=1.6;g.stroke();
    }
  }
  // gap grooves
  for(const rr of bands){g.beginPath();g.arc(cx,cy,rr*R,0,TAU);g.strokeStyle='rgba(4,6,11,.9)';g.lineWidth=rr===1?5:3.2;g.stroke();}
  // speckle & wear
  for(let i=0;i<22000;i++){const a=rnd()*TAU,rr=Math.sqrt(rnd())*R*.995,x=cx+Math.cos(a)*rr,y=cy+Math.sin(a)*rr;g.fillStyle=rnd()<.5?'rgba(255,255,255,.035)':'rgba(0,0,0,.14)';g.fillRect(x,y,rnd()*2+.6,rnd()*2+.6);}
  // long cracks
  g.strokeStyle='rgba(6,8,14,.55)';g.lineWidth=1.6;
  for(let k=0;k<7;k++){let a=rnd()*TAU,rr=R*(.52+rnd()*.4);let x=cx+Math.cos(a)*rr,y=cy+Math.sin(a)*rr;g.beginPath();g.moveTo(x,y);for(let j=0;j<9;j++){a+=(rnd()-.5)*.25;rr+=(rnd()-.35)*18;x=cx+Math.cos(a)*rr;y=cy+Math.sin(a)*rr;g.lineTo(x,y);}g.stroke();}
  return c;
}
function makeAshlar(){
  const S=512,c=cvs(S,S),g=c.getContext('2d');g.fillStyle='#151823';g.fillRect(0,0,S,S);
  let seed=11;const rnd=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
  const rows=8,rh=S/rows;
  for(let r=0;r<rows;r++){
    const cols=4,off=(r%2)*.5,cw=S/cols;
    for(let k=-1;k<=cols;k++){
      const x=k*cw+off*cw,y=r*rh;const v=.82+rnd()*.32;
      g.fillStyle=`rgb(${Math.round(47*v)},${Math.round(51*v)},${Math.round(64*v)})`;
      g.fillRect(x+2,y+2,cw-4,rh-4);
      g.fillStyle='rgba(255,255,255,.055)';g.fillRect(x+2,y+2,cw-4,2);
      g.fillStyle='rgba(0,0,0,.22)';g.fillRect(x+2,y+rh-5,cw-4,3);
    }
  }
  for(let i=0;i<5000;i++){g.fillStyle=rnd()<.5?'rgba(255,255,255,.035)':'rgba(0,0,0,.16)';g.fillRect(rnd()*S,rnd()*S,rnd()*2+.5,rnd()*2+.5);}
  return c;
}
function makeInnerGlyph(){
  const S=1024,c=cvs(S,S),g=c.getContext('2d'),H=S/2;g.translate(H,H);
  const gold='rgba(255,222,150,.96)',warm='rgba(255,196,110,.72)',cyan='rgba(150,236,255,.9)';
  const line=(pts,color,w,blur=10,close=false)=>{g.save();g.strokeStyle=color;g.lineWidth=w;g.shadowColor=color;g.shadowBlur=blur;g.beginPath();pts.forEach((p,i)=>i?g.lineTo(p[0],p[1]):g.moveTo(p[0],p[1]));if(close)g.closePath();g.stroke();g.restore();};
  const circle=(r,color,w,dash=[])=>{g.save();g.strokeStyle=color;g.lineWidth=w;g.setLineDash(dash);g.shadowColor=color;g.shadowBlur=10;g.beginPath();g.arc(0,0,r,0,TAU);g.stroke();g.restore();};
  const R=H*.95;
  circle(R*.985,warm,2);circle(R*.955,gold,4.5);circle(R*.935,warm,2,[7,10]);
  // tick marks around the rim
  for(let i=0;i<84;i++){const a=i/84*TAU,r1=R*.90,r2=R*(i%7===0?.82:.862);line([[Math.cos(a)*r1,Math.sin(a)*r1],[Math.cos(a)*r2,Math.sin(a)*r2]],i%7===0?'rgba(255,232,170,.96)':warm,i%7===0?4:2,6);}
  // eight-pointed star (two squares) + octagram
  for(const rot of [0,Math.PI/4]){
    const pts=Array.from({length:4},(_,i)=>{const a=rot+i*Math.PI/2+Math.PI/4;return [Math.cos(a)*R*.82,Math.sin(a)*R*.82];});
    line(pts,gold,3.6,12,true);
  }
  line(Array.from({length:9},(_,i)=>{const a=i*3*TAU/8;return [Math.cos(a)*R*.80,Math.sin(a)*R*.80];}),'rgba(160,238,255,.72)',2.2,8);
  // node rings at the 8 star points
  for(let i=0;i<8;i++){const a=i*TAU/8;const x=Math.cos(a)*R*.82,y=Math.sin(a)*R*.82;g.save();g.fillStyle='rgba(8,14,26,.85)';g.strokeStyle=cyan;g.lineWidth=3.2;g.shadowColor=cyan;g.shadowBlur=12;g.beginPath();g.arc(x,y,17+(i%2)*5,0,TAU);g.fill();g.stroke();g.restore();}
  circle(R*.70,warm,2.2);circle(R*.665,cyan,1.8,[3,9]);
  // inner hexagram
  const hr=R*.62;
  for(const rot of [-Math.PI/2,Math.PI/2]){const pts=Array.from({length:3},(_,i)=>{const a=rot+i*TAU/3;return [Math.cos(a)*hr,Math.sin(a)*hr];});line(pts,gold,4,14,true);}
  circle(R*.50,cyan,2.4,[13,8]);circle(R*.445,gold,3);
  // rune dots around inner ring
  for(let i=0;i<24;i++){const a=i/24*TAU;const r=R*.57;g.save();g.fillStyle=i%3===0?'rgba(160,238,255,.95)':'rgba(255,226,165,.9)';g.shadowColor='#ffe3a0';g.shadowBlur=8;g.beginPath();g.arc(Math.cos(a)*r,Math.sin(a)*r,i%3===0?4.5:3,0,TAU);g.fill();g.restore();}
  // centre diamond + rays
  const dm=Array.from({length:4},(_,i)=>{const a=i*TAU/4;return [Math.cos(a)*R*.30,Math.sin(a)*R*.30];});
  line(dm,gold,4.5,14,true);
  const dm2=Array.from({length:4},(_,i)=>{const a=i*TAU/4+Math.PI/4;return [Math.cos(a)*R*.30,Math.sin(a)*R*.30];});
  line(dm2,warm,2.4,10,true);
  circle(R*.19,cyan,2);circle(R*.12,gold,3);
  return c;
}
function makeCore(){
  const S=512,c=cvs(S,S),g=c.getContext('2d'),H=S/2;g.translate(H,H);
  let gr=g.createRadialGradient(0,0,0,0,0,H);
  gr.addColorStop(0,'rgba(255,248,225,1)');gr.addColorStop(.14,'rgba(255,225,155,.9)');gr.addColorStop(.34,'rgba(255,190,90,.35)');gr.addColorStop(.62,'rgba(255,160,60,.09)');gr.addColorStop(1,'rgba(255,150,40,0)');
  g.fillStyle=gr;g.beginPath();g.arc(0,0,H,0,TAU);g.fill();
  g.save();g.shadowColor='#ffe6a8';g.shadowBlur=18;g.strokeStyle='rgba(255,244,214,.95)';g.lineWidth=5;
  const star=Array.from({length:8},(_,i)=>{const a=i*TAU/8-Math.PI/2,r=i%2===0?H*.46:H*.12;return [Math.cos(a)*r,Math.sin(a)*r];});
  g.beginPath();star.forEach((p,i)=>i?g.lineTo(p[0],p[1]):g.moveTo(p[0],p[1]));g.closePath();g.stroke();g.restore();
  return c;
}
function makeRadial(inner,outer,mid=null){
  const S=256,c=cvs(S,S),g=c.getContext('2d');g.translate(S/2,S/2);const gr=g.createRadialGradient(0,0,0,0,0,S/2);
  if(mid){gr.addColorStop(0,inner);gr.addColorStop(.4,mid);gr.addColorStop(1,outer);}else{gr.addColorStop(0,inner);gr.addColorStop(1,outer);}
  g.fillStyle=gr;g.fillRect(-S/2,-S/2,S,S);return c;
}
function makeShadow(){
  const S=128,c=cvs(S,S),g=c.getContext('2d');const gr=g.createRadialGradient(S/2,S/2,2,S/2,S/2,S/2);
  gr.addColorStop(0,'rgba(0,0,0,.62)');gr.addColorStop(.55,'rgba(0,0,0,.36)');gr.addColorStop(1,'rgba(0,0,0,0)');g.fillStyle=gr;g.fillRect(0,0,S,S);return c;
}
function makeToken(num,side,front){
  const S=128,c=cvs(S,S),g=c.getContext('2d');g.translate(64,64);
  const main=side==='ally'?'#6ee8f7':'#ff8d6a',deep=side==='ally'?'#0d3944':'#4a1c1c',halo=side==='ally'?'rgba(110,232,247,':'rgba(255,141,106,';
  // soft halo
  const gr=g.createRadialGradient(0,0,8,0,0,64);gr.addColorStop(0,halo+'.45)');gr.addColorStop(.72,halo+'.12)');gr.addColorStop(1,halo+'0)');g.fillStyle=gr;g.fillRect(-64,-64,128,128);
  g.beginPath();g.arc(0,0,front?37:31,0,TAU);g.fillStyle=deep;g.fill();g.lineWidth=front?6:4;g.strokeStyle=main;g.shadowColor=main;g.shadowBlur=10;g.stroke();
  if(front){g.shadowColor='#fff2c8';g.shadowBlur=8;g.beginPath();g.arc(0,0,46,0,TAU);g.lineWidth=2.6;g.strokeStyle='#fff2c8';g.stroke();}
  g.shadowBlur=0;g.fillStyle='#fff8e8';g.font='700 '+(front?40:32)+'px Georgia, serif';g.textAlign='center';g.textBaseline='middle';g.fillText(String(num),0,2);
  return c;
}
function makeArenaFloorTex(){return makeStoneFloor();}

/* ---------------------------------- appearance / pixel figure (inlined from src/appearance.js & ui/battle_figures.js) ---------------------------------- */
const PALETTE={黑:'323249',白:'f6f4ea',银:'c0d2eb',灰:'8b93a8',红:'d64545',赤:'d64545',橙:'ee8732',金:'edbe55',黄:'efd46f',蓝:'5073bf',青:'40bab6',绿:'53a46e',紫:'9569cd',粉:'ea90b2',棕:'905837',褐:'704534'};
function colorOf(v){const s=String(v||'').trim();if(/^#?[0-9a-f]{6}$/i.test(s))return s.replace('#','');const ch=s.match(/[黑白银灰红赤橙金黄蓝青绿紫粉棕褐]/)?.[0];return PALETTE[ch]||'';}
function appearanceOf(u={}){
  const a=u.appearance||u.visual||u.外观||u.外貌||u.外貌特征||{};
  const text=[typeof a==='string'?a:a.描述,u.外貌,u.外貌特征,u.特征,u.外观描述,u.外表,u.种族,u.race,u.species,u.name].filter(x=>typeof x==='string').join(' ').slice(0,800);
  const type=a.type||a.体型||a.类型||a.种族||text;
  const hair=a.hair||a.hairColor||a.发色||u.hair||u.hairColor||u.发色||text.match(/(.)色?(?:长|短|卷)?[发髮]/)?.[1];
  const coat=a.coat||a.outfitColor||a.服色||a.服装主色||u.coat||u.服色||text.match(/(.)色?(?:长|短)?[袍衣甲裙]/)?.[1];
  const style=a.style||a.hairStyle||a.发型||u.style||u.hairStyle||u.发型||text;
  const weapon=a.weapon||a.武器||u.weapon||u.武器||text;
  return {type:/skeleton|骨|骷髅|尸|亡灵/.test(type)?'skeleton':/wolf|狼|犬|狐|兽|虎|豹/.test(type)?'wolf':/human|人形/.test(type)?'human':'',
    hair:colorOf(hair),coat:colorOf(coat),style:/pony|马尾/.test(style)?'pony':/long|长发/.test(style)?'long':/short|短发/.test(style)?'short':'',
    weapon:/sword|剑|刀/.test(weapon)?'sword':/staff|杖/.test(weapon)?'staff':/none|徒手|空手/.test(weapon)?'none':''};
}
function makeFigure(f,manual={}){
  const look={...appearanceOf(f),...manual};
  const wolf=look.type==='wolf',ally=!wolf&&look.type!=='skeleton';
  const cv=cvs(32,ally?30:22);
  const hash=Array.from(String(f.name||f.id)).reduce((a,c)=>(a*31+c.codePointAt(0))>>>0,0);
  const i=9+hash%6;
  const art={
    hair:`
         ooo
      ooohhhooo
     ohhHHHHhhho
    ohHHWWWHHHhho
   ohHWWWHHHHHHHho
   ohWHHHHHHHHhHho
  ohHHhHHHHhHHhhhoo
  ohHhhHhHHhhHhhsho
  oshhhHhhHhhhhhso
   oshhhhhhhshhso
   oshsshshhshsso
    ososshssosso
    oo oshso oso
        oso   o`,
    robe:`
      ooooooooo
    ooGGgggggGGoo
   oGgCgggggggCgGo
  oGgCggcccccggCgGo
  ogCgcbbGGGbbcgCgo
  oggcbBGGWGGBbcggo
  obccbBBbGbBBbccbo
  oGgbBBbbGbbBBbgGo
  oYobBbbGGGbbBboYo
   obBbbGbGbGbbBbo
  obBbbGbbbbbGbbBbo
  obbbGbbbGbbbGbbbo
 obbbGbbbgGgbbbGbbbo
 oGGGggGGGbGGGggGGGo
 ooobbbbooooobbbooo
    oYYo     oYYo
    oooo     oooo`,
    staff:`
   G
  GWo
 GWHHo
 oHHho
oGssoGo
 oGGGo
  oGo
   Y
  GYG
   Y
   Y
   Y
   Y
  oGo
   Y
   Y
   Y
   Y
   G
   Y`,
    bone:`
       ooooooo
     ooWWWWWWWo
    oWWWWWWWWHHo
    oWWHWWWWHHho
    oHoooHoooHho
    ohoroHorohso
     oHHoWoHHho
      ohWHWHho
    oogoooooogoo
   oHggGsssssGggHo
   ogcboWHHWHobcgo
   obboohHHhoobbbo
   oHooWHooHWo oHo
   ohoohHHHHho oho
   oWoobGGGGbo oWo
  oGGGobbgcbbbo oo
    oobcgccgcbo
      oHo  oHo
      oho  oho
     oHHo  oHHo
     oooo  oooo`,
    wolf:`
     o         o
     oo       oo
     oHo oooooho
     ohHohHHHhso
     ohhhHHHhhso       oo
    ohshhHHHhhsho    oohHo
    ohsoohHhoosho  oohHhoo
   oHhsorhHhroshhoohHhhso
   ohhHhHWWWHhhhHHhhhsso
  ohhHHHWoWoWHHHhhhssso
   ohhHhHoooHhhhshhsoo
    ohhHHHWHHhhsshho
    oshhHHHHhhssosho
    ohooshhhsoo  oho
   ohho ohso ohhoohho
   oWWo oHHo oHHo oHo
   oooo oooo oooo ooo`};
  const hero={hair:['fff7ef','d9f4ff','91b4dd','54608e'],coat:['50dfd0','238486','194361'],staff:true};
  const variant=i-9;
  const [W,H,h,s]=ally?[hero.hair,['ffbc80','fa6143','bc3141','721f39'],['fffce1','ffe9a5','ddaa67','9f6750'],['a795ef','7464ba','493979','251e48'],['dbfbef','7bd5c7','338689','21555b'],['ffd4eb','ef90af','bf526c','883654']][variant]:wolf?['ecfbff','a5caec','506a99','293252']:['fff7d9','e2dac3','aa9d9a','636079'];
  const [C,g,c]=([hero.coat,["ffae51","e64a42","832645"],["fffcea","ecd6a1","7498bc"],["d39bed","9157bb","402973"],["99ffdc","348580","284157"],["ffeaae","e38673","803651"]][variant]||hero.coat);
  const colors={W,H,h,s,C,g,c,o:'100f21',b:'202039',B:'353755',G:'ffc777',Y:'a86b44',r:'ff512f'};
  function tint(rgb,k){return rgb.match(/../g).map(x=>Math.round(k<1?parseInt(x,16)*k:parseInt(x,16)+(255-parseInt(x,16))*(k-1)).toString(16).padStart(2,'0')).join('');}
  if(look.hair)['W','H','h','s'].forEach((v,j)=>colors[v]=tint(look.hair,[1.65,1,.72,.43][j]));
  if(look.coat)['C','g','c'].forEach((v,j)=>colors[v]=tint(look.coat,[1.5,1,.55][j]));
  const style=look.style||(variant===1?'pony':[2,5].includes(variant)?'long':'short');
  const weapon=look.weapon||(variant===1?'sword':'staff');
  const ctx=cv.getContext('2d');
  function paint(key,x,y){art[key].slice(1).split('\n').forEach((row,j)=>[...row].forEach((v,k)=>{if(colors[v]){ctx.fillStyle='#'+colors[v];ctx.fillRect(k+x,j+y,1,1);}}));}
  function paintSide(rows,x,y){art.temp='\n'+rows.join('\n');paint('temp',x,y);}
  if(ally){
    paint('robe',2,13);paint('hair',2,0);
    Object.assign(colors,{f:'ffcd97',l:'d4866a'});
    paintSide(['   ohhho','  ohhffo',' ohhfofo','ohshfffo','oshslffo',' ossooo','  o'],13,6);
    paintSide(['   oGGoo',' ooGggcco','ogggcccco','occcbooo',' obbo'],13,13);
    if(style!=='short')paintSide(['  oooo',' oHHhho','oHHhhoo','oHhhso','ohhso','ohhso','ohhhso',' ohhhso','  oshhso','   osso','    oo'],0,style==='pony'?2:7);
    if(weapon==='sword')paintSide(['    W','   WH','   WH','  WH','  WH','  WH',' WH',' WH','GGGG',' Y',' Y'],21,9);
    else if(weapon==='staff')paint('staff',21,7);
  }
  if(!ally&&wolf){paint('wolf',0,5);ctx.clearRect(0,5,18,10);paintSide(['       o    o','      oHo  oHo','     ohHHooHHho','    ohHHHhhHhho','   ohhHHHHhhhsho','  ohHsoohhhsshhhoo',' ohHhorohhhHHhhhho','oHHHHhHHHHHhhhhshh','ooWWWHHHHhhHhhhshh','  oooohHHHHHhhshhh'],0,5);}
  else if(!ally){paint('bone',5,1);paintSide(['ooHWWWW','oHHoooH','oHhoroH','oohHHHh'],9,4);paint('staff',3,2);}
  return cv;
}

/* ---------------------------------- GL state ---------------------------------- */
let meshProgReady=false;
let atlasTex=null, ringTex=null, floorTex=null, wallTex=null, innerTex=null, coreTex=null, glowTex=null, dotTex=null, shadowTex=null;
let groundTex=[], backRect=[];
let floorMesh,wallMesh,trimMesh,groundMesh,backdropMesh;
let shadowMesh=null;
let glQuad=null, glQuadSpr=null, glCircle=null, glFull=null;
let whiteTex=null;
const STATE={view:qs.get('view')==='top'?'top':'iso', skin:qs.has('skin')?Math.max(0,Math.min(3,+qs.get('skin')|0)):3, still:qs.has('still'), fixedT:qs.has('t')?+qs.get('t'):0};
if(qs.has('shot'))body.classList.add('shot');
body.classList.toggle('top-view',STATE.view==='top');

const camState={eye:[0,15.5,31.5],right:[1,0,0]};

/* ---------------------------------- unit art ---------------------------------- */
const UNITS=[];
function initUnits(){
  for(let i=0;i<19;i++){
    const enemy=i<9,pos=enemy?i:i-9,f=FORMATION[i],name=(enemy?ENEMY_NAMES:ALLY_NAMES)[pos];
    const look=appearanceOf({name});
    const human=!['wolf','skeleton'].includes(look.type);
    const cv=makeFigure({name,side:enemy?'enemy':'ally'});
    const tex=texImage(cv,{nearest:true});
    const u={idx:i,side:enemy?'enemy':'ally',pos,x:f[0],z:f[2],name,human,front:pos<3,
      tex,flip:((human&&enemy)||(!human&&!enemy))?1:0,
      w:(cv.height===22?1.95:2.6)*cv.width/cv.height,h:cv.height===22?1.95:2.6,
      tokenTex:texImage(makeToken(pos+1,enemy?'enemy':'ally',pos<3),{}),
      num:pos+1};
    UNITS.push(u);
  }
}

/* ---------------------------------- setup ---------------------------------- */
function loadImage(src){return new Promise((res,rej)=>{const im=new Image();im.onload=()=>res(im);im.onerror=rej;im.src=src;});}
function b64(id){return document.getElementById(id).textContent.trim();}

async function init(){
  meshProg=makeProgram(MESH_VS,MESH_FS);skyProg=makeProgram(SKY_VS,SKY_FS);circleProg=makeProgram(CIRCLE_VS,CIRCLE_FS);
  quadProg=makeProgram(QUAD_VS,QUAD_FS);spriteProg=makeProgram(SPRITE_VS,SPRITE_FS);

  const [placesImg,ringImg]=await Promise.all([loadImage('data:image/webp;base64,'+b64('tex-places')),loadImage('data:image/webp;base64,'+b64('tex-ring'))]);

  // atlas → 2048×1024 POT so it can be mipmapped; keep the original pixel positions (draw at 0,0).
  const ac=cvs(2048,1024);ac.getContext('2d').drawImage(placesImg,0,0);
  atlasTex=texImage(ac,{mip:true});
  // ring → 1024×1024 POT
  const rc=cvs(1024,1024);rc.getContext('2d').drawImage(ringImg,0,0,1024,1024);
  ringTex=texImage(rc,{mip:true});

  floorTex=texImage(makeStoneFloor(),{mip:true});
  wallTex=texImage(makeAshlar(),{repeat:true,mip:true});
  innerTex=texImage(makeInnerGlyph(),{mip:true});
  coreTex=texImage(makeCore(),{mip:true});
  glowTex=texImage(makeRadial('rgba(190,230,255,.85)','rgba(60,140,255,0)', 'rgba(120,200,255,.35)'),{});
  dotTex=texImage(makeRadial('rgba(255,240,200,1)','rgba(255,200,120,0)'),{});
  shadowTex=texImage(makeShadow(),{});
  whiteTex=texImage(cvs(2,2),{nearest:true});
  // skin ground textures
  groundTex=SKINS.map(s=>{
    const cv=cvs(512,512),g=cv.getContext('2d');
    g.drawImage(placesImg,s.qx+8,s.qy+s.cut+2,752,512-s.cut-8,0,0,512,512);
    g.fillStyle='rgba(6,10,20,.20)';g.fillRect(0,0,512,512);
    return texImage(cv,{repeat:true,mip:true});
  });
  backRect=SKINS.map(s=>[ (s.qx+3)/2048, 1-(s.qy+s.cut)/1024, 762/2048, (s.cut-3)/1024 ]);

  // ---- static geometry ----
  const fl=newMesh();
  disc(fl,0,FLOOR_R,144);
  annulus(fl,0.55,FLOOR_R,ARENA_R+0.02,144);
  annulus(fl,-0.08,ARENA_R+0.02,STEP_R,144);
  floorMesh=buildMesh(fl);

  const wm=newMesh();
  wall(wm,ARENA_R+0.02,-0.08,0.55,true,160,20,.42);       // curb outer face
  wall(wm,FLOOR_R,0,0.55,false,160,20,.42);                // curb inner face
  wall(wm,STEP_R,-0.55,-0.08,true,160,22,.42);             // lower step face
  // eight weathered pillars around the arena (on the outer ground)
  const pillars=[[18,56,124,162,198,236,304,342],[4.6,2.2,5.2,1.7,4.2,2.6,4.9,1.9]];
  for(let k=0;k<8;k++){
    const a=pillars[0][k]*DEG,h=pillars[1][k],r=18.5,px=Math.cos(a)*r,pz=Math.sin(a)*r,yb=-0.55;
    box(wm,px,yb+0.25,pz,1.25,.5,1.25,.38);
    cylinder(wm,px,pz,yb+0.5,yb+0.5+h,.43,.345,14,2,.42);
    if(h>3.2)box(wm,px,yb+0.5+h+.15,pz,1.08,.3,1.08,.38);
  }
  wallMesh=buildMesh(wm);

  const tm=newMesh();
  annulus(tm,0.012,7.22,7.44,144);
  annulus(tm,0.012,11.28,11.46,144);
  annulus(tm,0.012,14.20,14.36,144);
  trimMesh=buildMesh(tm);

  const gm=newMesh();groundQuad(gm,95,-0.55,9.0);groundMesh=buildMesh(gm);
  const bm=newMesh();backdropArc(bm,46,-Math.PI/2-1.18,-Math.PI/2+1.18,-1.0,25.5,72);backdropMesh=buildMesh(bm);

  // quad buffers
  glQuad=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,glQuad);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-.5,-.5, .5,-.5, -.5,.5, .5,.5]),gl.STATIC_DRAW);
  glQuadSpr=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,glQuadSpr);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-.5,0, .5,0, -.5,1, .5,1]),gl.STATIC_DRAW);
  glFull=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,glFull);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1, 1,-1, -1,1, 1,1]),gl.STATIC_DRAW);
  glCircle=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,glCircle);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([
    -1,0,-1, 0,1,   1,0,-1, 1,1,   -1,0,1, 0,0,   1,0,1, 1,0
  ]),gl.STATIC_DRAW);

  initUnits();
  buildParticles();
  applyState();

  window.__arena={
    state:STATE,
    setView(v){STATE.view=v==='top'?'top':'iso';body.classList.toggle('top-view',STATE.view==='top');syncButtons();render(performance.now());},
    setSkin(i){STATE.skin=Math.max(0,Math.min(3,i|0));syncButtons();render(performance.now());},
    setStill(v){STATE.still=!!v;},
    setT(t){STATE.fixedT=+t||0;},
    render(){render(performance.now());},
    get ready(){return true;}
  };
  lastNow=performance.now();requestAnimationFrame(loop);
  document.documentElement.dataset.ready='1';
}

/* ---------------------------------- UI state / buttons ---------------------------------- */
function applyState(){
  body.classList.toggle('top-view',STATE.view==='top');
  syncButtons();
}
function syncButtons(){
  document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('on',b.dataset.view===STATE.view));
  document.querySelectorAll('[data-skin]').forEach(b=>b.classList.toggle('on',(+b.dataset.skin)===STATE.skin));
  const s=SKINS[STATE.skin];
  $('#skinName').textContent=s.name;
  $('#legendHint').textContent=STATE.view==='top'
    ? '俯视平面：上方 = 敌方 · 下方 = 我方　|　白圈数字 1–3 是两侧最前的锋线（可攻击目标）'
    : '同一张三维场地：换地点只换贴图、色调与远景，不重建场地和站位';
  document.title='三维战场 · 天穹法阵原型 · '+s.tag;
}
document.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>{STATE.view=b.dataset.view;body.classList.toggle('top-view',STATE.view==='top');syncButtons();}));
document.querySelectorAll('[data-skin]').forEach(b=>b.addEventListener('click',()=>{STATE.skin=+b.dataset.skin;syncButtons();}));

/* ---------------------------------- particles ---------------------------------- */
const PARTICLES=[];
function buildParticles(){
  for(let i=0;i<84;i++){
    PARTICLES.push({a:hash1(i*1.37)*TAU,r:1.0+hash1(i*2.11+3)*5.7,ph:hash1(i*3.71+9),sp:.035+hash1(i*5.3+1)*.075,
      h:.6+hash1(i*7.13+5)*5.8,size:.09+hash1(i*9.2+8)*.13,dir:hash1(i*4.4+2)<.4?-1:1,wob:hash1(i*6.6+4)});
  }
}

/* ---------------------------------- rendering ---------------------------------- */
const labelCanvas=$('#labels'),lg=labelCanvas.getContext('2d');
let cssW=0,cssH=0,glW=0,glH=0,dpr=1,lastNow=0;

function resize(){
  dpr=Math.min(window.devicePixelRatio||1,2);
  cssW=canvas.clientWidth;cssH=canvas.clientHeight;
  glW=Math.max(1,Math.round(cssW*dpr));glH=Math.max(1,Math.round(cssH*dpr));
  if(canvas.width!==glW||canvas.height!==glH){canvas.width=glW;canvas.height=glH;}
  if(labelCanvas.width!==glW||labelCanvas.height!==glH){labelCanvas.width=glW;labelCanvas.height=glH;}
}

function camera(vpW,vpH){
  const aspect=vpW/vpH;
  if(STATE.view==='top'){
    const base=21.8;let hx,hy;
    if(aspect>=1){hy=base;hx=base*aspect;}else{hx=base;hy=base/aspect;}
    const proj=m4ortho(-hx,hx,-hy,hy,0.1,200);
    const view=m4lookAt([0,80,0],[0,0,0],[0,0,-1]);
    return {vp:m4mul(proj,view),eye:[0,80,0],right:[1,0,0]};
  }
  const eye=[0,19.5,38.5],target=[0,0.2,0.6];
  const proj=m4perspective(39*DEG,aspect,0.1,260);
  const view=m4lookAt(eye,target,[0,1,0]);
  return {vp:m4mul(proj,view),eye,right:[view[0],view[4],view[8]]};
}

function drawSky(skin){
  gl.useProgram(skyProg.pr);gl.disable(gl.DEPTH_TEST);gl.depthMask(false);gl.disable(gl.BLEND);
  gl.bindBuffer(gl.ARRAY_BUFFER,glFull);gl.enableVertexAttribArray(skyProg.a.aPos);gl.vertexAttribPointer(skyProg.a.aPos,2,gl.FLOAT,false,0,0);
  gl.uniform3fv(skyProg.u.uTop,skin.skyTop);gl.uniform3fv(skyProg.u.uBot,skin.skyBot);gl.uniform3fv(skyProg.u.uGlow,skin.glow);gl.uniform1f(skyProg.u.uStars,skin.stars);
  gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
}

function drawMesh(mesh,o){
  const pr=meshProg;uni(pr,'uModel',o.model||m4id());
  gl.uniform1i(pr.u.uTex,0);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,o.useTex===0?whiteTex:o.tex);
  uni(pr,'uTint',o.tint||[1,1,1]);uni(pr,'uUvRect',o.uvRect||[0,0,1,1]);uni(pr,'uEmit',o.emit||0);uni(pr,'uAlpha',o.alpha==null?1:o.alpha);uni(pr,'uFogK',o.fogK==null?.00016:o.fogK);uni(pr,'uUseTex',o.useTex===0?0:1);
  bindMesh(pr,mesh);gl.drawElements(gl.TRIANGLES,mesh.n,gl.UNSIGNED_SHORT,0);
}

function bindQuadAttrib(prog,buf){gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.enableVertexAttribArray(prog.a.aQuad);gl.vertexAttribPointer(prog.a.aQuad,2,gl.FLOAT,false,0,0);}

function drawCircleLayer(prog,tex,R,y,angle,color,intensity){
  const model=m4mul(m4trans(0,y,0),m4mul(m4rotY(angle),m4scale(R,1,R)));
  uni(prog,'uModel',model);gl.uniform1i(prog.u.uTex,0);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex);
  uni(prog,'uColor',color);uni(prog,'uIntensity',intensity);
  gl.bindBuffer(gl.ARRAY_BUFFER,glCircle);
  gl.enableVertexAttribArray(prog.a.aPos);gl.vertexAttribPointer(prog.a.aPos,3,gl.FLOAT,false,20,0);
  gl.enableVertexAttribArray(prog.a.aUV);gl.vertexAttribPointer(prog.a.aUV,2,gl.FLOAT,false,20,12);
  gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
}

function drawParticles(t,cam,skin){
  const pr=spriteProg;
  gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE);gl.depthMask(false);gl.enable(gl.DEPTH_TEST);
  gl.useProgram(pr.pr);gl.uniformMatrix4fv(pr.u.uVP,false,cam.vp);
  bindQuadAttrib(pr,glQuadSpr);
  gl.uniform1i(pr.u.uTex,0);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,dotTex);
  uni(pr,'uRight',cam.right);uni(pr,'uFlip',0);uni(pr,'uColor',[skin.dust[0],skin.dust[1],skin.dust[2],1]);
  for(const p of PARTICLES){
    const u=(p.ph+t*p.sp)%1,a=p.a+t*.10*p.dir+p.wob*Math.sin(t*.4+p.ph*8)*.12;
    const r=p.r+Math.sin(t*.5+p.ph*11)*.25,x=Math.cos(a)*r,z=Math.sin(a)*r,y=.15+u*p.h;
    const fade=Math.sin(Math.PI*Math.min(1,u*1.06));
    const s=p.size*(.7+.6*u);
    uni(pr,'uPos',[x,y,z]);uni(pr,'uSize',[s,s]);uni(pr,'uAlpha',fade*.62);
    gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
  }
}

function drawUnitShadows(cam,size,alpha){
  gl.useProgram(quadProg.pr);gl.uniformMatrix4fv(quadProg.u.uVP,false,cam.vp);
  bindQuadAttrib(quadProg,glQuad);
  gl.uniform1i(quadProg.u.uTex,0);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,shadowTex);
  uni(quadProg,'uColor',[1,1,1,1]);uni(quadProg,'uAlpha',alpha);
  for(const u of UNITS){
    const model=m4mul(m4trans(u.x,.022,u.z),m4scale(size,1,size));
    uni(quadProg,'uModel',model);gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
  }
}

function drawSprites(cam){
  gl.enable(gl.DEPTH_TEST);gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);
  drawUnitShadows(cam,2.45,.55);
  const pr=spriteProg;gl.useProgram(pr.pr);gl.uniformMatrix4fv(pr.u.uVP,false,cam.vp);
  bindQuadAttrib(pr,glQuadSpr);gl.uniform1i(pr.u.uTex,0);gl.activeTexture(gl.TEXTURE0);
  uni(pr,'uRight',cam.right);uni(pr,'uColor',[1,1,1,1]);uni(pr,'uAlpha',1);
  const order=[...UNITS].sort((a,b)=>((b.x-cam.eye[0])**2+(b.z-cam.eye[2])**2)-((a.x-cam.eye[0])**2+(a.z-cam.eye[2])**2));
  for(const u of order){
    gl.bindTexture(gl.TEXTURE_2D,u.tex);
    uni(pr,'uPos',[u.x,0,u.z]);uni(pr,'uSize',[u.w,u.h]);uni(pr,'uFlip',u.flip);
    gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
  }
  gl.depthMask(true);
}

function drawTokens(cam){
  gl.enable(gl.DEPTH_TEST);gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);
  drawUnitShadows(cam,2.15,.45);
  const pr=quadProg;gl.useProgram(pr.pr);gl.uniformMatrix4fv(pr.u.uVP,false,cam.vp);
  bindQuadAttrib(pr,glQuad);gl.uniform1i(pr.u.uTex,0);gl.activeTexture(gl.TEXTURE0);
  uni(pr,'uColor',[1,1,1,1]);uni(pr,'uAlpha',1);
  for(const u of UNITS){
    gl.bindTexture(gl.TEXTURE_2D,u.tokenTex);
    const s=u.front?2.12:1.82;
    uni(pr,'uModel',m4mul(m4trans(u.x,.075,u.z),m4scale(s,1,s)));
    gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
  }
  gl.depthMask(true);
}

function toScreen(vp,x,y,z,cw,ch){
  const cx=vp[0]*x+vp[4]*y+vp[8]*z+vp[12],cy=vp[1]*x+vp[5]*y+vp[9]*z+vp[13],cw4=vp[3]*x+vp[7]*y+vp[11]*z+vp[15];
  if(cw4<=0.0001)return null;
  return [(cx/cw4*.5+.5)*cw,(1-(cy/cw4*.5+.5))*ch];
}
function drawOverlay(cam,skin){
  lg.setTransform(dpr,0,0,dpr,0,0);lg.clearRect(0,0,cssW,cssH);
  if(STATE.view!=='iso'){return;}
  // vanguard name tags only (three per side); everything else keeps the scene quiet
  for(const u of UNITS){
    if(!u.front)continue;
    const p=toScreen(cam.vp,u.x,u.h+.55,u.z,cssW,cssH);if(!p)continue;
    const txt=u.name;
    lg.font='600 12.5px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
    const tw=lg.measureText(txt).width,x=p[0]-tw/2-8,y=p[1]-9;
    lg.fillStyle='rgba(6,9,17,.74)';lg.beginPath();lg.roundRect(x,y,tw+16,24,12);lg.fill();
    lg.strokeStyle=u.side==='ally'?'rgba(120,240,255,.55)':'rgba(255,160,125,.55)';lg.lineWidth=1;lg.stroke();
    lg.fillStyle=u.side==='ally'?'#a8f6ff':'#ffd0ba';lg.textAlign='center';lg.textBaseline='middle';lg.fillText(txt,p[0],y+12.5);
  }
}

function render(now){
  if(!meshProgReady)return;
  resize();
  const t=STATE.still?STATE.fixedT:((now-lastNow)/1000);
  if(!STATE.still)lastNow=now;
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,glW,glH);
  gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);gl.depthMask(true);gl.clearColor(.02,.03,.05,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  const cam=camera(cssW,cssH),skin=SKINS[STATE.skin];
  drawSky(skin);
  gl.enable(gl.DEPTH_TEST);gl.depthMask(true);gl.disable(gl.BLEND);gl.depthFunc(gl.LEQUAL);
  use(meshProg,cam.vp);
  uni(meshProg,'uCam',cam.eye);uni(meshProg,'uFogColor',skin.fog);uni(meshProg,'uLightDir',vnorm([-.45,.85,.5]));
  if(STATE.view==='iso'){
    drawMesh(backdropMesh,{tex:atlasTex,uvRect:backRect[STATE.skin],tint:[.78,.82,.95],emit:.78,fogK:0,useTex:1});
  }
  drawMesh(groundMesh,{tex:groundTex[STATE.skin],tint:skin.groundTint,emit:.05,fogK:skin.fogK*1.15,useTex:1});
  drawMesh(floorMesh,{tex:floorTex,tint:skin.stone,emit:.04,fogK:skin.fogK,useTex:1});
  drawMesh(wallMesh,{tex:wallTex,tint:[skin.stone[0]*.94,skin.stone[1]*.94,skin.stone[2]*.97],emit:.04,fogK:skin.fogK*.9,useTex:1});
  drawMesh(trimMesh,{useTex:0,tint:[.74,.58,.32],emit:.12,fogK:skin.fogK});
  // rotating magic circle (additive)
  gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE);gl.depthMask(false);
  use(circleProg,cam.vp);
  const pulse=.5+.5*Math.sin(t*TAU/8);
  const ac=skin.accent;
  drawCircleLayer(circleProg,glowTex,9.4,.016,0,[ac[0]*.8,ac[1]*.86,ac[2],1],.26+.10*pulse);
  drawCircleLayer(circleProg,innerTex,4.5,.031,-t*.32,[1,.96,.86,.96],.95);
  drawCircleLayer(circleProg,ringTex,MAGIC_R,.027,t*.20,[1,.97,.90,1],1.0);
  drawCircleLayer(circleProg,coreTex,1.62,.036,t*.12,[1,.93,.78,1],.78+.22*pulse);
  if(STATE.view==='iso')drawParticles(t,cam,skin);
  gl.disable(gl.BLEND);gl.depthMask(true);gl.enable(gl.DEPTH_TEST);
  if(STATE.view==='top')drawTokens(cam);else drawSprites(cam);
  drawOverlay(cam,skin);
}

function loop(now){
  render(now);
  requestAnimationFrame(loop);
}

/* ---------------------------------- boot ---------------------------------- */
init().then(()=>{meshProgReady=true;lastNow=performance.now();}).catch(e=>{
  console.error(e);
  document.documentElement.dataset.error=String(e&&e.message||e);
  body.insertAdjacentHTML('beforeend','<div style="position:fixed;left:12px;bottom:12px;color:#fbb;font:12px monospace;z-index:99">'+(e&&e.message||e)+'</div>');
});
