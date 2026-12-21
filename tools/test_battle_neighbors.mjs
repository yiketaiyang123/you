import assert from 'node:assert/strict';
import C from '../src/combat-v7.js';
const heal={name:'治疗',kind:'heal',heal:80,target:'单体友方',cost:{mp:25}};
const cover={name:'掩护',kind:'act',lex:[{id:'COVER',lv:4,turns:2}],target:'单体友方'};
const attack={name:'必中测试',kind:'atk',power:250,lex:[{id:'SURE_HIT',lv:6}]};
for(const team of ['allies','enemies']){
 const line=id=>Array.from({length:5},(_,i)=>({id:id+i,name:id+i,pos:i+1,hp:{max:2000,cur:1400},mp:{max:200},hit:50,skills:[heal,cover]}));
 const st=C.createBattle({seed:'neighbor',allies:line('a'),enemies:line('e')});
 const [a,b,c,d,e]=st[team], foe=st[team==='allies'?'enemies':'allies'][0];
 const ids=(u,s)=>C.legalTargets(st,u,s).map(f=>f.id);
 const [h,k]=C.cardsOf(c);
 assert.deepEqual(ids(c,h),[b.id,d.id]);
 assert.deepEqual(ids(c,k),[b.id,d.id]);
 assert.deepEqual(ids(e,h),[d.id]);
 assert.deepEqual(ids(a,k),[b.id]);
 assert.deepEqual(ids(c,{targetMode:'ally',kind:'act',shield:30}),[a.id,b.id,c.id]);
 assert.deepEqual(ids(c,{...h,target:'全体友方',targetMode:'allAllies'}),st[team].map(t=>t.id));
 assert.deepEqual(ids(c,{...h,target:'自身',targetMode:'self'}),[c.id]);
 st.activeId=c.id;
 for(const id of [a.id,c.id,e.id,foe.id]){
   assert.equal(C.playCard(st,c,h,[id]).ok,false);
   assert.equal(C.playCard(st,c,k,[id]).ok,false);
 }
 assert.equal(c.mp.cur,200); assert.equal(c.slots.action,false);
 assert.ok(C.playCard(st,c,k,[b.id]).ok);
 st.activeId=foe.id;
 assert.ok(C.playCard(st,foe,attack,[b.id]).ok);
 assert.ok(st.events.some(v=>v.kind==='cover'&&v.actorId===c.id&&v.targetId===b.id));
 b.alive=false;b.hp.cur=0;
 assert.deepEqual(ids(c,h),[a.id,d.id]);
 st.activeId=c.id;c.slots.action=false;
 assert.ok(C.playCard(st,c,h,[d.id]).ok);
 assert.equal(d.hp.cur,1480);assert.equal(c.mp.cur,175);
 for(const f of [a,d,e]) f.alive=false;
 assert.deepEqual(ids(c,h),[]);
 c.slots={attack:true,action:false};st.activeId=c.id;
 assert.ok(C.autoAct(st).ok);
}
console.log('双方邻接、非法目标、补位、定向援护、资源和孤立 AI 通过');
