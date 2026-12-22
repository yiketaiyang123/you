// Gear dispatch is separate from skill ops. Derived damage/healing never replays a skill chain.
const pct=(v,n)=>Math.round(v*n/100);
const status=(u,id)=>u?.status?.find(s=>s.id==='elem-'+id);
const hurt=(a,b)=>a.hp.cur/a.hp.max-b.hp.cur/b.hp.max||a.pos-b.pos;
const stronger=(a,b)=>!b||a.n>b.n||a.n===b.n&&a.L>b.L;

export function compileGear(f){
    const gear={traits:{},checks:{},attack:{},defense:{},crowns:{}};
    for(const item of f.equip||[]){
        const effect=item?.resolvedEffect;
        if(!effect?.gear||!effect.valid)continue;
        const balls=effect.carrier==='weapon'?gear.attack:gear.defense;
        for(const [k,v] of Object.entries(effect.gear.balls))balls[k]=(balls[k]||0)+v;
        for(const [k,v] of Object.entries(effect.gear.checks))gear.checks[k]=(gear.checks[k]||0)+v;
        for(const e of effect.effectChain){
            if(e.crown)gear.crowns[e.motif]=true;
            for(const part of e.parts){
                const old=gear.traits[part.id];
                if(!old||part.value>old.value||part.value===old.value&&e.options.length>old.options.length)
                    gear.traits[part.id]={...part,options:e.options,n:e.tierIndex,L:e.levelSum};
            }
            f.elementEffects.push({carrier:effect.carrier,effectId:e.effectId,effectName:e.name,when:'gear'});
        }
    }
    f.gear=gear;
}

export function previewGear(a,card){
    if(!a?.gearNext||!card||card.item||['defend','flee','basic','passive'].includes(card.kind))return null;
    const fn=card.resolvedEffect?.coreFunction||(card.kind==='atk'?'伤害':'');
    const eligible={
        火:fn==='伤害',风:a.gearLast&&a.gearLast!==(card.id||card.name)&&(card.cost?.mp||card.cost?.sp),
        土:['增益','功能'].includes(fn),水:fn==='治疗',冥:['减益','控制'].includes(fn)
    };
    return a.gearNext.options.find(o=>eligible[o.key]);
}

