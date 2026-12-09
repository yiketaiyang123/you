/**
 * tools/preview_injection.mjs — 生成注入格式离线预览
 *   node tools/preview_injection.mjs
 * 输出 docs/preview_injection.html
 *
 * 每个场景左右两栏：
 *   左 = 玩家在聊天界面里看到的（宿主正则抹掉之后）
 *   右 = 正文 AI 实际读到的（消息原文）
 * 数据全部由 core/injector.js 真实拼出，不是手写样例。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compose, section } from '../core/injector.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 与 ui/hide_injection.js 一致的三条 markdownOnly 规则 */
const RENDER_BODY = /\n*以下为工具插件执行结果[\s\S]*$/;
const RENDER_BODY_CALC = /\n*以下是工具插件计算结构[\s\S]*$/;
const RENDER_BODY_OLD = /\n*<插件注入>[\s\S]*$/;
const RENDER_WRAP = /\n*<用户本轮输入>\n[\s\S]*?\n<\/用户本轮输入>/g;
const render = s => String(s).replace(RENDER_BODY, '').replace(RENDER_BODY_CALC, '')
    .replace(RENDER_BODY_OLD, '').replace(RENDER_WRAP, '').trim();

const CRAFT = '{{user}}消耗霜铁锭×2、冰髓×1，以锻造之法成功制作【霜铁长剑】（稀有），成色极佳，几无瑕疵。\n'
    + '（制作检定：力量 20 + 力量检定 5 + 生产检定 7 + d20 12 = 44 ／ DC 23；精益求精）\n'
    + '【霜铁长剑】稀有·武器 ｜ 攻击 176 ｜ 词条：固定伤害+163、力量检定+1 ｜ 特效：灼烧';

const BATTLE = '{{user}}命中检定 41 ／ 霜狼闪避 22 → 评级 1.6，伤害 282；霜狼 HP 420 → 138。\n'
    + '霜狼反扑失手（8 ／ 闪避 24）。';

const SCENES = [
    {
        tag: '单类 · 生产',
        note: '只有一类操作时不带场所句——「{{user}}消耗……制作……」主谓宾齐全。',
        text: '我把材料摆上砧台，抡起锤子。',
        items: [{ group: 'craft', blocks: [CRAFT] }],
    },
    {
        tag: '单类 · 物品',
        note: '穿戴/卸下/使用是短句，前面补一句「在哪儿、干了什么」，AI 才知道语境。',
        text: '我把旧剑解下来，换上刚打好那把。',
        items: [{ group: 'item', blocks: [section('equip.equip', ['装备「霜刃」（右手），卸下了原位的「旧剑」'])] }],
    },
    {
        tag: '单类 · 战斗',
        note: '战斗块自带数值与结果，要求写成一段流畅叙事，不补场所句。',
        text: '我迎上去，剑锋压住它的扑势。',
        items: [{ group: 'battle', blocks: [BATTLE] }],
    },
    {
        tag: '同类合并',
        note: '一轮里既穿戴又喝药 → 同一个 <物品调整与使用> 块，块内按操作顺序排列。',
        text: '我一边绑紧护腕，一边灌了口药。',
        items: [{
            group: 'item',
            blocks: [
                section('equip.equip', ['装备「霜刃」（右手），卸下了原位的「旧剑」']),
                section('bag.use', ['饮下「治疗药水」×1，HP 1280 → 1400']),
            ],
        }],
    },
    {
        tag: '三类混合',
        note: '不同功能各成一类，按首次出现顺序排列；全局首句只出现一次。',
        text: '我把材料摆上砧台，抡起锤子。',
        items: [
            { group: 'craft', blocks: [CRAFT] },
            { group: 'item', blocks: [section('equip.equip', ['装备「霜刃」（右手），卸下了原位的「旧剑」'])] },
            { group: 'battle', blocks: [BATTLE] },
        ],
    },
];

const esc = s => String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const hl = s => esc(s)
    .replace(/^(&lt;用户本轮输入&gt;|&lt;\/用户本轮输入&gt;|&lt;生产制作&gt;|&lt;\/生产制作&gt;|&lt;物品调整与使用&gt;|&lt;\/物品调整与使用&gt;|&lt;战斗数据与结果&gt;|&lt;\/战斗数据与结果&gt;)$/gm,
        '<span class="tag">$1</span>')
    .replace(/^(以下为工具插件执行结果.*)$/gm, '<span class="head">$1</span>')
    .replace(/^(以下是用户.*|请根据以下战斗数据.*)$/gm, '<span class="lead">$1</span>')
    .replace(/^(\{\{user\}\}.*)$/gm, '<span class="act">$1</span>')
    .replace(/^(（制作检定.*)$/gm, '<span class="num">$1</span>');

