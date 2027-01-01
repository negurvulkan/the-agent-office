// 客户端怎么写"工作过程"：一组操作收成一行怎么说，展开以后每一行怎么说，哪些单独成行。
// 说法和规矩只在这一个文件里。客户端更新以后变了样，对着真的改这里就行，别处只管画。
// 照的是客户端 19.39161.7.0。中文照它的中文界面；没见过它怎么说的，照同样的口气拟的，后面标了「拟」。
// 英文在 en.js 里，是客户端的原句：头一段大写开头，后面几段小写；只有一个的写 a file，不写 1。
import { zh, EN, LANG } from 'cw/lang.js';

const base = p => String(p ?? '').replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop(), and = l => new Intl.ListFormat(LANG === 'de' ? 'de' : EN ? 'en' : 'zh-CN', { type: 'conjunction' }).format(l);
const NAMES = /^(Antigravity|Asana|Atlassian|Canva|Claude|Confluence|Figma|Gemini|GitHub|Gmail|Google|HubSpot|Jira|Linear|Microsoft|Notion|Outlook|Salesforce|SharePoint|Slack|Stripe|Vercel)\b/;      // 客户端也是放过这一批
const DE_NOUNS = /^(Datei|Dateien|Befehl|Befehle|Web|Code|Subagent|Subagenten|Seite|Seiten|Tools|Skill|Workflow|Plan|Sitzung|Nachricht)\b/;
const low = s => (EN && /^[A-Z][a-z]/.test(s) && !NAMES.test(s) && !(LANG === 'de' && DE_NOUNS.test(s)) ? s[0].toLowerCase() + s.slice(1) : s);      // 接在后面的几段，英文小写开头；名字和德语名词不动；中文原样
const lines = s => { const l = String(s ?? '').split('\n'); return l.length - (l[l.length - 1] === '' ? 1 : 0); };

// 能合起来数的几类：[做完了, 正在做, 没做成, 几个什么]。读、写、改按不同的文件数，别的按次数
const SUM = {
  read: [zh`已读取`, zh`正在读取`, zh`尝试读取`, n => zh.of('数')`${n} 个文件`], make: [zh`已创建`, zh`正在写入`, zh`尝试创建`, n => zh.of('数')`${n} 个文件`], edit: [zh`已编辑`, zh`正在编辑`, zh`尝试编辑`, n => zh.of('数')`${n} 个文件`],
  run: [zh`已运行`, zh`正在运行`, zh`尝试运行`, n => zh.of('数')`${n} 个命令`], agent: [zh`已运行`, zh`正在运行`, zh`尝试运行`, n => zh.of('数')`${n} 个子智能体`],
  grep: [zh`已搜索`, zh`正在搜索`, zh`尝试搜索`, () => zh.of('数')`代码`], glob: [zh`已搜索`, zh`正在搜索`, zh`尝试搜索`, () => zh.of('数')`文件`], search: [zh`已搜索`, zh`正在搜索`, zh`尝试搜索`, n => (n > 1 ? zh.of('数')`网页 ${n} 次` : zh.of('数')`网页`)], page: [zh`已获取`, zh`正在获取`, zh`尝试获取`, n => zh.of('数')`${n} 个网页`],      // 「拟」：已获取、尝试……
};
// 只说自己的动词，不和别的类合着数；重复了就写几次
const OWN = { load: [zh`已加载工具`, zh`正在加载工具`], halt: [zh`已停止任务`, zh`正在停止任务`], flow: [zh`已运行工作流`, zh`正在运行工作流`], skill: [zh`已运行技能`, zh`正在运行技能`], send: [zh`已发送文件`, zh`正在发送文件`], tell: [zh`已发送消息`, zh`正在发送消息`], plan: [zh`已提出计划`, zh`正在提出计划`], lost: [zh`未找到工具`, zh`正在加载工具`] }, TIDY = zh`已压缩会话`;      // 「拟」：技能、发文件、发消息、计划、没找到、压缩
const KIN = { image: 'read', over: 'edit' }, FILE = new Set(['read', 'make', 'edit']), EVENT = new Set(['mail', 'bg', 'compact', 'tick']), ALONE = new Set(['flow', 'ask', 'plan', 'wrap', 'send']), kin = r => KIN[r.kind] ?? r.kind;
const SOLO = { glob: [zh.of('单')`已搜索文件`, zh.of('单')`正在搜索文件`], search: [zh.of('单')`已搜索网页`, zh.of('单')`正在搜索网页`], over: [zh`已更新`, zh`正在更新`] };      // 单独一件时，说法和合起来数的不一样的
const TASK = { cmd: zh.of('数')`后台命令`, agent: zh.of('数')`后台子智能体`, flow: zh.of('数')`后台工作流` }, ANY = zh.of('数')`后台任务`;

