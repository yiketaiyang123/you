// 路牌、地图和战场共用的地标与远景。只接收玩家可见数据。
const paths={
    城镇:'M3 21V8l3-5 3 5v3h6V8l3-5 3 5v13H3ZM9 11V7l3-5 3 5v4M10 21v-5a2 2 0 0 1 4 0v5M3 8h6m6 0h6',
    村落:'M2 12 12 3l10 9M5 10v11h14V10M10 21v-7h4v7M16 6V3h2v5',
    山地:'M2 20 10 4l8 16ZM7 10l3 2 3-2m0 0 3-3 7 13h-5',
    水域:'M2 17q3-3 6 0t6 0 7 0M2 21q3-3 6 0t6 0 7 0M12 2v12H4Zm3 4 5 8h-5Z',
    遗迹:'M2 8 12 3l10 5H2ZM4 11h16M6 11v8m5-8v8m7-8v8M3 21h18',
    据点:'M4 3h4v4h2V3h4v4h2V3h4v7l-2 2v9H6v-9l-2-2ZM10 21v-5h4v5',
    野外:'M12 2 6 10h3l-5 6h4l-4 3h16l-4-3h4l-5-6h3ZM12 19v4',
    出口:'M4 21V10a8 8 0 1 1 16 0v11M2 21h20M8 13h8m-4-4 4 4-4 4',
    宝库:'M3 10V8q0-4 4-4h10q4 0 4 4v12H3ZM3 11h18M10 10v5h4v-5M7 4v6m10-6v6',
    书库:'M12 6Q7 2 2 5v14q5-3 10 0 5-3 10 0V5q-5-3-10 1v13',
    祭坛:'M12 2 4 16h16ZM12 22l8-14H4ZM12 10v4',
    地牢:'M4 21V10a8 8 0 1 1 16 0v11M3 21h18M5 11h14M9 4v17m6-17v17',
    楼梯:'M2 20h5v-5h5v-5h5V5h5M4 11l7-7M4 5v6h6',
    卧室:'M3 5v16m0-5h18v5M3 13h18v3M5 13V9h5v4m1-3h8l2 3',
    罗盘:'M12 1l3 8 8 3-8 3-3 8-3-8-8-3 8-3ZM9 12l3-3 3 3-3 3Z',
    未知:'M7 8a5 5 0 1 1 8 4q-3 1-3 4m0 3v1'
};
export function terrain(name,kind=''){
    for(const [re,k] of [[/宝库|宝箱|藏宝/,'宝库'],[/书房|书库|图书/,'书库'],[/祭坛|神坛/,'祭坛'],[/阶梯|楼梯/,'楼梯'],[/寝室|卧室/,'卧室'],[/地牢|矿洞|地下|洞窟/,'地牢'],[/遗迹|神庙|废墟|大厅/,'遗迹'],[/森林|树林|林地|丛林|草原|荒野/,'野外'],[/城堡|要塞|营地|据点/,'据点'],[/城|镇|市街/,'城镇'],[/村|农庄/,'村落'],[/雪原|山|峰|岭/,'山地'],[/河|湖|港|海|溪/,'水域']]) if(re.test(name))return k;
    return Object.prototype.hasOwnProperty.call(paths,kind)?kind:'罗盘';
}
export function icon(k){
    return `<svg class="at-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[k]||paths.罗盘}"/></svg>`;
}
export function detail(){try{return Number(localStorage.getItem('woa.battle.visuals.v1'))||0}catch{return 0}}
const repeat=(n,fn)=>Array.from({length:n},(_,i)=>fn(i)).join('');
let uid=0;
export function horizon(name,kind='',text='',battle=false){
    const id='atlas'+(++uid);
    let seed=771;
    for(const c of String(name)) seed=Math.imul(seed^c.charCodeAt(0),16777619);
    const rnd=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
    const k=terrain(name,kind), cave=k==='地牢', lake=k==='水域', snow=/雪/.test(text), rain=/雨|雷/.test(text);
    const night=cave||/夜|星空|月光|入暮/.test(text);
    const colors=cave?['#110e21','#564061','#db916c']:night?['#0b1534','#3c577e','#9dbcce']:/夕|暮|黄昏|落日/.test(text)?['#312448','#bd5c5b','#ffd285']:rain||snow?['#293c53','#73869a','#d7d5cb']:/晨|黎明|破晓/.test(text)?['#384978','#b78e98','#ffdda2']:['#183950','#598c9f','#ffe0a6'];
    const ridge=(base,h,color)=>`<path fill="${color}" d="M0 190${repeat(21,i=>' L'+i*36+' '+Math.round(base-h*rnd()-Math.abs(i-10)*3))}V190Z"/>`;
    const pine=(x,y,h)=>`<path transform="translate(${x} ${y}) scale(${h/100})" d="M0-100L-14-61-6-64-21-38-11-41-28-10-3-14-3 0H3V-14L28-10 11-41 21-38 6-64 14-61Z"/>`;
    const tower=(x,y,h,w)=>`<g transform="translate(${x} ${y})"><path d="M0 0v-${h}l-3-2 ${w/2+3}-${w*1.9} ${w/2+3} ${w*1.9}-3 2V0Z"/><path stroke="#ffcf80" stroke-width="2" d="M${w/2} -${h-5}v5m0 7v3"/></g>`;
    const vista= k==='遗迹'||k==='祭坛'?'<path d="M0 0V-48h9V0h12v-72h-5v-9h75v9h-5V0H75v-72H56v39H45v-39H32V0h68v-24h11V0Z"/>':
        k==='村落'?repeat(6,i=>tower(i*20,0,10+rnd()*8,13)) :
        /城镇|据点|书库|宝库|卧室|楼梯/.test(k)?repeat(8,i=>tower(i*14,0,i===4?78:18+rnd()*33,10+rnd()*7)):
        lake?'<path d="M12 0h76l12-9H0ZM47-70v56H6Zm6 18v38h34Z"/>':
        k==='山地'?'<path d="M-60 0 20-78 40-61 66-116 159 0Z"/><path fill="#d5e4ed" d="M40-61 66-116 92-83 70-94 64-80 60-90Z"/>':
        repeat(13,i=>pine(i*10,0,42+rnd()*65));
    const side=repeat(40,i=>{const x=i%2?rnd()*190:720-rnd()*128;return pine(x,174,30+Math.abs(360-x)*rnd()*.36)});
    const drops=detail()===2?'':repeat(detail()===1?42:17,i=>`<path class="at-fall" style="animation-delay:-${i*.41}s" stroke="${snow?'#fff':rain?'#bad7f9':'#ffe5a1'}" stroke-linecap="round" stroke-width="${rain?1:2}" d="M${rnd()*720} ${rnd()*170}l${rain?'-3 9':'0 .2'}"/>`);
    return `<svg class="at-scene ${snow?'snow':rain?'rain':'glow'} ${/雷/.test(text)?'storm':''}" viewBox="0 0 720 180" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs><linearGradient id="${id}" x2="0" y2="1">${colors.map((c,i)=>`<stop offset="${i*.36}" stop-color="${c}"/>`).join('')}</linearGradient><radialGradient id="${id}sun"><stop stop-color="#fff7cb"/><stop offset="1" stop-color="#ffd998" stop-opacity="0"/></radialGradient></defs>
    <path fill="url(#${id})" d="M0 0h720v180H0z"/><circle cx="472" cy="57" r="96" fill="url(#${id}sun)" opacity=".5"/><circle cx="472" cy="57" r="21" fill="#fff0c7"/>
    ${night?repeat(60,()=>`<circle fill="#fff" opacity=".7" cx="${rnd()*720}" cy="${rnd()*80}" r=".8"/>`):''}
    ${ridge(126,42,'#536378')}${ridge(141,29,'#33475c')}
    <g transform="translate(482 141)" fill="#192d3d">${vista}</g>
    <path fill="#132637" d="M0 104Q170 134 274 151T526 132L720 120V190H0Z"/>
    ${lake?'<path d="M0 139H720V180H0Z" fill="#38667c"/>'+repeat(30,i=>`<path stroke="#eee0bf" opacity=".55" d="M${440+rnd()*150} ${140+i}h${rnd()*35}"/>`):''}
    <g fill="#0c1a28">${side}</g>
    ${cave?'<path d="M0 0H720V151L649 85 623 113 604 44 528 14 502 38 397 10 312 24 123 12 85 78 45 50 0 168Z" fill="#100f1b"/>':''}
    ${/雾|霭/.test(text+name)?'<path class="at-fog" opacity=".24" fill="#c2d6df" d="M-80 105Q48 85 160 107T375 112T752 121L754 132Q560 126 360 133T-80 125Z"/>':''}
    ${battle?'':drops}</svg>`;
}
const escape=x=>String(x??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
export function signButton(vm,s,extra=''){
    const room=vm.nodes.find(n=>n.node_id===s.target);
    const exit=s.kind==='exit', name=exit?'返回外部':room?.name||s.target||s.label;
    const glyph=exit?'出口':room&&!room.visited?'未知':terrain(name,s.kind==='facility'?'出口':'罗盘');
    const dir=s.direction||'附近';
    return `<button type="button" class="woa-sign at-sign ${extra}" data-woa-kind="${escape(s.kind)}" data-woa-target="${escape(s.target)}" data-woa-text="${escape(s.text)}" title="${escape(s.text)}">${icon(glyph)}<b>${escape(name)}</b><small>${escape(exit?'出口':(s.kind==='hidden'?'密道　':s.kind==='facility'?'进入　':'')+dir)}</small></button>`;
}
function localMap(vm,cur){
    if(!cur)return '';
    const adjacent=vm.signs.map(s=>vm.nodes.find(n=>n.node_id===s.target)).filter(Boolean);
    if(!adjacent.length)return '';
    const nodes=[cur,...adjacent];
    const axis=(key,size,pad)=>{
        const list=[...new Set(nodes.map(n=>n.grid_pos?.[key]))].sort((a,b)=>a-b);
        return n=>list.length<2?size/2:pad+list.indexOf(n.grid_pos?.[key])*(size-2*pad)/(list.length-1);
    };
    const x=axis('col',340,56),y=axis('row',135,21);
    return `<svg class="at-mini" viewBox="0 0 340 155" aria-label="相邻房间">${adjacent.map(n=>`<path d="M${x(cur)} ${y(cur)}L${x(n)} ${y(n)}" stroke="#cba96e" stroke-dasharray="4 3"/>`).join('')}
        ${nodes.map(n=>`<g transform="translate(${x(n)} ${y(n)})" fill="${n===cur?'#ffdb88':'#d1d6df'}"><circle r="11" fill="#141826" stroke="currentColor"/><path d="M0-8 6 0 0 8-6 0Z"/><text text-anchor="middle" y="25" font-size="11">${escape(n.name.slice(0,7))}</text></g>`).join('')}</svg>`;
}
export function waypost(vm,arrival=false){
    const open=vm.scene_mode==='OPEN', o=vm.open_state||{}, cur=vm.nodes.find(n=>n.node_id===vm.current_node_id);
    const name=open?vm.region.here:vm.facility_name;
    const signs=vm.signs.map(s=>signButton(vm,s));
    const weather=open?o.weather_and_temp:vm.alert_level;
    const trail=open?vm.full_coordinate.split('-').slice(0,-1).join('  ›  '):'当前房间  /  '+(cur?.name||'未知');
    return `<div class="at-post" data-detail="${detail()}" data-alert="${escape(open?'':weather)}">
    <div class="at-cover">${horizon(name,open?o.region_kind:'地牢',open?[weather,o.atmosphere].join(' '):'夜')}
        <div class="at-titles"><small>${escape(trail||(open?'开放区域':'封闭场所'))}</small><strong>${escape(name||'等待启程')}</strong>
        ${weather?`<span>${escape(weather)}</span>`:''}</div>
        ${arrival?`<div class="at-arrival">✦　抵达　✦<b>${escape(name)}</b></div>`:''}
    </div>
    ${open&&o.atmosphere?`<div class="at-story">${escape(o.atmosphere)}</div>`:''}
    ${open?'':localMap(vm,cur)}
    <div class="at-label">${open?'附近地点':'可行通路'}</div>
    <div class="at-signs">${signs.slice(0,6).join('')||'<small>暂无可前往的地点</small>'}</div>
    ${signs.length>6?`<details><summary>更多去处 · ${signs.length-6}</summary><div class="at-signs">${signs.slice(6).join('')}</div></details>`:''}
    <button type="button" class="at-open" data-woa-action="minimap">${icon('罗盘')}${open?'展开区域地图':'查看完整地图'}　›</button></div>`;
}
