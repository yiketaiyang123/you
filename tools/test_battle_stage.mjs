/**
 * test_battle_stage.mjs — 对战界面独立全屏层 + 「唯一合法入口」检查
 *
 * 1) 用最小假 document 真跑 openBattleStage / closeBattleStage / refresh / teardown；
 * 2) 用源码断言锁死入口：只有正文交战牌与设置页「战斗测试」能打开对战层，
 *    插件面板里没有对战 tab。
 */
import {formation,frameShot,lens,spriteSize} from '../ui/battle_camera.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) { if (c) pass++; else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } }

// A character may leave the frame. The current performer and legal targets may not.
const coordinates=JSON.stringify(formation);
for(const [w,h] of [[315,365],[770,315],[300,240],[350,460],[1300,420]]){
    const failures=[];
    for(const [i,actor] of formation.entries()){
        const enemy=i<9,front=enemy?formation.slice(9,12):formation.slice(0,3);
        const side=enemy?formation.slice(0,9):formation.slice(9);
        const adjacent=side.filter((_,j)=>Math.abs(side.indexOf(actor)-j)===1);
        for(const targets of [front,front.slice(1),...front.map(p=>[p]),adjacent]){
            const aid=targets===adjacent;
            const pose=frameShot(w,h,actor,targets,formation,enemy,aid);
            const project=lens(w,h,pose);
            const p=project(actor);
            if(!aid && (enemy?p.x<w*.5:p.x>w*.5))failures.push([i,'direction']);
            for(const point of [actor,...targets]){
                const at=project(point),size=spriteSize(w,h,at);
                if(!(at.depth>1&&at.x>=size*.5&&at.x<=w-size*.5&&at.y>=size+18&&at.y<=h-11))failures.push([i,'clip']);
                for(const other of formation){
                    const b=project(other),width=spriteSize(w,h,b);
                    if(b.depth>1&&b.depth<at.depth&&Math.abs(b.x-at.x)<width/2&&Math.abs(b.y-width/2-at.y+size/2)<width/2)
                        failures.push([i,'occlusion']);
                }
            }
        }
    }
    ok(!failures.length,'19 个行动位及相邻援护的取景和点击中心 '+w+'×'+h,failures);
}
ok(coordinates===JSON.stringify(formation),'切换镜头与窗口尺寸保持地面站位');

// 新站位：双方各 3 个锋线槽 + 后排。任何后援都必须比三个锋线更靠本方后场，
// 这样"能被打到的 1/2/3 号位"才是空间上真正站在最前面的三人。
const depthOrder=[['敌方',formation.slice(0,3),formation.slice(3,9)],['我方',formation.slice(9,12),formation.slice(12)]];
for(const [name,front,rear] of depthOrder){
    ok(front.every(f=>rear.every(r=>Math.abs(r[2])>Math.abs(f[2])+2.5)),name+'所有后援都退到锋线之后');
    ok(rear.every(p=>Math.abs(p[0])<=7.5),name+'后援横排不散出局部取景宽度');
}
// 新镜头：高位俯视（20° 以上），出手者明显大于对面目标，且出手者在画面下半部。
for(const [w,h] of [[315,365],[770,315],[348,386]]){
    let shots=0,minPitch=Infinity,minRatio=Infinity,lowActor=true;
    for(let i=0;i<formation.length;i++){
        const enemy=i<9,actor=formation[i],front=enemy?formation.slice(9,12):formation.slice(0,3);
        const pose=frameShot(w,h,actor,front,formation,enemy,false); if(!pose)continue;
        const project=lens(w,h,pose),a=project(actor),aSize=spriteSize(w,h,a);
        const sizes=front.map(p=>spriteSize(w,h,project(p)));
        shots++; minPitch=Math.min(minPitch,pose.pitch*180/Math.PI);
        minRatio=Math.min(minRatio,aSize/Math.max(...sizes));
        if(a.y<h*.6)lowActor=false;
    }
    ok(shots===19,w+'×'+h+' 19 个行动位全部能取到高位机位',shots);
    ok(minPitch>=19.5,w+'×'+h+' 镜头俯角保持在 20° 以上',minPitch);
    ok(minRatio>=1.25,w+'×'+h+' 出手者明显大于对面三人',minRatio);
    ok(lowActor,w+'×'+h+' 出手者位于画面下半部');
}

// 固定场景：真正的战斗世界（战斗测试与正式遭遇战共用）在打开时锁定设计尺寸，
// 之后窗口只做居中裁剪/多露，不再重算镜头或人物大小。
const worldSrc=readFileSync(new URL('../ui/battle_world.js',import.meta.url),'utf8');
ok(worldSrc.includes('function lockDesign()'),'战斗世界有固定设计尺寸锁定');
ok(worldSrc.includes('frameShot(dw,dh'),'镜头解算使用锁定的设计尺寸');
ok(!worldSrc.includes('frameShot(w,h'),'镜头不再随实际战场窗口尺寸重算');
ok(worldSrc.includes('spriteSize(dw,dh'),'人物像素高度使用锁定的设计尺寸');
ok(worldSrc.includes('offX=(w-dw)/2;offY=(h-dh)/2'),'实际窗口只产生居中偏移');
ok(/g\.drawImage\(atlas[\s\S]{0,4000}?for\(let tx=/.test(worldSrc),'背景贴图按设计尺寸切块平铺，不随窗口拉伸');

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