// 别的工具（浏览器、连接器这些）做完了、正在做怎么说。客户端给常用的各起了名字，没起名字的就写"已使用 谁: 什么"。short 是给大屏用的短名字，那是游戏自己的说法。英文做完、正在做变的是词尾，en.js 里两样都写上，用 | 隔开
const PAGE = { navigate: zh.of('页')`打开页面`, preview_start: zh.of('页')`打开页面`, tabs_create: zh.of('页')`打开标签页`, tabs_close: zh.of('页')`关闭标签页`, tabs_context: zh.of('页')`查看标签页`, read_page: zh.of('页')`读取页面`, get_page_text: zh.of('页')`读取页面文字`, find: zh.of('页')`在页面上查找`, form_input: zh.of('页')`填写`, javascript_tool: zh.of('页')`运行页面脚本`, read_console_messages: zh.of('页')`读取控制台`, read_network_requests: zh.of('页')`读取网络活动`, resize_window: zh.of('页')`调整窗口大小`, browser_batch: zh.of('页')`操作页面`, preview_logs: zh.of('页')`读取日志` };      // 「拟」
const HANDS = { screenshot: zh.of('页')`截取页面`, zoom: zh.of('页')`放大`, left_click: zh.of('页')`点击`, right_click: zh.of('页')`右键点击`, double_click: zh.of('页')`双击`, type: zh.of('页')`输入`, key: zh.of('页')`按键`, scroll: zh.of('页')`滚动`, scroll_to: zh.of('页')`滚动`, hover: zh.of('页')`悬停`, left_click_drag: zh.of('页')`拖动` };      // 「拟」
const WHO = { Claude_Browser: zh`内置浏览器`, 'claude-in-chrome': 'Chrome', terminal: zh`终端`, visualize: zh`画图` }, NICE = { github: 'GitHub', pubmed: 'PubMed' };
export function named(tool, a = {}) {
  const m = /^mcp__(.+?)__(.+)$/.exec(tool), cap = s => s.charAt(0).toUpperCase() + s.slice(1); if (!m) return { short: tool, say: [zh`已使用 ${tool}`, zh`正在使用 ${tool}`], obj: a.description ?? a.query ?? a.path };
  const [, by, what] = m, act = by === 'Claude_Browser' || by === 'claude-in-chrome' ? (what === 'computer' ? HANDS[a.action] ?? PAGE.browser_batch : PAGE[what.replace(/_mcp$/, '')]) : null; if (act) { const l = EN ? act.split('|') : ['已' + act, '正在' + act]; return { short: EN ? l[1] : act, say: l, obj: a.url ?? a.query }; }
  const last = by.split('_').pop(), who = WHO[by] ?? (/^ccd_/.test(by) ? zh.of('谁')`客户端` : /^[0-9a-f-]{30,}$/.test(by) ? zh.of('谁')`连接器` : NICE[last.toLowerCase()] ?? cap(last)); return { short: `${cap(who)} · ${cap(what.replace(/_/g, ' '))}`, say: [zh`已使用 ${who}`, zh`正在使用 ${who}`], obj: [cap(what.replace(/_/g, ' ')), [a.query, a.title, a.name, a.path, a.url, a.id].find(x => typeof x === 'string' && x)?.slice(0, 80)].filter(Boolean).join(' '), of: true };
}

