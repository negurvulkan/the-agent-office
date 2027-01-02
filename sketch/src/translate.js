// 翻译：客户端那边真发生的事 → 世界里的演出。录下来的、以后实时送来的，格式一样，走的都是这里。
// 有这一笔才有那一演；认不出来的工具照写名字，不猜。来的是什么见 claudeoffice/README.zh-CN.md，演什么见 director.js。
import { isOutput, named, OUTPUTS_MAX } from 'cw/client.js';
import { zh, chars } from 'cw/lang.js';

const flat = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const clip = (s, n) => { const a = [...String(s ?? '')]; return a.length > n ? a.slice(0, n - 1).join('') + '…' : a.join(''); };
const base = p => String(p ?? '').replace(/\\/g, '/').split('/').pop();
const strip = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const size = s => new TextEncoder().encode(s).length;

const MINE = new Set(['composer', 'auto-continuation', 'bridge', 'plugin']);      // 客户端里摆在你那边的消息：你打的，和客户端替你发的
// 客户端在你的话里夹的东西，不是你打的：前头的提醒，和引用原话时那一行记号（引的原话留着，每行开头是">"）
const bare = s => { const t = String(s ?? ''); return (t.replace(/^(?:\s*<system-reminder\b[^>]*>[\s\S]*?<\/system-reminder>)+\s*/, '') || t).replace(/^<!-- (?:reply(?: \d+)?|attach\b[^\n]*) -->\n(?=>)/gm, ''); };
const MACHINE = /^\s*(?:(?:Another Claude|A peer) session sent a message[^\n]*\s*)?<(system-reminder|side-sessions-event|ci-monitor-event|github-webhook-activity|task-notification|agent-message|cross-session-message|teammate-message)\b/;      // 别的会话来的信，旧记录里前面还有客户端加的一行英文
const PIC = /\.(png|jpe?g|gif|webp|bmp)$/i;
const media = f => (/\.(mp4|m4v|mov|webm|ogv)$/i.test(f) ? 'video' : /\.(mp3|m4a|aac|wav|flac|opus|ogg|oga)$/i.test(f) ? 'audio' : undefined);      // 能直接放的。认哪些后缀照客户端的来，和 host.cs 的 Clips 一样
const BACKSTAGE = /^(TodoWrite|TaskCreate|TaskUpdate|TaskList|TaskGet|AskUserQuestion|EnterPlanMode|ExitPlanMode|MarkChapter|update_steps|ask_question|update_focus|manage_task|manage_subagents)$|__(update_plan|wrap_up|mark_chapter)$/;      // 待办、收尾、提问各有自己的演法，不当工具演
const LIVE = new Set(['code', 'run']);                                             // 这两种大屏跟着她写的速度，一段一段出来
const WRITE = /^(Write|Edit|MultiEdit|NotebookEdit|write_file|write_to_file|edit_file|replace_file_content|multi_replace_file_content)$/, ASIDE = /\/scratchpad\/|\/\.claude\/(plans|projects\/[^/]+\/memory)\/|\/\.system_generated\//i;
const BUTTON = { commit: zh`提交`, create_pr: zh`开 PR`, merge: zh`合并`, fix_ci: zh`修 CI`, address_comments: zh`处理评论`, resolve_conflicts: zh`解决冲突`, verify: zh`验证`, archive: zh`归档`, new_session: zh`新会话` };
const REASON = { max_turns: zh`步数用完`, error: zh.of('why')`出错`, api_error: zh`模型那边出错`, refusal: zh`她没法回答这个` };
// 出错的时候，客户端另外还会说一句为什么（公司账号收不到这句）
const WHY = { rate_limit: zh`请求太频繁`, overloaded: zh`模型那边太忙`, server_error: zh`模型那边出错`, authentication_failed: zh`登录失效了`, cloud_credential_error: zh`登录失效了`, oauth_org_not_allowed: zh`账号有问题`, account_on_hold: zh`账号有问题`, verification_required: zh`账号有问题`, billing_error: zh`账号有问题`, model_not_found: zh`没有这个模型`, invalid_request: zh`请求没被接受`, max_output_tokens: zh`一次说得太长` };
const WEEK = [zh`周日`, zh`周一`, zh`周二`, zh`周三`, zh`周四`, zh`周五`, zh`周六`];

// 参数没写完也读得出来：少的引号、括号补上再读。whole：已经写完了。没写完的，最后那一项可能只有半截
export function peek(s) {
  try { return { a: JSON.parse(s) ?? {}, whole: true }; } catch { /* 还没写完 */ }
  let str = false, esc = false; const open = [];
  for (const c of s) {
    if (esc) esc = false; else if (str) { if (c === '\\') esc = true; else if (c === '"') str = false; }
    else if (c === '"') str = true; else if (c === '{' || c === '[') open.push(c === '{' ? '}' : ']'); else if (c === '}' || c === ']') open.pop();
  }
  let t = esc ? s.slice(0, -1) : s; if (str) t = t.replace(/\\u[0-9a-f]{0,3}$/i, '') + '"'; t = t.replace(/,\s*$/, ''); const end = open.reverse().join('');
  for (const tail of ['', 'null', ':null']) { try { return { a: JSON.parse(t + tail + end) ?? {} }; } catch { /* 换一种补法 */ } }
  return { a: {} };
}

// 录制里一步写完才记一笔，里头带着每一小段是第几毫秒到的。拆开，排回它们真正到的时刻，就和实时送来的一样
export function unfold(rows) {
  const out = [], start = new Map(), named = new Map();
  for (const r of rows) {
    const { e, d, t } = r; if (e === 'step.open') start.set(d.turnId + d.index, t); if (e === 'step.tool') named.set(d.id, t);
    if (e === 'step.close' && !d.agentId && d.blocks?.length) {
      const t0 = start.get(d.turnId + d.index) ?? t - d.ms, by = new Map(d.blocks.map(b => [b.at, b])), all = new Map(), got = new Map(), next = new Map(d.blocks.map((b, i) => [b.at, (named.get(d.blocks[i + 1]?.id) ?? t) - 0.1]));      // next：下一段开头的时刻，这一段的字不会比它晚
      for (const [, k, at, n] of d.pieces ?? []) if (k === 'x' || k === 'i' || k === 'h') all.set(at, (all.get(at) ?? 0) + n);
      for (const [ms, k, at, n] of d.pieces ?? []) {
        const b = by.get(at); if (!b || !n || !(k === 'x' || k === 'i' || (k === 'h' && b.text))) continue;
        const s = b.text ?? JSON.stringify(b.input ?? {}), c = (got.get(at) ?? 0) + n; got.set(at, c);
        out.push({ t: Math.min(Math.max(t0 + ms, named.get(b.id) ?? 0), next.get(at)), e: 'step.piece', d: { turnId: d.turnId, at, kind: b.kind, id: b.id, so: s.slice(0, Math.floor(s.length * c / all.get(at))) } });
      }
    }
    out.push(r);
  }
  return out.map((r, i) => [r, i]).sort((a, b) => a[0].t - b[0].t || a[1] - b[1]).map(x => x[0]);
}

