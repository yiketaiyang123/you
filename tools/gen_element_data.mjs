/**
 * tools/gen_element_data.mjs
 * 把 2–6 元素组合设计文档编译成 src/element_combinations.js。
 *
 * 数据源（唯一真源，改设计文档后重跑本脚本）：
 *   docs/元素组合命名与效果库_2-3元素.md
 *   docs/元素组合命名与效果库_4元素与领域.md
 *   docs/元素组合命名与效果库_5-6元素全部组合.md
 *   docs/元素组合命名与效果库_5-6元素法则权柄.md
 *
 * 用法：node tools/gen_element_data.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const doc = (name) => fs.readFileSync(path.join(ROOT, 'docs', name), 'utf8');

const ORDER = ['火', '风', '土', '水', '冥'];
const ELEMENT_STYLE = { 火: '近战爆发', 风: '机动连击', 土: '重装反制', 水: '远程控制', 冥: '诅咒续航' };
// 交接方案验收口径：风水水沿用 1.2 档「风水」的流派。
const STYLE_OVERRIDE = { 风水水: '远程机动' };
/**
 * 4 元素设计文档 3.3 节有 3 条「水水冥X」与前面的「水水X冥」归一化后重复，
 * 同时漏了 3 个规范组合。这里按同一规格补上命名与效果，并在生成时告警。
 */
const MISSING_4 = {
  火风土土: { name: '熔砂镇岳', summary: '突进破甲，留下灼热砂阵并震击。' },
  火风水水: { name: '蒸霜千羽', summary: '弹射冰刃触发灼热爆裂，并降低目标闪避。' },
  火土水水: { name: '熔冰守潮', summary: '护盾破裂时释放寒潮，并以灼热裂口持续压制。' },
};

function canonical(key) {
  return [...key].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)).join('');
}
function tierOf(key) { return [...key].length; }
function styleOfCombo(key) {
  const count = {};
  for (const ch of key) count[ch] = (count[ch] || 0) + 1;
  const distinct = Object.keys(count).sort((a, b) => count[b] - count[a] || ORDER.indexOf(a) - ORDER.indexOf(b));
  const main = ELEMENT_STYLE[distinct[0]];
  const second = distinct[1] ? ELEMENT_STYLE[distinct[1]] : '';
  return second ? `${main}·${second}` : main;
}
function cells(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(s => s.trim());
}
function isSeparator(c) { return c.every(x => /^:?-{2,}:?$/.test(x)); }
function isElementKey(s) { return /^[火风土水冥]+$/.test(s); }
function cleanName(s) { return String(s || '').replace(/（晋升专属）/g, '').trim(); }
function toFixed(v) { return String(v).replace(/\r?\n/g, ' ').trim(); }

const combos = new Map();
function addCombo(key, name, style, summary) {
  const canonicalKey = canonical(key);
  if (combos.has(canonicalKey)) throw new Error(`组合重复：${canonicalKey}（原 ${key}）`);
  combos.set(canonicalKey, {
    key: canonicalKey,
    tier: tierOf(canonicalKey),
    name: toFixed(cleanName(name)),
    style: toFixed(style),
    summary: toFixed(summary),
  });
}

/* ---------- 2–3 元素 ---------- */
{
  const text = doc('元素组合命名与效果库_2-3元素.md');
  let added = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('|')) continue;
    const c = cells(line);
    if (c.length !== 4) continue;
    if (!isElementKey(c[0]) || c[0].length < 2 || c[0].length > 3) continue;
    if (isSeparator(c) || c[1] === '组合名') continue;
    addCombo(c[0], c[1], c[2], c[3]);
    added++;
  }
  if (added !== 50) throw new Error(`2–3 元素表应有 50 条，实际 ${added}`);
}
for (const [key, style] of Object.entries(STYLE_OVERRIDE)) {
  const c = combos.get(canonical(key));
  if (!c) throw new Error(`流派覆盖找不到组合：${key}`);
  c.style = style;
}

