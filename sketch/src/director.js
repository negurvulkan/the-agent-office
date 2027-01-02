// 导演：把真实事件变成演出。
//   界面数字、待办、贩卖机、小助手、字幕——事件一到就变；
//   大屏、头顶那行字、她的动作——永远跟着最新的那件事。新的一来当场换上；前面没演完的，挡着它才切掉，不挡就接着演；
//   一下子来好几个，落在最后那个上。跳过去的，回看里都记着。
// 事件格式和以后真的桥一样，草图里由 demo.js 发。这里不编任何内容，没有事件就不动。
import { W, bus, clamp } from 'cw/core.js';
import { edited, rowOf, unquote } from 'cw/client.js';
import { zh, EN, chars } from 'cw/lang.js';

const CUT = Symbol('cut');
const TOOLS = new Set(['read', 'image', 'search', 'page', 'code', 'run']);      // 别的工具一律按 other 演
const GAP = 0.6;                                                                // 大屏两次换页至少隔这么久，免得一闪一闪
const MAX_SESSIONS = 24;
const EMPTY_ARR = [];
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const lruGet = (map, id, make) => {
  if (map.has(id)) { const v = map.get(id); map.delete(id); map.set(id, v); return v; }
  if (!make) return undefined;
  const v = make(); map.set(id, v);
  while (map.size > MAX_SESSIONS) { const oldest = map.keys().next().value; if (oldest === id) break; map.delete(oldest); }
  return v;
};
const lruSet = (map, id, val) => {
  if (map.has(id)) map.delete(id);
  map.set(id, val);
  while (map.size > MAX_SESSIONS) { const oldest = map.keys().next().value; if (oldest === id) break; map.delete(oldest); }
};

// 客户端没收下你说的那句，怎么跟你说。boxed：字放进它的输入框了；slash：斜杠开头的，它只认你本人打的
const unsent = (boxed, slash) => [slash ? zh`斜杠开头的，要你在客户端里发` : boxed ? zh`这句要你在客户端里发` : zh`这句没送到`, boxed ? zh`字放进它的输入框了，过去按一下回车就行` : slash ? zh`没放进它的输入框，去那边自己打一遍` : zh`客户端没收，字还留着。先去客户端里说一句，这边多半就能说了`];

