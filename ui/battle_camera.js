// Shared ground plane. The camera pans and zooms; screen dimensions never move a unit.
const {sin,cos,atan2}=Math;
const DEG=Math.PI/180, axis=[.82,0,-Math.sqrt(1-.82*.82)], normal=[-axis[2],0,axis[0]];
const enemy=[[8.8,-3.05],[10.1,0],[8.8,3.05],[14.1,-4.05],[14.45,3.75],[15.8,0],[17.6,-4],[18.3,3.8],[19.6,.5]];
const ally=[[8.8,-2.8],[10.1,0],[8.8,2.8],[12.5,-2.7],[12.9,2.5],[14.6,-.2],[15.4,-3],[15.8,2.9],[17.2,.7],[18.3,-1.9]];
const ground=(sign,[distance,wing])=>axis.map((x,i)=>(sign*distance*x+wing*normal[i])*.72);
export const formation=[...enemy.map(p=>ground(1,p)),...ally.map(p=>ground(-1,p))];
export const formationTall=formation;
const clamp=(x,l,h)=>Math.max(l,Math.min(h,x));
export const arc=a=>atan2(sin(a),cos(a));

function normalized([X,Y,Z],pose){
  const {yaw,pitch,distance}=pose,c=cos(yaw),s=sin(yaw);
  const x=c*X-s*Z,z=s*X+c*Z;
  const depth=Math.max(1,distance-cos(pitch)*z-sin(pitch)*Y);
  return {x:x/depth,y:(sin(pitch)*z-cos(pitch)*Y)/depth,scale:1/depth,depth};
}
export function lens(w,h,pose){
  const f=pose.focal*w;
  return point=>{
    const p=normalized(point,pose);
    return {x:w*(.5+pose.pan)+f*p.x,y:h*(.5+pose.lift)+f*p.y,depth:p.depth,scale:f*p.scale};
  };
}
export function spriteSize(w,h,p){return p.scale*1.22;}

const wideBg={f:480,camY:.6,islD:18,towerU:20,towerUStep:-1.03,towerD0:43,towerDStep:-5.1,span:34};
const tallBg={f:288,camY:.2,islD:18,towerU:6,towerUStep:1.5,towerD0:44,towerDStep:-4,span:11};
export function stageFor(w,h){
  const portrait=w<600&&h>w*.70;
  const stage={id:portrait?'tall':'wide',W:w,H:h,form:formation,ring:1.30,
    pose:{yaw:(portrait?-36:4)*DEG,pitch:.40,distance:37.44,focal:1,pan:0,lift:0},
    sky:{dy:h*(portrait?.12:.176)},heavens:{tilt:.24,at:.099},
    bg:portrait?tallBg:wideBg};
  stage.pose=rigShot(stage,formation[9],formation.slice(0,3));
  return stage;
}
export const STAGE_WIDE=stageFor(1372,352),STAGE_TALL=stageFor(351,411);
export function fitStage(stage,w,h){
  const s=Math.min(w/stage.W,h/stage.H);
  return {s,offX:(w-stage.W*s)/2,offY:(h-stage.H*s)/2};
}

function bounds(points,pose){
  const p=points.map(v=>normalized(v,pose));
  return {left:Math.min(...p.map(v=>v.x-.88*v.scale)),right:Math.max(...p.map(v=>v.x+.88*v.scale)),
    top:Math.min(...p.map(v=>v.y-1.82*v.scale)),bottom:Math.max(...p.map(v=>v.y+.42*v.scale))};
}
export function rigShot(stage,actor,targets=[],options={}){
  const {W:w,H:h}=stage,base=stage.pose,portrait=stage.id==='tall';
  const all=options.all?.length?options.all:formation;
  const required=portrait&&!options.overview?[actor,...targets]:all;
  const b=bounds(required,base);
  const fit=r=>Math.min((w-(portrait?26:38))/(r.right-r.left),(h*.75-14)/(r.bottom-r.top));
  const reference=portrait?Math.min(...formation.map((p,i)=>fit(bounds([p,...(i<9?formation.slice(9,12):formation.slice(0,3))],base)))):fit(b);
  const f=Math.min(reference*1.04,fit(b));
  const minX=12-f*b.left,maxX=w-12-f*b.right;
  const minY=h*.15+8-f*b.top,maxY=h*.96-f*b.bottom;
  const cx=(b.left+b.right)/2,cy=(b.top+b.bottom)/2,a=normalized(actor,base);
  const enemy=options.enemy??actor[0]>0;
  const ox=portrait&&!options.overview?(enemy?minX:maxX):w*.5-f*cx;
  const oy=h*(portrait?.49:.55)-f*cy;
  return {...base,focal:f/w,
    pan:(clamp(ox+clamp((cx-a.x)*f*.035,-w*.016,w*.016),minX,maxX)-w*.5)/w,
    lift:(clamp(oy,minY,maxY)-h*.5)/h};
}

// Analytic critically damped motion keeps velocity continuous after retargeting.
export function followPose(pose,goal,velocity,seconds){
  const omega=9,decay=Math.exp(-omega*seconds);
  let moving=false;
  const next={};
  for(const key of Object.keys(goal)){
    const error=pose[key]-goal[key],v=velocity[key]||0;
    const slope=v+omega*error;
    const offset=(error+slope*seconds)*decay;
    const speed=(v-omega*slope*seconds)*decay;
    const settled=Math.abs(offset)<.0005&&Math.abs(speed)<.003;
    next[key]=settled?goal[key]:goal[key]+offset;
    velocity[key]=settled?0:speed;
    if(!settled)moving=true;
  }
  return {pose:next,moving};
}
