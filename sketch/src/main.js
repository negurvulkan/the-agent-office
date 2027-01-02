// 启动和主循环。每个模块导出 init(W)，返回自己的接口；有 update(dt, t) 的每帧会被调用。
import { W, bus, runJobs, after, v3, FONT, needFont, catchUp } from 'cw/core.js';
import { finish, PROPS } from 'cw/layout-kit.js';
import { drawPlan } from 'cw/plan.js';
import { zh, EN } from 'cw/lang.js';

const ORDER = ['stage', 'city', 'room', 'zones', 'boss', 'desks', 'gear', 'screens', 'label', 'hero', 'clawd', 'mouse', 'player', 'ui', 'sound', 'director', 'demo'];
const boot = document.getElementById('boot'), bootMsg = document.getElementById('bootmsg');
const say = s => { if (bootMsg) bootMsg.textContent = s; };
// 进度条用 transform 和 animate 画：建模型时主线程会停几百毫秒，这两样照样在动，不像死机
const bar = document.querySelector('#bootbar i'); let far = 0; const prog = k => { far = Math.max(far, k); if (bar) bar.style.transform = `scaleX(${(0.06 + 0.94 * far).toFixed(3)})`; };
if (bar) {
  Object.assign(bar.style, { width: '100%', transformOrigin: '0 50%', transform: 'scaleX(.06)', transition: 'transform .45s cubic-bezier(.2,.6,.3,1)' }); const glint = document.createElement('span'); bar.parentNode.style.position = 'relative'; bar.parentNode.append(glint);
  glint.style.cssText = 'position:absolute;inset:0;background:linear-gradient(100deg,transparent 35%,rgba(255,248,236,.75) 50%,transparent 65%);transform:translateX(-100%)'; if (!matchMedia('(prefers-reduced-motion: reduce)').matches) glint.animate([{ transform: 'translateX(-100%)' }, { transform: 'translateX(100%)' }], { duration: 1300, iterations: Infinity, easing: 'ease-in-out' });
}
const breathe = () => new Promise(res => { const id = setTimeout(res, 60); requestAnimationFrame(() => { clearTimeout(id); setTimeout(res); }); });      // 让开门画面画一下再接着干；窗口在后台时没有下一帧，靠定时器走
const soon = (p, ms) => Promise.race([p, new Promise(res => setTimeout(res, ms))]);
// 等画面连着四帧都不顿，最多等一秒半
const calm = async () => { const t0 = performance.now(); for (let n = 0, l = t0; n < 4 && l - t0 < 1500 && !document.hidden;) { await breathe(); const t = performance.now(); n = t - l < 45 ? n + 1 : 0; l = t; } };
const problems = [], hints = [];
const note = (where, e) => { const m = `${where}: ${String(e?.message ?? e)}`; if (problems.length < 60) problems.push(m); console.error(m, e?.stack ?? ''); };
W.note = note; W.breathe = breathe;
addEventListener('error', e => note('页面', e.error ?? e.message));
addEventListener('unhandledrejection', e => note('异步', e.reason));

W.reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
if (W.embed) document.documentElement.classList.add('embed');
// 画质：W.low 是省电。你自己选的，记在这个窗口里，下次一打开就是。自动换的（auto）头一回只管这一次，免得电脑一时忙，以后就一直是低的；
// 下次打开又吃力，才记成省电。网址写了 ?q= 的听网址
let picked = W.q.get('q'), once = false; try { picked ??= localStorage.getItem('cw-quality'); } catch { /* 读不了就当没选过 */ }
if (picked === 'once') { once = true; picked = null; }
W.low = picked === 'low';
W.setLow = (v, auto) => { W.low = v; tired = -1; try { localStorage.setItem('cw-quality', auto && !once ? 'once' : v ? 'low' : 'high'); } catch { /* 存不下就这一回有效 */ } W.mods.stage?.quality?.(v ? 'low' : 'high'); };
const only = W.q.get('only')?.split(',');           // 调试用：?only=city,room 只开这几个

