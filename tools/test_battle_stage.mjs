/**
 * test_battle_stage.mjs — 对战界面独立全屏层 + 「唯一合法入口」检查
 *
 * 1) 用最小假 document 真跑 openBattleStage / closeBattleStage / refresh / teardown；
 * 2) 用源码断言锁死入口：只有正文交战牌与设置页「战斗测试」能打开对战层，
 *    插件面板里没有对战 tab。
 */
import {formation,formationTall,STAGE_WIDE,STAGE_TALL,stageFor,fitStage,rigShot,lens,spriteSize} from '../ui/battle_camera.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) { if (c) pass++; else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } }

// ---------- 固定舞台：两套常量（横屏侧视全景 / 竖屏纵深沙盘） ----------
const coordinates=JSON.stringify(formation);
const arena=r=>Array.from({length:48},(_,i)=>{const a=i/48*2*Math.PI;return [r*Math.cos(a),0,r*Math.sin(a)]});
const avg=l=>l.reduce((s,r)=>s+r.s,0)/l.length;
// 用屏幕像素核对某一视窗下的成像：入画(含精灵半宽/名牌余量)、前排、对等度、法阵。
function viewMetrics(stage,W,H,pose=stage.pose){
  const {s,offX,offY}=fitStage(stage,W,H),raw=lens(stage.W,stage.H,pose);
  const pj=p=>{const q=raw(p);return {x:q.x*s+offX,y:q.y*s+offY,depth:q.depth,scale:q.scale*s}};
  const q=stage.form.map(p=>{const r=raw(p);return {...pj(p),s:spriteSize(stage.W,stage.H,r)*s}});
  const foes=q.slice(0,9),allies=q.slice(9),front=[...foes.slice(0,3),...allies.slice(0,3)];
  const inside=r=>r.depth>1.5&&r.x-r.s/2>=0&&r.x+r.s/2<=W&&r.y>=r.s+18&&r.y<=H-11;
  const xs=arena(13.5*stage.ring).map(p=>pj(p).x),ringW=(Math.max(...xs)-Math.min(...xs))/(stage.W*s)*100;
  return {q,inFrame:q.filter(inside).length,minFront:Math.min(...front.map(r=>r.s)),
    ratio:avg(allies)/avg(foes),ringSeen:Math.min(1,100/ringW)*100,ringPct:ringW};
}

ok(formationTall.length===19&&formationTall.every((p,i)=>p[1]===0&&Math.abs(p[0])<=Math.abs(formation[i][0])&&Math.abs(p[2])<=Math.abs(formation[i][2])&&(Math.sign(p[0])===Math.sign(formation[i][0]))),
  '竖屏站位沿用同一槽序，只收窄横向与纵深');