/* ---------- 领域与晋升名（先解析，4 元素纯系和 5–6 纯系要用） ---------- */
const domains = {};
const domainElementByKey = {};
{
  const text = doc('元素组合命名与效果库_4元素与领域.md');
  const start = text.indexOf('## 2. 纯元素领域');
  const end = text.indexOf('## 3. 四元素组合库');
  const block = text.slice(start, end);
  for (const line of block.split(/\r?\n/)) {
    if (!line.startsWith('|')) continue;
    const c = cells(line);
    if (c.length !== 3 || !isElementKey(c[0]) || c[0].length !== 4) continue;
    if (new Set(c[0]).size !== 1) continue;
    const el = c[0][0];
    domains[el] = { element: el, key: el + el + el + el, name: c[1], rule: c[2] };
    domainElementByKey[c[1]] = el;
  }
  if (Object.keys(domains).length !== 5) throw new Error('没读到 5 个领域');
  // 领域专属三选一：#### 炽世领域 下的编号列表
  const allLines = text.split(/\r?\n/);
  let currentDomain = null;
  for (let i = 0; i < allLines.length; i++) {
    const line = allLines[i];
    if (/^####\s+/.test(line)) {
      const name = line.replace(/^####\s+/, '').trim();
      currentDomain = Object.values(domains).find(d => d.name === name) || null;
      continue;
    }
    if (/^##\s+/.test(line)) { currentDomain = null; continue; }
    if (!currentDomain) continue;
    const m = line.match(/^\d+\.\s*\*\*(.+?)\*\*[：:]\s*(.+)$/);
    if (m) {
      if (!currentDomain.options) currentDomain.options = [];
      currentDomain.options.push({ name: m[1].trim(), effect: m[2].trim() });
    }
  }
  for (const [el, d] of Object.entries(domains)) {
    if (!d.options || d.options.length !== 3) throw new Error(`${d.name} 的三选一应为 3 条，实际 ${d.options ? d.options.length : 0}`);
  }
}
const promotions = {};
{
  const text = doc('元素组合命名与效果库_5-6元素法则权柄.md');
  const lines = text.split(/\r?\n/);
  // 章节标题：### 炽世领域 → 炼狱法则 → 燎原权柄
  const chains = [];
  for (const line of lines) {
    const m = line.match(/^###\s+(\S+)\s*→\s*(\S+)\s*→\s*(\S+)\s*$/);
    if (m) chains.push({ domain: m[1], law: m[2], authority: m[3] });
  }
  if (chains.length !== 5) throw new Error(`晋升链应有 5 条，实际 ${chains.length}`);
  // 新增效果表：| 炼狱法则 | ... | / | 燎原权柄 | ... |
  const summaries = {};
  for (const line of lines) {
    if (!line.startsWith('|')) continue;
    const c = cells(line);
    if (c.length !== 2) continue;
    if (/^(炼狱|天行|镇界|寒渊|轮回)法则$/.test(c[0]) || /权柄$/.test(c[0])) summaries[c[0]] = c[1];
  }
  // 三选一：按「法则三选一」「权柄三选一」出现顺序，前者归当前章节的法典，后者归权柄。
  const optionSections = [];
  let current = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const c = chains.find(x => line.includes(x.domain) && line.startsWith('### '));
    if (c) { current = c; continue; }
    if (!current) continue;
    if (/^法则三选一/.test(line.trim())) {
      const opts = [];
      for (let j = i + 1; j < lines.length; j++) {
        const m = lines[j].match(/^\d+\.\s*\*\*(.+?)\*\*[：:]\s*(.+)$/);
        if (!m) { if (opts.length) break; continue; }
        opts.push({ name: m[1].trim(), effect: m[2].trim() });
      }
      optionSections.push({ kind: 'law', chain: current, options: opts });
    }
    if (/^权柄三选一/.test(line.trim())) {
      const opts = [];
      for (let j = i + 1; j < lines.length; j++) {
        const m = lines[j].match(/^\d+\.\s*\*\*(.+?)\*\*[：:]\s*(.+)$/);
        if (!m) { if (opts.length) break; continue; }
        opts.push({ name: m[1].trim(), effect: m[2].trim() });
      }
      optionSections.push({ kind: 'authority', chain: current, options: opts });
    }
  }
  for (const c of chains) {
    const el = domainElementByKey[c.domain];
    if (!el) throw new Error(`无法识别领域元素：${c.domain}`);
    const lawOpts = optionSections.find(x => x.kind === 'law' && x.chain.law === c.law)?.options || [];
    const authOpts = optionSections.find(x => x.kind === 'authority' && x.chain.authority === c.authority)?.options || [];
    promotions[el] = {
      element: el,
      law: { name: c.law, effect: summaries[c.law] || '', options: lawOpts },
      authority: { name: c.authority, effect: summaries[c.authority] || '', options: authOpts },
    };
  }
}

/* ---------- 4 元素 ---------- */
{
  const text = doc('元素组合命名与效果库_4元素与领域.md');
  const start = text.indexOf('## 3. 四元素组合库');
  const end = text.indexOf('## 4. 领域的数值与效果边界');
  const block = text.slice(start, end);
  let added = 0;
  for (const line of block.split(/\r?\n/)) {
    if (!line.startsWith('|')) continue;
    const c = cells(line);
    if (c.length !== 3 || !isElementKey(c[0]) || c[0].length !== 4) continue;
    if (isSeparator(c) || c[1] === '名称') continue;
    if (new Set(c[0]).size === 1) continue; // 纯系领域在上一张表
    if (combos.has(canonical(c[0]))) {
      console.warn(`跳过设计文档重复组合：${c[0]}（${c[1]}）→ 已存在 ${canonical(c[0])}（${combos.get(canonical(c[0])).name}）`);
      continue;
    }
    addCombo(c[0], c[1], styleOfCombo(c[0]), c[2]);
    added++;
  }
  for (const [key, v] of Object.entries(MISSING_4)) {
    if (combos.has(canonical(key))) continue;
    console.warn(`设计文档缺少组合，已按同规格补全：${key}（${v.name}）`);
    addCombo(key, v.name, styleOfCombo(key), v.summary);
    added++;
  }
  if (added !== 65) throw new Error(`4 元素非纯系应有 65 条，实际 ${added}`);
  for (const [el, d] of Object.entries(domains)) {
    addCombo(d.key, d.name, ELEMENT_STYLE[el], d.rule);
  }
}

/* ---------- 5–6 元素 ---------- */
{
  const text = doc('元素组合命名与效果库_5-6元素全部组合.md');
  let added5 = 0, added6 = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('|')) continue;
    const c = cells(line);
    if (c.length !== 5 || !/^\d+$/.test(c[0])) continue;
    const key = c[1].replace(/\s+/g, '');
    if (!isElementKey(key) || (key.length !== 5 && key.length !== 6)) continue;
    const pure = new Set(key).size === 1;
    let name = c[2], style = c[3], summary = c[4];
    if (pure) {
      const el = key[0];
      const p = promotions[el];
      if (!p) throw new Error(`缺少 ${el} 的晋升数据`);
      if (key.length === 5) { name = p.law.name; summary = p.law.effect || summary; }
      else { name = p.authority.name; summary = p.authority.effect || summary; }
    }
    addCombo(key, name, style, summary);
    if (key.length === 5) added5++; else added6++;
  }
  if (added5 !== 126 || added6 !== 210) throw new Error(`5/6 元素数量不对：${added5}/${added6}`);
}