// push：交给导演的那个口子。meta：root 是项目文件夹，repo 是它所在的 Git 项目（空的就是没用 Git），pic 给一张图的地址（带上几点写的，重新画过的就不会还是旧的那张），phases 是工作流里谁在哪一步（重演才有，一开始就全知道；实时的由小模组一个个送来，见下面的 agent.phase）
export function translator(push, meta = {}) {
  const send = (t, o) => push(strip({ t, ...o }));

  // ---- 路径：项目里的写成相对的，别的个人文件夹写成 ~，用户名不上屏幕 ----
  const reg = p => String(p).split(/[\\/]+/).filter(Boolean).map((s, i) => (!i && /^[a-z]:$/i.test(s) ? `(?:${s}|[\\\\/]${s[0]})` : s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('[\\\\/]+');
  const ROOT = meta.root ? new RegExp(reg(meta.root) + '(?:[\\\\/]+|(?=["\'\\s;]|$))', 'gi') : null, HOME = /(?:(?:[a-z]:|[\\/][a-z])[\\/]+Users|\/(?:Users|home))[\\/]+[^\\/\s"']+/gi;
  const tidy = s => { const t = String(s ?? ''); return (ROOT ? t.replace(ROOT, m => (/[\\/]$/.test(m) ? '' : '.')) : t).replace(HOME, '~'); }, slash = p => tidy(p).replace(/\\/g, '/');
  const brief = c => flat(tidy(String(c ?? '').replace(/^\s*(?:cd|Set-Location)\s+(?:"[^"]*"?|'[^']*'?|[^\s;&]*)\s*(?:;|&&|$)\s*/i, '')));      // 开头那句"先进哪个文件夹"不写

  // ---- 一件工具演成什么。a 是参数，可能还没写完 ----
  // kind：大屏哪一页；name、text：写给人看的；doing：头顶那行字；as、say、obj：聊天记录里归哪一类、怎么说、说的是什么（见 client.js）；quiet：不上大屏；silent：办成了自己另有一行，聊天记录里不重复写
  const other = (name, doing, text, more) => ({ kind: 'other', name, doing, text: text == null ? undefined : clip(flat(text), chars(160)), ...more });
  // Normalize Antigravity tool names & args to canonical look/outcome format
  function normTool(tool, a = {}) {
    switch (tool) {
      case 'read_file': case 'view_file': case 'view_file_outline': case 'view_code_item':
        return ['Read', { ...a, file_path: a.file_path ?? a.Path ?? a.AbsolutePath }];
      case 'write_file': case 'write_to_file':
        return ['Write', { ...a, file_path: a.file_path ?? a.Path ?? a.TargetFile, content: a.content ?? a.Content ?? a.CodeContent }];
      case 'edit_file': case 'replace_file_content': case 'multi_replace_file_content':
        return ['Edit', { ...a, file_path: a.file_path ?? a.Path ?? a.TargetFile, old_string: a.old_string ?? a.Target ?? a.TargetContent, new_string: a.new_string ?? a.Replacement ?? a.ReplacementContent }];
      case 'run_command': case 'command_status': case 'send_command_input':
        return ['Bash', { ...a, command: a.command ?? a.CommandLine ?? a.Input ?? (a.CommandId ? `status ${a.CommandId}` : ''), description: a.description ?? a.toolSummary }];
      case 'grep_search':
        return ['Grep', { ...a, pattern: a.pattern ?? a.Query ?? a.SearchPath }];
      case 'find_by_name': case 'list_dir':
        return ['Glob', { ...a, pattern: a.pattern ?? a.Pattern ?? a.DirectoryPath ?? a.SearchDirectory }];
      case 'search_web':
        return ['WebSearch', { ...a, query: a.query ?? a.Query }];
      case 'read_url_content':
        return ['WebFetch', { ...a, url: a.url ?? a.Url }];
      case 'invoke_subagent': case 'swarm':
        return ['Agent', { ...a, description: a.description ?? a.Role ?? a.brief ?? a.name, prompt: a.prompt ?? a.Prompt ?? a.brief, name: a.name ?? a.Role ?? a.TypeName }];
      case 'run_workflow':
        return ['Workflow', { ...a, name: a.name ?? a.Description, script: a.script ?? a.Script ?? '' }];
      case 'send_message':
        return ['SendMessage', { ...a, to: a.to ?? a.Recipient }];
      case 'call_mcp_tool':
        return [`mcp__${a.ServerName ?? 'mcp'}__${a.ToolName ?? 'tool'}`, a.Arguments ?? a];
      default:
        return [tool, a];
    }
  }
  function look(rawTool, rawA) {
    const [tool, a] = normTool(rawTool, rawA);
    const file = a.file_path ?? a.notebook_path ?? '', path = file ? slash(file) : undefined, say = flat(a.description);
    switch (tool) {
      case 'Read': return PIC.test(file) ? { kind: 'image', path, name: base(file), url: meta.pic?.(file) } : { kind: 'read', path };
      case 'Write': return { kind: 'code', op: 'create', path, text: a.content };
      case 'Edit': case 'MultiEdit': case 'NotebookEdit': return { kind: 'code', op: 'edit', path, del: a.old_string, add: a.new_string ?? a.new_source };
      case 'Bash': case 'PowerShell': return { kind: 'run', name: say || undefined, cmd: a.command == null ? undefined : brief(a.command) };
      case 'Grep': case 'Glob': return { kind: 'search', as: tool.toLowerCase(), files: true, q: a.pattern };
      case 'WebSearch': return { kind: 'search', q: a.query };
      case 'WebFetch': return { kind: 'page', url: a.url };
      case 'ToolSearch': return other(zh`加载工具`, null, (a.query ?? '').replace(/^select:/, '').replace(/,\s*/g, ', '), { as: 'load', quiet: true });
      case 'Agent': case 'Task': return other(zh`分派任务`, zh`分派任务中`, a.description, { as: 'agent', silent: true });      // 派出去的人自己有一行
      case 'Workflow': { const s = String(a.script ?? ''), pick = k => (new RegExp(`\\b${k}\\s*:\\s*(['"\`])(.+?)\\1`).exec(s) ?? [])[2]; return other(zh`启动工作流`, zh`编排工作流中`, a.name ?? pick('name') ?? pick('description'), { as: 'flow', silent: true }); }
      case 'TaskStop': case 'KillShell': { const id = a.task_id ?? a.shell_id; return other(zh`停止任务`, zh`停止任务中`, crew.get(id)?.name ?? jobs.get(id)?.name, { as: 'halt' }); }
      case 'SendMessage': return other(zh`转告小助手`, zh`转告小助手中`, crew.get(a.to)?.name ?? a.to, { as: 'tell' });
      case 'Skill': return other(zh`使用技能`, zh`使用技能中`, a.skill && `/${a.skill}`, { as: 'skill' });
      case 'SendUserFile': { const l = [a.files ?? []].flat().filter(f => typeof f === 'string' && f); return other(zh`递文件`, zh`递文件中`, l.map(base).join(zh`、`), { as: 'send', cap: a.caption, sends: l.map(f => sentOf(f)) }); }
    }
    const m = /^mcp__(.+?)__(.+)$/.exec(tool), it = { as: 'other', ...named(tool, a) }; if (!m) return other(tool, null, it.obj, it);
    if (/^(navigate|preview_start|get_file_contents)$/.test(m[2])) return { kind: 'page', url: a.url ?? (a.owner && a.repo ? `https://github.com/${a.owner}/${a.repo}${a.path ? '/' + a.path.replace(/^\/+/, '') : ''}` : undefined), title: a.repo ? `${a.owner}/${a.repo}` : undefined, ...it };
    return other(it.short, null, it.of ? a.query ?? a.action ?? a.path ?? a.title : it.obj, it);
  }
  // 改了哪几处，数出加减各几行。改得太长的那段，行数裁过，加减各多少行另外带着
  const diffOf = r => { const l = r?.structuredPatch, sum = (k, c) => l.reduce((s, p) => s + (p[k] ?? (p.lines ?? []).filter(x => x[0] === c).length), 0); return l?.length ? { plus: sum('plus', '+'), minus: sum('minus', '-') } : {}; };
  // 做完了带回什么
  function outcome(rawTool, r, error) {
    if (error != null) return { out: tidy(error), cut: /\[Request interrupted by user/.test(error) || undefined, off: /doesn't want to proceed with this tool use/i.test(error) || undefined }; const n = k => r?.[k] ?? 0;      // cut：不是它自己失败，是你按了停止。off：你没批
    const [tool] = normTool(rawTool);
    const diff = () => diffOf(r);
    switch (tool) {
      case 'Read': return r?.file?.content ? { text: r.file.content, line: r.file.startLine } : {};
      case 'Bash': case 'PowerShell': return { out: tidy([r?.stdout, r?.stderr].filter(Boolean).join('\n')), bg: !!r?.backgroundTaskId };
      case 'ToolSearch': return !r?.matches ? {} : r.matches.length ? { text: r.matches.join(', ') } : { as: 'lost', text: '' };
      case 'Grep': case 'Glob': { const l = r?.content ? String(r.content).split('\n').filter(Boolean) : r?.filenames ?? []; return { hits: Array.from({ length: Math.max(l.length, n('numLines'), n('numFiles')) }, (_, i) => ({ title: tidy(l[i]) })) }; }
      case 'WebSearch': return { hits: (r?.results ?? []).flatMap(x => x?.content ?? []).filter(x => x?.url) };
      case 'Write': return { kept: r?.type === 'update', ...(r?.type === 'update' && diff()) };
      case 'Edit': { const p = r?.structuredPatch?.[0]; return p?.lines ? { patch: p.lines.join('\n'), line: p.newStart, ...diff() } : {}; }
      case 'SendUserFile': { const l = (r?.attachments ?? []).filter(x => typeof x?.path === 'string' && !(x.size === 0 && x.upload_error)); return Array.isArray(r?.attachments) ? { sends: l.map(x => sentOf(x.path, x)) } : {}; }
    }
    return {};
  }
  // 图、视频、音频在哪儿取得到。别的文件没有
  const source = (file, at) => (PIC.test(file) ? { url: meta.pic?.(file, at) } : media(file) ? { media: media(file), url: meta.media?.(file, at) } : {});
  // 递给你的一个文件。图带着宽高：还没读出来就先留好位置，读出来时底下的字不会往下跳
  const sentOf = (file, x = {}) => ({ ...nameOf(file), size: x.size, w: x.image_width, h: x.image_height, kind: PIC.test(file) ? 'image' : /\.html?$/i.test(file) ? 'page' : 'file', ...source(file, now) });

  // ---- 记着的事 ----
  const uses = new Map(), crew = new Map(), born = new Map(), jobs = new Map(), strays = new Map(), flows = new Map();      // 手上的工具；小助手；刚要派的；后台命令和工作流（按任务编号）；清单里有、这边没听见开头的；工作流分哪几步（按启动它的那次工具）
  const lots = new Map(); let lot = 0, nth = 0;                                    // 她一口气叫的几样算一批（lot），ord 是叫的先后：记录里怎么排、发出去的文件摆在哪，都看它，见 client.js 的 seat
  let now = 0, top = -1, on = false, idleAt = 0, room = 0, serial = 0, plan = [], recap = null, files = new Map(), made = new Map(), since = 0, shelf = '[]', heard = new Set(), words = '', from = -1, asking = null, asked = [], planning = null, permit = null, allowed = 0, stopped = false, failed = 0, spent = null, wake = NaN, limits = [], blame = '', told = '', queued = [], tidying = null;
  const undo = new Map(), tasks = new Map(); let mine = false, moved = false, old = false, cut = false, ticked = false, squeezed = false, waits = false, ended = false, atTool = true, midway = false, seg = 0, pinned = '';      // 待办的几样记号，见下面的 pin

  // 工作流分哪几步。names：脚本里先列好的；seen：已经有人在做的。脚本里没列的，插在已经开始的那几步后头，还没轮到的照样排在它后面。还说不出谁在哪一步的时候先不列，不然全是空的：旧的小模组送不来这一项
  const flowOf = id => flows.get(id) ?? flows.set(id, { names: [], seen: [] }).get(id);
  const parts = f => { if (!f.seen.length && !meta.phases) return []; const l = [...new Set(f.names)]; let at = -1; for (const n of f.seen) { const i = l.indexOf(n); if (i < 0) l.splice(++at, 0, n); else at = Math.max(at, i); } return l.map(name => ({ name })); };
  // 从脚本的开头认出一句说明、分哪几步。引号里头的方括号、带反斜杠的引号都不算数
  const Q = String.raw`(['"\`])((?:\\[\s\S]|(?!\1)[^\\])*)\1`, quoted = (s, k) => [...s.matchAll(new RegExp(String.raw`\b${k}\s*:\s*` + Q, 'g'))].map(m => flat(m[2].replace(/\\([\s\S])/g, '$1'))).filter(Boolean);
  const listed = s => (/\bphases\s*:\s*\[((?:(['"`])(?:\\[\s\S]|(?!\2)[^\\])*\2|[^\]'"`])*)\]/.exec(s) ?? [])[1] ?? '';
  const speak = () => { const t = words.trim(); words = ''; if (t) send('say', { text: t }); };
  function begin(id, tool) {
    const u = { id, tool }; uses.set(id, u); lots.set(id, { lot, ord: ++nth }); if (lots.size > 300) lots.delete(lots.keys().next().value); if (tool === 'AskUserQuestion') send('think', { on: true }); if (BACKSTAGE.test(tool)) { u.off = true; return; }
    if (tool === 'Read') u.hold = true; else start(u, {});                        // 读的是字还是图，要等文件名到了才知道，不到一秒
  }
  function start(u, a) { u.hold = false; const v = look(u.tool, a); u.kind = v.kind; send('tool', { id: u.id, at: 'start', ...lots.get(u.id), ...v, live: LIVE.has(v.kind) || undefined }); }
  // 参数一段段到：已经写全的几项照用，正写着的那项只有写文件、写命令才往外放
  function grow(id, so) {
    const u = uses.get(id); if (!u || u.whole || u.off) return; const { a, whole: end } = peek(so), ks = Object.keys(a), last = end ? null : ks[ks.length - 1], sure = Object.fromEntries(ks.filter(k => k !== last).map(k => [k, a[k]]));
    if (u.hold) { if (!end && sure.file_path == null) return; start(u, sure); }
    if (end) { u.whole = true; u.a = a; const v = look(u.tool, a); return send('tool', { id, at: 'input', ...v, kind: undefined, text: v.kind === 'code' && v.op === 'edit' ? '' : v.text, live: false }); }
    const v = look(u.tool, u.kind === 'code' || u.kind === 'run' ? { ...a, file_path: sure.file_path, description: sure.description } : u.tool === 'Workflow' ? a : sure), key = JSON.stringify(v); if (key === u.key) return; u.key = key; send('tool', { id, at: 'grow', ...v, kind: undefined });
  }
  function finish(d, ok) {
    const u = uses.get(d.id), tool = d.tool ?? u?.tool ?? '', a = d.input ?? {}, r = d.result; if (u && !u.off) { if (u.hold) start(u, a); if (!u.whole) grow(d.id, JSON.stringify(a)); } uses.delete(d.id);      // 参数没一段段来过的，这时一次补上
    if (LIST.test(tool)) { ok ? jot(d.id, tool, a) : unjot(d.id); if (d.isOld) { moved = false; pin(); } if (ok && tool === 'TaskCreate') rename(d.id, r?.task?.id); if (ok && u && /__wrap_up$/.test(tool)) wrapped(a); return; }
    if (tool === 'AskUserQuestion') return asking === d.id || /^q/.test(asking ?? '') ? answered(r?.answers ?? a.answers ?? {}, ok ? 'client' : undefined) : undefined;      // q 开头的编号是这边起的：旧小模组说不出是哪道题
    if (tool === 'ExitPlanMode') { if (planning) send('planEnd', { ok, ...lots.get(d.id) }); planning = null; return; }
    if (permit && allowed && !ok) { permit = null; allowed = 0; send('permitEnd', { ok: false }); }      // 你拒绝了，但让她接着干：那件活当场失败
    if (u?.off) return; if (u) send('tool', { id: d.id, at: 'end', ok, ...outcome(tool, r, d.error) }); if (!ok) return;      // 半路才接上的，只听见它做完：手上没这件活，可转到后台的、写好的文件照样算
    const job = r?.backgroundTaskId ?? (tool === 'Monitor' ? r?.taskId : undefined); if (job) launch(job, d.id, a.description, a.command);      // 盯梢（Monitor）也在后台跑，客户端一样列
    if (/^(TaskStop|KillShell)$/.test(tool)) close(String(a.task_id ?? a.shell_id ?? ''), 'stop');
    if (tool === 'Workflow') {
      const s = String(a.script ?? ''), f = flowOf(d.id), name = r?.workflowName ?? a.name ?? zh.of('name')`工作流`, what = r?.summary ?? quoted(s, 'description')[0];
      f.names = a.resumeFromRunId ? [] : quoted(listed(s), 'title'); if (r?.taskId) jobs.set(r.taskId, { key: d.id, name, flow: true, seg }); send('work', { id: d.id, name, what: what ? flat(what) : undefined, state: 'start', ...lots.get(d.id), steps: parts(f) });      // 接着上回跑的，上回做完的几步不会再派人：只列真有人做的，不然会写成"未运行"
    }
    wrote(tool, { ...a, ...u?.a, ...(a.file_path && { file_path: a.file_path }) }, r);      // 做完时带来的那份裁短过，她写的时候一段段来的才是全文
  }
  // files，这一轮改过的文件：她直接写的、改的，用命令改的，小助手改的，算在一起。草稿夹、计划、记忆不算，和客户端一样。
  // 加减几行也照客户端的算法：每回都累上，整份重写的从头数。同一个文件再改，还排在它头一回的位置。born：头一回碰它就是新建；cmd：从头到尾只有命令动过它；gone：删掉了
  const CUT = /…\[(?:共 )?(\d+) (?:字|characters)(?:[，,] ?(\d+) (?:行|lines))?\]$/, long = s => { const n = CUT.exec(s)?.[1]; return n ? zh`${n} 字` : size(s); }, linesOf = s => { const m = CUT.exec(s); return m ? +(m[2] ?? 0) : s.replace(/\n$/, '').split('\n').length; };      // 全文没来过，只有裁短的：按那上面写的字数、行数说
  const whole = file => String(file ?? '').replace(/\\/g, '/'), nameOf = file => ({ name: base(file), path: slash(file), dir: whole(file).split('/').slice(0, -1).join('/') });
  function mark(file, { plus = 0, minus = 0, born, gone, anew, cmd }) {
    if (!file || ASIDE.test(whole(file))) return; const f = nameOf(file), was = files.get(f.path); if (gone && cmd && was?.born && was.cmd) return void files.delete(f.path);      // 命令建的又被命令删了，等于没有
    files.set(f.path, { ...f, plus: plus + (anew ? 0 : was?.plus ?? 0), minus: minus + (anew ? 0 : was?.minus ?? 0), born: was ? was.born : born, gone, cmd: cmd && (!was || was.cmd) });
  }
  // made，整个会话里她写成的、递给你的，最近的排最后。哪些算"输出内容"，照客户端的规矩挑，见 client.js
  const give = (file, more) => { if (!file || (!more?.sent && ASIDE.test(whole(file)))) return; const k = slash(file), was = made.get(k); made.delete(k); made.set(k, { ...was, file: whole(file), at: now, ...more }); };
  // rev：写成以后又改过几回。改的时候对不上原来那段字的（只有裁短的、用命令改的），就当不知道现在的内容，不拿旧的充数
  const reword = (file, text) => { const g = made.get(slash(file)); if (g && (g.text !== undefined || typeof text === 'string')) Object.assign(g, { text, size: typeof text === 'string' ? long(text) : undefined, rev: (g.rev ?? 0) + 1 }); };
  function wrote(rawTool, rawA, r, main = true) {
    const [tool, a] = normTool(rawTool, rawA);
    if (WRITE.test(tool)) {
      const file = a.file_path ?? a.notebook_path, anew = tool === 'Write', born = anew && r?.type !== 'update', d = diffOf(r); mark(file, { plus: born ? linesOf(a.content ?? '') : d.plus, minus: d.minus, born, anew }); if (main && anew) give(file);
      const had = made.get(slash(file))?.text, cut = a.old_string, put = () => a.new_string ?? ''; reword(file, anew ? a.content : !cut || !had?.includes(cut) ? undefined : a.replace_all ? had.replaceAll(cut, put) : had.replace(cut, put));
    }
    if (main && tool === 'SendUserFile') for (const x of r?.attachments ?? []) give(x.path, { sent: true, ...(x.size != null && { size: x.size }) });
    const d = r?.bashEditDiff, has = (k, f) => Array.isArray(d[k]) && d[k].includes(f); if (!Array.isArray(d?.changedFiles)) return;      // 用命令改的：客户端数好了，带在结果里。几条命令撞在一起跑的（shared），同一处会报好几遍，客户端不写行数；小模组的账按时间认得出，以账为准
    d.changedFiles.forEach((f, i) => { const n = d.shared ? null : d.changedLines?.[i], born = has('createdFiles', f), gone = has('deletedFiles', f); mark(f, { plus: n?.added, minus: n?.removed, born, gone, anew: born, cmd: true }); if (gone) made.delete(slash(f)); else reword(f); });
  }
  const outputs = () => [...made.values()].filter(g => isOutput(g.file, { ...meta, sent: g.sent })).reverse().slice(0, OUTPUTS_MAX).map(({ file, at, text, size, rev }) => ({ ...nameOf(file), at, rev, fresh: at >= since, kind: PIC.test(file) ? 'image' : /\.html?$/i.test(file) ? 'page' : 'file', ...source(file, at), text, size }));
  const offer = () => { const l = outputs(), k = JSON.stringify(l.map(f => [f.path, f.at, f.rev])); if (k !== shelf) { shelf = k; send('goods', { files: l }); } };      // 写成一个就当场多一个，不等这一轮做完
  // 小模组自己记着账，有账就照账上的：客户端压缩过、小模组换了新版都不丢；客户端重开过，它先把旧记录里翻得到的补上，几点不知道，记成 1。这边一笔笔攒的，留着看内容，也给没带账的老录制用。没有几点（0）的是从旧记录里翻出来的，账上不一定有，留着；lost 是里头已经不在硬盘上的
  function bill(d) {
    for (const f of d.lost ?? []) made.delete(slash(f)); if (d.files) { files = new Map(); for (const f of d.files) mark(f.path, { plus: f.plus, minus: f.minus, born: f.isNew, gone: f.isGone, cmd: f.isCommand }); }
    if (d.made) { const l = d.made.map(g => [slash(g.path), { ...made.get(slash(g.path)), file: whole(g.path), at: g.at, sent: g.isSent }]), on = new Set(l.map(x => x[0].toLowerCase())); made = new Map([...[...made].filter(([k, g]) => !g.at && !on.has(k.toLowerCase())), ...l]); }      // 大小写写得不一样，也是同一个文件
    offer();
  }

  // ---- 待办 ----
  // 就是客户端钉在最新一条底下的那张单子，规矩和它一样：
  // - 先后从来不动，做完的留在原位。她刚叫出来就算数，不等结果；结果说没成，再退回去。
  // - 一轮好好做完，整张收掉，不留一张全勾的。没做完就停了的（你按了停、出错）留着；后台还有小助手在做，也留着。
  // - 你另起一轮，上一轮的不出来，她又动了它才出来。她忙着时你插了话，先留着，写明是那之前的，她一动就去掉。
  // mine：这个会话用的是客户端的单子，Claude Code 自己那种（TodoWrite、TaskCreate）就不看了；moved：你说完话以后她动过它；old：是你插话之前的；cut：停在半路；
  // ticked：她收尾了，全打勾；squeezed：动过以后对话压缩过；waits：这一轮完了，后台的小助手还没完，或者刚完、还没来叫她；ended：这一轮已经完过了；atTool：她最后在用工具，不是在说话；
  // midway：窗口打开时她正干到一半；seg：你开过几回口（插话也算），后台的小助手只等你最近一回开口以后派的
  const LIST = /^(TodoWrite|TaskCreate|TaskUpdate|update_steps)$|__(update_plan|wrap_up)$/, STATE = { pending: 'todo', in_progress: 'doing', completed: 'done', done: 'done', skipped: 'done', failed: 'todo' };
  const plain = s => flat(String(s ?? '').replace(/`([^`]+)`/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\[([^\]]+)\]\([^)\s]*\)/g, '$1'));      // 客户端那边反引号、加粗、链接都画出来，板子上只写字
  const items = l => (Array.isArray(l) ? l : []).flatMap(x => { const c = x?.content ?? x?.text, text = /^(string|number)$/.test(typeof c) ? plain(c) : ''; return text ? [{ text, status: STATE[x.status] ?? 'todo' }] : []; });
  const away = () => [...crew.values()].some(c => !c.over && c.seg === seg) || [...jobs.values()].some(j => j.flow && !j.state && j.seg === seg), offers = () => !!recap && (stuck(recap) || acts(recap).some(x => (x.action ? x.action !== 'new_session' : x.label)));
  function pin() {
    const l = ticked ? plan.map(x => ({ ...x, status: 'done' })) : plan, left = l.some(x => x.status !== 'done'), at = on || midway, is = l.length > 0 && (at ? moved || (old && left) : moved && (waits || (cut && mine && left && !squeezed)));
    const e = { items: is ? l.map(x => ({ ...x })) : [], still: is && (!at || !moved || (mine && squeezed)), old: is && at && !moved }, key = JSON.stringify(e); if (key !== pinned) { pinned = key; send('todo', e); }      // still：正做着的那条没人在动
  }
  // 按编号改：先打勾，再开始，再往下走一条。"往下走"是勾掉最上面那条正在做的，接着做它底下第一条没做的，底下没有了才回头补上面跳过的
  function steps(l, a) {
    if (Array.isArray(a.items)) return items(a.items).slice(0, 12); l = l.map(x => ({ ...x })); const fits = n => Number.isInteger(n) && n >= 1 && n <= l.length;
    if (Array.isArray(a.done)) for (const n of a.done) if (fits(n)) l[n - 1].status = 'done'; if (fits(a.start)) l[a.start - 1].status = 'doing';
    if (a.advance === true || a.advance === 'true') { const i = l.findIndex(x => x.status === 'doing'); if (i >= 0) l[i].status = 'done'; const x = l.find((x, k) => k > i && x.status === 'todo') ?? l.find(x => x.status === 'todo'); if (x) x.status = 'doing'; } return l;
  }
  function jot(id, tool, a) {
    if (undo.has(id) || !LIST.test(tool)) return; undo.set(id, { plan, moved, old, ticked, squeezed, tasks: [...tasks], anew: Array.isArray(a.items) }); if (undo.size > 40) undo.delete(undo.keys().next().value);
    if (/__wrap_up$/.test(tool)) { if (plain(a.recap) && !away() && ![...uses.values()].some(u => u.id !== id && /^(Agent|Task|Workflow)$/.test(u.tool))) ticked = true; return pin(); }
    if (/__update_plan$/.test(tool)) { mine = true; plan = steps(plan, a); } else if (mine) return;
    else if (tool === 'TodoWrite') plan = items(a.todos);
    else if (tool === 'update_steps') plan = items((a.steps ?? []).map(s => ({ content: s.title ?? s.content, status: s.status })));
    else {
      const k = tool === 'TaskCreate' ? id : String(a.taskId ?? a.task_id ?? ''), was = tasks.get(k), text = plain(a.subject); if (!k || (!text && !was)) return;      // 没听过名字的不上板：客户端重开过的会话，她接着给旧的那几条打勾，名字在旧记录里，这边只看得到编号
      a.status === 'deleted' ? tasks.delete(k) : tasks.set(k, { text: text || was.text, status: a.status ? STATE[a.status] ?? 'todo' : was?.status ?? 'todo' }); plan = [...tasks.values()];
    }
    moved = true; old = ticked = squeezed = false; pin();
  }
  // 没成：退回到叫它之前。这一轮的新单子没写成，上一轮那张也不拿出来接着用
  function unjot(id) {
    const w = undo.get(id); if (!w || [...undo.keys()].pop() !== id) return; ({ plan, moved, old, ticked, squeezed } = w); tasks.clear(); for (const [k, v] of w.tasks) tasks.set(k, v); if (w.anew && !moved && !old) plan = []; pin();
  }
  const rename = (id, to) => { if (to == null || !tasks.has(id)) return; const l = [...tasks].map(([k, v]) => [k === id ? String(to) : k, v]); tasks.clear(); for (const [k, v] of l) tasks.set(k, v); };      // 建好了才知道它几号

  // ---- 小助手和后台 ----
  const HAND = { image: 'read', read: 'read', page: 'read', search: 'search', code: 'write', run: 'run' };
  const doing = (id, tool, text = '', tok) => { const c = crew.get(id); if (!c || c.over) return; Object.assign(c, { tool, text }, tok && { tok }); send('agent', { id, state: 'step', tool, text, tok: c.tok }); };
  function hand(tool, a) {                                                         // 小助手手上这件，写成一行
    if (/^(StructuredOutput|SubagentHandback)$/.test(tool)) return ['write', zh`写结果`]; if (tool === 'ToolSearch') return ['search', zh`加载工具`]; const v = look(tool, a);
    const url = v.url && v.url.replace(/^https?:\/\/(www\.)?/, ''), git = /^github\.com\/[^/]+\/([^/]+)(?:\/(.*))?$/.exec(url ?? ''); return [HAND[v.kind] ?? 'run', clip({ read: v.path, image: v.path, page: git ? `${git[1]} ${git[2] ?? ''}` : url, search: v.q, code: v.path, run: v.name ?? v.cmd }[v.kind] ?? [v.name, v.text].filter(Boolean).join(' '), 80)];
  }
  const leave = (id, state, text) => { const c = crew.get(id); if (!c || c.over) return; c.over = true; send('agent', { id, state, text: clip(String(text ?? '').trim(), chars(600)), tok: c.tok }); if (waits && !away() && (state === 'stop' || offers())) waits = false; pin(); };
  // 做完了又被叫起来接着干的：重新算在跑，从现在数起
  const back = id => { const c = crew.get(id); if (!c?.over) return; c.over = false; c.woke = true; send('agent', { id, state: 'spawn', again: true, name: c.name, flow: c.flow }); };
  // told：客户端真的来说了一声。没来说、只是推出来的，世界里照样当场收，聊天记录等它来说了再写，和客户端一个时候
  const close = (id, state, told = false) => { strays.delete(id); const j = jobs.get(id); if (!j) return false; const anew = j.state !== state; j.state = state; if (j.flow ? anew : anew || told) send(j.flow ? 'work' : 'bg', { id: j.key, state, told: j.flow ? undefined : told }); if (waits && !away() && (state === 'stop' || offers())) waits = false; pin(); return true; };
  const launch = (id, key, say, cmd, ago) => { const name = flat(say) || brief(cmd); strays.delete(id); jobs.set(id, { key, name }); send('bg', { id: key, name, cmd: clip(tidy(String(cmd ?? '')), 600), state: 'start', ago }); };
  // 顺带来的一份"还在跑的"。不在里头的就是跑完了，但没说成没成：等通知三秒，还没来就先算做完；通知后来说是失败，再改过来。
  // 里头有、这边没听见开头的（小助手自己放到后台的，装上小模组以前就开着的），也等三秒再补上：她刚开的那条，工具的结果马上就到
  const alive = list => { if (!Array.isArray(list)) return; for (const [id, j] of jobs) if (!j.state && !list.some(x => x.id === id)) j.gone ??= now; for (const x of list) if (/^(shell|monitor)$/.test(x.type) && x.status === 'running' && !jobs.has(x.id) && !strays.has(x.id)) strays.set(x.id, { at: now, say: x.description, cmd: x.command }); };
  const untidy = () => { if (tidying && tidying !== 'auto') { tidying = null; send('compact', { on: false }); } };      // 你自己叫的压缩，半路停了：后面不会再来"压完了"
  const cost = u => (u ? (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0) : 0);      // 和客户端显示的那个数一个算法
  // 后台任务来说结果的那张条子上写着什么
  function slip(text) {
    const tag = k => new RegExp(`<${k}>([\\s\\S]*?)</${k}>`).exec(text)?.[1].trim(), s = tag('summary') ?? '';
    return { id: tag('task-id'), state: { killed: 'stop', stopped: 'stop', failed: 'fail' }[tag('status')] ?? 'done', name: /"([^"]+)"/.exec(s)?.[1] ?? '', of: /^Agent/.test(s) ? 'agent' : /workflow/i.test(s) ? 'flow' : 'cmd' };
  }
  // 不是你说的话：小助手交回来的报告、别的会话发来的，写"收到消息"；后台任务来说结果的，把那件事收了
  function notice(text, kind) {
    const by = /^\s*<[\w-]*message\b[^>]*\bfrom="([^"]+)"/.exec(text)?.[1]; if (kind === 'scheduled-trigger') return send('mail', { kind: 'tick' }); if (!/^\s*<task-notification>/.test(text)) return send('mail', { text: crew.get(by)?.name ?? (/^[0-9a-f-]{12,}$/.test(by ?? '') ? '' : by) });
    const { id, state, name, of } = slip(text); if (!/<status>/.test(text)) return; if (crew.has(id)) return crew.get(id).woke ? undefined : leave(id, state); if (!close(id, state, true)) send('bg', { id: 'x' + id, state, told: true, name, of });      // 半路才接上的，不知道是哪一件：照通知上写的记一行。被叫起来过的小助手不看条子：迟到的那张说的是上一回，它做完自己会来说
  }
  // 小模组装上之前的旧记录：只有说过的话、做过的事，没有几点几分。写成聊天记录里的一行行，不演。最近这一轮改过的文件、收尾时问你的那句，照样记着
  const acts = r => (Array.isArray(r?.actions) ? r.actions.filter(x => x && typeof x === 'object') : []), stuck = r => r?.blocked === true || r?.blocked === 'true', labels = r => acts(r).map(x => x.label ?? BUTTON[x.action]).filter(Boolean), asks = r => ({ ask: stuck(r) || (acts(r).length && acts(r)[0].action !== 'new_session') ? r.ask : undefined, actions: labels(r), recap: [r.recap].filter(Boolean) });      // 没带按钮的，或者头一个按钮是开新会话的，客户端不摆，这边也不摆
  // 她收尾了：小结归这一轮；问你的那句单独交给导演留着，你开口才收（见 director.js 的 next）
  const wrapped = r => { recap = r; send('next', asks(r)); };
  function past(rows, d = {}) {
    const out = [], row = (text, more) => out.push({ who: 'do', text: text ?? '', ...more }), list = () => { if (files.size) out.push({ who: 'files', text: '', files: [...files.values()] }); files = new Map(); recap = null; };      // list：另开一轮了，前面改过的结一张单子
    // 你上回开口以后她收过的尾，一轮留最后一回，和导演一个算法（见 director.js 的 lay）。at：另开一轮的那封信摆在第几行。你又开口了，才照着摆进记录；最后还没人答的几句交给导演。mid：她手上正忙着，这时来的信不算另开一轮
    let wraps = [], mid = false; const lay = () => { const later = new Set(); for (let k = wraps.length; k--;) { const w = asks(wraps[k].r), end = k === wraps.length - 1; if (w.ask && (end || !later.has(w.ask))) out.splice(end ? out.length : wraps[k].at, 0, { who: 'do', text: w.ask, kind: 'wrap', recap: w.recap, acts: w.actions, left: !end || (!wraps[k].said && w.recap.length > 0) }); later.add(w.ask); } wraps = []; };
    for (const [n, r] of rows.entries()) {
      const batch = r.lot ? { lot: 'p' + r.lot, ord: n + 1 } : {};              // 小模组说得出哪几样是她一口气叫的：文件摆在这一批的最后，和当场看到的一样（见 client.js 的 seat）。带个 p，不和现在的批号撞
      const a = r.input ?? {}, ok = r.error == null, state = ok ? 'done' : 'fail', tool = r.tool ?? '', last = out[out.length - 1]?.it;
      if (r.who === 'you' && MACHINE.test(r.text)) { if (!mid) { list(); if (wraps.length) wraps[wraps.length - 1].at ??= out.length; } row('', { kind: 'mail' }); continue; }
      if (r.who !== 'told') mid = r.who === 'do';                                // 后台报信不算另开一轮
      if (r.who === 'you') { list(); lay(); if (r.text) out.push({ ...r, text: bare(r.text) }); }              // 空的一句：你只发了图
      else if (r.who === 'claude') { out.push(r); if (wraps.length) wraps[wraps.length - 1].said = true; }
      else if (r.who === 'tidy') row('', { kind: 'compact' });
      else if (r.who === 'stop') { if (!last?.cut && !last?.off) out.push({ who: 'mark', text: zh`已停止` }); }
      else if (r.who === 'told') { if (!mid) recap = null; if (!/<status>/.test(r.text)) continue; const s = slip(r.text ?? ''), was = s.of !== 'cmd' && out.findLast(x => x.kind === s.of && (s.of === 'flow' || x.text === s.name)); if (was) was.state = s.state; else row(s.name, { kind: 'bg', of: s.of, state: s.state }); }
      else if (r.who !== 'do') continue;
      else if (/__wrap_up$/.test(tool)) { if (ok) { if (wraps.length && wraps[wraps.length - 1].at == null) wraps.pop(); wraps.push({ r: a }); recap = a; } }
      else if (LIST.test(tool)) { if (ok) jot('p' + n, tool, a); }
      else if (tool === 'AskUserQuestion') { const got = ok ? r.result?.answers ?? a.answers ?? {} : {}; row(a.questions?.[0]?.question, { kind: 'ask', ...batch, list: (a.questions ?? []).map(q => ({ h: q.header, q: q.question, a: String(got[q.question] ?? '') })) }); }
      else if (tool === 'ExitPlanMode') row('', { kind: 'plan', ...batch, end: ok ? '' : 'no' });
      else if (/^(Agent|Task)$/.test(tool)) row(flat(a.name ?? a.description), { kind: 'agent', ...batch, state });
      else if (tool === 'Workflow') row(look(tool, a).text, { kind: 'flow', ...batch, state });
      else if (!BACKSTAGE.test(tool)) { out.push({ who: 'do', it: { ...look(tool, a), ...outcome(tool, r.result, r.error), ...batch, bg: undefined, ok } }); if (ok) wrote(tool, a, r.result); }
    }
    for (const { r, at, said } of wraps) send('next', { ...asks(r), at, said }); if (rows[rows.length - 1]?.who === 'stop' && files.size) out.push({ who: 'files', text: '', files: [...files.values()] });      // 停在你按停的地方：改过的也列出来
    cut = rows[rows.length - 1]?.who === 'stop' && rows[rows.length - 2]?.who !== 'claude'; midway = !!meta.busy; since = Infinity; bill(d); return Object.assign(out, { shut: wraps.length > 0 });            // 早就有的，不算新的。shut：她收过尾，你还没再开口
  }
  const hm = d => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;

  // 她问你：题摆出来；收场了。by：client 是在客户端里答的，world 是在这边答的，没有就是收回了。pile：还没收场的。一次问了好几样，就和客户端一样，一样一样来
  const pile = new Map(), ask = (id, questions) => { pile.set(id, questions ?? []); if (asking) return; asking = id; asked = pile.get(id); send('ask', { id, ...lots.get(id), questions: asked }); };
  const answered = (answers, by) => { if (!asking) return; const id = asking; asking = null; pile.delete(id); send('askEnd', { id, by, answers }); for (const next of pile) return ask(...next); };
  // 从这个窗口送去的话。letters：小模组收到了、客户端还没收下的；queued 里标着 out 的也是，她开始下一步还看不到。landed：说是进去了，可她这一轮没再走下一步，也算看到了
  const letters = new Map(), landed = () => { for (const q of queued) if (q.mail && !q.out) send('aside', { id: q.id, state: 'seen' }); queued = queued.filter(q => !q.mail || q.out); };

  // 体力（额度）：哪一项用完了、几点恢复。过了那个点就当它满了：她睡着的时候不会有新的用量来，得自己看钟；这时候再来一条旧的"用完了"，也不算
  // hit：客户端说是额度的事，上回量的却还剩一点，那就是撞到顶了
  const over = (x, t) => !!x.resetsAt && new Date(x.resetsAt) <= t;
  const fuel = (t, e = {}) => {
    const of = (kind, say) => { const x = limits.find(x => x.kind === kind); if (!x) return; const past = over(x, t), up = x.resetsAt && !past ? new Date(x.resetsAt) : null; return { left: past ? 100 : x.hit ? 0 : 100 - x.percentUsed, reset: up ? say(up) : undefined, up: +(up ?? NaN) }; };
    const five = of('five_hour', hm), week = of('seven_day', x => `${WEEK[x.getDay()]} ${hm(x)}`), dry = [week, five].find(x => x?.left <= 0);
    spent = dry ? { why: 'limit', until: dry.reset } : null; wake = dry?.up ?? NaN; return five || week ? Object.assign(e, { five, week, state: dry ? 'out' : 'ok' }) : e;
  };
  // "这一轮完了"只说出错，不说为什么。为什么另有一句（blame）；没有那句就对一下用量，正好满了就是体力用完。there：跟她说没用，得去客户端里弄好
  const halt = () => {
    fuel(now); if (blame && blame !== 'rate_limit') return { why: 'error', reason: WHY[blame] ?? REASON.error, there: /auth|account|verif|billing|credential|model/.test(blame) || undefined }; if (spent || !blame) return spent ?? { why: 'error', reason: REASON.error }; if (!limits.length) return { why: 'limit' };
    const low = limits.filter(x => /^(five_hour|seven_day)$/.test(x.kind) && x.percentUsed >= 90 && !over(x, now)).sort((a, b) => b.percentUsed - a.percentUsed)[0]; if (!low) return { why: 'error', reason: WHY.rate_limit };
    limits = limits.map(x => (x === low ? { ...x, hit: true } : x)); fuel(now); return spent;
  };
  const why = (e, more) => { told = JSON.stringify(e); if (e.why === 'limit') send('meter', fuel(now)); send('stop', { ...more, ...e }); };
  const fresh = () => stopped && failed && now - failed < 20000, again = () => { if (!fresh()) return; const e = halt(); if (JSON.stringify(e) !== told) why(e, { late: true }); };      // 先说了出错，紧跟着才知道为什么：改个说法
  const turn = (text, same) => { limits = limits.map(({ hit, ...x }) => x); if (!same) seg++; if (!same || (ended && !waits) || offers()) moved = old = ticked = squeezed = false; recap = null; since = now; stopped = false; failed = 0; blame = ''; uses.clear(); on = true; cut = waits = midway = false; send('task', { text, same }); pin(); };      // same：还是上一轮，接着干。后台报信叫醒的；没听见谁开口的，是窗口打开时她已经在干了，也当还是上一轮
  const ON = {
    'prompt.submit'(d) {
      const text = bare(d.text), mine = MINE.has(d.origin?.kind) && !d.isMeta && !MACHINE.test(text), mid = !!d.duringTurn, it = d.mail && queued.find(q => q.mail === d.mail); letters.delete(d.mail);
      if (it) { it.out = false; if (mid) return; queued = queued.filter(q => q !== it); send('aside', { id: it.id, state: 'taken' }); }      // 从这边插的话，"排着"早就写上了。没赶上这一轮的，算新的一轮开的头
      if (mine && mid) { const id = 'a' + ++serial; queued.push({ id, text }); return send('aside', { id, text, state: 'queued' }); }      // 她忙着的时候你插的话
      if (!mid) { const same = d.origin?.kind === 'task-notification'; if (!same) files = new Map(); turn(mine ? text : undefined, same); }      // 后台报信叫醒她的，客户端不算新的一轮，改过的接着往上加
      if (!mine) notice(text, d.origin?.kind);
    },
    // 你插的话，她这时才看到。客户端照你那边的每条消息切一轮：前面改过的先结一张单子，后面的从头记。她说完了才轮到的那句，当你刚说的
    'step.open'(d) {
      if (d.agentId) return back(d.agentId); lot++; let edits = on ? [...files.values()] : []; const came = queued.filter(q => !q.out), first = !on && came.shift(); queued = queued.filter(q => q.out); if (first || came.length) files = new Map();
      if (first) send('aside', { id: first.id, state: 'taken' }); if (!on) turn(first?.text, !first); for (const { id } of came) { send('aside', { id, state: 'seen', edits }); edits = []; } if (came.length) { seg++; old = moved || old; moved = false; pin(); }
      heard = new Set(); words = ''; from = top = -1; send('wait');
    },
    'step.again'(d) { words = ''; from = top = -1; heard = new Set(); for (const id of d.dead ?? []) if (uses.delete(id)) send('tool', { id, at: 'end', ok: true, void: true, live: false }); send('wait'); },      // 断流以后同一步从头再写：前面那半截不算，叫过的工具悄悄撤掉，不说它失败
    'step.block'(d) { if (d.kind !== 'thinking') return; if (!d.agentId) return send('think', { on: true }); back(d.agentId); doing(d.agentId, 'think'); },
    'step.tool'(d) { if (d.agentId) { back(d.agentId); return doing(d.agentId, ...hand(d.name, {})); } speak(); top = d.at; begin(d.id, d.name); },
    // 她"想"的里头带着字的，是写给你看的短句，客户端当正文显示，这里也当她说的话。真在想的那些，来的时候一个字都没有
    'step.piece'(d) { if (d.id) return grow(d.id, d.so); if (!d.so) return; if (d.at !== from) { speak(); from = d.at; } words = d.so; heard.add(d.at); if (d.at < top) speak(); },      // 一段话说没说完，看后面有没有接着来别的；参数写没写完，自己看得出来
    'step.close'(d) {
      if (d.agentId) { const b = d.blocks?.findLast?.(x => x.kind === 'tool'), c = crew.get(d.agentId); if (!c) return; const tok = cost(d.usage); return b ? doing(d.agentId, ...hand(b.name, b.input ?? {}), tok) : void (c.tok = tok || c.tok); }
      for (const b of d.blocks ?? []) if (b.kind !== 'tool' && b.text && !heard.has(b.at)) { speak(); words = b.text; } else if (b.kind === 'tool' && b.input) { grow(b.id, JSON.stringify(b.input)); jot(b.id, b.name ?? '', b.input); } else if (b.text && b.at === from && words) words = b.text;      // 还没说出口的那段，以整步写完的这份为准
      if (room && d.usage) send('meter', { ctx: { pct: cost(d.usage) / room } });      // 客户端隔一阵才量一次；每一步自己带着用了多少，跟着它走就是最新的
      const whole1 = (d.blocks ?? []).filter(b => b.kind !== 'tool' || b.input); if (whole1.length) atTool = whole1[whole1.length - 1].kind === 'tool'; if (cut && stopped && !failed && !atTool) { cut = false; pin(); }      // 话说到一半你按了停："停了"可能比这一步写完早到一点
      if (d.stopReason === 'end_turn') words = ''; else speak();                   // 最后那一大段是总结，收尾时一起给
    },
    'tool.done'(d) { d.agentId ? wrote(d.tool, d.input ?? {}, d.result, false) : finish(d, true); offer(); }, 'tool.failed'(d) { if (!d.agentId) finish(d, false); },
    'tool.stray'(d) { if (uses.has(d.id)) finish({ id: d.id, tool: d.name, error: d.text }, false); },
    'permission.ask'(d) {
      if (d.agentId) { const c = crew.get(d.agentId); if (c) permit = { by: d.agentId, was: [c.tool ?? 'think', c.text ?? ''] }; doing(d.agentId, 'permit', zh`等待批准`); }
      else if (d.tool === 'AskUserQuestion') return asking ? undefined : ask('q' + ++serial, d.input?.questions); else if (d.tool === 'ExitPlanMode') { planning = true; return send('plan', {}); } else permit = {};
      const v = look(d.tool, d.input ?? {}); if (permit) send('permit', { id: 'p' + ++serial, what: clip([crew.get(d.agentId)?.name, v.name ?? v.cmd ?? v.path ?? d.tool].filter(Boolean).join(zh`：`), 120) });
    },
    // 新的小模组说得出是哪道题、怎么收场的，这边也就能答。旧的只有上面那句"要问你"，答完了看工具的结果。response：没选，另外写了一段
    'ask.open'(d) { ask(d.id, d.questions); },
    'ask.shut'(d) { if (d.id !== asking) return void pile.delete(d.id); const got = d.answers ?? {}; answered(!Object.keys(got).length && d.response ? { [asked[0]?.question]: d.response } : got, d.by); },
    // 从这个窗口送去的话。客户端收下了，会当普通的一句再来一遍（带着 mail）；没收下的，在这里说
    'mail.got'(d) { letters.set(d.id, d.text); if (!d.isBusy) return; const id = 'a' + ++serial; queued.push({ id, text: d.text, mail: d.id, out: true }); send('aside', { id, text: d.text, state: 'queued' }); },
    'mail.end'(d) {
      const text = letters.get(d.id), it = queued.find(q => q.mail === d.id); letters.delete(d.id); if (text === undefined || !/^(box|no)$/.test(d.state)) return;
      queued = queued.filter(q => q !== it); send('aside', { id: it?.id ?? d.id, text, state: d.state === 'box' ? 'boxed' : 'refused', slash: d.why === 'command' || undefined });
    },
    'session.state'(d) { if (d.status === 'busy' && permit) allowed = now; idleAt = d.status === 'idle' && on ? now : 0; if (d.status === 'idle' && midway) { midway = false; pin(); } },      // 是批了还是拒了，看紧跟着来的那一笔
    'interrupt'(d) {
      untidy(); landed(); on = false; bill(d);
      if (permit) send('permitEnd', { ok: false }); if (asking) pile.clear(); answered({}); if (planning) send('planEnd', { ok: false });
      permit = planning = null; allowed = 0; words = ''; if (!stopped) { stopped = true; send('stop', { why: 'interrupt', edits: [...files.values()] }); } cut ||= atTool; pin();
    },
    'turn.complete'(d) {
      if (d.agentId) return leave(d.agentId, d.isAborted || d.reason === 'aborted' ? 'stop' : d.reason === 'answer' ? 'done' : 'fail', d.answer);
      untidy(); landed(); on = false; cut ||= d.reason === 'error' || (!!d.isAborted && atTool); waits = away(); ended = true; pin(); if (stopped) return; bill(d); const edits = [...files.values()]; if (d.isAborted) { stopped = true; return send('stop', { why: 'interrupt', edits }); }
      if (d.reason !== 'answer') { stopped = true; const e = d.reason === 'error' ? halt() : { why: 'error', reason: REASON[d.reason] ?? d.reason }; if (d.reason === 'error') failed = now; return why(e, { edits }); }
      const full = String(d.answer ?? '').trim(), first = full.split(/\n\s*\n/)[0]; words = '';
      send('done', { recap: [recap?.recap ?? first].filter(Boolean), full: full || undefined, files: outputs().filter(f => f.fresh), edits });      // files：这一轮新写成的、递给你的；edits：这一轮改过的
    },
    'job.end'(d) { const { id, state } = slip(d.text ?? ''); close(id, state); },
    'ledger'(d) { bill(d); },                                                    // 写过、递过的，小模组查出有的已经不在硬盘上了，补送一次
    'stop'(d) { alive(d.background); }, 'subagent.stop'(d) { alive(d.background); },
    'agent.spawn'(d) { born.set(`${d.toolUseId}/${d.workflow?.agentIndex ?? ''}`, d); },
    'agent.spawned'(d) {
      if (!d.agentId) return;                                                    // 没派成的，不算有这么一个
      const s = born.get(`${d.toolUseId}/${d.agentIndex ?? ''}`) ?? {}, flow = d.toolUseId && (s.workflow || flows.has(d.toolUseId)) ? d.toolUseId : undefined, name = s.name || s.description || s.type || zh.of('name')`小助手`, was = crew.get(d.agentId); if (was?.over) return back(d.agentId); crew.set(d.agentId, { name, flow, seg });      // 工作流里的，可能比"启动了工作流"那一声先到
      send('agent', { id: d.agentId, name, what: flow ? undefined : clip(flat(String(s.prompt ?? '').trim().split('\n')[0]), chars(90)), flow, state: 'spawn', ...lots.get(d.toolUseId) }); if (meta.phases?.[d.agentId]) this['agent.phase']({ agentId: d.agentId, phase: meta.phases[d.agentId] });
    },
    // 工作流里的这个智能体属于哪一步：比开工晚零点几秒才知道
    'agent.phase'(d) { const id = crew.get(d.agentId)?.flow, name = flat(d.phase); if (!id || !name) return; const f = flowOf(id); if (!f.seen.includes(name)) f.seen.push(name); send('work', { id, steps: parts(f) }); send('agent', { id: d.agentId, step: name }); },
    'agent.report'(d) { leave(d.agentId, d.status === 'completed' ? 'done' : d.status === 'stopped' ? 'stop' : 'fail', d.text); },
    'agent.look'(d) { const c = crew.get(d.id); if (c && !c.over && d.tokenCount > (c.tok ?? 0)) doing(d.id, c.tool ?? 'think', c.text ?? '', d.tokenCount); },
    'session.measure'(d) {
      const c = d.context, e = {}, win = c?.window ?? c?.limit, tok = c?.tokens ?? c?.used; room = win ?? room;
      if (win && tok != null) e.ctx = { pct: tok / win };      // 还没回过一次话、刚压缩完：客户端也不知道用了多少
      if (d.rateLimits?.length) { limits = d.rateLimits.map(x => ({ ...x, hit: !!limits.find(o => o.hit && o.kind === x.kind && o.resetsAt === x.resetsAt && x.percentUsed >= o.percentUsed) })); if (fresh()) halt(); fuel(now, e); }
      send('meter', e); again();                                                   // 满了的消息，可能比"出错"晚一步才到
    },
    'stop.failure'(d) { blame = d.error ?? ''; again(); },
    // 压缩：自动的那种，"开始"来得特别早，她照样接着干好几分钟，所以先不演；真压完了，短短演一下。你自己叫的压缩，开始就演
    'compact.start'(d) { tidying = d.trigger ?? 'auto'; if (tidying !== 'auto') send('compact', { on: true }); },
    'compact.end'() { if (tidying === 'auto') send('compact', { on: true }); tidying = null; send('compact', { on: false, ok: true }); squeezed = true; pin(); },
  };
  return {
    past,
    take(r) { if (r.e !== 'interrupt' && r.e !== 'session.state') this.tick(r.t); now = r.t; ON[r.e]?.(r.d ?? {}); },
    tick(t) {
      if (spent && t >= wake) { failed = 0; send('meter', fuel(t)); }                // 到点了，体力回来
      if (allowed && t - allowed > 40) { allowed = 0; const { by, was } = permit ?? {}; permit = null; send('permitEnd', {}); if (by) doing(by, ...was); }      // 说了"接着干"：框收了。批了是这一句，拒绝了但让她换个办法也是这一句，所以不演批没批；真拒绝的，那件活后面会写"已拒绝"
      for (const [id, j] of jobs) if (j.gone && !j.state && t - j.gone > 3000) close(id, 'done');
      for (const [id, s] of strays) if (t - s.at > 3000) launch(id, id, s.say, s.cmd, (t - s.at) / 1000);
      if (on && idleAt && t - idleAt > 1500) { on = false; idleAt = 0; waits = away(); ended = true; pin(); send('done', { recap: [], files: [] }); }      // 客户端说已经闲下来了，却一直没等到"这一轮完了"：不能让她一直装作在干活
    },
  };
}
