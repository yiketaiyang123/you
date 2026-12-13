/**
 * tools/check_docs.mjs — 规则文档一致性守门（v1.8 起）
 *
 * 为什么需要它：
 *   战斗词条表（工程实现依据）与物品技能生成协议（注入给正文 AI 的正文）
 *   是同一套规则的两份表达。改了一边忘另一边，就会变成
 *   「协议里写了、引擎算不了」或者「引擎按 A 算、AI 按 B 写」。
 *   这类错误不报错，只在实战里表现为「数值和描述对不上」。
 *
 * 做法：把结构表 / 核心数值表 / 硬规则 / 禁用旧表述 全部变成断言，
 *      任何一边漂移都会 FAIL。
 *
 * 用法：
 *   node tools/check_docs.mjs
 *   node tools/check_docs.mjs <docs 目录>
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = process.argv[2] || path.join(here, '..', 'docs');
const read = f => fs.readFileSync(path.join(dir, f), 'utf8');

const TABLE = '战斗词条表_v1.8.md';        // 工程实现依据
const PROTO = '物品技能生成协议_v1.8.md'; // 注入正文 AI 的正文

let A, B;
try {
    A = read(TABLE);
    B = read(PROTO);
} catch (e) {
    console.error('读不到文档：' + e.message);
    process.exit(1);
}

let pass = 0, fail = 0;
const ok = (cond, name, extra) => {
    if (cond) { pass++; console.log('  ✓ ' + name); }
    else { fail++; console.log('  ✗ ' + name + (extra === undefined ? '' : ' → ' + JSON.stringify(extra))); }
};

/* ---------------------------------------------------------------- 1 结构表 */
console.log('[1] 三类装备的结构（两份文档必须一致）');
ok(/武器：具?1 条基础（点伤）\+（等级 − 1）条词缀/.test(B), '协议：武器 1 + (L−1)');
ok(/防具：2 条基础（防御 \+ HP\/MP\/SP 三选一）\+（等级 − 2）条词缀/.test(B), '协议：防具 2 + (L−2)，第二条 HP/MP/SP 三选一');
ok(/饰品：1 条基础（五维检定加成）\+（等级 − 1）条词缀/.test(B), '协议：饰品 1 + (L−1)');
ok(/武器：词缀数 = 等级 − 1/.test(A), '词条表：武器词缀 = L−1');
ok(/饰品：词缀数 = 等级 − 1/.test(A), '词条表：饰品词缀 = L−1');
ok(/防具：词缀数 = 等级 − 2/.test(A), '词条表：防具词缀 = L−2');

console.log('[2] 神话拆解（1/5、2/4、1/5）');
ok(/神话武器 = 1 基础 \+ 5 词缀/.test(B), '协议：神话武器 1+5');
ok(/神话防具 = 2 基础 \+ 4 词缀/.test(B), '协议：神话防具 2+4');
ok(/神话饰品 = 1 基础 \+ 5 词缀/.test(B), '协议：神话饰品 1+5');
ok(/\| \*\*神话\*\* \| \*\*6\*\* \| \*\*6\*\* \| \*\*1 \/ 5\*\* \| \*\*2 \/ 4\*\* \| \*\*1 \/ 5\*\* \|/.test(A),
    '词条表：神话行 武器1/5 防具2/4 饰品1/5');

