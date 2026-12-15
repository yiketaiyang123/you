/**
 * ui/map_page.js — 地图页：两个页面切换，始终只显示一个（v6.0）
 * ============================================================================
 *   区域地图：开放场景（界面参考千千结）。坐标链面包屑 + 底图 + 附近地点点位 +
 *             地点列表。数据全部来自地点档案（state.place_archive）。
 *   导航地图：封闭场所，即原来的房间星图 / 房间详情 / 结构一览。
 * 由 state.scene_mode 决定默认落在哪一页：进入封闭场所 → 导航地图；离开 → 区域地图。
 * 玩家手动切过之后，场景不变就尊重玩家的选择。
 *
 * 约定：
 *  - 玩家只看得到防剧透视图（getViewModel）：未踏足的房间只留轮廓，未开启物件打码。
 *    「完整结构」不在地图页出现，只在设置页「数据与诊断」里看。
 *  - 不在封闭场所时，导航地图显示「自由探索吧，在你需要时他就会存在。」
 *  - 在封闭场所里时，区域地图保持进入前的样子、不更新，进入的场所高亮。
 *  - 底图：默认内置「羊皮纸 / 水墨」两套示意底图（ui/map_art.js，纯 SVG 不联网），
 *    因为真实地图的省道编号与村名对西幻 / 修仙题材太违和；现代 / 都市题材可在设置里
 *    切到联网真实地图，取不到瓦片就自动回落到羊皮纸。点位只表示相对方位，不是真实坐标。
 *
 * 兼容：不用 :scope / CSS.escape / :has / Array.at / structuredClone；esc() 转义。
 */
import { normalizeState, getViewModel, nearbyOf, placeNameOf, guessRegionKind } from '../core/state_machine.js';
import { loadMap } from '../core/storage_manager.js';
import { sendUserMessage } from '../core/st_adapter.js';
import { normalizeUiSettings, UI_DEFAULTS } from '../core/task_settings.js';
import { buildRegionArt, artStyleAttr } from './map_art.js';

