// 给玩家看内容的平面：墙上的大屏、待办白板、桌上的两块屏。
// 屏上只画调用方给的真内容；缺什么就空着，不补假的。
import { THREE, W, bus, PAL, FONT, group, add, contact, clamp, lerp, damp, ease, tween, after, numByTime, clockNow, smooth, rng, v3, ruler, wrapText as rawWrap } from 'cw/core.js';
import { zh, EN } from 'cw/lang.js';
import { Kit } from 'cw/kit.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// 色调映射会把暗部再压深一截，所以底色写得比最终看到的 #17204A 浅
const INK = { bg: '#333A5E', bar: '#434C78', gut: '#2D3457', term: '#2E3558', line: '#59639A', text: '#FFF8EC', dim: '#8C96C8', key: '#FF9A3D', str: '#6FE3BA', com: '#A79CCB', num: '#FFE066', fn: '#6CC0FF', pun: '#C9CFEE' };   // 深色屏
const DAY = { text: PAL.navy, dim: '#8A86A0', key: '#C25600', str: '#137A58', com: '#8F87A6', num: '#8A6800', fn: '#0E66B4', pun: '#5A618A', line: '#E8DCC9' };                                // 浅色纸面
const FPS = 1 / 15;                      // 打字时的重画上限

// ---------------------------------------------------------------- 画布小工具
let hide = false;                        // 隐私遮挡：字换成同样大小的实心块
const face = (px, font = FONT.body, w = 500) => `${w} ${px.toFixed(1)}px ${font}`;
const pxOf = g => parseFloat(/([\d.]+)px/.exec(g.font)[1]);
const wideOf = (g, s) => { const wide = ruler(g); let w = 0; for (const c of s) w += wide(c); return w; };      // 屏上关了字距微调，一个个字加起来就是整行的宽
export const letters = s => { const g = document.createElement('canvas').getContext('2d'); g.textRendering = 'optimizeSpeed'; for (const [f, w] of [[FONT.body, 500], [FONT.body, 700], [FONT.head, 500], [FONT.head, 400], [FONT.code, 500]]) { g.font = face(48, f, w); wideOf(g, s); } };      // 开门前把常用字量一遍，之后排版就不用现量
function put(g, s, x, y, c, font) {
  if (font) g.font = font;
  g.fillStyle = c; const w = wideOf(g, s);
  if (hide) veil(g, s, x, y, w); else g.fillText(s, x, y);
  return w;
}
function veil(g, s, x, y, w) {
  if (!s.trim()) return;
  const f = pxOf(g), a = g.globalAlpha, pad = s.length - s.trimStart().length, x0 = x + w * pad / s.length;
  const off = g.textAlign === 'right' ? -w : g.textAlign === 'center' ? -w / 2 : 0;
  g.globalAlpha = a * 0.55; box(g, x0 + off, y - f * 0.33, w * (1 - pad / s.length), f * 0.66, f * 0.16); g.fill(); g.globalAlpha = a;
}
function box(g, x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, Math.max(0, w), Math.max(0, h), r); }
function cut(g, s, maxW) {               // 一行放不下就截断
  if (wideOf(g, s) <= maxW) return s;
  const wide = ruler(g); let w = wide('…'), a = 0; for (const c of s) { w += wide(c); if (w > maxW) break; a += c.length; }
  return s.slice(0, a) + '…';
}
function squeeze(g, s, maxW, px, font = FONT.body, w = 500) {   // 一行放不下：先缩字（最多缩到 75%），再加省略号。顺手把字体设好
  g.font = face(px, font, w); const wd = wideOf(g, s); if (wd <= maxW) return s;
  g.font = face(px * Math.max(0.75, maxW / wd * 0.99), font, w); return cut(g, s, maxW);      // 0.99：字号取一位小数后，别刚好多出一丝又被截
}
// 命令输出：行数不够时，非留不可的先留（没过的那项、期望和实际、报错、统计），过了的能放几条放几条
const isErr = r => /(^|\W)(not ok|\w*error|err!|fail(ed|ure)?|exception|traceback|错误|失败|找不到|✕|✗|✖|×)(\W|$)/i.test(r) && !/\b(0 (fail(ed)?|errors?)|(fail(ed)?|errors?):? 0)\b|失败 ?0|没有失败/i.test(r);
const isPass = r => /^\s*(✓|✔|√|ok\b|PASS\b)/.test(r);
const isDiff = r => /期望|实际|\b(expected|actual|received)\b\s*[:：=]/i.test(r);      // 要带冒号："Expected values to be equal" 那种只是一句话
const weight = r => (/^\s*(✕|✖|✗|×|not ok\b|FAIL\b|●)/.test(r) ? 9 : isDiff(r) ? 8 : isErr(r) ? (/(fail\D{0,3}|失败 ?)\d|\d+ (tests? )?failed/i.test(r) ? 7 : 6) : /(?<![.\d])\d+\s*(项|tests\b|passed|passing)|通过 ?\d|^\W*(tests|pass)\s+\d/i.test(r) ? 5 : isPass(r) ? 2 : 1);
function excerpt(lines, n) {
  const body = lines.length > n ? lines.filter(s => s.trim()) : lines; if (body.length <= n) return body.map(s => ({ s }));
  const order = body.map((s, i) => i).sort((a, b) => weight(body[b]) - weight(body[a]) || (weight(body[a]) > 1 ? a - b : b - a));   // 一样要紧时：带记号的取靠前的，普通输出取最后几行
  let keep = new Set(order.slice(0, n)); const missed = () => body.filter((s, i) => isPass(s) && !keep.has(i)).length;
  if (missed()) keep = new Set(order.slice(0, n - 1));
  const rest = missed(); let said = !rest;
  return body.flatMap((s, i) => { if (keep.has(i)) return [{ s }]; if (said || !isPass(s)) return []; said = true; return [{ s: zh`✓ 另有 ${rest} 项通过`, note: true }]; });
}
const bgDone = s => s === 'bgok' || s === 'bgfail';      // 放到后台的那件事有结果了
const outLines = s => linesOf(String((Array.isArray(s) ? s.join('\n') : s) ?? '').replace(/\x1b\[[\d;?]*[A-Za-z]/g, '').replace(/\n+$/, ''));
const HEADS = EN ? /^[，。、：；！？）」』》]+/ : /^[，。、：；！？）」』》”’…,.;:!?)\]]+/;      // 英文里行首的点多半是 .gitignore 这种，不往上一行挪
function wrapText(g, s, maxW) {          // 标点不落行首；太长的英文词硬拆开
  const wide = ruler(g), out = []; for (let l of rawWrap(g, s, maxW)) {
    const m = HEADS.exec(l); if (m && out.length && m[0].length < 3) { out[out.length - 1] += m[0]; l = l.slice(m[0].length).trimStart(); if (!l) continue; }
    while (l.length > 1 && [...l].reduce((w, c) => w + wide(c), 0) > maxW * 1.06) { let n = 0; for (let w = 0; n < l.length && (w += wide(l[n])) <= maxW;) n++; n = Math.max(1, n); const h = l.slice(0, n).search(/[-/._][^-/._]*$/) + 1; if (h > n * 0.4) n = h; out.push(l.slice(0, n)); l = l.slice(n); }
    out.push(l);
  } return out;
}
function shade(g, x, y, w, h, r, c = '30,42,90', a = 0.05) {   // 三层叠出来的软影，比 shadowBlur 便宜
  for (const k of [3, 2, 1]) { g.fillStyle = `rgba(${c},${a})`; box(g, x - k * 2, y - k + k * 3, w + k * 4, h + k * 2, r + k * 2); g.fill(); }
}
const stroke = (g, c, w) => { g.strokeStyle = c; g.lineWidth = w; g.lineCap = g.lineJoin = 'round'; };
function tick(g, x, y, r, k = 1) {
  g.fillStyle = PAL.mint; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
  stroke(g, PAL.navy, r * 0.24); g.setLineDash([r * 2, r * 4]); g.lineDashOffset = r * 2 * (1 - k);
  g.beginPath(); g.moveTo(x - r * 0.45, y + r * 0.03); g.lineTo(x - r * 0.1, y + r * 0.38); g.lineTo(x + r * 0.48, y - r * 0.32); g.stroke(); g.setLineDash([]);
}
function cross(g, x, y, r) {
  g.fillStyle = PAL.melon; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); stroke(g, PAL.milk, r * 0.24);
  const d = r * 0.36; g.beginPath(); g.moveTo(x - d, y - d); g.lineTo(x + d, y + d); g.moveTo(x + d, y - d); g.lineTo(x - d, y + d); g.stroke();
}
function halted(g, x, y, r) {            // 被停下：灰底一个方块，和转圈、勾、叉都分得开
  g.fillStyle = '#9A9FB8'; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.fillStyle = PAL.milk; box(g, x - r * 0.4, y - r * 0.4, r * 0.8, r * 0.8, r * 0.12); g.fill();
}
function ring(g, x, y, r, t) {           // 转圈 = 正在进行
  stroke(g, 'rgba(70,150,230,.28)', r * 0.36); g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke();
  g.strokeStyle = '#3A97EE'; g.beginPath(); g.arc(x, y, r, t * 5, t * 5 + 2.2); g.stroke();
}
const extOf = p => (/\.([A-Za-z0-9]{1,5})$/.exec(p ?? '')?.[1] ?? '').toLowerCase();
const nameOf = p => String(p ?? '').split(/[\\/]/).pop();
function fileIcon(g, path, x, y, s) {    // 一张折角的纸加后缀名；遮挡时只留它
  const w = s * 0.8, f = s * 0.24, e = extOf(path);
  g.fillStyle = PAL.milk; g.beginPath(); g.moveTo(x + s * 0.06, y); g.lineTo(x + w - f, y); g.lineTo(x + w, y + f); g.lineTo(x + w, y + s); g.lineTo(x, y + s); g.lineTo(x, y + s * 0.06); g.closePath(); g.fill();
  stroke(g, PAL.navy, s * 0.045); g.stroke(); g.fillStyle = PAL.apricot; g.beginPath(); g.moveTo(x + w - f, y); g.lineTo(x + w, y + f); g.lineTo(x + w - f, y + f); g.closePath(); g.fill(); g.stroke();
  g.fillStyle = PAL.navy; g.textAlign = 'center'; g.font = face(s * [0.35, 0.36, 0.36, 0.33, 0.26, 0.21][e.length], FONT.body, 700); g.fillText(e.toUpperCase() || '···', x + w / 2, y + s * 0.67); g.textAlign = 'left';
}
function globe(g, x, y, r, c = PAL.sky) {
  stroke(g, c, r * 0.18); g.beginPath(); g.arc(x, y, r, 0, 7); g.moveTo(x - r, y); g.lineTo(x + r, y); g.stroke(); g.beginPath(); g.ellipse(x, y, r * 0.45, r, 0, 0, 7); g.stroke();
}
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const took = s => s < 60 ? zh`${s < 10 ? (+s).toFixed(1) : Math.round(s)} 秒` : zh`${Math.floor(s / 60)} 分 ${String(Math.round(s % 60)).padStart(2, '0')} 秒`;
const hostOf = u => { try { return new URL(/^\w+:/.test(u) ? u : 'https://' + u).host.replace(/^www\./, ''); } catch { return String(u ?? ''); } };

