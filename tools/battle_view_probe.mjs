// 战斗取景探针：核对两套固定舞台在常见视窗下的成像（纯函数，不需要浏览器）。
//   node tools/battle_view_probe.mjs
// 舞台常量来自 ui/battle_camera.js；窗口只决定等比缩放 s 与居中偏移。
import { STAGE_WIDE, STAGE_TALL, stageFor, fitStage, rigShot, lens, spriteSize } from '../ui/battle_camera.js';

const DEG = Math.PI / 180;
const arena = (r) => Array.from({ length: 48 }, (_, i) => { const a = i / 48 * 2 * Math.PI; return [r * Math.cos(a), 0, r * Math.sin(a)]; });
const avg = (l) => l.reduce((s, r) => s + r.s, 0) / l.length;
const w1 = (n) => n.toFixed(0);
const fit = fitStage;

// 指标全部换算成屏幕 CSS px（基准舞台 s=1 时即舞台像素）。
function metrics(W, H, stage, pose = stage.pose) {
  const { s, offX, offY } = fit(stage, W, H);
  const raw = lens(stage.W, stage.H, pose);
  const pj = (p) => { const q = raw(p); return { x: q.x * s + offX, y: q.y * s + offY, depth: q.depth, scale: q.scale * s }; };
  const q = stage.form.map((p) => { const r = raw(p); return { ...pj(p), s: spriteSize(stage.W, stage.H, r) * s }; });
  const foes = q.slice(0, 9), allies = q.slice(9);
  const front = [...foes.slice(0, 3), ...allies.slice(0, 3)];
  const inside = (r) => r.depth > 1.5 && r.x - r.s / 2 >= 0 && r.x + r.s / 2 <= W && r.y >= r.s + 18 && r.y <= H - 11;
  const inFrame = q.filter(inside).length;
  const centerIn = q.filter((r) => r.depth > 1.5 && r.x > 0 && r.x < W && r.y > 0 && r.y < H).length;
  const ap = arena(13.5 * stage.ring).map(pj);
  const xs = ap.map((p) => p.x);
  const ringW = Math.max(...xs) - Math.min(...xs);
  const ringSeen = Math.min(1, W / ringW) * 100;
  const F = pose.focal * stage.W;
  return {
    s, fov: 2 * Math.atan(stage.W / 2 / F) / DEG, F: F * s, inFrame, centerIn, ringW: ringW / W * 100, ringSeen,
    unitX: [Math.min(...q.map((r) => r.x)), Math.max(...q.map((r) => r.x))],
    unitY: [Math.min(...q.map((r) => r.y)), Math.max(...q.map((r) => r.y))],
    foe: [Math.min(...foes.map((r) => r.s)), Math.max(...foes.map((r) => r.s))],
    ally: [Math.min(...allies.map((r) => r.s)), Math.max(...allies.map((r) => r.s))],
    minFront: Math.min(...front.map((r) => r.s)),
    ratio: avg(allies) / avg(foes),
  };
}

function row(tag, W, H, stage, pose) {
  const m = metrics(W, H, stage, pose);
  console.log(
    `${tag.padEnd(20)} ${String(W + 'x' + H).padEnd(9)} stage=${stage.id.padEnd(4)} s=${m.s.toFixed(2)} pitch=${w1(stage.pose.pitch / DEG)}° hFOV=${m.fov.toFixed(1)}° | ` +
    `入画 ${m.inFrame}/19（中心 ${m.centerIn}/19）| 法阵见 ${m.ringSeen.toFixed(0)}%(环宽 ${m.ringW.toFixed(0)}%) | 前排最低 ${w1(m.minFront)}px | ` +
    `敌 ${w1(m.foe[0])}-${w1(m.foe[1])} 我 ${w1(m.ally[0])}-${w1(m.ally[1])} 比${m.ratio.toFixed(2)} | ` +
    `单位 x[${w1(m.unitX[0])},${w1(m.unitX[1])}] y[${w1(m.unitY[0])},${w1(m.unitY[1])}]`
  );
}

console.log('\n[1] 固定舞台 @基准尺寸（s=1）');
row('横屏舞台 @基准', STAGE_WIDE.W, STAGE_WIDE.H, STAGE_WIDE);
row('竖屏舞台 @基准', STAGE_TALL.W, STAGE_TALL.H, STAGE_TALL);

console.log('\n[2] 真实战场窗口 → 选舞台 + 等比缩放');
for (const [W, H] of [[1372, 352], [1600, 300], [1080, 420], [892, 360], [1024, 600], [800, 493], [768, 800], [390, 844], [351, 411]]) {
  const st = stageFor(W, H);
  row('窗口', W, H, st);
}

console.log('\n[3] 出手镜头：横屏轻推最大值 / 竖屏恒为常量');
for (const st of [STAGE_WIDE, STAGE_TALL]) {
  let maxDx = 0, maxDz = 0, minIn = 19;
  for (let i = 0; i < st.form.length; i++) {
    const enemy = i < 9, actor = st.form[i];
    const front = enemy ? st.form.slice(9, 12) : st.form.slice(0, 3);
    for (const targets of [front, front.slice(0, 1), front.slice(1, 2), [front[0], front[2]]]) {
      const pose = rigShot(st, actor, targets);
      maxDx = Math.max(maxDx, Math.abs(pose.x - st.pose.x));
      maxDz = Math.max(maxDz, Math.abs(pose.z - st.pose.z));
      minIn = Math.min(minIn, metrics(st.W, st.H, st, pose).inFrame);
    }
  }
  console.log(`${st.id.padEnd(4)} 最大平移 dx=${maxDx.toFixed(2)} dz=${maxDz.toFixed(2)} | 出手态最少入画 ${minIn}/19`);
}
