// View adapter embedded by build_battle_rules.mjs. Only V7 mutates the matchV7.
const raw=sampleCards(CARDS);
const lineup=all.slice(0,6+nEnemy).map((e,i)=>sampleUnit(U(e),i,raw));
const extra=['援护','普通攻击','防御','霜暴'];
configureLeader();chooser();
const matchV7=V7.createBattle({seed:params.get('seed')||'ring1543',allies:lineup.slice(0,6),enemies:lineup.slice(6)});
const roster=V7.allFighters(matchV7);
const byId=new Map(roster.map((f,i)=>[f.id,all[i]]));
const unit=e=>roster[all.indexOf(e)];
state.standing=(x,y)=>(unit(x)?.pos||0)-(unit(y)?.pos||0);
state.v7Allowed=e=>waitInput&&state.sel!=null&&legal(state.sel).includes(e);

const indexOfCard=name=>raw.findIndex(c=>c.name===name)>=0?raw.findIndex(c=>c.name===name):12+extra.indexOf(name);
const title=k=>CARDS[k]?.title||extra[k-12];
const group=k=>k===13||k===15||CARDS[k]?.type==='attack'?'atk':'act';
const deck=new Map(roster.map(f=>[f,new Map(V7.cardsOf(f).map(c=>[indexOfCard(c.name),c]))]));
const cardAt=(k,e=actor)=>deck.get(unit(e))?.get(k);
function legal(k){
 const card=cardAt(k);return card?V7.legalTargets(matchV7,unit(actor),card).map(f=>byId.get(f.id)):[];
}
function blocked(k){
 const card=cardAt(k);if(!card)return '未携带';
 const r=V7.cardUsable(matchV7,unit(actor),card);
 if(!r.ok)return r.reason;
 if(!legal(k).length)return '没有相邻队友';
 return '';
}
function limits(k){
 const c=cardAt(k)||[...deck.values()].find(d=>d.has(k)).get(k);
 const cost=c.cost.mp?c.cost.mp+' MP':c.cost.sp?c.cost.sp+' SP':'无消耗';
 return [group(k)==='atk'?'攻击槽':'动作槽',cost,isRank(k)?(c.resolvedEffect.friendlyTarget?'全体友方':'全体敌方'):support(k)?'相邻队友':c.target,c.cd?'冷却 '+c.cd+' 轮':''].filter(Boolean).join(' · ');
}
const desc=raw.map((c,k)=>{
 const r=V7.resolveCardEffect(c);
 if(k===12)return '替相邻队友分担 30% 伤害，持续 2 轮';
 if(!r?.valid)throw Error(c.name+' '+r?.error);
 const a=V7.actionAffix(c);
 const chain=(a?a.name+' '+a.value+(a.name==='迅捷'?'':'%')+' · ':'')+r.effectChain.map(x=>x.name).join(' → ');
 const body=r.effectChain.map(x=>{
 const parts=x.ops.map(o=>o.name+(o.amount?' '+o.amount:'')+(o.turns?' · '+o.turns+'轮':''));
 if(x.numbers.directDamage)parts.unshift('追加 '+x.numbers.directDamage);
 return '<p style="border-top:1px solid #695231;padding-top:8px">'+x.tier+'　'+x.name+'　L'+x.levelSum+'<br>'+parts.join('　')+'</p>';
 }).join('');
 CARDS[k].detailHtml='<h2>'+c.name+'</h2>'+c.quality+' · '+c.coreFunction+'　'+CARDS[k].elementText+'<br>'+(c.power?'威力 '+c.power+' · '+c.hits+' 段 × '+Math.round(c.pct*100)+'%':'动作技能')+(isRank(k)?'<p>'+ranks[k][3]+'</p>':'')+body;
 CARDS[k].briefHtml=chain;
 return chain;
});
desc.push('基础攻击','据守减伤 50%','风水 · 相邻弹射，第二跳衰减 20%',ranks[16]?.[3]);
function badges(e){
 const f=unit(e);return !f?[]:[...(f.guard?['据守']:[]),...(f.shield?['护盾 '+f.shield]:[]),...f.status.map(s=>s.name+(s.turns<100?' '+s.turns:''))];
}
function resources(e){
 const f=unit(e);return f?'MP '+f.mp.cur+' / '+f.mp.max+'　SP '+f.sp.cur+' / '+f.sp.max:'';
}
function syncFields(){
 fields.clear();
 for(const v of matchV7.auras){
 const k=indexOfCard(v.source),owner=byId.get(v.ownerId);
 if(isRank(k)&&owner&&unit(owner).alive)fields.set(owner,{owner,k});
 }
 listFields();
}
function syncUnits(){
 roster.forEach((f,i)=>{
 const e=all[i],u=U(e),has=re=>f.status.some(s=>re.test(s.name));
 Object.assign(u,{max:f.hp.max,hp:f.hp.cur,guard:f.shield,slab:0,armor:f.guard,burn:has(/灼烧/),mark:has(/印记/),frost:has(/寒意|冻结/),regen:has(/恢复|治疗/),fracture:has(/破甲/),weak:has(/削弱/),falling:false});
 hp(e);
 });
}
function controls(){
 const f=unit(actor);
 for(const k of [12,13,14,15,16]){
 const b=pool.querySelector('[data-star-card="'+k+'"]');
 if(b)b.title=limits(k);
 }
 for(const b of qa('#dockTabs button')){
 const atk=b.dataset.tab==='atk';
 b.textContent=(atk?'攻击':'动作')+(f.slots[atk?'attack':'action']?' · 已用':' · 可用');
 }
}
function quickFace(k){
 const on=state.sel===k;
 return '<button class="star-card-btn quick" data-star-card="'+k+'" aria-pressed="'+on+'"><strong>'+title(k)+'</strong><small>'+(k===12?'相邻 · 45 SP':k===13?'单体 · 无消耗':k===15?'弹射 · 150 MP':k===16?ranks[k][0]:'自身 · 无消耗')+'</small></button>';
}
function hand(){
 for(const tab of ['atk','act'])tabs[tab]=U(actor).book.filter(k=>group(k)===tab).map(k=>CARDS[k]);
}
function battleTarget(k,e){
 if(blocked(k))return toast(blocked(k));
 if(!legal(k).includes(e))return toast(support(k)?'仅限相邻队友':'请选择发光目标');
 if(isRank(k)&&!unit(actor).uses[title(k)]&&!cardAt(k).realmChosen)return chooseBranch(k,e);
 play(k,e);
}


