// Take one snapshot per input. Contact frames only update the projected HP.
let packet;

function refreshQueue(){
 round=matchV7.round;
 turns=matchV7.order.slice(matchV7.turnIndex+1).filter(f=>f.alive).map(f=>byId.get(f.id));
}
async function next(){
 refreshQueue();
 if(matchV7.over)return end(matchV7.outcome);
 const f=V7.currentFighter(matchV7),previous=actor;
 actor=view=byId.get(f.id);
 state.sel=null;targets=[];waitInput=false;busy=true;
 const ally=U(actor).friend;
 if(ally)S.select(A.indexOf(actor));
 else{A.forEach(e=>e.classList.remove('acting'));pic.hidden=true}
 E.forEach(e=>e.classList.toggle('acting',e===actor));
 if(!finish&&previous!==actor)S.travel(ally?S.pose():S.focus(foes().indexOf(actor)),760);
 state.tab=f.slots.attack?'act':'atk';
 tip=f.slots.attack&&f.slots.action?'冻结 · 跳过本次行动':f.name+' · 第 '+round+' 轮';
 paintUI();
 if(!finish)await tween(previous===actor?120:380,()=>{});
 skip=false;busy=false;waitInput=true;paintUI();
 if(f.slots.attack&&f.slots.action)return play(-1);
 if(!manual()||auto||finish)bot();
}
function bot(){
 if(waitInput&&!over&&!busy&&!state.freeze)play(null);
}
async function play(k,e){
 if(over||busy||!waitInput||state.freeze)return;
 const f=unit(actor);
 if(k!=null&&k>=0&&(!cardAt(k)||blocked(k)||!legal(k).includes(e)))return;
 count.disabled=true;waitInput=false;busy=true;state.sel=null;
 const start=matchV7.events.length,lines=matchV7.lines.length;
 freezeSlots();
 const result=k===-1?(V7.skipTurn(matchV7),{ok:true,skipped:true}):k==null?V7.autoAct(matchV7):
   V7.playCard(matchV7,f,cardAt(k),['enemy','ally'].includes(cardAt(k).targetMode)?[unit(e).id]:[]);
 if(!result.ok){
   S.spots.clear();busy=false;waitInput=true;auto=finish=false;paintUI();toast(result.reason);return;
 }
 packet=matchV7.events.slice(start);
 const played=result.skipped?-1:indexOfCard(result.card);
 targets=(result.targets||[]).map(id=>byId.get(id)).filter(Boolean);
 const msg=f.name+' · '+(result.skipped?'结束行动':result.card);
 tip=msg;log.push('第 '+round+' 轮　'+msg,...matchV7.lines.slice(lines));
 if(!finish){
   state.tab=group(played);paintUI();
   if(isRank(played))await crown(played);
   else if(played>=0&&played<12&&targets.length)await effect(played,targets);
   else{
     const target=targets[0]||actor,style=score({name:played===15?'霜暴':played===13?'斩击':'护盾',elements:[played===13||played===15?'风':'土']});
     const label=played===15?impactLabel(played,target):played===13?impactLabel(played,target):played===12?'援护':played===14?'据守':'';
     await tween(played<0?210:680,t=>{anim=()=>{
       if(played<0)return;
       const a=center(actor),b=center(target);
       drawCue(C,style,a,b,t,Math.min(1,W/620),label==='失手');
       if(t>.6)text(b.x,b.y-23,label,'#fff3be');
     }});
     anim=null;
   }
 }
 if(!finish)await replay(packet);
 syncUnits();syncFields();
 await settle();
 skip=false;
 await next();
}

