// 演示：按真实事件的格式放一场大任务，再加一组突发状况。内容都是示范数据，没有连接 Claude Code。
// 剧本里每件事都照真实的快慢来，不等画面演完：下一件到了就到了，看画面跟不跟得上。
import { W, bus, wait, tween, ease } from 'cw/core.js';
import * as D from 'cw/demo-data.js';
import { zh, chars } from 'cw/lang.js';
import { isOutput, rowOf } from 'cw/client.js';
import { replayer } from 'cw/replay.js';
import { liver } from 'cw/live.js';
const STOP = Symbol('stop');
function hhmm(min) { const d = new Date(Date.now() + min * 60000); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; }

export async function init() {
  const m = W.mods, dir = () => m.director; let token = 0, seq = 0, paused = false, clock = !W.q.get('time'), touched = 0;
  const push = e => dir()?.push?.(twice(e) ? { ...e, past: true } : e), ui = (fn, ...a) => m.ui?.[fn]?.(...a);
  const rep = replayer({ dir, ui, note: () => { ui('demoNote', zh`重演 · 放的是录下来的真事`); panel(); } });                       // 录下来的真事，见 replay.js
  const lv = liver({ dir, ui, swap: fn => swap(fn), panel: () => panel() }); if (W.q.get('demo') === 'live') lv.connect();      // 接着真客户端，见 live.js
  // 换回来的会话，走的时候手上那一步会再演一次：剧本里的每一步都有编号（step），演过的标成 past，"回看"里不记第二遍
  let told = {}, back2 = false, era = 0; const lined = new Map(), owed = new Map();      // lined：插了话、她还没看到的；owed：你说了、她还没答完的
  function twice(e) { if (!e.step) return false; const s = (told[cid] ??= new Set()), had = s.has(e.step); s.add(e.step); return had && back2; }
  for (const n of ['pointerdown', 'keydown', 'keyup', 'input']) addEventListener(n, () => { touched = W.t; }, true);      // 你还在动，就不演"客户端先答了"

  // 主任务走到哪了、你选了什么：换去别的会话再回来，从这里接着。体力是整个账号共用的，换会话不变
  const back = hhmm(133);
  let cid = 's1', came = null, five = 64, stage = 'start', ways = D.FIRST, own = '', made = D.build(), shelves = {}, login = '', chose = '', halted = null, sent = 0, prog = {}, solo = false; const waiting = { s1: false, s2: false }, loot = () => made.files.map(f => ({ ...f })), out = () => loot().filter(f => isOutput('/w/' + f.path, { root: '/w' }));      // loot：做出来的文件；out：里头算"输出内容"的
  // late：那边收工以后你又说过话的，她最后回的是哪句。换回来先把原来的现场摆好，再停到最新这一句；走的时候还没答完的，接着答
  let late = {}; const newest = c => {
    const q = lined.get(cid); if (q?.length) { lined.delete(cid); for (const a of q) push({ t: 'aside', id: a.id, state: 'seen' }); owed.set(cid, q.map(a => a.text).join(zh`；`)); }
    if (late[cid]) push({ ...late[cid], seen: true }); if (owed.has(cid)) return reply(owed.get(cid), true)(c);
  };
  // 她写成的文档，写完一个，台上当场落下一个，和接真客户端时一样。put：主线里已经写成的
  let put = new Map(); const laid = () => [...put.values()].reverse(), landed = path => { const f = cid === 's1' && !put.has(path) && out().find(x => x.path === path); if (!f) return; put.set(path, { ...f, at: ++seq }); push({ t: 'goods', files: laid() }); };
  // came：从哪个会话过来的；shelves：每个会话台上的输出内容；chose、login：掉线那题你选了什么、她最后怎么说的；halted：主任务停在哪种状态；waiting：哪个会话有题还没答；sent：审查是什么时候派出去的；prog：每一段做到第几件了；solo：正放的是单独一段，不是主线
  const ROOM = { s1: ['shop-checkout', 0.18], s1a: ['shop-checkout', 0.07], s2: ['auth-service', 0.31], s3: [zh`周报`, 0.22] };                       // 项目文件夹、上下文占多少
  // 一段可以随时被换掉的剧本。swap：只是换会话，两边的进度都留着
  function play(fn, { clean = true, swap = false, drop = false, id = 's1' } = {}) {
    const my = ++token; begun = true; if (rep.on) { rep.stop(); ui('demoNote', SAMPLE); }
    if (clean) { dir()?.reset?.({ swap, drop }); back2 = swap; if (!swap) { era++; solo = true; lined.clear(); owed.clear(); told = {}; five = 64; stage = 'start'; waiting.s1 = waiting.s2 = false; ways = D.FIRST; own = login = chose = ''; made = D.build(); shelves = {}; put = new Map(); late = {}; prog = {}; sent = 0; came = halted = null; } base(id); }
    const c = {
      wait: async s => { await wait(s); if (my !== token) throw STOP; },
      until: async (test, max = 60) => { const t0 = W.t; while (!test()) { await wait(0.05); if (my !== token) throw STOP; if (W.t - t0 > max) return false; } return true; },
      calm: (max = 14) => c.until(() => !dir().playing, max),   // 等她把手上的演完
      tool: async (kind, input, result = {}, { lead = 0, run = 0.3 } = {}, step) => {
        const id = 't' + ++seq; push({ t: 'tool', id, kind, at: 'start', name: input.name });
        if (kind === 'code' && lead > 0.6) { await c.wait(0.25); lead -= 0.25; push({ t: 'tool', id, at: 'input', path: input.path, lang: input.lang, op: input.op }); }      // 文件名先到，内容写完才整段到
        if (lead > 0) await c.wait(lead); push({ t: 'tool', id, at: 'input', ...input }); if (run > 0) await c.wait(run); push({ t: 'tool', id, at: 'end', ok: true, ...result, step }); if (kind === 'code') landed(input.path); return id;
      },
      think: async s => { push({ t: 'think', on: true }); await c.wait(s); push({ t: 'think', on: false }); },
      // 一段剧本挨着演：字是她说的话，数字是待办走到第几条，数组是一件事，{ all } 是几件一起来。key 记着做到第几件，换会话回来接着做
      act: async (list, key) => {
        for (let i = key ? prog[key] ?? 0 : 0; i < list.length; i++) {
          const s = list[i], step = key && `${key}#${i}`; if (key) prog[key] = i; if (typeof s === 'string') { push({ t: 'say', text: s, step }); await c.wait(0.9); } else if (typeof s === 'number') todos(s);
          else if (s.all) { await Promise.all(s.all.map((x, j) => c.tool(...x, step && `${step}.${j}`))); await c.wait(s.gap); } else { await c.tool(...s, step); await c.wait(s[3].gap); }
        } if (key) prog[key] = list.length;
      },
      // 手上没事，只剩等小助手
      idle: async test => { if (test()) return; const id = 't' + ++seq; push({ t: 'tool', id, kind: 'agent', at: 'start' }); await c.until(test, 300); push({ t: 'tool', id, at: 'end' }); },
    };
    return fn(c).catch(e => { if (e !== STOP) console.error('[演示]', e); });
  }
  const meter = (left, pct, reset = back) => push({ t: 'meter', ctx: { pct }, tidyAt: 0.8, five: { left: five = left ?? five, reset }, week: { left: 71, reset: zh`周五 9:00` } });
  const left = id => ((shelves[id] ?? D.SIDE[id]?.files ?? []).some(f => f.fresh !== false) ? 'new' : 'idle');
  const CUSTOM = new Map();
  let customSeq = 0;
  const allDemoSessions = () => [...D.SESSIONS, ...CUSTOM.values()];
  const list = () => {
    const now2 = { s1: waiting.s1 ? 'wait' : halted ? { interrupt: 'stop', limit: 'out', rest: 'idle' }[halted.why] ?? 'fail' : stage === 'end' ? left('s1') : 'busy', s2: waiting.s2 ? 'wait' : login ? 'idle' : 'busy' };
    return allDemoSessions().map((s, idx) => ({
      ...s,
      floor: s.floor ?? idx + 2,
      state: now2[s.id] ?? CUSTOM.get(s.id)?.state ?? left(s.id),
      here: s.id === cid,
    }));
  };
  function base(id = 's1') {
    cid = id; if (id === 'replay') return;
    const item = allDemoSessions().find(x => x.id === id) ?? { title: id };
    const meta = CUSTOM.get(id);
    const floorNum = meta?.floor ?? (allDemoSessions().findIndex(x => x.id === id) + 2 || 2);
    const provInfo = meta
      ? { provider: meta.provider, providerLabel: meta.providerLabel, providerShort: meta.providerShort, accent: meta.accent, floor: floorNum, model: '' }
      : id === 's2'
        ? { provider: 'claude', providerLabel: 'Claude Code', providerShort: 'CC', accent: '#D97757', floor: 3, model: '' }
        : id === 's3'
          ? { provider: 'codex', providerLabel: 'Codex CLI', providerShort: 'CX', accent: '#10A37F', floor: 4, model: '' }
          : { provider: 'antigravity', providerLabel: 'Antigravity', providerShort: 'AG', accent: '#FC8416', floor: 2, model: '' };
    W.setSessionContext?.(provInfo);
    m.room?.setFloor?.(floorNum, provInfo);
    m.city?.setFloor?.(floorNum);
    push({ t: 'link', on: true }); push({ t: 'session', id, title: item.title, name: ROOM[id]?.[0] ?? meta?.folder ?? 'workspace' });
    push({ t: 'sessions', list: list() }); meter(null, ROOM[id]?.[1] ?? 0.12);
  }
  const todos = (n, also) => push({ t: 'todo', items: D.TODO.map((text, i) => ({ text, status: i < n ? 'done' : i === n || i === also ? 'doing' : 'todo' })) });

  // ---------- 主线：支付接口迁移 ----------
  const STEPS = ['start', 'ask', 'code', 'review', 'fix', 'end'], TODAY = [0, 2, 3, 6, 8, 9], CTX = [0.18, 0.31, 0.33, 0.52, 0.8, 0.24], LEFT = [64, 61, 61, 56, 50, 46], AGO = [0, 4, 6, 11, 16, 22];      // 走到每一段时：待办到第几条、上下文占多少、额度剩多少、开工几分钟了
  // 聊天记录的短写法：['you', 几分钟前, 说了什么]、['claude', 说了什么]、[做的事, 写上什么, 别的]
  const rows = l => l.map(([k, a, b]) => (k === 'you' ? { who: k, ago: a, text: b } : k === 'claude' ? { who: k, text: a } : { who: 'do', kind: k, text: a, ...b }));
  const row = ([k, i, r = {}]) => { const x = rowOf({ ...i, ...r, kind: k }); return [x.kind, x.text, x]; }, told1 = l => l.flatMap(s => (typeof s === 'string' ? [['claude', s]] : typeof s === 'number' ? [] : s.all ? s.all.map(row) : [row(s)])), team = l => l.map(a => ['agent', a.name, { id: a.id, state: a.state }]);
  // 从中间开演的（跳到某一段、换了布景重新载入）：前面几步没有真演一遍，但聊天记录里要有，往上翻才看得到过程。已经有记录的，导演那边不会再补
  function story(at) {
    const l = [['you', AGO[at], D.TASK], ['claude', D.SAY.look], ...told1(D.LOOK), ...team(D.SCOUTS), ...told1(D.DIG), ['claude', D.SAY.found]];
    if (at > 1) l.push(['ask', '', { list: D.ASK.map((q, i) => ({ h: q.header, q: q.question, a: Object.keys(D.KEYS).find(k => D.KEYS[k] === ways[i]) })) }], ['claude', D.okay(ways, own)]);
    if (at > 2) l.push(...told1(made.build), ['claude', D.SAY.split]);
    if (at > 3) l.push(...team(D.REVIEW), ...told1(made.after), ['bg', D.BG.name, { state: 'fail' }], ...told1(made.limit), ...Object.values(made.fix).flatMap(told1), ['claude', D.SAY.all]);
    if (at > 4) l.push(...told1(made.last));
    return rows(l);
  }
  // 从中间开演的，前面派过的小助手、跑过的后台命令和工作流，也补进"后台任务"
  const ran = at => { const was = (a, flow) => ({ kind: 'agent', id: a.id, name: a.name, what: a.what, text: a.said, tok: a.tok, state: a.state, sec: a.at, ...(flow && { flow, step: a.step }) }); return [...D.SCOUTS.map(a => was(a)), ...(at > 3 ? [{ kind: 'cmd', ...D.BG, state: 'fail', sec: 14 }, { kind: 'flow', ...D.WORK, state: 'done', sec: 56 }, ...D.REVIEW.map(a => was(a, D.WORK.id))] : [])]; };
  // 派一批小助手出去，各干各的，到点一个个交回来；她这边接着干自己的。gone：已经派出去多久了（换会话回来，早就坐在那儿的）；flow：这批人属于哪个工作流
  function hire(c, list, { gap = 0.04, gone = 0, on, flow } = {}) {
    const t0 = W.t - gone, ev = []; let left = 0; if (flow) push({ t: 'work', ...flow, state: 'start', sec: gone });
    list.forEach((a, i) => { const who = { t: 'agent', id: a.id, name: a.name, what: a.what, ...(flow && { flow: flow.id, step: a.step }) }; if (a.at <= gone) return ev.push([0, { ...who, state: 'spawn', was: a.state, sec: gone, took: a.at, text: a.said, tok: a.tok }]); left++; ev.push([gone ? 0 : i * gap, { ...who, state: 'spawn', ...(gone && { seated: true, past: true, sec: gone }) }], [Math.max(gone + 0.1, (i > 14 ? 21 : 6.5) + i * 0.13), { t: 'agent', id: a.id, state: 'step', tool: a.tool, text: a.text, tok: Math.round(a.tok * 0.4) }], [a.at, { t: 'agent', id: a.id, state: a.state, text: a.said, tok: a.tok }]); });
    ev.sort((a, b) => a[0] - b[0]); (async () => { for (const [t, e] of ev) { if (W.t - t0 < t) await c.until(() => W.t - t0 >= t, 300); push(e); if (/^(done|fail|stop)$/.test(e.state)) { left--; on?.(e.id); } } if (flow) push({ t: 'work', id: flow.id, state: 'done', took: Math.max(...list.map(a => a.at)) }); })().catch(e => { if (e !== STOP) console.error('[演示]', e); });
    return { get left() { return left; }, get sec() { return W.t - t0; } };
  }
  // 这一轮改过的文件：照剧本里真写过、改过的数，算法和客户端一样。命令画的那张图、导出的那张表，算新建的
  function edits() {
    const m = new Map(), add = (path, plus, minus, born, anew) => { const was = m.get(path); m.set(path, { name: path.split('/').pop(), path, plus: plus + (anew ? 0 : was?.plus ?? 0), minus: minus + (anew ? 0 : was?.minus ?? 0), born: was ? was.born : born }); };
    for (const s of [made.build, made.after, made.limit, ...Object.values(made.fix), made.last].flat().flatMap(s => s.all ?? [s])) if (s[0] === 'code') { const r = rowOf({ ...s[1], kind: 'code' }), anew = s[1].op === 'create'; add(s[1].path, r.plus, r.minus, anew && !s[1].kept, anew); }
    for (const f of loot()) if (!m.has(f.path)) add(f.path, f.plus ?? 0, 0, true); return [...m.values()];
  }
  async function migrate(c, from = 'start') {
    solo = false; const again = from === 'back', at = STEPS.indexOf(again ? stage : from), till = p => at <= STEPS.indexOf(p);      // back = 从别的会话回来：接着上次那一步，不重新接单
    const end = more => push({ t: 'done', recap: D.recap(ways, own), full: D.full(ways, own), files: [...laid(), ...out().filter(f => !put.has(f.path))], edits: edits(), ask: zh`要不要先发到预发环境试一遍？`, actions: [zh`发到预发环境`, zh`等我看完再说`], ...more });
    if (at > 0) push({ t: 'history', rows: story(at), tasks: ran(at) }); if (again && at < 5 && put.size) push({ t: 'goods', files: laid(), past: true });
    if (again && halted) { todos(3); meter(null, 0.36); if (halted.why === 'rest') return newest(c); push({ t: 'stop', why: halted.why, until: halted.until, reason: halted.reason, past: true }); return halted.why === 'limit' ? rested(c) : undefined; }      // 停在那儿的，回来还是停在那儿
    if (again && at === 5) { todos(9); meter(null, CTX[5]); end({ files: shelves.s1 ?? out(), seen: true }); return newest(c); }
    if (at > 0) { if (!again) { push({ t: 'task', text: D.TASK, past: true }); await c.wait(0.4); } todos(TODAY[at]); meter(again ? null : LEFT[at], CTX[at]); if (again && at === 1) hire(c, D.SCOUTS, { gone: 99 }); }
    if (till('start')) {
      if (!again) { await c.wait(0.4); push({ t: 'hello' }); await c.wait(3); }                    // 你进门，她先打个招呼
      if (prog.look === undefined) { push({ t: 'task', text: D.TASK, step: 'task' }); await c.wait(1.9); await c.think(2.8); todos(0); push({ t: 'say', text: D.SAY.look, step: 'look' }); await c.wait(0.9); } else todos(0);
      await c.act(D.LOOK, 'look'); const gone = prog.six ? W.t - prog.six : 0; prog.six ??= W.t; const six = hire(c, D.SCOUTS, { gone }); if (!gone) await c.wait(1.6);
      todos(1); meter(63, 0.22); await c.act(D.DIG, 'dig'); meter(62, 0.28); await c.idle(() => !six.left); todos(2); meter(61, 0.31); await c.wait(0.8); await c.think(2.2); push({ t: 'say', text: D.SAY.found, step: 'found' }); await c.wait(2);
    }
    if (till('ask')) { stage = 'ask'; learn(await ask(c, D.ASK)); }
    if (till('code')) {
      stage = 'code'; if (at < 2 || (again && prog.build === undefined)) { await c.wait(0.9); push({ t: 'say', text: D.okay(ways, own), step: 'okay' }); await c.wait(1.2); } todos(3); await c.act(made.build, 'build'); meter(56, 0.47); push({ t: 'bg', id: D.BG.id, name: D.BG.name, cmd: D.BG.cmd, state: 'start' });
      await c.wait(0.4); push({ t: 'say', text: D.SAY.split, step: 'split' }); await c.wait(1.1);
    }
    if (till('review')) {
      stage = 'review'; const here = again && at === 3 ? Math.max(8, W.t - sent) : 0, q = [], bg = prog.limit === undefined; sent = W.t - here; todos(6); if (at === 3 && bg) push({ t: 'bg', id: D.BG.id, name: D.BG.name, cmd: D.BG.cmd, state: 'start', past: true });
      const all = hire(c, D.REVIEW, { gone: here, flow: D.WORK, on: id => { if (made.fix[id]) q.push(id); } });
      if (bg) c.wait(Math.max(0, 5 - here)).then(() => push({ t: 'bg', id: D.BG.id, state: 'out', tail: D.BG.tail.split('\n').slice(0, 2).join('\n') })).catch(() => {});      // 跑到一半，已经输出了两行
      if (!here) await c.wait(2.7); else q.push(...D.REVIEW.filter(a => a.at <= here && made.fix[a.id] && prog[a.id] !== made.fix[a.id].length).sort((a, b) => a.at - b.at).map(a => a.id));      // 你在别处那会儿报上来的真问题，还没改完的接着改
      await c.act(made.after, 'after');                                             // 人刚派出去，招手还没收，她就接着干自己的
      if (bg) { await c.until(() => all.sec > 11.5); push({ t: 'bg', id: D.BG.id, state: 'fail', tail: D.BG.tail, step: 'bg' }); await c.wait(0.9); }
      await c.act(made.limit, 'limit'); if (bg) await c.think(2);                   // 后台的测试没过：当场去补
      for (let id; ;) { await c.idle(() => q.length || !all.left); if (!q.length) break; await c.wait(0.4); todos(6, 7); id = q.shift(); await c.act(made.fix[id], id); }      // 审查的一报上真问题，马上改
      await c.wait(1.2);
    }
    if (till('fix')) {
      stage = 'fix'; todos(8); meter(50, 0.8); if (!prog.last) { push({ t: 'say', text: D.SAY.all, step: 'all' }); await c.wait(1.8); push({ t: 'compact', on: true }); await c.wait(4.4); push({ t: 'compact', on: false, to: 0.15 }); await c.wait(1.5); }      // 审查结果都收进来，上下文满了：自动压缩
      await c.act(made.last, 'last');
    }
    stage = 'end'; todos(9); meter(46, CTX[5]); await c.wait(1.6); end();
  }

  // 提问：两边都能答，谁先答算谁的。太久没人动，就演"客户端先答了"。返回每道题的回答
  const early = {};                                                             // 答完那半秒里就换走了的：答案先记着，回来接着用
  async function ask(c, questions, id = 'q' + ++seq) {
    const me = cid; let got = early[me] ?? null; delete early[me];
    if (!got) {
      waiting[me] = true; push({ t: 'ask', id, questions }); touched = W.t; const off = bus.on('answer', a => { if (a.id !== id) return; got = a; if (cid !== me) { early[me] = a; waiting[me] = false; } });
      await c.until(() => got || W.t - touched > 45, 600).finally(off); waiting[me] = false;
    }
    const answers = got?.answers ?? Object.fromEntries(questions.map(q => [q.question, q.options.slice(0, q.multiSelect ? 2 : 1).map(o => o.label).join(', ')])); push({ t: 'askEnd', id, by: got ? 'world' : 'client', answers });
    return answers;
  }
  const picks = answers => Object.values(answers).map(v => String(v).trim());      // 每道题选了哪一样
  const learn = answers => { const got = picks(answers); ways = got.map((v, i) => D.KEYS[v] ?? D.FIRST[i]); own = got.filter(v => v && !D.KEYS[v]).join(zh`，`).replace(/\s+/g, ' ').slice(0, chars(40)); made = D.build(ways); };      // 你选的真会写进代码里；自己写的，先记下
  // 体力恢复：演示里等 24 秒，就当作到点了。整个账号一起恢复，但停下的活不自动接着干
  const rested = async c => { await c.wait(24); ui('toast', { title: zh`演示：当作已经到 ${back} 了`, safe: true }); await c.wait(1.5); if (halted) halted = { why: 'rest' }; meter(100, dir().S.ctx?.pct ?? 0.3, hhmm(133 + 300)); };

  // ---------- 突发状况：先摆到"正写到一半"，再出事 ----------
  const mid = async (c, n = 3, run = 6) => { push({ t: 'history', rows: story(2), tasks: ran(2) }); push({ t: 'task', text: D.TASK, past: true }); todos(n); meter(61, 0.36); await c.wait(0.3); c.tool(...made.build[1].slice(0, 3), { lead: 1.7, run }).catch(() => {}); await c.wait(2.9); };
  const SC = {
    async quiz(c) {
      push({ t: 'task', text: zh`把便签重做一版` }); await c.wait(2); push({ t: 'think', on: true }); await c.wait(2.6); const got = await ask(c, D.QUIZ);
      await c.wait(1); push({ t: 'say', text: zh`记下了：${Object.values(got).map(a => a.replace(/,\s*/g, zh`、`)).join(zh`；`)}。` }); push({ t: 'think', on: true });
    },
    async think(c) { push({ t: 'task', text: zh`想想这周怎么安排` }); await c.wait(2); push({ t: 'think', on: true }); },                  // 半分钟看完：托腮、转笔、转椅子看窗外，再走去窗边
    async stop(c) { await mid(c); push({ t: 'stop', why: 'interrupt' }); },
    async error(c) { await mid(c); push({ t: 'stop', why: 'error', reason: zh`服务器暂时太忙` }); },
    async limit(c) { await mid(c); five = 0; push({ t: 'stop', why: 'limit', until: back }); await rested(c); },
    async link(c) { await mid(c, 3, 20); push({ t: 'link', on: false }); await c.wait(9); push({ t: 'link', on: true }); },
    async permit(c) { await mid(c, 3, 24); push({ t: 'permit', id: 'p1' }); await c.wait(16); push({ t: 'permitEnd', id: 'p1', ok: true }); },
    async plan(c) { push({ t: 'task', text: zh`给结账页加上开发票` }); await c.wait(2); push({ t: 'think', on: true }); await c.wait(3.5); push({ t: 'plan', id: 'pl' }); await c.wait(16); push({ t: 'planEnd', ok: true }); await c.wait(1); push({ t: 'think', on: true }); },
    async compact(c) { await mid(c, 3); meter(55, 0.79); await c.calm(12); push({ t: 'compact', on: true }); await c.wait(5); push({ t: 'compact', on: false, to: 0.12 }); },
    async burst(c) { push({ t: 'task', text: zh`把所有小工具过一遍` }); await c.wait(1.9); for (let i = 1; i <= 12; i++) await c.tool('read', { path: `tools/tool-${String(i).padStart(2, '0')}.html`, text: D.tool(i) }, {}, { lead: 0.12, run: 0.28 }); push({ t: 'think', on: true }); },
    async flood(c) { push({ t: 'task', text: zh`批量改标题` }); await c.wait(1.9); for (let i = 1; i <= 8; i++) { const f = `tool-${i}.html`; await c.tool('code', { path: f, ...D.retitle(i, i === 5) }, {}, { lead: 0.15, run: 0.25 }); await c.tool('run', { cmd: `npx html-validate ${f}` }, { ok: i !== 5, out: i === 5 ? zh`error 第 4 行：<title> 没有结束标签` : zh.of('check')`通过` }, { lead: 0.1, run: 0.3 }); } push({ t: 'think', on: true }); },
    crowd: c => SC.many(c, 15), crowd20: c => SC.many(c, 20),
    async many(c, total) {
      const few = total === 15, name = D.REVIEW.find(a => a.state === 'stop').name, l = D.REVIEW.slice(0, total).map(a => (a.state === 'stop' ? { ...a, state: 'fail' } : a)); push({ t: 'task', text: few ? zh`分十五路审查这次改动` : zh`分二十路审查这次改动` }); await c.wait(2); const all = hire(c, l); await c.wait(1); await c.idle(() => !all.left);
      await c.wait(1.5); push({ t: 'done', recap: [few ? zh`十五路审查跑完十四路。"${name}"没跑成，沙箱一直连不上，要不要换个时间再试？` : zh`二十路审查跑完十九路。"${name}"没跑成，沙箱一直连不上，要不要换个时间再试？`], files: [] });
    },
    async flow(c) {
      push({ t: 'task', text: zh`全面检查一遍` }); await c.wait(2); push({ t: 'say', text: zh`东西比较多，我开一个工作流：分头找问题，逐个核对，再汇总。` }); push({ t: 'tool', id: 'wf', kind: 'agent', at: 'start' });
      const plan = [...new Set(D.SWEEP.map(a => a.step))], all = D.SWEEP.map(a => ({ ...a })), end = a => a.over ?? Object.assign(a, { at: a.at ?? W.t - 2, over: W.t, state: a.bad ? 'stop' : 'done', text: a.said, tok: a.need }); push({ t: 'work', id: 'w2', name: zh`全面检查`, what: zh`分头找问题，逐个核对，再汇总`, state: 'start', steps: plan.map(name => ({ name, list: [] })) });
      // 同时最多十四个在跑；别的都查完了才轮到汇总
      const tell = (done, stop) => {
        all.filter(a => !a.bad).slice(0, done).forEach(end); all.filter(a => a.bad && stop).forEach(end); const wait = all.filter(a => !a.over), now = wait.filter(a => a.step !== plan[2] || wait.length === 1).slice(0, 14); for (const a of now) if (!a.at) Object.assign(a, { at: W.t, state: 'run', text: a.what, tok: Math.round(a.need * 0.3) });
        push({ t: 'work', id: 'w2', steps: plan.map(name => ({ name, list: all.filter(a => a.step === name && a.at) })) }); push({ t: 'flow', name: zh`全面检查`, run: now.length, done, stop, plan });
      };
      let done = 0, stop = 0; for (let i = 0; done < 60; i++) { tell(done, stop); await c.wait(1.1); if (i > 5) done = Math.min(60, done + 2 + (i % 3 === 0)); if (i === 14) stop = 1; }      // 头几秒大家还在进门，没有做完的
      tell(60, 1); push({ t: 'work', id: 'w2', state: 'done' }); await c.wait(2.4); push({ t: 'flow', name: null }); push({ t: 'tool', id: 'wf', at: 'end' }); await c.wait(1); push({ t: 'done', recap: [zh`检查完了：61 项里 60 项没问题，有 1 项没跑起来，我把它记在最后了。`], full: zh`## 检查结果\n\n- 没问题：60 项\n- 没跑起来：1 项（\`notes.html\` 的打印样式，浏览器没有响应）\n`, files: [] });
    },
    async list(c) {                                               // 板子写不下的长清单：缩着写，走到板前按 E 看全
      push({ t: 'task', text: zh`把草图改一轮` }); await c.wait(1.6); const job = n => push({ t: 'todo', items: D.LONG.map((text, i) => ({ text, status: i < n ? 'done' : i === n ? 'doing' : 'todo' })) });
      for (let n = 5; n < D.LONG.length; n++) { job(n); await c.tool('read', { path: `sketch/part-${n}.js`, text: D.tool(n) }, {}, { lead: 0.4, run: 0.8 }); await c.tool('code', { path: `sketch/part-${n}.js`, ...D.retitle(n, false) }, {}, { lead: 0.5, run: 3.5 }); await c.calm(6); await c.wait(1.5); }
      job(D.LONG.length); await c.wait(1.6); push({ t: 'done', recap: [zh`这一轮十二件都改完了。`], files: [] });
    },
    async long(c) { push({ t: 'task', text: zh`把视频转成 GIF` }); await c.wait(2); await c.tool('run', { cmd: 'ffmpeg -i demo.mp4 -vf fps=12 demo.gif' }, { ok: true, bg: true }, { lead: 0.5, run: 5 }); push({ t: 'bg', id: 'b9', name: zh`ffmpeg 转 GIF`, state: 'start' }); push({ t: 'say', text: zh`转换要一会儿，先放到后台跑，我接着写说明。` }); push({ t: 'think', on: true }); await c.wait(10); push({ t: 'bg', id: 'b9', state: 'done', tail: 'frame=  360 fps= 36 size=  2412kB time=00:00:30.00 speed=3.0x' }); },
    async image(c) { push({ t: 'task', text: zh`照这张图改结账流程` }); await c.wait(2); await c.tool('image', { path: D.FLOW.path, name: D.FLOW.name, draw: D.FLOW.draw }, {}, { run: 1 }); push({ t: 'think', on: true }); },
    async chat(c) { push({ t: 'task', text: zh`防重复扣款是怎么做到的？` }); await c.wait(2); push({ t: 'think', on: true }); await c.wait(3); push({ t: 'done', recap: [zh`给每次付款贴一个编号。网断了要重试，就带着同一个编号去，对方一看这笔办过了，就不会再扣一次钱。编号要跟着订单走，不能每次重试都换新的。`], files: [] }); },
    async idle() {},
    async other(c) { (async () => { await c.wait(9); knock(); })().catch(() => {}); await migrate(c, 'code'); },                    // 这边正写着，那边来问
    async login(c) {
      const L = D.LOGIN; if (cid !== 's2') base('s2'); push({ t: 'history', rows: rows(L.story) }); const job = n => push({ t: 'todo', items: L.todo.map((text, i) => ({ text, status: i < n ? 'done' : i === n ? 'doing' : 'todo' })) });
      if (login) { job(3); push({ t: 'done', recap: [login], files: [], seen: true }); return newest(c); }                           // 上次来已经答过了
      if (five <= 0) { job(chose ? 2 : 1); push({ t: 'stop', why: 'limit', until: back, step: 'limit' }); return rested(c); }                      // 体力是整个账号共用的：那边用完了，这边也干不了
      if (!chose) { job(1); if (!waiting.s2) { push({ t: 'think', on: true }); await c.wait(3.6); } chose = picks(await ask(c, L.ask))[0] || L.ask[0].options[2].label; await c.wait(1.2); }      // 没人催你来的：她还在干活，干到要问了才问。答过的不再问
      job(2); push({ t: 'think', on: true }); await c.wait(5); login = L.done[chose] ?? L.other; job(3); push({ t: 'done', recap: [login], files: [] });
    },
  };
  // 另一个会话来问你：这边不停手，只在角上出一块牌子
  const knock = () => {
    const to = cid === 's2' ? 's1' : 's2'; if (to === 's1') { if (STEPS.indexOf(stage) > 1) return ui('toast', { title: zh`迁移那边已经问过了`, text: zh`想再看一次，点"跳到提问"`, safe: true }); stage = 'ask'; } else login = chose = '';
    waiting[to] = true; push({ t: 'sessions', list: list() });
    const targetTitle = D.SESSIONS.find(s => s.id === to).title;
    const floorIdx = D.SESSIONS.findIndex(s => s.id === to) + 2;
    bus.emit('phone:notify', {
      id: to,
      floor: floorIdx,
      provider: to === 's2' ? 'claude' : 'antigravity',
      providerLabel: to === 's2' ? 'Claude Code' : 'Antigravity',
      providerShort: to === 's2' ? 'CC' : 'AG',
      accent: to === 's2' ? '#D97757' : '#FC8416',
      title: targetTitle,
      state: 'wait',
      text: zh`过去看看，这边不会停`,
      canReply: true,
    });
    ui('toast', { title: zh`"${targetTitle}"在等你回答`, text: zh`过去看看，这边不会停`, key: 'G', sec: 8, act: () => jump(to) });
  };

  // 换会话：电梯运行或画面擦一下 0.4 秒，直接站到那边的真实状态，不重演
  const veil = document.createElement('div'); veil.style.cssText = 'position:fixed;inset:-10% -30%;z-index:60;pointer-events:none;background:#FFF8EC;border-left:14px solid #FC8416;border-right:14px solid #FC8416;transform:translateX(-140%) skewX(-12deg);display:grid;place-items:center';
  const veilTag = document.createElement('div'); veilTag.style.cssText = 'font:700 clamp(24px,4vw,52px)/1.2 var(--head,sans-serif);color:#1E2A5A;letter-spacing:.03em;transform:skewX(12deg);padding:16px 36px;border-radius:14px;background:rgba(255,255,255,.78);box-shadow:0 12px 36px rgba(30,42,90,.18);display:none';
  veil.append(veilTag); document.body.append(veil);
  async function swap(fn, meta) {
    if (meta?.floor) {
      const col = meta.accent || '#FC8416';
      veil.style.borderLeftColor = veil.style.borderRightColor = col;
      const arrow = meta.fromFloor && meta.floor !== meta.fromFloor ? (meta.floor > meta.fromFloor ? '▲ ' : '▼ ') : '';
      veilTag.textContent = `${arrow}${meta.floor}. OG${meta.providerLabel ? ' · ' + meta.providerLabel : ''}`;
      veilTag.style.display = 'block';
      bus.emit('sound', 'lift');
    } else {
      veil.style.borderLeftColor = veil.style.borderRightColor = '#FC8416';
      veilTag.style.display = 'none';
      bus.emit('sound', 'whoosh');
    }
    await tween(0.24, k => { veil.style.transform = `translateX(${-140 + 140 * k}%) skewX(-12deg)`; }, ease.out);
    fn();
    await tween(0.28, k => { veil.style.transform = `translateX(${140 * k}%) skewX(-12deg)`; }, ease.in);
    veil.style.transform = 'translateX(-140%) skewX(-12deg)';
  }
  const side = id => async c => { const s = D.SIDE[id]; push({ t: 'history', rows: rows(s.story) }); push({ t: 'todo', items: s.todo.map(text => ({ text, status: 'done' })) }); push({ t: 'done', recap: s.recap, files: shelves[id] ?? s.files, seen: true }); return newest(c); };      // 早就做完的会话：进来只把现场摆好
  const SAMPLE = zh`演示数据 · 没有连接 Antigravity`, hold = on => { if (paused === on) return; paused = on; window.CW.freeze(on); ui('demoNote', on ? zh`已暂停 · 点一下画面或走一步就继续` : SAMPLE); };
  const wake = () => hold(false);                                             // 暂停着点了别的：先接着走，不然看着像按钮坏了
  const stir = e => { if (paused && !e.target?.closest?.('#ui .dev') && !/^(Key[BMNP]|Tab|Escape|Backquote|Shift|Control|Alt|Meta|F\d)/.test(e.code ?? '')) { wake(); panel(); } };
  for (const n of ['pointerdown', 'keydown', 'keyup']) addEventListener(n, stir, true);      // 界面会截住按下，截不住松开：按 R 去答题，松手也能把暂停解开
  const jump = (id, home = false) => {
    wake();
    const curList = list();
    const fromFloor = curList.find(s => s.id === cid)?.floor ?? W.sessionFloor ?? 2;
    const toMeta = curList.find(s => s.id === id);
    const toFloor = toMeta?.floor ?? 2;
    const provInfo = toMeta ? { fromFloor, floor: toFloor, providerLabel: toMeta.providerLabel || 'Office', providerShort: toMeta.providerShort || 'AG', accent: toMeta.accent || '#FC8416' } : null;
    if (provInfo) m.room?.travelLift?.(fromFloor, toFloor, provInfo);
    return swap(() => {
      const S = dir().S; if (id === cid) return; if (cid === 's1') for (const f of S.files) if (put.has(f.path)) put.get(f.path).fresh = f.fresh; if (S.files.length && (cid !== 's1' || stage === 'end')) shelves[cid] = S.files; if (cid === 's1' && S.stop) halted = S.stop; came = home || cid === 'replay' ? null : cid; ui('clearToasts');
      const custom = CUSTOM.get(id);
      const runner = custom
        ? async c => {
            if (custom.prompt) push({ t: 'history', rows: [{ who: 'you', ago: 0, text: custom.prompt }, { who: 'claude', text: zh`Büro im ${custom.floor}. OG (${custom.providerLabel}) ist bereit.` }] });
            else push({ t: 'done', recap: [zh`Neues Büro im ${custom.floor}. OG (${custom.providerLabel}) eingerichtet.`], files: [], seen: true });
          }
        : { s1: c => migrate(c, 'back'), s2: SC.login }[id] ?? side(id);
      play(runner, { swap: true, id, drop: solo }); panel();
    }, provInfo);
  };

  bus.on('demo:new-office', ({ provider, cwd, prompt } = {}) => {
    if (lv.on) return;
    const PROVS = {
      antigravity: { provider: 'antigravity', providerLabel: 'Antigravity', providerShort: 'AG', accent: '#FC8416' },
      claude: { provider: 'claude', providerLabel: 'Claude Code', providerShort: 'CC', accent: '#D97757' },
      codex: { provider: 'codex', providerLabel: 'Codex CLI', providerShort: 'CX', accent: '#10A37F' },
      opencode: { provider: 'opencode', providerLabel: 'OpenCode', providerShort: 'OC', accent: '#6366F1' },
    };
    const p = PROVS[provider] ?? PROVS.antigravity;
    const floor = Math.max(1, ...list().map(s => s.floor ?? 2)) + 1;
    const folder = String(cwd || '').split(/[\\/]/).filter(Boolean).pop() || 'workspace';
    const id = 'custom_' + (++customSeq);
    CUSTOM.set(id, {
      id,
      floor,
      ...p,
      root: cwd || `~/${folder}`,
      folder,
      prompt: prompt || '',
      title: prompt ? prompt.slice(0, 40) : `${p.providerLabel} · ${folder}`,
      state: 'idle',
      canReply: p.provider !== 'opencode',
    });
    push({ t: 'sessions', list: list() });
    jump(id);
  });

  // ---------- 你当面跟她说的话 ----------
  // 草图没有接着 Claude：话是真的收下了，但她只能老实说一句做不了。忙着的时候先排着，等手上这一步做完才看到，和真的一样
  const quote = t => { const a = [...t.replace(/\s+/g, ' ')]; return a.length > chars(24) ? a.slice(0, chars(24) - 1).join('') + '…' : a.join(''); };
  const reply = (text, noted) => async c => {                                   // noted：是排着的插话凑成的一轮，那几句早就记过了
    owed.set(cid, text); push({ t: 'task', text, past: noted }); await c.wait(2.1); push({ t: 'think', on: true }); await c.wait(3.6);
    owed.delete(cid); push(late[cid] = { t: 'done', recap: [zh`收到了："${quote(text)}"。不过这里还是草图，没有连着 Claude，我没法真的去做。`, zh`等接上以后，你走过来说的话会原样进到这个会话里，我照着做，你在这儿看着就行。`], files: [] });
  };
  bus.on('message', ({ text, busy }) => {
    if (lv.on) return;                                                         // 接着真客户端：live.js 送过去
    if (rep.on) return dir().keep(text), void ui('toast', { title: zh`这是重演，这句话没有送出去`, text: zh`接上客户端以后，你在这儿说的话才会真的送到`, safe: true, sec: 8 });
    if (!busy) { if (cid === 's1' && (halted || dir().S.stop || dir().S.half)) halted = { why: 'rest' }; return play(reply(text), { clean: false, id: cid }); }      // 停过的，说上话就不算停着了：换走再回来，她是歇着
    const id = 'm' + ++seq; push({ t: 'aside', id, text, state: 'queued' }); lined.set(cid, [...(lined.get(cid) ?? []), { id, text }]);
  });
  // 她做完手上这一步，或者正好收尾：这会儿排着的几句一起看到。换去别的会话又回来，没看到的接着排
  bus.on('event', async e => {
    if (dir().S.stop || !((e.t === 'tool' && e.at === 'end') || (e.t === 'done' && !e.seen) || e.t === 'askEnd') || !lined.get(cid)?.length) return;      // 她停下了：没看到的接着排，等她重新开工再看
    const me = cid, my = token, run = era, all = lined.get(me); lined.delete(me);
    if (e.t === 'done') for (const t0 = W.t; my === token && !dir().S.stop && (m.ui?.talking || (!dir().S.done?.heard && W.t - t0 < 14));) await wait(0.2);      // 刚交了输出内容：先让你看总结，再去答排着的那句
    await wait(0.5); if (run !== era) return; if (my !== token || cid !== me || dir().S.stop) return void lined.set(me, [...all, ...(lined.get(me) ?? [])]);
    for (const a of all) push({ t: 'aside', id: a.id, state: 'seen' }); await wait(1.2); if (my !== token || dir().S.stop) return; const text = all.map(a => a.text).join(zh`；`);
    if (e.t === 'done') return play(reply(text, true), { clean: false, id: cid }); push({ t: 'say', text: zh`看到你说的"${quote(text)}"了。草图里我先接着演原来的。` });
  });

  // ---------- 预览输出内容：台上摆的、大屏上写的，是同一份 ----------
  // 表格文件排成一张表。Windows 的换行、引号括起来的逗号、格子里的竖线都认；引号里换了行的，并成一行
  function sheet(s) {
    const rows = [['']]; let q = false; s = s.replace(/\r\n?/g, '\n').trimEnd();
    for (let i = 0; i < s.length; i++) { const c = s[i], r = rows[rows.length - 1]; if (q ? c === '"' && s[i + 1] === '"' : false) { r[r.length - 1] += c; i++; } else if (c === '"' && (q || !r[r.length - 1])) q = !q; else if (!q && c === ',') r.push(''); else if (!q && c === '\n') rows.push(['']); else r[r.length - 1] += c === '\n' ? ' ' : c; }
    const n = Math.max(...rows.map(r => r.length)), l = rows.map(r => `| ${Array.from({ length: n }, (_, i) => (r[i] ?? '').replace(/\|/g, '\\|')).join(' | ')} |`); l.splice(1, 0, `|${' --- |'.repeat(n)}`); return l.join('\n');
  }
  bus.on('preview', f => {
    if (W.watch || !/\.html$/.test(f.name)) { const ext = f.name.split('.').pop().toLowerCase(), q = /^\s*```/m.test(f.text) ? '~~~' : '```'; return ui('paper', f.diff ? '~~~diff\n' + f.text + '\n~~~' : /^(md|mdx|markdown)$/.test(ext) ? f.text : ext === 'csv' ? sheet(f.text) : q + ext + '\n' + f.text + '\n' + q, f.name, f.text, f.cut, f.dir); }
    const box = document.createElement('div'); box.style.cssText = 'position:fixed;inset:0;z-index:70;display:grid;place-content:center;gap:14px;justify-items:center;background:rgba(30,42,90,.55)';
    const fr = document.createElement('iframe'); fr.title = f.name; fr.setAttribute('sandbox', 'allow-scripts'); fr.style.cssText = 'width:min(940px,88vw);height:min(780px,76vh);border:3px solid #1E2A5A;border-radius:18px;background:#FFF8EC';
    fr.srcdoc = f.text + "<script>addEventListener('keyup', e => { if (e.key === 'Escape') parent.postMessage('cw-close', '*'); });<\/script>";      // 你点进网页里以后，Esc 也要能收起。等它抬起来再收：按着的时候鼠标收不回去
    const x = document.createElement('button'); x.textContent = zh`收起预览（Esc）`; x.style.cssText = "border:0;border-radius:10px;padding:10px 24px;background:#EA6410;color:#FFF8EC;font:700 17px 'Noto Sans SC',sans-serif;cursor:var(--cur-hand)";
    const close = () => { removeEventListener('message', hear); window.focus(); box.remove(); W.overlay = null; }, hear = e => { if (e.source === fr.contentWindow && e.data === 'cw-close') close(); };
    addEventListener('message', hear); W.overlay = close; box.onclick = e => { if (e.target === box || e.target === x) close(); }; box.append(fr, x); document.body.append(box); x.focus();
  });

  // ---------- 昼夜跟电脑时钟走 ----------
  const byClock = () => { const d = new Date(), h = d.getHours() + d.getMinutes() / 60; return h >= 6 && h < 16 ? 'day' : h >= 16 && h < 18.5 ? 'dusk' : 'night'; };
  const setTime = n => { clock = n === 'clock'; m.stage.setTime(clock ? byClock() : n); panel(); };
  if (clock) m.stage.setTime(byClock(), true);
  let minute = 0;

  // ---------- 草图控制 ----------
  let now = 'main', spot = null;                                              // spot：正停在哪个看景的机位
  const act = (id, fn) => () => { wake(); ui('clearToasts'); now = id; play(fn); ui('demoNote', SAMPLE); panel(); }, again = from => { wake(); ui('clearToasts'); now = 'replay'; play(c => rep.run(c, from), { id: 'replay' }); panel(); };
  // "离开又回来"那张卡：写的都是这会儿真有的事，没变化就不出
  function away() {
    const S = dir().S, st = dir().state, n = S.files.filter(f => f.fresh !== false).length, doing = S.todos.find(t => t.status === 'doing')?.text;
    const it = { new: ['done', n ? zh`输出内容 ${n} 个还没看` : zh`这一轮做完了，总结还没看`, zh`过去看看`, () => (n ? dir().openGoods() : dir().talkTo())], wait: ['wait', S.ask ? zh`她有问题要问你` : S.plan ? zh`计划写好了` : zh`有一步要你去客户端批准`, zh`去看看`, () => (S.ask ? dir().showAsk() : ui('toast', { title: zh`真做的时候会把客户端叫到前面`, text: zh`在那边批，这里不替你批`, safe: true })), S.ask ? zh`等待回答` : S.plan ? zh`计划待确认` : zh`去客户端批准`], busy: ['busy', doing ? zh`正在做"${doing}"` : zh`进行中`, zh`看看`], stop: ['stop', zh`停在你叫停的地方`, zh`看看`], out: ['out', zh`${back} 恢复`, zh`看看`], fail: ['fail', S.stop?.reason ?? zh`去客户端看原因`, zh`看看`] }[st];
    if (!it) return ui('toast', { title: zh`没有变化，就不出"你回来了"那张卡`, text: zh`她忙着、在等你、做完了你还没看的时候再点`, safe: true });
    ui('back', { state: it[0], title: it[4], text: [zh`${S.session.title}：${it[1]}`, zh`你离开了 12 分钟`], button: it[2] })?.then?.(r => r?.go && it[3]?.());
  }
  function panel() {
    const cam = m.player?.mode, tm = W.env.name, sc = (id, label) => ({ label, act: act(id, SC[id]), active: now === id });
    const re = rep.marks.length ? [{ title: zh`重演（录下来的真事）`, buttons: rep.marks.map(m => ({ label: m.label, act: () => again(m.id), active: rep.on && rep.spot === m.id })) }] : [];
    const demos = [...re,
      { title: zh`一次任务`, buttons: [...[['main', zh`从头演一遍`, 'start'], ['ask', zh`跳到提问`, 'ask'], ['code', zh`跳到写代码`, 'code'], ['review', zh`跳到二十路审查`, 'review'], ['end', zh`跳到做完`, 'end']].map(([id, label, from]) => ({ label, act: act(id, c => migrate(c, from)), active: now === id })), { label: paused || rep.paused ? zh`继续` : zh`暂停`, act: () => { rep.on ? rep.toggle() : hold(!paused); panel(); }, active: paused || rep.paused }] },
      { title: zh`突发状况`, buttons: [sc('quiz', zh`一次问三题`), sc('permit', zh`等待批准`), sc('plan', zh`计划待确认`), sc('stop', zh`被停止`), sc('error', zh`出错停止`), sc('limit', zh`体力用完`), sc('link', zh`连接断开`), sc('compact', zh`压缩上下文`)] },
      { title: zh`忙起来`, buttons: [sc('think', zh`想久一点`), sc('list', zh`很长的待办`), sc('burst', zh`连读 12 个文件`), sc('flood', zh`一口气 16 件事`), sc('crowd', zh`15 个小助手`), sc('crowd20', zh`20 个小助手`), sc('flow', zh`工作流`), sc('long', zh`长命令转后台`), sc('image', zh`看一张图`), sc('chat', zh`只是聊天`), sc('idle', zh`没事做`)] },
      { title: zh`多个会话`, buttons: [{ label: zh`那边在等你`, act: knock }, ...D.SESSIONS.map(s => ({ label: (s.parent ? '└ ' : '') + s.title, act: () => jump(s.id), active: s.id === cid }))] }];
    ui('dev', { groups: [...(lv.on ? [] : demos),
      { title: zh`时段`, menu: true, buttons: [['day', zh`白天`], ['dusk', zh`黄昏`], ['night', zh`夜晚`], ['clock', zh`跟时钟`]].map(([k, label]) => ({ label, act: () => setTime(k), active: k === 'clock' ? clock : !clock && tm === k })) },
      { title: zh`镜头`, buttons: [...[['board', zh`首页`], ['walk', zh`走动`]].map(([k, label]) => ({ label, act: () => { spot = null; m.player.set(k); panel(); }, active: cam === k && !m.player.focused })), ...[['side', zh`侧面看她`], ['crew', zh`看工位`], ['window', zh`看窗边`]].map(([k, label]) => ({ label, act: () => { const on = spot === k && m.player.focused; spot = on ? null : k; if (on) m.player.unfocus(); else m.player.focus(k); panel(); }, active: spot === k && m.player.focused }))] },
      { title: zh`转头快慢`, menu: true, buttons: [[zh`慢`, 0.6], [zh`中`, 1], [zh`快`, 1.6]].map(([label, v]) => ({ label, act: () => { if (m.mouse) m.mouse.gain = v; panel(); }, active: (m.mouse?.gain ?? 1) === v })) },
      { title: zh`走路起伏`, menu: true, note: zh`走路时镜头跟着脚步起伏，容易晕就调轻或关掉`, buttons: [[zh`关`, 0], [zh`轻`, 0.5], [zh`正常`, 1]].map(([label, v]) => ({ label, act: () => { m.player.bob = v; panel(); }, active: m.player?.bob === v })) },
      { title: zh`鼠标样子`, menu: true, buttons: [[zh`小手`, 'hand'], [zh`系统的`, 'plain']].map(([label, v]) => ({ label, act: () => { if (m.mouse) m.mouse.skin = v; panel(); }, active: (m.mouse?.skin ?? 'hand') === v })) },
      { title: zh`其他`, menu: true, buttons: [{ label: zh`隐私遮挡`, act: () => bus.emit('privacy', !priv), active: priv }, ...(lv.on ? [] : [{ label: zh`离开又回来`, act: away }]), { label: m.sound?.on ? zh`关掉声音` : zh`打开声音`, act: () => m.sound?.toggle?.(), active: !!m.sound?.on }] },
    ] });
  }
  let priv = false; bus.on('privacy', v => { priv = !!v; m.screens?.privacy?.(priv); W.ready && panel(); });
  bus.on('sound:on', on => { if (!W.ready) return; panel(); ui('toast', { title: on ? zh`声音开了` : zh`声音关了`, safe: true, sec: 2 }); });                 // M 键归声音模块自己听
  bus.on('key', c => { if (c !== 'KeyG') return; if (lv.on) return lv.next(); const w = ['s2', 's1'].find(s => waiting[s] && s !== cid), to = w ?? came ?? (cid === 's1' ? null : 's1'); if (to) jump(to, !w); else ui('toast', { title: zh`现在没有别的会话在等你`, safe: true, sec: 3 }); });      // 有人在等就过去；答完再按一次，回到来的地方
  bus.on('goto', id => (lv.on ? lv.go(id) : jump(id)));                                                                                                             // 总览里点了哪个会话
  bus.on('mode', panel); bus.on('time', () => W.ready && panel());
  bus.on('use', id => {
    if (id === 'vend') { const j = [...(dir()?.S?.jobs?.values?.() ?? [])]; ui('toast', { title: j.length ? zh`后台命令 ${j.length} 个` : zh`没有后台命令在运行`, text: j.map(x => x.name).join(zh`、`) }); }
    if (id === 'stack') { const p = dir()?.S?.ctx?.pct; ui('toast', { title: p == null ? zh`上下文还没读到` : zh`上下文约 ${Math.round(p * 100)}%`, text: p == null ? '' : zh`到约 80% 会自动压缩`, safe: true }); }
    if (id === 'sessions') ui('showOverview', true);
    if (id === 'lift') ui('phone', true, 'floors', { creator: true });
    if (id === 'deskphone') ui('phone', true);
  });

  bus.on('ready', () => {
    if (W.embed) {
      const first = W.q.get('demo') ?? 'main';
      if (first === 'live') return lv.open();
      const playEmbedSession = sid => {
        const target = sid || 's1';
        const runner = target === 's1' ? (c => migrate(c, 'code')) : target === 's2' ? SC.login : (D.SIDE[target] ? side(target) : (c => migrate(c, 'code')));
        play(runner, { clean: true, id: target });
      };
      bus.on('embed:session', sid => { if (!lv.on && sid) playEmbedSession(sid); });
      playEmbedSession(W.embedSession || 's1');
      return;
    }
    ui('demoNote', SAMPLE); panel();
    const drag = () => ui('toast', innerWidth < 720 ? { title: zh`拖着看，按 Esc 打开菜单`, sec: 6, safe: true } : { title: zh`按住左键拖着看，WASD 走动`, text: zh`E 互动 · Tab 总览 · Esc 打开菜单`, sec: 10, safe: true, tip: true });
    if (!m.mouse?.able?.()) drag(); else ui('toast', { title: zh`按 Esc 打开菜单，可以换布景`, text: zh`N 小地图 · M 声音`, sec: 8, safe: true, tip: true });
    let once = false; bus.on('play', () => { if (once) return; once = true; ui('toast', { title: zh`鼠标转头，WASD 走动`, text: zh`E 互动 · Tab 总览 · L 回看 · Esc 打开菜单`, sec: 10, safe: true, tip: true }); }); bus.on('mouse:none', () => { ui('toast', { title: zh`这里收不住鼠标`, text: zh`还是按住左键拖着看`, sec: 5, safe: true }); drag(); });
    if (m.hero?.failed) ui('toast', m.hero.lost());
    const first = W.q.get('demo') ?? 'main'; if (first === 'off') { base(); return; } if (first === 'live') return lv.open(); if (first === 'replay') return again(W.q.get('from') ?? 'start'); if (location.protocol === 'file:') rep.load().then(ok => ok && panel());
    const from = STEPS.includes(first) ? first : 'start'; now = SC[first] ? first : from === 'start' ? 'main' : from; const w = (W.q.get('ways') ?? '').split(',').filter(k => Object.values(D.KEYS).includes(k));
    const begin = () => { if (begun) return; play(SC[first] ?? (c => { if (w.length === 2) { ways = w; made = D.build(w); } return migrate(c, from); })); };      // 换布局时带着"演到哪一步、你选了什么"过来，从那里接着演
    if (W.q.has('demo') || W.q.has('shot') || !m.mouse?.able?.()) begin(); else { base(); bus.on('play', begin); start = begin; }      // 头一次打开：等你走进来再开演；一直没点，过十二秒也开演
  });

  let begun = false, start = null, idle = 0;
  return { play, SC, migrate, jump, knock, setTime, panel, get now() { return now; }, get stage() { return stage; }, get where() { if (lv.on) return { demo: 'live', from: null, ways: null }; if (rep.on) return { demo: 'replay', from: rep.sec, ways: null }; const on = ['main', ...STEPS].includes(now); return { demo: on ? (stage === 'start' ? 'main' : stage) : now, ways: on && STEPS.indexOf(stage) > 1 ? ways.join(',') : null, from: null }; }, rep, live: lv, update(dt) { rep.update(); lv.update(); if (start && !begun && (idle += dt) > 12) start(); minute += dt; if (clock && minute > 30) { minute = 0; const n = byClock(); if (n !== W.env.name) m.stage.setTime(n); } } };
}
