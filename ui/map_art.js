/**
 * ui/map_art.js — 区域地图的内置底图（纯 SVG，不联网、不请求任何图片）
 * ============================================================================
 * 为什么不用真实地图：这是一款西幻 / 修仙武侠题材的大世界辅助，右下角写着
 * 「© OpenStreetMap contributors」、画着省道编号与真实村名的底图与题材完全不搭。
 * 所以默认改成两套「示意地图」：
 *   · parchment 羊皮纸 —— 西幻 / 中世纪：做旧纸面、手绘山峦与森林、罗盘玫瑰；
 *   · ink       水墨   —— 修仙 / 武侠：宣纸、淡墨远山、云雾、朱印。
 * 两套都只表示「相对方位」，不是真实地理坐标（点位本来也只是方位示意）。
 * 想用真实地图仍可切到 online（现代 / 都市题材），失败自动回落到羊皮纸。
 *
 * 版式原则：**中间留白**。点位与地名的标签都落在画面中部，所以山、树、海、印
 * 一律压在四角与边缘，中间只留极淡的纸纹与一条细河，避免和文字打架。
 *
 * 生成是确定性的：同一个地名永远得到同一张底图（seed 由地名哈希而来）。
 * 兼容：纯字符串拼 SVG，不用现代语法；不引入外部字体与图片。
 */

/** 设置页与地图页共用的风格清单 */
export const REGION_ART_STYLES = [
    { id: 'parchment', name: '羊皮纸', desc: '西幻 / 中世纪 · 手绘感', attr: '羊皮纸 · 示意底图' },
    { id: 'ink', name: '水墨', desc: '修仙 / 武侠 · 宣纸淡墨', attr: '水墨 · 示意底图' },
    { id: 'online', name: '联网真实地图', desc: '现代 / 都市题材 · OpenStreetMap', attr: '© OpenStreetMap contributors' },
];

export function artStyleName(id) {
    const s = REGION_ART_STYLES.filter(x => x.id === id)[0];
    return s ? s.name : '羊皮纸';
}

export function artStyleAttr(id) {
    const s = REGION_ART_STYLES.filter(x => x.id === id)[0];
    return (s || REGION_ART_STYLES[0]).attr;
}

// ---------------------------------------------------------------------------
// 确定性随机 + 小数工具
// ---------------------------------------------------------------------------

function hashStr(s) {
    let h = 2166136261;
    const t = String(s ?? '');
    for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h >>> 0;
}