import {icon,terrain,signButton,detail} from './atlas.js';
let atlasView=null;
function toolsFor(id){
    return `<div class="at-controls"><span>拖动查看</span>${[['−','缩小'],['◎','居中'],['+','放大']].map(([op,label])=>`<button type="button" data-zoom="${op}" data-plane="${id}" aria-label="${label}">${op}</button>`).join('')}</div>`;
}
function scalePlane(id,op){
    const plane=$('#'+id), frame=plane.parentElement;
    const old=Number(plane.dataset.scale||1);
    const scale=op==='◎'?1:Math.max(1,Math.min(3,old+(op==='+'?.5:-.5)));
    const pivot=(dim,scroll,client)=> (plane[dim] ? (frame[scroll]+frame[client]/2)/plane[dim] : .5);
    const x=pivot('offsetWidth','scrollLeft','clientWidth'),y=pivot('offsetHeight','scrollTop','clientHeight');
    plane.dataset.scale=scale;
    plane.style.width=plane.style.height='100%';
    if(scale>1){
        const w=plane.offsetWidth,h=plane.offsetHeight;
        plane.style.width=w*scale+'px';plane.style.height=h*scale+'px';
    }
    const center=plane.querySelector('.cur[data-wx-node],.cur[data-pin]')||plane.querySelector('.at-center');
    const aim=(a,b,v)=>op==='◎' && center?center[a]:plane[b]*v;
    frame.scrollLeft=aim('offsetLeft','offsetWidth',x)-frame.clientWidth/2;
    frame.scrollTop=aim('offsetTop','offsetHeight',y)-frame.clientHeight/2;
}
function bindDrag(el){
    let drag;
    el.addEventListener('pointerdown',e=>{
        if(e.pointerType!=='mouse'||e.button!==0)return;
        drag=[e.clientX,e.clientY,el.scrollLeft,el.scrollTop];
    });
    el.addEventListener('pointermove',e=>{
        if(!drag||!e.buttons)return;
        const dx=drag[0]-e.clientX,dy=drag[1]-e.clientY;
        if(Math.hypot(dx,dy)<5)return;
        el.setPointerCapture(e.pointerId);
        el.scrollLeft=drag[2]+dx;el.scrollTop=drag[3]+dy;
    });
    el.addEventListener('pointerup',()=>{drag=null});
}
function drawRegion(near,center,here,viewCoord,atCurrent){
    const {state}=cache;
    const archive=state.place_archive||{},log=state.travel_log||{};
    const known=[...new Set([...Object.keys(archive),...Object.keys(log),state.full_coordinate].filter(Boolean))];
    const coordOf=p=>p.full_coordinate||known.find(c=>c===viewCoord+'-'+p.name||c===viewCoord.split('-').slice(0,-1).concat(p.name).join('-'));
    const pos=markerPositions(near);
    const pins=near.map((p,i)=>{
        const visit=coordOf(p);
        const seen=visit && (log[visit]||archive[visit]);
        return `<button type="button" data-pin="${i}" class="at-pin ${p.name===here?'cur':seen?'seen':'mist'}" style="left:${pos[i].x}%;top:${pos[i].y}%" title="${esc(p.name)}">${icon(terrain(p.name,p.facility?'出口':''))}<span>${esc(p.name)}</span></button>`;
    }).join('');
    $('#wx-markers').innerHTML=`<svg class="at-road" viewBox="0 0 100 100" preserveAspectRatio="none"></svg>
    <div class="at-pin at-center ${center===here?'cur':''}" style="left:50%;top:50%">${icon('罗盘')}<span>${esc(center)}</span></div>${pins}`;

    $('#at-selection').hidden=true;
    atlasView={near,pos,here,atCurrent,coordOf};
    $('#at-book').innerHTML=`<summary>地点图鉴　·　${known.length} 处</summary>`+known.sort((a,b)=>String(log[b]?.at||'').localeCompare(String(log[a]?.at||''))).map(c=>{
        const date=log[c]?.at;
        const place=archive[c];
        return `<details><summary>${esc(placeNameOf(c))}<small>${date?esc(new Date(date).toLocaleString('zh-CN')):c===state.full_coordinate?'当前位置':'旧档'}</small></summary>
        <div>${esc(c)}${date?' · 记录到访 '+Number(log[c].count)+' 次':''}<br>${esc(place?.summary||'')}${place?.nearby?.length?'附近 · '+esc(place.nearby.map(p=>p.name).join('、')):''}</div></details>`;
    }).join('');
    scalePlane('at-land','◎');
}
function selectPin(i){
    if(!atlasView)return;
    const {near,pos,here,atCurrent,coordOf}=atlasView;
    const p=near[i];if(!p)return;
    const {x,y}=pos[i];
    for(const el of $$('[data-pin]'))el.classList.toggle('chosen',+el.dataset.pin===i);
    $('.at-road').innerHTML=`<path d="M50 50 Q${(x+50)/2+4} ${(y+50)/2-3} ${x} ${y}"/>`;
    const box=$('#at-selection'),c=coordOf(p);
    const info=cache.state.place_archive?.[c];
    const visit=cache.state.travel_log?.[c];
    const action=atCurrent&&p.name!==here&&!cache.vm.region.in_facility;
    box.hidden=false;
    box.innerHTML=`<div><b>${esc(p.name)}</b>　${esc(p.direction)} · ${p.name===here?'所在位置':visit||info?'已到访':'尚未到访'}<small>${esc(p.summary||info?.summary||'')}${visit?'  最近到访 '+esc(new Date(visit.at).toLocaleDateString('zh-CN')):''}</small></div>
    ${action?`<button type="button" data-wx-move="${esc(movementText(p))}">${p.facility?'进入':'前往'}　›</button>`:''}`;
}
let ctx = null;
let host = null;
let tab = 'region';           // region | nav
let lastMode = '';           // 上次渲染时的 scene_mode：变了才改默认页
let levelCoord = null;       // 面包屑里正在查看的层级（null = 当前这一级）
let selectedId = null;
let cache = null;            // { state, vm, map, regionMap }
let rendered = false;

function esc(x) { return ctx?.esc?.(x) ?? String(x ?? ''); }
function toast(m, t) { ctx?.toast?.(m, t); }
function $(sel) { return host?.querySelector(sel) ?? null; }
function $$(sel) { return Array.prototype.slice.call(host?.querySelectorAll(sel) ?? []); }
function arr(x) { return Array.isArray(x) ? x : []; }
function isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }

// AI 输出的深度层级枚举 → 玩家看得懂的中文
const TIER_LABEL = { outer: '外层', middle: '中层', core: '核心' };
function tierName(v) { const k = String(v ?? '').trim(); return TIER_LABEL[k] || k || '未分层'; }


// ---------------------------------------------------------------------------
// 骨架
// ---------------------------------------------------------------------------

