// HD-2D battlefield: two fixed stages on one shared ground plane (world X/Z, +Y up).
// Both sides stand on the same ground in depth order, so the three targetable
// front slots really are the three front slots. All combatants share this ground;
// only the scenery skin changes.
//
// A stage is a constant: base canvas size, camera pose, formation, rune radius
// and backdrop scales. It is picked once per fight from the battlefield's aspect
// ratio (wide side view / tall depth view). The real window afterwards only
// decides a uniform scale and a centring offset — never pitch, focal length,
// sprite size or station. Resizing reveals or crops around the stage instead of
// re-solving a camera, so every device frames the same composition.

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
// Tall screens keep the same slot order, front/back relations and substitution
// rules; only the lateral/depth spacing is compressed so a narrow stage still
// holds three vanguards abreast and all 19 units in frame.
export const TALL_X=.56,TALL_Z=.60;
export const formationTall=formation.map(([x,,z])=>[+(x*TALL_X).toFixed(4),0,+(z*TALL_Z).toFixed(4)]);
const clamp=(x,l,h)=>Math.max(l,Math.min(h,x));
const {sin,cos,atan2}=Math;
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

// Wide stage (aspect >= 1.9): side view along -X. Allies (z>0) stand on the
// left, enemies on the right, rune ring centred between them. Calibrated on
// 1372x352: 19/19 in frame, front rank 55px, both sides 48-77px (1.00x).
export const STAGE_WIDE={
  id:'wide',W:1372,H:352,
  pose:{x:28,z:0,height:9.1,yaw:-90*DEG,pitch:18*DEG,focal:1137/1372},
  form:formation,ring:1,
  // Backdrop is cut from the atlas at these stage-pixel sizes (never scaled by
  // the real window). sky: 764 source px -> bw, cut -> dy. ground: 660x(508-cut)
  // -> W x (H-dy). Values equal the former desktop calibration.
  sky:{dy:60,bw:1588},
  ground:{scaleX:1,fill:true},
  heavens:{tilt:.176,at:.099},
  bg:{f:480,camY:.6,islD:18,towerU:20,towerUStep:-1.03,towerD0:43,towerDStep:-5.1,span:34},
  pan:{x:.8,z:.5}
};
// Tall stage (aspect < 1.9): depth view along +Z from behind the allied side,
// long lens so near and far ranks read at the same size. Calibrated on 351x411:
// 19/19 in frame, front ranks 44-54px, near/far 1.17x, rune ring 66% visible.
export const STAGE_TALL={
  id:'tall',W:351,H:411,
  pose:{x:0,z:57.4,height:28,yaw:0,pitch:26*DEG,focal:2007/351},
  form:formationTall,ring:.62,
  // sky 764 -> 420 (0.55x, one tile spans the stage); ground 660 -> 363 (0.55x),
  // horizon band 90px tall. Uniform source->stage ratio, no sideways squeeze.
  sky:{dy:90,bw:420},
  ground:{scaleX:.55,fill:false},
  heavens:{tilt:.5,at:.099},
  bg:{f:288,camY:.2,islD:18,towerU:6,towerUStep:1.5,towerD0:44,towerDStep:-4,span:11},
  pan:{x:0,z:0}
};
export const STAGE_ASPECT=1.9;
export function stageFor(w,h){return w/h>=STAGE_ASPECT?STAGE_WIDE:STAGE_TALL;}
// Uniform "contain" fit: the stage is scaled by one factor and centred; any
// leftover window area is filled by tiling the backdrop, never by stretching.
export function fitStage(stage,w,h){
  const s=Math.min(w/stage.W,h/stage.H);
  return {s,offX:(w-stage.W*s)/2,offY:(h-stage.H*s)/2};
}

// Camera for a shot. The pose is the stage constant; on the wide stage the
// camera may drift a touch toward the acting side (focal, pitch and yaw stay
// locked, offset capped at a few percent of the stage width). On the tall
// stage the camera never moves: the rune ring, target numbers, health bars and
// the cast lift carry the feedback instead.
export function rigShot(stage,actor,targets){
  const base=stage.pose;
  if(!stage.pan||(!stage.pan.x&&!stage.pan.z))return {...base};
  const pts=targets&&targets.length?[actor,...targets]:[actor];
  let x=0,z=0;
  for(const p of pts){x+=p[0];z+=p[2];}
  x/=pts.length;z/=pts.length;
  return {...base,
    x:base.x+clamp(x*.11,-stage.pan.x,stage.pan.x),
    z:base.z+clamp(z*.045,-stage.pan.z,stage.pan.z)};
}