function mulberry32(a) {
    let x = a >>> 0;
    return function () {
        x = (x + 0x6D2B79F5) >>> 0;
        let t = x;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const W = 360, H = 216;
function n1(v) { return Math.round(v * 10) / 10; }

// ---------------------------------------------------------------------------
// 羊皮纸（西幻）
// ---------------------------------------------------------------------------

/** 一座手绘山：折线峰 + 右侧受光阴影 + 细描边 */
function mt(x, y, w, h, snow) {
    const x0 = n1(x - w / 2), x1 = n1(x - w * 0.22), x2 = n1(x), x3 = n1(x + w * 0.16), x4 = n1(x + w / 2);
    const base = n1(y + h);
    const peak = n1(y);
    return '<path d="M' + x0 + ' ' + base + ' L' + x1 + ' ' + n1(y + h * 0.18) + ' L' + x2 + ' ' + peak +
        ' L' + x3 + ' ' + n1(y + h * 0.34) + ' L' + x4 + ' ' + base + ' Z" ' +
        'fill="#C6A073" stroke="#6F5334" stroke-width="1" stroke-linejoin="round" opacity=".95"/>' +
        // 背光面
        '<path d="M' + x2 + ' ' + peak + ' L' + x3 + ' ' + n1(y + h * 0.34) + ' L' + x4 + ' ' + base +
        ' L' + n1(x + w * 0.04) + ' ' + base + ' Z" fill="#87653F" opacity=".5"/>' +
        // 山脊线（手绘的两笔）
        '<path d="M' + n1(x1 + 2) + ' ' + n1(y + h * 0.42) + ' L' + x2 + ' ' + n1(peak + 3) + ' L' +
        n1(x3 - 1) + ' ' + n1(y + h * 0.44) + '" stroke="#6F5334" stroke-width=".6" fill="none" opacity=".45"/>' +
        (snow
            ? '<path d="M' + n1(x2 - w * 0.1) + ' ' + n1(peak + h * 0.26) + ' L' + x2 + ' ' + n1(peak + 1) +
              ' L' + n1(x2 + w * 0.12) + ' ' + n1(peak + h * 0.28) + ' Z" fill="#F6EEE0" opacity=".8"/>'
            : '');
}

/** 一棵手绘树：两层针叶 + 树干 */
function tree(x, y, s) {
    const t = n1(y - s * 2.1), b = n1(y + s * 0.4);
    return '<path d="M' + n1(x) + ' ' + t + ' L' + n1(x + s * 0.8) + ' ' + n1(y - s * 0.5) + ' L' + n1(x - s * 0.8) + ' ' + n1(y - s * 0.5) + ' Z" ' +
        'fill="#8FA07A" stroke="#5F6E4E" stroke-width=".7" stroke-linejoin="round"/>' +
        '<path d="M' + n1(x) + ' ' + n1(y - s * 1.1) + ' L' + n1(x + s) + ' ' + b + ' L' + n1(x - s) + ' ' + b + ' Z" ' +
        'fill="#8FA07A" stroke="#5F6E4E" stroke-width=".7" stroke-linejoin="round"/>' +
        '<path d="M' + n1(x) + ' ' + b + ' L' + n1(x) + ' ' + n1(y + s * 1.2) + '" stroke="#7A6242" stroke-width="1"/>';
}

// ---------------------------------------------------------------------------
// 区域地形装饰（v1.5.2）
//   区域 = 一个城 / 镇 / 村 / 山 / 一片野外。底图按类型换装饰，
//   让玩家一眼看出「这是城镇还是荒山」，而不是每张图都长一样。
//   所有装饰都压在四角与边缘，中间留给点位与地名。
// ---------------------------------------------------------------------------

/** 一栋小屋：墙体 + 双坡屋顶 + 门 */
function house(x, y, s) {
    const w = s * 2, h = s * 1.2;
    return '<g stroke="#6F5334" stroke-width=".7" stroke-linejoin="round">' +
        '<rect x="' + n1(x - w / 2) + '" y="' + n1(y - h) + '" width="' + n1(w) + '" height="' + n1(h) +
        '" fill="#E8D9BC"/>' +
        '<path d="M' + n1(x - w / 2 - 1.5) + ' ' + n1(y - h) + ' L' + n1(x) + ' ' + n1(y - h - s * 1.1) +
        ' L' + n1(x + w / 2 + 1.5) + ' ' + n1(y - h) + ' Z" fill="#A45B44"/>' +
        '<rect x="' + n1(x - s * 0.28) + '" y="' + n1(y - s * 0.7) + '" width="' + n1(s * 0.56) +
        '" height="' + n1(s * 0.7) + '" fill="#8A6A45"/></g>';
}

/** 一段城墙：厚线 + 垛口 */
function wall(x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    const ux = dx / len, uy = dy / len;
    let d = '';
    for (let t = 8; t < len; t += 12) {
        const x = x1 + ux * t, y = y1 + uy * t;
        d += '<rect x="' + n1(x - 2.4) + '" y="' + n1(y - 2.4) + '" width="4.8" height="4.8" fill="#B99B70" stroke="#6F5334" stroke-width=".5"/>';
    }
    return '<path d="M' + n1(x1) + ' ' + n1(y1) + ' L' + n1(x2) + ' ' + n1(y2) +
        '" stroke="#8A6A45" stroke-width="4" stroke-linecap="square"/>' + d;
}

/** 一座塔楼 */
function tower(x, y, s) {
    return '<g stroke="#6F5334" stroke-width=".7">' +
        '<rect x="' + n1(x - s / 2) + '" y="' + n1(y - s * 2) + '" width="' + n1(s) + '" height="' + n1(s * 2) +
        '" fill="#DCC9A6"/>' +
        '<path d="M' + n1(x - s / 2 - 2) + ' ' + n1(y - s * 2) + ' L' + n1(x) + ' ' + n1(y - s * 2.9) +
        ' L' + n1(x + s / 2 + 2) + ' ' + n1(y - s * 2) + ' Z" fill="#A45B44"/></g>';
}

/** 农田：几行短弧 */
function fields(x, y, w, h) {
    let d = '';
    for (let i = 0; i < 4; i++) {
        const yy = y + (h / 4) * i;
        d += '<path d="M' + n1(x) + ' ' + n1(yy) + ' q' + n1(w / 2) + ' ' + (i % 2 ? 3 : -3) + ' ' + n1(w) + ' 0" ' +
            'stroke="#9A8A54" stroke-width=".8" fill="none" opacity=".55"/>';
    }
    return d;
}

/** 芦苇 / 水草 */
function reeds(x, y, n) {
    let d = '';
    for (let i = 0; i < n; i++) {
        const bx = x + i * 5 + (i % 2 ? 1.5 : 0);
        d += '<path d="M' + n1(bx) + ' ' + n1(y) + ' q-2 -6 0 -10" stroke="#6F7A55" stroke-width="1" fill="none" opacity=".65"/>';
    }
    return d;
}

/** 断柱（遗迹） */
function brokenColumn(x, y, h) {
    return '<g stroke="#7A6242" stroke-width=".7">' +
        '<rect x="' + n1(x - 2.2) + '" y="' + n1(y - h) + '" width="4.4" height="' + n1(h) + '" fill="#D8C6A4"/>' +
        '<path d="M' + n1(x - 3.2) + ' ' + n1(y - h) + ' l3.2 -2 3.2 2" fill="none"/>' +
        '<path d="M' + n1(x - 4) + ' ' + n1(y) + ' h8" stroke-width="1.4"/></g>';
}

/** 地形 → 装饰层。kind 为规范化后的区域类型（见 state_machine.normalizeRegionKind）。 */
function terrainExtra(kind, r, rnd) {
    const k = String(kind || '');
    if (k === '城镇') {
        return '<g opacity=".92">' +
            wall(-4, 152, 132, 148) +
            house(26, 176, 9) + house(58, 184, 10) + house(92, 172, 8) + house(118, 186, 9) +
            tower(8, 160, 7) + tower(128, 154, 6) +
            // 城外小路
            '<path d="M132 152 Q168 164 196 186" stroke="#A9805A" stroke-width="1.4" fill="none" opacity=".55" stroke-dasharray="3 3"/>' +
            '</g>';
    }
    if (k === '村落') {
        return '<g opacity=".92">' +
            house(24, 180, 8) + house(52, 190, 7) + house(80, 178, 8) +
            fields(104, 178, 48, 22) +
            '<path d="M0 196 Q60 188 120 198" stroke="#A9805A" stroke-width="1.2" fill="none" opacity=".45" stroke-dasharray="3 3"/>' +
            '</g>';
    }
    if (k === '据点') {
        return '<g opacity=".92">' +
            wall(-2, 150, 120, 150) + wall(-2, 150, -2, 200) +
            tower(16, 154, 7) + tower(96, 154, 7) + house(56, 182, 9) +
            '</g>';
    }
    if (k === '野外') {
        let g = '<g opacity=".9">';
        for (let i = 0; i < 10; i++) {
            g += tree(n1(r(14, 96)) + (i % 2 ? 0 : 210), n1(r(150, 202)), n1(r(3.4, 5.2)));
        }
        for (let i = 0; i < 12; i++) {
            const gx = r(10, 340), gy = r(150, 206);
            g += '<path d="M' + n1(gx) + ' ' + n1(gy) + ' q2 -4 4 0" stroke="#7E8C5E" stroke-width=".8" fill="none" opacity=".55"/>';
        }
        return g + '</g>';
    }
    if (k === '山地') {
        let g = '<g opacity=".55">';
        for (let i = 0; i < 3; i++) {
            const cx = n1(r(40, 320)), cy = n1(r(150, 196));
            g += '<path d="M' + (cx - 26) + ' ' + cy + ' L' + (cx - 8) + ' ' + (cy - 14) + ' L' + cx + ' ' + (cy - 2) +
                ' L' + (cx + 10) + ' ' + (cy - 18) + ' L' + (cx + 28) + ' ' + cy + '" stroke="#7A6242" stroke-width=".9" fill="none"/>';
        }
        return g + '</g>';
    }
    if (k === '水域') {
        return '<g opacity=".85">' +
            '<path d="M0 186 Q90 180 180 188 T360 184 L360 216 L0 216 Z" fill="#BCD7D2" opacity=".55"/>' +
            '<path d="M0 190 Q90 184 180 192 T360 188" stroke="#8FA9A6" stroke-width="1" fill="none" opacity=".5"/>' +
            '<path d="M18 198 q6 -3 12 0 M42 206 q6 -3 12 0 M306 200 q6 -3 12 0" stroke="#8FA9A6" stroke-width=".9" fill="none" opacity=".5"/>' +
            reeds(8, 200, 8) + reeds(312, 204, 8) +
            '</g>';
    }
    if (k === '遗迹') {
        return '<g opacity=".9">' +
            brokenColumn(26, 192, 26) + brokenColumn(48, 198, 14) + brokenColumn(74, 190, 20) +
            brokenColumn(306, 194, 22) + brokenColumn(330, 200, 12) +
            '<ellipse cx="60" cy="200" rx="10" ry="3" fill="#B99B70" opacity=".6"/>' +
            '<ellipse cx="316" cy="204" rx="12" ry="3" fill="#B99B70" opacity=".55"/>' +
            '</g>';
    }
    return '';
}

function parchment(seed, kind) {
    const rnd = mulberry32(hashStr(seed + '|parchment' + '|' + String(kind || '')));
    const r = (a, b) => a + rnd() * (b - a);
    const k = String(kind || '');

    // 做旧斑（很淡，压在纸面上）
    let blots = '';
    for (let i = 0; i < 14; i++) {
        blots += '<circle cx="' + n1(r(0, W)) + '" cy="' + n1(r(0, H)) + '" r="' + n1(r(18, 52)) +
            '" fill="url(#wxpb)"/>';
    }

    // 左上角山脉：后排三座 + 前排两座，高低差拉开，不排成等高的一行
    // 区域类型影响地貌：城镇 / 村落 / 据点 / 遗迹只在远景点两座小山；
    // 野外与水域不放山；山地则把山群放大、加密。
    let hills = '';
    const hx = r(52, 72), hy = r(26, 36);
    if (k === '水域') {
        hills = '';
    } else if (k === '山地') {
        hills += mt(hx + 34, hy - 2, r(52, 62), r(38, 46), true);
        hills += mt(hx + 2, hy + 10, r(40, 48), r(24, 30));
        hills += mt(hx + 64, hy + 14, r(36, 44), r(19, 24));
        hills += mt(hx + 18, hy + 24, r(44, 52), r(22, 28));
        hills += mt(hx + 46, hy + 28, r(30, 38), r(14, 19));
        hills += mt(hx + 78, hy + 30, r(24, 30), r(11, 15));
    } else if (k === '野外') {
        hills = '';
    } else if (k === '城镇' || k === '村落' || k === '据点' || k === '遗迹') {
        hills += mt(hx + 40, hy + 8, r(34, 42), r(18, 24));
        hills += mt(hx + 64, hy + 16, r(26, 32), r(12, 16));
    } else {
        hills += mt(hx + 34, hy + 2, r(46, 56), r(32, 40), true);   // 主峰最高，带雪顶
        hills += mt(hx + 2, hy + 12, r(34, 42), r(20, 26));
        hills += mt(hx + 60, hy + 16, r(30, 38), r(15, 20));
        hills += mt(hx + 18, hy + 24, r(38, 46), r(18, 24));
        hills += mt(hx + 44, hy + 28, r(26, 34), r(11, 16));
    }
    if (hills) {
        // 山脚薄雾，让山群融进纸面
        hills += '<ellipse cx="' + n1(hx + 30) + '" cy="' + n1(hy + 44) + '" rx="' + n1(r(56, 68)) +
            '" ry="' + n1(r(5, 7)) + '" fill="#F2E3C6" opacity=".72"/>';
    }

    // 右下角森林（两簇）；城镇 / 据点 / 遗迹不放树，野外加密
    let trees = '';
    const groups = k === '野外' ? 4 : ((k === '城镇' || k === '据点' || k === '遗迹' || k === '水域') ? 0 : (k === '村落' ? 1 : 2));
    for (let g = 0; g < groups; g++) {
        const cx = g % 2 === 0 ? r(276, 302) : r(226, 250);
        const cy = g % 2 === 0 ? r(152, 166) : r(178, 190);
        const cnt = 5 + Math.round(rnd() * 3);
        for (let i = 0; i < cnt; i++) trees += tree(cx + r(-24, 24), cy + r(-13, 13), r(3.6, 5.6));
    }

    // 河：从中上偏左流向右下，细而淡，穿过中间但不抢眼
    const river = '<path d="M' + n1(r(96, 140)) + ' ' + n1(r(6, 18)) + ' Q' + n1(W * 0.42) + ' ' + n1(H * 0.36) +
        ' ' + n1(W * 0.56) + ' ' + n1(H * 0.56) + ' T' + n1(W + 8) + ' ' + n1(H * 0.74) +
        '" stroke="#9BBAB6" stroke-width="1.8" fill="none" opacity=".5" stroke-linecap="round"/>';

    // 左下角海岸 + 波纹
    const coast = '<path d="M-8 ' + n1(H * 0.70) + ' Q' + n1(W * 0.09) + ' ' + n1(H * 0.66) + ' ' +
        n1(W * 0.17) + ' ' + n1(H * 0.80) + ' T' + n1(W * 0.30) + ' ' + H + ' L-8 ' + H + ' Z" ' +
        'fill="#CBDCD6" opacity=".5"/>' +
        '<path d="M-8 ' + n1(H * 0.73) + ' Q' + n1(W * 0.09) + ' ' + n1(H * 0.69) + ' ' +
        n1(W * 0.165) + ' ' + n1(H * 0.825) + '" stroke="#8FA9A6" stroke-width="1.3" fill="none" opacity=".6"/>' +
        '<g stroke="#8FA9A6" stroke-width="1" opacity=".45" stroke-linecap="round">' +
        '<path d="M16 ' + n1(H * 0.90) + ' q6 -3 12 0"/><path d="M46 ' + n1(H * 0.96) + ' q6 -3 12 0"/></g>';

    // 罗盘玫瑰（右上角）
    const cx = 316, cy = 44, cr = 14;
    let rose = '<g opacity=".7">' +
        '<circle cx="' + cx + '" cy="' + cy + '" r="' + cr + '" fill="none" stroke="#8A6A45" stroke-width=".9"/>' +
        '<circle cx="' + cx + '" cy="' + cy + '" r="' + (cr - 3.2) + '" fill="none" stroke="#8A6A45" stroke-width=".7" opacity=".6"/>';
    for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        const long = i % 2 === 0 ? cr - 1 : cr - 5;
        const x2 = cx + Math.sin(a) * long, y2 = cy - Math.cos(a) * long;
        const px = cx + Math.cos(a) * 2.4, py = cy + Math.sin(a) * 2.4;
        const qx = cx - Math.cos(a) * 2.4, qy = cy - Math.sin(a) * 2.4;
        rose += '<path d="M' + n1(px) + ' ' + n1(py) + ' L' + n1(x2) + ' ' + n1(y2) + ' L' + n1(qx) + ' ' + n1(qy) +
            ' Z" fill="' + (i % 2 === 0 ? '#8A6A45' : '#B58C5D') + '"/>';
    }
    rose += '<text x="' + cx + '" y="' + (cy - cr - 2) + '" text-anchor="middle" ' +
        'font-size="6.5" font-family="Georgia,serif" fill="#8A6A45">N</text></g>';

    return '<svg class="bg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' +
        '<defs>' +
          '<linearGradient id="wxpg" x1="0" y1="0" x2=".8" y2="1">' +
            '<stop offset="0" stop-color="#F3E4C6"/><stop offset=".5" stop-color="#E9D6B2"/>' +
            '<stop offset="1" stop-color="#D9BF95"/></linearGradient>' +
          '<radialGradient id="wxpb"><stop offset="0" stop-color="#B98C55" stop-opacity=".20"/>' +
            '<stop offset="1" stop-color="#B98C55" stop-opacity="0"/></radialGradient>' +
          '<radialGradient id="wxvg" cx=".5" cy=".5" r=".8">' +
            '<stop offset=".5" stop-color="#5C3F22" stop-opacity="0"/>' +
            '<stop offset="1" stop-color="#5C3F22" stop-opacity=".26"/></radialGradient>' +
        '</defs>' +
        '<rect width="' + W + '" height="' + H + '" fill="url(#wxpg)"/>' +
        blots +
        // 经纬装饰格
        '<g stroke="#7C5C39" stroke-width=".4" opacity=".07">' +
          '<path d="M26 0V216M52 0V216M78 0V216M104 0V216M130 0V216M156 0V216M182 0V216M208 0V216M234 0V216M260 0V216M286 0V216M312 0V216M338 0V216"/>' +
          '<path d="M0 26H360M0 52H360M0 78H360M0 104H360M0 130H360M0 156H360M0 182H360"/>' +
        '</g>' +
        coast + river +
        // 一条沿边缘绕行的虚线小径，不去中间抢位置
        '<path d="M-6 ' + n1(r(120, 150)) + ' Q' + n1(W * 0.14) + ' ' + n1(r(96, 120)) + ' ' + n1(W * 0.26) + ' ' + n1(r(150, 176)) +
        ' T' + n1(W * 0.46) + ' ' + n1(r(190, 204)) + '" stroke="#A9805A" stroke-width="1.2" fill="none" ' +
        'opacity=".4" stroke-dasharray="4 4"/>' +
        hills + trees + terrainExtra(k, r, rnd) + rose +
        '<rect x="7" y="7" width="346" height="202" fill="none" stroke="#7C5C39" stroke-width="1" opacity=".3"/>' +
        '<rect x="10.5" y="10.5" width="339" height="195" fill="none" stroke="#7C5C39" stroke-width=".5" opacity=".2"/>' +
        '<rect width="' + W + '" height="' + H + '" fill="url(#wxvg)"/>' +
      '</svg>';
}

// ---------------------------------------------------------------------------
// 水墨（修仙 / 武侠）
// ---------------------------------------------------------------------------

/** 折线过中点做二次贝塞尔：峰顶保留高度但变圆，不会成针尖或等距锯齿 */
/** 折线成峰，峰顶留 3px 小拱：既不是针尖，也不会圆成馒头 */
function ridgeLine(pts) {
    let d = 'M' + n1(pts[0][0]) + ' ' + n1(pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
        const p = pts[i], q = pts[i - 1];
        if (p[1] < q[1]) {
            // 上升段：到峰顶前 3px 拱一下，再落
            d += ' L' + n1(p[0] - 6) + ' ' + n1(p[1] + 4);
            d += ' Q' + n1(p[0]) + ' ' + n1(p[1] - 1.6) + ' ' + n1(p[0] + 6) + ' ' + n1(p[1] + 4);
        } else {
            d += ' L' + n1(p[0]) + ' ' + n1(p[1]);
        }
    }
    return d;
}

/** 一层山：峰宽峰高都拉开差距，才有远山的层次 */
function ridge(rnd, baseY, amp, minW, maxW) {
    const r = (a, b) => a + rnd() * (b - a);
    const pts = [[-10, baseY]];
    let x = -10;
    while (x < W + 10) {
        const w = r(minW, maxW);
        pts.push([x + w * r(0.38, 0.62), baseY - amp * r(0.22, 1.0)]);
        pts.push([x + w, baseY - amp * r(0, 0.22)]);
        x += w;
    }
    pts.push([W + 10, baseY]);
    return ridgeLine(pts) + ' L' + (W + 10) + ' ' + H + ' L-10 ' + H + ' Z';
}

/** 远树：一竖 + 几点，代替画不像的松树 */
function farTree(x, y, s) {
    return '<path d="M' + n1(x) + ' ' + n1(y) + ' L' + n1(x) + ' ' + n1(y - s * 2.4) + '" stroke="#3D4752" stroke-width="1" opacity=".55"/>' +
        '<circle cx="' + n1(x - s * 0.7) + '" cy="' + n1(y - s * 1.7) + '" r="' + n1(s * 0.5) + '" fill="#3D4752" opacity=".35"/>' +
        '<circle cx="' + n1(x + s * 0.6) + '" cy="' + n1(y - s * 2.0) + '" r="' + n1(s * 0.42) + '" fill="#3D4752" opacity=".32"/>';
}

/** 水墨风格的地形装饰：只加与题材相容的几笔 */
function inkExtra(kind, rnd) {
    const r = (a, b) => a + rnd() * (b - a);
    if (kind === '城镇' || kind === '村落' || kind === '据点') {
        const n = kind === '城镇' ? 4 : (kind === '村落' ? 3 : 2);
        let g = '<g stroke="#3D4752" stroke-width=".8" opacity=".55">';
        for (let i = 0; i < n; i++) {
            const x = 18 + i * 17, y = 200 - (i % 2) * 5, w = 11, h = 7;
            g += '<path d="M' + x + ' ' + y + ' l' + (w / 2) + ' -4 l' + (w / 2) + ' 4" fill="none"/>' +
                '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" fill="none"/>';
        }
        return g + '</g>';
    }
    if (kind === '水域') {
        return '<g stroke="#5C6773" stroke-width=".8" opacity=".4">' +
            '<path d="M8 204 q2 -6 4 0 M16 208 q2 -6 4 0 M24 203 q2 -6 4 0"/>' +
            '<path d="M330 206 q2 -6 4 0 M338 202 q2 -6 4 0"/></g>';
    }
    if (kind === '遗迹') {
        let g = '<g stroke="#3D4752" stroke-width=".9" opacity=".5">';
        for (let i = 0; i < 3; i++) {
            const x = 22 + i * 16, y = 198, h = 12 + (i % 2) * 7;
            g += '<path d="M' + x + ' ' + y + ' v-' + h + ' M' + (x + 4) + ' ' + y + ' v-' + Math.round(h * 0.6) + '"/>';
        }
        return g + '</g>';
    }
    return '';
}

function ink(seed, kind) {
    const k = String(kind || '');
    const rnd = mulberry32(hashStr(seed + '|ink' + '|' + k));
    const r = (a, b) => a + rnd() * (b - a);

    const farD = ridge(rnd, k === '山地' ? 104 : 118, k === '山地' ? 44 : 34, 72, 132);
    const nearD = ridge(rnd, k === '水域' ? 160 : 178, k === '水域' ? 22 : 30, 58, 104);

    // 云气：柳叶形（两端尖）贴着山腰，只在局部遮断山体，才是山水画里的留白
    let cloud = '';
    for (let i = 0; i < 2; i++) {
        const cx = r(60, 300), cy = r(92, 112), w = r(20, 32), h = r(2.2, 3.2);
        cloud += '<path d="M' + n1(cx - w) + ' ' + n1(cy) +
            ' Q' + n1(cx) + ' ' + n1(cy - h * 2) + ' ' + n1(cx + w) + ' ' + n1(cy) +
            ' Q' + n1(cx) + ' ' + n1(cy + h * 2) + ' ' + n1(cx - w) + ' ' + n1(cy) + ' Z" ' +
            'fill="#F8F3E8" opacity="' + n1(r(0.62, 0.85)) + '"/>';
    }

    // 苔点：山脚几粒墨
    let moss = '';
    for (let i = 0; i < 7; i++) {
        moss += '<ellipse cx="' + n1(r(20, 340)) + '" cy="' + n1(r(150, 188)) + '" rx="' + n1(r(1.2, 2.6)) +
            '" ry="' + n1(r(0.9, 1.8)) + '" fill="#3D4752" opacity="' + n1(r(0.18, 0.38)) + '"/>';
    }

    // 飞鸟
    let birds = '';
    const bn = 2 + Math.round(rnd());
    for (let i = 0; i < bn; i++) {
        const bx = r(46, 210), by = r(30, 70);
        birds += '<path d="M' + n1(bx) + ' ' + n1(by) + ' q3.6 -2.6 7.2 0 M' + n1(bx + 7.2) + ' ' + n1(by) +
            ' q3.6 -2.6 7.2 0" stroke="#3D4752" stroke-width=".8" fill="none" opacity=".38"/>';
    }

    // 远树几丛，长在山脚；水域 / 城镇 / 据点只留一两棵
    const treeN = k === '野外' ? 5 : ((k === '水域' || k === '城镇' || k === '据点' || k === '遗迹') ? 1 : 3);
    let trees = '';
    for (let i = 0; i < treeN; i++) {
        trees += farTree(r(22, 334), r(184, 198), r(3.2, 5.4));
    }

    // 朱印：左下角（右下角留给定图署名）
    const sx = 18, sy = 166;
    const seal = '<g opacity=".82">' +
        '<rect x="' + sx + '" y="' + sy + '" width="19" height="19" rx="1.5" fill="none" stroke="#A6402F" stroke-width="1.7"/>' +
        '<path d="M' + (sx + 5) + ' ' + (sy + 6) + ' h9 M' + (sx + 5) + ' ' + (sy + 10) + ' h9 ' +
        'M' + (sx + 5) + ' ' + (sy + 14) + ' h5 M' + (sx + 10) + ' ' + (sy + 5) + ' v10" ' +
        'stroke="#A6402F" stroke-width="1.3" opacity=".85"/></g>';

    return '<svg class="bg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' +
        '<defs>' +
          '<linearGradient id="wxig" x1="0" y1="0" x2=".25" y2="1">' +
            '<stop offset="0" stop-color="#FBF7EE"/><stop offset=".55" stop-color="#F3EBD9"/>' +
            '<stop offset="1" stop-color="#E4D8BF"/></linearGradient>' +
          '<linearGradient id="wxwt" x1="0" y1="0" x2="0" y2="1">' +
            '<stop offset="0" stop-color="#5C6773" stop-opacity="0"/>' +
            '<stop offset="1" stop-color="#5C6773" stop-opacity=".12"/></linearGradient>' +
          '<radialGradient id="wxib"><stop offset="0" stop-color="#8C7A5E" stop-opacity=".08"/>' +
            '<stop offset="1" stop-color="#8C7A5E" stop-opacity="0"/></radialGradient>' +
        '</defs>' +
        '<rect width="' + W + '" height="' + H + '" fill="url(#wxig)"/>' +
        '<circle cx="' + n1(r(24, 336)) + '" cy="' + n1(r(20, 196)) + '" r="52" fill="url(#wxib)"/>' +
        '<circle cx="' + n1(r(24, 336)) + '" cy="' + n1(r(20, 196)) + '" r="66" fill="url(#wxib)"/>' +
        '<path d="' + farD + '" fill="#46535F" opacity=".22"/>' +
        '<path d="' + nearD + '" fill="#2F3945" opacity=".38"/>' +
        '<path d="' + nearD + '" fill="none" stroke="#2F3843" stroke-width=".8" opacity=".22"/>' +
        cloud + moss + trees + birds +
        // 水面（水域区域加宽，读起来是一片湖而不是一条河）
        '<rect x="0" y="' + (k === '水域' ? H - 46 : H - 26) + '" width="' + W + '" height="' +
          (k === '水域' ? 46 : 26) + '" fill="url(#wxwt)"/>' +
        '<path d="M0 194 Q90 191 180 194 T360 193" stroke="#5C6773" stroke-width=".8" fill="none" opacity=".18"/>' +
        (k === '水域' ? '<path d="M0 184 Q90 180 180 185 T360 182" stroke="#5C6773" stroke-width=".7" fill="none" opacity=".2"/>' : '') +
        '<path d="M' + n1(r(232, 288)) + ' 196 q6 3.2 12 0 z" fill="#3D4752" opacity=".38"/>' +
        inkExtra(k, rnd) +
        seal +
        '<rect x="7" y="7" width="346" height="202" fill="none" stroke="#8C7A5E" stroke-width=".7" opacity=".16"/>' +
      '</svg>';
}

// ---------------------------------------------------------------------------

/**
 * 生成一张内置底图。
 * @param {'parchment'|'ink'|string} style
 * @param {string} seed 地名（同一个地名永远得到同一张图）
 * @param {string} [kind] 区域类型（城镇 / 村落 / 野外 / 山地 / 水域 / 遗迹 / 据点）
 */
export function buildRegionArt(style, seed, kind) {
    return String(style) === 'ink' ? ink(seed || '', kind) : parchment(seed || '', kind);
}
