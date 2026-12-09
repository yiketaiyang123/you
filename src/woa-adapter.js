/* =====================================================================
 * WOA 战斗适配层 · v3
 * 作用：把酒馆（SillyTavern）里的角色变量，归一化成战斗引擎能吃的 roster
 * 依赖：无。酒馆里自动用 getVariables()；浏览器里自动退回内置样例数据
 * 用法：
 *   [script src="woa-adapter.js"]
 *   const { allies, bag, meta } = await WOA.read();
 *   await WOA.commit(allies);      // 战后写回
 * ===================================================================== */
(function (root) {
  'use strict';

  /* ---------------- 配置：字段别名 ---------------- */
  /* 不同角色卡字段名差异极大，按顺序试，第一个命中的用 */
  const ALIAS = {
    hp:      ['生命.当前', '气血', '气血值', 'HP', 'hp', '血量', '生命值', '状态.生命.当前', '生命'],
    hpMax:   ['生命.上限', '气血上限', '最大生命', '最大气血', 'HP上限', 'hpMax', '生命值上限', '生命.最大'],
    mp:      ['灵力.当前', '法力', '法力值', 'MP', 'mp', '内力', '魔力', '真气', '状态.灵力.当前', '灵力'],
    mpMax:   ['灵力.上限', '法力上限', '最大灵力', 'MP上限', 'mpMax', '内力上限', '灵力.最大'],
    sp:      ['体力.当前', '耐力', 'SP', 'sp', '精力', '气力', '体力'],
    spMax:   ['体力.上限', '耐力上限', '最大体力', 'SP上限', 'spMax', '体力.最大'],
    lv:      ['等级', 'LV', 'Lv', 'lv', '级别', '修为'],
    job:     ['职业', '身份', '称号', '种族职业', 'class'],
    str:     ['属性.力量', '力量', '力', 'STR', 'str'],
    agi:     ['属性.敏捷', '敏捷', '敏', 'AGI', 'agi'],
    con:     ['属性.体质', '体质', '体', 'CON', 'con'],
    per:     ['属性.感知', '感知', '感', 'PER', 'per'],
    int:     ['属性.智力', '智力', '智', 'INT', 'int'],
    skills:  ['技能', '技能列表', '已学技能', '掌握技能', 'skills', '功法'],
    bag:     ['背包.物品', '背包', '物品栏', '行囊', '道具', 'inventory', '持有物品'],
    party:   ['队伍', '队友', '同伴', '队伍成员', 'party', 'team'],
    buffs:   ['状态', '状态效果', 'debuff', 'buff', '异常状态'],
  };

  /* 变量根：MVU 卡在 stat_data 下，普通卡直接铺在顶层 */
  const ROOTS = ['stat_data', '角色', '玩家', '人物', ''];

  /* 技能字典：与插件技能库同名时直接取权威数值，不再从描述里猜 */
  const SKILL_DICT = {
    '破甲斩':   { cost: 'atk', cd: 2, pct: .18, form: 'slash',   d: '造成 18% 伤害，目标护甲 -30%', tg: ['单体', '破防'] },
    '疾风连刺': { cost: 'atk', cd: 1, pct: .07, hits: 3, form: 'slash', d: '3×7% 伤害，命中 +1 SP', tg: ['多段', '单体'] },
    '烈阳斩':   { cost: 'atk', cd: 3, pct: .28, form: 'fire',    d: '造成 28% 伤害，附加灼烧 2 层', tg: ['单体', '持续'] },
    '雷霆震击': { cost: 'atk', cd: 2, pct: .16, form: 'thunder', d: '造成 16% 伤害，眩晕 1 回合', tg: ['单体', '控制'] },
    '霜天雪葬': { cost: 'atk', cd: 3, pct: .14, form: 'ice', aoe: true, d: '对全体造成 14% 伤害，冻结', tg: ['群体', '控制'] },
    '守势':     { cost: 'act', cd: 0, pct: 0, healPct: .1,  form: 'holy',   d: '本回合减伤 40%，回复 14% SP', tg: ['自身', '防御'] },
    '灼热药膏': { cost: 'act', cd: 0, pct: 0, healPct: .22, form: 'nature', d: '回复单体 22% 生命，清除流血', tg: ['单体', '治疗'] },
    '圣光庇护': { cost: 'act', cd: 2, pct: 0, healPct: .18, form: 'holy', aoe: true, d: '全队 18% 护盾，清除 1 个负面', tg: ['群体', '护盾'] },
    '战旗号令': { cost: 'act', cd: 3, pct: 0, healPct: 0,   form: 'impact', d: '全队攻击 +30%（2 轮）', tg: ['群体', '增益'] },
    '影步':     { cost: 'act', cd: 2, pct: 0, healPct: 0,   form: 'arcane', d: '自身闪避 +50%，下次攻击必中', tg: ['自身', '机动'] },
    /* 领域类：pct 是「落地那一下」的伤害；持续规则见 parseField 编译结果 */
    '领域展开': {
      cost: 'atk', cd: 3, pct: .25, form: 'arcane', aoe: true,
      d: '展开【凛冬命域】，持续 5 回合，至多 8 名目标；领域内敌方动作须敏捷对抗（守方+5），失败冻结并受 20 点固定伤害；友方获得吸收 1000 点伤害的护盾',
      tg: ['领域', '群体', '控制'],
      field: 'frostDomain',
    },
  };

  /* 元素关键词 → 特效形态 */
  const FORM = [
    [/火|焰|炎|灼|焚|燃/, 'fire'],
    [/冰|霜|雪|寒|冻/, 'ice'],
    [/雷|电|霆|闪|震/, 'thunder'],
    [/圣|光|祈|祷|佑|辉/, 'holy'],
    [/自然|藤|木|草|毒|药/, 'nature'],
    [/影|暗|冥|咒|魂|虚空/, 'arcane'],
    [/斩|刺|剑|刃|击|砍|拳/, 'slash'],
  ];

  /* ---------------- 工具 ---------------- */
  const isObj = v => v && typeof v === 'object';

  /** 深度取值：'生命.当前' → obj.生命.当前；支持数组下标 */
  function get(o, path) {
    if (!path) return undefined;
    const segs = String(path).split('.');
    let cur = o;
    for (const s of segs) {
      if (cur == null) return undefined;
      cur = cur[s];
    }
    return cur;
  }

  /** 按别名表逐个试，返回第一个「不是 undefined 且不是空对象」的值 */
  function pick(o, key) {
    const list = ALIAS[key] || [];
    for (const p of list) {
      const v = get(o, p);
      if (v === undefined || v === null || v === '') continue;
      if (Array.isArray(v)) { if (v.length) return v; continue; }
      if (isObj(v)) continue;
      return v;
    }
    return undefined;
  }

  /** 数字兜底，非数字返回 undefined（别把 '很多' 当 0） */
  function num(v) {
    if (typeof v === 'number' && isFinite(v)) return v;
    if (typeof v === 'string') {
      const m = v.match(/-?\d+(\.\d+)?/);
      if (m) return parseFloat(m[0]);
    }
    return undefined;
  }

  /** 从 {当前,上限} 或 '369/420' 里取一对值 */
  function pair(o, curKey, maxKey) {
    let cur = num(pick(o, curKey));
    let max = num(pick(o, maxKey));
    if (cur === undefined) {
      const raw = get(o, ALIAS[curKey][0]);
      if (typeof raw === 'string' && raw.includes('/')) {
        const [a, b] = raw.split('/').map(num);
        cur = a; if (max === undefined) max = b;
      }
    }
    return [cur, max];
  }

  /* ---------------- 环境探测 ---------------- */
  function detect() {
    const hasHelperRead = typeof root.getVariables === 'function';
    const mvu = !!(root.Mvu && typeof root.Mvu.getMvuData === 'function');
    const st = !!(root.SillyTavern && typeof root.SillyTavern.getContext === 'function');
    return {
      env: (hasHelperRead || st) ? 'tavern' : 'browser',
      helper: hasHelperRead,
      mvu,
      st,
    };
  }

  /* ---------------- 读原始变量 ---------------- */
  function readRaw() {
    const env = detect();
    const out = { source: 'mock', chat: null, character: null, error: null };

    if (env.helper) {
      try { out.chat = root.getVariables({ type: 'chat' }); } catch (e) { out.error = String(e); }
      try { out.character = root.getVariables({ type: 'character' }); } catch (e) { /* 无角色卡时正常报错 */ }
      if (out.chat) out.source = 'chat';
    } else if (env.st && root.TavernHelper && typeof root.TavernHelper.getVariables === 'function') {
      try { out.chat = root.TavernHelper.getVariables({ type: 'chat' }); out.source = 'chat'; }
      catch (e) { out.error = String(e); }
    }

    /* MVU 卡的权威数据在最后一楼，优先于 chat */
    if (env.mvu) {
      try {
        const m = root.Mvu.getMvuData({ type: 'message', message_id: 'latest' });
        if (m && (m.stat_data || m.角色)) { out.chat = m; out.source = 'mvu'; }
      } catch (e) { /* 没初始化时忽略 */ }
    }
    return out;
  }

  /** 剥掉外层根，拿到真正的数据字典 */
  function flatten(raw) {
    if (!raw) return {};
    for (const r of ROOTS) {
      if (!r) return raw;
      const v = get(raw, r);
      if (isObj(v) && !Array.isArray(v)) return v;
    }
    return raw;
  }

  /* ---------------- 技能归一化 ---------------- */
  /* 角色卡的技能多是纯文字，这里从描述里反推数值 */
  function skillFromVar(sv, idx) {
    if (typeof sv === 'string') sv = { 名称: sv };
    const n = sv.名称 || sv.name || sv.n || sv.技能名 || ('技能' + (idx + 1));
    let d = sv.描述 || sv.desc || sv.说明 || sv.d || '';
    if (d === n) d = '';
    const text = n + ' ' + d;

    /* ① 技能库里有同名 → 直接用权威数值 */
    const known = SKILL_DICT[n];
    if (known) {
      return Object.assign({
        id: sv.id || ('v' + idx), n,
        ec: { fire: '224,118,47', ice: '127,192,232', thunder: '143,127,216',
              holy: '232,207,138', nature: '122,175,120', arcane: '150,120,200',
              slash: '194,85,74', impact: '170,160,140' }[known.form],
        g: n.slice(0, 1), hits: 1, aoe: false, src: 'dict',
      }, known);
    }

    /* ② 没有就从头像描述里反推 */

    let form = 'impact';
    for (const [re, f] of FORM) { if (re.test(text)) { form = f; break; } }

    /* 百分比：优先取「造成 X%」，其次任意 X% */
    let pct = 0.15;
    const m = d.match(/造成\s*(\d+(?:\.\d+)?)\s*%/) || d.match(/(\d+(?:\.\d+)?)\s*%/);
    if (m) pct = Math.min(0.6, parseFloat(m[1]) / 100);

    /* 多段：3×7% / 三段 */
    let hits = 1;
    const mh = d.match(/(\d+)\s*[×xX]\s*\d+/);
    if (mh) { hits = parseInt(mh[1], 10); pct = pct / Math.max(1, hits); }

    const heal = /治疗|回复|愈合|恢复|回血/.test(text);
    const aoe = /全体|群体|范围|所有敌人|全队/.test(text);
    const buff = /增益|提升|强化|护盾|减伤|闪避|免疫/.test(text);

    return {
      id: sv.id || ('v' + idx),
      n,
      cost: heal || buff ? 'act' : 'atk',
      cd: num(sv.冷却) ?? num(sv.cd) ?? (pct > 0.2 ? 2 : 1),
      d: d || ('造成 ' + Math.round(pct * 100) + '% 伤害'),
      tg: [aoe ? '群体' : '单体', heal ? '治疗' : buff ? '增益' : '伤害'],
      pct: heal || buff ? 0 : pct,
      healPct: heal ? Math.max(0.1, pct) : (buff && aoe ? 0.12 : 0),
      hits, aoe, form,
      ec: { fire: '224,118,47', ice: '127,192,232', thunder: '143,127,216',
            holy: '232,207,138', nature: '122,175,120', arcane: '150,120,200',
            slash: '194,85,74', impact: '170,160,140' }[form],
      g: n.slice(0, 1),
      src: 'var',
    };
  }

  /* ---------------- 单位归一化 ---------------- */
  function toUnit(name, o, side, idx) {
    const [hp, hpMaxRaw] = pair(o, 'hp', 'hpMax');
    const [mp, mpMaxRaw] = pair(o, 'mp', 'mpMax');
    const [sp, spMaxRaw] = pair(o, 'sp', 'spMax');

    const lv = num(pick(o, 'lv')) ?? 1;
    const con = num(pick(o, 'con')) ?? 10;
    const per = num(pick(o, 'per')) ?? 10;
    const agi = num(pick(o, 'agi')) ?? 10;

    /* 读不到就用公式推，系数可调 */
    const mhp = hpMaxRaw ?? (con * 12 + lv * 20);
    const mmp = mpMaxRaw ?? (per * 8 + lv * 10);
    const msp = spMaxRaw ?? 160;

    const rawSkills = pick(o, 'skills');
    const skills = Array.isArray(rawSkills) ? rawSkills.map(skillFromVar) : [];

    const rawBuffs = pick(o, 'buffs');
    const buffs = Array.isArray(rawBuffs) ? rawBuffs.map(b => {
      if (typeof b === 'string') return [b.slice(0, 1), '192,80,63'];
      return [String(b.名称 || b.name || '?').slice(0, 1), b.颜色 || '192,80,63'];
    }) : [];

    return {
      id: side === 'foe' ? ('e' + idx) : ('u' + idx),
      n: name,
      r: String(pick(o, 'job') || (side === 'foe' ? '敌' : '冒险者')),
      lv,
      hp: hp ?? mhp, mhp,
      mp: mp ?? mmp, mmp,
      sp: sp ?? Math.round(msp * 0.6), msp,
      spd: Math.round(agi / 2 + lv * 0.3),
      ec: side === 'foe' ? '170,90,90' : '201,169,97',
      g: name.slice(0, 1),
      side,
      tags: [],
      buffs,
      skills,
      attrs: {
        str: num(pick(o, 'str')) ?? 10,
        agi, con, per,
        int: num(pick(o, 'int')) ?? 10,
      },
      raw: o,
    };
  }

  /* ---------------- 背包归一化 ---------------- */
  /* 类型字段 → 分类（优先于关键词猜测） */
  const TYPE_MAP = [
    [/药|丹|膏|剂|消耗|食物|投掷/, 'consumable'],
    [/装备|武器|防具|饰品|gear/, 'gear'],
    [/材料|素材|材料类/, 'material'],
    [/任务|剧情|关键/, 'quest'],
  ];
  const CAT_MAP = [
    [/药|丹|膏|剂|卷轴|食物|酒|符/, 'consumable'],
    [/剑|刀|弓|甲|盾|盔|戒|链|披风|靴|杖/, 'gear'],
    [/矿|草|皮|骨|晶|木|石|材料/, 'material'],
    [/任务|信|钥|令|印|图/, 'quest'],
  ];

  function toItem(it, idx) {
    if (typeof it === 'string') it = { 名称: it };
    const n = it.名称 || it.name || it.n || ('物品' + (idx + 1));
    const desc = it.描述 || it.desc || it.说明 || it.效果 || '';
    const text = n + ' ' + desc + ' ' + (it.类型 || '');
    let cat = String(it.类型 || it.cat || '');
    const valid = ['consumable', 'gear', 'material', 'quest'];
    if (!valid.includes(cat)) {
      const byType = TYPE_MAP.find(([re]) => re.test(cat));
      if (byType) cat = byType[1];
      else {
        cat = 'material';
        for (const [re, c] of CAT_MAP) { if (re.test(text)) { cat = c; break; } }
      }
    }
    const isConsumable = cat === 'consumable';
    const healM = desc.match(/回复?\s*(\d+)\s*%/);
    return {
      id: it.id || ('i' + idx),
      n,
      cat,
      qty: num(it.数量 ?? it.qty ?? it.count) ?? 1,
      desc: desc || '—',
      healPct: healM ? parseFloat(healM[1]) / 100 : (isConsumable ? 0.2 : 0),
      raw: it,
    };
  }

  /* ---------------- 样例数据（浏览器里跑原型用） ---------------- */
  const MOCK = {
    stat_data: {
      卡恩: {
        职业: '剑士', 等级: 9,
        生命: { 当前: 420, 上限: 420 },
        灵力: { 当前: 180, 上限: 180 },
        体力: { 当前: 120, 上限: 200 },
        属性: { 力量: 14, 敏捷: 11, 体质: 16, 感知: 9, 智力: 8 },
        技能: ['破甲斩', '疾风连刺', '烈阳斩', '领域展开', '影步'],
        状态: [],
      },
      莉娅: {
        职业: '游侠', 等级: 8,
        生命: { 当前: 330, 上限: 330 },
        灵力: { 当前: 150, 上限: 200 },
        体力: { 当前: 160, 上限: 180 },
        属性: { 力量: 11, 敏捷: 17, 体质: 12, 感知: 15, 智力: 10 },
        技能: ['疾风连刺', '影步'],
      },
      希尔薇: {
        职业: '牧师', 等级: 8,
        生命: { 当前: 290, 上限: 290 },
        灵力: { 当前: 280, 上限: 280 },
        体力: { 当前: 80, 上限: 160 },
        属性: { 力量: 7, 敏捷: 9, 体质: 11, 感知: 18, 智力: 15 },
        技能: ['灼热药膏', '圣光庇护', '守势'],
      },
      布尔德: {
        职业: '骑士', 等级: 7,
        生命: { 当前: 520, 上限: 520 },
        灵力: { 当前: 90, 上限: 90 },
        体力: { 当前: 140, 上限: 160 },
        属性: { 力量: 16, 敏捷: 6, 体质: 19, 感知: 8, 智力: 6 },
        技能: ['守势', '战旗号令'],
      },
      背包: {
        物品: [
          { 名称: '灼热药膏', 数量: 3, 类型: '药', 描述: '回复 22% 生命，清除流血' },
          { 名称: '铁箭', 数量: 24, 类型: '材料', 描述: '游侠制式箭矢' },
          { 名称: '断刃', 数量: 1, 类型: '任务', 描述: '刻着古文字的残刃，任务品' },
          { 名称: '雪山草', 数量: 7, 类型: '材料', 描述: '生长在雪线的草药' },
          { 名称: '精铁长剑', 数量: 1, 类型: '装备', 描述: '攻击 +12' },
          { 名称: '回灵丹', 数量: 2, 类型: '药', 描述: '回复 30% 灵力' },
        ],
      },
    },
  };

  /* ---------------- 对外：read ---------------- */
  function read(opts) {
    const cfg = Object.assign({ party: null, mock: MOCK }, opts || {});
    const raw = readRaw();
    const src = raw.chat || (cfg.mock && cfg.mock);
    const data = flatten(src);

    /* 队友名单：优先变量里的队伍，其次调用方指定，最后取「有生命字段的对象」 */
    let names = cfg.party;
    if (!names) {
      const p = pick(data, 'party');
      if (Array.isArray(p)) names = p.map(x => typeof x === 'string' ? x : (x.名称 || x.name));
      else if (isObj(p)) names = Object.keys(p);
    }
    if (!names) {
      names = Object.keys(data).filter(k => isObj(data[k]) && pick(data[k], 'hp') !== undefined);
    }
    names = (names || []).filter(n => isObj(data[n]));

    const allies = names.map((n, i) => toUnit(n, data[n], 'ally', i));
    const bagRaw = pick(data, 'bag') || (isObj(data.背包) ? data.背包.物品 : null);
    const bag = (Array.isArray(bagRaw) ? bagRaw : Object.values(bagRaw || {}))
      .map(toItem).filter(Boolean);

    return {
      allies,
      bag,
      meta: {
        source: raw.source,
        env: detect(),
        names,
        unresolved: names.filter(n => pick(data[n], 'hp') === undefined),
        at: Date.now(),
      },
    };
  }

  /* ---------------- 对外：commit 写回 ---------------- */
  /* 只写资源三条，其余结构不动，避免把角色卡写坏 */
  async function commit(allies) {
    const env = detect();
    const patch = {};
    (allies || []).forEach(u => {
      if (u.side !== 'ally') return;
      patch[u.n] = {
        生命: { 当前: Math.max(0, Math.round(u.hp)) },
        灵力: { 当前: Math.max(0, Math.round(u.mp)) },
        体力: { 当前: Math.max(0, Math.round(u.sp)) },
      };
    });
    if (!Object.keys(patch).length) return { ok: false, reason: 'empty' };

    if (env.helper && typeof root.insertOrAssignVariables === 'function') {
      try {
        await root.insertOrAssignVariables(patch, { type: 'chat' });
        return { ok: true, method: 'chat' };
      } catch (e) { return { ok: false, reason: String(e) }; }
    }
    if (root.Mvu && typeof root.Mvu.setMvuData === 'function') {
      try {
        const cur = root.Mvu.getMvuData({ type: 'message', message_id: 'latest' }) || {};
        Object.keys(patch).forEach(n => {
          const t = get(cur, 'stat_data.' + n) ? cur.stat_data[n] : (cur[n] = cur[n] || {});
          Object.assign(t, patch[n]);
        });
        await root.Mvu.setMvuData(cur, { type: 'message', message_id: 'latest' });
        return { ok: true, method: 'mvu' };
      } catch (e) { return { ok: false, reason: String(e) }; }
    }
    /* 浏览器：只打日志，方便调试 */
    console.log('[WOA] commit(dry-run)', patch);
    return { ok: true, method: 'dry-run' };
  }

  /* ---------------- 对外：监听 AI 改血（兜底） ---------------- */
  function guard(cb) {
    if (!root.Mvu || !root.Mvu.events || typeof root.eventOn !== 'function') return false;
    root.eventOn(root.Mvu.events.VARIABLE_UPDATE_ENDED, (next, prev) => {
      /* 战斗期内如果 AI 动了生命字段，把旧值塞回去 */
      try { if (cb && cb(next, prev) === false) return; } catch (e) { /* ignore */ }
    });
    return true;
  }

  /* =====================================================
     变量订阅：AI 每楼写完变量 → 立刻回调
     三层降级：MVU 事件 > 酒馆消息事件 > 轮询指纹比对
     ===================================================== */
  function hash(s) {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return h;
  }

  function watch(cb) {
    const st = { on: false, mode: 'none', last: '', timer: null, fire: null };

    function snapshot() {
      const d = read();
      const key = JSON.stringify([
        d.allies.map(u => [u.n, Math.round(u.hp), Math.round(u.mp), u.lv, (u.skills || []).length, (u.buffs || []).length]),
        d.bag.map(i => [i.n, i.qty]),
      ]);
      return { d, key };
    }

    function fire(why) {
      let s;
      try { s = snapshot(); } catch (e) { return; }
      const h = String(hash(s.key));
      if (h === st.last) return;      // 没变就不回调，避免空转
      st.last = h;
      try { cb(s.d, { why, at: Date.now(), mode: st.mode }); } catch (e) { /* 回调里的错误不污染适配层 */ }
    }
    st.fire = fire;

    /* ① MVU：变量解析完的瞬间 */
    if (root.Mvu && root.Mvu.events && typeof root.eventOn === 'function') {
      try {
        root.eventOn(root.Mvu.events.VARIABLE_UPDATE_ENDED, () => fire('mvu'));
        st.on = true; st.mode = 'mvu';
        fire('init');
        return st;
      } catch (e) { /* 往下退 */ }
    }

    /* ② 酒馆消息事件：延迟 300ms 等 MVU 先跑完 */
    if (typeof root.eventOn === 'function' && root.tavern_events) {
      try {
        const ev = root.tavern_events.MESSAGE_RECEIVED || root.tavern_events.GENERATION_ENDED;
        if (ev) {
          root.eventOn(ev, () => setTimeout(() => fire('msg'), 300));
          st.on = true; st.mode = 'msg';
          fire('init');
          return st;
        }
      } catch (e) { /* 往下退 */ }
    }

    /* ③ 轮询兜底（浏览器里就是这个） */
    st.on = true; st.mode = 'poll';
    fire('init');
    st.timer = setInterval(() => fire('poll'), 2000);
    return st;
  }

  function unwatch(st) {
    if (!st) return;
    if (st.timer) clearInterval(st.timer);
    st.on = false;
    /* 事件解绑依赖酒馆的 eventRemoveListener，拿不到就只停轮询 */
    if (typeof root.eventRemoveListener === 'function') {
      try {
        if (root.Mvu && root.Mvu.events) root.eventRemoveListener(root.Mvu.events.VARIABLE_UPDATE_ENDED);
      } catch (e) { /* ignore */ }
    }
  }

  /* =====================================================
     领域 / 场地：把中文技能描述编译成可执行规则
     ===================================================== */
  const ELEM = [
    [/霜|冰|寒|凛|雪|冻/, 'ice', '127,192,232'],
    [/炎|火|燃|灼|焰|熔/, 'fire', '224,118,47'],
    [/雷|电|霆|闪/, 'thunder', '143,127,216'],
    [/圣|光|辉|神/, 'holy', '232,207,138'],
    [/木|藤|自然|毒|草/, 'nature', '122,175,120'],
    [/星|奥|秘|法阵|命运|领?域/, 'arcane', '150,120,200'],
  ];
  const CN_NUM = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  const ATTR_CN = { 敏捷: 'agi', 力量: 'str', 体质: 'con', 感知: 'per', 智力: 'int' };

  function cnNum(s) {
    if (!s) return 0;
    if (/^\d+$/.test(s)) return parseInt(s, 10);
    /* 十一 ~ 十九 */
    if (s.length === 2 && s[0] === '十') return 10 + (CN_NUM[s[1]] || 0);
    if (s.length === 2 && s[1] === '十') return (CN_NUM[s[0]] || 0) * 10;
    return CN_NUM[s] || 0;
  }

  function num1(re, t) {
    const m = t.match(re);
    return m ? parseFloat(m[1]) : undefined;
  }

  /** 判断这段文字是不是一个领域类技能 */
  function isFieldSkill(text) {
    return /领域|结界|法阵|场域|展开|光环场|主场/.test(text) && /持续|存续|期间|回合/.test(text);
  }

  /**
   * 编译领域。
   * 只做「抽参数」，不做语义理解——语义由角色卡作者或模型保证。
   * 抽不到的字段留 undefined，由调用方用默认值兜底并标记 uncertain。
   */
  function parseField(text, name) {
    const t = String(text || '');
    const guessed = [];

    let turns = num1(/持续\s*(\d+)\s*回合/, t) || num1(/存续\s*(\d+)\s*回合/, t);
    if (turns === undefined) {
      const m = t.match(/持续\s*([一二三四五六七八九十]+)\s*回合/);
      if (m) turns = cnNum(m[1]);
    }
    if (turns === undefined) { turns = 3; guessed.push('turns'); }

    let flat = num1(/(\d+)\s*点固定/, t);
    if (flat === undefined) flat = num1(/承受\s*(\d+)\s*点/, t);
    if (flat === undefined) { flat = 10; guessed.push('flat'); }

    let amt = num1(/吸收\s*(\d+)\s*点/, t);
    if (amt === undefined) amt = num1(/护盾[^\d]{0,6}(\d+)\s*点/, t);

    let maxTargets = num1(/至多\s*(\d+)\s*名/, t) || num1(/最多\s*(\d+)\s*名/, t);
    if (maxTargets === undefined) maxTargets = 6;

    const unique = /锁定无法重复|无法重复释放|唯一|互斥/.test(t) || true; // 领域默认互斥

    let el = 'arcane', ec = '150,120,200';
    for (const [re, e, c] of ELEM) { if (re.test(t)) { el = e; ec = c; break; } }

    /* 检定：按句切开，只认「同时含关键词和『对抗』」的那句 */
    const mkCheck = (kw) => {
      const seg = t.split(/[；;\n。]/).find(s => kw.test(s) && /对抗/.test(s));
      if (!seg) return null;
      const am = seg.match(/(敏捷|力量|体质|感知|智力)\s*对抗/);
      if (!am) return null;
      const attr = ATTR_CN[am[1]];
      const defBonus = num1(/守方[^+\d]{0,4}\+?\s*(\d+)/, seg) || 0;
      const dmg = num1(/(\d+)\s*点固定/, seg) || flat;
      const interrupt = /打断|冻结|中断|作废/.test(seg);
      return { attr, defBonus, dmg, interrupt };
    };

    const actChk = mkCheck(/动作/);
    const atkChk = mkCheck(/攻击/);

    /* 领域名优先取描述里第一个【】 */
    const inner = (t.match(/【([^】]{2,10})】/) || [])[1];

    const onOpen = [];
    if (amt > 0) {
      onOpen.push({ k: 'shield', to: 'ally', amt, n: (t.match(/【([^】]*眷顾|保护|庇佑)】/) || [])[1] || '护盾' });
    }
    if (/厄运|削弱|削弱命中|命中削减/.test(t)) {
      onOpen.push({ k: 'mark', to: 'foe', n: (t.match(/【([^】]*厄运)】/) || [])[1] || '厄运' });
    }

    return {
      id: 'f_' + hash(name || t),
      n: inner || name || '无名领域',
      skName: name || '',
      el, ec, turns,
      unique: true,          // 领域默认场上互斥
      maxTargets, amt: amt || 0,
      guessed,
      onOpen,
      onFoeAct: actChk ? {
        check: { attr: actChk.attr, defBonus: actChk.defBonus },
        fail: [].concat(actChk.interrupt ? [{ k: 'interrupt' }] : [])
          .concat([{ k: 'flat', v: actChk.dmg, el }]),
      } : null,
      onFoeAtk: atkChk ? {
        check: { attr: atkChk.attr, defBonus: atkChk.defBonus },
        fail: [{ k: 'flat', v: atkChk.dmg, el }],
      } : null,
      tiers: {},
    };
  }

  /** 从 read() 结果里挑出所有领域技能 */
  function readFields(data) {
    const out = [];
    ((data && data.allies) || []).forEach(u => {
      (u.skills || []).forEach(sk => {
        const text = sk.n + ' ' + (sk.d || '');
        if (!isFieldSkill(text)) return;
        const f = parseField(text, sk.n);
        f.owner = u.id || u.n;
        if (f.turns >= 2) out.push(f);
      });
    });
    return out;
  }

  root.WOA = {
    read, commit, guard, detect,
    watch, unwatch,
    parseField, readFields, isFieldSkill,
    _alias: ALIAS, _mock: MOCK,
  };
})(typeof window !== 'undefined' ? window : globalThis);