// 大屏上那一件，在聊天记录里是哪一行。end：'' 做成了、fail 失败、stop 你按了停止、deny 你没批准
export function rowOf(t) {
  const code = t.kind === 'code', kind = t.as ?? (code ? (t.op !== 'create' ? 'edit' : t.kept ? 'over' : 'make') : t.kind), end = t.cut ? 'stop' : t.off ? 'deny' : t.ok === false ? 'fail' : '', r = { kind, end };
  r.text = String((t.obj !== undefined ? t.obj : kind === 'run' ? t.name ?? t.cmd : kind === 'image' ? t.path ?? t.name : code || kind === 'read' ? t.path : ['search', 'grep', 'glob'].includes(kind) ? t.q : kind === 'page' ? t.url ?? t.title : t.text ?? (t.say ? '' : t.name)) ?? '');
  if (kind === 'run') Object.assign(r, { told: !!t.name, cmd: t.cmd, out: t.out && t.out.slice(0, 2400) }); if (t.say) Object.assign(r, { say: t.say, of: t.of }); if (t.hits) r.hits = t.hits.length;
  if (code && !end) { const del = [t.del ?? []].flat().join('\n'), add = [t.add ?? []].flat().join('\n'), all = t.op === 'create' && t.plus == null; r.plus = t.plus ?? (all ? lines(t.text) : lines(add)); r.minus = t.minus ?? (all || !del ? 0 : lines(del)); r.diff = (t.patch ?? (t.op === 'create' ? String(t.text ?? '').replace(/^/gm, '+') : [del && del.replace(/^/gm, '-'), add && add.replace(/^/gm, '+')].filter(Boolean).join('\n'))).slice(0, 2400); }
  if (t.lot) Object.assign(r, { lot: t.lot, ord: t.ord }); if (kind === 'send') Object.assign(r, { cap: String(t.cap ?? '').trim(), sends: t.sends ?? [] }); if (t.kind === 'image' && (t.draw || t.url)) r.pic = { name: base(t.name ?? t.path), draw: t.draw, url: t.url, w: t.w, h: t.h }; return r;
}
const endOf = r => (r.kind === 'agent' && !r.end ? { stop: 'stop', fail: 'fail' }[r.state] ?? '' : r.end ?? (r.ok === false ? 'fail' : ''));
// 你引着原话回她的时候，引的那几行开头是">"。只留你自己写的；整句都是引的，就原样
export const unquote = s => String(s ?? '').replace(/^>[^\n]*\n?/gm, '').trim() || String(s ?? '');
export const END = { fail: zh`失败`, stop: zh`已停止`, deny: zh`已拒绝`, no: zh`未批准`, ask: zh`需要批准` }, ASK = { none: zh`已跳过`, miss: zh`未回答` };      // no：计划没通过。「拟」：没通过、要批准、跳过、没答

// 单独一行：动词＋对象。命令和子智能体有说明的，整行就是那句说明；没做成的，动词还是"正在……"
export function line(r, now) {
  const end = endOf(r), k = kin(r), doing = now || (end && end !== 'no') ? 1 : 0; let v = '', o = r.text ?? '';
  if (r.kind === 'agent') { v = o; o = ''; } else if (r.kind === 'run' && r.told !== false && r.told != null) { v = o; o = ''; } else if (r.kind === 'run') { const w = o.trim().split(/\s+/); v = SUM.run[doing]; o = w.slice(0, 4).join(' ') + (w.length > 4 ? '…' : ''); }
  else if (r.kind === 'ask') { const l = r.list ?? []; v = zh`已提问`; o = l.length > 1 ? zh`${l.length} 个问题` : l[0]?.h ?? l[0]?.q ?? ''; } else if (r.kind === 'flow') { v = OWN.flow[r.state === 'run' || end ? 1 : 0]; } else if (r.kind === 'mail') { v = o ? zh`收到 ${o} 的消息` : zh`收到 1 条消息`; o = ''; } else if (r.kind === 'tick') { v = zh`已运行 1 次定时检查`; o = ''; } else if (r.kind === 'bg') { const w = TASK[r.of] ?? TASK.cmd; v = r.state === 'fail' ? zh`${w}失败` : r.state === 'stop' ? zh`${w}已停止` : zh`${w}已完成`; }
  else if (r.say) { v = r.say[doing] + (r.of && o ? ':' : ''); } else { v = (SOLO[r.kind] ?? OWN[r.kind] ?? SUM[k] ?? [zh`已使用`, zh`正在使用`])[doing]; if (FILE.has(k)) o = base(o); }
  const note = end || now || r.hits == null ? '' : r.hits ? zh`${r.hits} 个结果` : zh`无匹配`; return { v, o, note, end, plus: r.plus, minus: r.minus };
}
const say = (r, now) => { const { v, o } = line(r, now); return o ? `${v} ${o}` : v; };

