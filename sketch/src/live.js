// 实时：接上你的客户端，她演的就是那边这会儿正在发生的事。
// 消息是装在客户端里的小模组（claudeoffice/）送出来的，经过 Claude Office.exe 那个小程序（host/host.cs）转到这里；翻译走 translate.js，和重演一样。
// 你在这儿答的题、说的话，原路送回去（mod 那头是 claudeoffice/hooks/mail.ts）；批准和计划不替你点。
// 几个会话一起开着，只演你正看着的那个，别的在会话牌上写状态；从不自己换过去。
import { W, bus } from 'cw/core.js';
import { translator } from 'cw/translate.js';
import { unquote } from 'cw/client.js';
import { zh, chars, relabel, NAME, EN } from 'cw/lang.js';

const LATE = 250;                                                              // 消息在路上要走一小会儿：凡是"等一下，看有没有下文"的，都多等这么多毫秒
const FULL = 4e6;                                                              // 一个会话在这边最多留这么多字。再多就扔掉，要用的时候让小模组重送一份
const SLOW = 1200, ECHO = 6000, QUIET = 10000, STALL = 45000, FEED_IDLE = 15000; // 你说的话、答的题：这么久还没人接，说一声正在送；接了、这么久没回音，就说不准；有回音、客户端这么久还没动静，提醒你去看一眼；一直卡住就兜底收回
const relabelNode = v => {
  if (typeof v === 'string') return relabel(v);
  if (Array.isArray(v)) { for (let j = 0; j < v.length; j++) v[j] = relabelNode(v[j]); return v; }
  if (v && typeof v === 'object') for (const k of Object.keys(v)) v[k] = relabelNode(v[k]);
  return v;
};
const BUSY = new Set(['task', 'wait', 'think', 'say', 'askEnd', 'permitEnd', 'planEnd']), NEED = new Set(['ask', 'permit', 'plan']);
const nap = ms => new Promise(r => setTimeout(r, ms)), clip = (s, n) => { const a = [...String(s).replace(/\s+/g, ' ').trim()]; return a.length > n ? a.slice(0, n - 1).join('') + '…' : a.join(''); };