// ---------- 四版布局 ----------
// 先整份读；有哪一版写坏了，就一版一版单独读，坏的记进 problems，别的照样能看
async function readLayouts() {
  try { return (await import('cw/layout.js')).LAYOUT; }
  catch (e) { note('布局总表', e); const out = {}; for (const id of 'abcd') { try { out[id] = finish((await import(`cw/layout-${id}.js`)).default); } catch (e2) { note(`布局 ${id}`, e2); } } return out; }
}
// 查一版数据缺了什么、有没有写错的数字。hints 是能自己补上的，不算错
function check(L) {
  const bad = [], hint = [], num = (v, path) => { if (!Number.isFinite(v)) bad.push(`${path} 应该是数字`); }, need = (o, path, keys) => { if (!o) return bad.push(`缺 ${path}`); for (const k of keys) num(o[k], `${path}.${k}`); };
  for (const k of ['id', 'name', 'line']) if (!L[k]) bad.push(`缺 ${k}`); need(L.room, 'room', ['h']); need(L.boss, 'boss', ['x', 'z', 'ry', 'r', 'deep', 'arc', 'plat', 'lift', 'work', 'talk', 'read', 'team']); need(L.start, 'start', ['x', 'z']); need(L.tower, 'tower', ['az']);
  if (!(L.walls?.length >= 3)) bad.push('walls 至少要三段'); else L.walls.forEach((w, i) => { const n = L.walls[(i + 1) % L.walls.length]; if (Math.hypot(w.b[0] - n.a[0], w.b[1] - n.a[1]) > 0.01) bad.push(`walls[${i}] 和下一段没接上`); if (w.ux * n.uz - w.uz * n.ux < -1e-3) bad.push(`walls[${i}] 之后往里凹了，外墙要是凸的`); });
  if (L.desks?.length !== 15) bad.push(`工位有 ${L.desks?.length ?? 0} 个，应该是 15`); L.desks?.forEach((t, i) => { need(t, `desks[${i}]`, ['x', 'z', 'ry', 'y']); if (Number.isFinite(t.x) && !L.inside(t.x, t.z)) bad.push(`desks[${i}] 在墙外`); });
  if (new Set(L.order).size !== L.desks?.length) bad.push('order 要把每个工位各写一次');
  for (const k of ['big', 'board', 'vend', 'lift', 'sessions', 'flow', 'door', 'crewDoor']) need(L.items?.[k], `items.${k}`, ['x', 'z', 'ry', 'w']); need(L.items?.credit, 'items.credit', ['x', 'y', 'z', 'ry']);
  for (const k of ['window', 'screen', 'board', 'crew', 'lift']) need(L.anchors?.[k], `anchors.${k}`, ['x', 'z', 'ry']);
  for (const k of ['board', 'talk', 'screen', 'crew', 'small', 'side', 'window']) { const c = L.cams?.[k]; if (!c && (k === 'side' || k === 'window')) { hint.push(`cams.${k} 没写，先按环台和窗自己算一个`); continue; } if (!c) { bad.push(`缺 cams.${k}`); continue; } for (const n of ['pos', 'look']) if (!(c[n]?.length === 3 && c[n].every(Number.isFinite))) bad.push(`cams.${k}.${n} 应该是三个数字`); }
  for (const k of ['day', 'dusk', 'night']) if (!(L.sun?.[k]?.length === 3)) bad.push(`缺 sun.${k}`); L.props?.forEach((p, i) => { need(p, `props[${i}]（${p.k}）`, ['x', 'z', 'ry']); if (!PROPS[p.k]) bad.push(`props[${i}]：目录里没有 ${p.k}`); });
  for (const k of ['pros', 'cons']) if (L[k] !== undefined && !Array.isArray(L[k])) bad.push(`${k} 应该是数组`);
  return { bad, hint };
}
async function pickLayout() {
  const all = W.layouts = await readLayouts(), want = W.q.get('layout') ?? 'a', ok = {};
  for (const [id, L] of Object.entries(all)) { let r; try { r = check(L); } catch (e) { r = { bad: [String(e?.message ?? e)], hint: [] }; } ok[id] = !r.bad.length; for (const m of r.bad) if (problems.length < 60) problems.push(`布局 ${id}：${m}`); hints.push(...r.hint.map(m => `布局 ${id}：${m}`)); }
  W.layout = all[want] ?? all.d ?? Object.values(all)[0]; if (!W.layout) throw new Error('四版布局的数据都没读到');
  if (all[want] ? !ok[want] : W.q.has('layout')) bus.on('ready', () => W.mods.ui?.toast?.({ title: all[want] ? zh`${all[want].name}：数据有问题` : zh`没有"${want}"这一版，先看${W.layout.name}`, text: all[want] ? problems.find(p => p.startsWith(`布局 ${want}`)) : '', level: 'fail', safe: true }));
  W.anchors = W.layout.anchors;
}