export function gearEngine({sideOf,addStatus,applyShield,applyHp,statHeal,dealElementDamage,healReduceOf,pushLine,pushEvent,cleanse}){
    const foes=(st,a)=>sideOf(st,a.side==='enemy'?'ally':'enemy').sort(hurt);
    function log(st,a,p,v){
        pushLine(st,a.name+'触发【'+p.name+'】'+(v?' → '+v.name:'')+' · '+p.text);
        pushEvent(st,{kind:'gear',actorId:a.id,targetId:v?.id,name:p.name,detail:p.text});
    }
    function start(st,a,card,targets){
        if(card.item||!a.gear||['defend','flee','basic','passive'].includes(card.kind))return;
        const o=previewGear(a,card);
        a.gearLast=card.id||card.name;
        a.gearNext=null;
        if(!o)return;
        const enemy=targets.find(t=>t.side!==a.side),ally=targets.find(t=>t.side===a.side)||a;
        const n=o.value;
        if(o.key==='火'){card.gearFire=o;return;}
        if(o.key==='风'){
            for(const k of ['mp','sp'])a[k].cur=Math.min(a[k].max,a[k].cur+pct(card.cost[k]||0,n));
        }else if(o.key==='土')applyShield(ally,pct(ally.hp.max,n));
        else if(o.key==='水'){
            if(!cleanse(st,a,ally))applyShield(ally,pct(ally.hp.max,n));
        }else if(o.key==='冥'){
            if(!enemy)return;
            addStatus(enemy,{id:'gear-bell',name:o.name,mods:{resist:-n},turns:2,sign:'neg',lv:n});
        }
        log(st,a,o,o.key==='冥'?enemy:ally);
    }
    function trigger(st,a,v,event,x={}){
        const g=a?.gear;
        if(!g||!a.alive||!v||x.card?.item||!Object.keys(g.traits).length)return 0;
        if(a.gearRound!==st.round){a.gearRound=st.round;a.gearUsed={};}
        const enemies=foes(st,a),friends=sideOf(st,a.side).sort(hurt),low=friends[0];
        const other=pred=>enemies.find(t=>t!==v&&(!pred||pred(t)));
        const burn=status(v,'burn'),mark=status(v,'curse'),cold=status(v,'chill'),armor=status(v,'armorpen');
        const shadow=status(a,'eva'),aim=status(a,'hit')||status(a,'gear-aim');
        const shield=(u,n)=>u?.alive&&applyShield(u,pct(u.hp.max,n));
        const heal=(u,amt)=>{
            if(!u?.alive)return 0;
            const gain=applyHp(st,u,Math.min(pct(u.hp.max,40),Math.round(amt*(1-healReduceOf(st,u)))));
            statHeal(st,u,gain);
            return gain;
        };
        const missing=(u,n)=>heal(u,pct(u.hp.max-u.hp.cur,n));
        const mod=(u,id,name,mods,sign='neg',extra={})=>u?.alive&&addStatus(u,{id:'elem-'+id,name,sign,turns:2,mods,lv:1,...extra});
        const pen=(u,n)=>mod(u,'armorpen','破甲',{},'neg',{armorPenPct:n});
        const hit=(u,amt)=>u?.alive&&amt>0&&dealElementDamage(st,a,u,amt,{source:'gear',name:current.name});
        const remove=(u,s)=>{u.status=u.status.filter(t=>t!==s);return true;};
        const copy=(u,s,n)=>{
            if(!u||!s)return false;
            const amount=pct(s.dotFlat,n);
            if(!amount)return false;
            const old=u.status.find(t=>t.id===s.id);
            if(old){
                if(old.dotFlat>=amount&&old.turns>=Math.min(s.turns,2))return false;
                old.dotFlat=Math.max(old.dotFlat,amount);old.turns=old.t=Math.max(old.turns,Math.min(s.turns,2));
            }else addStatus(u,{id:s.id,name:s.name,element:s.element,sign:'neg',sourceId:a.id,turns:Math.min(2,s.turns),dotFlat:amount,lv:1});
            return true;
        };
        let current,bonus=0;
        function fire(id,condition,run){
            const p=g.traits[id];
            if(!condition||!p||a.gearUsed[id])return;
            current=p;
            const result=run(p.value);
            if(!result)return;
            a.gearUsed[id]=true;
            log(st,a,p,v);
            if(p.options.length&&stronger(p,a.gearNext)){
                a.gearNext=p;
                pushLine(st,a.name+'下次技能可接续：'+p.options.map(o=>o.name).join(' / '));
            }
        }
        const boost=n=>bonus+=n;
        const dot=n=>{
            const amount=pct(x.op.dotFlat,n);
            if(x.card?.resolvedEffect?.coreFunction==='伤害')return hit(v,amount);
            if(!burn||!amount)return false;
            burn.gearTick=Math.max(burn.gearTick||0,amount);
            return true;
        };
        switch(event){
        case 'burn':
            fire('火火初',x.old,dot);
            fire('火土初',armor,n=>shield(a,n));
            fire('火水高',cold,n=>mod(v,'resistdown','抵抗削弱',{resist:-n}));
            fire('火冥初',mark,dot);
            break;
        case 'chill':
            fire('水水初',x.old,n=>shield(low,n));
            fire('火水初',burn,n=>shield(a,n));
            break;
        case 'armorpen':
            fire('火土中',a.shield,boost);
            fire('风土中',armor,n=>mod(v,'hitdown','命中下降',{hit:-n}));
            fire('土冥初',mark,n=>shield(a,n));
            break;
        case 'healreduce':fire('冥冥高',mark,n=>heal(a,pct(a.hp.max,n)));break;
        case 'hitdown':fire('风冥初',mark,n=>mod(a,'gear-eva','剧院面具',{eva:n},'pos'));break;
        case 'dodge':
            fire('风风中',true,n=>mod(a,'gear-aim','蓄锐',{hit:n},'pos'));
            fire('风冥中',mark,n=>shield(a,n));
            break;
        case 'break':fire('土土高',true,n=>pen(v,n));break;
        case 'thorns':
            fire('土土中',x.shield,boost);
            fire('火土高',burn,n=>missing(a,n));break;
        case 'hit':{
            fire('火火终',burn&&(burn.turns===1||g.crowns.火火&&burn.turns===2),n=>{
                if(burn.turns===1)remove(v,burn);else burn.t=--burn.turns;
                return hit(v,pct(burn.dotFlat,n));
            });
            fire('火水终',v.alive&&cold&&burn&&v.status.includes(burn),n=>{
                if((cold.stacks||1)<=1)remove(v,cold);else cold.stacks--;
                const amount=pct(burn.dotFlat,n);
                hit(other(),amount);return hit(v,amount);
            });
            fire('土土终',v.alive&&(armor||g.crowns.土土&&status(v,'stagger'))&&a.shield>=2,n=>{
                const spent=pct(a.shield,25);a.shield-=spent;return hit(v,pct(spent,n));
            });
            fire('火土终',v.alive&&armor&&burn&&v.status.includes(burn),n=>applyShield(low,pct(x.amount,n)));
            fire('土冥高',v.alive&&a.shield&&mark,n=>mod(v,'resistdown','抵抗削弱',{resist:-n}));
            fire('土冥终',v.alive&&armor&&mark,n=>{
                const amt=pct(mark.dotFlat,n),u=friends.find(t=>t!==a);
                if(u)applyShield(u,amt);return applyShield(a,amt);
            });
            fire('冥冥终',v.alive&&mark&&(status(v,'healreduce')||g.crowns.冥冥&&status(v,'resistdown')),n=>{
                const empty=!v.mp.cur&&!v.sp.cur;
                if(empty)remove(v,mark);
                return hit(v,pct(mark.dotFlat,n)+(empty?mark.dotFlat:0));
            });break;
        }
        case 'followBonus':
            fire('风风初',shadow,boost);fire('风土初',armor,boost);break;
        case 'follow':{
            const strike=(u,n)=>hit(u,pct(x.amount,n));
            fire('风风高',aim,n=>shield(a,n));
            fire('风风终',g.crowns.风风?shadow||aim:shadow&&aim,n=>strike(v,n));
            fire('火风初',burn,n=>mod(a,'gear-aim','蓄锐',{hit:n},'pos'));
            fire('火风中',burn,n=>copy(other(t=>!status(t,'burn')),burn,n));
            fire('火风高',!burn&&other(t=>status(t,'burn')),n=>strike(v,n));
            fire('火风终',burn,n=>{const u=other(t=>status(t,'burn'));return strike(u||v,u?n:n/2);});
            fire('风土高',armor,n=>pen(other(),n));
            fire('风土终',armor&&status(v,'hitdown'),n=>{
                if(!armor.gearExtended){armor.t=++armor.turns;armor.gearExtended=true;}
                return strike(v,n);
            });
            fire('风水终',cold,n=>{
                const list=enemies.filter(t=>t!==v&&status(t,'chill')).slice(0,2);
                if(!list.length)list.push(v);
                return list.map(t=>strike(t,n)).some(Boolean);
            });
            fire('风冥高',status(v,'hitdown'),n=>missing(a,n));
            fire('风冥终',shadow&&mark,n=>{mod(v,'hitdown','命中下降',{hit:-1});return hit(v,pct(mark.dotFlat,n));});
            break;
        }
        case 'bounceBonus':fire('风水初',cold,boost);break;
        case 'bounce':
            fire('火水中',burn,n=>hit(v,pct(burn.dotFlat,n)));
            fire('风水中',!cold,n=>{if(x.chill&&v.alive)addStatus(v,{...x.chill,stacks:1,lv:1});return shield(a,n);});break;
        case 'threshold':fire('火火中',burn&&v.hp.cur/v.hp.max*100<30+(g.traits.火火中?.value||0),boost);break;
        case 'executeBonus':fire('火冥中',burn&&mark,boost);break;
        case 'execute':
            fire('火火高',burn&&!v.alive,n=>copy(other(),burn,n));
            fire('火冥高',mark&&v.alive,n=>shield(a,n));
            fire('火冥终',burn&&mark&&!v.alive,n=>[copy(other(),burn,n),copy(other(),mark,n)].some(Boolean));break;
        case 'shieldBonus':fire('土土初',v.shield,boost);break;
        case 'shield':fire('土水终',x.old,n=>heal(friends.find(t=>t!==v)||a,pct(x.amount,n)));break;
        case 'healBonus':
            fire('水水高',enemies.some(t=>status(t,'freeze')),boost);
            fire('土水初',v.shield,boost);break;
        case 'heal':{
            const u=enemies.find(t=>status(t,'curse')),s=status(u,'curse');
            fire('土水高',x.overflow>0,n=>applyShield(v,pct(x.overflow,n)));
            fire('水冥高',s,n=>mod(v,'gear-resist','摆渡人的祝福',{resist:n},'pos'));
            fire('水冥终',s,n=>{remove(u,s);cleanse(st,a,v);return applyShield(v,pct(s.dotFlat,n));});break;
        }
        case 'cleanse':
            fire('土水中',true,n=>shield(v,n));
            fire('水冥初',enemies.some(t=>status(t,'curse')),n=>missing(v,n));break;
        case 'freezeBonus':fire('风水高',cold,boost);break;
        case 'freezeFail':fire('水水中',true,n=>shield(low,n));break;
        case 'control':
            fire('水水终',x.id==='freeze'||g.crowns.水水&&x.id==='slow',n=>[missing(low,n),cleanse(st,a,low)].some(Boolean));break;
        case 'drain':
            fire('冥冥初',mark&&x.amount,n=>{
                const pool=a[x.pool],gain=Math.min(pool.max-pool.cur,pct(x.amount,n));pool.cur+=gain;return gain;
            });
            fire('冥冥中',mark&&!x.amount,n=>shield(a,n));
            fire('土冥中',armor&&x.amount,n=>shield(low,n));
            fire('水冥中',cold&&x.amount,n=>missing(low,n));break;
        }
        return Math.min(100,bonus);
    }
    return {trigger,start,log,foes};
}