function skeleton() {
    return '' +
      '<div class="wx-mode"><div class="wx-mico">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="#A6483F" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14M15 6v14"/></svg>' +
        '</div><div class="wx-mtxt"><b id="wx-mode-title">地图</b><span id="wx-mode-sub">读取中…</span></div>' +
        '<span class="wx-mtag" id="wx-mode-tag">开放</span></div>' +

      '<div class="wx-ptabs" id="wx-ptabs">' +
        '<button type="button" class="wx-ptab" data-wx-page="region">区域地图<small>开放场景 · 所在区域与附近地点</small></button>' +
        '<button type="button" class="wx-ptab" data-wx-page="nav">导航地图<small>封闭场所 · 房间与通路</small></button>' +
      '</div>' +

      /* 区域地图 */
      '<div id="wx-region-view">' +
        '<div class="wx-caps" id="wx-caps"></div>' +
        '<div class="wx-rmap" id="wx-rmap"><span class="at-north">N<br>✧</span><div class="at-plane" id="at-land">' +
          '<div class="wx-art" id="wx-art"></div>' +
          '<div class="wx-tiles" id="wx-tiles"></div>' +
          '<div id="wx-markers"></div>' +
          '</div><div class="wx-attr" id="wx-attr"></div>' +
        '</div>' +
        toolsFor('at-land')+'<aside id="at-selection" hidden></aside><details id="at-book"></details>'+
        '<div class="wx-sechead"><h3 id="wx-sec-title">附近地点</h3>' +
          '<span class="wx-secn" id="wx-place-count">0 处</span></div>' +
        '<div class="wx-plist" id="wx-places"></div>' +
      '</div>' +

      /* 导航地图 */
      '<div id="wx-nav-view" hidden>' +
        '<div class="wx-closed-head" id="wx-closed-head"><h3 id="wx-closed-name">封闭场所</h3>' +
          '<span class="wx-meta-txt" id="wx-closed-meta">读取中…</span>' +
          '<span class="wx-alert" id="wx-closed-alert">平静</span></div>' +
        '<div class="wx-coord"><div class="cl">当前坐标链</div>' +
          '<div class="cv" id="wx-coord">—</div>' +
          '<div class="cn">只到场所名，不含房间或节点名；由插件逐层维护</div></div>' +
        '<p class="wx-viewdesc" id="wx-view-desc">未踏足的房间只留下轮廓，未开启的物件不显内容；点房间看已探明部分的详情。</p>' +
        '<div class="wx-starmap" id="wx-starmap"><div class="at-plane" id="at-rooms">' +
          '<svg class="lines" id="wx-lines" viewBox="0 0 340 218" preserveAspectRatio="none" aria-hidden="true"></svg>' +
          '</div><div class="wx-compass"><span>N</span></div>' +
          '<div class="wx-legend-map" id="wx-legend"></div>' +
        '</div>' +
        toolsFor('at-rooms')+'<div class="at-signs" id="at-walk"></div>'+
        '<div class="wx-region" id="wx-region"></div>' +
        '<details class="wx-fold" id="wx-fold"><summary><span class="arw">›</span><span>结构一览</span></summary>' +
          '<div class="wx-fbody" id="wx-fold-body"></div></details>' +
        '<div id="wx-nav-empty"></div>' +
        '<button type="button" class="wx-leave" id="wx-leave">离开此处<small>收录这处场所，回到开放场景</small></button>' +
      '</div>' +

      '<div class="wx-foot" id="wx-map-foot">地图页 · 区域地图与导航地图切换</div>';
}

// ---------------------------------------------------------------------------
// 数据
// ---------------------------------------------------------------------------

async function loadData() {
    const state = normalizeState(await ctx.getState());
    const map = (state.scene_mode === 'CLOSED' && state.current_map_key)
        ? await loadMap(state.current_map_key) : null;
    const vm = getViewModel(state, map);
    let regionMap = UI_DEFAULTS.regionMap;
    try {
        const st = await ctx.getSettings();
        if (st) regionMap = normalizeUiSettings(st).regionMap;
    } catch (e) { /* 设置读不到就用默认值 */ }
    cache = { state, map, vm, regionMap };
    return cache;
}

// ---------------------------------------------------------------------------
// 区域地图：底图（联网瓦片，按地名固定一张装饰图）
// ---------------------------------------------------------------------------

function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h >>> 0;
}

/**
 * 按地名推出一张固定的瓦片拼图：中心点由地名哈希决定，每个地点的底图都不变。
 * 画布 768×512，中心点落在画布正中。返回 null 表示用不了（模板缺占位符 / 越界）。
 */
