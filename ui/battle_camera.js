// Ground coordinates shared by all viewport sizes. The first three on each
// side guard the middle. The reserves stand in loose groups on the flanks.
export const formation=[
 [-4.25,0,-10.5],[.25,0,-8.85],[4.1,0,-11.25],
 [8.3,0,-8.5],[11.8,0,-5.4],[12.9,0,-9.3],
 [-8.5,0,-9.2],[-12.3,0,-5.7],[-11.3,0,-10.9],
 [-4.2,0,10.6],[-.4,0,8.3],[4.3,0,11.7],
 [8.2,0,8.4],[11.4,0,5.7],[12.8,0,9.4],
 [-8.4,0,8.9],[-11.6,0,5.1],[-13,0,8.6],[-7.4,0,13.3]
];
const clamp=(x,l,h)=>Math.max(l,Math.min(h,x));
const {sin,cos,atan,atan2,hypot}=Math;
export const arc=a=>atan2(sin(a),cos(a));

// A pinhole camera with a level horizon. World +Y is up, the lens looks
// down -Z at zero yaw. Clipping is done by the viewport, never by clamping units.
export function lens(w,h,pose){
 const {x,z,height,yaw,pitch,focal}=pose;
 const c=cos(yaw),s=sin(yaw),cp=cos(pitch),sp=sin(pitch),f=focal*w;
 return ([X,Y,Z])=>{
   const lateral=(X-x)*c+(Z-z)*s,forward=(X-x)*s-(Z-z)*c,down=height-Y;
   const depth=forward*cp+down*sp,scale=f/Math.max(1,depth);
   return {x:w*.5+lateral*scale,y:h*.5+(down*cp-forward*sp)*scale,depth,scale};
 };
}
export function spriteSize(w,h,p){
 return Math.min(h*.27,Math.max(Math.min(24,w*.067),p.scale*1.53));
}
function center(list){
 return list.reduce(([x,_,z],p)=>[x+p[0]/list.length,0,z+p[2]/list.length],[0,0,0]);
}
function poseAt(pivot,d,yaw,offset,height,pitch,focal){
 return {x:pivot[0]-sin(yaw)*d+cos(yaw)*offset,
         z:pivot[2]+cos(yaw)*d+sin(yaw)*offset,height,pitch,yaw,focal};
}

// Evaluate real projected positions to avoid aiming through a nearby unit.
// The rest of the formation never determines how far the camera pulls back.
function cost(w,h,pose,required,others){
 const project=lens(w,h,pose);
 let penalty=0;
 const seen=others.map(project);
 for(const point of required){
   const p=project(point),size=spriteSize(w,h,p);
   const overflow=Math.max(0,size*.6+6-p.x,p.x+size*.6+6-w,size+22-p.y,p.y+18-h);
   penalty+=500*(overflow/w)**2;
   for(const b of seen){
     if(b.depth<1)continue;
     const r=spriteSize(w,h,b),span=(size+r)*.5;
     const distance=hypot(p.x-b.x,(p.y-size*.46-b.y+r*.46)*.8);
     penalty+=Math.max(0,1-distance/span)**2*(required.some(t=>t===b.source)?8:1);
   }
   seen.push({...p,source:point});
 }
 return penalty;
}
export function frameShot(w,h,actor,targets,points,enemy=false,support=false){
 const sign=enemy?-1:1;
 const required=[actor,...targets.filter(p=>p!==actor)];
 const others=points.filter(p=>!required.includes(p));
 const focal=clamp(1.52*h/w,.96,1.62);
 const pitch=atan(.245*h/(w*focal));
 const aim=center(targets.length?targets:[actor]);
 const dx=aim[0]-actor[0],dz=aim[2]-actor[2],length=hypot(dx,dz);
 let best,score=Infinity;
 function consider(p,bias){
   const v=cost(w,h,p,required,others)+bias;
   if(v<score){score=v;best=p}
 }
 if(support&&required.length>1){
   const pivot=center(required);
   const radius=Math.max(...required.map(p=>hypot(p[0]-pivot[0],p[2]-pivot[2])));
   for(const turn of [0,.36,-.36,.75,-.75,1.15,-1.15]){
     for(const factor of [1,1.3,1.65]){
       const d=Math.max(8,radius*focal*1.8)*factor;
       consider(poseAt(pivot,d,(enemy?Math.PI:0)+turn,0,d*.35*h/(w*focal),pitch,focal),.04*turn**2+.12*(factor-1));
     }
   }
 }else{
   const heading=length?atan2(dx,-dz):enemy?Math.PI:0;
   for(const near of [.255,.19,.31])for(const far of [.16,.1,.215,.035,-.055]){
     for(const factor of [1,1.14,1.32]){
       const d=Math.max(8.3,6.55*focal)*factor;
       const yaw=heading-sign*atan((far*(length+d)+near*d)/(focal*Math.max(1,length)));
       const pose=poseAt(actor,d,yaw,sign*near*d/focal,d*.55*h/(w*focal),pitch,focal);
       consider(pose,2*(near-.255)**2+2*(far-.16)**2+.18*(factor-1));
     }
   }
 }
 return best;
}