export async function init() {
  const TITLE = document.title;
  let mute = false;                                                               // 半路打开、往后跳一段的时候，先把之前的事一口气记进来：只记账，不演、不出声
  const m = W.mods, call = (mod, fn, ...a) => { if (mute) return; try { return m[mod]?.[fn]?.(...a); } catch (e) { console.error(`[导演 ${mod}.${fn}]`, e); } };
  const fresh = () => ({ link: true, session: {}, model: 'idle', since: 0, turnAt: 0, wraps: [], tools: new Map(), jobs: new Map(), agents: new Map(), todos: [], ask: null, permit: null, plan: null, compact: false, stop: null, half: false, done: null, next: null, files: [], ctx: null, tidyAt: null, meter: null, flow: null, sessions: [] });
  let telling = false, tells = 0, put = false, flowOn = null, sesKey = '', todoKey = '', S = fresh(), cur = null, come = [], flipAt = -9, ges = null, still = '', stillAt = 0, lastSub = null, lastHeroName = '', lastScreen = 0, bare = false, rolled = '', bgOn = null, lastBg = null;      // rolled：大屏名单写到哪一步了；bgOn：大屏正写着哪条命令转到后台；lastBg：刚转到后台的是哪条。cur：台上正演着的那件；come：刚来、还没上台的；ges：她正做着的手势
  let priv = false; bus.on('privacy', v => { priv = !!v; if (m.label?.bigOn) { if (S.ask) askBig(); else if (S.stop) stopBig(); } if (S.permit && still === 'permit') hero('permit', { text: priv ? '' : S.permit.what ?? '' }); });       // 大字底下那行小字、她手里那张卡，也跟着遮
  const waits = new Set(); let mouth = 0, serving = false, shown = null;         // mouth：最近是哪一句在动嘴；serving：你正在看输出内容；shown：台上现在摆的是哪一批
  const FIRST = EN ? /^[^\n]{2,80}?(?:[。！？]+|[.!?]+(?=\s)|\n)/ : /^[^\n。！？!?]{2,44}(?:[。！？!?]+|\n)/, heading = s => { const t = unquote(s).trim(), m = [...t].length > chars(34) && FIRST.exec(t), rest = m ? t.slice(m[0].length).trim() : ''; return rest ? { title: m[0].replace(EN ? /[。.\n]+$/ : /[。\n]+$/, ''), text: rest } : { title: t, text: '' }; };      // 你说的话长：头一句写大，后面的写在底下
  const key = f => f.path ?? f.name, carry = l => l.map(f => { const was = f.at != null && S.files.find(x => x.at === f.at && key(x) === key(f)); return was ? Object.assign(was, f, { fresh: was.fresh && f.fresh !== false }) : { ...f }; });      // 同一次写的还是原来那件：你看过就是看过了
  const setOut = o => { shown = S.files; call('room', 'deliver', S.files.length ? S.files : null, { ...o, early: S.early }); }, again = n => { if (n) sayUI(zh`她又交了 ${n} 个`, zh`看完手上这几个，就摆上来`); };
  const ears = new Map(), tale = e => JSON.stringify([e.recap ?? [], (e.files ?? []).map(f => f.path ?? f.name)]), told1 = e => String(e?.full ?? (e?.recap ?? []).join('\n\n')).trim();      // ears：每个会话看到哪一轮的总结了，换走再回来，看过的不再冒气泡；told1：这一轮的总结全文
  const asides = new Map(); let sent = null;                                     // asides：插了话、她还没看到的；sent：刚从这里说出去的那句
  // 没说成的字，每个会话各留各的。drafts：写到一半的；backs：说了没送到、还回来的，按先后排着。再开窗口时一起放进框里，还回来的在前
  // heirs：你在客户端里清空重来，旧会话换成了哪个新的。写给旧的那些字，跟着过去
  const drafts = new Map(), backs = new Map(), heirs = new Map(), own = id => { while (heirs.has(id)) id = heirs.get(id); return id; };
  const giveBack = (id, text) => { const k = own(id), l = backs.get(k) ?? []; if (text && !l.includes(text)) backs.set(k, [...l, text]); };
  const takeUp = id => { const l = [...(backs.get(id) ?? []), drafts.get(id)]; backs.delete(id); drafts.delete(id); return l.filter((x, i) => x && x !== l[i + 1]).join('\n'); };
  const inherit = (from, to) => { if (from === to) return; const had = takeUp(from); heirs.delete(to); heirs.set(from, to); giveBack(to, had); };

  const hero = (name, o) => call('hero', 'act', name, o), sfx = (n, o) => (W.hush ? undefined : call('sound', 'play', n, o));      // hush：重演往后跳的那一下不出声
  const big = (kind, data) => { lastScreen = W.t; bare = kind === 'idle' && !data?.name; return call('screens', 'big', kind, data) ?? { done: Promise.resolve(), finish() {}, pulse: () => 0 }; };
  const go = (a, o) => (call('hero', 'go', a, o) ?? Promise.resolve());
  // 她的身体一次只做一件事。点头、招手派活、接报告，一两秒就完：大屏和头顶的字照样当场换，她把这一下收了尾，再转回来上手
  const body = (name, o) => { if (cur) cur.act = [name, o]; if (!ges) hero(name, o); };
  const held = () => !S.link || !!(S.ask || S.permit || S.plan || S.stop);      // 在等你、停下了、断线了：小助手那边有动静，她也保持这个样子，只更新牌子和名单
  const gesture = (name, o, sec, word) => { if (mute || telling || serving || held() || ['done', 'compact'].includes(cur?.kind)) return; hero(name, o); ges = { name, end: W.t + sec, word }; };
  // 场景大字只在你站在门口时立起来，那个机位有布局里留好的空位（L.shout）。你走进屋里，看她头顶的气泡和名字就够了
  let shouted = null, door = true; const atDoor = () => { const p = m.player; return p?.mode === 'board' && !p.focused && !p.small; };
  const shout = o => { shouted = o; if (atDoor()) call('label', 'big', { pos: W.layout.shout.ask, from: W.layout.cams.board.pos, max: W.layout.shout.max, ...o }); };      // from：正面对着首页镜头，镜头还在移动时立起来也不歪
  const V = W.camera.position.constructor, spot = (k, y) => { const i = W.layout.items[k]; return new V(i.x, y, i.z); };
  const running = kind => [...S.tools.values()].find(t => t.kind === kind);

  // 回看：只记真发生过的事，按 L 打开，样子照客户端的聊天记录。每个会话各记各的，换会话不串；past 是换回来时补摆的现场，早就记过了
  let logs = new Map(), past = false, serial = 0; const log = () => lruGet(logs, S.session.id ?? '', () => Object.assign([], { base: serial })), relog = () => call('ui', 'logged', log());
  const note = (who, text, more) => { if (past) return null; const a = log(), r = { n: ++serial, at: W.now?.() ?? new Date(), who, text: String(text ?? ''), ...more }; a.push(r); if (a.length > 400) a.shift(); relog(); return r; };
  const cardOf = w => ({ kind: 'wrap', recap: w.recap, acts: w.actions }), asked = () => { const w = S.next; S.wraps = []; S.next = null; if (w) note('do', w.ask, { ...cardOf(w), left: !w.said && w.recap?.length > 0 }); }, spoke = () => { if (S.next) S.next.said = true; };      // 她最后问你的那句：你开口了才落进记录，摆在你那句上面。她收尾以后还没说上话（said）你就开口了，先展开着：小结只有那里有
  // S.wraps：你上回开口以后她收过的尾，一轮留最后一回。后台报信叫醒她的还是同一轮，别的会话来信、到点自己醒的才另算一轮；gap 是那封信前头的一行。最后一句在底下等你（S.next），前几轮没人答的（left），各摆在那封信的前面；后来又问过一样的，不摆。都照客户端
  const lay = () => {
    const l = log(), later = new Set(); let moved = false;
    [...S.wraps].reverse().forEach((w, k) => {
      const i = l.indexOf(w.rec), g = l.indexOf(w.gap), want = k > 0 && !!w.ask && !later.has(w.ask); later.add(w.ask);
      if (i >= 0 && !want) l.splice(i, 1); else if (i < 0 && want && g >= 0) l.splice(g + 1, 0, w.rec = { n: ++serial, at: w.gap.at, who: 'do', text: w.ask, ...cardOf(w), left: true }); else return; moved = true;
    });
    if (moved) relog();
  };
  const did = t => { if (t.silent && t.ok !== false && !t.cut && !t.off) return null; const r = rowOf(t); return note('do', r.text, t.bg ? { ...r, id: t.id, state: 'run' } : r); };      // 哪一类、写什么，都照客户端的说法来，见 client.js；silent：办成了自己另有一行，不重复写
  const atHand = () => (S.model === 'idle' || S.ask ? null : [...S.tools.values()].map(t => ({ ...rowOf(t), sec: W.t - t.begun, wait: !!S.permit })));      // 她手上正在做的几件：聊天记录最底下那一行"正在……"；没在干活是 null
  // 半路才看到的会话、从中间开演的：前面说过、做过的，一次补进聊天记录，不演
  const recall = rows => { if (log().length) return; const l = rows.map(r => { const o = r.it ? rowOf(r.it) : r; return note(r.who, o.text, { ...o, at: r.ago == null ? null : new Date(Date.now() - r.ago * 60000) }); }); for (const w of S.wraps) if (w.at) w.gap = l[w.at - 1]; lay(); };      // 不知道是几点说的，就不写几点。it：做过的一件事，写法和当场做的一样
  const review = () => (log().length ? call('ui', 'log', log()) : call('ui', 'toast', { title: zh`还没有可以回看的`, text: zh`她开始工作以后，每一步都会记在这里` }));

  // 后台任务：后台命令、小助手、工作流记在同一张单子上，和客户端的"后台任务"一样。新来的在最上面，做完的也留着；每个会话各记各的，换会话不串
  // 一条：kind 是 cmd / agent / flow；at、over 是开始和结束；cmd 带 cmd、tail（输出），agent 带 what（任务）、text（正在看什么，做完了就是结果）、tok；工作流带 what（一句说明）、steps（分哪几步）；工作流里的小助手另带 flow（哪个工作流）、step（哪一步）
  let chores = new Map(); const tasks = () => lruGet(chores, S.session.id ?? '', () => []), taskOf = id => tasks().find(x => x.id === id);
  const post = (id, o) => { tasksDirty = true; const l = tasks(), had = taskOf(id); if (had) return Object.assign(had, o); const x = { id, at: W.t, ...o }; l.unshift(x); if (l.length > 1200) { const [old] = l.splice(l.findLastIndex(t => t.state !== 'run'), 1); if (old.kind === 'flow') chores.set(S.session.id ?? '', l.filter(t => t.flow !== old.id)); } return x; };      // 太多了就丢最早做完的；还在跑的不丢，不然工作流自己那张卡会先没了。丢掉一个工作流，里面的人一起丢
  // 工作流里的人收在它那张卡里。没听见它启动的（小模组半路换过新的），没有卡来收，就一个个单独列。刚派出来的几秒，卡和步骤可能还在路上：先只算进数目，省得冒出一组来、一眨眼又没了
  const soon = a => a.state === 'run' && W.t - a.at < 3;
  const tasksNow = () => { const l = tasks(), used = x => ({ ...x, sec: (x.over ?? W.t) - x.at }), cards = new Set(l.filter(x => x.kind === 'flow').map(x => x.id)); return l.filter(x => !x.flow || (!cards.has(x.flow) && !soon(x))).map(x => (x.steps ? { ...used(x), ...stepsOf(x, l, used) } : used(x))); };
  // 工作流里的人按步骤分组。说不出属于哪一步的放在最后一组：没分步的工作流、旧的小模组。come：刚派出来、还不知道是哪一步的
  const stepsOf = (x, l, used) => {
    const team = l.filter(a => a.flow === x.id).reverse(), out = x.steps.map(s => ({ name: s.name, list: (s.list ?? team.filter(a => a.step === s.name)).map(used) })), left = team.filter(a => !x.steps.some(s => s.name === a.step)), rest = left.filter(a => !soon(a));
    return { come: left.filter(soon).map(used), steps: rest.length ? [...out, { name: out.some(s => s.list.length) ? zh`其他智能体` : zh.of('step')`智能体`, list: rest.map(used), rest: true }] : out };
  };

  // 头顶的翻牌：有工作流就归工作流；没有就数小助手，底下一行报后台命令（贩卖机不一定在画面里）；都没有就歇着
  const crewBoard = () => {
    const more = call('clawd', 'spill') ?? 0, full = more ? zh`工位已满，另有 ${more} 个` : '';      // 坐不下的：门口站得下两三个，再多的不画，数目写在牌子上
    if (S.flow) return; const a = [...S.agents.values()], j = [...S.jobs.values()], n = (l, s) => l.filter(x => x.state === s).length, bg = n(j, 'run'), tell = (head, name, l, plan) => ({ head, name, run: n(l, 'run'), done: n(l, 'done'), fail: n(l, 'fail'), total: l.length, plan }), cut = n(a, 'stop');
    call('room', 'flow', a.length ? tell('工位', zh.of('board')`小助手`, a, full ? [full] : bg ? [zh`另有 ${bg} 个后台命令运行中`] : cut ? [zh`另有 ${cut} 个已停止`] : []) : j.length ? tell('贩卖机', zh.of('board')`后台命令`, j, []) : null);
  };
  bus.on('crew:spill', crewBoard);
  // 后台命令有结果了：大屏要是还停在"转到后台"那一页，就接着写上结果，不留一句过时的话
  const noted = (id, text, state, of = 'cmd') => { const was = log().findLast(r => r.kind === 'bg' && r.id === id); if (was) { was.state = state; relog(); } else note('do', text, { kind: 'bg', id, state, of }); };      // 聊天记录里那一句；先当做完了、后来才说是失败的，改原来那一行
  const landed = j => {
    const ok = j.state === 'done'; if (j.state !== 'stop' && !cur && bgOn && (bgOn.id === j.id || bgOn.cmd === (j.cmd ?? j.name)) && call('screens', 'kind') === 'term') { big('term', { title: j.cmd ? j.name : undefined, cmd: bgOn.cmd, out: j.tail ?? '', state: ok ? 'bgok' : 'bgfail' }); bgOn = null; }
  };
  // 还在跑的活，晚开始的排在后面。等小助手不算：她自己没有动作要演，人在工位那边忙
  const live = () => [...S.tools.values()].filter(t => t.kind !== 'agent' && !t.off && !t.quiet), over = b => b.items.every(i => i.over);
  // 派活：她招一下手，名单当场上大屏（手上正有别的活在跑，大屏就不让）。有人做完了，她转过去点个头；忙着就不转，等他把纸递到跟前再接
  let agentsRoll = '', agentsDirty = true, tasksDirty = true;
  const roll = () => {
    if (agentsDirty) {
      const parts = [];
      for (const a of S.agents.values()) parts.push(a.id + a.state);
      agentsRoll = parts.join();
      agentsDirty = false;
    }
    return agentsRoll;
  };
  const roster = () => { rolled = roll(); big('agents', { list: [...S.agents.values()] }); };
  const called = () => { settle(); if (!cur && !come.length && !held() && call('screens', 'kind') !== 'agents') roster(); const n = ges?.name === 'call' ? ges.n + 1 : 1; gesture('call', { count: n }, 2, zh`分派任务中`); if (ges) ges.n = n; };
  const reported = () => { if (come.length || (cur && !(cur.tool && over(cur) && (cur.kind !== 'code' || cur.shown)))) return; gesture('receive', { ok: ![...S.agents.values()].some(a => a.state === 'fail' && W.t - a.over < 1) }, 2.1, zh`接收结果中`); };      // 代码还在往外写，也算忙着
  // 正做着的那条，没人在动的时候写成 held：还是那条，只是停着。她停下了、在等你、在压缩，都算。实时的，停没停由 translate 照客户端的规矩说；示范里看她忙不忙
  const parked = () => S.ask || S.permit || S.plan || S.compact || (S.todoStill ?? (S.stop || (S.model === 'idle' && ![...S.agents.values()].some(a => a.state === 'run')))), todosNow = () => (parked() ? S.todos.map(t => (t.status === 'doing' ? { ...t, status: 'held' } : t)) : S.todos);
  // 正在看的这个会话是什么状态，以这边知道的为准，不用名单里传来的
  const mine = () => {
    if (S.ask || S.permit || S.plan) return 'wait'; if (S.stop) return { interrupt: 'stop', limit: 'out' }[S.stop.why] ?? 'fail';
    if (S.model !== 'idle' || S.tools.size || [...S.agents.values()].some(a => a.state === 'run')) return 'busy'; return unread() ? 'new' : 'idle';
  };
  const unread = () => !!S.done && (!S.done.heard || young());                    // 做完了，你还没看总结，或者还有新的输出内容没看
  const chatter = sec => { call('hero', 'talk', true); const my = ++mouth; after(sec, () => { if (my === mouth) call('hero', 'talk', false); }); };      // 嘴动一会儿。接着又说一句的，由后一句来停
  const hush = () => { tells++; mouth++; telling = false; call('hero', 'talk', false); };
  const newN = () => S.files.filter(f => f.fresh !== false).length, young = () => newN() > 0, older = () => young() && S.files.some(f => f.fresh === false), tally = n => (S.files.length > n ? zh`输出内容新增 ${n} 个` : zh`输出内容 ${n} 个`), sayUI = (title, text, o) => call('ui', 'toast', { title, text, safe: true, ...o });
  // 她有什么事要找你。头顶的气泡、提示牌都照它来；界面从不自己弹，等你走到她跟前按 E，或者按 R 过去
  const calls = () => {
    if (!S.link) return null; if (S.ask) return S.ask.open || S.ask.sent ? null : { kind: 'ask', text: topic(S.ask.questions) }; if (S.permit) return { kind: 'permit', text: S.permit.what }; if (S.plan) return { kind: 'plan' };
    if (S.stop) return broke() ? { kind: 'stop', text: S.stop.reason } : null;      // 你自己叫停的、体力用完的，不用你过来
    return S.done && !S.done.heard && S.model === 'idle' && cur?.kind !== 'done' ? { kind: 'done', n: S.done.files?.length ? newN() : 0, old: older() } : null;
  };
  const broke = () => !!S.stop && !['interrupt', 'limit'].includes(S.stop.why), asleep = () => S.stop?.why === 'limit' && !W.watch;      // asleep：体力用完，她睡着了，叫不醒。接着真客户端的不算：话照样送得过去，收不收由那边说

  // ================= 真相轨 =================
  const ON = {
    link(e) { S.link = e.on; S.cut = e.word ?? zh`连接断开`; W.power = !e.on ? 0.35 : S.stop?.why === 'limit' ? 0.3 : 1; call('room', 'link', e.on); call('ui', 'banner', e.on ? null : e.say ?? zh`连接断开，这边会一直试着重连；Claude 还在不在运行，去客户端看`); if (!e.on) { cutAll(); big('off'); shout({ text: S.cut, stripe: 'stop', hold: 3.5 }); if (S.ask?.open && call('ui', 'hold')) sayUI(zh`选好的替你留着`, zh`连接断开，连上再答`); call('ui', 'wait', null); } else { const t = live().pop(); if (!t) big('idle', idleData()); else if (held()) { come = [t]; freeze(); } } },      // 连上了还在等你：大屏回到等着的那一件
    session(e) { S.session = { ...S.session, ...e }; if (call('screens', 'kind') === 'idle') big('idle', idleData()); },
    hello() { hero('greet'); }, history(e) { S.early = !!e.early; S.half = !!e.half; recall(e.rows ?? []); if (!tasks().length) for (const t of e.tasks ?? []) post(t.id, { ...t, at: W.t - t.sec, over: W.t }); },
    meter(e) {
      if ('ctx' in e) { S.ctx = e.ctx; call('room', 'stack', e.ctx?.pct ?? null, {}); } if ('tidyAt' in e) S.tidyAt = e.tidyAt; if ('five' in e) S.meter = { five: e.five, week: e.week, state: e.state ?? 'ok' };
      if (S.stop?.why === 'limit' && S.meter?.state === 'ok' && (S.meter.five?.left ?? 1) > 0) {                  // 额度回来了：灯亮起来，她醒过来等你开口，不替你接着干
        S.stop = null; S.half = true; S.model = 'idle'; W.power = S.link ? 1 : 0.35; still = ''; call('label', 'clearBig'); go('desk'); gesture('wake', {}, 2.2); call('ui', 'toast', { title: zh`体力回来了`, text: W.watch?.deaf ? zh`要接着干，去客户端里说一声` : zh`要接着干，过去跟她说一声`, level: 'done', safe: true, sec: 8 });
      }
    },
    // 她最后问你的那句和按钮，照客户端：你开了口才收，插话也算；别的会话来信、后台报信叫醒她，她停在半路，都还留着。她又收了一回尾，换成新的；同一轮里的前一句就没了，前一轮的见上面的 lay
    next(e) { const w = S.wraps[S.wraps.length - 1], x = { ask: e.ask, actions: e.actions, recap: e.recap, at: e.at, said: e.said }; if (w && !w.gap && w.at == null) S.wraps.pop(); S.wraps.push(x); S.next = e.ask ? x : null; lay(); },
    task(e) {
      cutAll(); if (!serving && shown !== S.files) setOut(); if (S.todoStill === undefined && !e.same) S.todos = [];      // 上一轮没演完的不演了，输出内容先摆好
      hush(); W.power = S.link ? 1 : 0.35; if (e.same) { const l = log(), i = l.findLastIndex(r => /^(files|you)$/.test(r.who) || /^(mail|tick)$/.test(r.kind)); if (l[i]?.who === 'files') l.splice(i, 1); }      // 还是上一轮：改过的单子等她这回说完，一起再列。隔着来信的是更早一轮的，不动
      Object.assign(S, { model: 'request', since: W.t, turnAt: W.t, stop: null, half: false, done: null, ask: null, permit: null, plan: null }); S.tools.clear();
      for (const [id, a] of S.agents) if (a.state !== 'run') { call('clawd', 'dismiss', id); S.agents.delete(id); agentsDirty = true; }     // 上一轮做完的，等玩家再开口才走
      const here = !!sent && String(e.text ?? '').includes(sent.text) && W.t - sent.at < 30; if (here) sent = null;
      call('label', 'clearBig'); noAsk(); if (e.text != null) asked(); else if (S.wraps.length && !e.same) S.wraps[S.wraps.length - 1].gap ??= log()[log().length - 1]; if (e.text) { note('you', e.text);      // text 是空的一句：你只发了图
        big('note', heading(e.text)); }
      go('desk'); gesture('accept', { gift: here }, 1.75, zh`已收到`); if (ges) call('hero', 'look', 'player'); sfx('accept'); crewBoard();      // here：这句是你刚才当面跟她说的
    },
    // 插话：先排着，她手上这步做完才看得到。refused：没送到（字由送信的那边还你，见 live.js）。boxed：客户端不收，字放进它的输入框了，要你本人去发
    aside(e) {
      if (e.state === 'queued') { asides.set(e.id, { text: e.text, rec: note('you', e.text, { tag: zh`插话` }) }); call('hero', 'nod'); return sayUI(zh`听到了`, zh`她手上这步做完就会看`); }
      const { text = e.text ?? '', rec } = asides.get(e.id) ?? {}, l = log(), i = l.indexOf(rec); asides.delete(e.id); if (i >= 0 && e.state !== 'refused') l.splice(i, 1); if (e.state === 'taken' || e.state === 'boxed') { relog(); return e.state === 'boxed' ? sayUI(...unsent(true, e.slash), { sec: 12, see: 5, over: zh`听到了` }) : undefined; }      // taken：她说完了才轮到这句，当新的一轮，马上重新记一遍
      if (rec) { rec.tag = e.state === 'seen' ? zh`插话，已看到` : zh`插话，没送到`; if (i >= 0 && e.state === 'seen') { if (e.edits?.length) note('files', '', { files: e.edits }); asked(); rec.n = ++serial; l.push(rec); } relog(); }      // 和客户端一样：她看到的时候才落到那个位置，前面改过的先结一张单子
      if (e.state === 'seen') { asked(); sent = { text, at: W.t }; call('hero', 'nod', 2); sayUI(zh`她看到你插的话了`, '', { level: 'done', over: zh`听到了` }); }
      if (e.state === 'refused') { if (!rec && text) note('you', text, { tag: e.unsure ? zh`没回音` : zh`没送到` }); sayUI(...(e.title ? [e.title, e.why] : unsent(false, e.slash)), { level: 'fail', over: rec ? zh`听到了` : zh`正在送过去…` }); }
    },
    wait() { S.model = 'request'; S.since = W.t; },
    think(e) { const on = e.on !== false; S.model = on ? 'think' : 'request'; S.since = W.t; if (!on) return; if (come.length) stage(); if (cur?.kind === 'done' || (cur?.kind === 'compact' && !S.compact)) drop(); settle(); },      // 开始想了：她当场去想，大屏上没放完的自己放完
    say(e) { note('claude', e.text); spoke(); if (!S.stop) { S.model = 'say'; S.since = W.t; } call('ui', 'sub', e.text); chatter(clamp(e.text.length / 10, 1.2, 4)); },
    tool(e) {
      if (e.at === 'start') {
        S.model = 'tool'; S.since = W.t; const t = { ...e, begun: W.t }; S.tools.set(e.id, t); if (e.kind !== 'agent' && !e.quiet && !mute) come.push(t); return;      // quiet：加载工具这种一闪就过的，不上大屏
      }
      // live：她还在写，一段段到（grow）；写完了（input）才开始算运行了多久
      const t = S.tools.get(e.id); if (!t) return; if (e.at === 'input' && t.live) t.begun = W.t; Object.assign(t, e, { kind: t.kind, name: e.name ?? t.name }); if (e.at === 'grow') { t.grown = (t.grown ?? 0) + 1; return; }
      if (e.at === 'end') { if (e.void) { come = come.filter(x => x !== t); if (cur?.it === t) drop(); } else if (t.kind !== 'agent') { if (e.ok) t.off = undefined; did(t); } if (t.bg) lastBg = t.cmd; t.over = W.t; S.tools.delete(e.id); if (!S.tools.size) { S.model = 'request'; S.since = W.t; } }
    },
    bg(e) { if (e.state === 'start') { S.jobs.set(e.id, post(e.id, { kind: 'cmd', name: e.name, cmd: e.cmd ?? lastBg, state: 'run', over: undefined, ...(e.ago && { at: W.t - e.ago }) })); lastBg = null; } else if (e.state === 'out') { const j = S.jobs.get(e.id); if (j) { j.tail = e.tail; tasksDirty = true; } } else { const j = S.jobs.get(e.id) ?? taskOf(e.id), first = j?.state === 'run'; if (j && j.state !== e.state) { j.state = e.state; j.tail = e.tail ?? j.tail; tasksDirty = true; if (first) { j.over = W.t; const row = log().findLast(r => r.kind === 'run' && r.id === e.id); if (row) { row.state = ''; relog(); } } landed(j); if (first) { after(6, () => { S.jobs.delete(e.id); vend(); }); sfx('drop', { pos: spot('vend', 0.5), delay: 0.45 }); } } if (e.told !== false) noted(e.id, j?.name ?? j?.cmd ?? e.name ?? '', e.state, e.of); } vend(); },
    agent(e) {
      if (!e.state) { const x = taskOf(e.id); if (x && e.step) { x.step = e.step; tasksDirty = true; } return; }      // 晚一点才知道它属于哪一步
      const rec = log().findLast(x => x.kind === 'agent' && x.id === e.id), mark = a => { const o = { state: a.state }; if (rec) { Object.assign(rec, o); relog(); } return o; };
      const team = { kind: 'agent', name: e.name, what: e.what, flow: e.flow, step: e.step }; if (e.was) { const at = W.t - e.sec, a = post(e.id, { ...team, state: e.was, at, over: at + e.took, text: e.text, tok: e.tok }), o = mark(a); S.agents.set(e.id, a); agentsDirty = true; if (!rec && !e.flow) note('do', e.name, { kind: 'agent', id: e.id, ...o }); return crewBoard(); }      // 你在别的会话那会儿做完的：人已经走了，牌子、名单、回看里照样算数
      if (e.state === 'spawn' && !e.seated && ![...S.agents.values()].some(a => a.state === 'run' || W.t - a.over < 20)) { for (const id of S.agents.keys()) { call('clawd', 'dismiss', id); S.agents.delete(id); } agentsDirty = true; }      // 上一批早就做完了，又派新的：上一批让座，牌子和名单只数这一批
      if (e.again) { const a = taskOf(e.id); if (!a) return; Object.assign(a, { state: 'run', at: W.t, over: undefined, text: '' }); S.agents.set(e.id, a); agentsDirty = tasksDirty = true; mark(a); call('clawd', 'spawn', a); return crewBoard(); }
      if (e.state === 'spawn') { if (!e.flow) note('do', e.name, { kind: 'agent', id: e.id, lot: e.lot, ord: e.ord, state: 'run' });      // 工作流里的小助手，客户端的聊天记录里不一个个写，只写启动了工作流
        S.agents.set(e.id, post(e.id, { ...team, state: 'run', at: W.t - (e.sec ?? 0), over: undefined })); agentsDirty = true; call('clawd', 'spawn', e); crewBoard(); if (!e.seated) called(); return; }
      const a = S.agents.get(e.id); if (!a) return; if (e.tok) { a.tok = e.tok; tasksDirty = true; }
      if (e.state === 'step') { a.tool = e.tool; a.text = e.text; tasksDirty = true; call('clawd', 'step', e.id, e); return; }
      a.state = e.state; a.over = W.t; a.text = e.text ?? ''; agentsDirty = tasksDirty = true; crewBoard(); mark(a); call('clawd', 'finish', e.id, e.state, a.over - a.at);      // 回看里还是派它出去的那一条，写上结果和用时，不另起一条
      if (e.state !== 'stop') reported();
    },
    flow(e) { S.flow = e.name ? e : null; const seats = W.layout.desks.length; call('room', 'flow', S.flow?.run > seats ? { ...S.flow, head: '工作流', plan: [zh`工位已满，另有 ${S.flow.run - seats} 个`] } : S.flow); call('clawd', 'crowd', S.flow); if (!S.flow) { if (flowOn && call('screens', 'kind') === 'note') big('idle', idleData()); flowOn = null; crewBoard(); } },      // 工作流收了，大屏上那几步也撤下，不留一句过时的话
    // 工作流在"后台任务"里那一张卡：开工、阶段有变、结束。里面的小助手照样一个个走 agent
    work(e) {
      if (e.state === 'start' && !log().some(r => r.kind === 'flow' && r.id === e.id)) note('do', e.name, { kind: 'flow', id: e.id, lot: e.lot, ord: e.ord, state: 'run' });
      if (e.state === 'start') return void post(e.id, { kind: 'flow', name: e.name, what: e.what, steps: e.steps ?? [], state: 'run', over: undefined, at: W.t - (e.sec ?? 0) });
      const row = e.state && log().findLast(r => r.kind === 'flow' && r.id === e.id); if (row) { row.state = e.state; relog(); } const w = taskOf(e.id); if (!w) return; if (e.steps) w.steps = e.steps; if (e.state) Object.assign(w, { state: e.state, over: e.took ? w.at + e.took : W.t }); tasksDirty = true;
    },
    todo(e) { S.todos = Array.isArray(e.items) ? e.items : []; S.todoStill = e.still; S.todoOld = !!e.old; },
    mail(e) { note('do', e.text, { kind: e.kind ?? 'mail' }); },                   // 不是你说的话（小助手的报告、别的会话、定时任务）：并进聊天记录那行灰字，不单独演
    compact(e) { S.compact = e.on; if (e.on) { drop(); ges = null; start('compact', [e]); } else { if (e.ok || e.to != null) note('do', '', { kind: 'compact' }); S.since = W.t; S.ctx = e.to == null ? null : { ...S.ctx, pct: e.to }; call('room', 'stack', S.ctx?.pct ?? null, { tidy: true });      // 没说压到多少，就先空着，等下一次量到
      } },
    ask(e) { S.ask = { ...e, at: W.t }; freeze(); }, askBack(e) { const a = S.ask; if (a?.id === e.id && a.sent) { a.sent = false; still = ''; } },      // askBack：你交的答案没送到，这道题还得再答
    askEnd(e) {
      if (mute && quiz && e.id === quiz.a.id) quiz.end = e; const a = S.ask; if (!a || (e.id && a.id && e.id !== a.id)) return; const any = Object.keys(e.answers ?? {}).length > 0; if (any && !a.open && e.by === 'client' && !m.ui?.pending) sayUI(zh`你在客户端答了`, Object.values(e.answers ?? {}).map(x => String(x).replace(/[。；;，,\s]+$/, '')).join(zh`；`).replace(/,\s*/g, zh`、`), { safe: false, level: 'done' }); const got = e.answers ?? {}, known = a.questions.some(x => x.question in got); S.ask = null; note('do', a.questions[0]?.question, { kind: 'ask', lot: a.lot, ord: a.ord, list: a.questions.map((x, i) => ({ h: x.header, q: x.question, a: String(got[x.question] ?? (known ? '' : Object.values(got)[i]) ?? '') })) });      // 客户端里提问是她那边的一张卡，题和你的答案都在上面，不是一个气泡
      call('label', 'clearBig'); call('ui', 'wait', null); noAsk({ by: e.by, answers: e.answers });
      S.model = 'request'; S.since = W.t; still = ''; if (any) gesture('accept', { small: true }, 0.7);
    },
    permit(e) { S.permit = { ...e, at: W.t }; freeze(); }, permitEnd(e) { S.permit = null; call('label', 'clearBig'); call('ui', 'wait', null); if (e.ok === false) for (const t of S.tools.values()) t.off = true; S.model = S.tools.size ? 'tool' : 'request'; S.since = W.t; still = ''; if (e.ok != null) gesture(e.ok ? 'allow' : 'deny', {}, 1.1); },      // 批了：大屏当场从停下的地方接着来，她收好条子再上手
    plan(e) { S.plan = { ...e, at: W.t }; freeze(); }, planEnd(e) { if (S.plan) note('do', '', { kind: 'plan', lot: e.lot, ord: e.ord, end: e.ok ? '' : 'no' }); S.plan = null; call('label', 'clearBig'); call('ui', 'wait', null); S.model = 'request'; S.since = W.t; still = ''; if (e.ok) gesture('accept', { small: true }, 0.7); },
    stop(e) {
      for (const t of S.tools.values()) if (t.kind !== 'agent') did({ ...t, ok: false, cut: !t.off });      // 手上没做完的那几件：停在哪就写到哪
      const last = log()[log().length - 1], told1 = last?.who === 'do' && /^(stop|deny)$/.test(last.end); freeze(); hush(); S.model = 'idle'; S.tools.clear(); S.ask = S.permit = S.plan = null; S.stop = { ...e, at: W.t }; const user = e.why === 'interrupt', out = e.why === 'limit';   // 小助手停没停，等它们各自的消息，这里不替它们停
      call('ui', 'wait', null); noAsk(); call('ui', 'sub', null);
      const word = user ? zh`已停止` : out ? (e.until ? zh`体力用完：${e.until} 恢复` : zh`体力用完`) : e.reason ? zh`出错停止：${e.reason}` : zh`出错停止`; if (e.late) { const l = log(), i = l.findLastIndex(r => r.who === 'mark'); if (i >= 0) l.splice(i, 1); } if (!user || !told1) note('mark', word, { bad: !user && !out }); if (e.edits?.length) note('files', '', { files: e.edits });      // 你按的停：那一行后面已经写了"已停止"，不再另写
      if (shown !== S.files && !serving) setOut(); stopBig(); if (!user && !e.late) sfx('fail');   // 你自己按的停，不出声。该去哪接着说就写在大字下面，不另弹一条压在上面。late：先说了出错，紧跟着才知道是体力用完，改个说法
      if (out) { W.power = 0.3; if (S.meter && !W.watch) S.meter = { ...S.meter, five: { ...S.meter.five, left: 0 }, state: 'out' }; }
    },
    // 输出内容变了：她写成一个、递给你一个，台上当场落下一个，不等这一轮做完。你正看着台上那排，就先不动，看完了再落；收工那一下正要送的，交给它一起送
    goods(e) { const had = S.files; S.files = carry(e.files ?? []); if (mute || (cur?.kind === 'done' && !cur.laid)) return; if (serving) return again(S.files.filter(f => !had.includes(f)).length); setOut({ show: !past }); },
    done(e) {
      if (S.todoStill === undefined) S.todos = [];                               // 示范里的单子没人替它收：和客户端一样，做完一轮就收掉
      hush(); settle(true); if (cur) { cur.dead = true; cur.stop?.(); cur = null; } come = []; S.model = 'idle'; S.tools.clear(); S.done = { ...e, at: e.seen ? -99 : W.t }; if (e.ask) ON.next(e); const fresh1 = carry(e.files ?? []), came = fresh1.filter(f => !S.files.includes(f)).length;
      if (fresh1.length) S.files = [...fresh1, ...S.files.filter(f => !fresh1.some(n => key(n) === key(f)))];      // files 是这一轮新添的，排最前；以前的接着摆着
      const text = told1(e), had = e.seen && text ? log().findLast(r => r.who === 'claude' && r.text === text) : null, rec = had || (text ? note('claude', text) : null); if (!had && (e.edits ?? fresh1).length) note('files', '', { files: e.edits ?? fresh1 }); S.done.n = rec?.n ?? 0; if (text) spoke();      // n：这份总结在聊天记录里是哪一条，走到她跟前就从那儿看起
      const id = S.session.id ?? ''; if (!e.seen) lruSet(ears, id, { k: tale(e), heard: !!m.ui?.talking, told: false }); const ear = lruGet(ears, id);      // 说话的窗口正开着，你是看着她做完的：不再冒气泡催你
      if (!text) S.done.heard = S.done.told = true; else if (ear?.k === tale(e)) { S.done.heard = ear.heard; S.done.told = ear.told; } else if (!young()) S.done.heard = S.done.told = true;      // 没话要说的，早就做完、又没有新东西的，不冒气泡；你在的时候做完的，换走再回来，照你听到哪了算
      if (e.seen || mute) return setOut();      // 换回来时这一轮早就演完了：只把输出内容摆上
      ges = null; start('done', [e]); if (serving) again(came);
    },
    sessions(e) { S.sessions = e.list ?? []; sesKey = ''; },
  };
  const vend = () => { const jobs = [...S.jobs.values()]; call('room', 'vend', { jobs: jobs.map(j => ({ ...j, sec: W.t - j.at })) }); call('sound', 'loop', 'vend', jobs.some(j => j.state === 'run'), { pos: spot('vend', 1) }); crewBoard(); };
  // 会话牌的先后照客户端侧边栏的规矩：最近开始或做完过一轮的在上（送来的单子就是这样排的），一家子放在一起走，子会话一直跟在上级下面。跑没跑、忙不忙、等不等你，只换牌子上写的字，不换位置。按项目分块、置顶、分组不照搬
  function ordered(list = []) {
    const at = new Map(list.map(s => [s.id, s])), done = new Set(), lay = s => { if (done.has(s)) return; done.add(s); for (const k of list) if (k.parent === s.id) lay(k); };
    for (const s of list) { let top = s; for (let n = 0; n < 20 && at.has(top.parent); n++) top = at.get(top.parent); lay(top); lay(s); }
    return [...done];
  }
  function push(e) { past = !!e.past; ON[e.t]?.(e); past = false; if (mute) return; if (e.at !== 'grow') { tellPending = true; if (W.t - lastTellAt >= 0.08) tellUI(); } bus.emit('event', e); }

  // ================= 台上 =================
  function start(kind, items, o) {
    if (mute) return; const b = cur = { kind, items, it: items[items.length - 1], start: W.t, ...o }; still = '';
    PLAY[kind](b).catch(e => { if (e !== CUT) console.error('[导演]', kind, e); }).then(() => { b.closed = true; if (cur === b) { cur = null; stillAt = W.t; } });
  }
  // 最新的一件上台。接着读文件的，摞在同一页上；别的都当场换掉前一件
  const joins = kind => kind === 'read' && cur?.kind === 'read' && !cur.folded;
  function stage() {
    if (mute) return void (come = []); const t = come[come.length - 1], kind = TOOLS.has(t.kind) ? t.kind : 'other', items = kind === 'read' ? come.filter(x => x.kind === 'read') : [t]; come = [];
    if (ges?.name === 'receive') ges.end = Math.min(ges.end, W.t + 0.3);      // 有新活了：报告接过来就上手，不多端着
    if (joins(kind)) { cur.items.push(...items); cur.it = t; return; } drop(); flipAt = W.t; start(kind, items, { tool: true });
  }
  // 三种收法。drop：新的一页马上盖上来，旧的停在哪都行；settle：活已经干完、只剩收尾的，她先走开，大屏自己放完；cutAll：叫停了、来问你了，停在这一刻
  function drop() { const b = cur; if (b) { b.dead = true; cur = null; if (b.kind === 'done') { b.stop?.(); call('label', 'clearBig'); } } call('screens', 'mark', null); }      // 正交着输出内容又来了新活：输出内容当场摆好，人去忙新的
  function settle(all) { const b = cur; if (b?.tool && (all || over(b))) { drop(); b.settle?.(); } }
  function cutAll() { if (cur) { cur.dead = true; cur.stop?.(); cur = null; } come = []; ges = null; still = ''; call('screens', 'mark', null); }
  const freeze = () => { if (mute) return void (come = []); if (come.length && S.link) stage(); cutAll(); };        // 刚开始、还没来得及上屏的那件，先换上去再停住：你看到的就是她在等的那一件
  // 演出里的等待：被打断时一起作废。等到了是 true，到点了还没等到是 false
  const until = (b, test, max = Infinity) => new Promise((res, rej) => waits.add({ b, test, at: W.t, max, res, rej })).then(ok => { if (b.dead) throw CUT; return ok; });      // 刚等到，同一刻又来了新的把它切掉：就此打住，不然旧画面会盖住新画面
  const hold = (b, sec) => until(b, () => false, sec);
  const after = (sec, fn) => waits.add({ b: { }, test: () => false, at: W.t, max: sec, res: fn, rej() {} });

  // 每一件都是：一上来大屏就换，跑完了当场改口；后面那点收尾，没有新的就演完，有新的随时让。
  // stop：被叫停时大屏停成什么样；settle：她先走开了，大屏怎么自己放完
  async function web(b, act, o, tail) {
    const it = b.it; body(act, o); sfx('whoosh'); let h = big('web', it); b.stop = () => { if (!it.over) h.halt?.(); }; if (!it.q && !it.url) { await until(b, () => it.q || it.url || it.over); h = big('web', it); }
    await until(b, () => it.over); if (it.hits?.length) sfx('card'); await hold(b, tail);
  }
  const PLAY = {
    // 搜网页、读网页：大屏上只写搜了什么、在读哪个网址，搜完读完那一页自己改口
    search: b => web(b, 'search', {}, 1.8), page: b => web(b, 'read', { from: 'screen' }, 1.4),
    async read(b) {
      let n = 0, laid = 0; const bare1 = new Set(), late1 = () => [...bare1].filter(x => x.text != null), lay = (it, skip) => { big('read', { path: it.path, text: it.text, line: it.line, skip, anew: !laid }); laid += 1 + skip; if (it.text == null) bare1.add(it); };      // 每开始新的一批，数目从头数，和头顶那句一致。bare1：文件名先到、字还没到的那几张，到了补上
      b.settle = () => { if (n) big('read', { end: true }); }; b.stop = () => { const l = b.items.length, it = b.items[l - 1]; if (laid < l && it.path) lay(it, l - laid - 1); };
      for (;;) {
        for (const it of late1()) { bare1.delete(it); big('read', { path: it.path, text: it.text, line: it.line, redo: true }); }
        const skip = Math.max(0, b.items.length - n - 6); n += skip;              // 一口气来了十几个：桌上只摆得下最后六张，数目照实写
        if (n < b.items.length) { const it = b.items[n]; body('read'); await until(b, () => it.path || it.over, 2); n++; lay(it, skip); sfx('paper'); await hold(b, 0.12); }
        else if (late1().length) continue; else if (!over(b)) await until(b, () => n < b.items.length || over(b) || late1().length); else if (!await until(b, () => n < b.items.length, 0.6)) break;
      }
      b.folded = true; big('read', { end: true }); await hold(b, 1.2);
    },
    async image(b) { const it = b.it; let on = false; const put1 = () => { if (!on) { on = true; big('image', it); } }; b.settle = put1; b.stop = () => { if (it.draw || it.url) put1(); }; body('look'); await until(b, () => it.draw || it.url || it.over, 4); put1(); await until(b, () => it.over); await hold(b, 2.4); },
    async code(b) {
      if (b.it.live != null) return writing(b); const it = b.it, tag = s => call('screens', 'mark', s); let h = null, fin = false;
      body('type', { pulse: () => (it.text == null ? (W.t % 3.4 < 2.7 ? 0.8 : 0) : h?.pulse?.() ?? 0), edit: it.op === 'edit', restart: true });
      const write = () => { const n = (it.op === 'edit' && it.add ? [].concat(it.add) : it.text.split('\n')).length, sec = it.op === 'edit' ? clamp(0.4 + n / 14, 0.7, 2.4) : clamp(0.8 + n / 40, 1.6, 4); b.wrote = true; h = big('code', { ...it, speed: n / sec }); h.done?.then?.(ok => { if (ok !== false) fin = true; }); return h; };
      b.stop = () => { if (it.over && it.text != null) return (b.wrote ? h : write()).finish(); if (b.wrote) it.from = h.progress?.() ?? 0; h?.halt?.(); };      // 半路被叫停：停在写到的那一行，不跳成写完
      b.settle = () => { if (it.text != null) (b.wrote ? h : write()).hurry?.(0.6); };
      if (it.text == null) {                                                    // 她开始写了，内容还没到：先开一张空的，文件名到了就补上
        const blank = () => { h = big('code', { path: it.path ?? '', lang: it.lang, text: '', op: it.op }); tag(zh`编辑中`); }; blank();
        if (!it.path) { await until(b, () => it.path || it.text != null || it.over); if (it.text == null && it.path) blank(); } await until(b, () => it.text != null || it.over); if (it.text == null) return tag(null);
      }
      write(); tag(zh`编辑中`); await until(b, () => fin, 14); await until(b, () => it.over); b.shown = true; tag(zh`已编辑`); b.act = null; if (!ges) hero('type', { end: true }); await hold(b, 1.1); tag(null);      // 屏上还在一行行往外打，就说在写；打到最后一行再改口，头顶那句也跟着
    },
    async run(b) {
      const it = b.it, cmd = () => it.cmd ?? '', bad = () => it.ok === false, page = o => big('term', { id: it.id, title: it.name, cmd: cmd(), sec: W.t - it.begun, ...o }), live1 = it.live; let h = page({ state: 'run', live: live1, quick: b.again, anew: !b.again }), told = false; b.stop = () => { if (!it.over) h.halt?.(); };
      body(live1 ? 'type' : 'run', live1 ? { pulse: () => h.pulse?.() ?? 0, restart: true } : { cmd: cmd(), restart: true });
      const tell = () => { if (told || !it.over) return; told = true; if (it.bg) bgOn = { id: it.id, cmd: cmd() }; page({ out: it.bg ? '' : it.out ?? '', state: it.bg ? 'bg' : bad() ? 'fail' : 'ok', sec: it.over - it.begun }); }; b.settle = tell;      // bg：只是换了地方跑，不是跑完了
      for (let n = it.grown; it.live && !it.over;) { await until(b, () => it.grown !== n || !it.live || it.over); n = it.grown; if (it.live) h = page({ state: 'run', live: true }); }      // 她一边写命令，屏上一边出来
      if (live1) { h = page({ state: 'run' }); body('run', { cmd: ' '.repeat(20), restart: true }); }
      else if (!it.cmd) { await until(b, () => it.cmd || it.over); h = page({ state: 'run' }); body('run', { cmd: cmd(), restart: true }); }
      await until(b, () => it.over); tell(); if (it.bg) return hold(b, 1.8); body(bad() ? 'fail' : 'look', { small: true }); sfx(bad() ? 'fail' : 'choose'); await hold(b, bad() ? 2.4 : 1.8);
    },
    async compact(b) { hero('compact'); big('note', { title: zh`压缩上下文中`, text: '' }); call('room', 'stack', S.ctx?.pct ?? 0.8, { tidy: true }); sfx('paper'); await until(b, () => !S.compact, 90); hero('compact', { done: true }); big('note', { title: zh`压缩完成`, text: S.ctx ? zh`上下文约占 ${Math.round(S.ctx.pct * 100)}%` : '' }); await hold(b, 1.1); },
    async other(b) { const it = b.it, page = () => big('note', { title: it.name ?? zh`工具`, text: it.text ?? '' }); body('run'); page(); if (!it.text) { await until(b, () => it.text || it.over); if (it.text) page(); } await until(b, () => it.over); await hold(b, 1.2); },
    async done(b) {
      const e = b.items[0], n = e.files?.length ?? 0; if (serving && (!n || shown !== S.files)) { b.held = n > 0; hero('idle'); await until(b, () => !serving); b.held = false; }      // 你正看着上一批：台上不动，等你看完了，她再把新的送上来
      call('screens', 'mark', null); call('ui', 'sub', null);
      const tell = () => { if (S.done?.heard || serving) return; const what = n ? tally(newN() || n) : e.edits?.length ? edited(e.edits).title : ''; call('ui', 'sub', what ? zh`已完成，${what}` : zh.of('sub')`已完成`, true); chatter(1.6); };      // 字幕只报一句固定的话。总结全文等你过来看，不弹界面打断你
      if (n) {                                                                  // 她坐着往台沿一送：这一轮新添的，早就在台上的轻轻跳一下，还没上台的一件件落下来
        put = false; const lay = () => { if (b.laid) return; b.laid = true; if (shown !== S.files) setOut({ show: true, hop: S.files.slice(0, n) }); }; b.stop = lay; big('idle', !atDoor() && home() ? idleData() : { clock: false });      // 你在门口看：大屏先空着，大字才看得清
        hero('present', { stretch: W.t - S.turnAt > 300 }); await until(b, () => put, 12); lay(); await hold(b, 0.3 + 0.22 * Math.min(5, S.files.length)); if (!S.done?.heard && !serving) shout({ text: tally(newN() || n), stripe: 'done', hold: 3.5 }); after(4.5, () => { if (bare && S.model === 'idle' && !S.stop && home()) big('idle', idleData()); }); sfx('done'); await hold(b, 1.4);      // 大字收了，时钟就回来
      } else { b.laid = true; if (shown !== S.files) setOut(); if (call('screens', 'kind') === 'agents') big('idle', idleData()); if (!telling) { hero('present', { card: true }); await hold(b, 0.9); } sfx('done'); }   // 小助手都收工了，名单别还挂着"在忙"
      tell(); await hold(b, 2);
    },
  };
  // 照真实的速度写文件：她写出一段，屏上就长出一段；写完换成定稿那一页，改文件的带上前后几行
  async function writing(b) {
    const it = b.it, tag = s => call('screens', 'mark', s), page = o => big('code', { id: it.id, path: it.path ?? '', op: it.op, ...o }), part = () => page({ live: true, text: it.text, del: it.del, add: it.add }); let h = null; b.stop = () => h?.halt?.(); tag(zh`编辑中`);
    if (it.live) { h = part(); body('type', { pulse: () => h.pulse?.() ?? 0, restart: true }); for (let n = it.grown; it.live && !it.over;) { await until(b, () => it.grown !== n || !it.live || it.over); n = it.grown; if (it.live) h = part(); } }
    h = page({ text: it.text ?? '', del: it.del, add: it.add, from: 1 }); b.act = null; if (!ges) hero('type', { end: true });
    await until(b, () => it.over); if (it.patch) page({ text: it.patch, patch: true, line: it.line, from: 1 }); b.shown = true; tag(it.ok === false ? null : zh`已编辑`); await hold(b, 1.1); tag(null);
  }
  const crewSpot = () => { const a = W.layout.desks.filter(t => m.desks?.seats?.[t.i]?.mode), l = a.length ? a : W.layout.desks; return new V(l.reduce((s, t) => s + t.x, 0) / l.length, 0.95, l.reduce((s, t) => s + t.z, 0) / l.length); };      // 看着正有人忙的那几桌
  const home = () => m.hero?.seated ?? true;                                    // 她真的坐回椅子上了
  const idleData = () => ({ name: S.session.title ?? S.session.name ?? '' });

  // 手上没有活在演：站到当前真实状态该有的样子
  function rest() {
    const all = [...S.agents.values()], agents = all.filter(a => a.state === 'run'), t = W.t - S.since; let k = 'idle';
    if ((telling || serving) && !S.ask && S.link) return;      // 总结没念完、你还在看输出内容，她就对着你，不去忙别的
    if (!S.link) k = 'offline'; else if (S.ask) k = 'ask'; else if (S.permit) k = 'permit'; else if (S.plan) k = 'plan';
    else if (S.stop) k = { limit: 'sleep', interrupt: 'halt' }[S.stop.why] ?? 'fail';                 // 一直这样站到你再开口
    else if (S.model === 'think') k = t > 20 ? 'window' : 'think'; else if (S.model === 'idle') k = agents.length && !S.done ? 'crew' : S.done && !S.done.heard && W.t - S.done.at < 45 ? 'hold' : 'idle';      // 刚做完：对着你等一会儿，等你过来听
    else if (S.tools.size) k = running('agent') ? 'crew' : 'hold'; else k = 'wait';                 // crew 只在她真的只剩等小助手时出现
    if (['offline', 'ask', 'permit', 'plan', 'sleep', 'halt', 'fail'].includes(k)) ges = null;      // 这几样等不得，手势也不做完了
    if (k !== still && !ges) {
      still = k; stillAt = W.t; call('hero', 'look', ['ask', 'permit', 'plan'].includes(k) ? 'player' : k === 'crew' ? crewSpot() : null);
      if (k === 'ask') openAsk(); else if (k === 'permit' || k === 'plan') openWait(k);
      else if (k === 'window') { go('window'); hero('think3'); } else if (k === 'idle') { go('desk'); hero('idle'); } else if (k === 'crew') hero('wait', { from: 'crew' });
      else if (k !== 'hold') { if (k !== 'offline' && k !== 'sleep') go('desk'); hero(k); }
    }
    if (k === 'crew' && call('screens', 'kind') !== 'agents') { if (all.length) roster(); else if (S.flow && flowOn !== S.flow.name) { flowOn = S.flow.name; big('note', { title: S.flow.name, text: (S.flow.plan ?? []).join(zh`　→　`) }); } }
    if (k === 'idle' && (bare ? idleData().name && home() : W.t - lastScreen > 7 && call('screens', 'kind') !== 'idle')) big('idle', idleData());      // 她没坐在台前时大屏不写字，免得和她头顶的名字连成一句
  }
  const topic = qs => (qs.length > 1 ? zh`${qs.length} 道题` : qs[0].header ?? '');
  const stopBig = () => { const { why, until: back, reason: reason1, there } = S.stop, reason = priv ? '' : reason1, user = why === 'interrupt', out = why === 'limit'; shout({ text: user ? zh`已停止` : out ? zh`体力用完` : zh`出错停止`, sub: user ? null : out ? (back ? zh`${back} 恢复` : null) : reason ? (there ? zh`${reason}，去客户端看一眼` : W.watch?.deaf ? zh`${reason}，去客户端里接着说` : zh`${reason}，过来跟她说一声`) : W.watch?.deaf ? zh`去客户端里接着说` : zh`过来跟她说一声`, stripe: user || out ? 'stop' : 'fail', hold: user ? 3.5 : Infinity }); };
  const askBig = () => shout({ text: zh`等待回答`, sub: priv ? null : topic(S.ask.questions), stripe: 'ask', hold: 5 });
  function openAsk() {
    hero('ask'); const a = S.ask, mine = () => S.ask === a && !a.open && !a.sent; if (mine()) call('ui', 'wait', { kind: 'ask', text: zh`等待回答：${topic(a.questions)}` });      // 正答着、刚交出去的，不再催你
    after(0.85, () => { if (mine()) { sfx('ask1'); askBig(); } });
    after(1.3, () => { if (mine()) sfx('ask2'); });
  }
  // 你过来答了：镜头对上她的脸才出选项。交了以后看她点一下头，再把视线还给你
  let parted = 0; const part = (sec = 0) => { const my = ++parted; if (sec > 0) after(sec, () => { if (my === parted) call('player', 'part'); }); else call('player', 'part'); }, leave = sec => { if (!S.ask?.open) part(sec); };      // leave：话说完了。可要是已经在答她的题，镜头就留在她脸上
  const noAsk = o => { call('ui', 'closeAsk', o); call('ui', 'tidy', S.session.id ?? '', null, o?.by); };      // 这个会话没有题等着你了
  function showAsk() {
    const a = S.ask, id = S.session.id ?? ''; if (!a || a.open) return; if (a.sent) return sayUI(zh`正在送过去…`); if (!S.link) return sayUI(zh`连接断开`, zh`连上以后再答`); a.open = true; parted++; call('ui', 'wait', null); call('label', 'clearBig'); call('player', 'come'); const t = quiz = { s: S, a };
    Promise.resolve(call('ui', 'ask', { name: W.agentName(), ses: id, id: a.id, questions: a.questions })).then(r => {
      const { s, a } = t; if (quiz === t) quiz = null; a.open = false; const ok = !!r?.answers && !r.client; if (S === s) part(ok ? 0.9 : 0); if (ok) { a.sent = true; if (a.id && S.ask?.id === a.id) S.ask.sent = true; bus.emit('answer', { id: a.id, answers: r.answers, list: r.list, session: id, by: 'world' }); }      // 刚交出去就换了会话、重摆了一次：答案照样送到，镜头归新的那边管
    });
  }
  function openWait(k) {
    const e = S[k]; hero(k, { text: priv ? '' : e.what ?? '' }); after(0.5, () => { if (S[k] !== e) return; sfx('permit'); shout({ text: k === 'permit' ? zh`去客户端批准` : zh`计划待确认`, stripe: 'ask', hold: 5 }); });
    call('ui', 'wait', { kind: k, text: k === 'permit' ? e.what ?? zh`去客户端批准` : zh`计划待确认` });
  }


  // ================= 每帧 =================
  let uiGate = 0;
  function status() {
    if (!S.link) return S.cut; if (S.ask) return zh`等待回答`; if (S.permit) return zh`等待批准`; if (S.plan) return zh`计划待确认`;
    if (S.stop) return { limit: zh`体力用完`, interrupt: zh`已停止` }[S.stop.why] ?? zh`出错停止`;
    const b = cur, t = b?.it, sec = W.t - S.since, end = !!b?.tool && over(b), same = b?.tool ? [...S.tools.values()].filter(x => x.kind === t.kind).length : 0, n = same > 1 ? ` · ${same}` : '';      // n：几件同样的活一起在跑
    switch (b?.kind) {
      case 'search': if (t.files) return end ? zh`已搜索文件` : zh`搜索文件中` + n; return end ? zh`已搜索网页` : zh`搜索网页中` + n; case 'page': return end ? zh`已读取网页` : zh`读取网页中` + n; case 'image': return end ? zh`已查看图片` : zh`查看图片中` + n; case 'other': return end ? null : t.doing ?? zh`使用工具中`;
      case 'read': return b.folded ? zh`已读取 ${b.items.length} 个文件` : b.items.length > 1 ? zh`读取文件中 · ${b.items.length}` : zh`读取文件中`; case 'code': { const f = t.path && !priv ? t.path.split(/[\\/]/).pop() : ''; return !(end && b.shown) ? (f ? zh`编辑中 ${f}` : zh`编辑中`) : t.ok === false ? (f ? zh`编辑失败 ${f}` : zh`编辑失败`) : f ? zh`已编辑 ${f}` : zh`已编辑`; }      // 头顶只写文件名，在哪个文件夹看大屏
      case 'run': if (t.live) return zh`编写命令中`; return end ? (t.bg ? zh`已转到后台` : zh`查看结果`) : zh`运行命令中 ${mmss(W.t - t.begun)}`; case 'compact': return S.compact ? zh`压缩上下文中` : zh`压缩完成`;
    }
    if (S.compact) return zh`压缩上下文中`; if (S.model === 'think') return zh`思考中`; if (ges?.word) return ges.word; if (S.model === 'idle') return null;
    if (S.tools.size) return running('agent') ? zh`等待子 Agent ${mmss(sec)}` : sec > 4 ? zh`等待中 ${mmss(sec)}` : null; return sec > 4 ? zh`等待模型响应 ${mmss(sec)}` : null;
  }
  let cachedTodos = [], lastTodosRef = null, lastTodoOld = null, lastTodoParked = null;
  let cachedRows = [], lastSessionsRef = null, lastMyState = '', lastMySay = '';
  let cachedTasks = [], lastTasksAt = -9, lastTellAt = -9, tellPending = false;
  function tellUI(force = false) {
    tellPending = false; lastTellAt = W.t;
    const todoParked = !!parked();
    if (!todoKey || S.todos !== lastTodosRef || S.todoOld !== lastTodoOld || todoParked !== lastTodoParked) {
      lastTodosRef = S.todos; lastTodoOld = S.todoOld; lastTodoParked = todoParked;
      cachedTodos = todosNow();
      const board = JSON.stringify([cachedTodos, S.todoOld]);
      if (board !== todoKey) { todoKey = board; call('screens', 'todo', cachedTodos, S.todoOld); }
    }
    const todos = cachedTodos, st = status();
    const myState = mine(), mySay = S.permit ? zh`等待批准` : S.plan ? zh`计划待确认` : undefined;
    if (!sesKey || S.sessions !== lastSessionsRef || myState !== lastMyState || mySay !== lastMySay) {
      lastSessionsRef = S.sessions; lastMyState = myState; lastMySay = mySay;
      cachedRows = ordered(S.sessions.map(s => (s.here && !s.off ? { ...s, state: myState, say: mySay } : s)));
      const key = JSON.stringify(cachedRows);
      if (key !== sesKey) { sesKey = key; call('room', 'sessions', cachedRows); }
    }
    const rows = cachedRows;
    const me = rows.find(s => s.here), up = me?.parent && rows.find(s => s.id === me.parent); call('ui', 'tip', 'goods', young() ? zh`看看新的输出内容` : zh`看看输出内容`); call('ui', 'tip', 'hero', heroTip());
    call('ui', 'session', { title: S.session.title, from: up ? up.title : '', todo: todos.find(t => t.status === 'doing')?.text ?? null, n: todos.filter(t => t.status === 'done').length, total: todos.length, ctx: S.ctx?.pct ?? null, tidyAt: S.tidyAt, status: st, goods: S.files.filter(f => f.fresh !== false).length, old: older(), news: calls()?.kind === 'done', others: rows.filter(s => s.state === 'wait' && !s.here).length });
    call('ui', 'meter', S.meter ?? { state: 'unknown' });
    const need = S.ask ? zh`等待回答` : S.permit ? zh`等待批准` : S.plan ? zh`计划待确认` : '', title = need ? `${need} · ${TITLE}` : TITLE; if (document.title !== title) document.title = title;   // 窗口在别的后面时，看任务栏也知道在等你。不写是哪个会话：标题会被 Edge 记进历史，存到硬盘上
    const curTasks = tasks(), hasRunning = curTasks.some(t => t.state === 'run');
    if (tasksDirty || force || (hasRunning && W.t - lastTasksAt >= 0.45)) { tasksDirty = false; lastTasksAt = W.t; cachedTasks = tasksNow(); }
    const agentsSnap = S.agents.size ? [...S.agents.values()].map(a => ({ ...a, sec: (a.over ?? W.t) - a.at })) : EMPTY_ARR;
    call('ui', 'overview', { session: S.session, status: st, todos, prior: S.todoOld, tasks: cachedTasks, agents: agentsSnap, ctx: S.ctx?.pct ?? null, tidyAt: S.tidyAt, meter: S.meter ?? { state: 'unknown' }, files: S.files, early: S.early, sessions: rows });
  }
  function update(dt) {
    if (waits.size) for (const w of [...waits]) { if (w.b.dead) { waits.delete(w); w.rej(CUT); } else { const ok = !!w.test(); if (ok || W.t - w.at >= w.max) { waits.delete(w); w.res(ok); } } }
    if (ges && W.t >= ges.end) { ges = null; call('hero', 'look', null); if (cur?.act) hero(...cur.act); else if (!cur) still = ''; }      // 手势收了尾：转回来做最新的那件
    if (S.link && !S.ask && !S.permit && !S.plan && !S.stop) {
      if (come.length) { if (joins(come[come.length - 1].kind) || W.t - flipAt >= GAP) stage(); }
      else if (!cur) { const t = live().pop(); if (t) start(TOOLS.has(t.kind) ? t.kind : 'other', [t], { tool: true, again: true }); }      // 批准以后，或者几件一起跑、晚来的先完了：还在跑的那件接着演
    }
    if (!cur) rest(); if (call('screens', 'kind') === 'agents' && W.t - lastScreen > 0.25 && roll() !== rolled) roster();      // 大屏上挂着名单：谁做完了马上打勾
    const want = calls(); call('ui', 'pop', want);
    const s = m.label?.bigOn || !S.link || want ? null : status(), nm = W.agentName(); if (s !== lastSub || nm !== lastHeroName) { lastSub = s; lastHeroName = nm; tellUI(true); call('label', 'person', 'hero', { text: nm, sub: s, h: 0.12, near: 9, subNear: 9, follow: () => call('hero', 'headTop', _top) ?? null }); }   // 大字立着的时候，头顶不重复同一句。取不到她的头顶就不写，不留在半空
    const was = door; door = atDoor(); if (was !== door) { if (!door) call('label', 'clearBig'); else if (S.stop && shouted?.hold === Infinity) stopBig(); }      // 走进屋里就收；她还停在半路，你回到门口，再立起来
    uiGate += dt; if (tellPending || uiGate > 0.5) { uiGate = 0; if (tellPending || S.model !== 'idle' || S.tools.size || S.agents.size || S.jobs.size || cur || ges || S.ask || S.permit || S.plan) tellUI(); }
  }
  const _top = W.camera.position.clone();

  bus.on('agent:name', () => { lastHeroName = ''; });
  bus.on('key', c => { if (!m.ui?.busy && c === 'KeyR') !S.link || S.ask || S.stop?.why === 'limit' || (S.done && told1(S.done)) || (S.next && !busy()) ? talkTo() : sayUI(zh`她现在没事找你`, W.watch?.deaf ? zh`走到她跟前按 E，能看聊天记录` : zh`走到她跟前按 E，就能跟她说话`); if (!m.ui?.busy && c === 'KeyT') sayUI(zh`现在没有待办`); if (c === 'KeyL') review(); if (c === 'KeyF') S.done?.full ? call('ui', 'paper', S.done.full, zh`全文`) : call('ui', 'toast', { title: zh`还没有总结`, text: zh`这一轮说完才有`, safe: true }); });
  bus.on('wait:go', kind => { if (kind === 'ask') showAsk(); });
  bus.on('use', id => { if (id === 'goods') openGoods(); if (id === 'hero') talkTo(); });
  // 走到她跟前按 E（按 R 就带你过去）：先办她等你的事；没有，就打开跟她说话的窗口。刚做完一轮的，窗口从那份总结看起，看几次都行，直到你又说了新的
  const heroTip = () => (asleep() || (!S.link && !W.watch) ? zh`看看她` : W.watch && (!S.link || W.watch.deaf) && !(S.done && !S.done.told) ? (S.ask && S.link ? zh`看她问了什么` : S.permit || S.plan ? zh`看她在等什么` : zh`看聊天记录`) : S.ask ? zh`回答她` : S.permit || S.plan ? zh`看她在等什么` : broke() ? zh`跟她说一声` : S.done && !S.done.told ? (S.done.files?.length ? zh`看总结和输出内容` : zh`看总结`) : busy() ? zh`插一句话` : S.done && told1(S.done) ? zh`再看总结，跟她说话` : zh`跟她说话`);
  const busy = () => !S.stop && (S.model !== 'idle' || S.compact), idle = () => !busy() && !S.stop;      // idle：没活干，也没停在半路
  function talkTo() {
    if (m.ui?.talking) return; if (!S.link) return W.watch ? review() : sayUI(zh`连接断开`, zh`连上以后再跟她说`); if (S.ask) return showAsk();
    if (S.permit || S.plan) return sayUI(S.permit ? zh`她在等你去客户端批准` : zh`计划在客户端里，等你看`, S.permit?.what ?? '', { safe: 'title' }); if (asleep()) return sayUI(zh`体力用完，她睡着了`, S.stop.until ? zh`${S.stop.until} 恢复` : '');
    meet(S.done && told1(S.done) ? S.done : null);
  }
  // 你对着她开着的：chat 是说话的窗口，quiz 是正答的那道题。s 是它们说的哪一份现场，d 是正看着哪一轮的总结
  let chat = null, quiz = null;
  // 窗口开着，她就对着你：闲着的话手上什么都不做。t 上记的这几样，收起窗口的时候要用
  function face(t, d) {
    Object.assign(t, { s: S, d, free: idle(), ear: d && { k: tale(d), heard: true, told: d.told } }); if (d) { d.heard = true; lruSet(ears, S.session.id ?? '', t.ear); }
    if (t.free) { hush(); telling = true; ges = null; if (!cur) hero('sum'); } t.my = tells; parted++; call('label', 'clearBig'); return t;
  }
  // 同一个会话重摆了一次（断开又连上、小模组换了新的、窗口停过一下）：你开着的不收，只把它们指着的现场换成新的。
  // 字写到一半，框一换，正选着的字就断了；用语音输入的，Edge 还会整个崩掉
  function stay() {
    if (chat) {                                                // 这当中她又做完一轮：那份总结你还没看过，收起窗口照样提醒你。还是原来那一轮，就接着算你在看
      const d = S.done, old = chat.s.done, same = old && d && told1(d) === told1(old) && tale(d) === tale(old); if (d && !same && told1(d)) { d.heard = !chat.d; d.told = false; lruSet(ears, S.session.id ?? '', { k: tale(d), heard: d.heard, told: false }); }
      face(chat, same && chat.d ? d : null);
    }
    if (!quiz) return;
    const a = S.ask, was = quiz.a, same = a && !a.sent && (a.id === was.id || JSON.stringify(a.questions) === JSON.stringify(was.questions)); quiz.s = S; if (!same) return call('ui', 'closeAsk', quiz.end ?? {});      // 题已经不在了：说一声再收，写到一半的字还给你。end：你在客户端里先答了
    quiz.a = a; a.open = true; parted++; call('ui', 'wait', null); call('label', 'clearBig');
  }
  // 一个窗口：上面是聊天记录，下面接着说。d 是刚做完的那一轮：从总结看起，旁边列着输出内容，收起以后就算看过了。
  // 闲着就是派活，忙着就是插一句；真说出去才发，没说完的字按会话替你留着
  function meet(d) {
    const id = S.session.id ?? '', anew = !!d && !d.told, had = takeUp(id), t = chat = face({}, d), half = () => t.s.stop || (t.s.half && !busy());
    const note = () => (W.watch?.deaf ? W.watch.deaf : !S.link ? zh`连接断开，字替你留着` : S.stop?.why === 'limit' ? (asleep() ? zh`体力用完，字替你留着` : S.stop.until ? zh`体力用完，${S.stop.until} 恢复` : zh`体力用完`) : S.ask ? zh`她在等你回答，先收起再答` : S.permit ? zh`她在等你去客户端批准` : S.plan ? zh`计划在客户端里等你看` : '');
    const next = () => (t.s.next?.actions?.length ? t.s.next : half() ? { ask: zh`刚才停在半路`, actions: [zh`接着做`] } : {});      // 窗口开着的时候她又做完一轮，底下那句跟着换
    const r = call('ui', 'talk', { rows: log(), sum: !!d, from: d?.n, goods: () => t.s.files, busy, note, text: had, next, onPreview: f => bus.emit('preview', f) }); call('player', 'come'); if (anew) chatter(3);
    Promise.resolve(r).then(r => {
      const { s, d, ear, free, my } = t; if (chat === t) chat = null; if (free) { if (my === tells) telling = false; still = ''; } if (d && r?.end) d.told = ear.told = true; const word = r?.text, stuck = !!word && (!S.link || asleep()), left = word ? (stuck ? word : '') : r?.gone ? '' : r?.draft ?? ''; if (left) own(id) === id ? drafts.set(id, left) : giveBack(id, left);      // stuck：你打字这会儿信号断了、体力用完了
      if (S !== s) return; const saw = (r?.files ?? []).filter(f => f.fresh !== false); if (saw.length) { for (const f of saw) f.fresh = false; if (shown === S.files) setOut(); tellUI(true); }      // 右边列出来过的，都算看过
      if (stuck) sayUI(S.link ? zh`体力用完，她睡着了` : zh`连接断开`, zh`字替你留着，恢复以后再说`); else if (word) { const now = busy(); if (!now) sent = { text: word, at: W.t }; bus.emit('message', { text: word, busy: now, session: id }); } leave(word && !stuck ? 1.5 : 0);
    });
  }

  // 声音跟着身体走：她手指落下、脚落地、输出内容落到台上的那一刻才响
  bus.on('hero:key', e => sfx(e?.enter ? 'enter' : 'key')); bus.on('hero:step', () => sfx('step', { pos: m.hero?.root?.position })); bus.on('me:step', e => sfx('foot', { ...e, kind: m.room?.ground?.(e.x, e.z) })); bus.on('hero:hand', k => sfx(k === 'take' ? 'paper' : 'card'));
  bus.on('hero:put', () => { put = true; }); bus.on('goods:land', p => sfx('card', { pos: p }));
  bus.on('clawd:sound', e => sfx({ hello: 'crabHi', sit: 'crab', done: 'crabDone', fail: 'crab' }[e.kind] ?? 'crab', { pos: e.pos, id: e.note, rate: e.kind === 'fail' ? 0.75 : 1 }));
  function openGoods() {
    if (!S.files.length) return call('ui', 'toast', { title: S.early ? zh`最近没有输出内容` : zh`还没有输出内容`, text: S.early ? zh`更早写的没记着，去客户端里往上翻` : zh`她写的文档、递给你的文件，会摆在台子上`, safe: true });      // early：小模组说它的账不全，更早写的没记着
    if (shown !== S.files) setOut(); serving = true; call('label', 'clearBig'); call('player', 'focus', 'goods'); sfx('paper'); const s0 = S, mine = S.files, had = young();
    const r = call('ui', 'deliver', { files: S.files, recap: S.done?.files?.length ? S.done.recap?.[0] : null, onPick: i => { call('room', 'pickGoods', i); if (S.model === 'idle') call('hero', 'look', i < 0 ? null : call('room', 'topOf', i)); }, onPreview: f => bus.emit('preview', f) });      // 上一轮留下的输出内容，不配这一轮的总结
    Promise.resolve(r).then(v => {
      serving = false; call('room', 'pickGoods', -1); call('player', 'unfocus', 0.5, true); if (S !== s0) return; if (v?.taken) { for (const f of mine) f.fresh = false; if (had) sayUI(young() ? zh`这几个看过了` : zh`都看过了`, zh`文件还在原来的地方，没有搬动`, { level: 'done' }); }      // 只收你眼前这一批：看的时候她又交来的，不算看过
      if (!cur?.held) setOut({ show: true }); tellUI(true);      // 看的时候她又写成的，这会儿落下来；她正等着送，就让她自己摆
    });      // "先放着"不算看过，粉点留着
  }
  // 半路打开，或者往后跳一段：先把这之间的事一口气记进来（fn 里照常 push），再照现在的样子把现场摆好
  function join(fn) {
    mute = true; try { fn(); } finally { mute = false; } cutAll(); still = todoKey = sesKey = rolled = ''; come = live().slice(-1); relog();
    if (S.ctx) call('room', 'stack', S.ctx.pct ?? null, {}); for (const c of call('clawd', 'list') ?? []) if (!S.agents.has(c.id)) call('clawd', 'dismiss', c.id);
    for (const [id, a] of S.agents) { if (a.state !== 'run') { call('clawd', 'finish', id, a.state, a.over - a.at); continue; } call('clawd', 'spawn', { ...a, seated: true }); if (a.tool) call('clawd', 'step', id, a); }
    vend(); if (S.files.length) setOut(); if (S.stop) stopBig(); agentsDirty = tasksDirty = true; tellUI(true); if (keeps) stay(); keeps = false; call('ui', 'tidy', S.session.id ?? '', S.ask);
  }
  let keeps = false;                                                               // 这回重摆的还是同一个会话：你开着的窗口留着
  const reset = ({ swap = false, drop = false, tape = false, again = false, anew } = {}) => { mute = false; keeps = again; if (anew != null) { serial = logs.get(anew)?.base ?? serial; logs.delete(anew); chores.delete(anew); heirs.delete(anew); }      // anew：这个会话的记录要从头重来一遍，旧的那份先扔掉。编号也从原来那个号排起：没变的行号不变，你翻到哪儿、展开了哪行都不动
    hush(); cutAll(); flipAt = -9; waits.clear(); sent = shown = null; serving = false; if (!swap) { drafts.clear(); backs.clear(); heirs.clear(); asides.clear(); ears.clear(); } if (!keeps || !(chat || quiz)) part(); flowOn = bgOn = lastBg = null; rolled = ''; if (!swap) { logs.clear(); chores.clear(); serial = 0; } else if (drop) chores.delete(S.session.id ?? ''); sesKey = todoKey = ''; lastTodosRef = lastSessionsRef = null; agentsDirty = tasksDirty = true; call('ui', 'clear', tape ? 'tape' : again ? 'again' : swap ? 'swap' : 'quiet');      // tape：重演里跳来跳去，你开着的回看和总览不收。again：还是这个会话，照现在的样子重摆一次，你开着的都不收
    const keep = S.sessions; S = fresh(); S.sessions = keep; W.power = 1; call('clawd', 'clear'); call('room', 'deliver', null); call('room', 'flow', null); call('clawd', 'crowd', null); vend(); call('label', 'clearBig'); call('ui', 'wait', null); call('ui', 'sub', null); call('ui', 'banner', null); call('screens', 'mark', null); call('screens', 'todo', []); big('idle', idleData()); };

  // 还没说出去的字，每个会话一份：存着的，加上框里正写着的
  const words = () => {
    const l = new Map(); for (const id of [...backs.keys(), ...drafts.keys()]) l.set(id, [...(backs.get(id) ?? []), drafts.get(id)]);
    if (chat) { const id = S.session.id ?? ''; l.set(id, [...(l.get(id) ?? []), m.ui?.writing.trim()]); } return [...l].map(([id, x]) => [id, x.filter(Boolean).join('\n')]).filter(x => x[1]);
  };

  return { push, reset, join, update, words, keep: text => drafts.set(S.session.id ?? '', text), giveBack, inherit, unsent, openGoods, showAsk, talkTo, status, review, atHand, get S() { return S; }, get state() { return mine(); }, get unread() { return unread(); }, get now() { return cur?.kind ?? (still || ges?.name || ''); }, get it() { return cur?.it ?? null; }, get playing() { return !!cur || !!ges || come.length > 0; } };      // playing：手上这件还没演完
}