/* ---------------------------------------------------------------- 2 数值表 */
console.log('[3] 核心数值表 6 档（两份文档必须同值）');
const tiers = [
    { name: '普通', lv: 1, atk: 15, def: 12, hp: 120, mp: 60, sp: 60, chk: 2 },
    { name: '优良', lv: 2, atk: 45, def: 36, hp: 320, mp: 160, sp: 160, chk: 4 },
    { name: '稀有', lv: 3, atk: 130, def: 105, hp: 800, mp: 400, sp: 400, chk: 6 },
    { name: '史诗', lv: 4, atk: 380, def: 300, hp: 1800, mp: 900, sp: 900, chk: 9 },
    { name: '传说', lv: 5, atk: 900, def: 720, hp: 3800, mp: 1900, sp: 1900, chk: 13 },
    { name: '神话', lv: 6, atk: 2000, def: 1600, hp: 7200, mp: 3600, sp: 3600, chk: 18 },
];
for (const t of tiers) {
    const rowA = new RegExp(`\\| ${t.name} \\| ${t.lv} \\| ${t.atk} \\| ${t.def} \\| ${t.hp} \\| ${t.mp} \\| ${t.sp} \\| \\+${t.chk} \\|`);
    ok(rowA.test(A), `词条表 §1.5.1：${t.name} 档行完整`);
    ok(A.includes(String(t.atk)) && B.includes(String(t.atk)), `协议 §3.1：${t.name} 点伤 ${t.atk} 出现`);
    ok(B.includes(`+${t.hp}`) || B.includes(`${t.hp} `), `${t.name} HP ${t.hp} 在协议里`);
}
ok(/饰品的基础检定加成：普通\+2 \/ 优良\+4 \/ 稀有\+6 \/ 史诗\+9 \/ 传说\+13 \/ 神话\+18/.test(B),
    '协议：饰品检定加成 6 档齐全');

console.log('[4] 技能区间');
ok(/普通 \| 1 \| 60–100 \| 20–50/.test(A), '词条表：普通 威力 60–100 / 消耗 20–50');
ok(/神话 \| 6 \| 1200–2500 \| 1200–4000/.test(A), '词条表：神话 威力 1200–2500 / 消耗 1200–4000');

/* ---------------------------------------------------------------- 3 硬规则 */
console.log('[5] HP/MP/SP 写法与禁用项');
ok(/HP\s*\/\s*MP\s*\/\s*SP[：:]\s*\*\*绝对数值，不用等级表示\*\*/.test(A), '词条表：HP/MP/SP 用绝对值');
ok(/HP\/MP\/SP 一律写绝对值|［HP：\+7200］/.test(B), '协议：HP/MP/SP 写绝对值');
ok(/基础数值不得写成等级/.test(B), '协议：禁止把基础值写成等级');
ok(/防具的第二条基础不得固定为生命/.test(B), '协议：禁止防具固定写生命');
ok(/饰品的检定加成必须在标签里作基础条目/.test(B), '协议：饰品检定加成是基础条目');
ok(!/没有基础数值，全部是词缀/.test(B), '协议：已无「饰品没有基础数值」旧表述');
ok(!/词缀等级不得高于品质、不得低于品质÷2、必须有一条等于品质/.test(B),
    '协议：已删「必须有一条等于品质」旧规则');

/* ---------------------------------------------------------------- 4 生产 */
console.log('[6] 生产制作对齐结构');
ok(/### 1\.6 生产制作：产出必须走同一张结构表/.test(A), '词条表：§1.6 生产制作存在');
ok(/材料不参与「基础 \+ 词缀」/.test(A), '词条表：材料不参与结构');
ok(/填基础条目：插件查 §1\.5 核心数值表/.test(A), '词条表：产出基础值查表');
ok(/抽词缀：从词缀库随机抽/.test(A), '词条表：产出词缀随机抽');
ok(/零点五、生产制作与这套结构的关系/.test(B), '协议：实施说明含生产对齐段');

/* ---------------------------------------------------------------- 5 注入段 */
console.log('[7] 注入段干净度');
const s = B.indexOf('<物品技能生成协议>');
const e = B.indexOf('</物品技能生成协议>');
const body = (s >= 0 && e > s) ? B.slice(s, e) : '';
ok(!!body, '协议：注入段标记成对');
ok(!body.includes('**'), '注入段：无残留 ** 粗体标记', (body.match(/\*\*/g) || []).length);
ok(body.length > 8000 && body.length < 14000, '注入段长度合理（8k–14k 字符）', body.length);

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
