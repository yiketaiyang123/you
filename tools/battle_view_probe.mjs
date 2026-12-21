// Inspect the turn-focused HD-2D camera in common battlefield viewport sizes.
import {formation,stageFor,rigShot,lens,spriteSize} from '../ui/battle_camera.js';

for(const [w,h] of [[351,411],[390,640],[412,715],[900,450],[1372,352],[892,360]]){
  const stage=stageFor(w,h);
  let visibleMin=19,visibleMax=0,requiredMin=4;
  const pans=[];
  for(let i=0;i<formation.length;i++){
    const actor=formation[i],enemy=i<9,targets=enemy?formation.slice(9,12):formation.slice(0,3);
    const pose=rigShot(stage,actor,targets,{enemy}),project=lens(w,h,pose);
    const inside=point=>{
      const p=project(point),r=spriteSize(w,h,p)*1.08;
      return p.x-r/2>=0&&p.x+r/2<=w&&p.y-r-14>=0&&p.y<=h-5;
    };
    const count=formation.filter(inside).length;
    visibleMin=Math.min(visibleMin,count);visibleMax=Math.max(visibleMax,count);
    requiredMin=Math.min(requiredMin,[actor,...targets].filter(inside).length);
    pans.push(pose.pan);
  }
  console.log(`${w}×${h} ${stage.id} | 行动者和目标 ${requiredMin}/4 | 可见 ${visibleMin}–${visibleMax}/19 | 横移范围 ${((Math.max(...pans)-Math.min(...pans))*100).toFixed(1)}%`);
}