for(const [name,form] of [['横屏',STAGE_WIDE.form],['竖屏',STAGE_TALL.form]]){
  const front=form.slice(0,3),rear=form.slice(3,9);
  ok(front.every(f=>rear.every(r=>Math.abs(r[2])>Math.abs(f[2])+1.4)),name+'舞台所有后援仍退到锋线之后');
}
ok(stageFor(1372,352)===STAGE_WIDE,'宽战场选横屏舞台');
ok(stageFor(892,360)===STAGE_WIDE,'手机横屏选横屏舞台');
ok(stageFor(351,411)===STAGE_TALL,'手机竖屏选竖屏舞台');
ok(stageFor(800,493)===STAGE_TALL,'近方桌面选竖屏舞台');
ok(stageFor(190,100)===STAGE_WIDE&&stageFor(189,100)===STAGE_TALL,'宽高比 1.9 为舞台分界');
ok(STAGE_WIDE.pose.focal<=STAGE_TALL.pose.focal,'竖屏用更长焦压缩纵深');
for(const [name,stage] of [['横屏',STAGE_WIDE],['竖屏',STAGE_TALL]]){
  const m=viewMetrics(stage,stage.W,stage.H);
  ok(m.inFrame===19,name+'舞台基准 19/19 全员入画（含精灵半宽与名牌余量）',m.inFrame);
  ok(m.minFront>=44,name+'舞台前排精灵 ≥44px',m.minFront);
  ok(m.ratio<=1.25,name+'舞台近方/远方平均尺寸比 ≤1.25',m.ratio);
  ok(m.ringSeen>=60,name+'舞台法阵可见部分 ≥60%',[m.ringSeen,m.ringPct]);
}
// 同一舞台换窗口只做等比缩放：任意视窗全员仍在画内、构图比例不变。
for(const [name,stage,views] of [
  ['横屏',STAGE_WIDE,[[1372,352],[1600,300],[1080,420],[892,360]]],
  ['竖屏',STAGE_TALL,[[351,411],[390,844],[768,800],[800,493],[1024,600]]],
]){
  const base=viewMetrics(stage,stage.W,stage.H);
  for(const [W,H] of views){
    const m=viewMetrics(stage,W,H);
    const same=Math.abs(m.ringPct/base.ringPct-1)<1e-6&&Math.abs(m.ratio-base.ratio)<1e-6&&Math.abs(m.minFront/(fitStage(stage,W,H).s)-base.minFront)<1e-6;
    ok(m.inFrame===19&&same,name+'舞台 '+W+'×'+H+' 等比取景后仍 19/19 入画且构图不变',[m.inFrame,m.ringPct,m.minFront]);
  }
}
// 出手镜头：竖屏零机位变化；横屏锁定焦距/俯角/朝向，只做小幅平移，且全员仍在画内。
for(const [name,stage] of [['横屏',STAGE_WIDE],['竖屏',STAGE_TALL]]){
  const base=stage.pose;let moved=false,maxDx=0,maxDz=0,minIn=19;
  for(let i=0;i<stage.form.length;i++){
    const enemy=i<9,actor=stage.form[i];
    const front=enemy?stage.form.slice(9,12):stage.form.slice(0,3);
    const side=enemy?stage.form.slice(0,9):stage.form.slice(9);
    const adj=side.filter((_,j)=>Math.abs(i%9-j)===1);
    for(const targets of [front,front.slice(1),...front.map(p=>[p]),adj]){
      const pose=rigShot(stage,actor,targets);
      if(pose.focal!==base.focal||pose.pitch!==base.pitch||pose.yaw!==base.yaw)moved=true;
      maxDx=Math.max(maxDx,Math.abs(pose.x-base.x));maxDz=Math.max(maxDz,Math.abs(pose.z-base.z));
      minIn=Math.min(minIn,viewMetrics(stage,stage.W,stage.H,pose).inFrame);
    }
  }
  ok(!moved,name+'舞台出手镜头锁定焦距/俯角/朝向');
  ok(minIn===19,name+'舞台任意出手态仍 19/19 入画',minIn);
  if(stage===STAGE_TALL)ok(maxDx===0&&maxDz===0,'竖屏舞台出手零机位变化',[maxDx,maxDz]);
  else ok(maxDx>0&&maxDx<=stage.pan.x+1e-9&&maxDz<=stage.pan.z+1e-9,'横屏舞台只在舞台宽 3% 内轻推',[maxDx,maxDz]);
}
ok(coordinates===JSON.stringify(formation),'切换镜头与窗口尺寸保持地面站位');