// 一轮说完，她最后那段话底下的单子：这一轮改了哪些文件，她改的、命令改的、小助手改的都算。只有一个的没有标题；正好四个就全摆，别的先摆三个。born：这一轮新建的，gone：删掉了。客户端那里还有个"撤销"，点了是让她动手去撤，这边只看，就不摆
export function edited(l) {
  const born = l.filter(f => f.born).length, sum = k => l.reduce((s, f) => s + (f[k] ?? 0), 0), mixed = l.some(f => f.gone) || (born > 0 && born < l.length);      // 有新有旧、有删掉的说"已更改"，这时新建的后面写 A，删掉的写 D；全是新建的说"已创建"〔拟〕
  return { title: mixed ? zh`已更改 ${l.length} 个文件` : born ? zh`已创建 ${l.length} 个文件` : zh`已编辑 ${l.length} 个文件`, plus: sum('plus'), minus: sum('minus'), show: l.length === 4 ? 4 : 3, more: n => zh`再显示 ${n} 个`, less: zh.of('单子')`收起`, tag: f => (f.gone ? 'D' : mixed && f.born ? 'A' : '') };
}
// 单子上同名的几个，后面写上在哪个文件夹；文件夹也同名，就再往上带一层，到分得开为止
export function homeOf(f, l) {
  const up = x => String(x.dir ?? String(x.path ?? '').split('/').slice(0, -1).join('/')).split('/').filter(Boolean), me = up(f), rest = l.filter(x => x !== f && x.name === f.name).map(up); if (!rest.length) return '';
  for (let n = 1; n < me.length; n++) { const s = me.slice(-n).join('/'); if (rest.every(x => x.slice(-n).join('/') !== s)) return s; } return me.join('/');
}