const byTier = { 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
for (const c of combos.values()) byTier[c.tier]++;
const expected = { 2: 15, 3: 35, 4: 70, 5: 126, 6: 210 };
for (const [tier, n] of Object.entries(expected)) if (byTier[tier] !== n) throw new Error(`${tier} 元素应有 ${n} 条，实际 ${byTier[tier]}`);

const ordered = {};
for (const tier of [2, 3, 4, 5, 6]) {
  for (const key of [...combos.keys()].filter(k => combos.get(k).tier === tier).sort((a, b) => a.length - b.length || ORDER_SORT(a) - ORDER_SORT(b))) {
    ordered[key] = combos.get(key);
  }
}
function ORDER_SORT(k) { return [...k].reduce((n, ch) => n * 5 + ORDER.indexOf(ch), 0); }

const out = `// 自动生成文件，勿手改。来源与重新生成方式见 tools/gen_element_data.mjs。
// 覆盖 2–6 元素全部 ${combos.size} 种组合（15 / 35 / 70 / 126 / 210）。
export const ELEMENT_COMBINATION_COUNTS = Object.freeze(${JSON.stringify(byTier)});
export const COMBINATIONS = Object.freeze(${JSON.stringify(ordered, null, 2)});
export const DOMAINS = Object.freeze(${JSON.stringify(domains, null, 2)});
export const PROMOTIONS = Object.freeze(${JSON.stringify(promotions, null, 2)});
`;
fs.writeFileSync(path.join(ROOT, 'src', 'element_combinations.js'), out, 'utf8');
console.log(`生成 src/element_combinations.js：${combos.size} 条（2–6 元素 = ${Object.values(byTier).join('/')}）`);