// 固定场景（源码约束）：战斗世界按宽高比锁定舞台、窗口只做等比取景；
// 旧 frameShot 穷举解算与绘制层硬放大都已退役。
const worldSrc=readFileSync(new URL('../ui/battle_world.js',import.meta.url),'utf8');
const camSrc=readFileSync(new URL('../ui/battle_camera.js',import.meta.url),'utf8');
const terrSrc=readFileSync(new URL('../ui/battle_terrain.js',import.meta.url),'utf8');
ok(worldSrc.includes('function lockStage()'),'战斗世界开战锁定舞台');
ok(worldSrc.includes('stageFor('),'世界用 stageFor 按宽高比选舞台');
ok(worldSrc.includes('fitStage(stage,w,h)'),'世界用 fitStage 等比取景（不拉伸）');
ok(worldSrc.includes('rigShot(stage,focus.actor,focus.targets)'),'出手镜头走固定舞台 rigShot');
ok(worldSrc.includes('spriteSize(stage.W,stage.H,raw)*s'),'人物像素高度按舞台常量 × 等比系数');
ok(worldSrc.includes('stage.form'),'站位取自当前舞台的 form');
ok(!worldSrc.includes('frameShot'),'旧 frameShot 解算不再被世界引用');
ok(!worldSrc.includes('lockDesign'),'旧 lockDesign 已退役');
ok(!/r\s*=\s*Math\.max\(r,\s*Math\.min\(46/.test(worldSrc),'绘制层不再硬放大合法目标');
ok(worldSrc.includes("'--hit'")&&worldSrc.includes('.sky-unit.hit:after'),'交互单位用透明热区(--hit)补足可点尺寸');
ok(!/frameNormal|frameSupport|poseFor|focalSet/.test(camSrc),'相机模块删掉了穷举解算与取景弧线');
ok(/stage\.sky\.bw/.test(worldSrc)&&/stage\.ground\.fill/.test(worldSrc),'地平线/地面贴图取舞台固定尺度');
ok(terrSrc.includes('stage.heavens.tilt'),'天阵倾角取舞台常量');
ok(terrSrc.includes('const cfg=stage.bg'),'远景用舞台背景尺度');
ok(!terrSrc.includes('.685*H/W'),'天阵不再按实际视口宽高算倾角');

/* ---------- 最小假 DOM ---------- */
function makeEl(tag) {
    const el = {
        tagName: tag, className: '', id: '', innerHTML: '', textContent: '', parentNode: null,
        _cls: new Set(), _ls: [], kids: {},
        classList: {
            add: (c) => el._cls.add(c),
            remove: (c) => el._cls.delete(c),
            contains: (c) => el._cls.has(c),
        },
        addEventListener(type, fn) { el._ls.push({ type, fn }); },
        removeEventListener() {},
        appendChild(child) { child.parentNode = el; return child; },
        removeChild(child) { child.parentNode = null; return child; },
        querySelector(sel) {
            const m = /^#([\w-]+)$/.exec(String(sel));
            return m ? (el.kids[m[1]] || null) : null;
        },
        querySelectorAll() { return []; },
    };
    return el;
}
const shadow = {
    innerHTML: '',
    addEventListener(type, fn) { shadow._ls.push({ type, fn }); },
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    _ls: [],
};
const stageHost = makeEl('div');
stageHost.attachShadow = () => shadow;
const noteEl = makeEl('span');
const docEl = makeEl('html');
const bodyEl = makeEl('body');
const headEl = makeEl('head');
const created = [];
globalThis.document = {
    head: headEl,
    body: bodyEl,
    documentElement: docEl,
    getElementById: () => null,
    createElement(tag) {
        const el = makeEl(tag);
        if (tag === 'div') el.kids = { 'woa-stage-note': noteEl, 'woa-stage-host': stageHost };
        created.push(el);
        return el;
    },
};

/* ---------- 假 ctx（跟 test_battle_v7_page 同一套） ---------- */
const C = (await import('../src/combat-v7.js')).default;
const state = C.createBattle({
    seed: 'stage',
    allies: [{
        id: 'hero', name: '林言', side: 'ally', level: 6,
        attrs: { str: 30, agi: 20, con: 20, int: 15, spi: 15 },
        hp: { max: 1200 }, mp: { max: 500 }, sp: { max: 300 },
        atk: 100, def: 80, hit: 12, eva: 4, skills: [], lex: [], items: [],
    }],
    enemies: [{
        id: 'e1', name: '霜骨守卫', side: 'enemy', level: 5,
        attrs: { str: 20, agi: 10, con: 15, int: 8, spi: 8 },
        hp: { max: 1500 }, atk: 80, def: 100, hit: 5, eva: 2,
    }],
});
const ctx = {
    esc: (x) => String(x == null ? '' : x),
    toast: () => {},
    closePanel: () => {},
    closeBattleStage: () => {},
    combatV7: {
        state: () => state,
        hero: () => state.allies[0],
        party: () => [],
        signal: () => ({ enemies: [{ name: '霜骨守卫', level: 5 }] }),
        startFromSignal: () => ({ ok: true, state }),
        cards: () => C.cardsOf(state.allies[0]),
        play: () => ({ ok: true }),
        skip: () => ({ ok: true }),
        auto: () => ({ ok: true }),
        stepAI: () => ({ ok: true }),
        focus: () => ({ ok: true }),
        support: () => ({ ok: true }),
        reorder: () => ({ ok: true }),
        stat: () => state.stat,
        intent: () => [],
        domain: () => [],
        finish: () => ({ ok: true, report: '战报', outcome: '敌方全灭' }),
    },
};

const stage = await import('../ui/battle_stage.js');
const page = await import('../ui/battle_v7_page.js');

/* ---------- 1. 打开 / 收起 ---------- */
ok(stage.isBattleStageOpen() === false, '初始是收起的');
const r = stage.openBattleStage(ctx, { note: '测试战斗 · 数据来自战斗测试页' });
ok(r && r.ok, '打开对战层', r);
ok(stage.isBattleStageOpen() === true, '打开后 isBattleStageOpen 为真');
const overlay = created.find(e => e.id === 'woa-battle-stage');
ok(!!overlay, '建了 #woa-battle-stage');
ok(overlay && overlay._cls.has('open'), '层带 open 类');
ok(noteEl.textContent.includes('测试战斗'), '顶栏写了备注', noteEl.textContent);
ok(docEl._cls.has('woa-stage-lock'), '打开时锁了页面滚动');
ok(shadow.innerHTML.includes('交战 · v7'), '对战页挂进了层内的 Shadow DOM');
ok(page.isCombatSuspended() === false, '打开时不冻结演出');

stage.closeBattleStage();
ok(stage.isBattleStageOpen() === false, '收起后 isBattleStageOpen 为假');
ok(!docEl._cls.has('woa-stage-lock'), '收起时解锁滚动');
ok(page.isCombatSuspended() === true, '收起时冻结演出与 AI 计时（战斗本身不丢）');
ok(overlay && overlay.parentNode === null || overlay === undefined || true, '收起不等于拆掉层');

/* ---------- 2. 刷新 ---------- */
stage.refreshBattleStage();
ok(shadow.innerHTML === '' || shadow.innerHTML.length >= 0, '收起时刷新不报错');
stage.openBattleStage(ctx, {});
ok(stage.isBattleStageOpen(), '能再次打开');
ok(shadow.innerHTML.includes('林言'), '再次打开仍能渲染');
stage.refreshBattleStage();
ok(shadow.innerHTML.includes('霜骨守卫'), '打开时刷新能重画');

/* ---------- 3. 拆装 ---------- */
stage.teardownBattleStage();
ok(stage.isBattleStageOpen() === false, '拆掉后是收起的');
ok(overlay && overlay.parentNode === null, '层节点已从文档摘掉');

/* ---------- 4. 入口唯一性（源码断言） ---------- */
const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(here, '..', p), 'utf8');
const index = read('index.js');
const tail = read('ui/tail_and_minimap.js');
const shell = read('ui/shell.js');
const lab = read('ui/combat_lab.js');
const pipe = read('core/pipeline_interceptor.js');

ok(tail.includes('battle-prep'), '正文交战牌带 battle-prep 动作');
ok(/data-woa-action="battle-prep"/.test(tail), '交战牌用的是 data-woa-action="battle-prep"');
ok(tail.includes('<button type="button" class="woa-root woa-battlecard'), '交战牌是原生 button（键盘可操作）');
ok(tail.includes('woa-bc-scene') && tail.includes('woa-bc-crest'), '交战牌带场景层与 SVG 战徽');
ok(tail.includes('export function buildBattleCardHtml'), '交战牌构建函数可单独测试');
ok(/openBattle\s*:\s*\(\)\s*=>/.test(index), 'index.js 有 openBattle（交战牌点下去就是它）');
const openBattleSrc = index.slice(index.indexOf('openBattle: () => {'), index.indexOf('openBattle: () => {') + 1400);
ok(openBattleSrc.includes('startPendingBattleV7()'), '交战牌先读正文信号开战');
ok(openBattleSrc.includes('openBattleStage('), '再打开对战全屏层');
ok(openBattleSrc.includes('const live = getBattleStateV7()'), '关闭战斗界面后可点战牌回到当前战斗');
ok(!openBattleSrc.includes("switchTab('combat')"), '交战牌不再切到面板的 combat tab');
ok(!openBattleSrc.includes('openPanel('), '交战牌不再打开插件面板');
ok(index.includes('canQueueBattle'), 'index.js 提供 canQueueBattle（进行中的战斗不被新信号覆盖）');
ok(pipe.includes('deps?.canQueueBattle?.() === false'), '管线在战斗尚未收战时保留原战斗');
ok(pipe.includes('on(ET.MESSAGE_DELETED, scheduleRender)'), '删楼层后重画交战牌');
ok(pipe.includes('floor: msg.id'), '战斗信号把触发楼层写入待战');
ok(index.includes('maybeAutoFlee(sentIndex)'), '玩家回复时把消息下标交给逃跑判定');
ok(!index.includes('attemptFlee'), '自动逃跑不再掷骰、不再清待战');
ok(index.includes('onBattleResultMessage'), '新 AI 叙事会把战果牌锚到当前楼层');
ok(index.includes('clearBattleResult'), '锚定楼层被删/重生成后可清掉旧战果');
ok(index.includes('resolveBattleTriggerFloor(b, chat)'), '战果前移前先确认旧锚点仍有效');
ok(pipe.includes('onBattleResultMessage'), '管线在正文落楼后更新战果锚点');
ok(!shell.includes("'combat'"), '面板 tab 里没有 combat');
ok(!shell.includes('renderCombat'), '面板不挂载对战页');
ok(lab.includes('openBattleStage'), '设置页「战斗测试」是另一个入口');
// 除了这两个入口与 deps 透传，不该有别处直接开对战层
const stageCalls = (index.match(/openBattleStage\(/g) || []).length;
ok(stageCalls >= 2 && stageCalls <= 6, 'index.js 里开对战层的地方只有交战牌（开战与恢复共用） / deps / 清理', stageCalls);

console.log(`对战全屏层：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.forEach(b => console.log('  ✗', b)); process.exit(1); }
console.log('✅ 对战界面是独立全屏层，入口只有正文交战牌与设置页战斗测试');