// ---------------------------------------------------------------- 语法着色：一行一行吃，st 记住跨行的注释和字符串
const LANG = { html: 'html', htm: 'html', vue: 'html', svelte: 'html', svg: 'html', xml: 'html', css: 'css', scss: 'css', less: 'css', py: 'py', ps1: 'sh', sh: 'sh', bash: 'sh', yml: 'sh', yaml: 'sh', toml: 'sh', ini: 'sh', rb: 'sh', sql: 'sql', md: 'md', txt: 'md' };
const words = s => new Set(s.split(' '));
const KEYS = {
  js: words('const let var function return if else for while do switch case break continue new class extends import export from default async await try catch finally throw typeof instanceof in of this super null undefined true false static get set yield void delete type interface enum public private readonly struct fn use pub mut impl package func int float double string bool char using namespace'),
  py: words('def return if elif else for while break continue class import from as with try except finally raise pass lambda None True False and or not in is yield async await global nonlocal assert del self'),
  sh: words('if then else elif fi for foreach in do done while function param return exit export local true false echo cd set'),
  sql: words('SELECT FROM WHERE INSERT INTO VALUES UPDATE SET DELETE CREATE ALTER DROP TABLE COLUMN ADD INDEX UNIQUE CONCURRENTLY PRIMARY KEY FOREIGN REFERENCES NOT NULL DEFAULT AS ON AND OR IS IN JOIN LEFT INNER GROUP ORDER BY LIMIT WITH FOR SKIP LOCKED CASE WHEN THEN ELSE END BEGIN COMMIT'),
};
const OPEN = { js: [['/*', '*/', 'com'], ['`', '`', 'str']], css: [['/*', '*/', 'com']], sql: [['/*', '*/', 'com']], html: [['<!--', '-->', 'com']], py: [['"""', '"""', 'str'], ["'''", "'''", 'str']], sh: [], md: [] };
const QUOTE = /^(["'])(?:\\.|(?!\1)[^\\])*\1?/, NUM = /^(?:0x[\da-f]+|\d[\d_]*\.?\d*(?:e[+-]?\d+)?)[a-z%]*/i, WORD = /^[\p{L}_$][\p{L}\p{N}_$]*/u;
function lex(line, st) {
  const out = []; let i = 0;
  const eat = (s, c) => { const l = out[out.length - 1]; if (l?.c === c) l.s += s; else out.push({ s, c }); i += s.length; };
  if (st.end) { const k = line.indexOf(st.end); eat(k < 0 ? line : line.slice(0, k + st.end.length), st.ec); if (k >= 0) st.end = null; }
  if (st.mode === 'md') { eat(line, /^\s*#/.test(line) ? 'key' : /^\s*([-*>]|\d+\.)\s/.test(line) ? 'fn' : 'text'); return out; }
  loop: while (i < line.length) {
    const r = line.slice(i), m = st.mode; let k;
    if ((k = /^\s+/.exec(r))) { eat(k[0], 'text'); continue; }
    if (st.tag) {                                                   // 标签里面：属性、字符串
      if ((k = /^\/?>/.exec(r))) { eat(k[0], 'pun'); if (st.tag === 'style') st.mode = 'css'; if (st.tag === 'script') st.mode = 'js'; st.tag = null; st.depth = 0; } else if ((k = QUOTE.exec(r))) eat(k[0], 'str'); else if ((k = /^[\w:@.-]+/.exec(r))) eat(k[0], 'fn'); else eat(r[0], 'pun');
      continue;
    }
    if (m !== 'html' && st.host && /^<\/(script|style)/.test(r)) { st.mode = 'html'; continue; }
    for (const [a, b, c] of OPEN[m]) if (r.startsWith(a)) { const e = r.indexOf(b, a.length); if (e < 0) { eat(r, c); st.end = b; st.ec = c; } else eat(r.slice(0, e + b.length), c); continue loop; }
    if (m === 'html') {
      if ((k = /^<\/?([A-Za-z][\w-]*)/.exec(r))) { st.tag = k[0][1] === '/' ? 'end' : k[1]; eat(k[0], 'key'); } else if (r[0] === '<') eat(r[0], 'pun'); else eat(/^[^<]+/.exec(r)[0], 'text');
      continue;
    }
    if (m === 'js' && r.startsWith('//')) { eat(r, 'com'); continue; }
    if (((m === 'py' || m === 'sh') && r[0] === '#') || (m === 'sql' && r.startsWith('--'))) { eat(r, 'com'); continue; }
    if ((k = QUOTE.exec(r))) { eat(k[0], 'str'); continue; }
    if (m === 'css') {
      const e = r.search(/[{;}]/), sel = e >= 0 ? r[e] === '{' : !st.depth;
      if ('{}'.includes(r[0])) { st.depth = Math.max(0, (st.depth ?? 0) + (r[0] === '{' ? 1 : -1)); eat(r[0], 'pun'); } else if ((k = /^#[\da-f]{3,8}\b/i.exec(r)) && !sel) eat(k[0], 'num'); else if ((k = /^-?\.?\d[\d.]*(%|[a-z]+)?/i.exec(r))) eat(k[0], 'num'); else if ((k = /^[.#@]?[\p{L}_-][\p{L}\p{N}_-]*/u.exec(r))) eat(k[0], sel ? 'key' : /^\s*[:(]/.test(r.slice(k[0].length)) ? 'fn' : 'text'); else eat(r[0], 'pun');
      continue;
    }
    if ((k = NUM.exec(r))) { eat(k[0], 'num'); continue; }
    if ((k = WORD.exec(r))) { eat(k[0], KEYS[m].has(m === 'sql' ? k[0].toUpperCase() : k[0]) ? 'key' : /^\s*\(/.test(r.slice(k[0].length)) ? 'fn' : 'text'); continue; }
    if (m === 'sh' && (k = /^-{1,2}[A-Za-z][\w-]*/.exec(r))) { eat(k[0], 'fn'); continue; }
    eat(r[0], 'pun');
  }
  return out;
}
const lexer = (path, lang, sample) => {
  const l = String(lang ?? '').toLowerCase(); let mode = LANG[l] ?? LANG[extOf(path)] ?? 'js';
  if (mode === 'html' && sample && !/<\/?[a-z!]/i.test(sample)) mode = /\b(const|let|var|function|return|if|for)\b|=>|\w\(|\s=\s/.test(sample) ? 'js' : 'css';   // 网页里截出来的一段，看着像什么就按什么着色
  const st = { mode, host: mode === 'html', depth: 0 }; return s => lex(s, st);
};
const linesOf = s => String(s ?? '').replace(/\r/g, '').replace(/\t/g, '  ').split('\n');
function drawTokens(g, tk, x, y, theme, max = Infinity, zoom = 0) {   // max：只画前几个字；zoom：同一份内容换个字号画（等宽字，宽度按比例算）。返回画到的 x
  for (const t of tk) {
    if (max <= 0) break;
    const s = t.s.length > max ? t.s.slice(0, max) : t.s; max -= s.length;
    const w = zoom ? (t.w ? t.w * zoom * s.length / t.s.length : wideOf(g, s)) : s === t.s ? (t.w ??= wideOf(g, s)) : wideOf(g, s);
    if (t.s.trim()) { g.fillStyle = theme[t.c]; if (hide) veil(g, s, x, y, w); else g.fillText(s, x, y); }
    x += w;
  }
  return x;
}
function diffLines(a, b) {                                          // 最长公共子序列；太大就整段换
  if (a.length * b.length > 4e5) return [...a.map(s => ['del', s]), ...b.map(s => ['add', s])];
  const n = a.length, m = b.length, L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = []; let i = 0, j = 0;
  while (i < n || j < m) { if (i < n && j < m && a[i] === b[j]) { out.push(['ctx', a[i]]); i++; j++; } else if (i < n && (j >= m || L[i + 1][j] >= L[i][j + 1])) out.push(['del', a[i++]]); else out.push(['add', b[j++]]); }
  return out;
}

// ---------------------------------------------------------------- 屏幕材质：不受灯光；四点采样，缩小后字还清楚
const VERT = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }';
// 贴图不用 sRGB 格式：画布往 sRGB 贴图里传一次要 18 毫秒，普通格式 0.4 毫秒，所以解码放在这里做
const TAP = `vec4 raw(sampler2D t, vec2 u){ vec2 a=dFdx(u), b=dFdy(u); return .25*(texture2D(t,u+a*.125+b*.375,-1.)+texture2D(t,u-a*.125-b*.375,-1.)+texture2D(t,u+a*.375-b*.125,-1.)+texture2D(t,u-a*.375+b*.125,-1.)); }
  vec4 tap(sampler2D t, vec2 u){ vec4 q=raw(t,u); vec3 c=q.rgb/max(q.a,.004); return vec4(mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(.04045,c)),q.a); }`;
function panelMat(a, b, o = {}) {
  return new THREE.ShaderMaterial({
    transparent: !!o.alpha, side: o.side ?? THREE.FrontSide,
    uniforms: { tA: { value: a }, tB: { value: b ?? a }, uK: { value: 1 }, uGain: { value: 1 }, uAlpha: { value: 1 }, uGloss: { value: o.gloss ?? 0 }, uDim: { value: 0 }, uMute: { value: 0 }, uFlat: { value: new THREE.Color(INK.bg) }, uCrop: { value: new THREE.Vector4(1, 1, 0, 0) } },
    vertexShader: VERT,
    fragmentShader: `varying vec2 vUv; uniform sampler2D tA,tB; uniform float uK,uGain,uAlpha,uGloss,uDim,uMute; uniform vec3 uFlat; uniform vec4 uCrop; ${TAP}
      void main(){ vec2 q=vUv*uCrop.xy+uCrop.zw; vec4 a=tap(tA,q), b=tap(tB,q); float e=uK*1.06-.03; float k=1.-smoothstep(e-.03,e,vUv.x);
        vec3 c=mix(mix(a.rgb,b.rgb,uK>=1.?1.:k),uFlat,uMute)*uGain; float g=smoothstep(.0,.55,vUv.x*.55+vUv.y-.72)*uGloss; c+=vec3(.82,.88,1.)*g; c=mix(c,c*vec3(.05,.065,.16)+vec3(.03,.04,.115),uDim);
        gl_FragColor=vec4(c,mix(a.a,b.a,uK)*uAlpha);
        #include <colorspace_fragment>
      }`,
  });
}
function sheet(w, h) {
  const canvas = document.createElement('canvas'); canvas.width = Math.round(w); canvas.height = Math.round(h);
  const g = canvas.getContext('2d'), tex = new THREE.CanvasTexture(canvas); tex.premultiplyAlpha = true; tex.anisotropy = 8; g.textBaseline = 'middle'; g.textRendering = 'optimizeSpeed';   // 顺带关掉连字，<= 就画成 <=
  return { canvas, g, tex, w: canvas.width, h: canvas.height };
}
function plateShape(w, h, r) {
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2; s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0); s.lineTo(x + w, y + h - r); s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2);
  s.lineTo(x + r, y + h); s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI); s.lineTo(x, y + r); s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5); return s;
}
function flat(w, h, r) {                  // 圆角平面，uv 铺满
  const g = new THREE.ShapeGeometry(plateShape(w, h, r), 6), p = g.attributes.position, u = g.attributes.uv;
  for (let i = 0; i < p.count; i++) u.setXY(i, p.getX(i) / w + 0.5, p.getY(i) / h + 0.5);
  return g;
}
function softTex(w, h, pad, blur) {       // 墙上那圈光和影子共用
  const S = 256, c = document.createElement('canvas'), k = S / (w + pad * 2); c.width = S; c.height = Math.round((h + pad * 2) * k);
  const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, S, c.height); g.filter = `blur(${blur * k}px)`; g.fillStyle = '#fff'; g.fillRect(pad * k, pad * k, w * k, h * k); return new THREE.CanvasTexture(c);
}
// 待机画面：钟、日期、会话名，底下几层淡色块。塔和楼留给窗外，屏上再画一遍就和窗景抢。大屏和她桌上的屏都用
const CALM = {
  day: { sky: ['#FFF8EC', '#FFEBD6'], orb: '#FFD0A6', cloud: 'rgba(255,255,255,.9)', hill: ['#FFE0C4', '#D9EFE4', '#CFE4F7'], ink: PAL.navy, sub: '#4A5484' },
  dusk: { sky: ['#DCD3F6', '#FFDDCB'], orb: '#FFF1D6', cloud: 'rgba(255,241,232,.7)', hill: ['#F6C3BE', '#D3B7E4', '#B7AEE0'], ink: PAL.navy, sub: '#3F4674' },
  night: { sky: ['#232C5C', '#41467F'], orb: '#FFF0C4', cloud: 'rgba(167,139,250,.18)', hill: ['#4E5294', '#3D4684', '#323B72'], ink: '#FFF8EC', sub: '#CDD2F2' },
};
function calmClock(g, w, h, fs, o = {}) {
  const p = CALM[W.env.name] ?? CALM.day, night = W.env.name === 'night', q = g.createLinearGradient(0, 0, 0, h); q.addColorStop(0, p.sky[0]); q.addColorStop(1, p.sky[1]); g.fillStyle = q; g.fillRect(0, 0, w, h);
  const sx = w * 0.79, sy = h * 0.3, sr = h * 0.1; g.fillStyle = p.orb;
  if (night) { g.beginPath(); g.ellipse(sx, sy, sr, sr, -0.45, Math.PI / 2, Math.PI * 1.5); g.ellipse(sx, sy, sr * 0.45, sr, -0.45, Math.PI * 1.5, Math.PI / 2, true); g.fill(); }      // 夜里是一弯月牙，整圆像一盏灯
  else for (const [k, a] of [[2.5, 0.16], [1.65, 0.28], [1, 1]]) { g.globalAlpha = a; g.beginPath(); g.arc(sx, sy, sr * k, 0, 7); g.fill(); } g.globalAlpha = 1;
  if (night) { const r = rng(17); g.fillStyle = '#FFF8EC'; for (let i = 0; i < 28; i++) { g.globalAlpha = 0.25 + r() * 0.45; g.beginPath(); g.arc(w * (0.45 + r() * 0.53), r() * h * 0.56, h * (0.0016 + r() * 0.002), 0, 7); g.fill(); } g.globalAlpha = 1; }
  g.fillStyle = p.cloud; for (const [x, y, s] of [[0.69, 0.43, 1], [0.9, 0.17, 0.6]]) { g.beginPath(); g.roundRect((x - 0.085 * s) * w, y * h, 0.19 * s * w, 0.075 * s * h, 0.0375 * s * h); for (const [a, c] of [[-0.035, 0.05], [0.018, 0.068], [0.062, 0.042]]) { g.moveTo((x + a * s) * w + c * s * h, (y + 0.028 * s) * h); g.arc((x + a * s) * w, (y + 0.028 * s) * h, c * s * h, 0, 7); } g.fill(); }
  for (const [c, y0, y1, y2, y3] of [[p.hill[0], 0.9, 0.7, 0.86, 0.66], [p.hill[1], 0.8, 0.96, 0.74, 0.86], [p.hill[2], 0.95, 0.86, 0.99, 0.87]]) { g.fillStyle = c; g.beginPath(); g.moveTo(0, h * y0); g.bezierCurveTo(w * 0.33, h * y1, w * 0.67, h * y2, w, h * y3); g.lineTo(w, h); g.lineTo(0, h); g.fill(); }
  const x = w * 0.07; if (o.clock !== false) {
    const d = clockNow(), t = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillStyle = p.ink; g.font = `400 ${fs * 5}px ${FONT.head}`; g.fillText(t, x - fs * 0.12, h * 0.31); g.fillStyle = p.sub; g.font = `700 ${fs * 1.08}px ${FONT.body}`; g.fillText(zh`${d.getMonth() + 1} 月 ${d.getDate()} 日　星期${'日一二三四五六'[d.getDay()]}`, x, h * 0.31 + fs * 3.25);
  }
  if (o.name) { g.font = `400 ${fs * 1.4}px ${FONT.head}`; const s = cut(g, o.name, w * 0.6), y = h * 0.31 + fs * 5.2; g.fillStyle = night ? 'rgba(255,248,236,.94)' : '#FFFFFF'; g.beginPath(); g.roundRect(x, y - fs * 0.98, wideOf(g, s) + fs * 1.3, fs * 1.96, fs * 0.55); g.fill(); put(g, s, x + fs * 0.65, y + fs * 0.04, PAL.navy); }
}

// ================================================================
export async function init() {
  const L = W.layout, { items, cams, room } = L, B0 = L.boss, it = { h: items.big.w / 2, ...items.big }, root = group(W.scene, 0, 0, 0, 0, 'screens'), K = new Kit(root, { name: 'screens' }), ALU = '#C9CED6', STEEL = '#F3F4F6', DARK = '#2B3350', OAK = '#EBD6B4';
  const edge = (g, c) => { const { FS, BAR } = SM, q = g.createLinearGradient(CW - FS * 2.2, 0, CW - FS * 0.3, 0); q.addColorStop(0, c + '00'); q.addColorStop(1, c); g.fillStyle = q; g.fillRect(CW - FS * 2.2, BAR, FS * 2.2, CH - BAR); };       // 太长的行往边上淡掉，不生硬地切断
  // 看板镜头 1080p 下，某处 1 米有几像素高。字号都从这里推，布局变了也成立
  const probe = new THREE.PerspectiveCamera(cams.board.fov, 16 / 9, 0.1, 100); probe.position.set(...cams.board.pos); probe.lookAt(...cams.board.look); probe.updateMatrixWorld();
  const pxPerM = (x, y, z) => { const p = d => v3(x, y + d, z).project(probe).y * 540; return Math.abs(p(0.1) - p(-0.1)) / 0.2; };
  // 背后离墙多远：贴墙还是落地，自己看得出来。小房间朝外的四面也算墙
  const faces = [...L.walls, ...(L.rooms ?? []).flatMap(r => [[r.x0, r.x1, r.z0 - 0.057, 0, -1], [r.x0, r.x1, r.z1 + 0.057, 0, 1], [r.z0, r.z1, r.x0 - 0.057, -1, 0], [r.z0, r.z1, r.x1 + 0.057, 1, 0]].map(([p, q, k, nx, nz]) => ({ a: nx ? [k, p] : [p, k], ux: nx ? 0 : 1, uz: nx ? 1 : 0, len: q - p, nx, nz })))];
  const gapOf = o => faces.reduce((m, w) => { const x = o.x - w.a[0], z = o.z - w.a[1], d = x * w.nx + z * w.nz, s = x * w.ux + z * w.uz; return w.nx * Math.sin(o.ry) + w.nz * Math.cos(o.ry) > 0.94 && s > -0.1 && s < w.len + 0.1 && d > -0.05 ? Math.min(m, d) : m; }, 9);

  // ---------------- 大屏外壳：一整块窄边 LED 屏
  const gap = Math.max(0.02, gapOf(it)), mount = it.stand === 'hang' ? 'hang' : it.stand || gap > 0.6 ? 'stand' : 'wall', T = 0.05, BZ = 0.014, sw = it.w - BZ * 2, sh = it.h - BZ * 2, CW = clamp(Math.round(sw * 700 / 64) * 64, 1536, 2816), S = CW / sw, CH = Math.round(sh * S);
  const wall = group(root, it.x, it.y, it.z, it.ry), y0 = L.floorY(it.x, it.z), satin = { m: 'satin' }, steel = { m: 'steel' };
  K.at(it.x, it.y, it.z, it.ry, () => {
    K.box(it.w, it.h, T, DARK, 0, 0, -T / 2, { ...satin, r: 0.006 }); K.box(it.w + 0.01, it.h + 0.01, 0.022, ALU, 0, 0, -T * 0.62, { ...steel, r: 0.005 });
    if (mount === 'wall') { if (gap > T + 0.01) K.box(it.w * 0.8, it.h * 0.7, gap - T, '#3A4152', 0, 0, -T - (gap - T) / 2, { ...satin, cast: false }); return; }
    const nx = Math.round(it.w / 0.6), ny = Math.round(it.h / 0.6), mw = (it.w - 0.06) / nx, mh = (it.h - 0.06) / ny;          // 背面看得见：一格格箱体、把手、出风缝
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) { const x = (i - (nx - 1) / 2) * mw, y = (j - (ny - 1) / 2) * mh; K.box(mw - 0.007, mh - 0.007, 0.014, '#4A5570', x, y, -T - 0.006, { ...satin, r: 0 }); K.box(mw * 0.26, 0.012, 0.012, ALU, x, y + mh * 0.34, -T - 0.018, { ...steel, r: 0 }); for (let q = 0; q < 3; q++) K.box(mw * 0.36, 0.005, 0.003, DARK, x, y - mh * 0.3 - q * 0.014, -T - 0.0135, { r: 0 }); }
    for (const y of [-1, 1]) K.box(it.w * 0.72, 0.06, 0.035, '#3A4152', 0, y * it.h * 0.26, -T - 0.032, satin);
  });
  if (mount === 'stand') {                                       // 双柱移动架：粗方管、长底脚、带刹车的大轮子
    const cx = it.w * 0.2, top = it.y - y0 + it.h * 0.36, z = -T - 0.095, C = '#59657C'; K.at(it.x, y0, it.z, it.ry, () => {
      for (const s of [-1, 1]) {
        K.box(0.1, top - 0.17, 0.07, C, s * cx, 0.17 + (top - 0.17) / 2, z, { ...satin, r: 0.006 }); K.box(0.104, 0.02, 0.074, DARK, s * cx, top, z, satin); K.box(0.09, 0.07, 1.0, C, s * cx, 0.145, z + 0.02, { ...satin, r: 0.01 });
        for (const q of [-1, 1]) { K.cyl(0.012, 0.012, 0.04, ALU, s * cx, 0.1, z + 0.02 + q * 0.45, { ...steel, n: 10 }); K.box(0.03, 0.05, 0.05, '#3A4152', s * cx, 0.075, z + 0.02 + q * 0.45, satin); for (const e of [-1, 1]) K.cyl(0.045, 0.045, 0.022, '#3A4152', s * cx + e * 0.027, 0.045, z + 0.02 + q * 0.45, { rz: Math.PI / 2, n: 20 }); }
        K.box(0.05, 0.02, 0.3, C, s * cx, 0.27, z + 0.13, { ...satin, rx: 0.75 });
      }
      for (const y of [0.32, it.y - y0 - it.h * 0.5 - 0.08]) if (y > 0.25) K.box(cx * 2 - 0.1, 0.07, 0.045, C, 0, y, z, { ...satin, r: 0.006 });
      K.box(0.42, 0.055, 0.26, STEEL, 0, 0.385, z - 0.01, { ...satin, r: 0.006 }); K.box(0.36, 0.004, 0.2, '#C3C9D4', 0, 0.414, z - 0.01, { r: 0 }); K.tube([[0.12, 0.42, z - 0.1], [0.18, 0.6, z - 0.06], [0.1, it.y - y0 - it.h * 0.3, z - 0.02], [0.02, it.y - y0 - it.h * 0.1, z + 0.02]], 0.008, '#3A4152', { n: 7, len: 24 });          // 播放盒和电源线
    });
    const g = group(root, it.x, y0, it.z, it.ry), at = (x, dz) => ({ x: it.x + x * Math.cos(it.ry) + dz * Math.sin(it.ry), z: it.z - x * Math.sin(it.ry) + dz * Math.cos(it.ry), ry: it.ry });
    for (const s of [-1, 1]) contact(g, 0.09, 1.02, { x: s * cx, z: z + 0.02, soft: 0.09, a: 0.3 }); contact(g, it.w * 0.9, 0.3, { z: -0.05, soft: 0.45, a: 0.14, y: 0.004 }); W.solids.push({ ...at(0, z + 0.02), w: cx * 2 + 0.2, d: 1.0 }, { ...at(0, -T / 2), w: it.w, d: 0.12 });
  }
  if (mount === 'hang') K.at(it.x, it.y, it.z, it.ry, () => { const up = room.h - it.y - it.h * 0.3; for (const s of [-1, 1]) { K.cyl(0.022, 0.022, up, ALU, s * it.w * 0.28, it.h * 0.3 + up / 2, -T - 0.06, { ...steel, n: 14 }); K.box(0.16, 0.014, 0.16, STEEL, s * it.w * 0.28, it.h * 0.3 + up - 0.008, -T - 0.06, satin); K.box(0.08, 0.12, 0.05, '#3A4152', s * it.w * 0.28, it.h * 0.3, -T - 0.055, satin); } });
  const A = sheet(CW, CH), B = sheet(CW, CH), glass = panelMat(A.tex, B.tex, { gloss: 0.03 });
  add(wall, flat(sw, sh, 0.004), glass, 0, 0, 0.0015, { cast: false, receive: false, name: 'big' });
  const plane = new THREE.PlaneGeometry(1, 1), soft = mount === 'wall' ? softTex(it.w, it.h, 0.5, 0.17) : null;
  const halo = (c, blending, dy, z) => { if (!soft) return null; const m = add(wall, plane, new THREE.MeshBasicMaterial({ color: c, alphaMap: soft, transparent: true, depthWrite: false, opacity: 0, blending }), 0, dy, z, { cast: false, receive: false }); m.scale.set(it.w + 1, it.h + 1, 1); return m; };
  const shadow = halo('#3A2B45', THREE.NormalBlending, -0.06, -gap * 0.6), aura = halo('#BFD0FF', THREE.AdditiveBlending, 0, -gap * 0.6 + 0.004);
  // ---------------- 字号两套。大字：时间、提醒、搜索、名单、跑没跑通，站在门口也要认得出。小字：代码、命令、文件，和平时的编辑器差不多，一屏二十行，站在她台前还读得到
  const sizes = FS => ({ FS, LH: FS * 1.28, BAR: FS * 1.6, PAD: FS * 0.7, f: { code: face(FS, FONT.code), body: face(FS), bold: face(FS, FONT.body, 700), name: face(FS * 0.98, FONT.body, 700), small: face(FS * 0.86) } });
  const { FS, f } = sizes(clamp(16.6 / pxPerM(it.x, it.y, it.z), sh / 17, sh / 10) * S), SM = sizes(CH / 28);

  const bar = (g, icon, name, dir, right) => {                       // 深色屏的顶栏
    const { FS, BAR, PAD, f } = SM; g.fillStyle = INK.bar; g.fillRect(0, 0, CW, BAR); g.fillStyle = INK.line; g.fillRect(0, BAR - 3, CW, 3);
    const y = BAR / 2; let x = PAD; const s = FS * 1.08;
    if (icon === 'term') { g.fillStyle = INK.bg; box(g, x, y - s / 2, s * 1.16, s, s * 0.2); g.fill(); stroke(g, PAL.orange, s * 0.1); g.beginPath(); g.moveTo(x + s * 0.28, y - s * 0.2); g.lineTo(x + s * 0.5, y); g.lineTo(x + s * 0.28, y + s * 0.2); g.moveTo(x + s * 0.62, y + s * 0.2); g.lineTo(x + s * 0.88, y + s * 0.2); g.stroke(); x += s * 1.16; } else { fileIcon(g, icon, x, y - s / 2, s); x += s * 0.8; }
    const rw = right(y); x += FS * 0.45; g.font = f.name; x += put(g, cut(g, name, CW - rw - x - PAD * 2), x, y, INK.text);
    if (dir) { g.font = f.small; x += FS * 0.5; const room2 = CW - rw - x - PAD * 2; if (room2 > FS * 3) put(g, cut(g, dir, room2), x, y, INK.dim); }
  };
  const pill = (g, s, right, y, bg, fg) => { const { FS } = SM; g.font = face(FS * 0.8, FONT.body, 700); const w = g.measureText(s).width + FS * 0.9; g.fillStyle = bg; box(g, right - w, y - FS * 0.6, w, FS * 1.2, FS * 0.6); g.fill(); g.fillStyle = fg; g.fillText(s, right - w + FS * 0.45, y + FS * 0.02); return w; };

  // ---------------- 写代码、改代码
  function codeView(d) {
    const { FS, LH, BAR, PAD, f } = SM, edit = d.op === 'edit', fit = (CH - BAR - FS * 0.45) / LH;
    let rows, first = 0;
    if (edit) {
      const join = v => (Array.isArray(v) ? v.join('\n') : v), old = join(d.del ?? d.old ?? d.old_string), neu = join(d.add ?? d.new ?? d.new_string);   // d.text 给改前或改后的上下文都行
      if (old != null || neu != null) {
        const full = String(d.text ?? '').replace(/\r/g, ''), o = String(old ?? '').replace(/\r/g, ''), n = String(neu ?? '').replace(/\r/g, '');
        let at = -1, len = 0; for (const s of n.length >= o.length ? [n, o] : [o, n]) if (at < 0 && s) { at = full.indexOf(s); len = s.length; }
        let pre = [], post = [], head = '', tail = '';
        if (at >= 0) {                                              // 改动可能从半行开始，补成整行再比
          const a = full.lastIndexOf('\n', at - 1) + 1; let b = full.indexOf('\n', at + len); if (b < 0) b = full.length;
          head = full.slice(a, at); tail = full.slice(at + len, b); pre = a ? linesOf(full.slice(0, a - 1)) : []; post = b < full.length ? linesOf(full.slice(b + 1)) : [];
        }
        rows = [...pre.map(s => ['ctx', s]), ...diffLines(o || head || tail ? linesOf(head + o + tail) : [], n || head || tail ? linesOf(head + n + tail) : []), ...post.map(s => ['ctx', s])];
        if (!d.whole && !(d.line > 0)) first = NaN;                 // 给的只是片段，不知道在第几行就不写行号
      } else rows = linesOf(d.text).map(s => (d.patch ? /^[+-]/ : /^[+-](?![+-])/).test(s) ? [s[0] === '+' ? 'add' : 'del', s.slice(1)] : ['ctx', s.replace(/^ /, '')]);
      if (d.line > 0) first = d.line - 1;
    } else rows = linesOf(d.text).map(s => ['new', s]);
    const blank = !d.text && !rows.some(r => r[1]);                 // 只知道文件名，内容还没到
    if (!edit) while (rows.length > 1 && !rows[rows.length - 1][1]) rows.pop();
    const some = rows.map(r => r[1]).join('\n'), lx = lexer(d.path, d.lang, some), lxOld = lexer(d.path, d.lang, some); let no = first, ord = 0, cum = [0];
    rows = rows.map(([k, s]) => {
      const typed = k === 'new' || k === 'add', r = { k, s, len: s.length, lead: s.length - s.trimStart().length, tk: k === 'del' ? lxOld(s) : lx(s), no: k === 'del' ? null : ++no, ord: typed ? ord++ : -1 };
      if (typed) cum.push(cum[cum.length - 1] + (r.len - r.lead) + (s.trim() ? 5 : 9));   // 行首和空行留一点停顿
      return r;
    });
    const total = no, typed = rows.filter(r => r.ord >= 0), sum = cum[cum.length - 1], hasDel = rows.some(r => r.k === 'del');
    const lead = edit ? (hasDel ? 0.8 : 0.4) : 0.15, dur = Math.max(0.4, (d.speed ? typed.length / d.speed : clamp(0.5 + typed.length / 30, edit ? 1.2 : 3, 8)));
    const mid = edit ? Math.max(0, rows.findIndex(r => r.k !== 'ctx')) : 0, digits = String(Number.isNaN(total) ? 0 : total).length;
    let t = d.from > 0 ? lead + dur * d.from : 0, rate = 1, cur = 0, col = 0, pos = 0, scroll = edit ? Math.max(0, Math.round(mid - fit * 0.3)) : 0, busy = false, over = false, held = false;
    const shown = () => (over || !typed.length ? rows : rows.filter(r => r.ord <= cur && (r.ord < 0 || t >= lead)));
    const v = {
      kind: 'code', dark: true, glow: 0.42, rows, path: d.path, blank, get cur() { return cur; }, get held() { return held; },
      halt() { if (over) return; held = true; busy = false; }, progress: () => (over || !typed.length ? 1 : clamp((t - lead) / dur)),       // 半路停下：停在写到的那一行
      step(dt) {
        if (held) return false;
        if (blank) { const k = Math.floor(t * 2); t += dt; v.end(true); return Math.floor(t * 2) !== k; }
        if (over) return false; const was = t; t += dt * rate;
        if (W.reduce && t > lead) { v.finish(); return true; }
        if (t < lead) return edit && (was === 0 || (t > 0.2 && t < 0.7));
        const p = clamp((t - lead) / dur) * sum, before = pos; pos = p; while (cur < typed.length - 1 && cum[cur + 1] <= p) cur++;
        const r = typed[cur]; col = r ? Math.min(r.len, r.lead + Math.max(0, Math.floor(p - cum[cur] - (r.s.trim() ? 5 : 0)))) : 0; busy = p > before && p - cum[cur] > 4;
        const idx = edit ? shown().indexOf(r) : cur, to = Math.max(edit ? Math.max(0, Math.round(mid - fit * 0.3)) : 0, Math.ceil(idx - fit + 1.6)); scroll = dt ? damp(scroll, to, 14, dt) : to;      // 接着上次写：一上来就在那一行
        if (t >= lead + dur) { v.finish(); }
        return true;
      },
      paint(g) {
        g.fillStyle = INK.bg; g.fillRect(0, 0, CW, CH); if (blank) col = 0;
        const list = blank ? [] : shown(), typing = !over && t >= lead, gut = FS * 0.62 * Math.max(3, digits) + FS * 0.9, x0 = gut + FS * 0.7; g.font = f.code;
        const hot = typing ? list.indexOf(typed[cur]) : -1, from = Math.max(0, Math.floor(scroll)), k1 = hasDel ? ease.io(clamp((t - 0.25) / 0.4)) : 0;
        g.fillStyle = INK.gut; g.fillRect(0, BAR, gut, CH - BAR);
        for (let i = from; i < Math.min(list.length, scroll + fit + 1.5); i++) {
          const r = list[i], y = BAR + FS * 0.3 + (i - scroll + 0.5) * LH; if (y < BAR - LH) continue;
          if (r.k === 'del' && (k1 > 0 || over)) { g.fillStyle = `rgba(227,38,74,${0.26 * (over ? 1 : k1)})`; g.fillRect(0, y - LH / 2, CW, LH); }
          if (r.k === 'add') { g.fillStyle = 'rgba(63,207,159,.17)'; g.fillRect(0, y - LH / 2, CW, LH); g.fillStyle = PAL.mint; g.fillRect(0, y - LH / 2, FS * 0.16, LH); }
          if (i === hot) { g.fillStyle = 'rgba(255,208,166,.17)'; g.fillRect(gut, y - LH / 2, CW - gut, LH); }
          g.font = f.code; g.textAlign = 'right'; g.fillStyle = i === hot ? PAL.apricot : r.k === 'del' ? '#FF8FA3' : r.k === 'add' ? INK.str : '#7F88B8';
          g.fillText(r.k === 'del' && (k1 > 0 || over) ? '−' : Number.isFinite(r.no) ? r.no : r.k === 'add' ? '+' : '', gut - FS * 0.42, y); g.textAlign = 'left';
          if (r.k === 'del') { g.globalAlpha = 1 - 0.42 * (over ? 1 : k1); const e = drawTokens(g, r.tk, x0, y, INK); g.globalAlpha = 1; if (r.s.trim()) { stroke(g, '#FF8FA3', FS * 0.07); const s0 = x0 + g.measureText(r.s.slice(0, r.lead)).width; g.beginPath(); g.moveTo(s0, y); g.lineTo(lerp(s0, e, over ? 1 : k1), y); if (k1 > 0 || over) g.stroke(); } continue; }
          const e = drawTokens(g, r.tk, x0, y, INK, i === hot ? col : Infinity);
          if (i === hot) { g.fillStyle = held ? '#8E9BD0' : PAL.orange; box(g, e + FS * 0.04, y - FS * 0.56, FS * 0.52, FS * 1.12, FS * 0.08); g.fill(); }
        }
        if (blank && (held || Math.floor(t * 2) % 2 === 0)) { g.fillStyle = held ? '#8E9BD0' : PAL.orange; box(g, x0, BAR + FS * 0.3 + LH / 2 - FS * 0.56, FS * 0.52, FS * 1.12, FS * 0.08); g.fill(); }
        if (over && !blank && typed.length && !edit) { /* 写完光标停在末行 */ const i = list.length - 1, y = BAR + FS * 0.3 + (i - scroll + 0.5) * LH; g.font = f.code; const e = x0 + rows[i].tk.reduce((s, q) => s + (q.w ??= g.measureText(q.s).width), 0); g.fillStyle = PAL.orange; box(g, e + FS * 0.04, y - FS * 0.56, FS * 0.52, FS * 1.12, FS * 0.08); g.fill(); }
        edge(g, INK.bg);
        const p = String(d.path ?? ''), nm = nameOf(p), dir = p.slice(0, -nm.length).replace(/[\\/]$/, '').replace(/\\/g, '/');
        bar(g, p, nm, dir, y => {
          const word = held ? zh`已停止` : d.op ? (edit ? zh.of('角标')`修改` : zh.of('角标')`新建`) : '', tint = held ? '#B9C0DE' : PAL.apricot; if (blank) return word ? pill(g, word, CW - PAD, y, tint, PAL.navy) + PAD : PAD;      // 还不知道是新建还是修改，就先不写
          let x = CW - PAD; if (word) x -= pill(g, word, x, y, tint, PAL.navy) + FS * 0.5;
          const adds = rows.filter(r => r.k === 'add').length, dels = rows.filter(r => r.k === 'del').length; g.font = f.small; g.textAlign = 'right';
          if (edit) { if (dels) { g.fillStyle = '#FF8FA3'; g.fillText('−' + dels, x, y); x -= g.measureText('−' + dels).width + FS * 0.4; } if (adds) { g.fillStyle = INK.str; g.fillText('+' + adds, x, y); x -= g.measureText('+' + adds).width; } } else { const s = over ? zh`${rows.length} 行` : zh`${typing ? cur + 1 : 1} / ${rows.length} 行`; g.fillStyle = INK.dim; g.fillText(s, x, y); x -= g.measureText(s).width; }
          g.textAlign = 'left'; return CW - x;
        });
      },
      finish() { held = false; if (blank) return v.end(true); over = true; busy = false; cur = Math.max(0, typed.length - 1); col = typed[cur]?.len ?? 0; const last = edit ? rows.lastIndexOf(typed[cur]) : rows.length - 1; scroll = Math.max(edit ? Math.max(0, Math.round(mid - fit * 0.3)) : 0, Math.ceil(last - fit + 1.6)); v.end(true); },
      hurry(sec) { rate = Math.max(1, (lead + dur - t) / sec); },              // 她先走开了：剩下的几行紧着放完
      pulse: () => (busy ? 1 : 0),
      relayout() { rows.forEach(r => r.tk.forEach(q => { q.w = undefined; })); },
      view() { const list = shown(); return { list, hot: over ? -1 : list.indexOf(typed[cur]), col, over }; },
    };
    return v;
  }

  // 正在写的文件：来多少写多少，光标跟着最后一个字。改文件的，先出要换掉的几行，再出换上去的几行。写完了换成上面那一页
  function liveView(d) {
    const { FS, LH, BAR, PAD, f } = SM, edit = d.op === 'edit', fit = (CH - BAR - FS * 0.45) / LH; let rows = [], t = 0, grown = -9, scroll = 0, beat = -1, held = false;
    const load = () => {
      const part = (s, k) => (s ? linesOf(s).map(s => ({ s, k })) : []), all = edit ? [...part(d.del, 'del'), ...part(d.add, 'add')] : part(d.text, 'new'), lx = lexer(d.path, d.lang, all.map(r => r.s).join('\n')); let no = 0;
      rows = all.map(r => ({ ...r, len: r.s.length, tk: lx(r.s), no: edit ? null : ++no }));
    };
    const v = {
      kind: 'code', live: true, dark: true, glow: 0.42, get id() { return d.id; }, get path() { return d.path; }, get held() { return held; },
      feed(n) { d = n; load(); grown = t; }, halt() { held = true; },
      step(dt) { if (held) return false; t += dt; const to = Math.max(0, Math.ceil(rows.length - fit + 0.6)), was = scroll, k = Math.floor(t * 2), blink = k !== beat; beat = k; scroll = dt ? damp(scroll, to, 14, dt) : to; return blink || Math.abs(scroll - was) > 0.002; },
      paint(g) {
        g.fillStyle = INK.bg; g.fillRect(0, 0, CW, CH); const gut = FS * 0.62 * Math.max(3, String(rows.length).length) + FS * 0.9, x0 = gut + FS * 0.7, last = rows.length - 1; g.fillStyle = INK.gut; g.fillRect(0, BAR, gut, CH - BAR); let cx = x0, cy = BAR + FS * 0.3 + LH / 2;
        for (let i = Math.max(0, Math.floor(scroll)); i < Math.min(rows.length, scroll + fit + 1.5); i++) {
          const r = rows[i], y = BAR + FS * 0.3 + (i - scroll + 0.5) * LH; if (y < BAR - LH) continue; if (r.k !== 'new') { g.fillStyle = r.k === 'del' ? 'rgba(227,38,74,.2)' : 'rgba(63,207,159,.17)'; g.fillRect(0, y - LH / 2, CW, LH); } if (i === last) { g.fillStyle = 'rgba(255,208,166,.17)'; g.fillRect(gut, y - LH / 2, CW - gut, LH); }
          g.font = f.code; g.textAlign = 'right'; g.fillStyle = r.k === 'del' ? '#FF8FA3' : r.k === 'add' ? INK.str : i === last ? PAL.apricot : '#7F88B8'; g.fillText(r.k === 'del' ? '−' : r.k === 'add' ? '+' : r.no, gut - FS * 0.42, y); g.textAlign = 'left';
          const e = drawTokens(g, r.tk, x0, y, INK); if (i === last) { cy = y; cx = Math.min(e, CW - FS * 0.8); }
        }
        if (held || t - grown < 0.3 || Math.floor(t * 2) % 2 === 0) { g.fillStyle = held ? '#8E9BD0' : PAL.orange; box(g, cx + FS * 0.04, cy - FS * 0.56, FS * 0.52, FS * 1.12, FS * 0.08); g.fill(); } edge(g, INK.bg);
        const p = String(d.path ?? ''), nm = nameOf(p); bar(g, p, nm, p.slice(0, -nm.length).replace(/[\\/]$/, ''), y => { let x = CW - PAD; x -= pill(g, held ? zh`已停止` : edit ? zh.of('角标')`修改` : zh.of('角标')`新建`, x, y, held ? '#B9C0DE' : PAL.apricot, PAL.navy) + FS * 0.5; if (rows.length && !edit) { const s = zh`${rows.length} 行`; g.font = f.small; g.fillStyle = INK.dim; const w = g.measureText(s).width; g.fillText(s, x - w, y); x -= w; } return CW - x; });
      },
      finish() { v.end(true); }, pulse: () => (!held && t - grown < 0.3 ? 1 : 0), relayout() { rows.forEach(r => r.tk.forEach(q => { q.w = undefined; })); }, view: () => ({ list: rows, hot: rows.length - 1, col: rows[rows.length - 1]?.len ?? 0, over: false }),
    };
    load(); return v;
  }

  // ---------------- 跑命令
  function termView(d0) {
    const big = FS, bigSmall = f.small; { const { FS, BAR, PAD, f } = SM; return build(FS, BAR, PAD, f); }      // big：跑没跑通、等了多久，这些远处也要看得见
    function build(FS, BAR, PAD, f) {
    let d = d0, t = 0, typed = 0, state = bgDone(d0.state) ? d0.state : 'run', at = 0, name = d0.title, base = d0.sec ?? 0, out = bgDone(state) ? outLines(d0.tail ?? d0.out) : [], lastKey = '', sound = false, held = false, fast = !!(d0.quick || d0.live), grown = -9;      // live：她还在写这条命令，来多少写多少
    const em = FS, lh = em * 1.27, code = face(em, FONT.code);
    const cmd = () => String(d.cmd ?? d.name ?? '').trim(), typeDur = () => (W.reduce || fast || bgDone(d.state) ? 0 : Math.min(1.5, cmd().length / 40));      // 后台的结果不再打一遍命令
    const v = {
      kind: 'term', dark: true, glow: 0.36, get cmd() { return cmd(); }, get id() { return d.id; },
      halt() { if (state === 'run') { held = true; sound = false; } },
      feed(n) { held = false; if (state === 'run' && (n.state === 'run' || !n.state)) base = n.sec == null ? base : n.sec - t; if (n.live) { fast = true; if (n.cmd !== d.cmd) grown = t; } if (n !== d && d.limit) n.limit ??= d.limit; name = n.title ?? name; d = n; if (state === 'run' && n.state && n.state !== 'run') t = Math.max(t, typeDur() + 0.21); },      // 有结果了：命令没打完也不等，当场改口
      step(dt) {
        if (held) return false; const was = Math.floor(t * 2); t += dt; let dirty = Math.floor(t * 2) !== was;       // 光标半秒一闪
        const n = cmd().length, want = typeDur() ? Math.min(n, Math.floor(t / typeDur() * n)) : n; sound = d.live ? t - grown < 0.3 : want > typed && !bgDone(state); if (want !== typed) { typed = want; dirty = true; }
        const s = d.state ?? 'run';
        if (bgDone(s) ? s !== state : s !== 'run' && state === 'run' && typed >= n && t > typeDur() + 0.2) { state = s; at = t; out = outLines(bgDone(s) ? d.tail ?? d.out : d.out); dirty = true; }
        if (state === 'run') { const k = mmss(base + t) + Math.floor(t * 8); if (n && k !== lastKey) { lastKey = k; dirty = true; } } else { if (t - at < 1) dirty = true; if (t - at > 0.8) v.end(true); }
        return dirty;
      },
      paint(g) {
        g.fillStyle = INK.term; g.fillRect(0, 0, CW, CH); const bg = state === 'bg', later = bgDone(state), over = state === 'ok' || state === 'fail', bad = state === 'fail' || state === 'bgfail', k = over && !W.reduce ? clamp((t - at) / 0.4) : 1;
        const x0 = PAD, full = CW - PAD * 2; let y = BAR + lh * 0.75, side = 0, rows = [];
        // 每一行放得多宽：期望和实际挤不下就分成两行，两个值都要看得到
        const fit = (n, w) => { g.font = face(em * 0.75, FONT.code); return excerpt(out.flatMap(s => (isDiff(s) && wideOf(g, s) > w ? s.split(/[，,]\s*(?=实际|actual\b|received\b)/i) : [s])), n); };
        if (over) {                                                 // 侧边色块只在每一行都原样放得下时摆，否则收成顶栏右角的小徽章，一个字也不压
          rows = fit(Math.floor((CH - BAR - lh * 1.99 - em * 0.75) / lh) + 1, full); g.font = code;
          if (rows.every(r => wideOf(g, r.s) <= full - big * 7.4)) side = big * 7.4;
        }
        const cw = full - side;
        if (later) {                                                // 后台的结果：先一句话说清是哪种
          const r = big * 0.9, p = W.reduce ? 1 : ease.back(clamp((t - at) / 0.35)); y = BAR + big * 1.5;
          bad ? cross(g, x0 + r, y, r * p) : tick(g, x0 + r, y, r * p, clamp((t - at) * 3)); put(g, squeeze(g, bad ? zh`后台命令失败` : zh`后台命令已完成`, full - r * 2 - big * 0.7, big * 1.85, FONT.head), x0 + r * 2 + big * 0.7, y + big * 0.05, bad ? '#FF97AB' : INK.str); y += big * 2;
        }
        g.font = face(em, FONT.code, 700); g.fillStyle = PAL.orange; g.fillText('>', x0, y); const x1 = x0 + em * 1.3;
        if (over) put(g, squeeze(g, cmd().replace(/\s*\n\s*/g, ' '), cw - em * 1.3, em, FONT.code), x1, y, INK.text);      // 有结果了，命令收成一行
        else {                                                      // 还在打、在跑最多三行；后台那件事没有多少别的可写，给两行
          g.font = code; const s = cmd().slice(0, typed), most = later ? 2 : 3, all = s ? wrapText(g, s, cw - em * 1.9) : [''], few = d.live ? all.slice(-most) : all.slice(0, most); let cx = x1;      // 正写着的，看最后几行
          if (!d.live && all.length > most) few[most - 1] = cut(g, all.slice(most - 1).join(' '), cw - em * 1.9);
          few.forEach((r, i) => { if (i) y += lh; cx = x1 + put(g, r, x1, y, INK.text); });
          if (state === 'run' && (held || typed < cmd().length || Math.floor(t * 2) % 2 === 0)) { g.fillStyle = held ? '#8E9BD0' : PAL.orange; box(g, cx + em * 0.06, y - em * 0.55, em * 0.52, em * 1.1, em * 0.08); g.fill(); }
        }
        y += lh * (over || later ? 0.62 : 0.78);
        if (bg) {                                                   // 只是换了地方跑：不打勾，不报用时，之后看贩卖机
          const q = W.reduce ? 1 : ease.outCubic(clamp((t - at) / 0.35)); g.globalAlpha = q; g.fillStyle = 'rgba(108,192,255,.16)'; box(g, x0, y, cw, big * 5.2, big * 0.5); g.fill(); g.fillStyle = INK.fn; box(g, x0, y, big * 0.3, big * 5.2, big * 0.15); g.fill();
          put(g, zh`已转到后台`, x0 + big * 1.2, y + big * 1.75, INK.fn, face(big * 1.75, FONT.head)); put(g, squeeze(g, zh`在贩卖机那边接着运行，完成后会掉一罐出来`, cw - big * 2, big), x0 + big * 1.2, y + big * 3.75, INK.text); g.globalAlpha = 1;
        }
        if (state === 'run' && !held && !d.live && cmd() && typed >= cmd().length) {
          g.fillStyle = INK.line; g.fillRect(x0, y, cw, 3); y += big * 1.7; ring(g, x0 + big * 0.8, y, big * 0.62, Math.floor(t * 8) / 8);
          g.font = face(big * 1.75, FONT.head); const w = put(g, zh.of('计时')`运行中 ${mmss(base + t)}`, x0 + big * 2, y, INK.fn); if (d.limit) { g.font = bigSmall; g.fillStyle = INK.dim; g.fillText(zh`最多等 ${Math.round(d.limit / 60)} 分钟`, x0 + big * 2.8 + w, y + big * 0.2); }
        }
        if (over || (later && out.some(q => q.trim()))) {
          g.fillStyle = INK.line; g.fillRect(x0, y, cw, 3); y += lh * 0.62;
          if (later) rows = fit(Math.floor((CH - y - em * 0.75) / lh) + 1, cw);
          rows.slice(0, Math.ceil(rows.length * k)).forEach((r, i) => {
            const s = r.s; g.globalAlpha = r.note ? 0.72 : 1; put(g, squeeze(g, s, cw, em, FONT.code), x0, y + i * lh, r.note ? INK.str : isErr(s) || (bad && isDiff(s)) ? '#FF97AB' : /(✓|✔|√|\bok\b|\bpass(ed)?\b|\bdone\b|通过|完成)/i.test(s) ? INK.str : '#D5DAF2'); g.globalAlpha = 1;
          });
          if (!out.some(q => q.trim()) && k >= 1) { g.font = f.small; g.fillStyle = INK.dim; g.fillText(zh`没有输出`, x0, y); }
        }
        const p = !over ? 0 : W.reduce ? 1 : clamp((t - at - 0.2) / 0.3), word = bad ? zh`运行失败` : zh`运行完成`, span = d.sec !== 0 ? took(d.sec ?? at) : '';
        if (side) {
          const px = CW - PAD - side / 2 + big * 0.35, py = (BAR + CH) / 2 - big * 1.3, r = big * 2.15 * (p ? 0.7 + 0.3 * ease.back(p) : 0);
          g.fillStyle = bad ? 'rgba(227,38,74,.13)' : 'rgba(63,207,159,.10)'; box(g, px - side / 2 + big * 0.2, BAR + big * 0.55, side - big * 0.4, CH - BAR - big * 1.1, big * 0.5); g.fill();
          if (p) { g.globalAlpha = Math.min(1, p * 2); bad ? cross(g, px, py, r) : tick(g, px, py, r, clamp(p * 1.6 - 0.4)); g.textAlign = 'center'; g.font = face(big * 1.45, FONT.head); g.fillStyle = bad ? '#FF97AB' : INK.str; g.fillText(word, px, py + big * 3.5); g.font = bigSmall; g.fillStyle = INK.text; if (span) g.fillText(zh`耗时 ${span}`, px, py + big * 5.05); g.textAlign = 'left'; g.globalAlpha = 1; }
        }
        bar(g, 'term', name ?? zh`命令行`, d.cwd ?? '', y => {
          if (held) return pill(g, zh`已停止`, CW - PAD, y, '#B9C0DE', PAL.navy);
          if (!over || side) return 0;
          const s = !span ? word : bad ? zh`运行失败 ${span}` : zh`运行完成 ${span}`; g.font = face(FS * 0.98, FONT.body, 700); const w = wideOf(g, s) + FS * 2.05, x = CW - PAD * 0.6 - w;
          if (p) { g.globalAlpha = p; g.fillStyle = bad ? PAL.melon : PAL.mint; g.fillRect(0, BAR - 3, CW, FS * 0.14); g.fillStyle = PAL.milk; box(g, x, y - FS * 0.68, w, FS * 1.36, FS * 0.68); g.fill(); bad ? cross(g, x + FS * 0.72, y, FS * 0.46) : tick(g, x + FS * 0.72, y, FS * 0.46); put(g, s, x + FS * 1.42, y + FS * 0.03, bad ? '#B5122F' : '#0F6448'); g.globalAlpha = 1; }
          return w + PAD;
        });
      },
      finish() { held = false; t = Math.max(t, 1.6 + typeDur()); typed = cmd().length; if ((d.state ?? 'run') !== 'run') { v.step(0); at = t - 5; } v.end(true); },
      pulse: () => (sound ? 1 : 0),
      view: () => ({ cmd: cmd().slice(0, typed), out: state === 'run' || state === 'bg' ? [] : out, state, held }),
    };
    return v;
    }
  }

  // ---------------- 一页文字：网页和便条共用。先排成一串操作，画的时候只画看得见的
  function flow(g, text, x, w, fs) {
    const ops = []; let y = 0, code = false; const clean = s => s.replace(/\*\*|__|`/g, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1');
    const para = (s, font, em, c, dx = 0, mark) => {
      g.font = font; let lines;
      if (s.includes('→')) {                                        // 流程：一行排下最好（缩到 75% 为限），排不下就在箭头处换行，每一步都是整的
        const room = w - dx, k = Math.max(0.75, Math.min(1, room / wideOf(g, s) * 0.99)); em *= k; g.font = font = font.replace(/[\d.]+(?=px)/, q => (q * k).toFixed(1));
        lines = []; for (const step of s.split(/\s*(?=→)/)) { const last = lines.length - 1, joined = last < 0 ? step : lines[last] + (EN ? ' ' : '　') + step; if (last >= 0 && wideOf(g, joined) <= room) lines[last] = joined; else lines.push(step); }
      } else lines = wrapText(g, s, w - dx);
      lines.forEach((l, i) => { const y0 = y + em * 0.8; ops.push({ y: y0, h: em, draw: (q, yy) => { if (!i && mark) mark(q, x, yy); put(q, l, x + dx, yy, c, font); } }); y += em * 1.6; });
    };
    for (const raw of linesOf(text)) {
      if (/^\s*```/.test(raw)) { code = !code; y += fs * 0.35; continue; }
      if (code) { const y0 = y + fs * 0.7; ops.push({ y: y0, h: fs, draw: (q, yy) => { q.fillStyle = '#F4E8D6'; q.fillRect(x, yy - fs * 0.72, w, fs * 1.44); q.save(); q.beginPath(); q.rect(x, yy - fs, w, fs * 2); q.clip(); put(q, raw, x + fs * 0.6, yy, PAL.navy, face(fs * 0.88, FONT.code)); q.restore(); } }); y += fs * 1.4; continue; }
      const s = raw.trim(); let k; if (!s) { y += fs * 0.55; continue; }
      if ((k = /^(#{1,4})\s+(.*)/.exec(s))) { const em = fs * [1.5, 1.32, 1.14, 1.05][k[1].length - 1]; if (y) y += em * 0.35; para(clean(k[2]), face(em, FONT.body, 700), em, PAL.navy); continue; }
      if ((k = /^(?:[-*•]|(\d+)[.、)])\s+(.*)/.exec(s))) { para(clean(k[2]), face(fs), fs, '#33406F', fs * 1.35, (q, xx, yy) => { if (k[1]) { q.font = face(fs, FONT.body, 700); q.fillStyle = PAL.navy; q.fillText(k[1] + '.', xx, yy); } else { q.fillStyle = PAL.orange; box(q, xx + fs * 0.35, yy - fs * 0.13, fs * 0.28, fs * 0.28, fs * 0.08); q.fill(); } }); continue; }
      if (s[0] === '>') { const y0 = y; para(clean(s.slice(1).trim()), face(fs), fs, '#6A6F95', fs * 0.9); const y1 = y; ops.push({ y: (y0 + y1) / 2, h: y1 - y0, draw: (q, yy) => { q.fillStyle = PAL.apricot; q.fillRect(x, yy - (y1 - y0) / 2, fs * 0.2, y1 - y0 - fs * 0.3); } }); continue; }
      para(clean(s), face(fs), fs, '#33406F');
    }
    return { ops, h: y };
  }
  // 一句标题，或者标题下面带几行字（接到任务、压缩、工作流的几步）。只有标题就居中写大
  function noteView(d) {
    const x = CW * 0.1, w = CW * 0.76, bare = !String(d.text ?? '').trim(); let page, H, t = 0, y = 0, titles;
    const body = () => { const s = String(d.text ?? ''), m = s.match(/^\s*#+\s*(.+?)\s*(\n|$)/); return m && m[1] === (d.title ?? '').trim() ? s.slice(m[0].length) : s; };      // 正文开头又写一遍标题的，去掉
    const v = {
      kind: 'note', dark: false, glow: 0.95,
      relayout() {
        const g = A.g; let em = FS * 1.9; g.font = face(em, FONT.head); const one = w / wideOf(g, d.title ?? ''); if (one < 1 && one > 0.66) em *= one * 0.99; const font = face(em, FONT.head); g.font = font; titles = wrapText(g, d.title ?? '', w).slice(0, 2).map((s, i) => ({ s, y: em * 1.35 + i * em * 1.28, font }));
        const y0 = titles.length ? titles[titles.length - 1].y + em * 1.15 : FS; page = flow(g, body(), x, w, FS * 1.06); page.y0 = y0; H = y0 + page.h + FS * 1.2; y = Math.min(y, Math.max(0, H - CH));
      },
      step(dt) { t += dt; if (t > 0.6) v.end(true); const max = Math.max(0, H - CH); if (t < 1.6 || y >= max || W.reduce) return false; y = Math.min(max, y + FS * 0.62 * smooth(1.6, 2.4, t) * dt); return true; },
      paint(g) {
        const o = bare ? CH / 2 - titles.reduce((s, q) => s + q.y, 0) / titles.length : -y; g.fillStyle = '#FFFBF3'; g.fillRect(0, 0, CW, CH); g.fillStyle = '#FBEFDD'; g.fillRect(0, 0, CW * 0.045, CH); g.fillStyle = PAL.orange; g.fillRect(CW * 0.045 - FS * 0.14, 0, FS * 0.14, CH);
        for (const q of titles) if (q.y + o > -FS * 2) put(g, q.s, x, q.y + o, PAL.navy, q.font);
        for (const p of page.ops) { const yy = page.y0 + o + p.y; if (yy > -p.h && yy < CH + p.h) p.draw(g, yy); }
        if (H > CH) { const bh = CH * CH / H, by = (CH - bh) * y / (H - CH); g.fillStyle = 'rgba(30,42,90,.16)'; box(g, CW - FS * 0.5, by + FS * 0.2, FS * 0.2, bh - FS * 0.4, FS * 0.1); g.fill(); }
      },
      finish() { t = Math.max(t, 1); v.end(true); },
    };
    return v;
  }
  // ---------------- 搜网页、读网页：大概示意一下就够。只写搜了什么、在读哪个网址，搜到的一条条和网页正文都不铺。d 就是那件工具本身，它一结束这里自己改口
  function webView(d) {
    let t = 0, mark2 = -1, held = false; const find = d.kind === 'search', path = () => { try { return decodeURI(new URL(/^\w+:/.test(d.url) ? d.url : 'https://' + d.url).pathname).replace(/\/$/, ''); } catch { return ''; } };      // 地址不完整就只写网站名
    const said = () => (d.over ? d.ok === false ? [cross, find ? zh`搜索失败` : zh`打开失败`] : !find ? [tick, zh`读取完成`] : d.hits?.length ? [tick, zh.of('搜网页')`找到 ${d.hits.length} 条`] : d.hits ? [null, zh`没有结果`] : [tick, zh`搜索完成`] : held ? [halted, zh`已停止`] : [null, find ? zh`搜索中` : zh`读取中`]);
    const v = {
      kind: 'web', dark: false, glow: 0.85, from: d, feed() { held = false; mark2 = -1; }, halt() { held = true; },
      step(dt) { t += dt; if (t > 0.6) v.end(true); const k = d.over ? 9 : held ? 8 : W.reduce ? 3 : Math.floor(t * 2.5) % 4; if (k === mark2) return false; mark2 = k; return true; },
      paint(g) {
        const w = CW * 0.82, x = (CW - w) / 2, h = FS * 2.9, name = find ? '' : String(d.title ?? '').trim(), cy = CH * (name ? 0.31 : 0.4), r = FS * 0.62, ix = x + FS * 1.6, tx = ix + FS * 1.4, room = x + w - FS * 1.3 - tx;
        g.fillStyle = '#FFFBF3'; g.fillRect(0, 0, CW, CH); shade(g, x, cy - h / 2, w, h, h / 2, '94,62,48', 0.03); g.fillStyle = '#FFFFFF'; box(g, x, cy - h / 2, w, h, h / 2); g.fill(); stroke(g, find ? PAL.orange : PAL.sky, FS * 0.13); g.stroke();
        if (find) { stroke(g, PAL.orange, FS * 0.22); g.beginPath(); g.arc(ix - r * 0.15, cy - r * 0.15, r * 0.75, 0, 7); g.moveTo(ix + r * 0.42, cy + r * 0.42); g.lineTo(ix + r, cy + r); g.stroke(); put(g, squeeze(g, d.q || zh.of('搜网页')`网页`, room, FS * 1.5, FONT.body, 700), tx, cy + FS * 0.04, PAL.navy); }
        else { globe(g, ix, cy, r); const s = squeeze(g, d.url ? hostOf(d.url) : zh`一个网页`, room, FS * 1.4, FONT.body, 700), e = tx + put(g, s, tx, cy + FS * 0.04, PAL.navy), p = path(); g.font = f.body; if (p && tx + room - e > FS * 3) put(g, cut(g, p, tx + room - e - FS * 0.2), e + FS * 0.15, cy + FS * 0.1, DAY.dim); }
        if (name) { const s = squeeze(g, name, w - FS * 2, FS * 1.45, FONT.body, 700); put(g, s, (CW - wideOf(g, s)) / 2, cy + FS * 3.15, PAL.navy); }
        const [sign, s] = said(), y = cy + FS * (name ? 5.55 : 3.6), em = FS * 1.5, wait = !d.over && !held; g.font = face(em, FONT.head); const sw2 = wideOf(g, s), all = sw2 + (sign ? em * 1.45 : wait ? em * 1.7 : 0); let sx = (CW - all) / 2; if (sign) { sign(g, sx + em * 0.52, y, em * 0.52); sx += em * 1.45; }
        g.font = face(em, FONT.head); g.fillStyle = d.over ? PAL.navy : DAY.dim; g.fillText(s, sx, y + em * 0.04); if (wait) for (let i = 0; i < 3; i++) { g.fillStyle = i < mark2 ? PAL.orange : '#E9DCC8'; g.beginPath(); g.arc(sx + sw2 + em * (0.55 + i * 0.5), y + em * 0.08, em * 0.14, 0, 7); g.fill(); }
      },
      finish() { t = Math.max(t, 1); v.end(true); },
    };
    return v;
  }

  // ---------------- 读文件：从左上一张张铺开，读完收成一摞
  function readView() {
    let list = [], n = 0, t = 0, seen = 0, k = 0, folding = false, moving = true; const big = FS, bigSmall = f.small; return build(SM.FS, SM.f);
    function build(FS, f) {
    const cw = Math.round(CW * 0.86), ch = Math.round(CH * 0.84), head = FS * 1.6, em = FS * 0.96;
    const make = c => {
      const s = c.sheet ??= Object.assign(document.createElement('canvas'), { width: cw, height: ch }), g = s.getContext('2d'); g.textBaseline = 'middle'; g.fillStyle = '#FFFBF2'; g.fillRect(0, 0, cw, ch); g.fillStyle = '#FFE2C4'; g.fillRect(0, 0, cw, head);
      fileIcon(g, c.path, FS * 0.5, head / 2 - FS * 0.52, FS * 1.04); g.font = f.name; put(g, cut(g, nameOf(c.path), cw * 0.6), FS * 1.65, head / 2, PAL.navy); const lx = lexer(c.path, c.lang); g.font = face(em, FONT.code);
      linesOf(c.text).slice(0, 36).forEach((r, i) => { const y = head + em * 0.95 + i * em * 1.34; if (y > ch) return; g.textAlign = 'right'; g.fillStyle = '#C3BBC4'; g.fillText(i + (c.line ?? 1), em * 1.9, y); g.textAlign = 'left'; drawTokens(g, lx(r), em * 2.6, y, DAY); });
    };
    const v = {
      kind: 'read', dark: false, glow: 0.8, get folded() { return folding; },
      feed(d) { if (d.redo) { const c = list.findLast(c => c.path === d.path && c.text == null); if (c) { Object.assign(c, { text: d.text, line: d.line }); make(c); moving = true; } return; } const c = { path: d.path, text: d.text, lang: d.lang, line: d.line, born: t, x: null }; make(c); list.push(c); if (list.length > 6) list.shift(); n += 1 + (d.skip ?? 0); seen = t; folding = false; k = 0; moving = true; v.ended = false; },
      fold() { if (list.length) { folding = true; moving = true; } },
      relayout() { list.forEach(make); },
      step(dt) {
        t += dt; if (t - seen > 0.5) v.end(true); if (!folding && list.length > 2 && t - seen > 2.4) v.fold(); if (folding) k = damp(k, 1, 9, dt); if (!moving) return false;
        const m = list.length, w0 = 0.86 - 0.06 * (m - 1), h0 = 0.84 - 0.07 * (m - 1), sx = m > 1 ? (0.95 - w0) / (m - 1) : 0, sy = m > 1 ? (0.93 - h0) / (m - 1) : 0; let rest = 0;
        list.forEach((c, i) => {
          const to = folding ? { x: 0.09 + i * 0.006, y: 0.2 - i * 0.012, w: 0.4, h: 0.62 } : { x: m > 1 ? 0.025 + i * sx : 0.07, y: m > 1 ? 0.04 + i * sy : 0.08, w: w0, h: h0 };
          if (c.x == null || W.reduce) Object.assign(c, c.x == null && !W.reduce ? { x: to.x + 0.03, y: to.y + 0.05, w: to.w, h: to.h } : to);
          for (const q of ['x', 'y', 'w', 'h']) { rest += Math.abs(to[q] - c[q]); c[q] = damp(c[q], to[q], 13, dt); }
        });
        if (rest < 0.002 && t - seen > 0.3 && (!folding || k > 0.99)) moving = false; return true;
      },
      paint(g) {
        g.fillStyle = '#FBEEDC'; g.fillRect(0, 0, CW, CH);
        for (const c of list) {
          const x = (c.x ?? 0) * CW, y = (c.y ?? 0) * CH, w = Math.min(cw, c.w * CW), h = Math.min(ch, c.h * CH), r = FS * 0.35; g.globalAlpha = W.reduce ? 1 : clamp((t - c.born) / 0.12);
          shade(g, x, y, w, h, r, '94,62,48', 0.055); g.save(); box(g, x, y, w, h, r); g.clip(); g.drawImage(c.sheet, 0, 0, w, h, x, y, w, h);
          const q = g.createLinearGradient(x + w - FS * 2.4, 0, x + w - FS * 0.2, 0); q.addColorStop(0, 'rgba(255,251,242,0)'); q.addColorStop(1, '#FFFBF2'); g.fillStyle = q; g.fillRect(x + w - FS * 2.4, y + FS * 1.42, FS * 2.4, h);      // 长行往右淡掉，不齐刷刷切断
          g.restore(); stroke(g, 'rgba(30,42,90,.22)', 3); box(g, x, y, w, h, r); g.stroke(); g.globalAlpha = 1;
        }
        if (folding) {
          const FS = big, s = zh`已读取 ${n} 个文件`, x = CW * 0.545; g.font = face(FS * 2.1, FONT.head); const z = FS * 2.1 * Math.min(1, CW * 0.41 / g.measureText(s).width);      // 屏幕窄的那几版放不下大字，就缩到刚好放下
          g.globalAlpha = smooth(0.35, 0.9, k); put(g, s, x, CH * 0.47, PAL.navy, face(z, FONT.head)); g.fillStyle = PAL.mint; tick(g, x + FS * 0.75, CH * 0.47 + FS * 2.1, FS * 0.6); g.font = bigSmall; put(g, zh`已完成`, x + FS * 1.75, CH * 0.47 + FS * 2.12, DAY.dim); g.globalAlpha = 1;
        }
      },
      finish() { list.forEach(c => { c.born = -9; }); for (let i = 0; i < 20; i++) v.step(1 / 20); t = seen + 0.6; v.end(true); },
    };
    return v;
    }
  }

  // ---------------- 看图：四周留白，像灯箱
  function imageView(d) {
    let pic = null, iw = 0, ih = 0, t = 0, dirty = false, bad = false; const maxW = CW * 0.8, maxH = CH * (d.name ? 0.76 : 0.84);
    const fit = (w, h) => { const k = Math.min(maxW / w, maxH / h); iw = Math.round(w * k); ih = Math.round(h * k); };
    if (d.draw) { fit(d.w ?? 16, d.h ?? 9); pic = Object.assign(document.createElement('canvas'), { width: iw, height: ih }); d.draw(pic.getContext('2d'), iw, ih); } else if (d.url && !/^(blob|data):/.test(d.url) && new URL(d.url, location.href).origin !== location.origin) bad = true;      // 外站的图片地址不去请求：对方会知道这台电脑在看它。真图片由本机转好了再送进来
    else if (d.url) { const m = new Image(); m.crossOrigin = 'anonymous'; m.onload = () => { pic = m; fit(m.naturalWidth || 16, m.naturalHeight || 9); dirty = true; }; m.onerror = () => { bad = true; dirty = true; }; m.src = d.url; }
    const v = {
      kind: 'image', dark: false, glow: 1,
      step(dt) { t += dt; if (t > 0.6) v.end(true); const q = dirty; dirty = false; return q; },
      paint(g) {
        const q = g.createRadialGradient(CW / 2, CH * 0.45, 0, CW / 2, CH * 0.45, CW * 0.6); q.addColorStop(0, '#FFFDF8'); q.addColorStop(1, '#F8EAD6'); g.fillStyle = q; g.fillRect(0, 0, CW, CH);
        const cy = CH * (d.name ? 0.455 : 0.5), x = (CW - iw) / 2, y = cy - ih / 2, m = FS * 0.4; g.textAlign = 'center';
        if (pic) { shade(g, x - m, y - m, iw + m * 2, ih + m * 2, FS * 0.2, '94,62,48', 0.05); g.fillStyle = '#fff'; box(g, x - m, y - m, iw + m * 2, ih + m * 2, FS * 0.18); g.fill(); if (hide) { g.fillStyle = '#B9BEDA'; g.fillRect(x, y, iw, ih); g.textAlign = 'left'; fileIcon(g, d.name || '.png', CW / 2 - FS * 1.6, cy - FS * 2, FS * 4); g.textAlign = 'center'; } else g.drawImage(pic, x, y, iw, ih); } else if (bad) { g.font = f.body; g.fillStyle = DAY.dim; g.fillText(zh`这张图没打开`, CW / 2, cy); }
        if (d.name) { g.font = f.small; put(g, cut(g, nameOf(d.name), CW * 0.8), CW / 2, CH * 0.935, DAY.dim); } g.textAlign = 'left';
      },
      finish() { v.end(true); },
    };
    return v;
  }

  // ---------------- 没事时、关着时、帮手们在忙
  let project = '';                                              // 会话叫什么，总览那块屏也要写
  function idleView(d) {
    let key = ''; const night = () => W.env.name === 'night';
    const v = {
      kind: 'idle', get dark() { return night(); }, get glow() { return night() ? 0.35 : 0.7; }, feed(n) { d = n; key = ''; if (n?.name != null) project = n.name; }, step() { v.end(true); const k = W.env.name + clockNow().getMinutes(); if (k === key) return false; key = k; return true; },
      paint(g) { calmClock(g, CW, CH, FS, d ?? {}); }, finish() { v.end(true); },
    };
    if (d?.name != null) project = d.name; return v;
  }
  const offView = d => ({ kind: 'off', dark: true, off: true, glow: 0, step() { this.end(true); return false; }, paint(g) { g.fillStyle = '#10173A'; g.fillRect(0, 0, CW, CH); if (d?.text) { g.textAlign = 'center'; put(g, d.text, CW / 2, CH / 2, '#7C86BC', f.body); g.textAlign = 'left'; } }, finish() { this.end(true); } });
  function agentsView(d) {                                       // 名单按派出的先后，做完了也留在原位，十五个都写得下
    let t = 0; const v = {
      kind: 'agents', dark: false, glow: 0.8, feed(n) { d = n; v.fresh = true; }, step(dt) { const a = Math.floor(t * 8); t += dt; v.end(true); const q = v.fresh; v.fresh = false; return q || (Math.floor(t * 8) !== a && !W.reduce && (d.list ?? []).some(p => (p.state ?? 'run') === 'run')); },
      paint(g) {
        g.fillStyle = '#FFFBF3'; g.fillRect(0, 0, CW, CH); const list = d.list ?? [], n = list.length, top = FS * 2.4, m = CW * 0.035, gap = FS * 0.6, H = CH - top - FS * 0.3;
        // 几列：名字要认得出是谁，字也别太小。英文名很长，宁可字小一点也少截一点
        g.font = face(100, FONT.body, 700); const long = Math.max(3, ...list.map(p => wideOf(g, p.name ?? '') / 100)), size = c => Math.min(FS * 0.96, H / Math.ceil(n / c) * 0.72);
        const see = c => Math.min(1, size(c) / (FS * 0.93)) ** 1.5 * Math.min(1, ((CW - m * 2 - (c - 1) * gap) / c / size(c) - 2.4) / long), cols = [2, 3].reduce((a, c) => (see(c) > see(a) + 0.01 ? c : a), 1);
        const rows = Math.min(Math.ceil(n / cols), Math.floor(H / (FS * 0.5 / 0.72))), rh = Math.min(FS * 1.75, H / Math.max(1, rows)), em = Math.min(FS * 0.96, rh * 0.72), max = rows * cols, more = n > max ? n - (max - 1) : 0, cw = (CW - m * 2 - (cols - 1) * gap) / cols;
        const count = s => list.filter(p => (p.state ?? 'run') === s).length, hy = FS * 1.25;
        g.font = face(FS * 1.45, FONT.head); g.fillStyle = PAL.navy; const head = d.title ?? (count('run') ? zh`小助手工作中` : zh`小助手已完成`); g.fillText(head, m, hy);
        const tally = [[zh`已完成 ${count('done')} / ${n}`, PAL.navy, 1.3], [count('fail') ? zh.of('几个')`失败 ${count('fail')}` : '', '#C21D3F', 1.05], [count('stop') ? zh.of('几个')`已停止 ${count('stop')}` : '', DAY.dim, 1.05]], free = EN ? CW - m * 2 - wideOf(g, head) - FS * 2.4 : 0, need = EN ? tally.reduce((a, [s, , q]) => { g.font = face(FS * q, FONT.head); return a + wideOf(g, s); }, 0) : 0, thin = need > free ? Math.max(0.6, free / need) : 1;      // 英文的几个数写不下，就一起缩
        let x = CW - m; for (const [s, c, size2] of tally) { if (!s) continue; g.font = face(FS * size2 * thin, FONT.head); x -= wideOf(g, s); put(g, s, x, hy + FS * 0.04, c); x -= FS * 0.7; }
        const nm = em * clamp((cw / em - 2.4) / long, 0.82, 1); g.font = face(nm, FONT.body, 700); const nw = Math.min(cw - em * 2.4, Math.max(em * 3, ...list.map(p => wideOf(g, p.name ?? ''))));      // nm：名字的字号，整张名单一个样
        list.slice(0, more ? max - 1 : max).forEach((p, i) => {
          const y = top + (i % rows + 0.5) * rh, x0 = m + Math.floor(i / rows) * (cw + gap), s = p.state ?? 'run', ix = x0 + em * 0.9; g.fillStyle = s === 'fail' ? '#FFE1E5' : i % rows % 2 ? '#FFFBF3' : '#FBF0DF'; box(g, x0, y - rh / 2, cw, rh * 0.96, em * 0.3); g.fill();
          if (s === 'done') tick(g, ix, y, em * 0.52); else if (s === 'fail') cross(g, ix, y, em * 0.52); else if (s === 'stop') halted(g, ix, y, em * 0.52); else ring(g, ix, y, em * 0.42, Math.floor(t * 8) / 8);
          g.font = face(nm, FONT.body, 700); put(g, cut(g, p.name ?? '', nw + 1), x0 + em * 1.85, y, s === 'fail' ? '#B5122F' : s === 'stop' ? DAY.dim : PAL.navy);
          const x2 = x0 + em * 2.5 + nw, room = x0 + cw - x2 - em * 0.4; if (room > em * 4) put(g, squeeze(g, p.what ?? p.text ?? '', room, em * 0.96), x2, y, '#4A5281');
        });
        if (more) { g.font = f.small; g.fillStyle = DAY.dim; g.fillText(zh`还有 ${more} 个`, m + (cols - 1) * (cw + gap) + em * 1.85, top + (rows - 0.5) * rh); }
      },
      finish() { v.end(true); },
    };
    return v;
  }
  // ---------------- 换内容：新画面从左往右擦进来
  const MAKE = { code: d => (d.live ? liveView(d) : codeView(d)), term: termView, web: webView, note: noteView, read: readView, image: imageView, idle: idleView, off: offView, agents: agentsView };
  let cur = null, front = B, wipe = null, owe = false, gate = 0, turn = 0;      // turn：换了内容。1 = 新的一面还没画，2 = 在背后画好了、还没传给显卡。画、传、换面分在两帧，免得一帧太重
  function draw() {
    const s = turn ? (front === A ? B : A) : front, g = s.g; g.save(); g.textAlign = 'left'; g.globalAlpha = 1; cur.paint(g, CW, CH); g.restore(); owe = false; gate = 0; if (turn) turn = 2; else { s.tex.needsUpdate = true; deskOwe = true; }
  }
  function flip() {
    turn = 0; front = front === A ? B : A; front.tex.needsUpdate = true; deskOwe = true; glass.uniforms.tA.value = front === A ? B.tex : A.tex; glass.uniforms.tB.value = front.tex; glass.uniforms.uK.value = 0; wipe?.cancel(); wipe = tween(W.reduce ? 0.01 : 0.18, k => { glass.uniforms.uK.value = k; }, ease.io);
  }
  function handle(v) {
    if (!v.end) { let res; v.done = new Promise(r => { res = r; }); v.end = ok => { if (!v.ended) { v.ended = true; res(ok); } }; } else if (v.ended === false) { let res; v.done = new Promise(r => { res = r; }); v.end = ok => { if (!v.ended) { v.ended = true; res(ok); } }; }
    return { kind: v.kind, done: v.done, finish() { if (cur !== v) return; v.finish(); owe = true; gate = FPS; }, halt() { if (cur !== v || !v.halt) return; v.halt(); owe = true; gate = FPS; }, hurry(sec) { if (cur === v) v.hurry ? v.hurry(sec) : v.finish(); }, progress: () => v.progress?.() ?? 0, pulse: () => (cur === v ? v.pulse?.() ?? 0 : 0) };
  }
  function big(kind = 'idle', data) {
    if (!MAKE[kind]) { console.warn('大屏没有这种内容：' + kind); kind = 'idle'; }
    const d = data ?? {};
    if (kind === 'read' && (data == null || d.end)) { if (cur?.kind === 'read') { cur.fold(); return handle(cur); } return { done: Promise.resolve(true), finish() {}, pulse: () => 0 }; } if (kind === 'read' && d.redo && cur?.kind !== 'read') return { done: Promise.resolve(true), finish() {}, pulse: () => 0 };
    // 同一件事的后续不重新开屏：接着读、命令出结果、名单更新、批准以后接着搜
    const self = d.id != null && cur?.id === d.id && !cur.ended; if (cur?.kind === kind && ((kind === 'web' && cur.from === d) || (self && (kind === 'term' || (d.live && cur.live))) || (kind === 'read' && d.redo) || (kind === 'read' && !d.anew && !(cur.folded && W.t - cur.at > 6)) || (kind === 'term' && !d.anew && ((String(d.cmd ?? '').trim() === cur.cmd && !cur.ended) || !cur.cmd)) || kind === 'idle' || kind === 'agents')) { cur.feed(d); cur.at = W.t; owe = true; return handle(cur); }
    const same = kind === 'code' && cur?.kind === 'code' && (cur.blank || (cur.live && self) ? !cur.path || cur.path === d.path : cur.path === d.path && (cur.held || d.from === 1));      // 先开了空文件，现在名字或内容到了；或者从停下的地方接着写：都不再擦一遍
    cur?.end?.(false); const v = MAKE[kind](d), h = handle(v); v.at = W.t; if (kind === 'read') { v.feed(d); } v.relayout?.(); v.step(0);
    cur = v; owe = true; if (!same) turn = 1; gate = FPS; desk('auto'); return h;
  }

  // ---------------- 角标：立在屏框左上角外面，不压着文件名
  const tag = sheet(512, 128), tagW = 0.64, tagMesh = add(wall, flat(tagW, tagW / 4, tagW / 8), panelMat(tag.tex, null, { alpha: true }), -it.w / 2 + tagW / 2 + 0.03, it.h / 2 + tagW / 8 + 0.02, 0.015, { cast: false, receive: false }); tagMesh.visible = false; let tagText = null;
  function mark(s) {
    if (s === undefined) s = null; tagText = s; tagMesh.visible = !!s; if (!s) return;
    const g = tag.g; g.clearRect(0, 0, 512, 128); g.font = face(76, FONT.head); if (EN) s = squeeze(g, s, 424, 76, FONT.head); const w = Math.min(500, g.measureText(s).width + 76); g.fillStyle = PAL.navy; box(g, 4, 4, w, 120, 60); g.fill(); g.fillStyle = PAL.apricot; box(g, 10, 10, w - 12, 108, 54); g.fill(); g.fillStyle = PAL.navy; g.fillText(s, 40, 67); tag.tex.needsUpdate = true;
    const k = (w + 8) / 512, q = flat(tagW * k, tagW / 4, tagW / 8 - 0.002), uv = q.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * k); tagMesh.geometry.dispose(); tagMesh.geometry = q; tagMesh.position.x = -it.w / 2 + tagW * k / 2 + 0.03;      // 底板跟着字的长短裁，透明的地方不留影子
  }

  // ================================================================ 待办板：浅木框白板，白钢脚带小轮；贴墙的就没有脚
  const bt = items.board, onWall = !!bt.wall, by = L.floorY(bt.x, bt.z), stand = group(root, bt.x, 0, bt.z, bt.ry), BW = bt.w, BH = bt.h, PXB = 1400, BK = PXB / BW, paper = sheet(PXB, BH * BK), bem = clamp(17.5 / pxPerM(bt.x, bt.y, bt.z), 0.066, BH / 8) * BK, bz = onWall ? clamp(gapOf(bt), 0, 0.12) : 0;
  const bm = new THREE.MeshStandardMaterial({ map: paper.tex, roughness: 0.42, emissive: '#fff', emissiveMap: paper.tex, emissiveIntensity: 0.2 });
  bm.onBeforeCompile = s => { s.fragmentShader = W.inky(s.fragmentShader).replace('void main() {', TAP + '\nvoid main() {').replace('#include <map_fragment>', 'diffuseColor *= tap(map, vMapUv);').replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance *= tap(emissiveMap, vEmissiveMapUv).rgb;'); }; bm.customProgramCacheKey = () => 'todo-board'; W.airy(bm);      // 挂墙的板子挨着灯，inky 管着不让字发灰
  const bf = onWall ? Math.max(0, 0.034 - bz) : 0; add(stand, new THREE.PlaneGeometry(BW, BH), bm, 0, bt.y, bf + 0.0015, { cast: false, name: 'todo' });
  K.at(bt.x, 0, bt.z, bt.ry, () => {
    K.box(BW + 0.02, BH + 0.02, 0.022, STEEL, 0, bt.y, bf - 0.0115, satin); for (const s of [-1, 1]) { K.box(0.028, BH + 0.056, 0.034, OAK, s * (BW / 2 + 0.013), bt.y, bf - 0.006, { m: 'oak', r: 0.005 }); K.box(BW, 0.028, 0.034, OAK, 0, bt.y + s * (BH / 2 + 0.013), bf - 0.006, { m: 'oak', r: 0.005 }); }
    const ty = bt.y - BH / 2 - 0.03; K.box(0.56, 0.006, 0.07, ALU, -0.1, ty, bf + 0.045, steel); K.box(0.56, 0.016, 0.004, ALU, -0.1, ty + 0.006, bf + 0.08, steel);                      // 笔槽：几支笔和一块板擦
    [['#3A4152', 0], ['#C9604A', 0.09], ['#3E7FB8', -0.07]].forEach(([c, a], i) => { const x = -0.28 + i * 0.145; K.cyl(0.0085, 0.0085, 0.1, '#F6F6F4', x, ty + 0.0125, bf + 0.045 + a * 0.1, { ...satin, rz: Math.PI / 2, ry: a, n: 12 }); K.cyl(0.0092, 0.0092, 0.036, c, x + 0.056 * Math.cos(a), ty + 0.0125, bf + 0.045 + a * 0.1 - 0.056 * Math.sin(a), { ...satin, rz: Math.PI / 2, ry: a, n: 12 }); });
    K.box(0.1, 0.02, 0.045, '#59657C', 0.12, ty + 0.014, bf + 0.043, { m: 'cloth', r: 0.004, ry: 0.12 }); K.box(0.1, 0.014, 0.045, OAK, 0.12, ty + 0.031, bf + 0.043, { m: 'oak', r: 0.005, ry: 0.12 });
    if (onWall) { for (const s of [-1, 1]) for (const q of [-1, 1]) K.cyl(0.014, 0.014, bz + bf - 0.02, ALU, s * (BW / 2 - 0.1), bt.y + q * (BH / 2 - 0.1), -(bz - bf) / 2 - 0.01, { ...steel, rx: Math.PI / 2, n: 14 }); return; }
    for (const s of [-1, 1]) {                                   // 立柱在板子背后，底下是横着的脚
      const x = s * (BW / 2 - 0.09), up = bt.y + BH / 2 - 0.06; K.box(0.03, up - by - 0.09, 0.03, STEEL, x, by + 0.09 + (up - by - 0.09) / 2, -0.04, satin); K.box(0.034, 0.028, 0.5, STEEL, x, by + 0.082, -0.03, { ...satin, r: 0.008 });
      for (const q of [-1, 1]) { K.cyl(0.007, 0.007, 0.03, ALU, x, by + 0.062, -0.03 + q * 0.22, { ...steel, n: 8 }); K.cyl(0.026, 0.026, 0.022, '#3A4152', x, by + 0.026, -0.03 + q * 0.22, { rz: Math.PI / 2, n: 18 }); K.box(0.026, 0.02, 0.03, '#59657C', x, by + 0.045, -0.03 + q * 0.22, satin); }
    }
    K.box(BW - 0.2, 0.026, 0.026, STEEL, 0, by + 0.34, -0.04, satin); K.box(BW - 0.2, 0.05, 0.012, STEEL, 0, bt.y, -0.03, satin);
  });
  if (!onWall) { const g = group(stand, 0, by, 0); for (const s of [-1, 1]) contact(g, 0.05, 0.5, { x: s * (BW / 2 - 0.09), z: -0.03, soft: 0.05, a: 0.3, y: 0.007 }); contact(g, BW * 0.9, 0.16, { z: -0.02, a: 0.12, soft: 0.25 }); W.solids.push({ x: bt.x, z: bt.z, ry: bt.ry, w: BW + 0.05, d: 0.5 }); }
  if (onWall) { const m = add(stand, plane, new THREE.MeshBasicMaterial({ color: '#3A2B45', alphaMap: softTex(BW, BH, 0.2, 0.06), transparent: true, depthWrite: false, opacity: 0.3 }), 0, bt.y - 0.03, -Math.max(0.004, bz * 0.7), { cast: false, receive: false }); m.scale.set(BW + 0.4, BH + 0.4, 1); }
  const copyOf = c => { const d = document.createElement('canvas'); d.width = c.width; d.height = c.height; d.getContext('2d').drawImage(c, 0, 0); return d; };
  let notes = [], notesOwe = true, notesGate = 0, busyTill = 0, laid = null, aside = '', wiped = null;
  function todo(list, prior) {
    wiped = notes.length && !list?.length && !W.reduce ? { c: copyOf(paper.g.canvas), at: W.t } : null; aside = prior && list?.length ? zh`你插话之前定的` : '';      // 单子收掉了：板擦抹过去，不是一下子没了
    const old = new Map(), all = list ?? [], gap = Math.min(0.07, 0.7 / Math.max(1, all.length)); let i = 0; for (const n of notes) old.has(n.text) ? old.get(n.text).push(n) : old.set(n.text, [n]);      // 字一样的两条各认各的，不串
    notes = all.map(d => { const text = String(d.text ?? '').replace(/\s+/g, ' ').trim(), s = d.status === 'in_progress' ? 'doing' : d.status === 'completed' ? 'done' : d.status ?? 'todo', o = old.get(text)?.shift(); if (!o) return { text, s, born: W.t + gap * i++, at: -9 }; if (o.s !== s) { o.s = s; o.at = W.t; } return o; });
    busyTill = W.t + 0.8 + i * gap; notesOwe = true; laid = null;
  }
  W.hot.push({ id: 'board', name: zh.of('去看')`待办`, verb: zh`看全部`, pos: v3(bt.x, bt.y, bt.z), r: 2.3, box: [-1, 1].flatMap(s => [-1, 1].map(q => v3(bt.x + Math.cos(bt.ry) * s * BW / 2, bt.y + q * BH / 2, bt.z - Math.sin(bt.ry) * s * BW / 2))), off: () => !notes.length || (W.camera.position.x - bt.x) * Math.sin(bt.ry) + (W.camera.position.z - bt.z) * Math.cos(bt.ry) < 0.05, act: () => bus.emit('use', 'board') });      // 站在板子背后、隔着墙的，不提示
  // 怎么摆：和客户端那张单子一条对一条。先后不动，做完的留在原来的位置打勾；正在做的那条加高，别的每条一行，写不下的截短，全文按 E 看。
  // 八条以内全写出来；再多就固定八行，围着正在做的那条摆，前头、后头写不下的各并成一行。单子没换，行数、每行多高、字多大就都不变，做到哪条都一样
  const ROWS = 8, TALL = 2.4, atIt = n => n.s === 'doing' || n.s === 'held', rowH = (px, n) => (n * 1.14 + 0.28) * px;      // held：还是那条，只是她停着、在等你
  // 没做完的三种记号，照客户端的：没做是虚线圈，正做着是靶心（那边在转圈），停着是圈里三个点。r 是圈有多大
  function badge(g, s, x, y, r) {
    if (s === 'todo') { const len = r * Math.PI / 4; g.save(); g.setLineDash([len * 0.62, len * 0.38]); stroke(g, '#8A90B4', r * 0.26); g.lineCap = 'butt'; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke(); g.restore(); return; }
    const held = s === 'held'; stroke(g, PAL.orange, r * (held ? 0.28 : 0.46)); g.fillStyle = PAL.orange; g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke(); for (const [q, a] of held ? [[-0.46, 0.16], [0, 0.16], [0.46, 0.16]] : [[0, 0.4]]) { g.beginPath(); g.arc(x + r * q, y, r * a, 0, 7); g.fill(); }
  }
  function layNotes(g, w, h) {
    const N = notes.length, K = Math.min(ROWS, N), one = Math.min((h - bem * 2.0) / (K - 1 + TALL), bem * 1.5), mw = w - bem * 2.32, at = { cx: 0.6, tx: 1.17 }, hand = (px, bold) => { g.font = bold ? face(px * 0.96, FONT.body, 700) : face(px, FONT.head, 400); };
    const wrap = (n, f, most, bold) => { hand(bem * f, bold); const L = wrapText(g, n.text, mw), ok = L.length <= most; if (!ok) { const over = L.splice(most - 1), rest = EN ? n.text.slice(L.reduce((p, l) => n.text.indexOf(l, p) + l.length, 0)).trimStart() : over.reduce((a, b) => a + (/\w$/.test(a) && /^\w/.test(b) ? ' ' : '') + b); L.push(cut(g, rest.length > 200 ? rest.slice(0, 200) : rest + (wideOf(g, rest) <= mw ? '…' : ''), mw)); } return { n, f, L, ok, bold, ...at }; };
    hand(bem, false); const most = Math.min(0.95, one / rowH(bem, 1)), f = clamp(mw * 0.99 / Math.max(1, ...notes.map(n => wideOf(g, n.text))), Math.min(most, 0.6), most);      // 普通那几行一样大。有写不下的，大家一起缩一点；再长的才截短
    const even = (s, L) => { const i = L[0].slice(0, -1).search(/[，。、：；！？][^，。、：；！？]*$/), rest = s.slice(i + 1).trimStart(); return i >= L[0].length * 0.45 && !/[，。、：；！？]$/.test(L[0]) && s.startsWith(L[0]) && wideOf(g, rest) <= mw ? [s.slice(0, i + 1), rest] : L; };      // 两行的，尽量断在标点后面，不剩一个字单占一行；断了头一行太短的就算了
    const tall = n => {
      hand(bem, true); const need = K < 3 ? wrapText(g, n.text, mw).length : 0, most = need > 3 ? 5 : 3, H = need > 2 ? Math.min(h - bem * 2.0 - (K - 1) * one, rowH(bem, Math.min(5, need))) : one * TALL, big = Math.min(1, H / rowH(bem, 2)), least = Math.min(big, H / rowH(bem, most));      // 只有一两条的，长的那条可以多占几行，底下本来就空着
      const solo = mw * 0.99 / Math.max(1, wideOf(g, n.text)); if (solo > big * 0.78) return { ...wrap(n, Math.min(big, solo), 1, true), h: H, tall: true }; for (const k of [0, 0.25, 0.5, 0.75, 1]) { const f = lerp(big, least, k), r = wrap(n, f, k < 1 ? most - 1 : most, true); if (r.ok || k === 1) return { ...r, L: r.L.length === 2 ? even(n.text, r.L) : r.L, h: H, tall: true }; } };      // 差一点就写得下一行的，缩一点写一行；不然按两行的大字写，写不下再缩，最多三行
    const main = notes.find(atIt) ?? notes.find(n => n.s !== 'done'), m = main ? notes.indexOf(main) : N - 1; let a = 0, b = N;      // main：加高的那条。没有正在做的，就是接下来那条
    if (N > K) { a = m < 4 ? 0 : m - 2; const rest = K - (a ? 1 : 0); if (N - a <= rest) a = N - K + 1; else b = a + rest - 1; }      // 写第 a 条到第 b 条前。中间那一大段，正在做的总在第四行，像歌词一样往上走；只剩一条写不下的，不并，直接写它
    const fold = (l, top) => { const d = l.filter(n => n.s === 'done').length, n = l.length; return { tip: top && d === n ? 'done' : 'more', f, h: one, L: [top ? (d === n ? zh`前面 ${n} 条都完成了` : zh`前面 ${n} 条，完成 ${d} 条`) : d ? zh`后面还有 ${n} 条，完成 ${d} 条` : zh`后面还有 ${n} 条`], ...at }; };
    return [...(a ? [fold(notes.slice(0, a), true)] : []), ...notes.slice(a, b).map(n => (n === main ? tall(n) : { ...wrap(n, f, 1, false), h: one })), ...(b < N ? [fold(notes.slice(b), false)] : [])];
  }
  function blankBoard(g, w, h) {              // 没有待办：像一块用过的白板，不像没加载出来。笔和板擦是下面笔槽里那几样实物
    const r = rng(29), wave = (x, y, len) => { g.beginPath(); g.moveTo(x, y); for (let q = 0; q < len; q += bem * 0.34) g.quadraticCurveTo(x + q + bem * 0.17, y + (r() - 0.5) * bem * 0.5, x + q + bem * 0.34, y + (r() - 0.5) * bem * 0.12); g.stroke(); };
    stroke(g, 'rgba(62,76,140,.11)', bem * 0.085); for (const [x, y, len] of [[0.1, 0.27, 0.34], [0.15, 0.35, 0.22], [0.1, 0.82, 0.27], [0.56, 0.74, 0.16]]) wave(x * w, y * h, len * w);
    g.beginPath(); g.ellipse(w * 0.73, h * 0.8, bem * 0.85, bem * 0.42, -0.12, 0.4, 6.3); g.stroke(); g.beginPath(); g.moveTo(w * 0.42, h * 0.84); g.lineTo(w * 0.52, h * 0.78); g.lineTo(w * 0.49, h * 0.775); g.moveTo(w * 0.52, h * 0.78); g.lineTo(w * 0.51, h * 0.815); g.stroke();
    stroke(g, 'rgba(255,254,251,.66)', bem * 0.62); for (const [x, y, x1, y1] of [[0.12, 0.34, 0.4, 0.27], [0.14, 0.84, 0.3, 0.79], [0.55, 0.77, 0.74, 0.73]]) { g.beginPath(); g.moveTo(x * w, y * h); g.quadraticCurveTo((x + x1) / 2 * w, (y + y1) / 2 * h - bem * 0.3, x1 * w, y1 * h); g.stroke(); }      // 板擦抹过的几道
    g.save(); g.translate(w * 0.77, h * 0.27); g.rotate(0.06); const nw = bem * 1.9, nh = bem * 1.55; shade(g, -nw / 2, -nh / 2, nw, nh, 4, '94,62,48', 0.06); g.fillStyle = '#FFE98A'; g.fillRect(-nw / 2, -nh / 2, nw, nh); stroke(g, 'rgba(30,42,90,.3)', bem * 0.06); wave(-nw * 0.34, 0, nw * 0.62); wave(-nw * 0.34, nh * 0.24, nw * 0.4); g.restore();
    for (const [x, y, c] of [[w * 0.77, h * 0.27 - bem * 0.62, PAL.orange], [w * 0.19, h * 0.71, '#3E7FB8']]) { const q = bem * 0.3; g.fillStyle = 'rgba(30,42,90,.16)'; g.beginPath(); g.arc(x + q * 0.2, y + q * 0.42, q, 0, 7); g.fill(); g.fillStyle = c; g.beginPath(); g.arc(x, y, q, 0, 7); g.fill(); g.fillStyle = 'rgba(255,255,255,.45)'; g.beginPath(); g.arc(x - q * 0.3, y - q * 0.3, q * 0.32, 0, 7); g.fill(); }
    g.textAlign = 'center'; const none = squeeze(g, zh`现在没有待办`, w * 0.8, bem * 1.05, FONT.head, 400); g.fillStyle = '#777DA2'; g.fillText(none, w / 2, h * 0.55); g.textAlign = 'left';      // 这句是我们自己的话，遮挡开着也不用涂掉
  }
  function paintBoard() {
    const { g, w, h } = paper, m = bem * 0.75; g.fillStyle = '#FFFEFB'; g.fillRect(0, 0, w, h);
    const done = notes.filter(n => n.s === 'done').length; g.font = face(bem * 1.3, FONT.head); g.fillStyle = PAL.navy; g.fillText(zh`待办`, m, bem * 1.02); if (notes.length) { g.textAlign = 'right'; g.font = face(bem * 1.1, FONT.head); g.fillStyle = '#6A6F95'; g.fillText(`${done} / ${notes.length}`, w - m, bem * 1.1); g.textAlign = 'left'; if (aside) { const from = m + bem * (EN ? 3.2 : 2.9), room = w - m - bem * (notes.length > 9 ? 3.3 : 2.4) - from; g.fillText(squeeze(g, aside, room, bem * 0.5, FONT.head, 400), from, bem * 1.24); } }
    if (!notes.length) blankBoard(g, w, h); let top = bem * 1.8; const x = -w / 2 + m * 0.6, bw = w - m * 1.2;
    for (const [i, r] of (laid ??= notes.length ? layNotes(g, w, h) : []).entries()) {
      const { n } = r, px = bem * r.f, y = top + r.h / 2, cx = x + bem * r.cx, tx = x + bem * r.tx, step = px * 1.14, first = -(r.L.length - 1) / 2 * step - (EN && r.L.length > 1 ? px * 0.06 : 0); top += r.h;      // 英文 g、y 有往下伸的尾巴，两行的整体抬一点
      if (r.tip) { g.save(); g.translate(w / 2, y); g.globalAlpha = 0.62; if (r.tip === 'done') tick(g, cx, 0, px * 0.34); else { g.fillStyle = '#6A6F95'; for (const q of [-1, 0, 1]) { g.beginPath(); g.arc(cx + q * px * 0.24, 0, px * 0.075, 0, 7); g.fill(); } } g.globalAlpha = 1; g.font = face(px, FONT.head); g.fillStyle = '#6A6F95'; g.fillText(r.L[0], tx, px * 0.03); g.restore(); continue; }
      const k = W.reduce ? 1 : clamp((W.t - n.born) / 0.28), c = W.reduce ? 1 : clamp((W.t - n.at) / 0.4); if (k <= 0) continue; const doing = atIt(n), dn = n.s === 'done';
      g.save(); g.translate(w / 2, y + (1 - ease.outCubic(k)) * -bem * 0.6); g.rotate(((i * 7 % 5) - 2) * 0.0022 * r.f + (1 - k) * 0.05 + (doing ? -0.008 / r.L.length : 0)); const s = 1 + (1 - ease.outCubic(k)) * 0.18 + (doing ? Math.sin(c * Math.PI) * 0.03 : 0); g.scale(s, s); g.globalAlpha = Math.min(1, k * 2);
      const bh = r.h * (r.tall ? 0.92 : 0.86); if (!dn) { shade(g, x, -bh / 2, bw, bh, bem * 0.1, '94,62,48', doing ? 0.05 : 0.028); g.fillStyle = doing ? '#FFE2C4' : '#FFF6E6'; box(g, x, -bh / 2, bw, bh, bem * 0.1); g.fill(); if (doing) { g.fillStyle = PAL.orange; g.fillRect(x, -bh / 2, bem * 0.14, bh); } }
      if (dn) tick(g, cx, first, px * 0.36 * (1 + Math.sin(c * Math.PI) * 0.35), c); else badge(g, n.s, cx, first, px * (n.s === 'held' ? 0.36 : 0.33));
      g.font = r.bold ? face(px * 0.96, FONT.body, 700) : face(px, FONT.head, 400); g.globalAlpha *= dn ? 0.62 : 1; r.L.forEach((l, j) => put(g, l, tx, first + j * step + px * 0.03, PAL.navy)); g.restore();
    }
    if (wiped) {                                                  // 板擦从左往右抹过去，抹到的地方就干净了，边上带一道灰
      const k = clamp((W.t - wiped.at) / 0.65), e = w * (k * k * (3 - 2 * k) * 1.16 - 0.08), lean = bem * 0.9; if (k >= 1) wiped = null; else { g.save(); g.beginPath(); g.moveTo(e + lean, 0); g.lineTo(w, 0); g.lineTo(w, h); g.lineTo(e - lean, h); g.closePath(); g.clip(); g.drawImage(wiped.c, 0, 0); g.restore(); const s = g.createLinearGradient(e - bem * 1.3, 0, e, 0); s.addColorStop(0, 'rgba(120,128,168,0)'); s.addColorStop(1, 'rgba(120,128,168,.2)'); g.save(); g.transform(1, 0, -2 * lean / h, 1, lean, 0); g.fillStyle = s; g.fillRect(e - bem * 1.3, 0, bem * 1.3, h); g.restore(); }
    }
    paper.tex.needsUpdate = true; notesOwe = false; notesGate = 0;
  }

  // ================================================================ 总管桌上两块屏：一块是手上这件事，一块是项目总览。外壳在 boss.js，这里只贴画面
  const rad = a => a * Math.PI / 180, angOf = s => Math.abs(Math.atan2(Math.sin(Math.atan2(s.x - B0.x, s.z - B0.z) - B0.ry - rad(B0.work)), Math.cos(Math.atan2(s.x - B0.x, s.z - B0.z) - B0.ry - rad(B0.work))));
  const twin = [...(W.mods.boss?.screens ?? [])].sort((a, b) => angOf(a) - angOf(b)).slice(0, 2).map(s => {          // 离她打字方向近的那块放手上的活
    const sh2 = sheet(1408, Math.round(1408 * s.h / s.w)), m = add(root, flat(s.w, s.h, 0.004), panelMat(sh2.tex, null, { gloss: 0.02 }), s.x + Math.sin(s.ry) * 0.002, s.y, s.z + Math.cos(s.ry) * 0.002, { ry: s.ry, cast: false, receive: false }); return { ...sh2, m };
  });
  const [mine, plan] = twin; let deskOn = 'auto', deskOwe = true, deskGate = 0, planGate = 0, planKey = '', planSpin = 0, spent = false;
  function desk(kind = null) { deskOn = kind; deskOwe = true; planKey = ''; }
  const titleBar = (g, w, em, icon, name, right) => { const h = em * 2; g.fillStyle = INK.bar; g.fillRect(0, 0, w, h); if (icon) fileIcon(g, icon, em * 0.8, h / 2 - em * 0.6, em * 1.2); else { stroke(g, PAL.orange, em * 0.14); g.beginPath(); g.moveTo(em * 0.9, h / 2 - em * 0.35); g.lineTo(em * 1.3, h / 2); g.lineTo(em * 0.9, h / 2 + em * 0.35); g.stroke(); } g.font = face(em * 0.95, FONT.body, 700); put(g, cut(g, name, w * 0.6), em * 2.3, h / 2, INK.text); if (right) { g.textAlign = 'right'; g.font = face(em * 0.85); g.fillStyle = INK.dim; g.fillText(right, w - em, h / 2); g.textAlign = 'left'; } return h; };
  function paintDesk() {
    deskOwe = false; deskGate = 0; if (!mine) return; const { g, w, h } = mine, em = h / 27, off = !deskOn || deskOn === 'off' || cur.off, u = mine.m.material.uniforms;
    if (!off && !cur.blank && !['code', 'term', 'idle'].includes(cur.kind)) {                    // 网页、图片、资料、名单：跟大屏上是同一页，直接用大屏那张贴图，不再抄一遍
      const s = Math.max(w / CW, h / CH), x = w / CW / s, y = h / CH / s; u.uCrop.value.set(x, y, (1 - x) / 2, 1 - y); u.tA.value = u.tB.value = front.tex; return false;
    }
    u.uCrop.value.set(1, 1, 0, 0); u.tA.value = u.tB.value = mine.tex; g.save(); g.textAlign = 'left'; g.globalAlpha = 1;
    if (off) { g.fillStyle = '#10173A'; g.fillRect(0, 0, w, h);
    } else if (cur.kind === 'code' && cur.blank) {                // 内容还没到：跟大屏一样，开着空文件等
      const top = titleBar(g, w, em, cur.path || '.txt', nameOf(cur.path) || zh`未命名`); g.fillStyle = INK.bg; g.fillRect(0, top, w, h - top); g.fillStyle = INK.gut; g.fillRect(0, top, em * 2.8, h - top); g.fillStyle = cur.held ? '#8E9BD0' : PAL.orange; g.fillRect(em * 3.4, top + em * 0.42, em * 0.5, em * 1.1);
    } else if (cur.kind === 'code') {                             // 代码：同一份内容，写到哪儿就停在哪儿，字小看得多
      const { list, hot, col, over } = cur.view(), top = titleBar(g, w, em, cur.path || '.txt', nameOf(cur.path) || zh`未命名`, zh`${list.length} 行`), lh = em * 1.34, fit = Math.floor((h - top - em * 0.4) / lh), at = hot < 0 ? list.length - 1 : hot, from = clamp(at - Math.floor(fit * 0.7), 0, Math.max(0, list.length - fit)), x0 = em * 3.4; g.fillStyle = INK.bg; g.fillRect(0, top, w, h - top); g.fillStyle = INK.gut; g.fillRect(0, top, em * 2.8, h - top);
      list.slice(from, from + fit).forEach((r, j) => { const i = from + j, y = top + em * 0.3 + (j + 0.5) * lh; if (r.k === 'del' || r.k === 'add') { g.fillStyle = r.k === 'del' ? 'rgba(227,38,74,.24)' : 'rgba(63,207,159,.16)'; g.fillRect(em * 2.8, y - lh / 2, w, lh); } if (i === hot) { g.fillStyle = 'rgba(255,208,166,.15)'; g.fillRect(em * 2.8, y - lh / 2, w, lh); } g.font = face(em * 0.92, FONT.code); g.textAlign = 'right'; g.fillStyle = '#7F88B8'; g.fillText(r.k === 'del' ? '−' : Number.isFinite(r.no) ? r.no : '', em * 2.3, y); g.textAlign = 'left'; g.font = face(em, FONT.code); if (r.k === 'del') g.globalAlpha = 0.6; const e = drawTokens(g, r.tk, x0, y, INK, i === hot && !over ? col : Infinity, em / SM.FS); g.globalAlpha = 1; if (i === hot && !over) { g.fillStyle = PAL.orange; g.fillRect(e + 2, y - em * 0.55, em * 0.5, em * 1.1); } });
    } else if (cur.kind === 'term') {
      const { cmd, out, state, held } = cur.view(), top = titleBar(g, w, em, null, zh`命令行`, { run: held ? zh`已停止` : zh`运行中`, ok: zh`运行完成`, fail: zh`运行失败`, bg: zh`已转到后台`, bgok: zh`后台已完成`, bgfail: zh`后台失败` }[state] ?? ''), lh = em * 1.36; g.fillStyle = INK.term; g.fillRect(0, top, w, h - top); let y = top + em * 1.2; g.font = face(em, FONT.code); const rows = wrapText(g, cmd, w - em * 4).slice(0, 4);
      rows.forEach((r, i) => { if (!i) { g.fillStyle = PAL.orange; g.fillText('>', em, y); } const x = em * 2.2 + put(g, r, em * 2.2, y, INK.text); if (i === rows.length - 1 && state === 'run') { g.fillStyle = held ? '#8E9BD0' : PAL.orange; g.fillRect(x + 3, y - em * 0.55, em * 0.5, em * 1.1); } y += lh; }); y += em * 0.3; excerpt(out, Math.floor((h - y) / lh)).forEach(r => { put(g, cut(g, r.s, w - em * 2), em, y, '#D5DAF2'); y += lh; });
    } else calmClock(g, w, h, h / 13);
    g.restore(); mine.tex.needsUpdate = true; return true;
  }
  // 总览只写真状态：待办勾了几条、小助手几个在忙、后台几件在跑、上下文用了多少
  function planState() {
    const crew = W.mods.clawd?.list?.() ?? [], now = W.mods.gear?.now?.() ?? {}; return { crew: crew.filter(c => c.state !== 'leaving'), jobs: now.jobs ?? [], pct: now.stack ?? null };
  }
  function paintPlan(st) {
    if (!plan) return; const { g, w, h } = plan, em = h / 21, m = em * 1.1, off = !deskOn || deskOn === 'off' || cur.off, card = (x, y, cw, ch) => { shade(g, x, y, cw, ch, em * 0.5, '94,62,48', 0.025); g.fillStyle = '#FFFFFF'; box(g, x, y, cw, ch, em * 0.5); g.fill(); }; g.save(); g.textAlign = 'left'; g.globalAlpha = 1;
    if (off) { g.fillStyle = '#10173A'; g.fillRect(0, 0, w, h); g.restore(); plan.tex.needsUpdate = true; return; }
    g.fillStyle = '#F8F3EA'; g.fillRect(0, 0, w, h); g.fillStyle = PAL.navy; g.font = face(em * 1.45, FONT.head); const tw = put(g, zh`项目总览`, m, em * 1.55, PAL.navy); if (project) { g.font = face(em * 0.95); put(g, cut(g, project, w * 0.5), m + tw + em * 0.9, em * 1.65, DAY.dim); }
    const top = em * 2.9, lw = w * 0.56, rx = m + lw + em * 0.8, rw = w - rx - m, H = h - top - m, dn = notes.filter(n => n.s === 'done').length, N = notes.length; card(m, top, lw, H);
    g.font = face(em * 1.05, FONT.body, 700); put(g, zh`待办`, m + em, top + em * 1.25, PAL.navy); g.textAlign = 'right'; g.font = face(em * 1.5, FONT.head); g.fillStyle = PAL.navy; g.fillText(N ? `${dn} / ${N}` : zh`还没有`, m + lw - em, top + em * 1.25); g.textAlign = 'left';
    const bx = m + em, bw = lw - em * 2, y0 = top + em * 2.35; g.fillStyle = '#E9E4DA'; box(g, bx, y0, bw, em * 0.55, em * 0.275); g.fill(); if (dn) { g.fillStyle = PAL.mint; box(g, bx, y0, bw * dn / N, em * 0.55, em * 0.275); g.fill(); }
    const rows = Math.floor((H - em * 3.6) / (em * 1.62)), a = notes.indexOf(notes.find(atIt) ?? notes.find(n => n.s !== 'done')), from = clamp((a < 0 ? N : a) - 1, 0, Math.max(0, N - rows)); notes.slice(from, from + rows).forEach((n, i) => { const y = y0 + em * 1.75 + i * em * 1.62; if (atIt(n)) { g.fillStyle = '#FFEBD5'; box(g, bx - em * 0.3, y - em * 0.75, bw + em * 0.6, em * 1.5, em * 0.25); g.fill(); } if (n.s === 'done') tick(g, bx + em * 0.5, y, em * 0.42); else badge(g, n.s, bx + em * 0.5, y, em * 0.42); g.font = face(em * 0.95, FONT.body, atIt(n) ? 700 : 500); put(g, cut(g, n.text, bw - em * 1.6), bx + em * 1.4, y + 1, n.s === 'done' ? '#9A9FB5' : PAL.navy); });
    const seats = L.desks.length, busy = st.crew.filter(c => !['done', 'fail', 'stop'].includes(c.state)).length, ch = H * 0.52; card(rx, top, rw, ch); g.font = face(em * 1.05, FONT.body, 700); put(g, zh.of('总览')`小助手`, rx + em, top + em * 1.25, PAL.navy); g.textAlign = 'right'; g.font = face(em * 1.5, FONT.head); g.fillStyle = PAL.navy; g.fillText(busy ? zh.of('总览')`进行中 ${busy}` : zh`空闲`, rx + rw - em, top + em * 1.25); g.textAlign = 'left';
    const cols = 5, cs = (rw - em * 2) / cols, rr = (ch - em * 2.9) / Math.ceil(seats / cols), by2 = new Map(st.crew.map(c => [c.seat, c.state])); for (let i = 0; i < seats; i++) { const x = rx + em + (i % cols + 0.5) * cs, y = top + em * 2.4 + (Math.floor(i / cols) + 0.5) * rr, s = by2.get(i), q = Math.min(cs, rr) * 0.36; g.fillStyle = s ? '#F1F5FB' : '#F4F0E8'; box(g, x - cs * 0.43, y - rr * 0.42, cs * 0.86, rr * 0.84, em * 0.25); g.fill(); if (!s) { g.fillStyle = '#D8D2C6'; g.beginPath(); g.arc(x, y, q * 0.28, 0, 7); g.fill(); } else if (s === 'done') tick(g, x, y, q); else if (s === 'fail') cross(g, x, y, q); else if (s === 'stop') halted(g, x, y, q); else ring(g, x, y, q * 0.78, planSpin + i); }
    const y2 = top + ch + em * 0.8, ch2 = H - ch - em * 0.8, line = (y, name, val) => { if (EN) { g.font = face(em * 1.25, FONT.head); name = squeeze(g, name, rw - em * 2.6 - wideOf(g, val), em * 1.05, FONT.body, 700); } else g.font = face(em * 1.05, FONT.body, 700); put(g, name, rx + em, y, PAL.navy); g.textAlign = 'right'; g.font = face(em * 1.25, FONT.head); g.fillStyle = PAL.navy; g.fillText(val, rx + rw - em, y); g.textAlign = 'left'; }; card(rx, y2, rw, ch2); const run = st.jobs.filter(j => j.state === 'run').length, bad = st.jobs.filter(j => j.state === 'fail').length;
    line(y2 + ch2 * 0.24, zh.of('总览')`后台任务`, run ? zh.of('几个')`运行中 ${run}` : bad ? zh.of('几个')`失败 ${bad}` : st.jobs.length ? zh.of('几个')`已完成 ${st.jobs.length}` : zh`没有`); line(y2 + ch2 * 0.6, zh`上下文`, st.pct == null ? zh`还不知道` : zh`约 ${Math.round(st.pct * 100)}%`); const yb = y2 + ch2 * 0.8; g.fillStyle = '#E9E4DA'; box(g, rx + em, yb, rw - em * 2, em * 0.45, em * 0.22); g.fill(); if (st.pct) { g.fillStyle = PAL.grape; box(g, rx + em, yb, (rw - em * 2) * st.pct, em * 0.45, em * 0.22); g.fill(); }
    g.restore(); plan.tex.needsUpdate = true;
  }
  function watchPlan(dt) {                  // 四分之一秒看一次，有变化才重画；有人在忙时圈圈慢慢转
    planGate += dt; if (planGate < 0.25 || spent) return; planGate = 0; const st = planState(), run = st.crew.some(c => !['done', 'fail', 'stop'].includes(c.state)), key = JSON.stringify([st.crew.map(c => [c.seat, c.state]), st.jobs.map(j => j.state), st.pct, notes.map(n => n.text + n.s), project, hide, deskOn, !!cur.off]); if (key === planKey && (!run || W.reduce)) return; planKey = key; planSpin += 0.16; paintPlan(st);
  }

  // ================================================================ 遮挡、字体到了重画、每帧
  const redo = () => { cur?.relayout?.(); owe = true; notesOwe = true; laid = null; deskOwe = true; planKey = ''; if (tagText) mark(tagText); };
  let quiet = false;                                              // 大字立在屏前面时，屏上的内容淡下去当底板，字才读得清
  function privacy(on) { hide = !!on; wiped = null; redo(); if (notes.length) paintBoard(); gate = FPS; if (turn === 2) turn = 1; }
  document.fonts.addEventListener?.('loadingdone', redo); bus.on('privacy', privacy);

  K.done(); big('idle', {}); draw(); flip(); paintBoard(); paintDesk(); paintPlan(planState());
  return {
    big, letters, todo, mark, privacy, desk, mute: v => { quiet = !!v; }, pulse: () => cur?.pulse?.() ?? 0, kind: () => cur?.kind,
    update(dt, t) {
      spent = false; if (cur.step(dt)) { owe = true; deskOwe = true; } gate += dt; if (turn === 2) { flip(); spent = true; } else if (owe && gate >= FPS - 0.004) { draw(); spent = true; }        // 一帧只重画一块，别的等下一帧
      // 窗口被挡住过，时间会一下跳过去：到点了再补画一笔，不会停在半截
      if (t < busyTill) notesOwe = true; else if (busyTill) { busyTill = 0; notesOwe = true; } notesGate += dt; if (notesOwe && (spent ? notesGate > 0.25 : notesGate > 0.03)) { paintBoard(); spent = true; }      // 大屏一直在动也不能让它干等
      deskGate += dt; if (deskOwe && (spent ? deskGate > 0.6 : deskGate > 0.1)) spent = paintDesk() || spent; watchPlan(dt);
      const u = glass.uniforms, gain = cur.off ? 0.75 : cur.dark ? numByTime(1.04, 1, 0.98) : numByTime(1.04, 0.88, 0.68);
      u.uGain.value = damp(u.uGain.value, gain, 10, dt); u.uMute.value = damp(u.uMute.value, quiet ? 0.97 : 0, 9, dt); if (quiet) u.uFlat.value.set(cur.kind === 'idle' ? (CALM[W.env.name] ?? CALM.day).sky[1] : cur.dark ? INK.bg : '#FFFBF3'); u.uGloss.value = numByTime(0.035, 0.022, 0.01); W.glow.screen = cur.glow; const lit = W.power < 0.5 ? 0.55 : 1;
      if (soft) { shadow.material.opacity = numByTime(0.34, 0.3, 0.22); aura.material.opacity = damp(aura.material.opacity, cur.glow * numByTime(0, 0.16, 0.26), 6, dt); } bm.emissiveIntensity = numByTime(0.14, 0.2, 0.16) * lit;
      const paperGain = numByTime(1.05, 0.94, 0.78); tagMesh.material.uniforms.uGain.value = paperGain; twin.forEach((s, i) => { s.m.material.uniforms.uGain.value = (i || !cur.dark ? numByTime(0.98, 0.84, 0.66) : numByTime(1.02, 0.96, 0.92)) * lit; });
    },
  };
}