const card = (sc, i) => {
    const full = compose(sc.text, sc.items);
    const shown = render(full);
    return `
  <section class="card">
    <header>
      <span class="idx">${String(i + 1).padStart(2, '0')}</span>
      <h2>${esc(sc.tag)}</h2>
      <span class="chars">${full.length} 字符</span>
    </header>
    <p class="note">${esc(sc.note)}</p>
    <div class="cols">
      <div class="col">
        <div class="lbl">玩家看到</div>
        <pre class="out">${esc(shown)}</pre>
      </div>
      <div class="col">
        <div class="lbl">正文 AI 读到</div>
        <pre class="out full">${hl(full)}</pre>
      </div>
    </div>
  </section>`;
};

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>世界优化助手 · 注入格式预览（v1.9）</title>
<style>
  :root{
    --bg:#15161a; --card:#1d1f25; --line:#2b2e37; --fg:#e6e7ea; --dim:#9aa0ad;
    --tag:#7fd1c1; --head:#e0b978; --lead:#8fb7e8; --act:#c9a2e8; --num:#8a93a5;
    --ok:#5fbf8f;
  }
  *{box-sizing:border-box}
  body{margin:0;padding:28px 20px 60px;background:var(--bg);color:var(--fg);
       font:15px/1.7 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
  .wrap{max-width:1180px;margin:0 auto}
  h1{font-size:20px;margin:0 0 6px;font-weight:600}
  .sub{color:var(--dim);font-size:13px;margin:0 0 26px}
  .sub code{background:#24262d;padding:1px 6px;border-radius:4px;color:#cfd4dd}
  .card{background:var(--card);border:1px solid var(--line);border-radius:12px;
        padding:18px 20px 20px;margin-bottom:18px}
  .card>header{display:flex;align-items:baseline;gap:10px;margin-bottom:6px}
  .idx{font:600 12px/1 ui-monospace,monospace;color:#4d5361}
  .card h2{font-size:15px;margin:0;font-weight:600;letter-spacing:.3px}
  .chars{margin-left:auto;font:12px/1 ui-monospace,monospace;color:#5b6272}
  .note{color:var(--dim);font-size:12.5px;margin:0 0 14px}
  .cols{display:grid;grid-template-columns:1fr 1.55fr;gap:14px}
  @media(max-width:820px){.cols{grid-template-columns:1fr}}
  .col{min-width:0}
  .lbl{font:600 11px/1 ui-monospace,monospace;color:#68707f;letter-spacing:.6px;
       text-transform:uppercase;margin-bottom:7px}
  pre.out{margin:0;background:#101116;border:1px solid #23252c;border-radius:8px;
          padding:13px 14px;font:12.5px/1.75 ui-monospace,"SF Mono",Menlo,monospace;
          white-space:pre-wrap;word-break:break-word;color:#c8ccd4;min-height:44px}
  pre.full{color:#d8dbe2}
  .tag{color:var(--tag)}
  .head{color:var(--head);font-weight:600}
  .lead{color:var(--lead)}
  .act{color:var(--act)}
  .num{color:var(--num);font-style:italic}
  footer{color:#5b6272;font-size:12px;margin-top:26px;border-top:1px solid var(--line);padding-top:14px}
</style>
</head>
<body>
<div class="wrap">
  <h1>注入格式预览 · v1.9</h1>
  <p class="sub">
    每张卡左边是玩家在群里看到的，右边是正文 AI 实际收到的。
    「玩家看到」由 <code>ui/hide_injection.js</code> 的正则模拟，规则只作用于渲染，不改发送内容。
  </p>
  ${SCENES.map(card).join('')}
  <footer>
    生成自 <code>tools/preview_injection.mjs</code> · 全部文本由 <code>core/injector.js</code> 实时拼出。
    改首句一个字，必须同步 <code>ui/hide_injection.js</code> 的 <code>FIND_BODY</code>。
  </footer>
</div>
</body>
</html>`;

fs.mkdirSync(path.join(ROOT, 'docs'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'docs', 'preview_injection.html'), html, 'utf8');
console.log('已生成 docs/preview_injection.html');
