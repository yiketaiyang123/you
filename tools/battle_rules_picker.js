// Practice a different promotion on the lead caster. The seed and scene are preserved.
const rankNames=['领域','法则','权柄'],elementsList=['火','风','土','水','冥'];
function trial(key,level){
 const n=4+level;
 return {name:'位格试演',kind:'act',quality:['史诗','传说','神话'][level],rank:rankNames[level],
    target:'自身',elements:Array.from({length:n},()=>({key,level:n})),
    coreFunction:['土','风'].includes(key)?'增益':key==='水'?'控制':'减益',
    cost:{mp:[1800,4000,8000][level]},cd:3,basicAffix:{name:'招架',lv:n}};
}
function configureLeader(){
 const key=params.get('school'),level=Number(params.get('tier'));
 if(!elementsList.includes(key)||!rankNames[level])return;
 const sample=trial(key,level),d=V7.resolveCardEffect(sample).domain;
 sample.name=d.name+' · 试演';
 const list=lineup[0].skills;
 list[list.indexOf(raw[3])]=sample;
 U(A[0]).book=U(A[0]).book.filter(k=>k!==3);
 ranks[16]=[sample.rank,({火:'#ff8951',风:'#69ffd8',水:'#88e4ff',土:'#ffcb77',冥:'#ca91ff'})[key],d.name,d.ruleMods[0].effect];
 extra[4]=sample.name;
 CARDS[16]={use:{ally:true},title:sample.name,type:'action',elementText:key.repeat(4+level)};
}
function chooser(){
 const b=document.createElement('button');b.textContent='位格试演';b.id='trial';
 document.querySelector('body>header').append(b);
 b.onclick=()=>{
  panel.innerHTML='<strong>林言 · 位格试演</strong><p>替换林言的领域牌并重新开战。首次施放时可选各阶分支。</p>';
  for(const key of elementsList){
   const row=document.createElement('div');row.textContent=key+'　';
   for(let i=0;i<3;i++){
    const card=trial(key,i),d=V7.resolveCardEffect(card).domain;
    const opt=document.createElement('button');opt.textContent=d.name;opt.title=d.ruleMods[0].effect;
    opt.onclick=()=>{const url=new URL(location.href);url.searchParams.set('school',key);url.searchParams.set('tier',i);location.href=url.href};
    row.append(opt);
   }
   panel.append(row);
  }
  const reset=document.createElement('button');reset.textContent='默认阵容';
  reset.onclick=()=>{const url=new URL(location.href);for(const k of ['school','tier'])url.searchParams.delete(k);location.href=url.href};
  const back=document.createElement('button');back.textContent='返回';back.onclick=()=>panel.close();
  panel.append(reset,back);panel.showModal();
 };
}
function chooseBranch(k,e){
 const f=unit(actor),card=cardAt(k);
 const d=card.resolvedEffect.domain;
 panel.innerHTML='<b>'+f.name+' · '+d.name+'</b><p>每阶选择一项，本场维持并继承。取消不消耗资源。</p>';
 const choices={};
 for(const [key,options] of Object.entries(d.options)){
  const root=document.createElement('fieldset');
  root.innerHTML='<legend>'+({domain:'领域',law:'法则',authority:'权柄'})[key]+' · 三选一</legend>';
  for(const o of options){
   const label=document.createElement('label');label.style.cssText='display:block;padding:6px;cursor:pointer;font-size:13px';
   const radio=document.createElement('input');radio.type='radio';radio.name=key;radio.value=o.name;
   if(o.name===d.choice[key]?.name){radio.checked=true;choices[key]=o.name}
   radio.onchange=()=>choices[key]=o.name;
   label.append(radio,' '+o.name+'　'+o.effect);root.append(label);
  }
  panel.append(root);
 }
 const ok=document.createElement('button'),cancel=document.createElement('button');
 ok.textContent='确认并施放';ok.id='castRank';cancel.textContent='返回';cancel.onclick=()=>panel.close();
 ok.onclick=()=>{
   if(!V7.chooseRealm(matchV7,f,card.name,choices))return toast('分支无法确认');
   deck.get(f).set(k,V7.cardsOf(f).find(c=>c.name===card.name));
   panel.close();play(k,e);
 };
 panel.append(ok,cancel);panel.showModal();panel.scrollTop=0;
}