// ---------- 开门画面：标题、进度条，底下淡入当前这一版的平面图和名字 ----------
let card = null;
function showCard(L) {
  if (!boot) return; card?.remove(); card = document.createElement('div'); card.style.cssText = 'position:absolute;left:50%;bottom:max(24px,7vh);transform:translateX(-50%);display:grid;justify-items:center;gap:8px;opacity:0;transition:opacity .4s;text-align:center;width:min(92vw,620px)';
  const h = Math.min(190, innerHeight * 0.43 - 175), c = document.createElement('canvas'), n = document.createElement('div'), s = document.createElement('div'); c.style.cssText = `width:${h * 1.25}px;height:${h}px`; n.textContent = L.name; n.style.cssText = `font:400 24px/1.2 ${FONT.head}`; s.textContent = L.line; s.style.cssText = 'font-size:14px;line-height:1.6';
  card.append(...(h > 70 ? [c] : []), n, ...(innerHeight > 420 ? [s] : [])); boot.append(card); try { drawPlan(c, L, { w: h * 1.25, h, labels: false, cam: false, bg: null, pad: 0.1 }); } catch (e) { note('平面图', e); }
  requestAnimationFrame(() => { card.style.opacity = 1; });
}
// 换一版：开门画面从左往右盖上来，盖严了才换网址。底色和下一页的开门画面一样，中间不会闪
let leaving = false;
W.swapLayout = (id, extra = {}) => {
  const L = W.layouts?.[id]; if (!L || leaving || !boot) return false; leaving = true;
  const q = new URLSearchParams(location.search); q.set('layout', id); for (const [k, v] of Object.entries(extra)) v == null ? q.delete(k) : q.set(k, v);
  card?.remove(); const sk = document.getElementById('bootskip'); if (sk) sk.hidden = true; if (bar) { bar.style.transition = 'none'; bar.style.transform = 'scaleX(.06)'; } say(zh`正在换到 ${L.name}…`);
  if (!boot.isConnected) document.body.append(boot); boot.style.transition = 'none'; boot.classList.remove('gone'); boot.style.clipPath = 'polygon(-40% 0,-14% 0,-26% 100%,-40% 100%)'; void boot.offsetWidth; boot.style.transition = W.reduce ? 'none' : 'clip-path .34s cubic-bezier(.3,.7,.3,1)'; boot.style.clipPath = 'polygon(-40% 0,126% 0,114% 100%,-40% 100%)';
  setTimeout(() => location.assign('?' + q), W.reduce ? 30 : 380); return true;
};
addEventListener('pageshow', e => { if (e.persisted && leaving) { leaving = false; boot.style.clipPath = ''; boot.classList.add('gone'); } });      // 按浏览器的"后退"回来：把盖着的揭开

