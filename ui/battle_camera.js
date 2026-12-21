// HD-2D battlefield rig.
// The arena is one shared ground plane (world X/Z, +Y up). Both sides stand on
// it in depth order, so the three targetable front slots really are the three
// front slots. All combatants share this ground; only the scenery skin changes.

// Two sides mirror each other across z=0. Within a side: three vanguard slots
// first, then two flanked supports, then the rear rank. Every reserve stands
// behind every vanguard slot, so "front row" is a spatial fact, not a label.
export const formation=[
  [-2.4,0,-6.5],[0.1,0,-6.0],[2.6,0,-6.6],
  [-5.0,0,-9.3],[4.8,0,-9.5],
  [-7.4,0,-11.4],[-3.3,0,-10.3],[3.0,0,-10.5],[7.2,0,-11.2],
  [-2.4,0,6.5],[0.1,0,6.0],[2.6,0,6.6],
  [-5.0,0,9.3],[4.8,0,9.5],
  [-7.4,0,11.4],[-3.3,0,10.3],[3.0,0,10.5],[7.2,0,11.2],[0,0,12.6]
];
const clamp=(x,l,h)=>Math.max(l,Math.min(h,x));
const {sin,cos,atan2,hypot}=Math;
export const arc=a=>atan2(sin(a),cos(a));
const DEG=Math.PI/180;

// Pinhole camera with a level horizon. World +Y is up; yaw=0 looks down -Z.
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
const targetFloor=h=>Math.max(26,Math.min(42,h*.096));
const actorFloor=h=>clamp(h*.19,46,84);

// Fixed pixel focal lengths, not a function of distance. Bigger values give a
// longer lens (larger sprites, flatter depth); the solver picks what fits.
const focalSet=ratio=>[.80,.92,1.04,1.16].map(k=>Math.round(700*k*ratio));

// Put the actor at screen anchor (ax, ay) at a chosen pixel height, at a chosen
// pitch, looking along baseYaw + dyaw. Solved in closed form from the lens.
function poseFor(w,h,actor,tc,enemy,{pit,F,ax,ay,sA,dyaw}){
  const dx=tc[0]-actor[0],dz=tc[2]-actor[2];
  const base=hypot(dx,dz)<1e-6?(enemy?Math.PI:0):atan2(dx,-dz);
  const yaw=arc(base+dyaw*DEG);
  const cp=cos(pit*DEG),sp=sin(pit*DEG);
  const D=1.53*F/sA;
  const K=(ay-.5)*h*D/F;
  const d=D*cp-K*sp, camH=D*sp+K*cp;
  if(d<2.5||camH<1.5)return null;
  const axx=enemy?1-ax:ax;
  const offset=(w/2-axx*w)*D/F;
  const f=[sin(yaw),-cos(yaw)], r=[cos(yaw),sin(yaw)];
  return {x:actor[0]-f[0]*d+r[0]*offset,z:actor[2]-f[1]*d+r[1]*offset,height:camH,yaw,pitch:pit*DEG,focal:F/w};
}

// Normal shots: an elevated three-quarter over-the-shoulder camera on the
// acting side. The actor anchors the near bottom third; the opposing front
// line sits in the upper half, spread across the window. Teammates that fall in
// frame stay in the world (purely by projection) but carry no spotlight.
function frameNormal(w,h,actor,targets,points,enemy){
  const pts=targets.length?targets:[actor];
  const tc=center(pts);
  const minT=targetFloor(h),minA=actorFloor(h);
  const anchors=[.24,.32,.40,.48];
  const sAs=[Math.min(120,Math.max(58,h*.215)),Math.min(120,Math.max(66,h*.245)),Math.min(120,Math.max(72,h*.27))];
  const dyaws=[-24,-16,-8,-3,0,3,8,16,24];
  let best=null,bestCost=Infinity;
  for(const pit of [20,24]) for(const ratio of [1,1.12]) for(const F of focalSet(ratio))
  for(const ax of anchors) for(const ay of [.80,.86,.92]) for(const sA of sAs) for(const dyaw of dyaws){
    const pose=poseFor(w,h,actor,tc,enemy,{pit,F,ax,ay,sA,dyaw});
    if(!pose)continue;
    const pj=lens(w,h,pose);
    const req=[actor,...targets.filter(p=>p!==actor)].map(p=>{const r=pj(p);return {...r,size:spriteSize(w,h,r),p}});
    const a=req[0],ts=req.slice(1);
    let bad=false;
    for(const q of req){
      if(!(q.depth>1.5 && q.x-q.size*.5>=0 && q.x+q.size*.5<=w && q.y>=q.size+18 && q.y<=h-11)){bad=true;break;}
    }
    if(bad)continue;
    if(a.size<minA||ts.some(t=>t.size<minT))continue;
    for(let i=0;i<ts.length;i++)for(let j=i+1;j<ts.length;j++){
      if(Math.abs(ts[i].x-ts[j].x)<(ts[i].size+ts[j].size)*.5 &&
         Math.abs((ts[i].y-ts[i].size*.5)-(ts[j].y-ts[j].size*.5))<(ts[i].size+ts[j].size)*.55)bad=true;
    }
    if(bad)continue;
    // Allies keep the left foreground, enemies the right foreground.
    if(enemy? a.x<w*.5 : a.x>w*.5)continue;
    const all=points.map(p=>{const r=pj(p);return {...r,size:spriteSize(w,h,r),p}});
    for(const q of req){
      for(const o of all){
        if(o.p===q.p)continue;
        if(o.depth>1 && o.depth<q.depth-.02 &&
           Math.abs(o.x-q.x)<o.size*.5 &&
           Math.abs((o.y-o.size*.5)-(q.y-q.size*.5))<o.size*.5){bad=true;break;}
      }
      if(bad)break;
    }
    if(bad)continue;
    const xs=ts.map(t=>t.x);const spread=ts.length?Math.max(...xs)-Math.min(...xs):0;
    if(ts.length>1 && spread<h*.245*(ts.length===2?.55:1))continue;
    let extra=0,big=0;const minChosen=Math.min(...ts.map(t=>t.size),999);
    for(const o of all){
      if(o.depth<=1||req.some(q=>q.p===o.p))continue;
      if(o.x+o.size*.5>0&&o.x-o.size*.5<w&&o.y>0&&o.y-o.size<h){extra++;if(o.size>=minChosen*.9)big++;}
    }
    const tx=ts.length?ts.reduce((s,t)=>s+t.x,0)/ts.length:a.x;
    let cost=0;
    cost-=Math.min(...ts.map(t=>t.size),99)*.6;   // readable targets
    cost-=Math.min(a.size,96)*.35;                // a solid lead actor
    cost+=big*5+extra*.9;                          // quieter window when possible
    cost+=Math.abs(tx-w*.5)*.06;
    cost+=Math.abs(pit-22)*.4;
    cost+=Math.max(0,a.y-h*.95)*.4+Math.max(0,h*.75-a.y)*.35;
    if(cost<bestCost){bestCost=cost;best={pose,a,ts,extra,big,spread,tx,minT};}
  }
  return best;
}

