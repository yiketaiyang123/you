// Each aura owns serializable counters. Secondary reactions never re-enter the initiating hit.
export function realmRules({find,side,near,damage,shield,hp,status,contest,line,event}){
    function active(st,u,element,hostile=false){
        return st.auras.filter(a=>a.elementDomain && a.element===element &&
            (a.side!==u.side)===hostile && find(st,a.ownerId)?.alive);
    }
    const has=(a,name)=>Object.values(a.choice||{}).some(c=>c?.name===name);
    const law=a=>a.rank!=='领域', high=a=>a.rank==='权柄';
    const mark=(a,key)=>{a.flags??={};if(a.flags[key])return false;a.flags[key]=true;return true};
    const power=(a,f)=>Math.max(1,Math.round(a.rulePower*f));
    const foes=(st,a)=>side(st,a.side==='ally'?'enemy':'ally');
    function note(st,a,u,name,value=0){
        line(st,a.name+' · '+name+' → '+u.name+(value?' '+value:''));
        event(st,{kind:'realm-rule',actorId:a.ownerId,targetId:u.id,skill:a.name,name,value,hpChange:['共垒','幽冥敕令'].includes(name)});
    }
    function strike(st,a,u,n,name){
        if(u?.alive&&n>0)damage(st,find(st,a.ownerId),u,n,{name,skill:a.name,effectId:a.auraId,source:'realm'});
    }
    function give(a,u,s){
        if(u.alive)return status(u,{lv:1,turns:2,sign:'neg',...s,auraId:a.auraId,elementDomain:true});
    }
    const burn=u=>u.status.find(s=>s.id==='elem-burn');
    function healFactor(st,u){
        let factor=1;
        for(const a of active(st,u,'火',true)){
            if(burn(u))factor=Math.min(factor,.8-(has(a,'熔心律')?.1*(burn(u).stacks||1):0));
            if(has(a,'焚命敕令')&&u.hp.cur<u.hp.max*.3)factor=0;
        }
        return factor;
    }
    function rescue(st,u){
        if(u.soulDue)return false;
        for(const a of [...active(st,u,'土'),...active(st,u,'冥')]){
            for(const name of ['山海敕令','魂灯','魂灯律','轮回敕令']){
                if(has(a,name)&&mark(a,'save:'+name+u.id)){
                    if(name==='轮回敕令')u.soulDue=st.round+1;
                    note(st,a,u,name);return true;
                }
            }
        }
        return false;
    }
    function onDeath(st,u){
        const around=side(st,u.side,false).filter(f=>f.alive||f===u).sort((x,y)=>x.pos-y.pos);
        const i=around.indexOf(u);
        for(const a of active(st,u,'冥',true)){
            if(!high(a)&&!has(a,'冥河')&&!has(a,'冥河律'))continue;
            for(const t of [around[i-1],around[i+1]].filter(Boolean)){
                for(const s of u.status.filter(x=>x.sign==='neg'&&!x.permanent&&!x.aura))
                    give(a,t,{...s,turns:has(a,'冥河律')?s.turns:Math.max(1,s.turns-1)});
                note(st,a,t,'灵魂转移');
            }
        }
    }
    function cleanse(st,u,s,actor,meta={}){
        for(const a of active(st,u,'冥',true)){
            if(has(a,'无光敕令'))return false;
            if(s.id!=='elem-curse')continue;
            if(has(a,'无名律')){
                const owner=find(st,a.ownerId);
                if(!actor||!owner||!contest(st,actor,owner,{name:'无名律解除',resistAttr:'spi'},{...meta,effectId:a.auraId}).pass)return false;
            }else if(has(a,'无名'))return false;
        }
        return true;
    }
    function expiry(st,u,expired,lost){
        for(const a of active(st,u,'冥',true)){
            if(lost>0&&has(a,'幽冥敕令')){
                for(const f of side(st,a.side)){
                    const v=hp(st,f,Math.round(lost*.12*healFactor(st,f)));
                    if(v)note(st,a,f,'幽冥敕令',v);
                }
            }
            for(const s of expired){
                if(s.sign!=='neg'||s.id==='soul-echo'||!u.alive)continue;
                strike(st,a,u,power(a,.05),'灵魂回响');
                if(law(a))give(a,u,{id:'soul-echo',name:'回响',mods:{resist:-2}});
            }
        }
    }
    function move(st,u,away=true){
        if(active(st,u,'土').some(a=>has(a,'不动律')||(has(a,'不动')&&st.beat%2===0)))return;
        const list=side(st,u.side).sort((a,b)=>a.pos-b.pos);
        const v=list[list.indexOf(u)+(away?1:-1)];
        if(v){[v.pos,u.pos]=[u.pos,v.pos];line(st,u.name+' 与 '+v.name+' 换位')}
    }
    function prepare(st,u,t,card,single){
        for(const a of active(st,t,'土')){
            if(mark(a,'armor:'+t.id)){
                const n=power(a,.10);shield(t,n,3,{name:'岩甲'});
                a.armor??={};a.armor[t.id]=n;note(st,a,t,'岩甲',n);
            }
        }
        for(const a of active(st,t,'风')){
            for(const name of ['无痕','无痕律']){
                if(!has(a,name)||(!single&&name==='无痕律')||!mark(a,name+t.id))continue;
                if(contest(st,t,u,{name,resistAttr:'agi'},{attribute:'敏捷',effectId:a.auraId+name}).pass)return true;
            }
        }
        return false;
    }
    function mitigate(st,u,n){
        for(const a of active(st,u,'土')){
            if(n>u.hp.max*.15){
                if(high(a)){n=Math.round(n*.8);note(st,a,u,'全体援护')}
                if(has(a,'共垒')){
                    const v=near(st,u)[0];
                    if(v){const amount=Math.round(n*.15);hp(st,v,-amount);n-=amount;note(st,a,v,'共垒',-amount)}
                }
            }
            if(has(a,'厚土敕令')){
                a.pool??=a.rulePower;
                const take=Math.min(n,a.pool);n-=take;a.pool-=take;
                if(take)note(st,a,u,'厚土敕令',take);
            }
        }
        return n;
    }
    function broken(st,u,attacker,absorbed){
        for(const a of active(st,u,'土')){
            if(!a.armor?.[u.id])continue;
            a.armor[u.id]=Math.max(0,a.armor[u.id]-absorbed);
            if(a.armor[u.id])continue;
            if(has(a,'回山')||has(a,'回山律'))shield(u,power(a,has(a,'回山律')?.06:.03));
            if(!attacker?.alive)continue;
            move(st,attacker);note(st,a,attacker,'岩甲震退');
            if(has(a,'回山'))strike(st,a,attacker,power(a,.04),'回山');
            if(law(a)&&contest(st,u,attacker,{name:'失衡',resistAttr:'con'},{attribute:'体质',effectId:a.auraId}).pass)
                give(a,attacker,{id:'rock-stagger',name:'失衡',mods:{hit:-3,init:-2}});
        }
    }
    function roundStart(st){
        for(const a of st.auras.filter(a=>a.elementDomain&&find(st,a.ownerId)?.alive)){
            if(has(a,'叠岳律'))for(const t of side(st,a.side))if(a.armor?.[t.id]&&t.shield)shield(t,power(a,.02));
            if(a.zoneUntil>=st.round)for(const t of foes(st,a))strike(st,a,t,power(a,.025),'焚城律');
        }
    }
    function optionLock(st,u,targets){
        const t=targets.find(t=>t.id===u.lastFoe);
        return t&&active(st,u,'土',true).some(a=>has(a,'镇界敕令'))?[t]:targets;
    }
    function start(st,u){
        if(!u)return;
        for(const a of active(st,u,'风',true)){
            if(has(a,'天门敕令')&&mark(a,'swap:'+st.round)){
                const list=side(st,a.side).sort((x,y)=>x.pos-y.pos);
                const f=list.find((x,i)=>i&&x.hp.cur/x.hp.max>list[0].hp.cur/list[0].hp.max);
                if(f)move(st,f,false);
            }
        }
    }
    function after(st,u,card,targets,events){
        const hits=events.filter(e=>e.kind==='hit'&&e.actorId===u.id);
        const misses=events.filter(e=>e.kind==='miss'&&e.actorId===u.id);
        const first=targets.find(t=>t.side!==u.side);
        const opponent=first&&first.id;
        const flames=card.resolvedEffect?.elements?.some(e=>e.key==='火')||card.dmgType==='灼热';
        for(const a of active(st,u,'火')){
            if(has(a,'赤日敕令')&&hits.length&&mark(a,'sun:'+u.id))
                strike(st,a,find(st,hits[0].targetId),power(a,.035),'赤日敕令');
            if(!flames)continue;
            const affected=new Set(events.filter(e=>e.kind==='hit'||e.name==='灼烧'||e.kind==='element-damage').map(e=>e.targetId));
            for(const id of affected){
                const t=find(st,id);
                if(!t||t.side===u.side||!t.alive)continue;
                const fire=burn(t);
                const dealt=events.filter(e=>e.targetId===id&&e.value<0&&['hit','element-damage'].includes(e.kind)).reduce((s,e)=>s-e.value,0);
                const nearby=near(st,t);
                if(dealt){
                    strike(st,a,nearby[0],Math.round(dealt*.15),'余火传播');
                    if(has(a,'赤潮律'))for(const f of side(st,a.side))shield(f,Math.round(dealt*.05));
                    if(has(a,'焚城律')&&mark(a,'zone'))a.zoneUntil=st.round+2;
                }
                if(fire&&has(a,'燎原')&&nearby[0]&&!burn(nearby[0]))give(a,nearby[0],{...fire,dotFlat:Math.ceil(fire.dotFlat/2),stacks:1,burnUnit:Math.ceil(fire.dotFlat/2)});
                if(fire&&law(a)&&fire.stacks>=3){
                    t.status=t.status.filter(s=>s!==fire);
                    const group=has(a,'燎原敕令')?foes(st,a):[t,...nearby];
                    for(const v of group)strike(st,a,v,power(a,.08),'爆燃');
                    if(high(a)&&!has(a,'燎原敕令')){
                        for(const v of new Set(nearby.flatMap(x=>near(st,x))))if(!group.includes(v))strike(st,a,v,power(a,.04),'爆燃扩散');
                    }
                }
                if(t.alive&&(high(a)||has(a,'熔心'))&&t.hp.cur<t.hp.max*.3)
                    strike(st,a,t,power(a,.15),'火焰斩杀');
            }
        }
        for(const a of active(st,u,'火',true)){
            const s=burn(u);
            if(has(a,'焚誓')&&s&&events.some(e=>e.heal||e.shield||['element-heal','element-shield'].includes(e.kind))){
                if((s.stacks||1)>1){s.stacks--;s.dotFlat=(s.burnUnit||Math.round(s.dotFlat/(s.stacks+1)))*s.stacks;}else u.status=u.status.filter(x=>x!==s);
                strike(st,a,u,power(a,.08),'焚誓');
            }
        }
        for(const a of active(st,u,'风',true)){
            if(has(a,'乱流')&&opponent&&u.lastFoe&&opponent!==u.lastFoe)give(a,u,{id:'turbulence',name:'乱流',mods:{hit:-2,init:-2}});
            if((has(a,'乱序律')&&misses.length)||high(a))give(a,u,{id:'wind-delay',name:'乱序',mods:{init:misses.length?-5:-2}});
        }
        if(opponent)u.lastFoe=opponent;
        const wind=(f,t,dodge)=>{
            for(const a of active(st,f,'风')){
                const key='gust:'+f.id+(law(a)?':'+st.round:'')+(has(a,'无相敕令')&&dodge?':dodge':'');
                if(!mark(a,key))continue;
                note(st,a,f,'风势');
                if(high(a)&&!mark(a,'pursue:'+f.id+':'+st.round))continue;
                if(has(a,'逐电敕令'))t=foes(st,a).sort((x,y)=>x.hp.cur-y.hp.cur)[0];
                if(!t?.alive)continue;
                strike(st,a,t,power(a,.05)+(has(a,'追电')?Math.round(Math.abs(hits[0]?.value||0)*.08):0),'风势追击');
                if(has(a,'回响律'))f.sp.cur=Math.min(f.sp.max,f.sp.cur+power(a,.05));
            }
        };
        if(hits.length&&u.alive)wind(u,find(st,hits[0].targetId),false);
        for(const m of misses)wind(find(st,m.targetId),u,true);
        for(const a of active(st,u,'水')){
            for(const h of hits){
                const t=find(st,h.targetId);
                if(t.status.some(s=>s.id==='elem-chill')&&(has(a,'霜脉')||has(a,'霜脉律'))){
                    const pool=u.mp.cur<u.mp.max?u.mp:u.sp;
                    pool.cur=Math.min(pool.max,pool.cur+power(a,.04));
                }
                if(t.status.some(s=>s.stunActions)&&has(a,'沧溟敕令')&&mark(a,'crack:'+t.id+':'+st.round))strike(st,a,t,power(a,.06),'冰裂');
            }
        }
        for(const a of active(st,u,'水',true)){
            if(!u.alive)break;
            const owner=find(st,a.ownerId);
            const chill=give(a,u,{id:'elem-chill',name:'寒意',mods:{init:-1,eva:-1}});
            chill.stacks=Math.min(3,(chill.stacks||0)+1);
            note(st,a,u,'寒意',chill.stacks);
            let frozen=false;
            if(chill.stacks>=2&&contest(st,owner,u,{name:'寒意冻结',resistAttr:'con'},{attribute:'智力',effectId:a.auraId,contestBonus:high(a)?4:2}).pass){
                const repeat=(a.flags?.['freeze:'+u.id]||-10)>=st.round-2;
                a.flags??={};a.flags['freeze:'+u.id]=st.round;
                const n=1+Number(has(a,'绝对零度'))+Number(has(a,'绝零律')&&!repeat);
                give(a,u,{id:'elem-freeze',name:'冻结',turns:n+1,stunActions:n});
                chill.stacks=law(a)?1:0;frozen=true;note(st,a,u,'冻结');
            }
            if(high(a)){
                const list=foes(st,a).filter(x=>x!==u).sort((x,y)=>Math.abs(x.pos-u.pos)-Math.abs(y.pos-u.pos));
                for(const [i,v] of (has(a,'寒潮敕令')?list:near(st,u)).entries()){
                    const slow=give(a,v,{id:'tidal-slow',name:'寒潮',turns:i?1:2,mods:{init:i?-1:-2}});
                    if(!slow)continue;
                    give(a,v,{id:'elem-chill',name:'寒意',stacks:1});
                    if(frozen&&contest(st,owner,v,{name:'冻结传播',resistAttr:'con'},{attribute:'智力',effectId:a.auraId,contestBonus:-2*(i+1)}).pass)
                        give(a,v,{id:'elem-freeze',name:'冻结',turns:2,stunActions:1});
                }
            }
            if(targets.length>1&&has(a,'镜海敕令')){
                const reflected=[...hits,...events.filter(e=>e.kind==='element-damage'&&e.actorId===u.id)].reduce((s,h)=>s-h.value,0);
                for(const t of foes(st,a))strike(st,a,t,Math.round(reflected*.15/targets.length),'镜海敕令');
            }
            for(const name of ['镜湖','镜湖律']){
                if(!has(a,name))continue;
                for(const ev of events.filter(e=>e.kind==='element-status'&&e.actorId===u.id)){
                    const v=find(st,ev.targetId),s=v?.status.find(s=>s.name===ev.name&&s.sign==='neg');
                    if(s&&v.side===a.side&&mark(a,name)){give(a,u,{...s});note(st,a,u,name);break}
                }
            }
        }
        for(const a of active(st,u,'冥').filter(high))for(const t of foes(st,a)){
            const group=t.status.filter(s=>/灵魂印记|沉魂|幻惑/.test(s.name));
            const duration=Math.max(0,...group.map(s=>s.turns));
            group.forEach(s=>s.turns=duration);
        }
    }
    return {active,has,law,high,after,roundStart,prepare,mitigate,broken,healFactor,rescue,onDeath,cleanse,expiry,optionLock,start};
}