// 输出内容（客户端右边那一栏）：整个会话里她整份写成的文件，和递给你的文件，最近的在前。不是"这一轮改了什么"，那是上面那张单子；只改了几行的、命令生成的都不算。
// 递给你的全算。她写的要挑一挑：临时夹里的、.claude 里的、CLAUDE.md 不算；项目在用 Git 的，代码也不算，只留文档、表格、图片、网页这些
const PAPER = /\.(md|markdown|txt|rtf|pdf|docx?|xlsx?|pptx?|csv|tsv|html?|png|jpe?g|gif|webp|mp4|mov|webm|mp3|wav|zip)$/i, TEMP = /\/AppData\/Local\/Temp\/|^\/tmp\//i, tail = (file, dir) => { const d = String(dir ?? '').replace(/\\/g, '/').replace(/\/*$/, '/'); return d.length > 1 && file.toLowerCase().startsWith(d.toLowerCase()) ? '/' + file.slice(d.length) : null; };
export const OUTPUTS_MAX = 50;
export function isOutput(file, { sent, root, repo = root } = {}) {
  if (sent) return true; const f = String(file).replace(/\\/g, '/'), at = tail(f, repo); if (/\/Temp\/claude\/|\/\.system_generated\//i.test(f) || (TEMP.test(f) && tail(f, root) == null)) return false;
  return !/\/\.claude\/|\/\.gemini\/antigravity\/|\/CLAUDE\.md$|\/GEMINI\.md$/.test((at ?? f).replace(/^.*\/\.claude\/worktrees\/[^/]+\//, '/')) && (at == null || PAPER.test(f));
}

// 加了几行、减了几行：做成的才算；整份重写的，前面那次不算
function count(l) {
  const by = new Map(); for (const r of l) if (r.plus != null && !endOf(r)) { const p = by.get(r.text), more = p && r.kind === 'edit'; by.set(r.text, { a: r.plus + (more ? p.a : 0), d: r.minus + (more ? p.d : 0) }); }
  let plus = 0, minus = 0; for (const x of by.values()) { plus += x.a; minus += x.d; } return { plus, minus };
}
const paren = (bad, cut) => (bad && cut ? zh`（失败 ${bad} 个，已停止 ${cut} 个）` : bad ? zh`（失败 ${bad} 个）` : cut ? zh`（已停止 ${cut} 个）` : '');

// 这条命令是不是真的提交了、推送了：只认紧跟在 git 后面的那个词，"git stash push"和提交说明里写着 push 的不算
const GIT = /(?:^|[\n;&|({]\s*)git(?:\s+(?:-[Cc]\s+(?:"[^"]*"|'[^']*'|\S+)|--[\w-]+(?:=\S+)?))*\s+(commit|push)\b/g, gitOf = c => new Set([...String(c ?? '').matchAll(GIT)].map(m => m[1]));

// 几件合起来：一类一段。先后照第一次出现的，但写了、改了文件而且报得出名字的排最前；只说自己动词的排在后面
function many(l) {
  const by = new Map(), own = new Map(), git = { n: 0 }, better = (a, b) => (a === undefined ? b : a === '' || b === '' ? '' : a === 'fail' || b === 'fail' ? 'fail' : b);
  l.forEach((r, i) => {
    const k = kin(r), end = endOf(r), g = gitOf(k === 'run' && !end ? r.cmd ?? r.text : ''); if (g.size) { git.n++; git.ci ||= g.has('commit'); git.pu ||= g.has('push'); return; }      // 提交、推送单独说，不算进命令数
    if (SUM[k]) { if (!by.has(k)) by.set(k, new Map()); const m = by.get(k), key = FILE.has(k) ? r.text : i; m.set(key, better(m.get(key), end)); } else { const [did, now] = r.say ?? OWN[k] ?? [zh`已使用 1 个工具`, zh`正在使用 1 个工具`]; if (!own.has(did)) own.set(did, { now, ends: [] }); own.get(did).ends.push(end); }
  });
  const out = [], put = (s, ends) => { const n = ends.length; out.push({ s, n, bad: ends.filter(e => e === 'fail').length, cut: ends.filter(e => e === 'stop' || e === 'deny').length }); }, tried = (k, ends) => ends.every(e => (FILE.has(k) ? e : e === 'deny'));
  if (git.n) { put(git.ci && git.pu ? zh`已提交并推送` : git.ci ? zh`已提交` : zh`已推送`, Array(git.n).fill('')); out[0].top = true; }
  const cats = [...by.keys()], fs = cats.filter(k => FILE.has(k)), all = new Set(fs.flatMap(k => [...by.get(k).keys()])), good = k => [...by.get(k)].filter(x => x[1] === '').map(x => x[0]), wrote = fs.filter(k => k !== 'read' && good(k).length), made = [...new Set(wrote.flatMap(good))], known = made.length <= 2 && new Set(made.map(base)).size === made.length;
  const same = wrote.length === 2 && known && wrote.every(k => by.get(k).size === made.length && good(k).length === made.length), verb = k => SUM[k][tried(k, [...by.get(k).values()]) ? 2 : 0]; let done = false;
  for (const k of [...cats].sort((a, b) => wrote.includes(b) - wrote.includes(a))) {
    const ends = [...by.get(k).values()], n = ends.length;
    if (FILE.has(k) && (all.size === 1 || (same && k !== 'read'))) { if (done) continue; done = true; const ks = all.size === 1 ? fs : wrote; const poor = x => tried(x, [...by.get(x).values()]); put(`${and([...ks].sort((a, b) => poor(a) - poor(b) || cats.indexOf(a) - cats.indexOf(b)).map(verb).map((v, i) => (i ? low(v) : v)))} ${and((all.size === 1 ? [...all] : made).map(base))}`, all.size === 1 ? ks.map(x => [...by.get(x).values()][0]) : made.map(() => '')); continue; }      // 从头到尾只碰过一个文件：几个动词连着说，写文件名
    put(`${verb(k)} ${wrote.includes(k) && known && good(k).length === n ? and(good(k).map(base)) : SUM[k][3](n)}`, ends);
  }
  for (const [did, { now, ends }] of own) { const w = ends.every(Boolean) ? now : did; put(ends.length > 1 ? zh`${w} ${ends.length} 次` : w, ends); } return out;
}

// 一组收成一行。只有一件的，写它自己那一行；几件的，一类一段，用逗号连着。收到的消息、完成的后台命令接在后面。rest：这一轮已经停了，还在后台跑的另外报一句
export function fold(l, rest) {
  const tools = l.filter(r => !EVENT.has(r.kind)), ev = k => l.filter(r => r.kind === k), one = tools.length && tools.every(r => r.kind === tools[0].kind && r.text === tools[0].text) ? tools[tools.length - 1] : null;
  const hits = one && line(one).note, seg = one ? [{ s: say(one) + (hits ? ` · ${hits}` : ''), n: 1, bad: 0, cut: 0 }] : many(tools), alone = seg.length === 1, bad = seg.reduce((n, x) => n + x.bad, 0), out = seg.map(x => ({ s: x.s + paren(alone ? x.bad : 0, x.cut), n: x.n })), top = seg[0]?.top ? 1 : 0;
  const mail = ev('mail').length, tick = ev('tick').length, bg = ev('bg'), fell = bg.filter(r => r.state === 'fail').length; if (tick) out.unshift({ s: zh`已运行 ${tick} 次定时检查`, n: tick }); if (mail) out.push({ s: zh`收到 ${mail} 条消息`, n: mail });
  if (bg.length) { const word = bg.every(r => r.of === bg[0].of) ? TASK[bg[0].of] ?? TASK.cmd : ANY, x = { s: zh`已完成 ${bg.length} 个${word}${paren(fell, bg.filter(r => r.state === 'stop').length)}`, n: bg.length }; fell ? out.unshift(x) : out.push(x); }
  if (out.length > 4 + top) { const rest = out.splice(3 + top); out.push({ s: zh`还有 ${rest.reduce((n, x) => n + x.n, 0)} 项操作` }); } if (ev('compact').length) out.push({ s: TIDY });      // 四段以内全写，再多就收起来；提交、推送不占这四段，压缩那句总留着
  const on = rest ? tools.filter(r => r.state === 'run').length : 0; return { s: out.map((x, i) => (i ? low(x.s) : x.s)).join(', ') + (!alone && bad ? ', ' + zh`${bad} 个失败` : '') + (on ? ', ' + zh`${on} 个仍在运行` : ''), end: one ? endOf(one) : '', ...count(tools) };
}
// 还没收尾的一组：只写眼下这一件"正在……"。两件之间的空当，接着写上一件；run 是她手上正在做的几件，wait：停下来等你批准
export function doing(l, run) {
  const r = run[0] ?? l.findLast(x => !EVENT.has(x.kind)), many1 = run.length > 1 && run.every(x => x.kind === 'agent'); return { s: many1 ? zh`正在运行 ${run.length} 个子智能体` : r ? say({ ...r, end: '', state: r.kind === 'flow' ? 'run' : undefined }, true) : '', sec: run[0]?.sec ?? 0, wait: !!run[0]?.wait };
}
// 后台命令有结果了，前后又没有挨着的操作：单独一行，数字在前。bad 是要写成红字的那一段
export function told(l) {
  if (l.some(r => r.kind !== 'bg')) return fold(l); if (l.length === 1) { const { v, o } = line(l[0]), bad = l[0].state === 'fail' ? zh.of('尾')`失败` : ''; return { s: bad ? v.slice(0, -bad.length) : v, bad, more: o }; } const n = s => l.filter(r => (r.state ?? 'done') === s).length, word = l.every(r => r.of === l[0].of) ? TASK[l[0].of] ?? TASK.cmd : ANY, p = [['done', zh.of('尾')`已完成`], ['fail', zh.of('尾')`失败`], ['stop', zh.of('尾')`已停止`]].filter(([s]) => n(s)); const seg = p.map(([s, w], i) => ({ s, t: i ? zh`${n(s)} 个${w}` : zh`${n(s)} 个${word}${w}` })), at = seg.findIndex(x => x.s === 'fail'), text = x => x.map(y => y.t).join(', '); return at < 0 ? { s: text(seg) } : { s: text(seg.slice(0, at)) + (at ? ', ' : ''), bad: seg[at].t, rest: seg[at + 1] ? ', ' + text(seg.slice(at + 1)) : '' };
}

// 她发给你的文件，发成了的：算她说的话，不算操作。附的那句就是正文，文件摆在底下。没发成的、什么也没附上的，还是一行灰字
export const gave = r => r.kind === 'send' && !r.hot && !endOf(r) && !!(r.cap || r.sends?.length);
// 一段操作里谁先谁后。记录是做完一件记一件，她一口气叫的几样（同一个 lot）同时在跑，做完的先后和叫的不一样：照叫的先后（ord）站。
// 发成了的文件不算操作，从里头抽出来：和前面那件是一口气叫的，就跟在这一批最后一样的后面，所以先发的图会排到后问的题下面；不是一口气叫的，在原位；前头没有别的操作，摆在这一段最前
const APART = new Set(['wrap', 'mail', 'tick']), step = r => r.who === 'do' && !APART.has(r.kind);      // 上一轮留下的那句问话、别处来的信：前后不算一段
function seat(rows) {
  const out = [], op = r => !gave(r) && !EVENT.has(r.kind);
  for (let i = 0, j; i < rows.length; i = j) {
    j = i + 1; if (!step(rows[i])) { out.push(rows[i]); continue; } while (j < rows.length && step(rows[j])) j++;
    const by = new Map(); let run = rows.slice(i, j); for (const r of run) if (r.ord) by.has(r.lot) ? by.get(r.lot).push(r) : by.set(r.lot, [r]);
    for (const l of by.values()) l.sort((a, b) => a.ord - b.ord); run = run.map(r => (r.ord ? by.get(r.lot).shift() : r)); if (!run.some(gave)) { out.push(...run); continue; }
    const rest = run.filter(r => !gave(r)), head = [], after = new Map();
    run.forEach((r, k) => { if (!gave(r)) return; const was = run.slice(0, k).findLast(op); if (!was) return void head.push(r); const at = r.lot && was.lot === r.lot ? rest.findLast(x => op(x) && x.lot === r.lot) : was; after.has(at) ? after.get(at).push(r) : after.set(at, [r]); });
    out.push(...head, ...rest.flatMap(r => [r, ...(after.get(r) ?? [])]));
  }
  return out;
}

// 切成一块一块：连着的操作是一组，中间说了话、提了问、开了工作流、发了文件就断开。她在想不断开。hot：手上正在做的几件，跟着一起排，在哪一组里就记在那一组的 now
export function blocks(rows, hot = []) {
  const out = []; let g = null;
  for (const r of seat(hot.length ? [...rows, ...hot.map(t => ({ ...t, who: 'do', hot: t }))] : rows)) {
    if (r.who !== 'do' || (ALONE.has(r.kind) && !r.hot)) { g = null; out.push({ k: r.n, r }); continue; }
    if (!g) out.push(g = { k: r.hot ? 'now' + (r.ord ?? 0) : r.n, l: [] }); if (r.hot) (g.now ??= []).push(r.hot); else { g.k = g.l.length ? Math.min(g.k, r.n) : r.n; g.l.push(r); }
  }
  for (const b of out) if (b.l?.length) b.quiet = b.l.every(r => EVENT.has(r.kind));      // 只有后台命令的结果、收到的消息，没有挨着的操作：没有可展开的
  return out;
}
// 展开以后一行一件；连着几次都是同一件（接连改同一个文件），并成一行
export function items(l) {
  const out = []; for (const r of l) { const p = out[out.length - 1]; if (p && p.kind === r.kind && p.text === r.text && r.kind !== 'mail' && !endOf(p) && !endOf(r)) { out[out.length - 1] = { ...r, n: p.n, plus: p.plus == null ? r.plus : p.plus + (r.plus ?? 0), minus: p.minus == null ? r.minus : p.minus + (r.minus ?? 0), diff: p.diff && r.diff ? p.diff + '\n…\n' + r.diff : r.diff ?? p.diff }; } else out.push(r); } return out;
}
