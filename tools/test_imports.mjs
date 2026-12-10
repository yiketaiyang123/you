/**
 * 静态 import 校验：ESM 里「import 了对方没导出的名字」会让整个扩展静默不加载。
 *   node tools/test_imports.mjs
 *
 * 为什么必须有这一条：
 *   2026-12-10 我在 ui/tail_and_minimap.js 里写了
 *     import { pendingEncounter } from '../core/battle_signal.js'
 *   而 pendingEncounter 只存在于 core/combat_link.js。
 *   结果是：浏览器不抛 pageerror、请求全 200、控制台只有一堆无关 404，
 *   但整个插件没起来（window.WOA 为 undefined）。这种错靠肉眼极难发现，
 *   只能靠静态检查。
 *
 * 覆盖范围：插件目录下所有 .js 的相对 import（不含 node_modules / tools）。
 * 只做「名字存在性」判断，不解析语义。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['node_modules', 'tools', '.git', 'docs', 'src']);
const SKIP_DIRS_FULL = ['node_modules', '.git'];

let pass = 0, fail = 0;
const ok = (c, m, x) => {
    if (c) { pass++; }
    else { fail++; console.log('  ✗ ' + m + (x ? '  → ' + JSON.stringify(x) : '')); }
};

function walk(dir, out = []) {
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return out; }
    for (const e of ents) {
        if (e.isDirectory()) {
            if (SKIP_DIRS_FULL.includes(e.name)) continue;
            walk(path.join(dir, e.name), out);
        } else if (e.name.endsWith('.js')) {
            out.push(path.join(dir, e.name));
        }
    }
    return out;
}

/** 去掉注释：注释里出现「import … from」会把解析带偏（st_adapter 的头注释就踩过）。 */
function stripComments(src) {
    return src
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^[ \t]*\/\/.*$/gm, '');
}

/** 收集一个模块导出的名字。 */
function exportsOf(file) {
    const src = stripComments(fs.readFileSync(file, 'utf8'));
    const names = new Set();
    // export function / async function / const / let / var / class
    const re1 = /^\s*export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm;
    let m;
    while ((m = re1.exec(src)) !== null) names.add(m[1]);
    // export { a, b as c }
    const re2 = /^\s*export\s*\{([^}]*)\}/gm;
    while ((m = re2.exec(src)) !== null) {
        m[1].split(',').forEach(part => {
            const seg = part.trim();
            if (!seg) return;
            if (/\sas\s/.test(seg)) names.add(seg.split(/\sas\s/).pop().trim());
            else names.add(seg);
        });
    }
    // export default
    if (/^\s*export\s+default\b/m.test(src)) names.add('default');
    // export * from './x' -> 无法静态判断，标记为「宽松」
    const loose = /^\s*export\s*\*\s*from/m.test(src);
    return { names, loose };
}

/** 收集一个文件的相对 import。 */
function importsOf(file) {
    const src = stripComments(fs.readFileSync(file, 'utf8'));
    const out = [];
    const re = /import\s+([\s\S]*?)\s+from\s+['"](\.[^'"]+)['"]/g;
    let m;
    while ((m = re.exec(src)) !== null) {
        const clause = m[1].trim();
        const spec = m[2];
        const named = [];
        const braces = clause.match(/\{([\s\S]*?)\}/);
        if (braces) {
            braces[1].split(',').forEach(part => {
                const seg = part.trim();
                if (!seg) return;
                named.push(/\sas\s/.test(seg) ? seg.split(/\sas\s/)[0].trim() : seg);
            });
        }
        out.push({ file, spec, named, line: src.slice(0, m.index).split('\n').length });
    }
    return out;
}

const files = walk(ROOT).filter(f => !SKIP_DIRS.has(path.basename(path.dirname(f))) || path.dirname(f) === ROOT);
const bad = [];
let checked = 0;

for (const file of files) {
    for (const imp of importsOf(file)) {
        const target = path.resolve(path.dirname(file), imp.spec);
        if (!fs.existsSync(target)) continue;   // 资源类引用，不归这里管
        const { names, loose } = exportsOf(target);
        if (loose) continue;                    // export * 的模块不做严格判断
        for (const n of imp.named) {
            if (!n) continue;
            checked++;
            if (!names.has(n)) {
                bad.push({
                    from: path.relative(ROOT, file).replace(/\\/g, '/') + ':' + imp.line,
                    want: n,
                    module: path.relative(ROOT, target).replace(/\\/g, '/'),
                    has: Array.from(names).sort().join(','),
                });
            }
        }
    }
}

console.log('检查了 ' + checked + ' 个具名 import（' + files.length + ' 个文件）');
if (bad.length) {
    console.log('\n缺失的导出（会让整个插件静默不加载）：');
    bad.forEach(b => console.log('  ✗ ' + b.from + ' 需要 ' + b.module + ' 导出「' + b.want + '」，实际有：' + (b.has || '(无)')));
}
ok(bad.length === 0, '所有具名 import 都能在目标模块里找到', bad);

console.log('\n===== ' + pass + ' passed, ' + fail + ' failed =====');
process.exit(fail ? 1 : 0);