export function liver({ dir, ui, swap, panel }) {
  const rooms = new Map(), marks = new Map();                                  // 每个会话一间：rows 是收到过的每一笔，tr 是它的翻译，state 是忙是闲（rest 是主线的，crew 是还在跑的小助手）。marks：断开了的那些，你看过哪些输出内容，连回来接着用
  let here = null, want = null, came = null, on = false, link = true, opened = 0, told = false;      // here：正看着的；want：要去、还在等它重送一份的；came：从哪间过来的
  let at = 0, past = false, base = [0, 0], glance = 0, news = 0;               // at：正说到的这一笔是几点；past：正把之前的事一口气记进来；base：真时间和世界时间在哪一刻对过表；glance：你上一眼是什么时候；news：上一帧到现在来了几笔
  const post = (path, body) => fetch(path, { method: 'POST', body });               // 进门时换来的凭证在 cookie 里，浏览器自己带着

  // ---- 接上客户端：小模组装了没有，没装的帮着装；装了还没动静的，一样样列出来自己对。菜单里有这一页，还没装的时候一进门就翻开 ----
  let mod = null, first = null, doing = '', put = false, fresh = false, bad = false; const NEW = zh`小模组有新的一版`;      // mod：小程序看到的（state 见 host.cs 的 ModNow）；doing：正在放；put：这回刚装上；fresh：是把旧的换掉的；bad：没放成
  const look = async (how = '') => { const r = await (how ? post(`/mod?do=${how}`) : fetch('/mod')).catch(() => null); if (r?.ok) mod = await r.json().catch(() => mod); return !!r?.ok; };
  const later = v => { try { return v ? sessionStorage.setItem('cw-later', '1') : sessionStorage.getItem('cw-later'); } catch { return null; } };      // 你说过先不装：换布景重开时不再自己翻开
  const SEE = zh`- **它能看到**：你和 Antigravity 说的话，她用的工具和拿到的结果（读到的文件、命令的输出），待办和用量，还有本地 Antigravity 会话的标题和项目文件夹。认得出来的密钥、密码会先遮掉，但不保证遮全；图片、视频、音频和你点开预览的文件不遮。\n- **送到哪**：只送到这台电脑上的这个窗口，它自己不往网上发，内容也不存盘。\n- **能替你做什么**：你在这个窗口里答的题、说的话，通过本地桥接和 Hook 转给 Antigravity；批准操作仍在 Antigravity 里点。\n`;
  const TRY = zh`1. 在 Antigravity 中新开一个会话，或者在已打开的会话里发一条消息，她就动起来了。\n2. 如果刚装上插件，在 Antigravity 里的 Customizations 页面确认 **anti-office** 已启用，或新开一个对话。\n\n还是没动静，对一遍：\n\n- 会话要在本机运行（\`~/.gemini/antigravity/brain/\` 下有记录）。\n- 确认 \`~/.gemini/config/plugins/anti-office/hooks/hooks.json\` 已就绪，也可以在下方点击“装上”自动安装。\n- 本机如果设了代理环境变量，请把 \`127.0.0.1\` 加进 \`NO_PROXY\`。`;
  function page() {
    const at = `\`${(mod?.at ?? '').replace(/^[a-z]:\\Users\\[^\\]+|^\/(?:Users|home)\/[^/]+/i, '~')}\``, off = zh`- **不想要了**：删掉这个文件夹就行，${at}`, busy = !!doing, st = mod?.state;
    if (bad) return { md: zh`## 没放进去\n多半是那个文件夹正被别的程序占着，等一下再点一次。\n\n自己动手也一样：把项目里的 \`anti-office-plugin\` 文件夹，放到 ${at.replace(/\/anti-office`$/, '`')}。`, acts: [['put', zh`再试一次`, 'hot'], ['go', mod?.state === 'old' ? zh`先不换` : zh`先不装`]], busy };
    if (here?.up && st === 'ok' && !here.mail) return { md: zh`## ${put ? zh`换好了` : zh`这个会话还在用旧的`}\n正看着的这个会话，新开一个对话即可使用最新版本。\n\n${SEE}${off}`, acts: [['show', zh`打开所在位置`]] };
    if (here?.up && st === 'ok' && fresh) return { md: zh`## 换好了\n新开的会话会自动使用新版插件。\n\n${SEE}${off}`, acts: [['show', zh`打开所在位置`]] };
    if (here?.up && st !== 'old') return { md: zh`## 接上了\n新开的会话会自己连上来。按 \`Tab\` 看都有哪些，点一下就换过去。\n\n${SEE}${st === 'ok' ? off : ''}`, acts: st === 'ok' && [['show', zh`打开所在位置`]] };
    if (st === 'none') return { md: zh`## 还差一步：把小模组装进 Antigravity\n小模组是 Antigravity 里的一个插件（hooks + skill）。装上以后，你的会话会把正在发生的事实时送到这边来，她就跟着动了。\n\n${SEE}${off}${mod.claude ? '' : zh`\n\n还没检测到 \`~/.gemini\` 目录。先运行一次 Antigravity，再来装这个。`}`, acts: [['put', zh`装上`, 'hot'], ['go', zh`先不装`]], busy };
    if (st === 'old') return { md: zh`## 小模组有新的一版\n现在装着的是旧的。换上以后，新开的会话用新的。\n\n${SEE}${off}`, acts: [['put', zh`换上`, 'hot'], ['go', zh`先不换`]], busy };
    if (st === 'other') return { md: zh`## 装不了：那里已经有一个同名的文件夹\n${at} 里面不是 ${NAME} 的小模组，没敢动它。看看是什么，挪开以后再来装。`, acts: [['show', zh`打开所在位置`], ['go', zh`先不装`]] };
    if (st === 'gone') return { md: zh`## 文件不全\n旁边少了 \`anti-office-plugin\` 文件夹。请检查项目目录是否完整。` };
    return { md: `## ${put ? zh`装好了，去 Antigravity 里开一个新会话` : zh`还没有会话连上来`}\n${TRY}` };
  }
  const turnTo = () => { ui('hold'); ui('makeWay'); return ui('menu', true, 'link'); };      // 从通知上点过来：开着的窗口先收起，答到一半的题先放着
  const LINK = {
    get need() { return !here?.up || (mod?.state === 'old' && !later()); }, page, look: () => look().then(() => ui('linked')), shut: () => { bad = false; if (!doing && (!here?.up || mod?.state === 'old')) later(true); ui('clearToasts', NEW); wants(); },
    async act(k) { if (k === 'show') return post('/mod?do=show'); if (doing) return; doing = k; const was = mod?.state; ui('linked'); const ok = await look('put'); doing = ''; bad = !ok; put = ok && mod.state === 'ok'; fresh = put && (fresh || was === 'old'); if (put) ui('clearToasts', NEW); if (!ui('linked') && bad) ui('toast', { title: zh`小模组没放进去`, text: zh`点这里再试一次`, level: 'fail', safe: true, mine: true, act: turnTo }); },      // 没等结果就关了这一页的，也得知道没放成
  };
  // 还没有人连上来时，顶上那条写什么
  const wants = () => { if (!on || here) return; const st = mod?.state; if (st && st !== 'ok') ui('banner', st === 'old' ? NEW : zh`小模组还没装，她还动不了`, ['Esc', st === 'old' ? zh.of('old')`看怎么装` : zh`看怎么装`]); else if (told || put) ui('banner', zh`还没有会话连上来。在 Antigravity 里新开一个对话，说句话就有了`, ['Esc', zh`看别的原因`]); };

  // ---- 收 ----
  async function listen() {
    for (;;) {
      const ac = new AbortController();
      let timer = null;
      const armTimeout = () => { clearTimeout(timer); timer = setTimeout(() => ac.abort(), FEED_IDLE); };
      try {
        armTimeout();
        const res = await fetch('/feed', { signal: ac.signal });
        if (!res.ok || !res.body) throw new Error(String(res.status || 'nobody'));
        lost(false);
        const from = res.body.pipeThrough(new TextDecoderStream()).getReader(); let rest = '';
        for (;;) {
          armTimeout();
          const { done, value } = await from.read();
          if (value) { const l = (rest + value).split('\n'); rest = l.pop(); for (const s of l) if (s) line(s); }
          if (done) { if (rest) line(rest); break; }
        }
      } catch { /* 断了，歇一下再连 */ } finally {
        clearTimeout(timer);
      }
      lost(true); await nap(1500);
    }
  }
  function line(s) {
    const i = s.indexOf('\t'), id = s.slice(0, i); let r; try { const raw = s.slice(i + 1); if (!raw) return; r = JSON.parse(raw); if (EN && r && typeof r === 'object' && r.e !== 'step.piece') relabelNode(r); } catch { return; }      // 一片片来的字先不换记号：下一片从第几个字接，是照原样数的
    try { if (id) hear(room(id), r, s.length); else if (r.off) gone(r.off, r.why, r.replacedBy); else if (r.board) bus.emit('board:update', r.board); } catch (e) { W.note('实时', e); }
  }
  const room = id => { let m = rooms.get(id); if (!m) rooms.set(id, m = { id, provider: 'antigravity', providerLabel: 'Antigravity', providerShort: 'AG', accent: '#FC8416', floor: 2, canReply: true, title: '', first: '', root: '', rows: [], size: 0, text: new Map(), tr: null, state: 'idle', rest: 'idle', crew: new Set(), up: true, whole: false, seen: new Set(), looked: 0, lastAt: Date.now(), lastNote: '', ...marks.get(id) }); return m; };
  const shut = m => { if (m.over) marks.delete(m.id); else marks.set(m.id, { met: m.met, seen: m.seen, looked: m.looked }); rooms.delete(m.id); };
  function hear(m, r, n) {
    const d = r.d ?? {}; m.lastAt = r.t || Date.now(); if (r.e === 'past') return d.on ? begin(m, d) : filled(m); if (r.e === 'session.title') { m.title = d.title; return names(); }
    if (r.e === 'session.model') { m.model = d.model || ''; if (m === here) W.setSessionModel?.(m.model); return names(); }
    if (r.e === 'step.close' && !d.agentId) m.rows = m.rows.filter(x => x.e !== 'step.piece');      // 这一步写完了，完整的那份就在这一笔里，零碎的不用留
    if (r.e === 'turn.complete') for (const it of [...sent.values()]) if (it.session === m.id && it.got) sent.delete(it.id);
    if (/^mail\./.test(r.e)) echo(r.e, d); m.rows.push(r); if (r.e !== 'step.piece' && (m.size += n) > FULL) { m.rows = []; m.size = 0; m.whole = false; }
    if (!m.tr) return; if (m === here) news++; feed(m, r);
  }
  // 整份"现在的样子"：头一次接上、断过又连上、我们自己去要的，都是这样来。收齐了再摆
  function begin(m, d) {
    Object.assign(m, {
      rows: [], size: 0, tr: null, whole: true, up: true, over: false,
      root: d.root || m.root, repo: d.repo ?? m.repo, title: d.title || m.title, model: d.model || m.model || '',
      provider: d.provider || m.provider || 'antigravity',
      providerLabel: d.providerLabel || m.providerLabel || 'Antigravity',
      providerShort: d.providerShort || m.providerShort || 'AG',
      accent: d.accent || m.accent || '#FC8416',
      floor: Number.isFinite(d.floor) ? d.floor : (m.floor || 2),
      canReply: d.mail ?? m.canReply ?? true,
      terminalResume: d.terminalResume ?? m.terminalResume,
      now: d.state, grew: m.met && !m.mail && !!d.mail, mail: !!(d.mail ?? true),
    });
  }
  function filled(m) {
    meet(m); if (here && m !== here && here.over && here.root === m.root && !m.met && !here.app && !m.app) { m.after = here; dir().inherit(here.id, m.id); }      // 正看着的那个关掉了、同一个文件夹又开了一个（在终端里清空重来）：当它是接着的。早就开着的不算。客户端里的不靠文件夹猜，认是不是同一行
    if (m.now) m.rows.push({ t: Date.now(), e: 'session.state', d: { status: m.now } }); if (!m.met) m.looked = Date.now();
    if (W.embed && W.embedSession) {
      if (on && m.id === W.embedSession) show(m);
      else if (on && m === want) show(m);
      return;
    }
    if (on && (!here || m === here)) show(m); else { build(m); if (on && m === want) head(m); } names();
  }
  function gone(id, why, replacedBy) {
    const m = rooms.get(id);
    if (!m && !replacedBy) return;
    if (replacedBy) {
      shelf = shelf.filter(x => x.id !== id);
      poke();
      if (want?.id === id || going?.id === id || (here?.id === id && !want && !going && !called)) {
        want = room(replacedBy);
        if (going?.id === id) going = null;
      }
    }
    if (m) {
      m.up = false;
      m.over = why === 'end';
      if (m === here) cut();
      else {
        shut(m);
        if (m.over) ui('tidy', id);
      }
    }
    for (const it of [...sent.values()]) {
      if (it.session !== id) continue;
      if (replacedBy) { it.session = replacedBy; continue; }
      undo(it, zh`这个会话在客户端里关掉了`);
    }
    names();
  }
  // ---- 会话单子：小模组只活在跑着的会话里。没在跑的、谁是谁开出来的，从小程序那儿拿（它看客户端自己存的单子）。拿不到就只列跑着的 ----
  // 一行认的是 app，客户端自己的编号，从头到尾不变。id 是 Claude Code 的会话编号：清空重来会换一个，换的当中是空的
  // called：点了一个没在跑的，等客户端把它叫起来，真过去了才算完。calls：第几回点的，点两次、点了又点别的，只认最后一回。going：正换着、还在半路的。parked：该过去了，你开着窗口，说过一声的那个。seat：每一行上回接上来的是哪个会话编号
  let shelf = [], called = null, calls = 0, slow = false, going = null, parked = null; const seat = new Map();
  let poke = () => {};                                                         // 不等那五秒，马上再看一眼单子
  async function browse() { for (;;) { const r = await fetch("/sessions").catch(() => null); if (r?.status === 404) return; const l = r?.ok ? await r.json().catch(() => null) : null; if (l && JSON.stringify(l) !== JSON.stringify(shelf)) { shelf = l; names(); } await Promise.race([nap(5000), new Promise(go => { poke = go; })]); } }
  // 刚开的会话，客户端要过一会儿才存进单子。这当中先不摆上牌：不知道是谁开出来的，摆了过两秒又要挪。看着的那个不等；一直没有的（终端里开的）过了 HOLD 也摆
  const HOLD = 6000, cardOf = m => shelf.find(x => x.id && x.id === m.id) ?? shelf.find(x => x.app === m.app);
  function meet(m) {
    const x = cardOf(m); if (x) m.app = x.app; if (x || m.born) return; m.born = Date.now();
    for (const ms of [400, 1500, 3000]) nap(ms).then(() => poke()); nap(HOLD + 50).then(names);
  }
  // 自己过去看谁：你点过、在等它起来的；没点过，或者等了一分钟还没来（slow），就是正看着的那一行停了以后又起来的那个（清空重来会换编号）。每次现算，它中途停了、又换了编号，都对得上
  function due() {
    const up = [...rooms.values()].filter(m => m !== here && m.whole && m.tr), at = a => (a ? up.find(m => m.row?.app === a) : undefined);
    return at(called) ?? ((called && !slow) || !here || here.up ? undefined : here.app ? at(here.app) : up.find(m => m.after === here));
  }
  // 换过去。坐电梯上/下对应楼层，不重演
  function head(m) {
    going = m;
    const fromFloor = here?.floor ?? W.sessionFloor ?? 2;
    const toFloor = m.floor ?? cardOf(m)?.floor ?? 2;
    const meta = { fromFloor, floor: toFloor, providerLabel: m.providerLabel || cardOf(m)?.providerLabel || 'Office', providerShort: m.providerShort || cardOf(m)?.providerShort || 'AG', accent: m.accent || cardOf(m)?.accent || '#FC8416' };
    W.mods.room?.travelLift?.(fromFloor, toFloor, meta);
    swap(() => { if (going !== m) return; going = null; const r = rooms.get(m.id); if (r?.whole && r.tr) show(r); else names(); }, meta);
  }
  // 你开着说话的窗口、正答着题的时候先不换：框一换，正打着的字、正说着的话就没地方落。先说一声，等你收起来再过去
  const typing = () => !!(W.mods.ui?.talking || W.mods.ui?.asking);
  function follow() {
    const m = due(); if (!m) { parked = null; return; } if (going) return; if (!typing()) return head(m);
    if (parked !== m) { parked = m; ui('toast', { title: zh`"${nameOf(m)}"连上了`, text: zh`你收起这个窗口，就过去看它`, over: zh`正在客户端里打开`, sec: 8, act: () => go(m.id) }); }
  }
  function call(x) {
    const my = ++calls, mine = () => my === calls && called === x.app; called = x.app; slow = false;
    // 一分钟没来，说一声怎么办；你在那边打字要一会儿，再等到五分钟。再往后才来的，不拉你过去了。已经来了、在等你收起窗口的，不算没来
    const late = n => nap(60000).then(() => { if (!mine()) return; if (at(x.app)) return late(n); slow = true; if (n === 1) ui('toast', { title: zh`它还没连上`, text: zh`去客户端里跟它说句话。还不行，就在那边输入 /reload-plugins`, safe: true, sec: 8 }); if (n < 5) late(n + 1); else called = null; names(); }); late(1);
    const at = a => [...rooms.values()].some(m => m !== here && m.tr && m.row?.app === a);
    post(`/visit?s=${encodeURIComponent(x.app)}`).then(r => { if (!r.ok) throw 0; ui('toast', { title: zh`正在客户端里打开`, text: zh`一连上，这边就过去`, safe: true, sec: 8 }); }).catch(() => { if (mine()) called = null; sorry(zh`没能叫客户端打开它`, zh`去客户端里点它`); });
  }
  const APART = zh`和小程序断开了。一直连不回来，就关掉这个窗口，再打开一次`;
  const cut = () => dir().push({ t: 'link', on: false, ...(!link ? { say: APART } : here.over && { say: zh`这个会话在客户端里关掉了`, word: zh`会话已关闭` }) });
  function lost(v) { if (link === !v) return; link = !v; if (on && v) here ? cut() : ui('banner', APART); if (on && !v && !here) told = false; if (on && !v && here && !here.up) { cut(); names(); } }      // 连回来以后，小模组会重送一份，到时候自然就接上了。正看着的早就停了的没人送，话要自己改回来

  // ---- 译 ----
  function feed(m, r) {
    const d = r.d ?? {}; at = r.t; if (r.e === 'history') return old(m, r, m.tr.past(d.rows ?? [], d)); if (/^step\.(open|again)$/.test(r.e) && !d.agentId) m.text.clear();
    if (r.e === 'step.piece') { const was = m.text.get(d.at) ?? ''; if (d.from > was.length) return; const so = was.slice(0, d.from) + d.add; m.text.set(d.at, so); r = { ...r, d: { ...d, so: relabel(so) } }; }      // 中间漏了一片：不瞎接，等这一步写完，整份就来了
    m.tr.take(r);
  }
  // 装上之前的旧记录。停在她说完的那段话上，她现在又闲着、或者你后来又开了口：那段就是上一轮的总结，照做完了摆
  function old(m, r, rows) {
    const end = rows[rows.length - 1], over = end?.who === 'claude' && (m.now === 'idle' || m.rows.some(x => x.e === 'prompt.submit' && !x.d.duringTurn));
    const tail = rows.findLast(x => x.who !== 'files' && !/^(bg|mail|tick|compact)$/.test(x.kind ?? '')), half = m.now === 'idle' && !over && !rows.shut && !!tail && tail.who !== 'claude';      // half：客户端关掉、崩了、你按了停，她那一轮没做完
    route(m, { t: 'history', rows: over ? rows.slice(0, -1) : rows, early: !!r.d.isShort, half }); if (over) m.tr.take({ t: r.t, e: 'turn.complete', d: { reason: 'answer', answer: end.text } });
  }
  // 忙闲：主线停下了、小助手还在跑，也算忙，和导演一个算法
  const settle = m => { m.state = m.crew.size && (m.rest === 'idle' || m.rest === 'new') ? 'busy' : m.rest; };
  function route(m, e) {
    if (e.t === 'stop' && m.mine) route(m, { t: 'goods', files: m.mine });      // 刚接上，她那一轮已经停下了：前面写成的也算你看过
    if ((e.t === 'done' || e.t === 'goods') && m === here) saw(m);             // 台上的要换一批了：先记下哪些你看过，才不会又变成新的
    if (!m.first && (e.t === 'task' || e.t === 'history')) m.first = clip(unquote(e.text ?? e.rows?.find(x => x.who === 'you')?.text), chars(18)); if (e.t === 'done' || e.t === 'goods') e = harvest(m, e); if (e.t === 'agent' && e.state && e.state !== 'step') m.crew[e.state === 'spawn' ? 'add' : 'delete'](e.id); const was = m.state, halt = /^(stop|fail|out)$/.test(m.rest) && e.t === 'say';      // halt：已经停了，补来的半句话不算又忙起来
    if (e.t === 'meter' && e.state === 'ok' && m.rest === 'out') m.rest = 'idle'; m.rest = NEED.has(e.t) ? 'wait' : !halt && (BUSY.has(e.t) || (e.t === 'tool' && e.at === 'start')) ? 'busy' : e.t === 'stop' ? { interrupt: 'stop', limit: 'out' }[e.why] ?? 'fail' : e.t === 'done' ? (!e.seen || e.files.some(f => f.fresh !== false) ? 'new' : 'idle') : m.rest; settle(m);
    if (e.t === 'task') m.lastNote = clip(unquote(e.text ?? ''), 80);
    else if (e.t === 'tool' && e.at === 'start') m.lastNote = clip(e.doing || e.name || e.path || '', 80);
    else if (e.t === 'ask') m.lastNote = clip(e.questions?.[0]?.question || zh`等待回答`, 80);
    else if (e.t === 'permit') m.lastNote = clip(e.what || e.tool || zh`等待批准`, 80);
    else if (e.t === 'done') m.lastNote = clip((e.recap ?? []).join(' ') || zh`已完成`, 80);
    else if (e.t === 'stop') m.lastNote = clip(e.reason || zh`已停止`, 80);
    if (m === here) return dir().push(e);
    if (past || m.state === was) return;
    names();
    if (m.state === 'wait' || m.state === 'fail' || (m.state === 'new' && was === 'busy')) {
      bus.emit('phone:notify', {
        id: m.id,
        floor: m.floor ?? 2,
        provider: m.provider,
        providerLabel: m.providerLabel,
        providerShort: m.providerShort,
        accent: m.accent,
        title: nameOf(m),
        state: m.state,
        text: m.lastNote || (m.state === 'wait' ? zh`等待回答` : m.state === 'fail' ? zh`出错` : zh`已完成`),
        canReply: m.canReply !== false,
        at: Date.now(),
      });
    }
    if (m.state === 'wait') ui('toast', { title: `${m.floor ? m.floor + '. OG · ' : ''}${nameOf(m)}`, text: zh`在手机上回复，或按 G 乘电梯过去`, key: 'G', sec: 8, act: () => go(m.id) });
  }
  // 输出内容认的是"哪个文件、哪一次写的"。刚接上就有的，都算你看过；她手上这一轮写的不算，还没做完呢。你看着的时候、你不在的时候写成的，才是新的
  function harvest(m, e) {
    const files = (e.files ?? []).map(x => { const f = { ...x, id: `${x.at} ${x.path}` }; if (!m.met && (e.t === 'done' || !f.fresh)) m.seen.add(f.id); return { ...f, fresh: !seen(m, f) }; }); if (!m.met && e.t === 'goods') m.mine = files.map(f => ({ ...f, fresh: false })); return e.t === 'done' ? { ...e, files, seen: past && at <= m.looked } : { ...e, files };
  }
  // 客户端重开过，几点就不知道了（记成 0 或 1），只能认文件：看过就算看过。所以又写了新的一版，早那几版的"看过"要划掉，重开以后才不会算到新的头上
  function seen(m, f) {
    const same = [...m.seen].filter(id => id.slice(id.indexOf(' ') + 1).toLowerCase() === f.path.toLowerCase()); if (!(f.at > 1)) return same.length > 0;
    if (m.seen.has(f.id)) return true; for (const id of same) if (parseInt(id) < f.at) m.seen.delete(id); return false;      // 只划更早的：切走再切回来，会从头再过一遍，旧的那版先到
  }
  // 早写完的步子只剩完整的那一笔，排在工具后面。她动手之前先说的那句，摆回工具前面去
  function inOrder(rows) {
    const spot = new Map(), said = new Map(); rows.forEach((r, i) => { if (r.e === 'step.tool' && !r.d.agentId) spot.set(r.d.id, i); });
    for (const { e, d } of rows) if (e === 'step.close' && !d.agentId) (d.blocks ?? []).forEach((b, i, l) => { const to = b.text && spot.get(l[i + 1]?.id); if (to != null && to !== '') said.set(to, { t: rows[to].t, e: 'step.piece', d: { turnId: d.turnId, at: b.at, kind: b.kind, id: null, from: 0, add: b.text } }); });
    return rows.flatMap((r, i) => (said.has(i) ? [said.get(i), r] : [r]));
  }
  const build = m => { const was = past; past = true; m.text = new Map(); m.crew.clear(); m.rest = 'idle'; m.tr = translator(e => route(m, e), { root: m.root, repo: m.repo, busy: m.now === 'busy', ...Object.fromEntries(['pic', 'media'].map(k => [k, (f, at) => `/${k}?p=${encodeURIComponent(f)}${at ? '&t=' + at : ''}`])) }); for (const r of inOrder(m.rows)) { m.before?.(r); feed(m, r); } past = was; m.met = true; m.mine = null; };

  // ---- 演 ----
  const folder = m => String(m.root).split(/[\\/]/).pop() || zh`会话`, nameOf = m => (cardOf(m) ?? m.row)?.title || m.title || folder(m) + (m.first && [...rooms.values()].some(x => x !== m && !x.title && x.root === m.root) ? ` · ${m.first}` : '');      // 客户端没给标题，就写项目文件夹的名字；同一个文件夹开着好几个，再带上你说的头一句
  // 正看着的那个停了：画面还留着给你看，牌子上照实写"未连接"，点一下也能叫起来
  const asleep = m => m === here && !m.up && link && !!cardOf(m);
  // 先后照客户端那份单子：最近开始或做完过一轮的在上。跑着的、没在跑的混在一起排，谁起来了、谁停了，位置和上下级都不动
  function names() {
    if (!on) return; const now = Date.now(), live = [...rooms.values()].filter(m => m.tr || m === here), cards = shelf.filter(x => !x.hide), away = shelf.filter(x => x.hide), ids = new Map(), by = new Map(), rest = [], loose = [];      // away：归档了的、侧聊。客户端的侧边栏不摆，这边也不摆
    for (const x of [...cards, ...away]) if (x.id && !ids.has(x.id)) ids.set(x.id, x);
    // by：哪一行是哪个跑着的。先认会话编号，再认它以前是哪一行。都对不上的进 loose，摆最上面；原来在单子里、后来没了的是刚归档，不摆
    const bind = (x, m) => { by.set(x.app, m); m.row = x; const o = seat.get(x.app); if (o === m.id) return; seat.set(x.app, m.id); if (!o) return; dir().inherit(o, m.id); if (o !== here?.id) ui('tidy', o); };      // 这一行换了编号（清空重来）：写给旧编号的字跟着过去，答到一半的还给你。正看着的那个等真换过去再还，见 show
    for (const m of live) { const x = ids.get(m.id); m.row = null; if (!x) { rest.push(m); continue; } m.app = x.app; if (!x.hide) bind(x, m); else if (m === here) loose.push(m); }
    for (const m of rest) {
      if (m === here && by.has(m.app)) continue;                                 // 换了编号，新的已经接上来了
      const x = cards.find(x => !by.has(x.app) && x.app === m.app);
      if (x) bind(x, m); else if (m === here || (!m.app && (!shelf.length || now - (m.born ?? now) >= HOLD))) loose.push(m);
    }
    const at = new Map(cards.map(x => [x.app, x])), hid = new Map(away.map(x => [x.app, x])), key = x => by.get(x.app)?.id ?? (ids.get(x.id) === x ? x.id : x.app);
    const up = x => { let a = x.from; for (let n = 0; n < 20 && hid.has(a); n++) a = hid.get(a).from; const p = at.get(a); return p && p !== x ? key(p) : undefined; };      // 上级归档了，就往上找还在的那个
    const next = due(), row = (m, x) => { const off = !m || asleep(m), prov = m?.provider || x?.provider || 'antigravity', pLabel = m?.providerLabel || x?.providerLabel || 'Antigravity', pShort = m?.providerShort || x?.providerShort || 'AG', accent = m?.accent || x?.accent || '#FC8416', floor = m?.floor ?? x?.floor ?? 2; return { id: x ? key(x) : m.id, title: x?.title || (m ? nameOf(m) : folder(x)), state: off ? 'idle' : m.state, here: !!m && (m === here || (!!x && m === next && x.app === here?.app)), provider: prov, providerLabel: pLabel, providerShort: pShort, accent, floor, model: m?.model || x?.model || '', root: m?.root || x?.root || '', canReply: m?.canReply ?? x?.canReply ?? true, terminalResume: x?.terminalResume ?? m?.terminalResume, lastNote: m?.lastNote || '', lastAt: m?.lastAt || x?.lastTimestamp || 0, ...(off && { say: zh`未连接`, off }), parent: x && up(x) }; };
    const list = [...loose.map(m => row(m)), ...cards.filter(x => !loose.some(m => m.id === x.id)).map(x => row(by.get(x.app), x))];
    if (here) dir().push({ t: 'session', id: here.id, title: nameOf(here), name: folder(here) }); dir().push({ t: 'sessions', list });
    bus.emit('phone:sync', { sessions: list, hereId: here?.id ?? null });
    follow();
  }
  // 你眼睛离开这间：记下哪些输出内容看过了、你是几点走的
  const saw = m => { for (const f of dir().S.files) if (f.fresh === false) m.seen.add(f.id); };
  function part(m) { m.looked = glance; saw(m); if (m.rest === 'new' || m.rest === 'idle') m.rest = dir().unread ? 'new' : 'idle'; settle(m); }
  // 摆成这个会话现在的样子：之前的事一口气记进来，不重演。每件事当时是几点，世界时间就往回拨到几点，用了多久才算得对
  function show(m) {
    const d = dir(), T = W.t, now = Date.now(), same = m === here, dead = !same && here && !here.up && (here.over || (seat.get(here.app) ?? here.id) !== here.id) ? here.id : null, anew = !here && (told || put); ui('linked', mod?.state !== 'old'); if (here) part(here); if (!same) { came = here?.up ? here.id : null; if (here && !here.up) shut(here); ui('clearToasts'); } here = m; want = null; if (m.app && m.app === called) called = null;
    const xMeta = cardOf(m);
    const floorNum = m.floor ?? xMeta?.floor ?? 2;
    const provInfo = { provider: m.provider || xMeta?.provider || 'antigravity', providerLabel: m.providerLabel || xMeta?.providerLabel || 'Antigravity', providerShort: m.providerShort || xMeta?.providerShort || 'AG', accent: m.accent || xMeta?.accent || '#FC8416', floor: floorNum, model: m.model || xMeta?.model || '', root: m.root || xMeta?.root || '' };
    W.setSessionContext?.(provInfo);
    W.mods.room?.setFloor?.(floorNum, provInfo);
    W.mods.city?.setFloor?.(floorNum);
    d.reset({ swap: true, again: same, anew: m.id }); d.push({ t: 'link', on: true }); W.now = () => new Date(past ? at : Date.now());
    m.before = r => { W.t = T - Math.max(0, now - r.t) / 1000; }; d.join(() => { try { build(m); } finally { W.t = T; m.before = null; } for (const it of sent.values()) if (it.kind === 'answer' && d.S.ask?.id === it.ask) d.S.ask.sent = true; }); names(); sync(); if (dead) ui('tidy', dead); woke(); if (!m.up || !link) cut(); else if (anew) ui('toast', { title: zh`接上了`, text: nameOf(m), level: 'done' });      // sent：答案还在路上的，别又当成没答
    ui('demoNote', m.mail ? zh`实时` : zh`实时 · 只能看`); if (m.grew) { m.grew = false; ui('toast', { title: zh`现在能说话、答题了`, text: zh`走到她跟前按 E`, level: 'done', safe: true, sec: 8, see: 5 }); } if (!m.mail && !m.warned) first?.then(() => { if (here !== m || m.warned || mod?.state === 'old') return; m.warned = true; ui('toast', { title: zh`这个会话只能看`, text: mod?.state === 'ok' ? zh`它用的还是旧的小模组。过半分钟左右会自己换成新的；一直没换，就新开一个会话` : zh`它用的还是旧的小模组。新开一个会话，就能在这儿说话、答题`, safe: true, sec: 8 }); });
  }
  const sync = () => { base = [Date.now(), W.t]; glance = base[0]; news = 0; };
  const again = m => { want = m; post(`/again?s=${encodeURIComponent(m.id)}`).catch(() => {}); };
  function go(id) {
    const m = rooms.get(id);
    const x = shelf.find(s => s.id === id || s.app === id);
    called = null;
    if (m === here) return;
    if (m?.whole && m.tr) return head(m);
    if (m) {
      again(m);
      ui('toast', { title: zh`正在接过来…`, safe: true, sec: 3 });
      return;
    }
    if (x) {
      const target = room(x.id);
      Object.assign(target, {
        provider: x.provider || 'antigravity',
        providerLabel: x.providerLabel || 'Antigravity',
        providerShort: x.providerShort || 'AG',
        accent: x.accent || '#FC8416',
        floor: x.floor ?? 2,
        title: x.title || target.title,
        model: x.model || '',
        root: x.root || '',
        canReply: x.canReply !== false,
      });
      want = target;
      again(target);
      ui('toast', { title: `${target.floor}. OG · ${target.providerLabel}`, text: zh`正在接过来…`, safe: true, sec: 3 });
    }
  }
  const visitApp = id => post(`/visit?s=${encodeURIComponent(id)}`).catch(() => {});

  // ---- 往客户端送：你答的题、说的话。一封信一个编号，那边回了话才算数。没送成的，字还给你，题再摆出来；说不准的就说说不准 ----
  const sent = new Map(); let serial = 0;                                      // 送出去、还没回音的
  async function tell(session, letter) {
    const id = Date.now().toString(36) + (++serial).toString(36), it = { id, session, ...letter }; sent.set(id, it); nap(SLOW).then(() => { if (sent.has(id) && !it.got) tip(it, zh`正在送过去…`, '', { sec: 7 }); });
    const r = await post(`/tell?s=${encodeURIComponent(session)}`, JSON.stringify({ id, ...letter })).then(r => (r.ok ? r.json() : null)).catch(() => null); if (!r?.took) return undo(it, zh`客户端那边没接，等一下再试一次`);
    await nap(ECHO); if (!it.got) undo(it, zh`没等到回音，去客户端看一眼`, true);
  }
  const tip = (it, title, text, more) => { const m = here?.id !== it.session && rooms.get(it.session); ui('toast', { title, text: [m && nameOf(m), text].filter(Boolean).join(zh`：`), safe: 'title', over: zh`正在送过去…`, ...more }); };      // 已经换去别的会话的，带上是哪一个
  function undo(it, why, unsure) {
    if (!sent.delete(it.id)) return; const say = it.kind === 'say', mine = here?.id === it.session, title = unsure ? zh`不确定送到没有` : say ? zh`这句没送到` : zh`答案没送到`;
    if (say) dir().giveBack(it.session, it.text); else { ui('undone', it.session, it.ask); if (!rooms.has(it.session)) ui('tidy', it.session); } if (mine) dir().push(say ? { t: 'aside', id: it.id, text: it.text, state: 'refused', title, why, unsure } : { t: 'askBack', id: it.ask }); if (!say || !mine) tip(it, title, why, { level: 'fail' });
  }
  // 小模组回话了。没进去的，字在这里还你：手上这份是原话，那边送回来的裁短过、遮过钥匙。怎么说，你正看着的那个会话归 translate.js；已经换走的、正在重送整份的，在这里说一声
  function echo(e, d) {
    const it = sent.get(d.id), say = it?.kind === 'say', mine = here?.id === it?.session; if (!it) return; ui('clearToasts', zh`正在送过去…`);
    if (e === 'mail.got') {
      it.got = true;
      if (!d.isBusy) nap(QUIET).then(() => { if (sent.has(it.id)) tip(it, zh`话交过去了，客户端还没动静`, zh`去客户端看一眼`, { sec: 8 }); });
      nap(STALL).then(() => { if (sent.has(it.id)) undo(it, zh`没等到回音，去客户端看一眼`, true); });
      return;
    }
    if (!say && d.state === 'no') return undo(it, zh`那边没看懂，再答一次`); if (!say && d.state === 'late' && mine && dir().S.ask?.id === it.ask) return undo(it, zh`这道题要去客户端里答`); sent.delete(d.id); if (!say || d.state === 'in') return;      // late：别处先答了，那边会来说
    if (d.state === 'no') dir().giveBack(it.session, it.text); if (!mine || !here.tr) tip(it, ...dir().unsent(d.state === 'box', d.why === 'command'), d.state === 'box' ? { sec: 12, see: 5 } : { level: 'fail' });
  }

  // ---- 没说完的字，让小程序替你拿着（只在它的内存里）：窗口万一崩了、刷新了、换了布景，回来还在那个会话，接着写 ----
  // at：你看着哪个会话；say：每个会话没说出去的；own：答题自己写到一半的
  let held = null, kept = null, keepAt = 0, last = null, fell = false;          // kept：存过去的那份；上回的还没取回来，先空着不存，免得把它盖掉。last：上回看着的那个会话；fell：窗口刚才崩过，等会话接上来了再跟你说，不然一接上就被清掉了
  const mine = () => JSON.stringify({ at: here?.id, say: dir().words(), own: ui('half') });
  const keep = now => { if (kept == null || (!now && Date.now() - keepAt < 1000)) return; keepAt = Date.now(); const l = mine(); if (l !== kept) post('/keep', kept = l).catch(() => {}); };
  const back = k => { const { say = [], own = [] } = k?.kept ?? {}; for (const [id, text] of say) dir().giveBack(id, text); ui('regain', own); if (here) ui('tidy', here.id, dir().S.ask); fell = !!k?.fell; kept = ''; woke(); nap(15000).then(() => { for (const x of ui('half')) if (!rooms.has(x.ses)) ui('tidy', x.ses); }); };      // 过一会儿还没接上来的，那个会话多半已经关了：替它写的字给一条通知
  const woke = () => { if (!fell || !here) return; fell = false; ui('toast', { title: zh`窗口刚才崩了，又替你打开了`, text: dir().words().some(x => x[0] === here.id) || ui('half').some(x => x.ses === here.id) ? zh`没说完的字还在，走到她跟前接着写` : '', safe: true, sec: 12, see: 6 }); };

  // ---- 输出内容文件：真的在你电脑上 ----
  // 界面上的 path 是给人看的：个人文件夹写成了 ~。真要去硬盘上找，用原来那个文件夹（dir）加名字
  const joinPath = (a, b) => (/^[a-z]:/i.test(a) ? `${a}\\${b}`.replace(/\//g, '\\') : `${a}/${b}`.replace(/\/+/g, '/'));
  const full = f => { const at = f.dir ? `${f.dir}/${f.name}` : f.path; return /^[a-z]:|[\\/]/i.test(at) ? (/^[a-z]:/i.test(at) ? at.replace(/\//g, '\\') : at) : joinPath(here?.root ?? '', at); }, sorry = (title, text) => ui('toast', { title, text, safe: true, level: 'fail' });
  const TEXT = /^[^.].*\.(md|mdx|markdown|txt|log|csv|tsv|rst|tex|json|jsonl|xml|ya?ml|toml|ini|html?|css|scss|tsx?|jsx|vue|svelte|c|h|cc|cpp|hpp|cs|java|kt|go|rs|rb|php|swift|lua|sql|mjs|cjs|py|sh)$/i;
  // 是什么编码：开头有记号的照记号，像 UTF-8 的就是，都不是的当简体中文 Windows 的老编码。stream：截断的地方可能是半个字，不算错
  const words = b => { const u = new Uint8Array(b, 0, Math.min(2, b.byteLength)), k = u[0] * 256 + u[1]; if (k === 0xFFFE) return new TextDecoder('utf-16le').decode(b); if (k === 0xFEFF) return new TextDecoder('utf-16be').decode(b); try { return new TextDecoder('utf-8', { fatal: true }).decode(b, { stream: true }); } catch { return new TextDecoder('gb18030').decode(b); } };
  const WATCH = {
    link: LINK, warm: false,                                                   // warm：开门前正在彩排，照能说话的样子画
    get deaf() { return this.warm || here?.mail ? '' : here ? zh`小模组是旧的，这个会话只能看` : zh`还没有会话连上来`; },      // 说话、答题现在行不行：不行的话，为什么
    reads: f => TEXT.test(f.name),
    // 话里插着的图上哪儿取：支持 macOS/Linux POSIX 路径和 Windows 路径
    pic: (to, dir) => { const PIC = /\.(png|jpe?g|gif|webp|bmp)$/i; let at = to.replace(/^file:\/\/\//i, match => (to.slice(8, 10).match(/^[a-z]:/i) ? '' : '/')).replace(/^\/([a-z])\//i, '$1:/'); if (!PIC.test(at)) at = at.replace(/(\.(?:png|jpe?g|gif|webp|bmp))[?#][^\\/]*$/i, '$1'); return /^(?:[a-z][a-z0-9+.-]+:|\/\/|\\\\)/i.test(at) || !PIC.test(at) || !here ? null : `/pic?p=${encodeURIComponent(/^[a-z]:/i.test(at) ? at.replace(/\//g, '\\') : at.startsWith('/') ? at : joinPath(dir ?? here.root, at))}`; },
    // 从硬盘上现读，和客户端一样：看到的是它现在的样子，她写完又改过、用命令改过都算
    async see(f, still) {
      const r = await fetch(`/read?p=${encodeURIComponent(full(f))}`).catch(() => null), b = r?.ok && await r.arrayBuffer().catch(() => null), had = r && !r.ok && r.status !== 410 && f.text; if (!still()) return; if (r?.status === 410) return sorry(zh`没找到这个文件`, zh`可能已经挪走或者改名了`);      // 小程序是旧的、还不会读（404），或者在网络共享上、路径太长：手里记着全文的，先看那份
      if (b) return bus.emit('preview', { ...f, text: words(b), cut: +r.headers.get('x-size') > b.byteLength }); if (had) return bus.emit('preview', f);
      ui('toast', r?.status === 404 ? { title: zh`小程序是旧的，还不会读文件`, text: zh`关掉这个窗口，再双击打开一次`, safe: true } : { title: zh`这个文件这边看不了`, text: zh`点"打开所在位置"去看`, safe: true });
    },
    dir: f => post(`/show?p=${encodeURIComponent(full(f))}`).then(r => { if (!r.ok) throw 0; }).catch(() => sorry(zh`没找到这个文件`, zh`可能已经挪走或者改名了`)),
    path: f => navigator.clipboard.writeText(full(f)).then(() => ui('toast', { title: zh`复制好了`, safe: true, level: 'done' }), () => sorry(zh`没复制上`, zh`浏览器没给剪贴板权限`)),
  };

  return {
    get on() { return on; }, get rooms() { return rooms; }, get here() { return here; }, get at() { return at; }, get lag() { return base[0] ? (Date.now() - base[0]) / 1000 - (W.t - base[1]) : 0; }, go, show,
    // 一打开页面就先连上，等开了门再摆
    connect() {
      // 小程序打开这个窗口时，网址里带着一张用过就作废的票，拿它换进门的凭证。刷新、换布景重开的，凭证还在
      const h = location.hash.slice(1), door = h ? post('/enter', h).then(r => { if (r.ok) history.replaceState(null, '', location.pathname + location.search); }).catch(() => {}) : Promise.resolve(); W.watch = WATCH; first = door.then(() => { bus.emit('auth:ready'); W.refreshAvatars?.(); listen(); browse(); return W.embed ? null : look(); }); held = W.embed ? Promise.resolve(null) : door.then(() => fetch('/keep')).then(r => (r.ok ? r.json() : null)).then(k => { last = k?.kept?.at; return k; }).catch(() => null);
      if (!W.embed) addEventListener('pagehide', () => { if (kept != null) navigator.sendBeacon('/keep', mine()); navigator.sendBeacon('/bye'); });      // 走之前把最后写的几个字也存上，再打个招呼：这是正常走的，不是崩了
      if (W.embed) {
        bus.on('embed:session', sid => {
          if (!on || !sid) return;
          const m = rooms.get(sid);
          if (m === here) return;
          if (m?.whole) { show(m); return; }
          const target = m ?? room(sid);
          want = target;
          post(`/again?s=${encodeURIComponent(sid)}`).catch(() => {});
        });
      }
      bus.on('answer', a => { if (on && a.list) tell(a.session, { kind: 'answer', ask: a.id, picks: a.list.map(x => x.picks), own: a.list.map(x => x.own) }); keep(true); }); bus.on('message', a => { if (on) tell(a.session, { kind: 'say', text: a.text }); keep(true); });
      bus.on('phone:send', a => { if (on && a?.session && a?.text) tell(a.session, { kind: 'say', text: a.text }); });
      bus.on('phone:visit', id => { if (on && id) visitApp(id); });
      // 这个窗口只看自己这一页。不管是怎么跳的，要去别处的一律不走：进门的凭证认的是 127.0.0.1，跳到本机别的端口会跟着带过去
      window.navigation?.addEventListener('navigate', e => { if (new URL(e.destination.url).origin !== location.origin) e.preventDefault(); });
      // 聊天里的网址，交给你平时用的浏览器开：那边有你的登录
      const link = e => e.target.closest?.('a[href]');
      for (const kind of ['click', 'auxclick']) document.addEventListener(kind, e => { const a = link(e); if (!a || e.button === 2) return; e.preventDefault(); post(`/open?u=${encodeURIComponent(a.href)}`).then(r => { if (!r.ok) throw 0; }).catch(() => sorry(zh`没能打开这个网址`, zh`可以在客户端里点它`)); });
      document.addEventListener('contextmenu', e => { if (link(e)) e.preventDefault(); });      // 不然菜单里有"在新窗口中打开"，就在这个窗口里逛起来了
    },
    open() {
      on = true; opened = Date.now(); ui('demoNote', zh`实时`); panel();
      if (W.embed) {
        const targetId = W.embedSession;
        const m = (targetId && rooms.get(targetId)) || [...rooms.values()].find(x => x.whole || x.tr);
        if (m && (!targetId || m.id === targetId)) show(m);
        else {
          dir().reset(); dir().push({ t: 'link', on: true });
          if (targetId) { want = room(targetId); post(`/again?s=${encodeURIComponent(targetId)}`).catch(() => {}); }
        }
        return;
      }
      const l = [...rooms.values()].filter(m => m.tr), m = l.find(x => x.id === last) ?? l.sort((a, b) => (b.rows[b.rows.length - 1]?.t ?? 0) - (a.rows[a.rows.length - 1]?.t ?? 0))[0]; if (m) show(m); else { dir().reset(); dir().push({ t: 'link', on: true }); names(); ui('banner', zh`正在找客户端里开着的会话…`); }
      held?.then(back); first?.then(() => { if (!mod || mod.state === 'ok') return; if (later()) return wants(); if (!here) ui('menu', true, 'link'); else if (mod.state === 'old') ui('toast', { title: NEW, text: zh`点这里换上，也可以按 Esc`, safe: true, keep: true, mine: true, act: turnTo }); wants(); });      // 已经有会话连着的，不拿一整页盖住你，留一条在边上，点了、换了才走
    },
    // 按 G：有人在等你就过去；没有，就回到来的地方
    next() { const m = [...rooms.values()].find(m => m !== here && m.state === 'wait') ?? rooms.get(came); if (m && m !== here) go(m.id); else ui('toast', { title: zh`现在没有别的会话在等你`, safe: true, sec: 3 }); },
    // 世界时间跟着真时间走。窗口被挡住的时候一帧都不画，回来时差了一截：这当中有事发生过，就照现在的样子重新摆一次，不把落下的一件件补演
    update() {
      if (!on) return; const now = Date.now();
      if (!here) { if (!told && now - opened > 6000) { told = true; wants(); } return; }
      if (parked && !typing()) follow();
      const gap = (now - base[0]) / 1000 - (W.t - base[1]); if (gap < -1) sync();
      if (gap > 1.5 && news && here.up) { news = 0; W.t += gap; if (here.whole) return show(here); again(here); } else if (gap > 0.2) W.t += gap;
      for (const m of rooms.values()) m.tr?.tick(now - LATE); news = 0; glance = now; keep();
    },
  };
}