// Support / heal shots: the acting unit and its linked allies are one group, so
// the camera swings around that group instead of looking across the field.
function frameSupport(w,h,actor,targets,points,enemy){
  const group=[actor,...targets.filter(p=>p!==actor)];
  const M=group.reduce(([x,_,z],p)=>[x+p[0]/group.length,0,z+p[2]/group.length],[0,0,0]);
  let best=null,bestCost=Infinity;
  for(const turn of [-48,-36,-24,-12,0,12,24,36,48])
  for(const dist of [6,8,10,12,14,16,18,20,24,28])
  for(const camH of [3.5,4.5,5.5,6.5,7.5]) for(const pit of [18,22,26]) for(const F of [560,644,728,812]){
    const yaw=arc((enemy?Math.PI:0)+turn*DEG);
    const f=[sin(yaw),-cos(yaw)];
    const pose={x:M[0]-f[0]*dist,z:M[2]-f[1]*dist,height:camH,yaw,pitch:pit*DEG,focal:F/w};
    const pj=lens(w,h,pose);
    const req=group.map(p=>{const r=pj(p);return {...r,size:spriteSize(w,h,r),p}});
    let bad=false;
    for(const q of req){
      if(!(q.depth>1.5 && q.x-q.size*.5>=0 && q.x+q.size*.5<=w && q.y>=q.size+18 && q.y<=h-11)){bad=true;break;}
    }
    if(bad)continue;
    for(let i=0;i<req.length;i++)for(let j=i+1;j<req.length;j++){
      if(Math.abs(req[i].x-req[j].x)<(req[i].size+req[j].size)*.5 &&
         Math.abs((req[i].y-req[i].size*.5)-(req[j].y-req[j].size*.5))<(req[i].size+req[j].size)*.55)bad=true;
    }
    if(bad)continue;
    const all=points.map(p=>{const r=pj(p);return {...r,size:spriteSize(w,h,r),p}});
    for(const q of req){
      for(const o of all){
        if(o.p===q.p)continue;
        if(o.depth>1 && o.depth<q.depth-.02 &&
           Math.abs(o.x-q.x)<o.size*.5 &&
           Math.abs((o.y-o.size*.5)-(q.y-q.size*.5))<o.size*.5){bad=true;break;}
      }
      if(bad)break;
    }
    if(bad)continue;
    let extra=0,big=0;const minS=Math.min(...req.map(q=>q.size));
    for(const o of all){
      if(o.depth<=1||req.some(q=>q.p===o.p))continue;
      if(o.x+o.size*.5>0&&o.x-o.size*.5<w&&o.y>0&&o.y-o.size<h){extra++;if(o.size>=minS*.9)big++;}
    }
    const xs=req.map(q=>q.x);const spread=Math.max(...xs)-Math.min(...xs);
    let cost=0;
    cost-=minS*1.1 + req[0].size*.45 + spread*.03;
    cost+=extra*.8+big*4+dist*.15;
    if(cost<bestCost){bestCost=cost;best={pose,a:req[0],ts:req.slice(1),extra,big,spread,minT:minS};}
  }
  return best;
}

// targets: the opposing front slots (normal shots) or linked allies (support).
// points: every combatant on the shared ground; used only through projection.
export function frameShot(w,h,actor,targets,points,enemy=false,support=false){
  const best=support?frameSupport(w,h,actor,targets,points,enemy):frameNormal(w,h,actor,targets,points,enemy);
  return best?best.pose:null;
}