const SAY = { stage: zh`正在布灯…`, city: zh`正在搭东京…`, room: zh`正在装玻璃铺地毯…`, zones: zh`正在摆会议室和茶水间…`, boss: zh`正在抬总管的大桌子…`, desks: zh`正在收拾十五个工位…`, gear: zh`正在接电梯和贩卖机…`, hero: zh`正在请她过来…`, clawd: zh`小助手正在换衣服…` };
// 演示里会出现的字先取好：网页字体是一小段一小段下载的，不然演到一半才来，屏幕要重画
async function letters() {
  const all = new Set(), eat = (v, d = 0) => { if (typeof v === 'string') for (const c of v) all.add(c); else if (v && typeof v === 'object' && d < 6) for (const k in v) eat(v[k], d + 1); };
  try { eat({ ...await import('cw/demo-data.js') }); eat((await import('cw/crew.js')).CREW); eat((String((await import('cw/demo.js')).init).match(/'[^'\n]*'|`[^`]*`/g) ?? []).join('')); } catch { return ''; }
  const s = (EN ? [...all].filter(c => c < '\u2e80') : [...all]).join('') + (EN ? '' : '工作室想问你一下交给你了体力用完先停在这会话待办项目总览小助手个在忙都空着后台任务没有上下文约还知道件跑做失败星期日一二三四五六月命令行够输出内容新增未查看另有条看全部正完剩进行运已停止思考编辑读取搜索查图片分派接收结等待子响应回答模型压缩示工位满门口闲秒耗时准备失连接断开确认未显使用工具网页名单'); await Promise.all([`700 24px ${FONT.body}`, `500 24px ${FONT.body}`, `48px ${FONT.head}`, `500 20px ${FONT.code}`].map(f => needFont(f, s))); return s;
}
let open = false;                                                            // 开门前不画：画一遍就要等着色器编译，开门画面会卡住
async function start() {
  const names = ORDER.filter(n => !only || only.includes(n) || n === 'stage'), code = Object.fromEntries(names.map(n => [n, import(`cw/${n}.js`)])); for (const n of names) code[n].catch(() => {});      // 代码一起取，不一个个排队等
  if (code.hero && W.q.get('hero') !== '0') for (const s of ['three/addons/loaders/GLTFLoader.js', '@pixiv/three-vrm']) import(s).catch(() => {});
  try { await pickLayout(); } catch (e) { note('布局', e); return bootFail(zh`布局数据没读到`); }
  say(zh`正在取字体…`); const text = letters(); await soon(Promise.all([needFont(`48px ${FONT.head}`, EN ? 'abc' : '工作室想问你一下交给你了体力用完先停在这'), needFont(`700 24px ${FONT.body}`, EN ? 'abc' : '会话待办'), needFont(`500 20px ${FONT.code}`, 'abc')]), 1500);   // 字体慢就先开门，到了会自动重画
  if (!W.embed) showCard(W.layout);
  for (const [i, name] of names.entries()) {
    prog(0.6 * i / names.length); say(SAY[name] ?? zh`马上就好…`); await breathe();
    try { const m = await code[name]; W.mods[name] = (await m.init(W)) ?? {}; liveMods = null; if (name === 'gear') for (const k in W.mods.gear) if (k !== 'update') (W.mods.room ??= {})[k] = W.mods.gear[k]; } catch (e) { note(name, e); W.mods[name] = {}; liveMods = null; }
    if (name === 'stage' && !W.renderer) return bootFail(zh`这个浏览器画不了三维画面。换新版 Edge 或 Chrome，或者在浏览器设置里打开"图形加速"再试`);
    if (['room', 'desks', 'gear', 'clawd'].includes(name)) W.mods.stage?.ready?.(W.scene);                    // 不等它：显卡驱动在别的线程编译，这边接着搭
  }
  await heroHere(); await soon(text, 1500).then(s => W.mods.screens?.letters?.(s ?? '')); catchUp(1e3);
  prog(0.8); say(zh`正在开灯…`); W.mods.label?.thing?.('warm', { text: '', pos: [0, -9, 0], near: 0.01 }); try { await W.mods.stage?.warm?.(k => prog(0.8 + 0.18 * k)); } catch (e) { note('预热', e); }      // 'warm' 是一条永远看不见的字：留着它，悬浮字的着色器就不会被扔掉重编
  if (!frozen) for (let t = 0; t < 1; t += 1 / 30) step(1 / 30);              // 椅子、灯光、名牌先走到位，开门就是平稳的
  // 界面彩排。开门画面透一丁点（看不出来）：完全不透的话，浏览器知道底下看不见，就不画了
  if (boot && !W.embed && !W.q.has('shot') && !document.hidden) { say(zh`正在收拾界面…`); const end = performance.now() + 8000; boot.style.transition = 'none'; boot.style.opacity = 0.996; await breathe(); try { await W.mods.ui?.warm?.(() => calm().then(() => performance.now() < end)); } catch (e) { note('界面彩排', e); } boot.style.opacity = ''; void boot.offsetWidth; boot.style.transition = ''; }
  W.mods.stage?.render?.(); await W.mods.stage?.settle?.();                  // 显卡手上的活干完再开门，不然头一秒会顿
  open = true; W.ready = true; bus.emit('ready'); prog(1); for (let i = 0; i < 4; i++) await breathe(); await W.mods.stage?.settle?.();
  if (W.embed || W.q.has('shot')) boot?.remove(); else boot?.classList.add('gone'); since = performance.now();
}
// 开门前等她到。机器慢、等不及可以先进去
function heroHere() {
  const h = W.mods.hero, skip = document.getElementById('bootskip'); if (!h || h.loaded !== false || h.failed || W.q.get('hero') === '0') return;
  say(zh`正在请她过来…`); if (skip) skip.hidden = false;
  return new Promise(res => { const off = bus.on('hero:load', p => { prog(0.6 + 0.2 * p); say(zh`正在请她过来… ${Math.round(p * 100)}%`); if (p >= 1) { off(); res(); } }); if (skip) skip.onclick = () => { off(); res(); late(h); }; });
}
// 先进来了、她后到：先藏着把她的着色器编译好，再露面；影子用的是另一套，晚几帧再开，免得到的那一下全屋一顿
function late(h) {
  const off = bus.on('hero:load', async p => {
    if (p < 1) return; off(); const o = h.vrm?.scene; if (!o) return; const cast = []; o.traverse(m => { if (m.castShadow) { m.castShadow = false; cast.push(m); } });
    o.visible = false; const tex = new Set(); o.traverse(m => { for (const x of [m.material ?? []].flat()) for (const u of Object.values(x.uniforms ?? {})) if (u?.value?.isTexture && u.value.image && !u.value.isRenderTargetTexture) tex.add(u.value); });
    try { await W.mods.stage.ready(o); for (const x of tex) { W.renderer.initTexture(x); await breathe(); } } finally { o.visible = true; after(0.2, () => { for (const m of cast) m.castShadow = true; W.mods.stage.shadows?.(); }); }
  });
}

let liveMods = null;
const live = () => (liveMods ??= ORDER.map(n => W.mods[n]).filter(m => m?.update));
const bad = new Map();                                                       // 哪个模块连着出错几帧。偶尔一帧跳过就好，连着 30 帧才停它，并说一声
export function step(dt, real = dt, ui = real) {
  W.dt = dt; W.t += dt; W.ut += ui; runJobs();                                  // W.ut：界面的时间，重演停住时照走。画得慢的电脑也照真时间走，不然刚出来那一下不收按键，会拖成好几秒
  for (const m of live()) {
    if (!m.update) { liveMods = null; continue; }
    try { m.update(m === W.mods.player ? real : dt, W.t); if (bad.size) bad.delete(m); }      // 重演快进、暂停的时候，你的镜头照常
    catch (e) { const n = (bad.get(m) ?? 0) + 1; bad.set(m, n); if (n === 1) note('update', e); if (n >= 30) { m.update = null; liveMods = null; W.mods.ui?.banner?.(zh`画面出错了，刷新一下`); } }
  }
}

let last = performance.now(), frozen = W.q.has('freeze');
// 慢就自动省电：连着三秒平均每帧超过 24 毫秒，而且量下来真是画得慢。有时是浏览器只给这么多帧（省电模式、远程桌面、面板没露出来），降画质也没用。
// 开头几秒、窗口在后台或没点着、自己限了帧数的时候都不算；偶尔顿一大下的也不算，连着两帧都顿半秒以上才算
let since = Infinity, slow = 0, tired = picked ? -1 : 0, prev = 0;
function watch(gap, now) {
  const blip = gap > 500 && prev <= 500; prev = gap;
  if (tired < 0) return; if (now - since < 4000 || frozen || document.hidden || !document.hasFocus() || (W.fps ?? 60) < 50 || blip) { slow = tired = 0; return; }
  slow += gap; tired++; if (slow < 3000) return; const mean = slow / tired; slow = tired = 0;
  if (mean <= 24) return; if ((W.mods.stage?.cost?.() ?? 99) < 14) { since = now + 20000; return; }
  W.setLow(true, true); W.mods.ui?.toast?.({ title: zh`电脑有点吃力，已换省电画质`, text: zh`想换回来：按 Esc，设置`, safe: true, sec: 6 });
}
// 收着鼠标转头时多画几帧才跟手，最多 120；但显卡至多忙一半，不跟客户端抢
let quick = 0; bus.on('mouse', v => { if (v) quick ||= Math.min(120, Math.max(60, 500 / (W.mods.stage?.cost?.() ?? 9))); });
// 慢帧账：你正看着的时候，哪一刻顿了超过十分之一秒、当时她在干什么、我们自己的代码占了几毫秒（剩下的是浏览器和显卡）。只记最近六十笔，存在这个窗口自己那儿，查卡顿时翻
const slows = W.slows = []; let mine = 0, seen = false, slowDirty = false, slowSaveTid = 0, lastSlowSave = 0;
function flushSlows() {
  slowSaveTid = 0;
  if (!slowDirty) return;
  slowDirty = false;
  lastSlowSave = performance.now();
  try { localStorage.setItem('cw-slow', JSON.stringify(slows)); } catch { /* 存不下就算了 */ }
}
function scheduleSlowSave() {
  slowDirty = true;
  if (slowSaveTid) return;
  const delay = Math.max(250, 2000 - (performance.now() - lastSlowSave));
  slowSaveTid = setTimeout(() => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(flushSlows, { timeout: 2000 });
    else flushSlows();
  }, delay);
}
function jot(gap) { slows.push([new Date().toTimeString().slice(0, 8), Math.round(gap), Math.round(mine), W.mods.director?.now ?? '']); if (slows.length > 60) slows.shift(); scheduleSlowSave(); }
function loop(now) {
  requestAnimationFrame(loop);
  if (W.pausedRender) { last = now; return; }
  const cap = W.embed ? (W.fps ?? 18) : (document.hasFocus() ? (W.fps ?? (W.mods.mouse?.on ? quick : 60)) : 30);                      // 300 Hz 的屏也只画该画的
  const gap = 1000 / cap; if (now - last < gap - 1.5) return;
  const eyes = open && !document.hidden && document.hasFocus(); if (eyes && seen && now - last > 100 && now - last < 3e4) jot(now - last); seen = eyes;      // 半分钟以上的是电脑睡着了，不算
  const took = (now - last) / 1000, real = Math.min(0.1, took), dt = Math.min(0.1, took * (W.rate ?? 1)); watch(now - last, now); last = now;      // W.rate：重演时快进几倍，0 是停住
  if (!open || !W.mods.stage?.render) return;
  const t0 = performance.now(); if (!frozen) step(dt, real, Math.min(1, took));
  W.mods.stage.render(); (async () => { for (let i = 0; i < 8; i++) await null; mine = performance.now() - t0; })();      // 她的动作排在这一帧后头接着跑，也算我们的
}
if (W.embed) {
  addEventListener('message', e => {
    if (e.origin !== location.origin || !e.data || typeof e.data !== 'object') return;
    if (e.data.type === 'ao:embed-fps') {
      const f = Number(e.data.fps);
      if (Number.isFinite(f) && f >= 5 && f <= 60) W.fps = f;
    } else if (e.data.type === 'ao:embed-camera') {
      W.embedCam = String(e.data.cam || 'board');
      bus.emit('embed:camera', W.embedCam);
    } else if (e.data.type === 'ao:embed-session') {
      W.embedSession = String(e.data.sessionId || '');
      bus.emit('embed:session', W.embedSession);
    } else if (e.data.type === 'ao:embed-time' && e.data.time) {
      W.mods.stage?.setTime?.(e.data.time, false);
    }
  });
}
addEventListener('visibilitychange', () => { seen = false; if (document.hidden) flushSlows(); });      // 被挡住、收起来的时候本来就一帧不画，不算
addEventListener('pagehide', flushSlows);
requestAnimationFrame(loop);

// 调试和截图用。截图时：CW.freeze() 停表，CW.skip(秒) 快进，CW.view(...) 摆镜头
const hold = { on: false, p: v3(), t: v3(), fov: 50 };
W.holdCamera = hold;
window.CW = {
  W, bus, step, problems, hints, get m() { return W.mods; },
  freeze: (v = true) => { frozen = v; return W.t; },
  skip: async (sec, dt = 1 / 30) => { const was = frozen; frozen = true; for (let t = 0; t < sec; t += dt) { step(dt); for (let i = 0; i < 6; i++) await null; } frozen = was; last = performance.now(); return +W.t.toFixed(2); },
  view: (x, y, z, tx, ty, tz, fov = 50) => { hold.on = true; hold.p.set(x, y, z); hold.t.set(tx, ty, tz); hold.fov = fov; applyHold(); W.mods.label?.update?.(0); return true; },
  cam: n => { const c = W.layout.cams[n]; return c ? CW.view(...c.pos, ...c.look, c.fov) : 'no cam ' + n; },                      // 摆到布局里写好的机位
  orbit: (x, y, z, dist = 3, az = 30, el = 15, fov = 45) => { const a = az * Math.PI / 180, e = el * Math.PI / 180; return CW.view(x + Math.sin(a) * Math.cos(e) * dist, y + Math.sin(e) * dist, z + Math.cos(a) * Math.cos(e) * dist, x, y, z, fov); },      // 绕着一点看：az 0 是从 +z 那边看过来
  desk: (i, dist = 2, az = 150, el = 28, fov = 45) => { const t = W.layout.desks[i]; return CW.orbit(t.x, t.y + 0.85, t.z, dist, t.ry * 180 / Math.PI + az, el, fov); },      // 看第 i 个工位：az 0 是从桌子正面，180 是从他背后
  release: () => { hold.on = false; },
  time: (n, instant = true) => W.mods.stage.setTime(n, instant),
  layout: id => W.swapLayout(id),
};
function applyHold() { const c = W.camera; c.position.copy(hold.p); c.lookAt(hold.t); if (c.fov !== hold.fov) { c.fov = hold.fov; c.updateProjectionMatrix(); } }
bus.on('hero:fail', () => { if (open) W.mods.ui?.toast?.(W.mods.hero.lost()); });      // 你先进来了、她没来成；开门前就没读到的，由演示那边说
bus.on('ready', () => { const f = W.mods.player; const u = f?.update; if (f) f.update = (dt, t) => { if (hold.on) applyHold(); else u?.call(f, dt, t); }; liveMods = null; });
start();