function tilePlan(seed, tpl) {
    const t = String(tpl ?? '').trim();
    if (!t || t.indexOf('{x}') === -1 || t.indexOf('{y}') === -1) return null;
    const z = 12, n = 1 << z, W = 768, H = 512;
    const lat = 18 + (hashStr(seed) % 2500) / 100;        // 18°N – 43°N
    const lon = 73 + (hashStr(seed + '#2') % 5000) / 100; // 73°E – 123°E
    const xr = (lon + 180) / 360 * n;
    const rad = lat * Math.PI / 180;
    const yr = (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * n;
    const cx = Math.floor(xr), cy = Math.floor(yr), fx = xr - cx, fy = yr - cy;
    const tiles = [];
    for (let kx = Math.floor(fx - 1.5); kx <= Math.ceil(1.5 + fx); kx++) {
        for (let ky = Math.floor(fy - 1); ky <= Math.ceil(1 + fy); ky++) {
            const ty = cy + ky;
            if (ty < 0 || ty >= n) return null;
            const tx = ((cx + kx) % n + n) % n;
            tiles.push({
                left: (W / 2 - fx * 256 + kx * 256) / W * 100,
                top: (H / 2 - fy * 256 + ky * 256) / H * 100,
                url: t.replace('{z}', String(z)).replace('{x}', String(tx)).replace('{y}', String(ty)),
            });
        }
    }
    return { tiles, attribution: /openstreetmap/i.test(t) ? '© OpenStreetMap contributors' : '底图来自网络' };
}

/**
 * 铺底图。两套内置示意底图（羊皮纸 / 水墨）由 ui/map_art.js 现算，不联网；
 * 只有设置里明确选了「联网真实地图」才去取瓦片，且**先铺内置底图**：
 * 瓦片没到 / 断网 / 被墙 / 模板写错，都留在内置底图上，不会出现空白。
 */
function renderBase(seed, kind) {
    const box = $('#wx-rmap');
    if (!box) return;
    const art = $('#wx-art');
    const holder = $('#wx-tiles');
    if (holder) { while (holder.firstChild) holder.removeChild(holder.firstChild); }
    const cfg = cache.regionMap || UI_DEFAULTS.regionMap;
    const style = cfg.style || 'parchment';
    const fallback = 'parchment';

    if (art) art.innerHTML = buildRegionArt(style === 'online' ? fallback : style, seed, kind);

    if (style !== 'online' || !holder) {
        box.classList.remove('online');
        $('#wx-attr').textContent = artStyleAttr(style === 'online' ? fallback : style);
        return;
    }

    const plan = tilePlan(seed, cfg.tileTemplate);
    if (!plan) {
        box.classList.remove('online');
        $('#wx-attr').textContent = artStyleAttr(fallback);
        return;
    }
    for (const t of plan.tiles) {
        const img = document.createElement('img');
        img.className = 'wx-tile';
        img.alt = '';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.style.left = t.left + '%';
        img.style.top = t.top + '%';
        img.style.width = (256 / 768 * 100) + '%';
        img.style.height = (256 / 512 * 100) + '%';
        // 任一块瓦片加载失败（断网 / 被墙 / 模板写错）：整张退回内置底图
        img.addEventListener('error', () => {
            box.classList.remove('online');
            const a = $('#wx-attr');
            if (a) a.textContent = artStyleAttr(fallback);
        }, { once: true });
        img.src = t.url;
        holder.appendChild(img);
    }
    box.classList.add('online');
    $('#wx-attr').textContent = plan.attribution;
}

// ---------------------------------------------------------------------------
// 区域地图：点位与列表
// ---------------------------------------------------------------------------

// 同方向多处地点沿同一扇区分排，保留相对方位。
const bearings=['北','东北','东','东南','南','西南','西','西北'];
function markerPositions(list){
    const slots=bearings.map(()=>[]);
    const unknown=[];
    list.forEach((p,i)=>{
        const index=bearings.indexOf(p.direction);
        if(index<0)unknown.push(i);else slots[index].push(i);
    });
    for(const i of unknown){
        const shortest=Math.min(...slots.map(x=>x.length));
        slots.find(x=>x.length===shortest).push(i);
    }
    const count=Math.max(1,...slots.map(x=>x.length));
    const out=[];
    slots.forEach((group,i)=>group.forEach((idx,j)=>{
        const t=i*Math.PI/4, radius=36*(count-j)/count;
        out[idx]={x:50+radius*Math.sin(t),y:50-radius*Math.cos(t)};
    }));
    const plane=$('#at-land');
    plane.style.minWidth=(count*300)+'px';
    plane.style.minHeight=(count*252)+'px';
    return out;
}

function movementText(p) {
    if (p.facility) return `决定进入${p.name}，走到入口处停下，准备探索内部。`;
    return p.direction !== '附近'
        ? `我往${p.direction}走，前往${p.name}，观察四周并继续探索。`
        : `前往${p.name}，观察四周并继续探索。`;
}

function renderRegionPage() {
    const { state, vm } = cache;
    const r = vm.region;
    const unlocated = !String(state.full_coordinate || '').trim();
    const tag = $('#wx-mode-tag');

    // 正在查看的层级：默认当前这一级；点了面包屑里的上级就看那一层
    const chain = arr(r.chain);
    let viewCoord = levelCoord;
    if (!viewCoord || !chain.some(c => c.full_coordinate === viewCoord)) viewCoord = r.coordinate;
    const atCurrent = viewCoord === r.coordinate;
    const viewIdx = chain.map(c => c.full_coordinate).indexOf(viewCoord);
    const childName = (viewIdx >= 0 && viewIdx < chain.length - 1) ? chain[viewIdx + 1].name : '';

    // 面包屑：坐标链由大到小；「区域」那一层单独描边，一眼能看出自己在哪个区域里
    const caps = $('#wx-caps');
    if (unlocated) {
        caps.innerHTML = '<span class="wx-cap on">等待启程</span>';
    } else {
        caps.innerHTML = chain.map(c => {
            const isRegion = r.region && c.full_coordinate === r.region.full_coordinate;
            return '<button type="button" class="wx-cap' + (c.full_coordinate === viewCoord ? ' on' : '') +
                (isRegion ? ' region' : '') + '" data-wx-level="' + esc(c.full_coordinate) + '">' +
                esc(c.name) + (isRegion ? '<i class="wx-cap-tag">区域</i>' : '') + '</button>';
        }).join('');
    }

    const centerName = atCurrent ? (r.here || '尚未定位') : (placeNameOf(viewCoord) || '尚未定位');
    const near = atCurrent ? arr(r.nearby) : nearbyOf(state, viewCoord);
    // 标出「你在这里」：当前层级 = 玩家所在的地点（在封闭场所里 = 进入的那处场所）；
    // 上级层级 = 往下通向玩家的那一层
    const hereName = atCurrent ? (r.focus || r.here) : childName;

    if (unlocated) {
        $('#at-selection').hidden=true; $('#at-book').innerHTML=''; atlasView=null;
        $('#wx-mode-title').textContent = '区域地图 · 尚未定位';
        $('#wx-mode-sub').textContent = '还没有拿到你所在的位置';
        tag.textContent = '开放'; tag.classList.remove('closed');
        renderBase('等待启程', '');
        $('#wx-markers').innerHTML = '';
        $('#wx-sec-title').textContent = '附近地点';
        $('#wx-place-count').textContent = '0 处';
        // 定位是「拦截你这轮行动 → 调基础任务 → 拿回位置」的结果。
        // 一直停在这里只有三种可能，空态里直接写清楚，省得去翻文档。
        $('#wx-places').innerHTML = '<div class="wx-empty"><b>还没有上报位置</b>' +
            '<span>每轮你发出行动后，插件会先拦下这次生成、调用「世界助手基础任务」，把你所在的区域与附近地点带回来。' +
            '如果一直停在这里，多半是这三种情况：① 还没配置可用的 API；② 功能与数据输入里没勾「地图与空间探索」；' +
            '③ 基础任务调用失败（顶部会有提示）。设置 → 数据与诊断 → 本轮收发全文 里能看到它到底有没有跑、回了什么。</span></div>';
        $('#wx-map-foot').textContent = '地图页 · 尚未定位 · 基础任务每轮上报位置';
        return;
    }

    // 标题带区域类型：城镇 / 村落 / 野外 / 山地 / 水域 / 遗迹 / 据点
    const kindOf = (name) => (r.region && r.region.name === name ? r.region.kind : guessRegionKind(name));
    const kind = kindOf(centerName) || '其他';
    const kindText = { 城镇: '城镇', 村落: '村落', 野外: '野外', 山地: '山地', 水域: '水域', 遗迹: '遗迹', 据点: '据点' }[kind] || '区域';
    $('#wx-mode-title').innerHTML = '区域地图 · ' + esc(centerName) +
        (atCurrent ? '' : '（上级区域）') +
        '<span class="wx-kind k-' + esc(kind) + '">' + esc(kindText) + '</span>';
    $('#wx-mode-sub').textContent = r.in_facility
        ? `你正在「${r.here}」里探索，区域地图保持进入前的样子`
        : [state.open_state?.weather_and_temp, state.open_state?.atmosphere].filter(Boolean).join(' · ') || '风平浪静，可自由行动';
    tag.textContent = r.in_facility ? '封闭中' : '开放';
    tag.classList.toggle('closed', !!r.in_facility);

    renderBase(viewCoord || centerName, r.region?.kind);

    drawRegion(near,centerName,hereName,viewCoord,atCurrent);

    // 地点列表
    $('#wx-sec-title').textContent = atCurrent ? '附近地点' : centerName + ' 的附近';
    $('#wx-place-count').textContent = near.length + ' 处';
    $('#wx-places').innerHTML = near.length
        ? near.map((p,i) => {
            const here = p.name === hereName;
            const sub = [p.direction, p.summary].filter(Boolean).join(' · ');
            // 每个地点的类型标签：让「城 / 村 / 山 / 水」在同一张列表里也分得开
            const pk = guessRegionKind(p.name);
            const ptag = pk !== '其他' && !p.facility ? '<span class="ptag">' + esc(pk) + '</span>' : '';
            return '<button type="button" class="wx-place' + (here ? ' here' : '') + '" data-inspect="' + i + '" title="' + esc(movementText(p)) + '">' +
              '<span class="pico">' + icon(terrain(p.name,pk)) + '</span>' +
              '<span class="ptx"><span class="pname">' + esc(p.name) + ptag + '</span><span class="psub">' + esc(here ? (r.in_facility && atCurrent ? '你在这里 · ' + sub : '你在这里') : sub) + '</span></span>' +
              (p.facility ? '<span class="pbadge">封闭场所</span>' : '') +
              '<span class="parr">›</span></button>';
        }).join('')
        : '<div class="wx-empty"><b>附近还没有记录地点</b><span>世界助手每轮会上报你附近的地点；推进几轮剧情后，它们会出现在这里，点一下就能出发。</span></div>';
    $('#wx-map-foot').textContent = atCurrent
        ? '地图页 · 区域地图 · 点位只表示相对方位，不是真实坐标'
        : '地图页 · 查看上级区域「' + centerName + '」· 点面包屑可回到当前所在';
}

// ---------------------------------------------------------------------------
// 导航地图：封闭场所（玩家所见）
// ---------------------------------------------------------------------------

// 用实际出现的行列排布，兼容零坐标和负坐标。

function renderStarmap(nodes, edges) {
    const map = $('#at-rooms');
    const cols=Array.from(new Set(nodes.map(n=>Number(n.grid_pos?.col)||0))).sort((a,b)=>a-b);
    const rows=Array.from(new Set(nodes.map(n=>Number(n.grid_pos?.row)||0))).sort((a,b)=>a-b);
    map.style.minWidth=Math.max(256,cols.length*90)+'px';
    map.style.minHeight=Math.max(250,rows.length*90)+'px';
    if (!map) return;
    for (const n of $$('#wx-starmap .wx-node')) { if (n.parentNode) n.parentNode.removeChild(n); }
    const pos = Object.create(null);
    for(const n of nodes) pos[n.node_id]={
        x:100*(cols.indexOf(Number(n.grid_pos?.col)||0)+.5)/cols.length,
        y:100*(rows.indexOf(Number(n.grid_pos?.row)||0)+.5)/rows.length
    };
    const svg = $('#wx-lines');
    svg.innerHTML = '';
    for (const e of edges) {
        const a = pos[e.from], b = pos[e.to];
        if (!a || !b) continue;
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', String(a.x * 3.4));
        line.setAttribute('y1', String(a.y * 2.18));
        line.setAttribute('x2', String(b.x * 3.4));
        line.setAttribute('y2', String(b.y * 2.18));
        const active=[e.from,e.to].includes(cache.state.current_node_id);
        line.setAttribute('stroke',e.hidden?'#bd8ef4':active?'#f1c27a':'#617591');
        if(active)line.classList.add('at-active');
        line.setAttribute('stroke-width', '2');
        if (e.hidden) line.setAttribute('stroke-dasharray', '4 4');
        svg.appendChild(line);
    }
    const cur = cache.state.current_node_id;
    for (const n of nodes) {
        const p = pos[n.node_id];
        if (!p) continue;
        let cls = 'wx-node ';
        if (n.node_id === cur) cls += 'cur';
        else if (n.is_hidden) cls += 'secret';
        else if (n.visited) cls += 'done';
        else cls += 'lock';
        if (n.node_id === selectedId) cls += ' sel';
        const div = document.createElement('button');
        div.type='button';
        div.className = cls;
        div.setAttribute('data-wx-node', n.node_id);
        div.style.left = p.x + '%';
        div.style.top = p.y + '%';
        const mark = n.node_id === cur ? '当前' : (n.is_hidden ? '隐秘' : '');
        div.innerHTML = icon(!n.visited&&cur!==n.node_id?'未知':n.is_exit_node?'出口':terrain(n.name,'遗迹'))+'<span class="nl">' + esc(n.name) + '</span>' +
            (mark ? '<span class="nmark">' + mark + '</span>' : '');
        if(n.visited && !n.cleared && n.rpg_elements.hostiles.length) div.classList.add('at-hostile');
        if(n.is_exit_node && n.visited) div.classList.add('at-exit');
        map.appendChild(div);
    }
    $('#wx-legend').innerHTML =
        '<span><i class="cur"></i>当前所在</span><span><i class="done"></i>已经过</span>' +
        '<span><i class="lock"></i>尚未踏足</span>';
}

function section(title, items, render) {
    const list = arr(items);
    if (!list.length) return '';
    return '<div class="wx-rsec"><h5>' + title + '</h5>' + list.map(render).join('') + '</div>';
}

function renderRoom(nodes) {
    const box = $('#wx-region');
    if (!box) return;
    let n = null;
    for (const x of nodes) { if (x.node_id === selectedId) { n = x; break; } }
    if (!n) n = nodes[0];
    if (!n) { box.innerHTML = '<div class="wx-locked"><b>暂无房间</b>这张地图还没有节点。</div>'; return; }
    const cur = cache.state.current_node_id;
    const state = n.node_id === cur ? '当前所在' : (n.is_hidden?'隐秘 · ':'')+(n.visited?'已经过':'尚未踏足');

    // 玩家视图：未踏足的明面房间不展开详情（防剧透）
    if (!n.visited && !n.is_hidden) {
        box.innerHTML = '<div class="wx-rtop"><b>' + esc(n.name) + '</b><span>' + state + '</span></div>' +
            '<div class="wx-locked"><b>尚未踏足，详情暂不可见</b>只知此处与已探明区域相连，其余留待亲至。</div>';
        return;
    }
    const re = isObj(n.rpg_elements) ? n.rpg_elements : {};
    let body = '<div class="wx-rbody"><p class="env">' + esc(n.env_description || '（暂无环境描述）') + '</p>' +
        '<div class="wx-kv">' +
          '<span class="wx-chip">' + esc(tierName(n.depth_tier)) + '</span>' +
          '<span class="wx-chip">格位 ' + esc(n.grid_pos?.row) + ',' + esc(n.grid_pos?.col) + '</span>' +
          (n.is_exit_node ? '<span class="wx-chip acc">出口</span>' : '') +
          (n.is_hidden ? '<span class="wx-chip acc">隐秘</span>' : '') +
          (n.visited ? '<span class="wx-chip ok">已经过</span>' : '<span class="wx-chip">尚未踏足</span>') +
        '</div>';
    body += section('敌对', re.hostiles, h =>
        '<p>· <span class="lb">' + esc(h.name) + '</span> ×' + esc(h.count ?? '?') + '　' +
        esc(h.level_info ?? h.level ?? '') + ' · ' + esc(h.state ?? '') +
        (h.tactics ? '<br><span style="color:var(--wx-sub)">' + esc(h.tactics) + '</span>' : '') + '</p>');
    body += section('在场者', re.neutrals, p =>
        '<p>· <span class="lb">' + esc(p.name) + '</span>　' + esc(p.profile ?? '') + '</p>');
    body += section('异动', re.events, e =>
        '<p>· <span class="lb">' + esc(e.title) + '</span>' + (e.resolved ? '（已了结）' : '') + '　' + esc(e.detail ?? '') + '</p>');
    body += section('物件', re.valuables, v => {
        const masked = String(v.contents ?? '').indexOf('？？？') !== -1;
        const content = (v.looted || masked)
            ? (masked ? '<span class="wx-masked">' + esc(v.contents) + '</span>' : esc(v.contents))
            : '<span class="wx-masked">未开启，内容未知</span>';
        return '<p>· <span class="lb">' + esc(v.carrier) + '</span>（' + (v.looted ? '已开启' : '未开启') + '）<br>' +
            content + (v.condition ? '<br><span style="color:var(--wx-sub)">开启条件：' + esc(v.condition) + '</span>' : '') + '</p>';
    });
    box.innerHTML = '<div class="wx-rtop"><b>' + esc(n.name) + '</b><span>' + state + '</span></div>' + body + '</div>';
}

function renderFold(nodes) {
    const box = $('#wx-fold-body');
    if (!box) return;
    const cur = cache.state.current_node_id;
    box.innerHTML = nodes.map(n => {
        const st = n.node_id === cur ? '当前所在' :
            (n.is_hidden ? '隐秘' : (n.visited ? '已经过' : '尚未踏足'));
        return '<div class="wx-frow"><span class="fid">' + esc(n.node_id) + '</span>' +
            '<span class="ftx">' + esc(n.name) + ' · ' + esc(tierName(n.depth_tier)) +
            ' · 格位 ' + esc(n.grid_pos?.row ?? '?') + ',' + esc(n.grid_pos?.col ?? '?') +
            (n.is_exit_node ? ' · 出口' : '') + '</span>' +
            '<span class="fstate">' + st + '</span></div>';
    }).join('') || '<p class="wx-hintline">暂无节点。</p>';
}

function renderNavPage() {
    const { state, vm, map } = cache;
    const tag = $('#wx-mode-tag');
    const empty = $('#wx-nav-empty');
    const closed = state.scene_mode === 'CLOSED' && isObj(map);

    // 不在封闭场所里：其余区块藏起来，只留一句话
    for (const sel of ['#wx-closed-head', '#wx-coord', '#wx-view-desc', '#wx-starmap', '#wx-region', '#wx-fold', '#wx-leave']) {
        const el = $(sel); if (el) el.hidden = !closed;
    }
    $('#at-rooms').parentElement.nextElementSibling.hidden=!closed;
    $('#at-walk').hidden=!closed;
    if (!closed) {
        $('#wx-mode-title').textContent = '导航地图';
        $('#wx-mode-sub').textContent = '当前不在封闭场所内';
        tag.textContent = '空闲'; tag.classList.remove('closed');
        empty.innerHTML = '<div class="wx-empty"><b>自由探索吧，在你需要时他就会存在。</b>' +
            '<span>走进矿洞、宅邸、遗迹这类封闭场所后，导航地图会自动绘制并呈现在这里；离开时自动存档，重游时直接调出。</span></div>';
        $('#wx-map-foot').textContent = '地图页 · 导航地图 · 尚未进入封闭场所';
        return;
    }
    empty.innerHTML = '';
    const nodes = arr(vm.nodes).map(n => ({ ...n, connected_to: [], hidden_connections: [] }));
    const edges = arr(vm.edges);
    $('#wx-mode-title').textContent = '导航地图 · ' + (vm.facility_name || '未知场所');
    $('#wx-mode-sub').textContent = state.last_visited_timestamp ? '重游 · 已调出上次保存的地图' : '地图已呈现在工作台';
    tag.textContent = '封闭'; tag.classList.add('closed');
    $('#wx-closed-name').textContent = vm.facility_name || '封闭场所';
    $('#wx-closed-meta').textContent = nodes.filter(n=>n.visited).length + ' / ' + nodes.length + ' 已探索 · ' + (map.danger_rating || '未评级');
    $('#wx-closed-alert').textContent = vm.alert_level || '平静';
    const seg = String(vm.full_coordinate || '').split('-');
    $('#wx-coord').innerHTML = esc(seg.slice(0, -1).join(' - ')) +
        (seg.length > 1 ? ' - ' : '') + '<em>' + esc(seg[seg.length - 1] || '') + '</em>';
    if (host.dataset.room!==state.current_node_id){selectedId=state.current_node_id;host.dataset.room=state.current_node_id;}
    if (!selectedId || !nodes.some(n => n.node_id === selectedId)) {
        selectedId = state.current_node_id || nodes[0]?.node_id || null;
    }
    $('#wx-nav-view').dataset.alert=vm.alert_level;
    $('#at-walk').innerHTML=vm.signs.filter(s=>s.kind!=='exit').map(s=>signButton(vm,s)).join('');
    renderStarmap(nodes, edges);
    scalePlane('at-rooms','◎');
    renderRoom(nodes);
    renderFold(nodes);
    $('#wx-map-foot').textContent = '地图页 · 导航地图 · 只显示你走过和看得到的部分';
}

// ---------------------------------------------------------------------------
// 刷新 / 事件
// ---------------------------------------------------------------------------

export async function refreshMap(c) {
    ctx = c ?? ctx;
    if (!ctx || !host || !rendered) return;
    try { await loadData(); } catch (e) {
        console.warn('[WOA][map] 状态读取失败', e);
        return;
    }
    // 场景变了才改默认页：进入封闭场所 → 导航地图；离开 → 区域地图。否则尊重玩家的选择。
    if(!host || !rendered)return;
    const mode = cache.state.scene_mode;
    host.dataset.detail=detail();
    if(cache.state.full_coordinate!==host.dataset.coordinate){
        levelCoord=selectedId=null;
        host.dataset.coordinate=cache.state.full_coordinate;
    }
    if (mode !== lastMode) {
        tab = mode === 'CLOSED' ? 'nav' : 'region';
        levelCoord = null;
        lastMode = mode;
    }
    for (const b of $$('#wx-ptabs [data-wx-page]')) b.classList.toggle('on', b.getAttribute('data-wx-page') === tab);
    const regionEl = $('#wx-region-view');
    const navEl = $('#wx-nav-view');
    if (regionEl) regionEl.hidden = tab !== 'region';
    if (navEl) navEl.hidden = tab !== 'nav';
    if (tab === 'region') renderRegionPage(); else renderNavPage();
}

function onClick(e) {
    const zoom=e.target.closest('[data-zoom]');
    if(zoom){scalePlane(zoom.dataset.plane,zoom.dataset.zoom);return}
    const pin=e.target.closest('[data-pin],[data-inspect]');
    if(pin){selectPin(Number(pin.dataset.pin??pin.dataset.inspect));if(pin.hasAttribute('data-inspect'))$('#at-selection').scrollIntoView({block:'nearest'});return}
    const page = e.target?.closest?.('[data-wx-page]');
    if (page) { tab = page.getAttribute('data-wx-page') === 'nav' ? 'nav' : 'region'; refreshMap(ctx); return; }

    const node = e.target?.closest?.('[data-wx-node]');
    if (node) {
        selectedId=node.dataset.wxNode;
        for(const el of $$('.wx-node')) el.classList.toggle('sel',el===node);
        renderRoom(cache.vm.nodes);
        $('#wx-region').scrollIntoView({block:'nearest'});
        return;
    }

    const cap = e.target?.closest?.('[data-wx-level]');
    if (cap) {
        const c = cap.getAttribute('data-wx-level');
        // 这一级没有档案可看时，只在面包屑上高亮；有档案（或就是当前这一级）才切换视图
        levelCoord = (cache.state.place_archive?.[c] || c === cache.vm.region.coordinate) ? c : null;
        if (levelCoord === null) toast('「' + cap.textContent + '」还没有到访记录', 'info');
        refreshMap(ctx);
        return;
    }

    const place = e.target?.closest?.('[data-wx-move]');
    if (place) {
        const text = place.getAttribute('data-wx-move');
        if (text) { const ok = sendUserMessage(text); if (!ok) toast('未找到输入框，请手动发送：' + text, 'warn'); }
        return;
    }

    if (e.target?.closest?.('#wx-leave')) { ctx.leave?.(); return; }
}

export function renderMap(c, hostEl) {
    ctx = c;
    host = hostEl;
    if (!host) return;
    host.classList.add('at-atlas');
    host.dataset.detail=detail();
    host.innerHTML = skeleton();
    bindDrag($('#wx-rmap')); bindDrag($('#wx-starmap'));
    rendered = true;
    host.addEventListener('click', onClick);
    refreshMap(ctx);
}

export function teardownMap() {
    try { host?.removeEventListener('click', onClick); } catch (_) { /* noop */ }
    atlasView=selectedId=null;host = null; ctx = null; cache = null; rendered = false; lastMode = ''; levelCoord = null; tab = 'region';
}

export default { renderMap, refreshMap, teardownMap };
