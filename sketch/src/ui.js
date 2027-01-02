// 屏幕上的界面：全部是 DOM，挂在 #ui，样式在 ui.css。
// 计时只看 W.t（逐字、1.5 秒反悔、通知停留），这样截图时能停表和快进；CSS 动画只管进出场的小动作。
// 键盘归这里听：被界面用掉的键不往外发，剩下的 bus.emit('key', code)；在输入框里打字时一个都不发。
import { W, bus, tween, ease, clamp, lasted, fewer } from 'cw/core.js';
import { drawPlan } from 'cw/plan.js';
import * as Cl from 'cw/client.js';
import { zh, EN, LANG, chars } from 'cw/lang.js';
import { resolveAvatarEntry } from 'cw/avatars.js';
import { createPhone } from 'cw/phone.js';
import { createTerminalSidebar } from 'cw/terminal.js';
import { createMinigames } from 'cw/minigames.js';
import { createConference } from 'cw/conference.js';

const GUARD = 0.6, ARM = 1.5, CPS = chars(40);          // 出现后多久才收按键；选中后多久才交出去；每秒几个字
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeHex = (c, fb = '#FC8416') => (typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c.trim()) ? c.trim() : fb);
const pv = s => `<span class="pv">${esc(s)}</span>`;            // 隐私遮挡时会变成实心块的字
// 打字的框：别让浏览器拿去查拼写、猜下文（Edge 会把字发给微软），打了一半的也别替你存着
const MINE = 'autocomplete="off" spellcheck="false" writingsuggestions="false"';
const plain = s => String(s ?? '').replace(/\*\*|`/g, '');
const IMG = /!\[([^\]\n]{0,500})\]\(([^()\n]{0,1000}(?:\([^()\n]{0,300}\)[^()\n]{0,300}){0,6})\)/g, aloud = s => String(s ?? '').replace(IMG, (_, t) => (t ? zh`［图片：${t}］` : '')).replace(/(?<![\w)\]`])\[([^\]\n]{1,500})\]\([^\s()]{0,1000}(?:\([^()\n]{0,300}\)[^\s()]{0,300}){0,6}\)/g, '$1');      // aloud：念出来的话，图只说名字，链接只留字
const el = (tag, cls = '', html = '') => { const n = document.createElement(tag); n.className = cls; n.innerHTML = html; return n; };
const pct = v => Math.round(clamp(v, 0, 1) * 100);
// 照新的样子就地改，不整块换掉：每秒在变的只有几个时间，你正点着的那一行、正看着的地方都不动。带 data-k 的按它认条目：上面插进新的，原来那几条还是原来那几条
function morph(a, b) {
  const had = new Map([...a.children].filter(n => n.dataset.k).map(n => [n.dataset.k, n])); let x = a.firstChild;
  for (const y of [...b.childNodes]) {
    const o = y.dataset?.k ? had.get(y.dataset.k) : x?.dataset?.k ? null : x; if (!o || o.nodeName !== y.nodeName) { a.insertBefore(y, x); continue; }
    if (o === x) x = x.nextSibling; else a.insertBefore(o, x);
    if (o.nodeType === 3) { if (o.data !== y.data) o.data = y.data; continue; }
    for (const { name, value } of y.attributes) if (o.getAttribute(name) !== value) o.setAttribute(name, value); for (const { name } of [...o.attributes]) if (!y.hasAttribute(name)) o.removeAttribute(name); morph(o, y);
  }
  while (x) { const n = x.nextSibling; x.remove(); x = n; }
}

// ---- 图标：24 格，线宽统一 2，颜色跟着字 ----
const ICON = {
  bolt: '<path d="M14.2 1.8 4.6 13.4h5.9L8.7 22.2 19.6 9.6h-6.4z"/>',
  boltlow: '<path d="M14.2 1.8 4.6 13.4h5.9L8.7 22.2l5.6-6.5-2-1.6 3.5-.4 3.8-4.1h-6.4z"/>',
  ask: '<path d="M4 4h16v12.5h-7.5L8 21v-4.5H4z"/><path d="M9.8 8.4a2.3 2.3 0 1 1 3.4 2c-.8.4-1.1.8-1.1 1.5M12.1 14v.1"/>',
  lock: '<path d="M8 10V7.2a4 4 0 0 1 8 0V10" fill="none"/><rect x="4.5" y="10" width="15" height="11" rx="2"/><path d="M12 14v3"/>',
  plan: '<path d="M3.5 4h17v16h-17zM3.5 12.5h6M12.5 4v4.5M12.5 12.5V20M16.5 12.5h4"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.8 1.8H4.2zM10 21.3h4M12 5V3"/>', kid: '<path d="M6 3.5V14h12"/>',
  eye: '<path d="M2 12s3.8-6.5 10-6.5S22 12 22 12s-3.8 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/>',
  veil: '<path d="M2 12s3.8-6.5 10-6.5S22 12 22 12s-3.8 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/><path d="M4 3.5 20 20.5"/>',
  check: '<path d="M4.5 12.8 9.8 18 19.5 6.8"/>', cross: '<path d="m6 6 12 12M18 6 6 18"/>', bar: '<path d="M5 12h14"/>',
  ring: '<path d="M20 12a8 8 0 1 1-8-8"/>', dash: '<circle cx="12" cy="12" r="8.4" stroke-width="2.2" stroke-linecap="butt" stroke-dasharray="4.1 2.5"/>', dots: '<circle cx="12" cy="12" r="9" stroke-width="2"/><path d="M7.9 12v.1M12 12v.1M16.1 12v.1"/>', dot: '<circle cx="12" cy="12" r="4.5"/>', what: '<path d="M8.5 8.2a3.6 3.6 0 1 1 5.4 3.1c-1.3.7-1.9 1.4-1.9 2.7M12 18.6v.1"/>', bang: '<path d="M12 4v10M12 19.3v.1"/>',
  moon: '<path d="M20 14.2A8.5 8.5 0 1 1 9.8 4a6.8 6.8 0 0 0 10.2 10.2z"/>',
  pen: '<path d="M4 20l1.2-4.6L16.4 4.2l3.4 3.4L8.6 18.8zM13.8 6.8l3.4 3.4"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>', mouse: '<rect x="5.5" y="2.5" width="13" height="19" rx="6.5"/><path d="M12 2.8a6.3 6.3 0 0 0-6.2 6.2v2H12z" fill="currentColor"/><path d="M12 3v8M6 11h12"/>',
  dir: '<path d="M3 19.5v-14h6l2.2 3H21v11z"/>', page: '<path d="M3 4.5h18v15H3zM3 9h18M6 6.8v.1M8.8 6.8v.1"/>',
  code: '<path d="M8.5 7 3.5 12l5 5M15.5 7l5 5-5 5"/>', globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3.4 3.2 3.4 14.8 0 18M12 3c-3.4 3.2-3.4 14.8 0 18"/>', memo: '<path d="M4 4h16v10l-6 6H4zM14 20v-6h6"/>',
  sheet: '<path d="M6 3h9l4 4v14H6zM9.5 11h6M9.5 15h6"/>', photo: '<rect x="3.5" y="3.5" width="17" height="17" rx="2.5"/><circle cx="9" cy="9" r="1.9"/><path d="M4.5 18.5c2-4.2 4.8-6 7.5-5.6 2.6.3 4 2.6 4.5 7.1M13.5 14c2-1.4 4.4-1.3 6.5.5"/>', next: '<path d="M6 7.5h12L12 17z"/>', up: '<path d="m6 15 6-6 6 6"/>', right: '<path d="m9 5.5 6.5 6.5L9 18.5"/>',
};
const ico = (n, cls = '') => `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICON[n] ?? ICON.dot}</svg>`;

// 各处传来的状态词归成一套
const STATE = { run: 'busy', running: 'busy', spawn: 'busy', step: 'busy', start: 'busy', think: 'busy', doing: 'busy', in_progress: 'busy', busy: 'busy', working: 'busy', ok: 'done', done: 'done', completed: 'done', fail: 'fail', failed: 'fail', error: 'fail', wait: 'wait', waiting: 'wait', ask: 'wait', needs_input: 'wait', stop: 'stop', killed: 'stop', stopped: 'stop', new: 'new', unread: 'new', lost: 'lost', unknown: 'lost', out: 'out', todo: 'todo', pending: 'todo', held: 'held' };
const MARK = { busy: ['ring', zh`进行中`], done: ['check', zh`已完成`], fail: ['cross', zh`失败`], wait: ['bang', zh`等待你`], stop: ['bar', zh`已停止`], new: ['dot', zh`未查看`], lost: ['what', zh`未知`], out: ['moon', zh`体力用完`], idle: ['dot', zh`未开始`], info: ['bell', zh`消息`], todo: ['dash', zh`未开始`], held: ['dots', zh`停在这条`] };      // todo、held 是待办里的：还没做的是虚线圈，停着的那条是圈里三个点，和客户端一样
const SES = { wait: zh`等待回答`, fail: zh`出错`, new: zh`未查看`, done: zh`已完成`, busy: zh`进行中`, idle: zh`空闲`, lost: zh`未连接`, stop: zh`已停止`, out: zh`体力用完` };      // 会话的状态，和墙上那块牌子说法一致
const stateOf = s => STATE[s] ?? (MARK[s] ? s : 'idle');
const chip = s => { const k = stateOf(s); return `<span class="st ${k}" role="img" aria-label="${MARK[k][1]}">${ico(MARK[k][0])}</span>`; };

// 上下文：五层纸，从下往上变紫，旁边一道刻痕是自动压缩的线
function pile(v, tidy) {
  const known = v != null, n = known ? clamp(v) * 5 : 0; let s = '';
  for (let i = 0; i < 5; i++) {
    const y = 37 - i * 6.6, k = clamp(n - i), dx = [0, 1, -.8, .7, 0][i];
    s += `<path d="M${20 + dx} ${y - 6.4} ${35 + dx} ${y} ${20 + dx} ${y + 6.4} ${5 + dx} ${y}z" fill="#FFF8EC" stroke="#1E2A5A" stroke-width="1.9" stroke-linejoin="round"${known ? '' : ' stroke-dasharray="3 2.4"'}/>`;
    if (k > 0.04) s += `<path d="M${20 + dx} ${y - 6.4} ${35 + dx} ${y} ${20 + dx} ${y + 6.4} ${5 + dx} ${y}z" fill="#A78BFA" fill-opacity="${(0.25 + 0.75 * k).toFixed(2)}" stroke="#1E2A5A" stroke-width="1.9" stroke-linejoin="round"/>`;
  }
  if (tidy != null) { const y = 40.3 - clamp(tidy) * 33; s += `<path d="M38.5 ${y}h6" stroke="#1E2A5A" stroke-width="3.2" stroke-linecap="round"/>`; }
  return `<svg class="pile" viewBox="3 2 43 44" aria-hidden="true">${s}</svg>`;
}

// 输出内容的大图标：纸或窗口的外形，加扩展名
const RISKY = /\.(exe|msi|msix|bat|cmd|ps1|psm1|vbs|vbe|js|jse|mjs|cjs|wsf|wsh|hta|py|pyw|reg|lnk|scr|com|pif|jar|sh|dll|cpl|msc|url|appref-ms)$/i;   // 打开就等于运行
function kindOf(f) {
  if (f.kind === 'folder' || f.kind === 'edit' || f.kind === 'note' || f.kind === 'stop') return f.kind;
  if (RISKY.test(f.name)) return 'script'; if (f.media) return f.media;
  if (f.kind === 'image' || /\.(png|jpe?g|gif|webp|svg|bmp|ico)$/i.test(f.name)) return 'image';
  if (f.kind === 'page' || f.url || /\.html?$/i.test(f.name)) return 'page';
  return 'file';
}
const KIND = { page: zh`网页`, image: zh`图片`, video: zh`视频`, audio: zh`音频`, script: zh`脚本或程序`, folder: zh`文件夹`, edit: zh`改过的文件`, note: zh`便条`, stop: zh`停下前写好的`, file: zh`文件` };
function fileIcon(f) {
  const k = kindOf(f), ext = (/\.([A-Za-z0-9]{1,5})$/.exec(f.name)?.[1] ?? '').toUpperCase(), ln = 'fill="none" stroke="#1E2A5A" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"', box = 'stroke="#1E2A5A" stroke-width="2.2" stroke-linejoin="round"';
  let s;
  if (k === 'folder') s = `<path d="M3 44V10h15l5 7h20v27z" fill="#FFD0A6" ${box}/><path d="M3 23h40" ${ln}/>`;
  else if (k === 'page') s = `<path d="M2.5 5h41v43h-41z" fill="#fff" ${box}/><path d="M2.5 5h41v9h-41z" fill="#1A94F2" ${box}/><path d="M7.5 9.5v.1M12 9.5v.1" ${ln}/><path d="M8.5 20.5h13M8.5 26.5h9" ${ln}/><path d="M27 20h11v9H27z" fill="#FFD0A6" ${box}/>`;
  else {
    s = `<path d="M5 2.5h24L41 14v35.5H5z" fill="#fff" ${box}/><path d="M29 2.5V14h12" fill="#FFD0A6" ${box}/>`;
    s += k === 'image' ? `<circle cx="15" cy="15" r="3.4" fill="#FFD92B" ${box}/><path d="M9.5 32l9-9 6 6 4-4 7.5 7z" fill="#3FCF9F" ${box}/>` : k === 'video' ? `<path d="M17 15.5v15l12.5-7.5z" fill="#FFD92B" ${box}/>` : k === 'audio' ? `<path d="M18.5 28.5V17l11-3v11.5" ${ln}/><circle cx="15.4" cy="28.6" r="3.1" fill="#FFD92B" ${box}/><circle cx="26.4" cy="25.6" r="3.1" fill="#FFD92B" ${box}/>` : k === 'script' ? `<path d="m12 17 6 5.5-6 5.5M22 29h10" ${ln}/>` : k === 'edit' ? `<path d="m13 29 1.4-5L25 13.5l3.7 3.7L18 28z" fill="#FFD92B" ${box}/><path d="M24 30h9" ${ln}/>` : `<path d="M12 16h11M12 22.5h21M12 29h15" ${ln}/>`;
  }
  if (ext && k !== 'folder') s += `<rect x="${k === 'page' ? 2.5 : 5}" y="36" width="${k === 'page' ? 41 : 36}" height="13.5" fill="#1E2A5A"/><text x="23" y="46.3" text-anchor="middle" font-family="JetBrains Mono,Consolas,monospace" font-weight="700" font-size="${ext.length > 4 ? 8.5 : 10}" fill="#FFF8EC">${esc(ext)}</text>`;
  return `<svg class="ft" viewBox="0 0 46 52" aria-hidden="true">${s}</svg>`;
}
const sizeOf = n => typeof n !== 'number' ? (n ?? '') : n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
const shortPath = p => String(p ?? '').replace(/\\/g, '/').replace(/^[A-Za-z]:\/Users\/[^/]+\//i, '~/');   // 用户名不上屏幕

// ---- 小号 Markdown：先拆出代码，再转义，最后才加标签，原文里的 HTML 永远只是字 ----
// art：话里插着的图往哪放、上哪取。l 收着这一段里的每张图，at 把写着的路径换成取图的地址，不是这台电脑上的给 null。没给 art 的，图只写名字
function inline(src, art) {
  const code = [], urls = [], pics = [];                                       // 代码、网址、图先换成记号，最后才放回去：别的规矩认不到它们里头去
  let s = esc(String(src).replace(/[\u0001-\u0004]/g, '').replace(/(`+)(.+?)\1/g, (_, q, c) => `\u0001${code.push(c.trim()) - 1}\u0001`)
    .replace(IMG, (_, t, u) => {                                               // 路径里带一对括号的、有空格的、后面跟着标题的，都认得
      const raw = x => x.replace(/\u0001(\d+)\u0001/g, (_, i) => code[i]).trim(); let to = raw(u); const q = to.at(-1), i = /["']/.test(q ?? '') ? to.lastIndexOf(q, to.length - 2) : -1; if (i > 0 && /\s/.test(to[i - 1])) to = to.slice(0, i).trim(); to = to.replace(/^<(.*)>$/, '$1'); if (!to) return '';
      const url = art?.at(to), name = raw(t) || to.split(/[\\/]/).pop(), say = zh`［图片：${name}］`;      // 没写说明的只报文件名：整条路径里有用户名，不上屏幕
      pics.push({ say, html: url ? `<button type="button" class="pic art" data-a="pic" data-p="${art.l.push({ name: to, say: name, url }) - 1}" aria-label="${zh`放大看 ${esc(name)}`}"></button>` : /^https?:\/\/[^\s"<>]+$/i.test(to) ? `<a href="${esc(to)}" target="_blank" rel="noopener noreferrer">${esc(say)}</a>` : esc(say) }); return `\u0004${pics.length - 1}\u0004`;      // 网上的图不去取，点了用你平时的浏览器看，和客户端一样
    }));
  const word = t => t.replace(/\u0004(\d+)\u0004/g, (_, i) => esc(pics[i].say));      // 链接的字里套着图的：只留名字
  // 网址里不许夹着记号：记号最后会换成一整段标签，夹在 href 里就把引号撑破了，等于谁的话都能往页面里塞东西
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s()\u0001-\u0004]+(?:\([^\s()\u0001-\u0004]*\)[^\s()\u0001-\u0004]*)*)(?:\s+&quot;[^)]*?&quot;)?\)/g, (_, t, u) => `\u0002${urls.push(u) - 1}\u0002${word(t)}\u0003`).replace(/\[([^\]]+)\]\((?!https?:)[^\s()\u0001-\u0004]+(?:\([^()\u0001-\u0004]*\)[^\s()\u0001-\u0004]*)*\)/g, (_, t) => `<b class="fl">${word(t)}</b>`)      // 指着本机文件的链接只留名字：点不开的就别长得像能点
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, '$1<em>$2</em>').replace(/~~(.+?)~~/g, '<s>$1</s>');
  return s.replace(/\u0002(\d+)\u0002/g, (_, i) => `<a href="${urls[i]}" target="_blank" rel="noopener noreferrer">`).replace(/\u0003/g, '</a>').replace(/\u0001(\d+)\u0001/g, (_, i) => `<code>${esc(code[i])}</code>`).replace(/\u0004(\d+)\u0004/g, (_, i) => pics[i].html);
}
export function markdown(src, art) {
  const inl = s => inline(s, art);
  const L = String(src ?? '').replace(/\u0001/g, '').replace(/\r\n?/g, '\n').split('\n'), out = [];
  const cells = r => r.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
  const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/, special = l => /^\s*(```|~~~|#{1,6}\s|>|([-*_])(\s*\2){2,}\s*$)/.test(l) || ITEM.test(l);
  for (let i = 0; i < L.length;) {
    const l = L[i]; let m;
    if (!l.trim()) { i++; continue; }
    if (m = /^\s*(```|~~~)/.exec(l)) {
      const body = []; for (i++; i < L.length && !L[i].trim().startsWith(m[1]); i++) body.push(L[i]); i++;
      const diff = /diff/.test(l), row = s => (diff && /^[+-]/.test(s) ? `<span class="${s[0] === '+' ? 'add' : 'del'}">${esc(s)}</span>` : esc(s));      // 改过的文件：加的绿、删的红
      out.push(`<div class="cb"><button type="button" data-a="code">${zh`复制`}</button><pre tabindex="0"><code>${body.map(row).join('\n')}</code></pre></div>`); continue;
    }
    if (m = /^\s*(#{1,6})\s+(.*?)\s*#*$/.exec(l)) { const n = Math.min(3, m[1].length); out.push(`<h${n}>${inl(m[2])}</h${n}>`); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
    if (l.includes('|') && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(L[i + 1] ?? '') && L[i + 1].includes('-')) {
      const head = cells(l), rows = []; for (i += 2; i < L.length && L[i].includes('|'); i++) rows.push(cells(L[i]));
      out.push(`<div class="tb" tabindex="0"><table><thead><tr>${head.map(c => `<th>${inl(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${head.map((_, k) => `<td>${inl(r[k] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`); continue;
    }
    if (/^\s*>/.test(l)) { const b = []; for (; i < L.length && /^\s*>/.test(L[i]); i++) b.push(L[i].replace(/^\s*>\s?/, '')); out.push(`<blockquote>${markdown(b.join('\n'), art)}</blockquote>`); continue; }
    if (m = ITEM.exec(l)) {
      const num = /\d/.test(m[2]), it = [];
      for (; i < L.length; i++) {
        const q = ITEM.exec(L[i]);
        if (q) { const task = /^\[([ xX])\]\s+/.exec(q[3]); it.push({ d: Math.min(3, q[1].replace(/\t/g, '  ').length >> 1), v: parseInt(q[2]) || 0, c: task && (task[1] === ' ' ? 0 : 1), t: task ? q[3].slice(task[0].length) : q[3] }); }
        else if (/^\s{2,}\S/.test(L[i])) it.at(-1).t += ' ' + L[i].trim(); else break;
      }
      const tag = num ? 'ol' : 'ul'; out.push(`<${tag}>${it.map(x => `<li style="--d:${x.d}"${num && x.v ? ` value="${x.v}"` : ''}${x.c != null ? ` data-c="${x.c}"` : ''}>${inl(x.t)}</li>`).join('')}</${tag}>`); continue;
    }
    const p = [l]; for (i++; i < L.length && L[i].trim() && !special(L[i]); i++) p.push(L[i]);
    out.push(`<p>${p.map(inl).join('<br>').replace(/(?:<br>)?(<button type="button" class="pic art"[^>]*><\/button>)(?:<br>)?/g, '$1')}</p>`);      // 图自己占一行，前后不用再换行
  }
  return out.join('');
}

export async function init() {
  const root = document.getElementById('ui'); root.innerHTML = '';
  const put = (cls, tag = 'div') => { const n = el(tag, cls + ' off'); root.append(n); return n; };
  const quiet = n => { for (const m of n.querySelectorAll('video,audio')) m.pause(); }, show = (n, on) => { if (!on && !n.classList.contains('off')) quiet(n); n.classList.toggle('off', !on); };      // 窗口一收，里头正放着的也停
  const fill = (n, html) => { if (n.src_ === html) return false; n.src_ = html; n.style.setProperty('--sp', -(W.t % 1.4).toFixed(2) + 's'); n.innerHTML = html; return true; };   // 数据半秒来一次，没变就不重画，转圈也不跳
  const patch = (n, html) => { if (n.src_ === html) return; n.src_ = html; const t = document.createElement('template'); t.innerHTML = html; morph(n, t.content); };
  const slow = W.q.get('answer') !== 'auto';       // 定稿：数字键只选中，按 Enter 才交，没有倒计时。网址加 ?answer=auto 可以比较"选中 1.5 秒后自动交"
  const ago = x => x.time ?? (x.sec == null ? '' : lasted(x.sec));
  const D = { ses: {}, meter: { state: 'unknown' }, todos: [], tasks: [], agents: [], sessions: [], files: [], parts: [], model: '', mode: '', asof: '' };   // 总览读的就是它
  let priv = false, cur = null, armed = null, later = null, locked = false, size = 'l', unit = 1, calm = false;

  const nSes = put('ses'), nMt = put('mt pl'), nWt = put('wt'), nSub = put('sub pl'), nPre = put('pre pv'), nTos = put('tos'), nHn = put('hn'), nBan = put('ban');
  const nDlg = put('dlg pl', 'section'), nOpts = put('opts'), nStem = put('stem'), nTray = put('tray pl', 'section'), nGoods = put('goods pl', 'section'), nRep = put('rep pl', 'section'), nPaper = put('paper', 'section'), nOv = put('ov', 'section'), nBk = put('bk pl', 'section'), nMap = put('map'), nPk = put('pk pl'), nGo1 = put('go1 pl'), nPop = put('pop'), nMenu = put('mn', 'section'), nDev = put('dev');
  const phone = createPhone({ root, esc, pv, stateOf, chip, ico, toast, lang: LANG });
  const terminal = createTerminalSidebar({ root, esc, lang: LANG });
  const minigames = createMinigames({ root, esc, ico, toast, lang: LANG, agentName: () => W.agentName?.() || 'Antigravity' });
  const conference = createConference({ root, esc, pv, stateOf, chip, toast, lang: LANG, onOpenChange: () => modes() });
  bus.on('minigame:open', () => modes());
  bus.on('toast:err', msg => toast({ title: String(msg || 'Error'), safe: true, level: 'fail' }));
  show(nTos, true); nTos.setAttribute('role', 'status');
  for (const [n, l] of [[nDlg, zh`提问`], [nGoods, zh`输出内容清单`], [nTray, zh`台上的输出内容`], [nRep, zh`跟 ${W.agentName()} 说`], [nPaper, zh`全文`], [nOv, zh`总览`], [nBk, zh`你回来了`], [nMenu, zh`菜单`]]) { n.setAttribute('role', 'dialog'); n.setAttribute('aria-label', l); }

  // ---- 尺寸：以 2560×1440 为 1，字再小也留得住 ----
  function fit() {
    const w = innerWidth, h = innerHeight, was = size; size = w < 720 || h < 405 ? 's' : w < 1200 || h < 660 ? 'm' : 'l';
    unit = clamp(Math.min(w / 2560, h / 1440), size === 's' ? 0.58 : 0.62, 1.6); for (const n of [root, document.documentElement]) for (const k of ['--u', '--u1']) n.style.setProperty(k, unit.toFixed(4) + 'px'); for (const k of 'sml') root.classList.toggle(k, k === size);
    popBox = null; if (cur) seat(); if (goods.on) goods.list === (size === 's') || (goods.list && goods.files.length > SLOT) ? goods.list || drawCard() : setList(size === 's'); if (menu.on) drawMenu({ redrawCanvases: true }); if (rep.on) { grow(); if (was !== size) { startAt(); watchLogScroll(rep.log, repBody()); } repEnd(); } if (map.on) map.at = -1;
  }
  // ---- 给她让位：对话框和选项牌不盖她的脸，选项和预览也不盖她的上身 ----
  const boxOf = n => ({ x0: n.offsetLeft, y0: n.offsetTop, x1: n.offsetLeft + n.offsetWidth, y1: n.offsetTop + n.offsetHeight }), lap = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));      // 用排版的位置，不受进场动画影响
  const rows = () => { const b = boxOf(nOpts), up = nOpts.scrollTop; return cur?.kind !== 'ask' ? [] : [...nOpts.children].map(c => { const r = boxOf(c); return { x0: b.x0 + r.x0, x1: b.x0 + r.x1, y0: Math.max(b.y0, b.y0 + r.y0 - up), y1: Math.min(b.y1, b.y0 + r.y1 - up) }; }); };
  const herNow = () => W.mods.player?.her?.() ?? null, ceil = () => { const n = root.classList.contains('flip') ? nSes : nMt, b = n.classList.contains('off') ? null : n.getBoundingClientRect(); return b ? b.bottom : 0; };
  // 盖住她多少：1 大约是整张脸
  function cover1(h) {
    if (!h) return 0; const d = boxOf(nDlg); d.y0 -= 38 * unit; const body = { ...h, y1: Math.min(h.y1, d.y0) }, face = (h.head.x1 - h.head.x0) * (h.head.y1 - h.head.y0) || 1;
    return (lap(h.head, d) + rows().reduce((s, r) => s + lap(h.head, r) + lap(body, r) / 4, 0)) / face;
  }
  // 摆成某一种样子。w：选项多宽；box：对话框也收窄、靠到同一边。对话框多高，选项就停在它上面；放不下时说明只给选中的那一条
  function lay({ flip = false, w = 0, box = 0 }) {
    root.classList.toggle('flip', flip); root.classList.toggle('aside', !!box); for (const [n, k, v] of [[nOpts, '--ow', w], [nDlg, '--dw', box]]) v ? n.style.setProperty(k, v + 'px') : n.style.removeProperty(k); stack(!!w);
  }
  function stack(slim = nOpts.style.getPropertyValue('--ow') !== '') {
    const dh = nDlg.offsetHeight + 'px'; for (const n of [nOpts, nPre]) n.style.setProperty('--dh', dh); nOpts.classList.toggle('tight', size === 's' && slim); nOpts.classList.remove('scroll', 'full'); if (cur?.kind !== 'ask' || size === 's') return;
    const high = () => nOpts.offsetTop < ceil() + 14; nOpts.classList.add('full'); if (high()) nOpts.classList.remove('full');      // full：放得下就把每条说明写全，和客户端一样；放不下的先缩成两行，再不行只给选中的那一条
    for (const k of ['tight', 'scroll']) if (high()) nOpts.classList.add(k);
  }
  // 先照平常的样子摆，盖住她就换边，再不行收窄，最后连对话框一起靠到她旁边；都躲不开就取盖得最少的
  let seen = null, bad = 0; function seat() {
    if (!cur) return; const h = seen = herNow(), ask = cur.kind === 'ask', now = ask && root.classList.contains('flip'), gap = 18 * unit, least = size === 's' ? 190 : 300, all = ask ? [{ flip: now }, { flip: !now }] : [{}];
    if (h) { const free = [now, !now].map(flip => ({ flip, room: Math.floor(flip ? h.x0 - gap : innerWidth - h.x1 - gap) })).filter(x => x.room >= least), wide = (size === 's' ? 560 : size === 'm' ? 760 : 860) * unit; if (ask) for (const x of free) all.push({ flip: x.flip, w: Math.min(x.room, wide) }); for (const x of free.sort((a, b) => b.room - a.room)) { const box = Math.min(x.room - 24 * unit, 1000 * unit); all.push({ flip: x.flip, box, w: ask ? Math.min(x.room, wide) : 0 }); } }
    let best = null, at = null, low = 1e9; for (const c of all) { lay(at = c); const v = cover1(h); if (v < low - 0.02) { low = v; best = c; } if (low < 0.03) break; }
    if (at !== best) lay(best); preview(peekAt); cover(); if (cur.A?.edit) nOpts.scrollTop = nOpts.scrollHeight;           // 正在自己写：输入框在最底下，窗口矮的时候要滚过去才看得见
  }
  // 开着的时候她挪了、你转了视线：真盖住她了才重摆，不跟着小动作跳来跳去
  let lookAt = 0; function mind() {
    if (!cur || W.t < lookAt) return; lookAt = W.t + 0.3; if (W.mods.player?.dragging || cur.A?.edit || cur.A?.shut) return; const h = herNow();
    if (!h || cover1(h) < 0.12 || (seen && Math.abs(h.x0 - seen.x0) + Math.abs(h.x1 - seen.x1) + Math.abs(h.y0 - seen.y0) < 40)) { bad = 0; return; } if (++bad > 1) { bad = 0; seat(); }
  }
  // 通知被选项、预览或对话框压住：先收着，答完再出来，时间不白走
  let under = false; const cover = () => { const t = nTos.getBoundingClientRect(), on = n => !n.classList.contains('off') && lap({ x0: t.left, y0: t.top, x1: t.right, y1: t.bottom + 6 }, boxOf(n)) > 0; under = !!cur && toasts.length > 0 && (size !== 'l' || [nOpts, nPre, nDlg].some(on)); nTos.style.visibility = under ? 'hidden' : ''; };
  // 有界面开着：人不走，别的牌子让路
  const busy = () => !!cur || goods.on || paper.on || rep.on || menu.on || minigames.isOpen;
  function modes() {
    const is = { talk: cur, pick: cur, chat: rep.on && rep.ink, sheet: rep.on || (goods.on && goods.list), desk: goods.on && !goods.list, read: paper.on, menu: menu.on }; for (const k in is) root.classList.toggle(k, !!is[k]); ring();
    const v = busy() || conference.isOpen; if (v) for (const t of [...toasts]) if (t.tip) drop(t, true);      // 教你怎么走路的那两条，界面一开就用不上了，别压在她脸上
    if (v === locked) return; locked = v; W.mods.player?.lock?.(v); bus.emit('ui:modal', v);
  }
  // 长纸盖住了上面的牌子：她等着你的事，写在纸头下面一条
  const kbd = k => `<span class="kbd">${k}</span>`, RING = { ask: zh`她有问题要问你，按 ${kbd('R')} 过去答`, permit: zh`她在等你去客户端批准，按 ${kbd('R')} 打开`, plan: zh`计划在客户端里等你看，按 ${kbd('R')} 去看`, back: zh`她还等着你回答，按 ${kbd('Esc')} 回去` };
  function ring() { const n = nPaper.querySelector('.rg'), k = !paper.on || W.tape ? '' : waiting?.kind ?? (cur?.kind === 'ask' ? 'back' : ''); nPaper.classList.toggle('asked', !!k); if (n && k && n.dataset.k !== k) { n.dataset.k = k; n.innerHTML = `${ico(WAIT[k]?.[0] ?? 'ask')}<span>${W.watch && k !== 'back' && (k !== 'ask' || W.watch.deaf) ? zh`她在等你：${WAIT[k][1]}` : RING[k]}</span>`; } }
  // 带按钮的界面都把鼠标放出来，关掉就收回去。画面边上的牌子、通知和小地图不算，它们各有各的按键
  const wants = () => busy() || bk.on || ov.on || phone.isOpen || terminal.isOpen || conference.isOpen || devOpen || !!W.overlay || !!inBox();
  // 点了界面外面的画面：收起来接着走。提问也一样，选过的都留着，回来接着答；看台上的输出内容时，点哪件就是哪件
  bus.on('ui:back', e => {
    if (W.tape && (rep.on || cur) && !menu.on && !paper.on) W.tape.tap(); else if (menu.on) setMenu(false); else if (minigames.isOpen) minigames.close(); else if (paper.on) shutPaper(); else if (rep.on) { if (W.ut - rep.at >= GUARD) shutRep(); } else if (cur) { if (!cur.A.shut && W.ut - cur.A.at >= GUARD) putOff(); }
    else if (goods.on) { const i = goods.list ? -1 : onTable(e); i < 0 ? leaveGoods() : choose(i); } else if (ov.on) setOver(false); else if (devOpen) dev({ open: false });
  });
  bus.on('play', () => { if (devOpen) dev({ open: false }); }); bus.on('mouse', v => root.classList.toggle('fp', v));
  // 鼠标还没收进去：底下写一句怎么进去；走到一半放出来了，就写怎么接着走。收进去以后画面正中什么都不放，够得着的东西只在右下角提示
  let goAs = ''; function runGo() {
    const M = W.mods.mouse, p = W.mods.player, idle = M?.able?.() && !W.tape && !M.play && !W.q.has('shot') && !W.embed && !busy() && !conference.isOpen && !ov.on && !bk.on && !W.overlay && !p?.focused, as = !idle ? '' : p.mode === 'walk' ? 'walk' : 'board';
    if (as === goAs) return; goAs = as; show(nGo1, !!as);
    if (as) nGo1.innerHTML = `<i class="bg"></i>${ico('mouse')}<span>${as === 'walk' ? zh`点一下画面接着走` : zh`点一下画面，走进去`}</span><small>${zh`Esc 打开菜单`}</small>`;
  }

  // ---- 左上：这个会话 ----
  const HALT = { wait: [zh`等待回答`, zh`等待批准`, zh`计划待确认`], fail: [zh`出错停止`], out: [zh`体力用完`], stop: [zh`连接断开`, zh`会话已关闭`, zh`已停止`] };      // 停住的几种说法，和 director.js 写的是同几句
  function session(o = {}) {
    Object.assign(D.ses, o); const s = D.ses, has = s.ctx != null, near = has && s.tidyAt > 0 && s.ctx >= s.tidyAt - 0.1, st = s.status ?? '';
    const halt = Object.keys(HALT).find(k => HALT[k].some(w => st.startsWith(w))) ?? '', now = halt ? st : s.todo || st;   // 停住的时候先说为什么停。只认开头，文件名里有"停"字也不会认错
    const n = +s.goods || 0, claim = (n > 0 || s.news) && !halt;
    const fl = W.sessionFloor ?? 2, flName = W.floorName?.(fl) ?? '', pTag = W.sessionProviderLabel || '';
    const flText = `${fl}. OG${flName ? ` · ${esc(flName)}` : pTag ? ` · ${esc(pTag)}` : ''}`;
    fill(nSes, `<div class="a pl"><i class="bg"></i>${priv ? `<span class="veil" role="img" aria-label="${zh`隐私遮挡开着`}">${ico('veil')}</span>` : ''}<span class="flb" style="background:${safeHex(W.sessionAccent)}">${flText}</span><span class="t">${pv(s.title || zh`还没有会话`)}</span>
      <span class="ctx" role="img" aria-label="${has ? zh`上下文约 ${pct(s.ctx)}%` : zh`上下文还没读到`}">${pile(s.ctx, s.tidyAt || null)}<span><span class="n">${has ? `<small>${zh`约`}</small>${pct(s.ctx)}<small>%</small>` : '—'}</span>${near ? `<div class="s">${zh`快要压缩了`}</div>` : ''}</span></span></div>
      ${now ? `<div class="b pl ${halt}"><i class="bg"></i>${chip(halt || 'busy')}<span class="w">${halt ? esc(now) : pv(now)}</span>${s.total ? `<span class="c">${s.n ?? 0}<small> / ${s.total}</small></span>` : ''}</div>` : ''}
      ${claim ? `<button type="button" class="b pl gd${n ? '' : ' nw'}"><i class="bg"></i>${chip('new')}<span class="w">${!n ? zh`已完成，过去看总结` : s.old ? zh`输出内容新增 ${n} 个` : zh`输出内容 ${n} 个`}</span><span class="kbd">${n ? 'C' : 'R'}</span></button>` : ''}
      ${s.from || s.others ? `<div class="mo">${s.from ? `<span class="up">${ico('kid')}<span>${zh`从「${pv(s.from)}」开出来的`}</span></span>` : ''}${s.others ? `<button type="button" class="oth">${ico('bang')}${zh`另有 ${+s.others} 个在等你`}<span class="kbd">G</span></button>` : ''}</div>` : ''}`);
    show(nSes, true); redraw();
  }
  nSes.onclick = e => { if (e.target.closest('.oth')) bus.emit('key', 'KeyG'); const g = e.target.closest('.gd'); if (g) g.matches('.nw') ? bus.emit('use', 'hero') : collect(); };
  // 台上的输出内容：点牌子或按 C，站在哪都能看，看过的也能再看
  function collect() { if (busy()) return false; if (ov.on) setOver(false); bus.emit('use', 'goods'); return true; }
  // 待办清单一份两用：总览列全部，会话牌写当前这条
  const atIt = t => /^(busy|held)$/.test(stateOf(t.status));                     // 正在做的那条，停着的也算
  function todo(list = []) {
    D.todos = list; const at = list.findIndex(t => stateOf(t.status) === 'busy');
    session({ todo: at >= 0 ? list[at].text : '', n: list.filter(t => stateOf(t.status) === 'done').length, total: list.length });
  }

  // ---- 右上：整个账号的体力。数的是"剩多少"，没读数就明说，不写 0 ----
  function meter(o = {}) {
    D.meter = { ...D.meter, state: o.five ? 'ok' : D.meter.state, ...o }; const m = D.meter, f = m.five, w = m.week, weekOut = w?.left <= 0;
    const st = m.state === 'out' || weekOut || f?.left <= 0 ? 'out' : f?.left == null || m.state === 'unknown' ? 'unknown' : 'ok';
    const low = st === 'ok' && f.left < 10 ? 'low' : st === 'ok' && f.left <= 30 ? 'mid' : '', thin = st !== 'unknown' && !weekOut && w?.left < 20 ? 'thin' : '';
    nMt.className = `mt pl ${st} ${low} ${thin}`;
    const back = weekOut ? w.reset : f?.reset;
    const main = st === 'ok' ? `<span class="n">${Math.round(f.left)}</span><span class="lab">${(EN ? ['%', zh`剩`] : [zh`剩`, '%']).map(x => `<span>${x}</span>`).join('')}</span><span class="col"><span class="bar"><i style="width:${clamp(f.left, 0, 100)}%"></i></span><span class="when">${f.reset ? zh`${`<b>${esc(f.reset)}</b>`} 恢复` : '<b></b>'}</span></span>`
      : st === 'out' ? `<span class="snap"><i></i><i></i></span><span class="rest"><b>${weekOut ? zh`本周的用完了` : zh`体力用完`}</b><span>${back ? zh`到 ${`<b style="font:inherit;font-weight:700">${esc(back)}</b>`}` : zh`不知道几点恢复`}</span></span>`
        : `<span class="dash"></span><span class="rest"><b>${zh`还没读到`}</b><span>${zh`等她回一次话就有`}</span></span>`;
    fill(nMt, `<i class="bg"></i>${ico(low === 'low' ? 'boltlow' : 'bolt', 'bolt')}${main}${w?.left != null && st !== 'unknown' ? `<span class="week"><i style="width:${clamp(w.left, 0, 100)}%"></i></span>${thin ? `<span class="wk">${zh`本周剩 ${Math.round(w.left)}%`}</span>` : ''}` : ''}`);
    nMt.setAttribute('role', 'img'); nMt.setAttribute('aria-label', st === 'ok' ? zh`体力：5 小时额度剩 ${Math.round(f.left)}%，${f.reset ?? ''} 恢复；每周剩 ${w?.left ?? zh`未知`}%` : st === 'out' ? back ? zh`体力用完，${back} 恢复` : zh`体力用完，不知道几点恢复` : zh`体力还没读到`);
    redraw();
  }

  // ---- 上方："等你"牌。按 R 或点它 ----
  let waiting = null, took = false;
  const WAIT = { ask: ['ask', zh`等待回答`, zh`过去回答`], permit: ['lock', zh`去客户端批准`, zh`打开`], plan: ['plan', zh`计划待确认`, zh`去客户端`] };
  function wait(o) {
    waiting = o && WAIT[o.kind] ? { ...o } : null; show(nWt, !!waiting); modes(); if (!waiting) { nWt.innerHTML = ''; return; }
    const [ic, def, go] = WAIT[o.kind], far = W.watch && o.kind !== 'ask';      // far：接着真客户端、又只能在那边办的事，这里没有键可按
    nWt.innerHTML = `<button type="button" class="pl ${o.kind}"><i class="bg"><i class="stripe"></i></i><span class="m">${ico(ic)}</span><span class="x">${o.text && !priv ? esc(o.text) : def}</span><span class="go">${far ? '' : '<span class="kbd">R</span>'}${esc(o.go ?? (far ? zh`去客户端` : W.watch?.deaf ? zh`过去看看` : go))}</span></button>`;
    nWt.firstChild.onclick = answerWait;
  }
  function answerWait() {
    if (!waiting) return;
    const w = waiting; makeWay(); took = false; bus.emit('wait:go', w.kind); if (took) return;            // 外面接手重新问了，就用它的
    if (later) { const p = later; later = null; wait(null); openAsk(p.A, p.res); return; }
    if (w.act) w.act(); else if (w.kind !== 'ask') toast({ safe: true, title: W.watch ? WAIT[w.kind][1] : zh`真做的时候会把客户端叫到前面`, text: zh`在那边批，这里不替你批` });
  }

  // ---- 她头顶的气泡：有事找你才冒出来，走到她跟前按 E 才打开。看不见她的时候贴到屏幕边上，指着她在哪边、有多远 ----
  const POP = { ask: ['ask', zh`等待回答`], permit: ['lock', zh`去客户端批准`], plan: ['plan', zh`计划待确认`], stop: ['bang', zh`出错停止`], done: ['check', zh`已完成`] }, _h = W.camera.position.clone(), _v = W.camera.position.clone();
  let popped = null, popKey = '', popAt = null, popBox = null, popSide = '', popY = null;
  function pop(o) {
    const k = o ? [o.kind, o.text ?? '', o.n ?? 0, priv].join('|') : ''; if (k === popKey) return; const same = popped?.kind === o?.kind; popKey = k; popped = o && POP[o.kind] ? o : null; popBox = null; if (!popped) return show(nPop, false);
    const [ic, word] = POP[o.kind], t = !o.n ? o.text ?? '' : o.old ? zh`输出内容新增 ${o.n} 个` : zh`输出内容 ${o.n} 个`; nPop.innerHTML = `<button type="button" tabindex="-1" class="b ${o.kind}${same ? ' still' : ''}"><i class="bg"></i><i class="tl"></i><i class="ar"></i><span class="m">${ico(ic)}</span><span class="w"><b>${word}</b>${t && !priv ? `<small>${esc([...t].length > chars(12) ? [...t].slice(0, chars(12) - 1).join('') + '…' : t)}</small>` : ''}</span><span class="far"></span></button>`;
  }
  nPop.onclick = () => bus.emit('use', 'hero');
  function runPop(dt) {
    const p = W.mods.player, off = !popped || cur || paper.on || rep.on || menu.on || ov.on || bk.on || W.overlay || (goods.on && goods.list) || (W.mods.label?.bigOn && p?.mode === 'board' && !p.focused && !p.small), t = off ? null : W.mods.hero?.headTop?.(_h); show(nPop, !!t); if (!t) { popAt = popY = null; return; }
    if (!popAt || W.reduce || popAt.distanceTo(t) > 0.8) popAt = t.clone(); else popAt.lerp(t, 1 - Math.exp(-10 * dt));
    const cam = W.camera, b = nPop.firstChild, w = innerWidth, h = innerHeight, m = 22 * unit, d = cam.position.distanceTo(popAt); popBox ??= [b.offsetWidth, b.offsetHeight]; const [bw, bh] = popBox, tail = 26 * unit, top = ceil() + (waiting && size !== 's' ? (size === 'm' ? 182 : 150) : 40) * unit;
    cam.updateMatrixWorld(); _v.copy(popAt); _v.y += 0.1; _v.applyMatrix4(cam.matrixWorldInverse); const behind = _v.z > -0.1, right = _v.x > 0; _v.applyMatrix4(cam.projectionMatrix); let x = (_v.x + 1) / 2 * w, y = (1 - _v.y) / 2 * h;
    const side = behind || x < 0 || x > w ? (behind ? right : x > w / 2) ? 'r' : 'l' : y < 0 ? 'u' : y > h ? 'd' : '';      // 她在画面里：气泡坐在她头顶。不在：贴着那一边
    if (side === 'u' && d < 2.6) { popAt = popY = null; return show(nPop, false); }      // 就站在她面前低头看台子：头顶在画面外，气泡再贴着上沿会盖住她的脸
    const s = side ? 0.9 : Math.round(clamp(1.1 - d * 0.03, 0.8, 1) * 50) / 50, hw = bw * s / 2, bx = side === 'l' ? m + hw : side === 'r' ? w - m - hw : clamp(x, m + hw, w - m - hw); let by = side === 'u' ? top + bh * s + tail : side === 'd' ? h - 120 * unit : side ? clamp(behind ? h * 0.5 : y, h * 0.42, h * 0.72) : clamp(y, Math.min(top + bh * s + tail, h * 0.5), h - 90 * unit);
    if (side === 'l' && toasts.length && !under) by = Math.max(by, Math.min(nTos.offsetTop + nTos.offsetHeight + bh * s / 2 + 12 * unit, h - 120 * unit));      // 左边有通知：让到它下面
    if (side) { popY = popY === null || W.reduce ? by : popY + (by - popY) * (1 - Math.exp(-6 * dt)); by = popY; } else popY = null;
    if (side !== popSide || !b.dataset.s) { popSide = side; b.dataset.s = side || 'on'; popBox = null; } const far = b.lastChild, txt = side || p?.walled?.(popAt) ? zh`${Math.max(1, Math.round(d))} 米` : ''; if (far.textContent !== txt) { far.textContent = txt; popBox = null; }
    let ux = 0, uy = 0; if (!side && W.sway?.on) { const calm = W.swayed(); cam.updateMatrixWorld(); _v.copy(popAt); _v.y += 0.1; _v.project(cam); calm(); ux = (_v.x + 1) / 2 * w - x; uy = (1 - _v.y) / 2 * h - y; }      // 走着的时候，她的头跟着画面起伏，气泡也跟着挪同样多，不然两个会上下错开
    nPop.style.transform = `translate(${(bx + ux).toFixed(1)}px,${(by + uy).toFixed(1)}px)`; const tx = clamp(x - bx, -hw + 40 * unit, hw - 40 * unit).toFixed(1) + 'px'; if (b.style.scale !== String(s)) b.style.scale = s; if (b.tx_ !== tx) b.style.setProperty('--tx', b.tx_ = tx);      // 每帧只挪位置；大小和尖角变了才重画
  }

  // ---- 字幕：边干边说。积压超过两句就跳到最新 ----
  const lines = []; let line = null;
  function clearSubNode() { if (nSub.lastChild) typers.delete(nSub.lastChild); }
  function sub(text, keep) {                                    // keep：她做完那一句，多停一会儿
    if (!text) { lines.length = 0; line = null; clearSubNode(); show(nSub, false); return; }
    const t = plain(aloud(text).replace(/```[\s\S]*?(```|$)/g, m => zh` 代码 ${Math.max(1, m.split('\n').length - 2)} 行 `)).trim(); if (!t) return;
    lines.push({ t, keep }); if (lines.length > 2) lines.splice(0, lines.length - 1);
  }
  function runSub() {
    if (cur || goods.on || rep.on) { lines.length = 0; line = null; clearSubNode(); if (!nSub.classList.contains('off')) show(nSub, false); return; }
    if (line && W.t < line.end) return;
    if (!lines.length) { if (line) { line = null; clearSubNode(); show(nSub, false); } return; }
    clearSubNode();
    const { t, keep } = lines.shift(); nSub.innerHTML = `<b>${esc(W.agentName())}</b><span class="tx"></span>`; show(nSub, true);
    const ty = typing(nSub.lastChild, t); line = { end: W.t + ty.total + clamp(t.length / chars(8), keep ? 4.5 : 1.2, 6) };      // 做完那句字少，也得停够，你在别处忙着才看得到
  }

  // ---- 逐字：全文先排好版，再一个个显出来，这样不会换行跳动 ----
  const typers = new Map();
  function typing(node, text) {
    const s = [...plain(text)], at = []; let t = 0; for (const c of s) { at.push(t); t += 1 / CPS + (/[。！？!?]/.test(c) ? 0.15 : /[，、；,;]/.test(c) ? 0.06 : 0); }
    node.innerHTML = '<span class="sr"></span><span class="pv" aria-hidden="true"><span></span><span class="hid"></span></span>'; node.firstChild.textContent = s.join('');
    const [a, b] = node.lastChild.children, ty = { s, at, t0: W.t, total: t, n: -1, node };
    ty.draw = n => { if (n === ty.n) return; ty.n = n; a.textContent = s.slice(0, n).join(''); b.textContent = s.slice(n).join(''); };
    ty.end = () => { ty.draw(s.length); typers.delete(node); ty.done?.(); };
    if (W.reduce) { ty.total = 0; ty.draw(s.length); return ty; }
    ty.draw(0); typers.set(node, ty); return ty;
  }

  // ---- 1.5 秒反悔 ----
  function arm(btn, go) {
    disarm(); const f = btn.querySelector('.fill'); btn.classList.add('arm'); armed = { btn, f, go };
    const mine = armed; mine.tw = tween(ARM, k => { mine.f.style.transform = `scaleX(${k})`; }, ease.linear);
    mine.tw.then(ok => { if (ok !== false && armed === mine) { armed = null; go(); } }); foot();
  }
  function disarm() { if (!armed) return false; const { btn, f, tw } = armed; armed = null; btn.classList.remove('arm'); f.style.transform = ''; tw.cancel(); if (cur) foot(); return true; }

  function hurry() { const a = armed; armed = null; a.tw.cancel(); a.f.style.transform = 'scaleX(1)'; a.go(); }      // Enter：不等了，立刻交

  // ---- 提问的对话框 ----
  nDlg.innerHTML = '<i class="bg"></i><div class="who pl"><i class="bg"></i><span class="nm"></span></div><div class="steps"></div><div class="txt" aria-live="polite"></div><div class="ft"></div>';
  const [nWho, nSteps, nTxt, nFt] = [nDlg.querySelector('.who .nm'), ...[...nDlg.children].slice(2)];
  const btn = (a, label, key, cls = '', more = '') => `<button type="button" class="btn pl ${cls}" data-a="${a}" ${more}><i class="bg"><i class="fill"></i></i>${label}${key ? `<span class="kbd">${key}</span>` : ''}</button>`;
  function open(job) { cur = job; job.done = new Promise(r => { job.end = r; }); nWho.textContent = job.name || W.agentName(); show(nDlg, true); modes(); }
  function close(v) {
    const j = cur; if (!j) return; disarm(); typers.delete(nTxt); cur = null; for (const n of [nDlg, nOpts, nPre]) show(n, false);
    root.classList.remove('peek'); modes(); cover(); j.end(); j.res(v);
  }

  // 对话框最下面一行
  function foot() {
    const j = cur; if (!j) return; const A = j.A, q = A.qs[A.i], many = q.multiSelect, n = picked(A.i); j.deaf = !!W.watch?.deaf;
    const tail = A.tail ?? '', note = W.tape && !A.shut ? zh`照你当时答的演，不用动手` : W.watch?.deaf && !A.shut ? W.watch.deaf : A.shut ? `${chip('done')}<span>${esc(A.shut)}${tail ? zh`：${pv(tail.length > chars(26) ? tail.slice(0, chars(26) - 1) + '…' : tail)}` : ''}</span>` : priv && !A.edit && !root.classList.contains('peek') ? `${ico('veil')}${zh`按住 E 看内容`}` : armed ? zh`按 Enter 立刻交，Esc 反悔` : A.edit ? '' : many ? (size === 'l' ? zh`想选几个都行，选好按 Enter` : zh`想选几个都行`) : size === 'l' ? zh`数字键或 W S 选，${KE()} 交给她` : '';
    nFt.innerHTML = `<span class="nt">${note}</span>${A.shut || W.tape ? '' : W.watch?.deaf ? btn('log', ico('sheet') + zh`回看`, 'L') + btn('later', zh`收起`, 'Esc') : A.edit ? btn('back', zh`不写了`, 'Esc') : btn('log', ico('sheet') + zh`回看`, 'L') + btn('later', zh`先等等`, 'Esc') + (many || slow ? btn('ok', !many ? zh`交给她` : n ? zh`就这些（${n}）` : zh`就这些`, many ? 'Enter' : KE(), 'hot', n ? '' : 'disabled') : '')}`;
    if (armed && !armed.btn.isConnected) { const b = nFt.querySelector('.hot'); if (b) { armed.btn = b; armed.f = b.querySelector('.fill'); b.classList.add('arm'); } }   // 这一行重画过，把正在填的按钮接回来
  }

  // 你过来答题、说话、看总结：盖在上面的菜单、总览、长纸、输出内容、小游戏先让开
  function makeWay() { if (menu.on) setMenu(false); if (minigames.isOpen) minigames.close(); if (paper.on) shutPaper(true); if (ov.on) setOver(false); if (rep.on) shutRep(); if (goods.on) shutGoods({ closed: true }); }

  // ---- 提问 ----
  const labels = (A, i) => A.qs[i].options.filter((_, k) => A.sel[i].has(k)).map(x => x.label);
  const answerOf = (A, i) => [...labels(A, i), ...(A.ownOn[i] && A.own[i].trim() ? [A.own[i].trim()] : [])].join(', ');   // 多选和客户端一样用逗号连
  const picked = i => cur.A.sel[i].size + (cur.A.ownOn[i] && cur.A.own[i].trim() ? 1 : 0);
  async function ask(o) {
    const qs = asks(o.questions); if (!qs.length) return { empty: true }; took = true;
    makeWay(); while (cur) await cur.done;
    const old = later; if (old) { later = null; wait(null); old.res({ gone: true }); }
    const same = A => isAsk(A, o.ses, o.id, qs), at = kept.findIndex(same), back = old && same(old.A) ? old.A : at >= 0 ? kept.splice(at, 1)[0] : null;
    if (back) return new Promise(res => openAsk(back, res));   // 同一个问题又问一遍：先等等之前、换会话之前选的和写的都还在
    return new Promise(res => openAsk(blank(o, qs), res));
  }
  // 草图控制那块面板会盖住选项和总览，它们一出来就先把面板收起来
  function openAsk(A, res) { A.given = false; root.classList.remove('flip'); if (devOpen) dev({ open: false }); open({ kind: 'ask', name: A.name, A, res }); question(); }
  function question() {
    const { A } = cur, q = A.qs[A.i]; disarm(); A.at = W.ut; A.edit = false; A.shut = A.tail = '';
    nSteps.innerHTML = A.qs.length < 2 ? '' : A.qs.map((x, i) => `<button type="button" class="pl ${i === A.i ? 'on' : A.ok[i] ? 'ok' : ''}" data-q="${i}" ${i === A.i ? 'aria-current="step"' : ''}><i class="bg"></i>${A.ok[i] && i !== A.i ? ico('check') : `${i + 1}/${A.qs.length}`}<span class="hd">${pv(x.header || zh`第 ${i + 1} 题`)}</span></button>`).join('');
    typing(nTxt, q.question); nTxt.scrollTop = 0; options(); foot(); seat();
  }
  function options() {
    const { A } = cur, q = A.qs[A.i], N = q.options.length, sel = A.sel[A.i], on = A.ownOn[A.i], own = A.own[A.i]; peekAt = [...sel][0] ?? -1;
    nOpts.classList.toggle('many', !!q.multiSelect); nOpts.style.setProperty('--n', N); nOpts.setAttribute('role', 'group'); nOpts.setAttribute('aria-label', zh`选项`);
    const box = i => `style="--i:${i}"`, bg = '<i class="bg"><i class="fill"></i></i>';
    nOpts.innerHTML = q.options.map((x, i) => `<button type="button" class="opt pl ${sel.has(i) ? 'sel' : ''}" data-k="${i}" ${box(i)} aria-pressed="${sel.has(i)}">${bg}<span class="num">${i + 1}</span><span class="tx"><b><span class="pv">${esc(x.label)}</span></b>${x.description ? `<small><span class="pv">${esc(x.description)}</span></small>` : ''}</span><span class="ca">${zh`再点取消`}</span><span class="mk">${ico('check')}</span></button>`).join('')
      + (A.edit ? `<div class="opt own edit pl" data-k="${N}" ${box(N)}>${bg}<span class="num">${N + 1}</span><textarea class="pv" ${MINE} rows="2" maxlength="2000" placeholder="${q.multiSelect ? zh`写给她的话，Enter 加上，Shift+Enter 换行` : zh`写给她的话，Enter 交出去，Shift+Enter 换行`}" aria-label="${zh`自己写`}"></textarea>${btn('send', q.multiSelect ? zh`加上` : zh`交给她`, '', 'hot')}<span class="ca">${zh`再点取消`}</span></div>`
        : `<button type="button" class="opt own pl ${on && own ? 'sel' : ''}" data-k="${N}" ${box(N)}>${bg}<span class="num">${N + 1}</span><span class="tx"><b>${own ? pv(own) : zh`自己写`}</b></span><span class="pen">${ico('pen')}</span></button>`);
    show(nOpts, true); const ta = nOpts.querySelector('textarea'); if (ta) { ta.oninput = () => { A.own[A.i] = ta.value; if (disarm()) ta.focus(); }; fillBox(ta, own); }
    show(nPre, false);                                         // 摆到哪儿由 seat() 定，叫到这里的后面都跟着它
  }
  // 样子预览：放在选项旁边或上面，不挡她；哪儿都放不下就收进选中的那一条里
  let peekAt = -1; function preview(k, hover) {
    const x = cur?.A?.qs[cur.A.i].options[k], had = nOpts.querySelector('.in'); if (hover && had) return; peekAt = hover ? peekAt : k; had?.remove(); show(nPre, !!x?.preview); if (!x?.preview) return had && stack();
    nPre.textContent = x.preview; nPre.style.fontSize = ''; let spot = size === 's' ? null : roomy(); if (!spot && size !== 's') { nPre.style.fontSize = 19 * unit + 'px'; spot = roomy(); } if (spot) { nPre.style.left = spot.x0 + 'px'; nPre.style.top = spot.y0 + 'px'; return cover(); }
    show(nPre, false); if (hover) return; const box = el('span', 'in pv'), row = nOpts.children[k].querySelector('.tx'), wide = Math.max(...x.preview.split('\n').map(l => l.length)); box.textContent = x.preview; row.append(box);
    let px = Math.min(20 * unit, (row.offsetWidth - 30 * unit) / wide / 0.6); for (let n = 0; n < 4; n++, px *= 0.86) { box.style.fontSize = px + 'px'; stack(); if (nOpts.scrollHeight <= nOpts.clientHeight + 2) break; } cover();      // 图缩到所有选项都露得出来
  }
  function roomy() {
    const r = rows(), w = nPre.offsetWidth, hh = nPre.offsetHeight, g = 22 * unit, edge = 48 * unit, h = herNow(), d = boxOf(nDlg), flip = root.classList.contains('flip'), x0 = Math.min(...r.map(a => a.x0)), x1 = Math.max(...r.map(a => a.x1)), y0 = Math.min(...r.map(a => a.y0)), y1 = Math.max(...r.map(a => a.y1)), top = Math.max(...[nSes, nMt].map(n => (n.classList.contains('off') ? 0 : n.getBoundingClientRect().bottom))) + g;
    const at = (x, y) => ({ x0: x, y0: y, x1: x + w, y1: y + hh }), low = Math.min(y1, d.y0 - 60 * unit) - hh;
    return [at(flip ? x1 + g : x0 - g - w, low), at(flip ? edge : innerWidth - edge - w, y0 - g - hh), at(flip ? innerWidth - edge - w : edge, low)].find(b => b.x0 >= edge - 1 && b.x1 <= innerWidth - edge + 1 && b.y0 >= top && !r.some(a => lap(a, b)) && !(h && (lap(h, b) || lap(h.head, b)))) ?? null;
  }
  const early = () => { const A = cur?.A; if (!A || A.shut || W.ut - A.at < GUARD) return true; if (W.watch?.deaf || (priv && !root.classList.contains('peek') && A.saw !== A.i)) { nope(nFt.firstChild); return true; } return false; };      // 遮挡开着：这一题按住 E 看过一次，才能选、才能交。W.watch.deaf：接着真客户端、可那边的小模组是旧的，不收你的选择
  function nope(n) { n?.classList.remove('no'); void n?.offsetWidth; n?.classList.add('no'); }
  // 选中的那条把说明写全，会变高：重新摆一次，再滚到看得见
  const seeRow = b => { const was = nOpts.scrollTop; stack(); nOpts.scrollTop = was; const a = b.offsetTop, z = a + b.offsetHeight, v = nOpts.clientHeight; if (a < nOpts.scrollTop || z - a > v) nOpts.scrollTop = a; else if (z > nOpts.scrollTop + v) nOpts.scrollTop = z - v; };
  function pick(k) {
    if (early()) return; const { A } = cur, q = A.qs[A.i], N = q.options.length; if (k < 0 || k > N) return;
    typers.get(nTxt)?.end();
    if (k === N) { disarm(); if (!q.multiSelect) A.sel[A.i].clear(); A.edit = true; options(); foot(); seat(); return; }
    const b = nOpts.children[k];
    if (q.multiSelect) { disarm(); const s = A.sel[A.i]; s.has(k) ? s.delete(k) : s.add(k); b.classList.toggle('sel', s.has(k)); b.setAttribute('aria-pressed', s.has(k)); preview(k); foot(); seeRow(b); return; }
    if (armed?.btn === b) { disarm(); return; }                // 再点一次就是反悔
    A.sel[A.i].clear(); [...nOpts.children].forEach(n => { n.classList.remove('sel'); if (n.hasAttribute('aria-pressed')) n.setAttribute('aria-pressed', n === b); }); preview(k);
    if (slow) { A.sel[A.i].add(k); A.ownOn[A.i] = false; b.classList.add('sel'); foot(); seeRow(b); return; }
    arm(b, () => { A.sel[A.i] = new Set([k]); A.ownOn[A.i] = false; b.classList.add('sel'); commit(); });
  }
  // 上下挑一条。单选题：走到哪条就是选了哪条，亮着的和要交的永远是同一个
  function stepOpt(d) {
    const { A } = cur, q = A.qs[A.i], l = [...nOpts.querySelectorAll('button.opt')], here = l.indexOf(document.activeElement), at = here >= 0 ? here : l.findIndex(n => n.classList.contains('sel')), to = l[at < 0 ? (d > 0 ? 0 : l.length - 1) : (at + d + l.length) % l.length];
    to?.focus({ focusVisible: true }); if (to && slow && !q.multiSelect && +to.dataset.k < q.options.length) pick(+to.dataset.k); else if (to) seeRow(to);
  }
  const stopEdit = () => { cur.A.edit = false; options(); foot(); seat(); };                // 不写了：写到一半的字还留在那一行里
  function sendOwn() {
    if (early()) return; const { A } = cur, row = nOpts.lastChild, ta = row.querySelector('textarea');
    if (!A.own[A.i].trim()) { nope(row); ta.focus(); return; }
    if (A.qs[A.i].multiSelect) { A.ownOn[A.i] = true; A.edit = false; options(); foot(); seat(); return; }
    if (slow) { A.sel[A.i].clear(); A.ownOn[A.i] = true; A.edit = false; ta.blur(); options(); return commit(); }
    if (armed) { disarm(); ta.focus(); return; }
    ta.blur(); arm(row, () => { A.sel[A.i].clear(); A.ownOn[A.i] = true; commit(); });
  }
  function thatsAll() {
    if (early()) return; const { A } = cur; if (A.edit && A.qs[A.i].multiSelect && A.own[A.i].trim()) { A.ownOn[A.i] = true; A.edit = false; options(); foot(); }      // 写了字没点"加上"就交：写的也算
    if (!picked(A.i)) return; if (slow) return commit();
    const b = nFt.querySelector('.hot'); if (armed) { disarm(); return; } arm(b, commit);
  }
  function commit() {
    const { A } = cur; A.ok[A.i] = true; const rest = A.ok.indexOf(false);
    if (rest >= 0) { A.i = rest; question(); return; }
    A.shut = zh`交给她了`; foot(); const j = cur; j.value = { answers: Object.fromEntries(A.qs.map((q, i) => [q.question, answerOf(A, i)])), list: A.qs.map((q, i) => ({ question: q.question, labels: labels(A, i), picks: [...A.sel[i]].sort((a, b) => a - b), own: A.ownOn[i] ? A.own[i].trim() : '' })) }; if (W.watch) { A.given = true; kept.push(A); }      // 先存下：这半秒里换了会话，答过的也不能丢。given：接着真客户端时，交了还不算完，没送到就得再答，选过的先留着
    dimRest(); (W.watch ? new Promise(r => setTimeout(r, 450)) : tween(0.45, () => {})).then(() => { if (cur === j) close(j.value); });      // 接着真客户端时按真时间等：交完马上切走，窗口被挡住就不走世界时间了，答案会一直压着
  }
  const dimRest = () => [...nOpts.children].forEach(n => n.classList.toggle('dim', !n.classList.contains('sel') && !n.classList.contains('arm')));
  function goQ(i) { const { A } = cur; if (i < 0 || i >= A.qs.length || i === A.i || A.shut) return; A.i = i; question(); }
  function putOff() {                                          // 先等等：问题还在，留一块牌子，按 R 接着答
    const { A } = cur, j = cur; let again; const p = new Promise(r => { again = r; });
    later = { A, res: again }; wait({ kind: 'ask', text: A.text || (A.qs.length > 1 ? zh`等待回答：${A.qs.length} 道题` : A.qs[0].header != null ? zh`等待回答：${A.qs[0].header}` : zh`等待回答：一件事`) });
    if (cur === j) close({ later: true, again: p });
  }
  // 客户端先答了，或者问题被收回。swap：只是换去别的会话，没答完的先收着，回来接着答；quiet：换一段演示，全清
  const asks = l => (l ?? []).map(q => ({ ...q, options: q.options ?? [] })), isAsk = (A, ses, id, qs) => A.ses === ses && ((!!id && A.id === id) || JSON.stringify(A.qs) === JSON.stringify(qs));      // isAsk：A 是不是这个会话的这道题
  const blank = (o, qs, own = qs.map(() => '')) => ({ name: o.name, ses: o.ses, id: o.id, qs, i: 0, sel: qs.map(() => new Set()), own, ownOn: qs.map(() => false), ok: qs.map(() => false), text: o.wait });
  // 答题自己写到一半的字：正答着的、"先等等"的、换走会话时收在 kept 里的。half：都交给小程序拿着（见 live.js）；regain：窗口崩了、刷新了，拿回来，走过去还在那一行里。
  // undone：交出去没送到，又算没交。tidy：这个会话现在等着你答的是 a，kept 里它别的题都没了（你在客户端答了、收回了、会话关了）：写过字的，给一条能复制的通知。by：谁答的。你在客户端答了，这边交出去的就没用上；是这边答的，字已经送到了，不用再还
  const written = A => A.own.map(x => x.trim()).filter(Boolean).join('\n'), half = () => [(cur?.kind === 'ask' ? cur : later)?.A, ...kept].filter(A => A && !A.shut && !A.given && written(A)).map(({ ses, id, qs, own }) => ({ ses, id, qs, own }));
  const regain = l => { for (const x of l) kept.push(blank({ name: W.agentName(), ...x }, x.qs, x.own)); };
  const rescue = t => { if (t) toast({ title: W.mods.mouse?.able?.() ? zh`你写到一半的字还在，按住 Alt 点一下就复制` : zh`你写到一半的字还在`, text: t, mine: true, sec: 20, see: 20, button: zh`复制`, act: () => copy(t) }); };
  const undone = (ses, id) => { for (const A of kept) if (A.ses === ses && A.id === id && A.given) { A.given = false; A.shut = ''; } };
  const tidy = (ses, a, by) => { const out = kept.filter(A => A.ses === ses && !(a && isAsk(A, ses, a.id, asks(a.questions)))); for (const A of out) kept.splice(kept.indexOf(A), 1); if (by !== 'world') rescue(out.filter(A => by === 'client' || !A.given).map(written).filter(Boolean).join('\n')); };
  const kept = []; let mute = 0;                                // mute：正在打字时输入框没了，这一小会儿的按键全吃掉，免得字母变成快捷键
  function closeAsk(o = {}) {
    if (o.by === 'swap' || o.by === 'quiet' || o.by === 'tape') {
      const j = cur?.kind === 'ask' ? cur : null, l = later, A = j ? j.A : l?.A; if (o.by !== 'swap') kept.length = 0; else if (A && !A.shut) { kept.push(A); const i = kept.length > 4 ? kept.findIndex(x => !x.given && !written(x)) : -1; if (i >= 0) kept.splice(i, 1); }      // 收得太多了，先扔没写过字的
      if (l) { later = null; wait(null); l.res({ gone: true }); } if (j) { if (A.edit) mute = W.ut + 2.5; close((o.by === 'swap' && j.value) || { gone: true }); } return;
    }
    const byClient = o.by === 'client', word = byClient ? zh`你在客户端答了` : zh`这个问题收回了`, value = byClient ? { client: true, answers: o.answers } : { gone: true };
    if (later) { const l = later; later = null; wait(null); rescue(written(l.A)); toast({ title: word, text: byClient ? l.A.qs.map((_, i) => nice(l.A, i, o.answers)).join(zh`；`) : '', level: byClient ? 'done' : 'info' }); l.res(value); return; }
    if (cur?.kind !== 'ask' || cur.A.shut) return;
    const { A } = cur, j = cur; rescue(written(A)); if (A.edit) mute = W.ut + 2.5; disarm(); typers.get(nTxt)?.end(); A.shut = word; A.edit = false;
    if (byClient) {
      const text = said(A, A.i, o.answers), hit = A.qs[A.i].options.map((x, k) => x.label === text || text.split(/,\s*/).includes(x.label) ? k : -1).filter(k => k >= 0);
      A.shut = A.qs.length > 1 ? (hit.length ? zh`${A.qs.length} 道题你都在客户端答了，这道选了` : zh`${A.qs.length} 道题你都在客户端答了，这道写了`) : hit.length ? zh`你在客户端选了` : zh`你在客户端写了`; A.tail = nice(A, A.i, o.answers);
      A.sel[A.i] = new Set(hit); A.ownOn[A.i] = !hit.length; if (!hit.length) A.own[A.i] = text; options(); [...nOpts.children].forEach(n => { n.style.animation = 'none'; if (n.classList.contains('sel')) n.classList.add('ping'); });
    } else options();
    dimRest(); foot(); seat();
    tween(byClient ? 2.6 : 1.6, () => {}).then(() => { if (cur === j) close(value); });
  }
  const said = (A, i, a) => { const o = a ?? {}, q = A.qs[i], v = Array.isArray(a) ? a[i] : typeof a === 'string' ? a : o[q.question] ?? o[q.header] ?? (A.qs.some(x => x.question in o || x.header in o) ? '' : Object.values(o)[i]); return Array.isArray(v) ? v.join(', ') : String(v ?? ''); }, nice = (A, i, a) => { const t = said(A, i, a); return A.qs[i].multiSelect ? t.split(/,\s*/).join(zh`、`) : t; };      // 记录里多选用逗号连着，给人看的用顿号

  // 重演里没人动手：照当时的答案替你选给你看。pick 把那一条亮起来，send 交掉、换下一题
  const auto = (what, i, text) => {
    const A = cur?.A; if (!A || A.shut || A.i !== i) return false; typers.get(nTxt)?.end(); if (what === 'send') return void commit();
    const q = A.qs[i], hit = new Set(q.options.map((x, k) => (x.label === text || (q.multiSelect && text.split(/,\s*/).includes(x.label)) ? k : -1)).filter(k => k >= 0)); A.sel[i] = hit; A.ownOn[i] = !hit.size && !!text; A.own[i] = hit.size ? '' : text; options(); foot(); seat();
    for (const n of nOpts.children) { n.style.animation = 'none'; if (n.classList.contains('sel')) { n.classList.add('ping'); seeRow(n); } else n.classList.add('dim'); }
  };

  nDlg.onclick = e => {
    if (!cur) return; const q = e.target.closest('[data-q]'), a = e.target.closest('[data-a]')?.dataset.a;
    if (q) return goQ(+q.dataset.q);
    if (a === 'log') return bus.emit('key', 'KeyL'); if (a === 'back') return stopEdit(); if (a === 'later') { if (!cur.A.shut && W.ut - cur.A.at >= GUARD) putOff(); } else if (a === 'ok') thatsAll(); else typers.get(nTxt)?.end();
  };
  nOpts.onclick = e => { if (e.target.closest('[data-a=send]')) return sendOwn(); if (e.target.closest('textarea')) return; if (e.target.closest('.edit .ca')) { disarm(); nOpts.querySelector('textarea').focus(); return; } const b = e.target.closest('[data-k]'); if (b && !b.classList.contains('edit')) pick(+b.dataset.k); };
  nOpts.onpointerover = nOpts.onfocusin = e => { const b = e.target.closest?.('[data-k]'); if (b && cur?.A?.qs[cur.A.i].options.some(x => x.preview)) preview(+b.dataset.k, true); };

  // ---- 全文：一张长纸 ----
  const paper = { on: false, log: null };
  function openPaper(o) {
    const art = artOf(o.dir); paper.was = paper.on ? (paper.log ? { rows: paper.log.rows, open: paper.log.open, top: paper.log.u.scrollTop } : paper.was) : null;      // 从"回看"里点开的：收起来还回到刚才看的那儿
    paper.todo = false; paper.log = null; nPaper.classList.remove('tds'); paper.on = true; paper.at = W.ut; paper.src = String(o.copy ?? o.text ?? ''); const at = document.activeElement; paper.from = nRep.contains(at) ? at : rep.on ? rep.log?.u : null;      // 鼠标点过的按钮不留焦点，文件又要现取，这时候焦点多半已经不在那儿了：说话窗口开着就算从那儿来的
    nPaper.innerHTML = `<header><b>${o.title ? pv(o.title) : zh`全文`}</b>${o.cut ? `<small>${zh`太长，只显示开头`}</small>` : ''}${btn('copyall', ico('copy') + (o.cut ? zh`复制这段` : zh`复制全文`), '')}${btn('shut', zh`收起`, 'Esc')}</header><div class="rg"></div><div class="md" tabindex="0">${markdown(o.text, art)}</div>`;
    hang(nPaper.lastChild, art.l); show(nPaper, true); modes(); nPaper.lastChild.focus({ preventScroll: true });
  }
  // 完整待办：板子上写不下的，走到板前按 E，从头看到尾。她一边做，这张纸一边跟着改
  function openTodo() {
    if (!D.todos.length || busy() || bk.on) return false; if (ov.on) setOver(false); if (devOpen) dev({ open: false });
    paper.on = paper.todo = true; paper.log = null; paper.at = W.ut; paper.src = ''; nPaper.classList.add('tds'); nPaper.innerHTML = `<header><b>${zh`待办`}</b><span class="n"></span><span class="bar"><i></i></span>${btn('shut', zh`收起`, 'Esc')}</header><div class="rg"></div><ol class="md" tabindex="0"></ol>`; show(nPaper, true); modes(); drawTodo(true); nPaper.lastChild.focus({ preventScroll: true }); return true;
  }
  function drawTodo(first) {
    if (D.todos.length) paper.l = D.todos; const u = nPaper.lastChild, l = paper.l, stay = !first && Math.abs(u.scrollTop - paper.top) > 4 ? u.scrollTop : null, n = l.length, nd = l.filter(t => stateOf(t.status) === 'done').length;      // 她做完一轮，单子就收掉了：你正开着的这张留着，等你自己收
    nPaper.querySelector('.n').innerHTML = `${nd}<small> / ${n}</small>${D.prior ? `<small class="pr">${zh`你插话之前定的`}</small>` : ''}`; nPaper.querySelector('.bar i').style.width = nd / n * 100 + '%';
    u.innerHTML = l.map((t, i) => { const k = stateOf(t.status); return `<li class="${atIt(t) ? 'now' : k === 'done' ? 'past' : ''}"><span class="no">${i + 1}</span>${chip(k)}<span class="w">${pv(t.text)}</span>${atIt(t) ? `<em class="${k}">${MARK[k][1]}</em>` : ''}</li>`; }).join('');
    const li = u.querySelector('.now') ?? u.querySelector('li:not(.past)'); u.scrollTop = stay ?? (li ? li.offsetTop - u.offsetTop - u.clientHeight * 0.3 : 0); paper.top = stay == null ? u.scrollTop : -99;      // 你自己滚过就留在你看的地方，没滚过就跟着她做到的那条走
  }
  // all：连同底下的"回看"一起收
  const shutPaper = all => { const was = paper.was; paper.was = null; if (was && all !== true) { openLog(was.rows); const v = paper.log; v.open = was.open; drawLog(v, 'fold'); v.u.scrollTop = was.top; return; } paper.on = paper.todo = false; paper.log = null; nPaper.classList.remove('tds'); show(nPaper, false); root.classList.remove('peek'); if (cur) cur.A.at = W.ut; modes(); if (paper.from && rep.on) (rep.ink ? inkBox() : paper.from.isConnected ? paper.from : rep.log.u).focus({ preventScroll: true }); paper.from = null; };
  nPaper.onclick = e => { const b = e.target.closest('[data-a]'), a = b?.dataset.a; if (a === 'shut') shutPaper(); else if (a === 'copyall') copy(paper.log ? logText(paper.log.rows) : paper.src); else if (b) logClick(paper.log, b, e); };
  function copy(text) { const ok = () => toast({ safe: true, title: zh`复制好了`, level: 'done' }); navigator.clipboard?.writeText(text).then(ok, () => toast({ safe: true, title: zh`没复制上`, text: zh`浏览器没给剪贴板权限`, level: 'fail' })); }

  // ---- 聊天记录：照客户端的来，"回看"那张长纸和跟她说话的窗口共用。她说的话一段段摆着；中间的操作收成一行灰字，点一下展开，一件一行，再点还能看命令和改了哪几行；提问是一张卡，题和你的答案都在上面。
  // 每一行写什么都在 client.js 里，这里只管画。你发的靠右，橙底，上面写着几点发的 ----
  const hm = d => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`, base = p => String(p ?? '').replace(/\\/g, '/').split('/').pop();
  const tailOf = x => `${x.end ? `<em class="${x.end}">${Cl.END[x.end]}</em>` : ''}${x.plus ? `<ins>+${esc(x.plus)}</ins>` : ''}${x.minus ? `<del>−${esc(x.minus)}</del>` : ''}`, wordOf = (x, dark) => `${esc(x.v)}${x.o ? ` ${dark ? `<b>${esc(x.o)}</b>` : esc(x.o)}` : ''}${x.note ? ` · ${x.note}` : ''}`;
  const foldBtn = (k, on, html) => `<button type="button" class="fd" data-a="fold" data-k="${k}" aria-expanded="${on}">${html}&NoBreak;${ico('right')}</button>`, lineOf = (html, ps = '') => `<div class="ln">${html}${ps}</div>`;
  const deep = r => { const pre = (s, cls = '') => `<pre class="${cls}">${s}</pre>`; return r.cmd ? pre(`<b>${esc(r.cmd)}</b>${r.out ? `\n${esc(r.out)}` : ''}`) : r.diff ? pre(r.diff.split('\n').slice(0, 60).map(s => `<span class="${s[0] === '+' ? 'add' : s[0] === '-' ? 'del' : ''}">${esc(s)}</span>`).join('\n'), 'df') : ''; };      // 再往里点一层：命令和它输出了什么，改了哪几行
  // 一组操作。只有一件的，点开直接看里头；几件的，点开一件一行。正在做的那一组只写眼下这一件，做完了才合起来说
  function opHtml(b, open) {
    if (b.now) { const { s, sec, wait } = Cl.doing(b.l, b.now); if (wait) return lineOf(`<span class="fd">${esc(s)}<em class="ask">${Cl.END.ask}</em></span>`); return lineOf(`<span class="fd go">${esc(s)}</span>${sec >= 5 ? `<span class="sec">${zh`${Math.floor(sec)} 秒`}</span>` : ''}`); }
    if (b.quiet) { const x = Cl.told(b.l); return lineOf(`<span class="fd">${esc(x.s)}${x.bad ? `<i class="bad">${esc(x.bad)}</i>${x.rest ?? ''}` : ''}${x.more ? ` · ${esc(x.more)}` : ''}</span>`); }
    const f = Cl.fold(b.l, b.rest), l = Cl.items(b.l), one = l.length === 1, more = one ? deep(l[0]) : ' ', k = String(b.k), on = !!more && open.has(k), pic = i => picBtn(b.pics[i], i), n = b.pics.length, ps = !n || (on && !one) ? '' : `<span class="ps">${n > 3 ? `<i>+${n - 3}</i>` : ''}${b.pics.slice(-3).map((p, i) => pic(i + Math.max(0, n - 3))).join('')}</span>`, html = esc(f.s) + tailOf(f);
    const sub = !on ? '' : one ? more : `<ul>${l.map(r => { const d = deep(r), key = 'r' + r.n, o = !!d && open.has(key), h = wordOf(Cl.line(r), true) + tailOf(Cl.line(r)); return `<li>${lineOf(d ? foldBtn(key, o, h) : `<span class="fd">${h}</span>`, r.pic ? `<span class="ps">${pic(b.pics.indexOf(r.pic))}</span>` : '')}${o ? d : ''}</li>`; }).join('')}</ul>`;
    return lineOf(more ? foldBtn(k, on, html) : `<span class="fd">${html}</span>`, ps) + sub;
  }
  // 单独成行的几样：工作流；提问和你的回答；上一轮最后问你的那句
  function loneHtml(r, open) {
    if (r.kind === 'ask') { const l = r.list ?? [], x = Cl.line(r); return l.some(q => q.a) ? `<dl class="qa${l.length < 2 ? ' one' : ''}">${l.map(q => `<dt>${esc(q.q)}</dt><dd${q.a ? '' : ' class="no"'}>${esc(q.a || Cl.ASK.miss)}</dd>`).join('')}</dl>` : lineOf(`<span class="fd">${wordOf(x)}<em>${Cl.ASK.none}</em></span>`); }
    // 她收尾时问你的那句：没人答的、她还没说上收尾话的（left）先展开，别的先收着，和客户端一样
    if (r.kind === 'wrap') { const k = String(r.n), on = open.has(k) !== !!r.left, more = r.recap?.length || r.acts?.length; return `<div class="qa wp">${more ? foldBtn(k, on, esc(r.text)) : `<span class="fd">${esc(r.text)}</span>`}${on ? `<p>${(r.recap ?? []).map(esc).join('<br>')}</p>${r.acts?.length ? `<ul>${r.acts.map(a => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}` : ''}</div>`; }
    const x = Cl.line(r); return lineOf(`<span class="fd">${wordOf(x, true)}${tailOf(x)}</span>`) + (r.kind === 'send' && r.cap ? `<div class="dim">${r.md_ ??= markdown(r.cap)}</div>` : '');      // 文件没发成，附的那句还在，写淡一点
  }
  // 她发给你的文件（见 client.js 的 gave）：附的那句当正文写，底下摆文件。都是图的，照原来的比例直接摆出来，只缩不放，最宽 32 个字、最高 24 个字（客户端是 480×360，正文一个字 15）；图和别的混着发，一样缩成方块；没有图的，一个文件一条。点图放大，点别的先预览，看不了的打开所在位置
  // 视频、音频和客户端一样，直接放：视频和图一样大，和别的混着发就小一号；音频是一条带名字的播放条。放不了的（没这个文件了、旧的小程序还不会给），退回成一条文件
  const fileBar = (f, i) => `<button type="button" class="fc" data-a="file" data-s="${i}"><b>${esc((/\.([A-Za-z0-9]{1,8})$/.exec(f.name)?.[1] ?? 'file').toUpperCase())}</b><span>${esc(f.name)}</span><small>${esc(sizeOf(f.size))}</small></button>`;
  function gaveHtml(r) {
    const pics = r.sends.filter(isPic), mix = r.sends.some(f => isPic(f) || isClip(f)) && !r.sends.every(isPic) && !r.sends.every(isClip), em = n => n.toFixed(2) + 'em';
    const big = (f, i) => picBtn(f, i).replace('class="pic"', f.w > 0 && f.h > 0 ? `class="pic big" style="width:${em(Math.min(f.w / 15, 32, 24 * f.w / f.h))};aspect-ratio:${f.w}/${f.h}"` : 'class="pic big any"');
    const one = (f, i) => { const p = pics.indexOf(f); if (isClip(f)) return `<div class="mv ${f.media}" data-m="${i}">${f.media === 'audio' ? `<span>${esc(f.name)}</span>` : ''}</div>`; return p >= 0 ? (mix ? picBtn(f, p).replace('class="pic"', 'class="pic sq"') : big(f, p)) : fileBar(f, i); };
    return `${r.cap ? (r.md_ ??= markdown(r.cap, r.art_ = artOf())) : ''}${r.sends.length ? `<div class="gv${mix ? ' mix' : ''}">${r.sends.map(one).join('')}</div>` : ''}`;
  }
  // 她最后那段话底下的单子：这一轮改了哪些文件。右边的条是加减多少行，指着那一行就换成数字。同名的两个，后面写上在哪个文件夹
  // vow：客户端那边是"撤销"的位置，写一句不保证一样。它有时只数一轮的后半段，我们没法知道它从哪儿数起。示范里没有客户端可比，不写
  function editedHtml(l, pics, k, on) {
    const c = Cl.edited(l), one = l.length === 1, most = Math.max(1, ...l.map(f => (f.plus ?? 0) + (f.minus ?? 0))), num = f => (f.plus ? `<ins>+${esc(f.plus)}</ins>` : '') + (f.minus ? `<del>−${esc(f.minus)}</del>` : ''), bar = (n, cls, low) => (n ? `<i class="${cls}" style="width:calc(${Math.max(low, Math.round(n / most * 119))}*var(--u))"></i>` : '');
    const vow = W.watch || W.tape ? `<small class="vow">${zh`不保证和客户端显示相同`}</small>` : '', mark = f => ico(kindOf(f) === 'folder' ? 'dir' : kindOf(f) === 'image' ? 'photo' : /\.html?$/i.test(f.name) ? 'globe' : /\.(mdx?|txt|rst|docx?|pdf)$/i.test(f.name) ? 'memo' : 'code'), home = f => { const at = Cl.homeOf(f, l); return at ? `<small>${esc(at)}</small>` : ''; }, tag = f => { const t = c.tag(f); return t ? `<b class="${t}">${t}</b>` : ''; };
    const row = f => { const i = pics.indexOf(f), pic = i < 0 ? '' : picBtn(f, i), n = pic ? '' : num(f), end = one ? (n && `<span>${n}</span>`) + vow + pic : pic || (n && `<span class="br">${bar(f.plus, 'a', 9)}${bar(f.minus, 'd', 12)}</span><span class="nm">${n}</span>`); return `<li>${mark(f)}<span>${esc(f.name)}</span>${home(f)}${tag(f)}${end}</li>`; };
    return `${one ? '' : `<div class="hd"><span>${c.title}${num(c)}</span>${vow}</div>`}<ul>${(on ? l : l.slice(0, c.show)).map(row).join('')}</ul>${l.length > c.show ? `<button type="button" class="mo" data-a="fold" data-k="${k}" aria-expanded="${on}">${on ? c.less : c.more(l.length - c.show)}</button>` : ''}`;
  }
  const picBtn = (p, i) => `<button type="button" class="pic" data-a="pic" data-p="${i}" aria-label="${p.name == null ? zh`放大看 这张图` : zh`放大看 ${esc(p.name)}`}"></button>`, isPic = f => kindOf(f) === 'image' && (f.draw || f.url), isClip = f => !!f.media && !!f.url;
  function openLog(rows) {
    paper.was = null; if (ov.on) setOver(false); if (devOpen) dev({ open: false });
    paper.todo = false; nPaper.classList.remove('tds'); Object.assign(paper, { on: true, at: W.ut, src: '' });
    nPaper.innerHTML = `<header><b>${zh`回看`}</b>${btn('copyall', ico('copy') + zh`复制全文`, '')}${btn('shut', zh`收起`, 'Esc')}</header><div class="rg"></div><div class="md log" tabindex="0"></div>`;
    paper.log = logView(nPaper.lastChild, rows); show(nPaper, true); modes(); drawLog(paper.log, 'open'); nPaper.lastChild.focus({ preventScroll: true });
  }
  let clock1 = 0;
  // u：画在哪个框里；open：展开了哪几行；roll：真正在滚的是哪一层；stay：来了新的也不跟着往下走
  const logView = (u, rows, more) => ({ u, rows, open: new Set(), stale: false, roll: () => u, ...more });
  // 你说的话。引的原话（每行开头是">"）单独一小块，写淡一点，最多三行
  const mine = t => (/^>/m.test(t) ? t.split(/((?:^>[^\n]*(?:\n|$))+)/m).map((s, i) => (i % 2 ? `<span class="qt">${esc(s.replace(/^> ?/gm, '').trim())}</span>` : esc(s.trim()))).join('') : esc(t));
  // 一段一段对着改：没变的那几段不动，你正选着的字、正看着的地方都不会跳。本来就停在最底下的，跟着往下走
  const nearEnd = u => u.scrollHeight - u.clientHeight - u.scrollTop < 24 * unit;
  const watchLogScroll = (v, box) => {
    if (!v || !box) return;
    if (!(v.eye instanceof WeakSet)) v.eye = new WeakSet();
    if (!v.eye.has(box)) {
      v.eye.add(box);
      box.addEventListener('scroll', () => { if (v.roll() === box) v.low = nearEnd(box); });
    }
  };
  function drawLog(v, why) {
    const h = v.rows[0], was = v.head; v.head = h; if (h && was && h.n === was.n && (h.who !== was.who || h.text !== was.text)) v.open.clear();      // 重摆以后，头几条要是没了，编号就对不上了：展开的都收起来
    const u = v.u, box = v.roll(), low = why === 'open' || (why !== 'fold' && !v.stay && nearEnd(box)), out = [], now = W.mods.director?.atHand?.(), all = Cl.blocks(v.rows, now ?? []), last = v.rows.findLast(r => r.who === 'you')?.n ?? 0, idle = W.mods.director?.S.model === 'idle'; v.stale = false;
    const end = all[all.length - 1]; if (now && !now.length && end?.l && !end.quiet) end.now = [];      // 还在干活，两件之间的空当：最底下那一组没收尾，接着写上一件
    for (const { r, k, ...g } of all) {
      if (g.l) { const b = { cls: 'op', k, ...g, rest: idle || k < last, pics: g.l.filter(x => x.pic).map(x => x.pic) }; b.html = opHtml({ ...b }, v.open); out.push(b); continue; }
      if (Cl.gave(r)) { const html = gaveHtml(r); out.push({ cls: 'cl', k, pics: r.sends.filter(isPic), sends: r.sends, art: r.art_?.l, html }); continue; }
      if (r.who === 'do') { out.push({ cls: 'op', k, html: loneHtml(r, v.open) }); continue; }
      const b = { cls: { you: 'me', mark: 'sys', files: 'fs' }[r.who] ?? 'cl', k: r.n, pics: r.files?.filter(isPic) ?? [] }; out.push(b);
      b.html = r.who === 'you' ? `<time>${[r.tag && esc(r.tag), r.at && hm(r.at)].filter(Boolean).join(' · ')}</time><p>${mine(r.text)}</p>` : r.who === 'mark' ? `${chip(r.bad ? 'fail' : 'stop')}<span>${esc(r.text)}</span>` : r.who === 'files' ? editedHtml(r.files, b.pics, 'f' + r.n, v.open.has('f' + r.n)) : (r.md_ ??= markdown(r.text, r.art_ = artOf()));
      if (b.cls === 'cl') b.art = r.art_?.l;
    }
    const playing = new Map([...u.querySelectorAll('video,audio')].filter(m => !m.paused).map(m => [m.file_?.path, m]));      // 正放着的：它在的那一段要是得重画，还用原来那个
    const keep = new Set(out.map(b => b.k)); for (const n of [...u.children]) if (!keep.has(n.k_)) n.remove();      // 按编号对：记满以后从头上删掉几条，只动最上面那段，你看着的不挪
    const had = new Map([...u.children].map(n => [n.k_, n])), eyeing = () => { const b = box.getBoundingClientRect(); return [...u.querySelectorAll('video')].some(m => { const a = m.getBoundingClientRect(); return !m.paused && a.bottom > b.top && a.top < b.bottom; }); }, grew = () => { if (v !== paper.log && v !== rep.log) return; if (!v.stay) { if (v.low && !eyeing()) box.scrollTop = box.scrollHeight; } else if (!v.mine) startAt(); };      // eyeing：正看着一段视频，来了新的也不把它推走
    out.forEach((b, i) => {
      let x = had.get(b.k); const at = u.children[i];
      if (x?.src_ !== b.html) {
        const n = el('div', b.cls, b.html); n.src_ = b.html; n.k_ = b.k; for (const q of n.querySelectorAll('[data-s]')) q.file = b.sends[+q.dataset.s]; if (b.art?.length) hang(n, b.art, grew); for (const q of n.querySelectorAll('[data-m]')) {
          const i = +q.dataset.m, f = b.sends[i], on = playing.get(f.path); playing.delete(f.path);
          q.append(on ?? clipOf(f, { small: !!q.closest('.mix'), then: grew, flat: () => { v.stale = true; }, gone: m => { const t = el('div', '', fileBar(f, i)).firstChild; t.file = { ...f, url: null }; m.closest('.mv')?.replaceWith(t); } }));      // 点它就打开所在位置；收起再打开，会再试一次
        }
        for (const q of n.querySelectorAll('[data-p]:not(.art)')) { q.pic = b.pics[+q.dataset.p]; const i = picOf(q.pic, 480, 360, b.sends && (() => { v.stale = true; })) ?? el('span'); if (q.classList.contains('any')) i.onload = grew; q.append(i); }
        x ? x.replaceWith(n) : u.insertBefore(n, at ?? null); x = n;
      }
      if (u.children[i] !== x) u.insertBefore(x, u.children[i] ?? null);      // 先后换了：挪过去，不另画一份
    });
    if (!u.firstChild) u.append(el('p', 'nil', zh`这里会记下你们说过的话，和她做过的每一步`));
    if (low && !eyeing()) box.scrollTop = box.scrollHeight; v.low = low; watchLogScroll(v, box);      // 话里的图晚一步才读出来，会把下面撑长：正停在最底下的（low），还得在最底下；从总结开头看起、你还没动过手的（mine），还从开头看起
  }
  // 记录里点得动的：折起来的那一行、图、代码块的"复制"。展开时点的那一行留在原地，下面的往下推：浏览器默认会反过来，把展开的顶到上面看不见的地方
  function logClick(v, b, e) {
    const a = b.dataset.a; if (a === 'code') copy(b.nextSibling.textContent); else if (a === 'pic') zoom(b.pic); else if (a === 'file') openFile(b.file, MAIN(b.file), rep.o?.onPreview); else if (a !== 'fold' || !v) return false;
    else { const k = b.dataset.k, box = v.roll(); if (!v.open.delete(k)) v.open.add(k); box.style.overflowAnchor = 'none'; drawLog(v, 'fold'); void box.offsetHeight; box.style.overflowAnchor = ''; if (!e.detail) v.u.querySelector(`[data-k="${k}"]`)?.focus(); } return true;
  }
  const logText = rows => Cl.blocks(rows).map(({ r, l }) => {
    const row = x => { const y = Cl.line(x); return `- ${y.v}${y.o ? ' ' + y.o : ''}${y.end ? zh`（${Cl.END[y.end]}）` : ''}`; }; if (l) return l.map(row).join('\n'); if (r.who === 'do') return r.kind === 'ask' ? (r.list ?? []).map(q => `- ${q.q}\n  ${q.a || Cl.ASK.miss}`).join('\n') : r.kind === 'wrap' ? `\n${r.text}` : `${r.cap ? `\n${r.cap}\n` : ''}${row(r)}`;
    return r.who === 'you' ? `\n${r.at ? zh`【你 ${hm(r.at)}】` : zh`【你】`}${r.text}\n` : r.who === 'files' ? [Cl.edited(r.files).title, ...r.files.map(f => `- ${[f.name, Cl.edited(r.files).tag(f), f.plus && `+${f.plus}`, f.minus && `−${f.minus}`].filter(Boolean).join(' ')}`)].join('\n') : `\n${r.text}\n`;
  }).join('\n').trim();

  // ---- 看图：缩略图和放大共用。本机画的，或者本机转好了送进来的；外站的地址不去请求 ----
  function picOf(p, w, h, gone) {                                // gone：读不出来时怎么办。没说的，就把它拿掉
    if (p?.draw) { const r = (p.w ?? 16) / (p.h ?? 9), a = Math.min(w, h * r), k = Math.min(devicePixelRatio || 1, 2), c = el('canvas'); c.width = a * k; c.height = a / r * k; c.style.width = a + 'px'; p.draw(c.getContext('2d'), c.width, c.height); return c; }
    if (p?.url && (/^(blob|data):/.test(p.url) || new URL(p.url, location.href).origin === location.origin)) { const i = el('img'); i.alt = ''; i.onerror = () => { p.url = null; const b = i.closest('button'); if (gone) gone(); else if (b) b.remove(); else i.replaceWith(el('span', 'nil', zh`这张图没打开`)); }; i.src = p.url; return i; } return null;      // 图后来被挪走、删掉了：不留一个破图标
  }
  // ---- 视频、音频：只先读开头（多长、多大），不自己响。big：点开放大看的，开了就放。gone：放不了时怎么办；then：知道了多大，位置撑开以后；flat：名字是视频，里头只有声音 ----
  function clipOf(f, { big, small, gone, then, flat } = {}) {
    const m = el(f.media), fit = () => { if (big || !f.vw) return; const r = f.vw / f.vh; m.style.aspectRatio = r; m.style.width = Math.min(f.vw / 15, small ? 21.33 : 32, (small ? 16 : 24) * r).toFixed(2) + 'em'; };
    Object.assign(m, { controls: true, preload: 'metadata', autoplay: !!big, title: f.name ?? '', disablePictureInPicture: true, disableRemotePlayback: true }); m.setAttribute('controlslist', 'nodownload'); m.setAttribute('aria-label', f.name ?? ''); fit();
    m.onloadedmetadata = () => {
      if (f.media === 'video' && !m.videoWidth) { f.media = 'audio'; return flat ? flat() : m.replaceWith(clipOf(f, { big, small, gone, then })); }
      if (!m.videoWidth || (f.vw === m.videoWidth && f.vh === m.videoHeight)) return; f.vw = m.videoWidth; f.vh = m.videoHeight; fit(); then?.(); };      // 见过一次就记住多大，下回重画先把位置留好
    m.onerror = () => { if (m.isConnected) gone?.(m); }; m.onmouseleave = m.onratechange = () => { if (document.activeElement === m) m.blur(); }; m.file_ = f; m.src = `${f.url}&v=${Date.now()}`; return m;      // 每次换个尾巴：她用同一个名字重新导出过，浏览器会拿记着的旧开头接上新内容，就放不了了
  }
  // 点过播放条，焦点会落进浏览器自带的那条里，它把按键全吞掉：Esc 收不了、P 遮不住、打的字也没了。所以一进去就请出来，点和拖不受影响。
  // 只有点最右边那三个点的缓一缓：一请，刚弹出来的"播放速度"就没了。等选好了、鼠标挪开了再请（见 clipOf）
  const isMedia = n => /^(VIDEO|AUDIO)$/.test(n?.tagName ?? ''); let ptr = null, touched = null; const letGo = () => { if (touched?.paused !== false) touched = null; }; addEventListener('pointermove', e => { ptr = e; }, true);
  root.addEventListener('focusin', e => {
    if (!isMedia(e.target)) return letGo(); const m = touched = e.target, b = m.getBoundingClientRect(), up = b.bottom - (ptr?.clientY ?? 0), dots = ptr && b.right - ptr.clientX < 50 && (m.tagName === 'AUDIO' || (up > 28 && up < 74)); if (!dots) m.blur();
  });
  // 焦点请出来了，原来归播放条的几个键这里补上：空格停和放，左右键退、进五秒。touched：刚点过、刚放起来的那一个；停着的时候你点了别处，就不归它了。正打着字的时候不算
  addEventListener('pointerdown', e => { if (!isMedia(e.target)) letGo(); }, true);
  const held = () => (touched?.isConnected && !touched.closest('.off') && !priv && (paper.on ? nPaper.contains(touched) : !rep.ink || !inkBox()?.value) ? touched : null);
  function clipKey(m, e) {
    const d = { ArrowLeft: -5, ArrowRight: 5 }[e.code]; if (!m || (!d && e.code !== 'Space')) return false; e.preventDefault();
    if (d) m.currentTime = Math.max(0, Math.min(m.duration || 0, m.currentTime + d)); else if (!e.repeat) m.paused ? m.play().catch(() => {}) : m.pause(); return true;
  }
  // 全屏看的时候视频不占记录里的位置，内容短了一截，滚动会被截回去。退出来等尺寸变完，再把它挪回眼前
  let full = null; document.addEventListener('fullscreenchange', () => {
    const m = document.fullscreenElement, was = full; full = m && root.contains(m) ? m : null; if (!was || full) return;
    const back = n => requestAnimationFrame(() => { if (n) return back(n - 1); let box = was.parentElement; while (box && box !== root && !(box.scrollHeight > box.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement; if (!box || box === root) return; const a = was.getBoundingClientRect(), b = box.getBoundingClientRect(); if (a.top < b.top || a.bottom > b.bottom) box.scrollTop += (a.top + a.bottom - b.top - b.bottom) / 2; }); back(3);
  });
  root.addEventListener('play', e => { touched = e.target; for (const m of root.querySelectorAll('video,audio')) if (m !== e.target) m.pause(); }, true);      // 同时只放一个
  // 遮挡开着：图和网页都不点开，先按 P 显示
  // 话里插着的图：地址由实时那边给（重演、示范里没有你电脑上的文件，只写名字）。dir：那份文档在哪个文件夹，里头写的相对路径从那儿算起
  const artOf = dir => ({ l: [], at: to => W.watch?.pic?.(to, dir) ?? null });
  // 照原来的大小摆，最宽到一行那么宽；一个字算 15 像素，和客户端配得上。读不出来的只留说明
  function hang(u, l, then) {
    for (const b of u.querySelectorAll('.art')) {
      const p = b.pic = l[+b.dataset.p], fit = () => { b.style.width = (p.w / 15).toFixed(2) + 'em'; b.style.aspectRatio = `${p.w}/${p.h}`; b.classList.add('ok'); }, lost = () => b.replaceWith(el('b', 'fl', esc(p.say))), i = picOf(p, 0, 0, lost); if (!i) { lost(); continue; }
      if (p.w) fit(); i.onload = () => { if (p.w === i.naturalWidth && p.h === i.naturalHeight) return; p.w = i.naturalWidth; p.h = i.naturalHeight; fit(); then?.(); }; b.append(i);      // 见过一次就记住多大，下回重画先把位置留好，你看着的地方不跳
    }
  }
  const veiled = () => priv && (toast({ safe: true, title: zh`遮挡开着`, text: zh`按 P 显示以后再点开看` }), true);
  function zoom(p) {
    if (veiled()) return; W.overlay?.(); const n = el('div', 'zm', `<div class="cp"><span>${pv(base(p?.name ?? ''))}</span>${btn('shut', zh`收起`, 'Esc')}</div>`), shut = () => { n.remove(); W.overlay = null; if (rep.on && rep.ink) inkBox().focus({ preventScroll: true }); };
    const clip = isClip(p) && clipOf(p, { big: true, gone: m => m.replaceWith(el('span', 'nil', zh`这个放不了`)) });
    n.prepend(clip || (picOf(p, innerWidth * 0.84, innerHeight * 0.78) ?? el('span', 'nil', zh`这张图没打开`))); n.onclick = e => { if (!/^(VIDEO|AUDIO)$/.test(e.target.tagName)) shut(); };      // 点在播放条上是拖它，点旁边才收
    root.append(n); W.overlay = shut; bus.emit('sound', 'choose');
  }

  // ---- 输出内容：东西立在她台上，界面只是一张跟着走的卡，说你正看着的那一件；全用键盘就能看完。五格摆不下、或者窗口太小，才翻出右边那张清单 ----
  // 文件一直在原地，"收下"只是"看过了"
  const goods = { on: false, list: false, i: -1, files: [] }, SLOT = 5, spots = () => Math.min(goods.files.length, SLOT), crated = i => !goods.list && goods.files.length > SLOT && i >= SLOT - 1;      // crated：第五格是小纸箱，剩下的都在里头
  const MAIN = f => (/^(script|folder)$/.test(kindOf(f)) || (W.watch && !isPic(f) && !isClip(f) && !W.watch.reads(f)) ? 'dir' : 'see'), seen1 = f => f.fresh === false, KE = () => (priv ? zh`空格` : 'E');
  const acts3 = f => { const k = kindOf(f), m = MAIN(f); return `${m === 'see' ? btn('see', ico('eye') + zh`预览`, KE(), 'hot') : ''}${btn('dir', ico('dir') + (k === 'folder' ? zh`打开文件夹` : zh`打开所在位置`), m === 'dir' ? KE() : 'F', m === 'dir' ? 'hot' : '')}${k === 'script' ? '' : btn('path', ico('copy') + zh`复制路径`, 'X')}`; };
  const about = f => `<div class="nm"><span>${pv(f.name)}</span>${seen1(f) ? '' : `<i role="img" aria-label="${zh`还没看过`}"></i>`}<em>${esc(sizeOf(f.size))}</em></div><div class="pa">${/[\\/]/.test(f.path ?? f.url ?? '') ? pv(shortPath(f.path ?? f.url)) : zh`就在项目文件夹里`}</div>`;
  function deliver(o, opts = {}) {
    if (goods.on) shutGoods({ closed: true }); if (devOpen) dev({ open: false });
    const files = o?.files ?? []; if (!files.length) return Promise.resolve({ empty: true });
    D.files = files; Object.assign(goods, { on: true, files, i: -1, at: W.ut, recap: o.recap, onPreview: opts.onPreview ?? o.onPreview, onPick: o.onPick }); setList(size === 's'); redraw(); return new Promise(res => { goods.res = res; });
  }
  function setList(v) {                                          // 台上那张卡 ⇄ 右边的清单
    goods.list = v; const first = goods.files.findIndex(f => !seen1(f)), i = goods.i < 0 ? Math.max(0, first) : goods.i; goods.i = -1;
    if (v) nGoods.innerHTML = `<i class="bg"></i><header class="pl"><i class="bg"></i><b>${zh`输出内容`}</b><span>${many(goods.files.length)}</span>${btn('shut', size === 's' ? zh`先放着` : zh`回到台上`, 'Esc')}</header>
      ${goods.recap ? `<p class="rc">${pv(plain(Array.isArray(goods.recap) ? goods.recap.join(EN ? ' ' : '') : goods.recap))}</p>` : ''}
      <ul>${goods.files.map((f, k) => `<li data-f="${k}"></li>`).join('')}</ul>
      <div class="end"><span>${D.early ? zh`更早写的没记着，去客户端里往上翻` : zh`她写的文档、递给你的文件；改了哪些代码看聊天记录`}</span>${btn('take', goods.files.every(seen1) ? zh`看好了` : zh`全部收下`, 'Enter', 'hot')}</div>`;
    show(nGoods, v); show(nTray, !v); if (v) goods.files.forEach((_, k) => row1(k)); choose(v ? i : Math.min(i, spots() - 1)); modes();
  }
  // D.early：小模组的账不全，更早写的没记着，那就只说最近几个
  const many = n => (D.early ? zh`最近 ${n} 个` : zh.of('数')`${n} 个`);
  const reveal = li => { const u = li?.parentNode; if (!u) return; const a = li.offsetTop - u.offsetTop, b = a + li.offsetHeight; if (a < u.scrollTop) u.scrollTop = a; else if (b > u.scrollTop + u.clientHeight) u.scrollTop = b - u.clientHeight; };      // 不用 scrollIntoView：它会把整层界面一起推歪
  const row1 = k => { const li = nGoods.querySelector(`[data-f="${k}"]`), f = goods.files[k]; if (li) li.innerHTML = `${fileIcon(f)}<div style="min-width:0">${about(f)}<div class="ac">${k === goods.i ? acts3(f) : ''}</div></div>`; };
  function drawCard() {
    const n = goods.files.length, i = goods.i, f = goods.files[i], box = crated(i), rest = goods.files.slice(SLOT - 1);
    nTray.innerHTML = `<i class="bg"></i><div class="who pl"><i class="bg"></i><span>${zh`输出内容`}</span></div><div class="steps">${n < 2 ? '' : Array.from({ length: spots() }, (_, k) => `<button type="button" class="pl ${k === i ? 'on' : ''}" data-f="${k}" aria-label="${crated(k) ? zh`没摆下的` : zh`第 ${k + 1} 个`}"${k === i ? ' aria-current="true"' : ''}><i class="bg"></i>${crated(k) ? `+${rest.length}` : k + 1}${(crated(k) ? rest.every(seen1) : seen1(goods.files[k])) ? '' : '<i class="new"></i>'}</button>`).join('')}</div>
      <div class="in">${box ? `<span class="ft">${ico('dir')}</span><div class="tx"><div class="nm"><span>${zh`另有 ${rest.length} 个，台上没摆下`}</span></div><div class="pa">${pv(rest.slice(0, 3).map(x => x.name).join(zh`、`) + (rest.length > 3 ? '…' : ''))}</div></div>` : `${fileIcon(f)}<div class="tx">${about(f)}</div>`}</div>
      <div class="ac">${box ? btn('all', zh`看全部`, KE(), 'hot') : acts3(f)}<span class="sp">${n > 1 && size === 'l' ? `<span class="kbd">A</span><span class="kbd">D</span>${zh`换一个`}` : ''}</span>${btn('shut', zh`先放着`, 'Esc')}${btn('take', goods.files.every(seen1) ? zh`看好了` : zh`全部收下`, 'Enter')}</div>`;
  }
  // 换一件：台上那件抬起来，跟前亮一道橙线
  function choose(i) {
    const n = goods.list ? goods.files.length : spots(); if (!goods.on || !n) return; i = clamp(i, 0, n - 1); if (i === goods.i) return; const was = goods.i; goods.i = i; goods.swing = 0; if (was >= 0) bus.emit('sound', 'pick');
    if (goods.list) { for (const k of [was, i]) if (k >= 0) row1(k); nGoods.querySelectorAll('[data-f]').forEach((li, k) => li.classList.toggle('on', k === i)); reveal(nGoods.querySelector('li.on')); } else drawCard();
    goods.onPick?.(goods.list && goods.files.length > SLOT ? Math.min(i, SLOT - 1) : i);
  }
  function shutGoods(v) { goods.on = false; goods.i = -1; show(nGoods, false); show(nTray, false); show(nStem, false); modes(); goods.onPick?.(-1); const res = goods.res; goods.res = null; res?.(v); if (v.taken) bus.emit('deliver:take', goods.files); }
  function use(a, i = goods.i) {
    if (crated(i)) return setList(true); const f = goods.files[i]; if (!f) return; a ??= MAIN(f); if (a === 'path' && kindOf(f) === 'script') return; if (i !== goods.i) choose(i); if (a === 'see' && veiled()) return;
    if (!seen1(f)) { f.fresh = false; goods.list ? row1(i) : drawCard(); } openFile(f, a, goods.onPreview);
  }
  let opening = 0;
  function openFile(f, a, view) {
    const k = kindOf(f), my = ++opening, at = () => rep.res ?? goods.res ?? paper.log, from = at(); if (a === 'see' && veiled()) return; bus.emit('sound', 'choose');      // at：从哪个窗口点的。等文件读回来，那个窗口已经收了，就不翻开
    if (W.watch && (a !== 'see' || !(isPic(f) || isClip(f)))) return W.watch[a](f, () => my === opening && !inBox() && !!from && from === at());
    if (a === 'see') { if (isPic(f) || isClip(f)) zoom(f); else if (view && f.text) view(f); else toast({ safe: true, title: zh`真做的时候会在这里看内容`, text: zh`${KIND[k]}，只看不运行` }); }
    if (a === 'dir') toast({ safe: true, title: zh`真做的时候会打开资源管理器`, text: zh`并选中这个文件，不替你运行它` });
    if (a === 'path') toast({ safe: true, title: zh`真做的时候会复制完整路径`, text: zh`草图里的文件是演示用的` });
  }
  const leaveGoods = () => (goods.list && size !== 's' ? setList(false) : shutGoods({ closed: true }));      // 从清单里先退回台上，再退一步才是走开
  nGoods.onclick = nTray.onclick = e => {
    const a = e.target.closest('[data-a]')?.dataset.a, at = e.target.closest('[data-f]'), i = at ? +at.dataset.f : goods.i; if (a === 'shut') return leaveGoods(); if (a === 'take') return shutGoods({ taken: true }); if (!a) return at && choose(i); a === 'all' ? setList(true) : use(a, i);
  };
  nGoods.onpointerover = e => { const li = e.pointerType === 'mouse' && e.target.closest('li'); if (li && (e.movementX || e.movementY)) choose(+li.dataset.f); };      // 鼠标真的动了才算，清单自己滚过去的不算
  // 键盘：A D 换一件，E 看，回车全部收下。收下只认回车：E 是开东西用的，多按一下不该没看就全收了
  function goodsKey(e) {
    const c = e.code, digit = /^(?:Digit|Numpad)([1-9])$/.exec(c)?.[1], native = document.activeElement?.closest?.('#ui button') && /^(Enter|Space)$/.test(c), back = /^(ArrowDown|KeyS)$/.test(c), young = W.ut - goods.at < GUARD;
    if (c === 'Escape' || (back && !goods.list)) { if (!e.repeat && !(young && back)) leaveGoods(); return true; } if (native) return true;
    if (c.endsWith('Enter')) { if (!young && !e.repeat) shutGoods({ taken: true }); return true; }
    const d = /^(ArrowLeft|KeyA|ArrowUp|KeyW)$/.test(c) ? -1 : /^(ArrowRight|KeyD)$/.test(c) || back ? 1 : 0; if (d) { e.preventDefault(); if (goods.list || !/^(ArrowUp|KeyW)$/.test(c)) choose(goods.i + d); return true; }
    if (digit) { choose(+digit - 1); return true; } if (e.repeat) return OK.has(c); if (c === 'KeyF') { use('dir'); return true; } if (c === 'KeyX') { use('path'); return true; }
    if (OK.has(c)) { e.preventDefault(); if (W.ut - goods.at > 0.25) use(); return true; } return MOVE.test(c) || c === 'KeyC';
  }
  // 点的是台上哪一件：按它从脚到顶在画面里占的地方算，两边放宽一点
  const px = v => { v.project(W.camera); return [(v.x + 1) / 2 * innerWidth, (1 - v.y) / 2 * innerHeight]; };
  function onTable(e) {
    let best = -1, low = 1e9; const R = W.mods.room; if (!e || !R?.markOf) return best; W.camera.updateMatrixWorld();
    for (let i = 0; i < spots(); i++) { const [x0, y0] = px(R.markOf(i, _t)), [x1, y1] = px(R.topOf(i, _t)), dx = Math.abs(e.clientX - (x0 + x1) / 2); if (dx < Math.max(56 * unit, (y0 - y1) * 0.75) && dx < low && e.clientY > y1 - 36 * unit && e.clientY < y0 + 36 * unit) { low = dx; best = i; } } return best;
  }
  // 滚轮：看长的东西时，指针在哪儿都能滚；看输出内容时换一件，答题时上下挑
  let wheelAt = 0; addEventListener('wheel', e => {
    if (W.overlay || menu.on || !e.deltaY) return; const long = paper.on ? nPaper.lastChild : rep.on ? repBody() : null; if (long) { if (rep.log && !paper.on) rep.log.mine = true; let n = e.target; while (n && n !== root && !(n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY))) n = n.parentElement; if (!n || n === root) long.scrollTop += e.deltaY; return; }
    const ask = cur?.kind === 'ask' && !cur.A.edit && !cur.A.shut && ![nOpts, nTxt, nPre].some(n => n.contains(e.target)), d = Math.sign(e.deltaY); if (!(goods.on || ask) || nGoods.contains(e.target) || Math.abs(e.deltaY) < 4 || performance.now() - wheelAt < 90) return;
    wheelAt = performance.now(); goods.on ? choose(goods.i + d) : stepOpt(d);
  }, { passive: true });
  // 从卡片牵一根线到台上那件跟前：看的是哪件，一眼就对得上
  const _t = W.camera.position.clone();
  function runTray() {
    const p = goods.on && !goods.list && !W.overlay ? W.mods.room?.markOf?.(goods.i, _t) : null; if (!p) return show(nStem, false); W.camera.updateMatrixWorld(); p.project(W.camera);
    const x = (p.x + 1) / 2 * innerWidth, y = (1 - p.y) / 2 * innerHeight, b = boxOf(nTray), tx = clamp(x, b.x0 + 110 * unit, b.x1 - 110 * unit), dx = tx - x, dy = b.y0 + 8 * unit - y, ok = p.z < 1 && dy > 12 * unit; show(nStem, ok); if (!ok) return;
    nStem.style.width = Math.hypot(dx, dy) + 'px'; nStem.style.transform = `translate(${x}px,${y}px) rotate(${Math.atan2(dy, dx)}rad)`;
  }

  // ---- 跟她说话的窗口：走到她跟前按 E。上面是聊天记录，下面接着说；她的脸留在画面左边 ----
  // 刚做完一轮的（o.sum），从那份总结看起，往上翻是过程；别的时候停在最新那一句，光标已经在框里。
  // 打字的框就开在这个窗口底下，不另开一个。关掉以后随时能再打开，没说完的字也替你留着
  // Edge 替输入法另外记着一份框里的字和光标。焦点一离开框，它只挪自己记的光标，不管那份字对不对；再进来的时候，字和光标要是都和上回一样，它就当没变过，错的那份一直留着，输入法往里一插字，整个窗口就崩了（2026-12-26 用语音输入崩过一次）。
  // 所以进到一个里头有字的框，末尾先多放一个空格，过两帧再拿掉，它就会重新对一遍。新开的框都这么做；点到别处又点回来、切走窗口又回来的，这当中打过字才做（fresh）：做了一次，之前打的字就不能用 Ctrl+Z 撤了
  let picking = false; for (const k of ['compositionstart', 'compositionend', 'input']) root.addEventListener(k, e => { if (k !== 'input') picking = k === 'compositionstart'; e.target.fresh = true; });      // picking：正在选字，这时候框里的字不能动
  function nudge(ta) {
    const text = ta.value, n = text.length; picking = ta.fresh = false; if (!n) return; ta.setRangeText(' ', n, n, 'preserve');
    requestAnimationFrame(() => requestAnimationFrame(() => { const v = ta.value, k = v.startsWith(`${text} `) ? n : v.endsWith(' ') ? v.length - 1 : -1; if (!picking && k >= 0) ta.setRangeText('', k, k + 1, 'preserve'); }));      // 这两帧里要是又打了字，空格可能在中间，也可能还在末尾
  }
  function fillBox(ta, text) { ta.value = text; ta.focus({ preventScroll: true }); ta.setSelectionRange(text.length, text.length); nudge(ta); }
  root.addEventListener('focusin', e => { if (e.target.fresh && e.target.tagName === 'TEXTAREA') nudge(e.target); });
  const rep = { on: false, ink: false, files: [], two: [] }, repBody = () => nRep.querySelector(size === 's' ? '.two' : '.md'), inkBox = () => nRep.querySelector('textarea');
  const repRow = (f, i) => { const k = kindOf(f); return `<li data-f="${i}">${isPic(f) ? picBtn(f, i) : fileIcon(f)}<div class="tx"><div class="nm"><span>${pv(f.name)}</span>${seen1(f) ? '' : `<i role="img" aria-label="${zh`还没看过`}"></i>`}</div><small>${[KIND[k], sizeOf(f.size)].filter(Boolean).map(esc).join(' · ')}</small></div><div class="ac">${MAIN(f) === 'see' ? btn('see', zh`预览`, '') : ''}${btn('dir', k === 'folder' ? zh`打开文件夹` : zh`打开所在位置`, '')}${k === 'script' ? '' : btn('path', zh`复制路径`, '')}</div></li>`; };
  async function talk(o = {}) {
    makeWay(); while (cur) await cur.done; if (devOpen) dev({ open: false }); const files = o.files ?? [];
    Object.assign(rep, { on: true, at: W.ut, o, files, two: [], nk: null, end: false, ink: false, text: o.text ?? '' }); nRep.className = `rep pl${o.sum ? ' sum' : ''}`;
    nRep.innerHTML = `<i class="bg"></i><div class="who pl"><i class="bg"></i><span>${o.sum || W.watch?.deaf ? esc(W.agentName()) : zh`跟 ${esc(W.agentName())} 说`}</span></div><div class="two"><div class="md log" tabindex="0"></div></div>
      <div class="nx"></div><div class="ink"></div><div class="ft"></div>`;
    repSide();
    // 小窗口里换成外面那层滚，两层都听着
    for (const q of nRep.querySelectorAll('.two, .md')) q.addEventListener('scroll', repEnd); rep.log = logView(nRep.querySelector('.log'), o.rows ?? [], { roll: repBody, stay: !!o.sum });
    modes(); drawLog(rep.log, 'open'); repFoot(); rep.end = false; startAt(); !o.sum || rep.text ? ink() : rep.log.u.focus({ preventScroll: true }); return new Promise(res => { rep.res = res; });
  }
  // 右边那一栏：输出内容。窗口开着的时候她又写成一个，当场添上
  function repSide() {
    const was = rep.files, l = rep.files = rep.o.goods?.() ?? was, u = rep.log && repBody(), low = u && nearEnd(u), old = nRep.querySelector('aside'), top = old?.lastChild.scrollTop ?? 0;
    const btn1 = old?.contains(document.activeElement) && document.activeElement, on = was?.[btn1 && btn1.closest('[data-f]')?.dataset.f]?.path, tall = old?.lastChild.scrollHeight ?? 0; old?.remove(); nRep.classList.toggle('solo', !l.length); if (!l.length) return;      // 你正停在哪个文件的哪个按钮上，添完还停在那儿；往下翻着的，看着的那几个不挪
    const n = el('aside', '', `<h3>${zh`输出内容`}<em>${many(l.length)}</em></h3>${vow()}<ul>${l.map(repRow).join('')}</ul>`); nRep.querySelector('.two').append(n); for (const q of n.querySelectorAll('[data-p]')) { q.pic = l[+q.dataset.p]; q.append(picOf(q.pic, 240, 160) ?? el('span')); } n.lastChild.scrollTop = top && top + n.lastChild.scrollHeight - tall; if (low) u.scrollTop = u.scrollHeight;
    if (on) n.querySelector(`[data-f="${l.findIndex(f => f.path === on)}"] [data-a="${btn1.dataset.a}"]`)?.focus({ preventScroll: true });
  }
  // 从哪儿看起：这一轮的总结。它上头露着一行操作，一眼就知道往上是过程
  function startAt() { const u = repBody(), l = [...rep.log.u.children], i = rep.o.sum ? l.findIndex(n => n.k_ === rep.o.from) : -1, a = l[i - 1]?.className === 'op' ? l[i - 1] : l[i]; u.scrollTop = a ? a.offsetTop - u.offsetTop : u.scrollHeight; repEnd(); }
  // 开始打字：框从窗口底下长出来，上面照样能翻。more：点了"下一步"，先填进框里；已经写了别的就另起一行，不冲掉
  function ink(more) {
    if (W.watch?.deaf) return rep.log.u.focus({ preventScroll: true }); const u = repBody(), low = nearEnd(u), first = !rep.ink; if (first) { rep.ink = true; nRep.querySelector('.ink').innerHTML = `<textarea class="pv" ${MINE} rows="2" maxlength="20000" aria-label="${zh`跟 ${esc(W.agentName())} 说`}"></textarea>`; inkBox().value = rep.text; inkBox().oninput = grow; modes(); repFoot(); }
    const ta = inkBox(), had = ta.value.trim(); if (more) { ta.value = !had || had === rep.fill || rep.two.includes(had) ? more : `${ta.value.trimEnd()}\n${more}`; rep.fill = more; } grow(); if (low) u.scrollTop = u.scrollHeight;
    if (first) fillBox(ta, ta.value); else { ta.focus({ preventScroll: true }); ta.setSelectionRange(ta.value.length, ta.value.length); } ta.scrollTop = ta.scrollHeight;
  }
  function grow() { const ta = inkBox(); if (!ta) return; const u = repBody(), low = nearEnd(u); ta.style.height = 'auto'; ta.style.height = clamp(ta.scrollHeight + 6 * unit, 0, innerHeight * 0.3) + 'px'; if (low) u.scrollTop = u.scrollHeight; }      // 写长了，框跟着长高
  function sendTalk() { const ta = inkBox(), t = ta?.value.trim(); if (!t) { nope(ta); ta?.focus(); return; } shutRep({ text: t }); }
  // 先不说：看着总结开始打字的，只把框收起来，接着看；专门来说话的，整个收起
  function leaveTalk() { if (!rep.o.sum) return shutRep(); const ta = inkBox(); rep.text = ta.value; rep.ink = false; ta.blur(); nRep.querySelector('.ink').innerHTML = ''; modes(); repFoot(); rep.log.u.focus({ preventScroll: true }); }
  // 她最后问你的那句，和两个现成的回答。窗口开着的时候她又做完一轮，跟着换
  const nextNow = () => { const { ask, actions } = rep.o.next?.() ?? rep.o, two = (actions ?? []).slice(0, 2).map(x => x.label ?? x); return { ask, two, k: [W.watch?.deaf ? 0 : 1, ask, ...two].join('\n') }; };
  function repNext() {
    const { ask = '', two, k } = nextNow(); if (k === rep.nk) return; rep.nk = k; rep.two = two;
    nRep.querySelector('.nx').innerHTML = two.length ? `<span>${pv(ask)}</span>${W.watch?.deaf ? '' : two.map((x, i) => btn('fill', pv(x), i + 1, '', `data-i="${i}"`)).join('')}` : '';
  }
  function repFoot() {
    const b = rep.busy = !!rep.o.busy?.(), ta = inkBox(), u = repBody(), low = nearEnd(u); rep.note = rep.o.note?.() ?? ''; repNext(); show(nRep.querySelector('.nx'), rep.two.length > 0 && !b); if (low) u.scrollTop = u.scrollHeight; if (ta) ta.placeholder = b ? zh`想插一句什么？` : zh`想让她做什么？`;
    nRep.lastChild.innerHTML = `<span class="nt"></span>${rep.ink ? btn('leave', zh`先不说`, 'Esc') + btn('tell', b ? zh`插一句` : zh`说给她`, 'Enter', 'hot') : (W.watch?.deaf ? '' : btn('reply', ico('pen') + (b ? zh`插一句` : zh`跟她说`), 'Enter')) + btn('shut', zh`知道了`, KE(), 'hot')}`; repEnd();
  }
  // 左下角那句话，顺便记着看到底了没有
  function repEnd() {
    const u = repBody(), more = u.scrollHeight - u.clientHeight - u.scrollTop > 12 * unit, n = nRep.querySelector('.nt'), way = (i, t) => `<span class="next">${ico(i)}</span>${t}`; if (!more && !u.querySelector('.art:not(.ok)')) rep.end = true; if (!n) return;
    const h = (W.tape && !rep.ink ? zh`看完会自己往下放，按空格能停住` : W.watch?.deaf && more ? '' : rep.note) || (rep.ink ? (rep.busy ? (size === 's' ? zh`她手上的活不会停` : zh`她手上的活不会停，这一步做完就会看到`) : size === 'l' ? zh`Enter 说出去，Shift+Enter 换行` : '') : more ? way('next', zh`往下滚，还有`) : u.scrollTop > 40 * unit ? way('up', zh`往上滚，看过程`) : ''); if (n.src_ !== h) { n.src_ = h; n.innerHTML = h; }
  }
  function shutRep(v = {}) { if (!rep.on) return; const ta = inkBox(), draft = (ta ? ta.value : rep.text).trim(); ta?.blur(); if (nRep.querySelector('aside')?.offsetWidth) v = { files: rep.files, ...v }; rep.on = rep.ink = false; rep.log = null; show(nRep, false); root.classList.remove('peek'); modes(); const res = rep.res; rep.res = null; res?.({ end: rep.end, draft, ...v }); }
  nRep.addEventListener('pointerdown', () => { if (rep.log) rep.log.mine = true; }, true);
  nRep.onclick = e => {
    const b = e.target.closest('[data-a]'), a = b?.dataset.a, at = e.target.closest('[data-f]'); if (paper.on && !at) return shutPaper(); if (!a || logClick(rep.log, b, e)) return;      // 上面盖着一张纸：点到纸外面就先收纸。旁边另一份文件的按钮照样点得到
    if (a === 'shut') shutRep(); else if (a === 'reply') ink(); else if (a === 'fill') ink(rep.two[+b.dataset.i]); else if (a === 'leave') leaveTalk(); else if (a === 'tell') sendTalk(); else if (at) openFile(rep.files[+at.dataset.f], a, rep.o.onPreview);
  };
  // ---- 通知：做完和消息自己走，失败要等你看过 ----
  const toasts = [];
  function toast(o) {
    if (typeof o === 'string') o = { title: o }; const lv = MARK[stateOf(o.level)] && o.level ? stateOf(o.level) : 'info';
    const same = toasts.find(t => t.title === o.title && (!o.mine || t.text === o.text)), say1 = o.safe ? esc : pv, say2 = o.safe === true ? esc : pv;   // 外面传来的字可能带文件名，遮挡时一起遮；safe 是界面自己的话，safe: 'title' 是只有标题算
    if (same) drop(same, true); if (o.tip && busy()) return; if (o.over) { const x = toasts.find(t => t.title === o.over); if (x) drop(x, true); }      // over：这条一出，前面那句就过时了
    const n = el('button', `toa pl ${lv}`, `<i class="bg"></i>${chip(lv)}<span class="tx"><b>${say1(o.title)}</b>${o.text ? `<small>${say2(o.text)}</small>` : ''}</span>${o.button ? `<span class="kbd">${esc(o.button)}</span>` : o.key ? `<span class="kbd">${esc(o.key)}</span>` : ''}`); n.type = 'button';
    const keep = o.keep || lv === 'fail', t = { n, title: o.title, text: o.text, tip: o.tip, at: W.t, see: o.see ?? 0, end: keep ? Infinity : W.t + (o.sec ?? 4.5), mine: o.mine, fail: lv === 'fail' && !o.keep }; n.onclick = () => { if ((o.act ?? o.onClick)?.() !== false) drop(t); };      // act 回 false：没办成，先留着
    toasts.push(t); nTos.append(n); while (toasts.length > 3) { const x = toasts.slice(0, -1).find(t => !t.mine); if (!x) break; drop(x, true); } if (cur) cover();      // mine：里头是你自己写的字。后来的不顶掉它，换会话也不清
  }
  function drop(t, now) { const i = toasts.indexOf(t); if (i < 0) return; toasts.splice(i, 1); if (now || W.reduce) t.n.remove(); else { t.n.classList.add('gone'); tween(0.22, () => {}).then(() => t.n.remove()); } }

  // ---- 回来卡：任意键收掉，Enter 或按钮是去处理 ----
  const bk = { on: false };
  const BACK = { wait: zh`等待回答`, fail: zh`出错停止`, stop: zh`已停止`, done: zh`已完成`, busy: zh`进行中`, out: zh`体力用完`, lost: zh`连接断开` };
  function back(o) {
    if (bk.on) shutBack(false); if (!o) return Promise.resolve({ go: false });
    const k = BACK[stateOf(o.state)] ? stateOf(o.state) : Object.keys(BACK).find(x => BACK[x] === o.state) ?? 'lost'; bk.on = true; bk.at = W.ut;
    const more = [].concat(o.text ?? []).map(t => `<span class="pv">${esc(t)}</span>`).join('<br>');
    nBk.innerHTML = `<i class="bg"></i><div class="in"><span class="big pl ${k}"><i class="bg"></i>${ico(MARK[k][0])}</span><h2>${o.title ? esc(o.title) : BACK[o.state] || stateOf(o.state) !== 'idle' ? BACK[k] : esc(o.state)}</h2><p>${more}</p>${btn('go', esc(o.button ?? zh`看看`), 'Enter', 'hot')}</div>`;
    show(nBk, true); return new Promise(res => { bk.res = res; });
  }
  function shutBack(go) { if (!bk.on) return; bk.on = false; show(nBk, false); bk.res?.({ go }); }
  nBk.onclick = e => { if (W.ut - bk.at >= GUARD) shutBack(!!e.target.closest('[data-a=go]')); };

  // ---- 总览：按住 Tab，点一下 Tab 就钉住 ----
  const ov = { on: false, pin: false, at: 0, open: new Map() }, LATELY = 20;       // open：后台任务里哪几条你点开了、收起了；LATELY：已完成的只列最近这么多条，更早的去客户端看
  function overview(o) { if (o) { const { ctx, tidyAt, title, meter: m, todos, ...rest } = o, was = JSON.stringify([D.todos, D.prior]); Object.assign(D, rest); if (o.sessions) { phone.syncDemo(o.sessions); conference.syncDemo(o.sessions); } if (todos) { D.todos = todos; if (paper.todo && was !== JSON.stringify([todos, D.prior])) { if (!todos.length) paper.l = paper.l.map(t => (atIt(t) ? { ...t, status: 'held' } : t)); drawTodo(); } } if (m) meter(m); if (ctx !== undefined || title || tidyAt !== undefined) session({ ...(ctx !== undefined && { ctx }), ...(title && { title }), ...(tidyAt !== undefined && { tidyAt }) }); } redraw(); }
  function setOver(on, pin = false) { const anew = on && !ov.on; ov.on = on; ov.pin = pin; if (on && pin) W.mods.player?.halt?.(); if (on && devOpen) dev({ open: false }); if (anew) ov.past = false; if (on) { ov.at = W.ut; drawOver(); } show(nOv, on); if (anew) nOv.querySelector('.tks')?.scrollTo(0, 0); nOv.style.pointerEvents = pin ? 'auto' : ''; root.classList.toggle('over', on); }
  const redraw = () => { if (ov.on) drawOver(); };
  const todo8 = (a, n) => { const i = a.findIndex(atIt), j = i >= 0 ? i : a.findIndex(t => stateOf(t.status) !== 'done'), k = clamp((j < 0 ? a.length : j) - 2, 0, Math.max(0, a.length - n)); return a.slice(k, k + n); };      // 列不下时围着正在做的那条列
  // 中间一列：后台任务，照客户端那一栏来，分"运行中"和"已完成"两组，刚结束的在最上面。一条一张小卡：后台命令点开是输出，小助手点开是任务和结果，工作流按步骤分组，见下面的 flow
  // 右边：做完的只写用时，没做成的写"失败"，停掉的写"已停止"。抓不到内容的就没有箭头，点不开。客户端那个停止按钮这里不放：这边只看，不替你动那边
  // 客户端的后台任务、输出内容是从它自己的内存里现算的，那份单子小模组拿不到：平时对得上，保证不了百分百。示范没有客户端可比，不写
  const vow = () => (W.watch || W.tape ? `<small class="vow">${zh`不保证和客户端显示相同`}</small>` : '');
  const wan = n => (n >= 1e4 ? zh`${+(n / 1e4).toFixed(1)}万` : `${Math.round(n)}`), openAt = (k, first) => ov.open.get(k) ?? !!first;
  function duties() {
    const ln = (k, t, say = pv) => (t ? `<div class="ln"><small>${k}</small><span>${say(t)}</span></div>` : ''), word = x => (stateOf(x.state) === 'busy' ? zh`运行中` : MARK[stateOf(x.state)][1]), busyOne = x => stateOf(x.state) === 'busy', spin = x => (busyOne(x) ? ico('ring', 'spin') : ''), took = x => (/^(busy|done)$/.test(stateOf(x.state)) ? lasted(x.sec) : word(x));
    const bar = (cls, k, on, name, right, lead = '', tail = '') => `<${k ? `button type="button" data-fold="${esc(k)}" aria-expanded="${on}"` : 'div'} class="${cls}">${lead}<span class="w"><span>${pv(name)}</span>${k ? ico('right') : ''}</span>${right}${tail}</${k ? 'button' : 'div'}>`;
    const told = x => ln(zh`任务`, x.what !== x.name && x.what) + ln(busyOne(x) ? zh.of('在做')`当前` : zh`结果`, x.text), out = x => [x.cmd && `$ ${x.cmd}`, x.tail].filter(Boolean).join('\n');
    // 工作流照客户端，跑着和收了是两个样子。跑着：一行说明、一行数目，每一步一排小方块，点开是一行一个智能体，在跑的只写"运行中"；还没轮到的几步合成一行"接下来"。收了：每一步是一张带用量、用时的表
    // 智能体点不开。做完的前面打勾；没做成的写"失败"，停掉的写"已停止"，前面都空着，不打叉。每一步都先收着，点了才展开，和客户端一样
    const TALLY = { busy: [n => zh`${n} 个智能体正在运行`], fail: [n => zh`${n} 个智能体失败`, n => zh`${n} 个失败`], done: [n => zh`${n} 个智能体已完成`, n => zh`${n} 个已完成`], stop: [n => zh`${n} 个智能体已停止`, n => zh`${n} 个已停止`] }, no = s => `<span class="bad">${s}</span>`, r = s => `<span class="r">${s}</span>`;
    const flow = x => {
      const run = busyOne(x), kind = a => { const k = stateOf(a.state); return k !== 'busy' || run ? k : x.state === 'done' ? 'idle' : 'stop'; }, are = (l, k) => l.filter(a => kind(a) === k);      // 工作流都收了，还没回话的：停掉的算停了，做完的不知道用了多久，就空着
      const all = [...x.steps.flatMap(s => s.list), ...(x.come ?? [])], tok = all.reduce((n, a) => n + (a.tok ?? 0), 0), named = x.steps.filter(s => !s.rest), next = run ? named.slice(named.findLastIndex(s => s.list.length) + 1) : [];
      const count = Object.keys(TALLY).map(k => [k, are(all, k).length]).filter(([, n]) => n).map(([k, n], i) => (k === 'fail' ? no : esc)(TALLY[k][i ? 1 : 0](n))).join(' · ');
      const mate = (a, s) => { const k = kind(a), cut = run && !s.rest && a.name.toLowerCase().startsWith(`${s.name}:`.toLowerCase()) && a.name.slice(s.name.length + 1).trim(), end = k === 'done' ? lasted(a.sec) : k === 'idle' ? '' : word({ state: k }); return bar('ag', '', false, cut || a.name, (run ? '' : r(a.tok ? wan(a.tok) : '')) + r(k === 'fail' ? no(end) : end), `<span class="m">${k === 'done' ? ico('check') : ''}</span>`); };      // 名字前面又写了一遍步骤的，去掉那一截
      const step = s => {
        const n = s.list.length; if (!n) return run ? '' : `<div class="ph">${bar('p', '', false, s.name, r(zh`未运行`))}</div>`;
        const id = `${x.id}/${s.rest ? '' : s.name}`, busy = are(s.list, 'busy').length, bad = are(s.list, 'fail'), ok = are(s.list, 'done').length, on = openAt(id), few = s.list.filter((a, j) => j < 10 || (kind(a) === 'fail' && bad.indexOf(a) < 30)), more = run && on ? n - few.length : 0, hid = run && !on ? bad.length - 3 : 0, whole = more > 0 && openAt(`${id}/+`);
        const list = !run ? (on ? s.list : []) : !on ? bad.slice(0, 3) : whole ? s.list : few;      // 收着的时候，没做成的也露出来几个
        const dots = run && (busy || on) ? `<span class="dt" aria-hidden="true">${s.list.map(a => `<i class="${kind(a)}"></i>`).join('')}${ok + are(s.list, 'stop').length < n ? '<i class="more"></i>' : ''}</span>` : '';
        return `<div class="ph">${bar('p', id, on, s.name, r(`${run && bad.length ? `${no(zh`${bad.length} 个失败`)} · ` : ''}${ok}/${n}`), '', dots)}${list.length ? `<div class="tb${run ? ' now' : ''}">${run ? '' : `<div class="ag hd"><span class="m"></span><span class="w">${zh.of('列')`智能体`}</span>${r(zh.of('列')`Token`)}${r(zh.of('列')`用时`)}</div>`}${list.map(a => mate(a, s)).join('')}${hid > 0 ? `<div class="ag"><span class="m"></span><span class="w">${zh`还有 ${hid} 个失败`}</span></div>` : ''}${more > 0 ? `<button type="button" class="ag all" data-fold="${esc(id)}/+" aria-expanded="${whole}"><span class="m"></span><span class="w">${whole ? zh.of('单子')`收起` : zh`再显示 ${more} 个`}</span></button>` : ''}</div>` : ''}</div>`;
      };
      const why = `${x.id}/?`, wide = openAt(why), top = run ? `${x.what && x.what !== x.name ? `<button type="button" class="s wh" data-fold="${esc(why)}" aria-expanded="${wide}">${pv(x.what)}</button>` : ''}<div class="s">${count || zh`正在启动…`}</div>` : `<div class="s">${[x.state !== 'done' && (stateOf(x.state) === 'fail' ? no : esc)(word(x)), all.length > 0 && zh`${all.length} 个智能体`, are(all, 'fail').length > 0 && no(zh`${are(all, 'fail').length} 个失败`), tok > 0 && zh`${wan(tok)} 个 token`].filter(Boolean).join(' · ')}</div>`;
      return `${bar('h', '', false, x.name, r(lasted(x.sec) + spin(x)))}${top}${x.steps.map(step).join('')}${next.length ? `<div class="ph up">${zh`接下来：${next.map(s => pv(s.name)).join(zh`、`)}`}</div>` : ''}`;
    };
    const card = x => {
      const k = stateOf(x.state), box = s => `<div class="tk ${k}" data-k="${esc(x.id)}">${s}</div>`;
      if (!x.steps) { const o = x.kind === 'cmd' ? out(x) : '', b = o ? `<pre><span class="pv">${esc(o)}</span></pre>` : x.kind === 'cmd' ? '' : told(x) + ln(zh.of('列')`Token`, x.tok && wan(x.tok), esc), on = !!b && openAt(x.id); return box(bar('h', b && x.id, on, x.name || x.cmd || zh`没有名字`, `<span class="r">${took(x)}${spin(x)}</span>`) + (on ? `<div class="b">${b}</div>` : '')); }
      return box(flow(x));
    };
    // 照客户端：在跑的先开的在上，做完的刚完的在上。有东西在跑时"已完成"先收着；已经展开的不自己收回去，免得正看着就合上了
    const now = D.tasks.filter(busyOne).sort((a, b) => a.at - b.at), past = D.tasks.filter(x => !busyOne(x)).sort((a, b) => b.over - a.over), on = openAt('#past', ov.past ||= !now.length);
    return `<div class="in"><h3>${zh`后台任务`}${vow()}</h3>${D.tasks.length ? `<div class="tks">${now.length ? `<div class="gp" data-k="#now">${zh`运行中 ${now.length}`}</div>${now.map(card).join('')}` : ''}${past.length ? `<button type="button" class="gp" data-k="#past" data-fold="#past" aria-expanded="${on}">${zh`已完成 ${past.length}`}${ico('right')}</button>${on ? past.slice(0, LATELY).map(card).join('') + (past.length > LATELY ? `<div class="nil" data-k="#old">${zh`更早的 ${past.length - LATELY} 条，去客户端看`}</div>` : '') : ''}` : ''}</div>` : `<div class="nil">${zh`没有后台任务`}</div>`}</div>`;
  }
  function drawOver() {
    const s = D.ses, m = D.meter, f = m.five, w = m.week, nd = D.todos.filter(t => stateOf(t.status) === 'done').length;
    const row = (st, t, small, r, cls = '') => `<div class="rw ${cls}">${chip(st)}<span class="w">${pv(t)}${small ? `<small>${pv(small)}</small>` : ''}</span>${r ? `<span class="r">${esc(r)}</span>` : ''}</div>`;
    const sec = (h, em, body, nil) => `<div class="sec"><h3>${h}${em ? `<em>${em}</em>` : ''}</h3>${body || `<div class="nil">${nil}</div>`}</div>`;
    const cap = (a, n, fn) => a.slice(0, n).map(fn).join('') + (a.length > n ? `<div class="nil">${zh`还有 ${a.length - n} 条`}</div>` : '');
    // 牌子多高是定死的（和 ui.css 里 .ov .sh 的 height 是同一个数），每次打开都一样。两边能列几行照它算：窗口高就多列几行，矮就少列几行
    const big = size === 'l', room = Math.min(1240, innerHeight / unit - 120) - (big ? 162 : 118), all = D.sessions.length, free = room - 196 - (D.todos.length ? Math.min(D.todos.length, 7) * 55 : 45);
    // 会话先占：给待办留出六行（不到六条就按条数），剩下的地方能列几个会话就列几个，最少也列这么多。名字长的占两行；这样列不全，就都只写一行，点开"看全部"再写全
    const least = big ? 6 : 4, full = D.sessions.reduce((h, x) => h + ([...String(x.title)].reduce((n, c) => n + (c > 'ÿ' ? 1 : 0.55), 0) > (EN ? 10 : 13) - (x.parent ? 1.5 : 0) ? 91 : 59), 0), wide = full <= free, nSes1 = size === 's' ? least : wide ? all : clamp(Math.floor((free - (all * 60 > free ? 49 : 0)) / 60), least, Math.max(least, all));
    const above = size !== 's' && wide ? Math.max(59, full) : clamp(all, 1, nSes1) * 60 + (all > nSes1 ? 49 : 0), nTodo = size === 's' ? 6 : Math.max(4, Math.floor((room - 196 - above) / 55)), nFile = big && !D.parts.length ? Math.max(2, Math.floor((room - 604 - (vow() ? 29 : 0)) / 55)) : 2;
    const show1 = ov.open.get('#ses') ? D.sessions : fewer(D.sessions, nSes1, x => x.here || x.state === 'wait');
    const kidOf = x => !!x?.parent && show1.some(p => p.id === x.parent), ses = (x, k) => { const i = D.sessions.indexOf(x), kid = kidOf(x), tip = [x.here && zh`当前`].filter(Boolean).join(' · '); return `<button type="button" class="rw ${x.here ? 'now' : ''} ${kid ? (kidOf(show1[k + 1]) ? 'kid mid' : 'kid') : ''} ${x.off ? 'asleep' : ''} ${wide || size === 's' || ov.open.get('#ses') ? '' : 'one'}" data-ses="${esc(x.id)}"${x.here ? ' aria-current="true"' : ''}>${chip(x.state)}<span class="w">${pv(x.title)}${tip ? `<small>${tip}</small>` : ''}</span><span class="r">${esc(x.say ?? SES[stateOf(x.state)])}</span><span class="kbd${x.here || x.off || i > 8 ? ' no' : ''}">${i + 1}</span></button>`; };
    const left = sec(zh.of('标题')`会话`, D.sessions.length > 1 ? `<small>${zh`点一行就过去`}</small>` : '', (l => l.map(ses).join('') + (D.sessions.length > nSes1 ? `<button type="button" class="rw all" data-fold="#ses" aria-expanded="${l.length > nSes1}"><span class="w">${l.length > nSes1 ? zh.of('单子')`收起` : zh`看全部 ${D.sessions.length} 个`}</span></button>` : ''))(show1), zh`只有这一个会话`)
      + sec(zh`待办`, D.todos.length ? `${D.prior ? `<small>${zh`你插话之前定的`}</small> ` : ''}${nd}<small> / ${D.todos.length}</small>` : '', todo8(D.todos, nTodo).map(t => { const k = stateOf(t.status); return row(k, t.text, '', '', atIt(t) ? 'now' : k === 'done' ? 'past' : ''); }).join('') + (D.todos.length > nTodo ? `<button type="button" class="rw all" data-todo="1"><span class="w">${zh`看全部 ${D.todos.length} 条`}</span><span class="kbd">T</span></button>` : ''), zh`没有待办`);
    const has = s.ctx != null, okM = f?.left != null && m.state !== 'unknown';
    const right = sec(zh`上下文`, `<small>${zh`只算这个会话`}</small>`, `<div class="big">${pile(s.ctx, s.tidyAt || null)}<span class="n">${has ? `<small>${zh`约`}</small>${pct(s.ctx)}<small>%</small>` : '—'}</span><p>${has ? (s.tidyAt > 0 ? zh`到约 ${pct(s.tidyAt)}% 自动压缩<br>就是那道刻痕` : s.tidyAt === false ? zh`自动压缩关着` : zh`已经用掉<br>这么多`) : zh`还没读到<br>等她回一次话就有`}</p></div>${D.parts.length && has ? `<div class="pts">${D.parts.slice(0, 4).map(p => `<div><span>${esc(p.label)}</span><i style="width:${clamp(p.pct / Math.max(...D.parts.map(x => x.pct)) * 100, 2, 100)}%"></i><span>${Math.round(p.pct)}%</span></div>`).join('')}</div>` : ''}`)
      + sec(zh`体力`, `<small>${zh`整个账号共用`}</small>`, okM ? `<div class="en"><b>${zh`5 小时`}</b><span class="bar"><i style="width:${clamp(f.left, 0, 100)}%"></i></span><p>${zh`剩 ${`<b>${Math.round(f.left)}%</b>`}，${esc(f.reset ?? '?')} 恢复`}${f.note ? zh`（${esc(f.note)}）` : ''}</p>${w?.left != null ? `<b>${zh`每周`}</b><span class="bar t"><i style="width:${clamp(w.left, 0, 100)}%"></i></span><p>${zh`剩 ${`<b>${Math.round(w.left)}%</b>`}，${esc(w.reset ?? '?')} 恢复`}</p>` : ''}</div>` : '', zh`还没读到，等她回一次话就有`)
      + sec(zh`输出内容`, !D.files.length ? '' : D.early ? many(D.files.length) : `${D.files.length}`, (D.files.length ? vow() : '') + cap(D.files, nFile, x => row(x.fresh === false ? 'done' : 'new', x.name, '', sizeOf(x.size))), D.early ? zh`更早写的没记着，去客户端里往上翻` : zh`她写的文档、递给你的文件列在这里`);
    // 你滚下去看的时候，上面插进新的，正看着的那条留在原地：先认鼠标底下那条，没有就认最上面看得见的那条
    const u = nOv.querySelector('.tks'), topOf = n => n.getBoundingClientRect().top, eye = u?.scrollTop > 0 ? u.querySelector('.tk:hover') ?? [...u.querySelectorAll('.tk')].find(n => n.getBoundingClientRect().bottom > topOf(u) + 1) : null, was = eye && topOf(eye);
    patch(nOv, `<div class="sh"><header><i class="bg"></i><b>${pv(s.title || zh`还没有会话`)}</b><span>${[D.model, D.mode, priv ? zh`遮挡开着` : ''].filter(Boolean).map(esc).join(' · ')}</span></header><div class="tip">${D.asof ? zh`数字截至 ${esc(D.asof)}　` : ''}<span class="kbd">Tab</span>${ov.pin ? zh`收起` : zh`松开就收`}</div><div class="cols"><div class="cl">${left}</div><div class="cl bgt">${duties()}</div><div class="cl">${right}</div></div></div>`);
    if (eye?.isConnected) u.scrollTop += topOf(eye) - was;
  }
  const goSes = id => { const x = D.sessions.find(s => s.id === id); if (!x) return; setOver(false); if (!x.here || x.off) bus.emit('goto', id); };      // 换到那个会话
  nOv.onclick = e => {
    const at = s => e.target.closest(s), b = at('[data-ses]'), f = at('[data-fold]'); if (at('[data-todo]')) openTodo(); else if (b) goSes(b.dataset.ses);
    else if (f) {      // 点开、收起一条。点开的在最底下看不见，就往上让一点，标题留在眼前
      const on = f.getAttribute('aria-expanded') !== 'true', u = at('.tks'), all = f.matches('.all') && f.getBoundingClientRect().top; ov.open.set(f.dataset.fold, on); drawOver(); if (!u) return;
      if (all !== false) { const n = on ? null : [...u.querySelectorAll('.all')].find(n => n.dataset.fold === f.dataset.fold); if (n) u.scrollTop += n.getBoundingClientRect().top - all; return; }      // "再显示几个"：新的几行就从按钮原来那儿往下长，画面不动；收起来，按钮还在鼠标底下
      if (!on) return;
      const end = f.matches('.h,.p') ? f.parentNode.lastElementChild : f.nextElementSibling ?? f, v = u.getBoundingClientRect(), a = f.getBoundingClientRect().top - v.top, z = end.getBoundingClientRect().bottom - v.bottom; if (z > 0) u.scrollTop += Math.min(z + 12 * unit, a);
    } else if (ov.pin && (at('.tip') || !at(size === 'l' ? '.sh' : '.bgt'))) setOver(false);      // 点牌子外面、点"收起"才收：牌子里头要点来点去，点空了不算
  };

  // ---- 右下提示：没人指定时，看镜头模块说身边有什么 ----
  let asked = null, shown = null;
  const hint = t => { asked = t || null; }, TIP = { board: zh`看全部待办`, vend: zh`使用贩卖机`, pantry: zh`打开茶水间`, printer: zh`使用打印机`, goods: zh`看看输出内容`, stack: zh`看看纸堆`, sessions: zh`换到别的会话`, lift: zh`坐电梯换会话`, hero: zh`和她说话`, deskphone: zh`查看手机通知` };
  function runHint() {
    const near = W.near, t = asked ?? (near ? TIP[near.id] ?? zh.of('提示')`${near.verb ?? zh`看看`}${near.name ?? ''}` : null); if (t === shown) return; shown = t;
    show(nHn, !!t); if (!t) return; const m = /^按?\s*([A-Z]|Tab|Enter|Esc|Space|空格)\s+(.*)$/.exec(t), key = m?.[1] ?? 'E';
    nHn.innerHTML = `<button type="button" class="pl"><i class="bg"></i><span class="kbd">${key}</span><span>${esc(m?.[2] ?? t)}</span></button>`;
    nHn.firstChild.onclick = () => !asked && W.near?.act ? W.near.act(W.near) : bus.emit('key', key.length === 1 ? 'Key' + key : key === 'Esc' ? 'Escape' : key === zh`空格` ? 'Space' : key);
  }

  // ---- 凑近看一只小助手：写清楚它是谁、接了什么活、现在做到哪 ----
  const DOING = { read: zh`读取中`, search: zh`搜索中`, write: zh`编辑中`, run: zh`运行命令中`, think: zh`思考中`, wait: zh`等待批准` }, OVER = { done: zh`已完成`, fail: zh`失败`, stop: zh`已停止` };
  function runPeek() {
    const i = busy() || ov.on ? -1 : W.mods.player?.peek ?? -1, c = i < 0 ? null : W.mods.clawd?.list?.().find(o => o.seat === i && o.down);
    show(nPk, !!c); if (!c) return; const a = D.agents.find(x => x.id === c.id), line = (k, t) => (t ? `<div class="ln"><small>${k}</small><span>${pv(t)}</span></div>` : '');
    fill(nPk, `<i class="bg"></i><header>${chip(c.state === 'run' ? 'busy' : c.state)}<b>${pv(c.name)}</b>${a ? `<span>${esc(ago(a))}</span>` : ''}</header>${line(zh`任务`, c.what)}${line(OVER[c.state] ? zh`结果` : zh.of('在做')`当前`, OVER[c.state] ?? (c.text || DOING[c.tool] || zh`准备中`))}`);
  }
  function banner(t, more) { show(nBan, !!t); nBan.innerHTML = t ? `${ico('bang')}<span>${esc(t)}</span>${more ? `<span class="kbd">${esc(more[0])}</span><span>${esc(more[1])}</span>` : ''}` : ''; root.style.setProperty('--top', t ? 'calc(50*var(--u))' : '0px'); if (cur) seat(); }
  function privacy(v) { if (priv === !!v) return; priv = !!v; if (priv) quiet(root); root.classList.toggle('priv', priv); root.classList.remove('peek'); if (D.ses.title) session(); if (waiting) wait(waiting); if (popped) pop(popped); if (cur) foot(); if (rep.on) repFoot(); if (goods.on) goods.list ? row1(goods.i) : drawCard(); redraw(); }
  bus.on('privacy', privacy);

  // ---- 菜单：按 Esc 打开，再按一下接着走。"外观"里换布景；"设置"是画质、时段这些；"接上客户端"只有开着实时的时候有，写什么由 live.js 定 ----
  const lays = Object.values(W.layouts ?? {}).filter(L => L?.id && L.box), hot4 = L => L.id === W.layout.id, wide = { w: Math.max(...lays.map(L => L.box.w)), d: Math.max(...lays.map(L => L.box.d)) };      // 四张平面图用同一个比例，大小才能比
  // 换布景时带上现在的时段和正演到的那一段。跟着时钟走的就继续跟
  function here() {
    const d = W.mods.demo, clock = groups.flatMap(g => g.buttons).find(b => b.label === zh`跟时钟`)?.active, add = { time: clock ? null : W.env?.name ?? null };
    if (d?.where) Object.assign(add, d.where); return add;
  }
  function hop(id) { const L = W.layouts?.[id]; if (!L) return; if (hot4(L)) return setMenu(false); W.swapLayout?.(id, here()); }
  // 换语言也要重开这一页，布景不变。记不下来的话（浏览器不让存），这一次写在网址里
  function speak(v) { if (v === LANG) return; let lang = null; try { localStorage.setItem('cw-lang', v); } catch { lang = v; } W.swapLayout?.(W.layout.id, { ...here(), lang }); }
  const plan = (c, L, o) => { const r = c.getBoundingClientRect(); if (r.width > 8) drawPlan(c, L, { w: r.width, h: r.height, ...o }); }, menu = { on: false, page: 'look', avatarScope: 'floor', nameScope: 'floor' };
  function setMenu(v, page) {
    if (v === menu.on || (v && (busy() || bk.on || W.overlay))) return; const link = W.watch?.link; menu.on = v; if (v) { menu.page = page ?? (link?.need ? 'link' : 'look'); if (ov.on) setOver(false); if (devOpen) dev({ open: false }); } show(nMenu, v); modes(); if (v) { drawMenu(); link?.look(); } else { link?.shut(); if (W.mods.player?.mode === 'walk') W.mods.mouse?.go?.(); }
  }
  const lookPage = () => `<div class="cs">${lays.map((L, i) => `<button type="button" class="cd${hot4(L) ? ' now' : ''}" data-l="${esc(L.id)}"${hot4(L) ? ' aria-current="true"' : ''}><canvas aria-hidden="true"></canvas><span class="nm"><b>${esc(L.name)}</b>${hot4(L) ? `<em>${zh`当前`}</em>` : `<span class="kbd">${i + 1}</span>`}</span><span class="tx">${esc(L.line)}</span></button>`).join('')}</div>`;
  // 设置：画质归这里，别的几行和"草图控制"用同一份（demo.js 里标了 menu 的）
  const coreRows = () => [
    { title: zh`语言`, buttons: [['Deutsch', 'de'], ['English', 'en'], ['中文', 'zh']].map(([label, v]) => ({ label, active: v === LANG, act: () => speak(v) })) },
    { title: zh`画质`, note: zh`省电：影子和边缘粗一点，电脑轻松些`, buttons: [[zh`精细`, false], [zh`省电`, true]].map(([label, v]) => ({ label, active: v === !!W.low, act: () => { W.setLow?.(v); drawMenu(); } })) },
  ];
  const extraRows = () => groups.filter(g => g.menu);
  const setRows = () => [...coreRows(), ...extraRows()];
  const rowHtml = (g, i) => `<div class="qy"><b>${esc(g.title)}</b>${g.buttons.map((b, k) => btn('set', esc(b.label), '', '', `data-g="${i}" data-k="${k}" aria-pressed="${!!b.active}"`)).join('')}${g.note ? `<span>${esc(g.note)}</span>` : ''}</div>`;
  const nameRow = () => {
    const f = W.sessionFloor ?? 2, floorName = W.floorAgentName?.(f) ?? '', isFloor = menu.nameScope === 'floor';
    const curVal = isFloor ? floorName : W.customAgentName;
    const ph = isFloor ? (W.customAgentName || W.sessionModel || 'Antigravity') : (W.sessionModel || 'Antigravity');
    const modeLabel = floorName ? zh`仅此楼层` : W.customAgentName ? zh`全局指定` : zh`自动（模型）`;
    const scopeBtns = `${btn('name-scope', esc(zh`仅 ${f} 楼`), '', 'sc', `data-v="floor" aria-pressed="${isFloor}"`)}${btn('name-scope', zh`所有楼层`, '', 'sc', `data-v="global" aria-pressed="${!isFloor}"`)}`;
    return `<div class="qy"><b>${zh`智能体名称`}</b>${scopeBtns}<i class="br"></i>${btn('name-auto', isFloor ? zh`默认 / 自动` : zh`自动（模型）`, '', '', `aria-pressed="${isFloor ? !floorName : !W.customAgentName}"`)}<input type="text" class="name-in" maxlength="40" value="${esc(curVal)}" placeholder="${esc(ph)}" aria-label="${zh`智能体名称`}">${btn('name-save', zh`应用`, '')}<span>${zh`当前 ${f} 楼名称：${esc(W.agentName())} · ${modeLabel}`}</span></div>`;
  };
  const avatarRow = () => {
    const f = W.sessionFloor ?? 2, list = W.avatars ?? [], activeId = W.activeAvatarId?.() ?? 'claude-chan', active = resolveAvatarEntry(list, activeId);
    const floorOv = W.floorAvatarId?.(f) ?? '', isFloor = menu.avatarScope === 'floor';
    const modeLabel = floorOv ? zh`仅此楼层` : (W.avatarMode === 'manual' && W.customAvatarId) ? zh`全局指定` : zh`按服务商自动切换`;
    const scopeBtns = `${btn('avatar-scope', esc(zh`仅 ${f} 楼`), '', 'sc', `data-v="floor" aria-pressed="${isFloor}"`)}${btn('avatar-scope', zh`所有楼层`, '', 'sc', `data-v="global" aria-pressed="${!isFloor}"`)}`;
    const autoBtn = btn('avatar-auto', isFloor ? zh`默认 / 自动` : zh`自动（按服务商）`, '', '', `aria-pressed="${isFloor ? !floorOv : W.avatarMode !== 'manual'}"`);
    const items = list.map(a => {
      const pressed = isFloor ? floorOv === a.id : (W.avatarMode === 'manual' && W.customAvatarId === a.id);
      const autoHit = !pressed && active.id === a.id;
      const lbl = a.provider && a.provider === W.sessionProvider ? `${a.name} ★` : a.name;
      return btn('avatar-pick', esc(lbl), '', autoHit ? 'auto-hit' : '', `data-v="${esc(a.id)}" aria-pressed="${pressed}" title="${esc([a.author, a.license].filter(Boolean).join(' · '))}"`);
    }).join('');
    return `<div class="qy"><b>${zh`形象`}</b>${scopeBtns}<i class="br"></i>${autoBtn}${items}<span>${zh`当前 ${f} 楼形象：${esc(active.name)} · ${modeLabel}`}${active.license ? ` (${esc(active.license)})` : ''}</span></div>`;
  };
  const floorNameRow = () => {
    const f = W.sessionFloor ?? 2, cur = W.floorName?.(f) ?? '';
    return `<div class="qy"><b>${zh`楼层名称`}</b>${btn('floor-name-auto', zh`默认`, '', '', `aria-pressed="${!cur}"`)}<input type="text" class="name-in floor-in" maxlength="40" value="${esc(cur)}" placeholder="${esc(`${f}. OG`)}" aria-label="${zh`楼层名称`}">${btn('floor-name-save', zh`应用`, '')}<span>${zh`显示在 ${f} 楼电梯旁墙面与界面中：${esc(cur) || `${f}. OG`}`}</span></div>`;
  };
  const setPage = () => {
    const core = coreRows(), extra = extraRows();
    return `${core.map((g, i) => rowHtml(g, i)).join('')}${avatarRow()}${nameRow()}${floorNameRow()}${extra.map((g, i) => rowHtml(g, core.length + i)).join('')}<div class="ky"><b>${zh`按键`}</b><p>${esc(keysNow().replace(/ · ` .*$/, ''))}</p></div><div class="ky"><b>${zh`版本`}</b><p>${esc(document.documentElement.dataset.version ?? '')} · ${zh`非官方同人作品，和 Anthropic 没有关系`}</p></div>`;
  };
  const linkPage = o => `<div class="md">${markdown(o.md)}</div>${o.acts ? `<div class="ac">${o.acts.map(([k, t, cls = '']) => btn(k === 'go' ? k : 'link', t, k === 'go' ? 'Esc' : '', cls, `data-k="${k}"${o.busy ? ' disabled' : ''}`)).join('')}</div>` : ''}`;
  function bindMenuInputs() {
    const ni = nMenu.querySelector('.name-in:not(.floor-in)');
    if (ni && !ni.bound_) {
      ni.bound_ = true;
      ni.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); W.setAgentName?.(ni.value, menu.nameScope === 'floor' ? { floor: W.sessionFloor } : {}); drawMenu({ resetName: true }); } else if (e.key === 'Escape') { e.preventDefault(); ni.blur(); } };
    }
    const fi = nMenu.querySelector('.floor-in');
    if (fi && !fi.bound_) {
      fi.bound_ = true;
      fi.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); W.setFloorName?.(W.sessionFloor, fi.value); drawMenu({ resetFloor: true }); } else if (e.key === 'Escape') { e.preventDefault(); fi.blur(); } };
    }
  }
  function drawMenu(opts = {}) {
    const link = W.watch?.link, page = menu.page === 'link' && !link ? 'look' : menu.page, it = (a, t, key = '') => `<button type="button" class="pl" data-a="${a}"><i class="bg"></i>${t}${key ? `<span class="kbd">${key}</span>` : ''}</button>`, tab = (p, t) => `<button type="button" class="pl${p === page ? ' on' : ''}" data-p="${p}"${p === page ? ' aria-current="true"' : ''}><i class="bg"></i>${t}</button>`;
    const sh = nMenu.querySelector('.sh');
    const existingPn = sh?.querySelector('.pn');
    const samePage = !!(existingPn && existingPn.classList.contains(page));
    if (!sh || !samePage) {
      if (!sh) {
        nMenu.innerHTML = `<div class="sh"><header class="pl"><i class="bg"></i><b>${zh`菜单`}</b></header><nav>${it('go', zh`继续`, 'Esc')}${tab('look', zh`外观`)}${tab('set', zh`设置`)}${link ? tab('link', zh`接上客户端`) : ''}${W.mods.player?.mode === 'walk' ? it('door', zh`回到门口`) : ''}</nav>
          <div class="pn ${page}">${page === 'link' ? linkPage(link.page()) : page === 'set' ? setPage() : lookPage()}</div></div>`;
      } else {
        for (const b of sh.querySelectorAll('nav [data-p]')) {
          const on = b.dataset.p === page;
          b.classList.toggle('on', on);
          on ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current');
        }
        const newPn = el('div', `pn ${page}`, page === 'link' ? linkPage(link.page()) : page === 'set' ? setPage() : lookPage());
        existingPn.replaceWith(newPn);
      }
      if (page === 'look') [...nMenu.querySelectorAll('canvas')].forEach((c, i) => plan(c, lays[i], { span: wide, labels: size === 's' ? false : 'few', pad: 0.08, bg: null }));
      bindMenuInputs();
      return;
    }
    if (page === 'look') {
      if (opts.redrawCanvases) [...nMenu.querySelectorAll('canvas')].forEach((c, i) => plan(c, lays[i], { span: wide, labels: size === 's' ? false : 'few', pad: 0.08, bg: null }));
      return;
    }
    if (page === 'link') {
      patch(existingPn, linkPage(link.page()));
      return;
    }
    const scrollTop = existingPn.scrollTop;
    patch(existingPn, setPage());
    existingPn.scrollTop = scrollTop;
    bindMenuInputs();
    if (opts.resetName) {
      const ni = existingPn.querySelector('.name-in:not(.floor-in)');
      if (ni) ni.value = menu.nameScope === 'floor' ? (W.floorAgentName?.(W.sessionFloor ?? 2) ?? '') : (W.customAgentName ?? '');
    }
    if (opts.resetFloor) {
      const fi = existingPn.querySelector('.floor-in');
      if (fi) fi.value = W.floorName?.(W.sessionFloor ?? 2) ?? '';
    }
  }
  nMenu.onclick = e => {
    const l = e.target.closest('[data-l]'), p = e.target.closest('[data-p]')?.dataset.p, b = e.target.closest('[data-a]'), a = b?.dataset.a; if (l) return hop(l.dataset.l); if (p) { menu.page = p; return drawMenu(); }
    if (a === 'name-scope') { menu.nameScope = b.dataset.v === 'global' ? 'global' : 'floor'; return drawMenu({ resetName: true }); }
    if (a === 'name-auto') { W.setAgentName?.('', menu.nameScope === 'floor' ? { floor: W.sessionFloor } : {}); return drawMenu({ resetName: true }); }
    if (a === 'name-save') { W.setAgentName?.(nMenu.querySelector('.name-in:not(.floor-in)')?.value ?? '', menu.nameScope === 'floor' ? { floor: W.sessionFloor } : {}); return drawMenu({ resetName: true }); }
    if (a === 'floor-name-auto') { W.setFloorName?.(W.sessionFloor, ''); return drawMenu({ resetFloor: true }); }
    if (a === 'floor-name-save') { W.setFloorName?.(W.sessionFloor, nMenu.querySelector('.floor-in')?.value ?? ''); return drawMenu({ resetFloor: true }); }
    if (a === 'avatar-scope') { menu.avatarScope = b.dataset.v === 'global' ? 'global' : 'floor'; return drawMenu(); }
    if (a === 'avatar-auto') { W.setAvatar?.('auto', menu.avatarScope === 'floor' ? { floor: W.sessionFloor } : {}); return drawMenu(); }
    if (a === 'avatar-pick') { W.setAvatar?.(b.dataset.v, menu.avatarScope === 'floor' ? { floor: W.sessionFloor } : {}); return drawMenu(); }
    if (a === 'link') return W.watch.link.act(b.dataset.k); if (a === 'set') return setRows()[+b.dataset.g]?.buttons[+b.dataset.k]?.act?.(); if (a === 'door') W.mods.player?.set?.('board'); if (a || e.target === nMenu) setMenu(false);
  };
  const map = { on: false, at: -1 };
  function setMap(on) { map.on = on; map.at = -1; if (on) nMap.innerHTML = `<b>${esc(W.layout.name)}</b><button type="button" aria-label="${zh`收起小地图`}"><span class="kbd">N</span></button><canvas aria-hidden="true"></canvas>`; show(nMap, on); runMap(); }
  nMap.onclick = e => { if (e.target.closest('button')) setMap(false); };
  function runMap() {
    if (!map.on || (map.at >= 0 && W.t - map.at < 0.07)) return; map.at = W.t; const c = nMap.querySelector('canvas'), cam = W.camera, e = cam.matrixWorld.elements, p = W.mods.hero?.headTop?.();
    plan(c, W.layout, { labels: 'few', route: false, cam: false, bg: null, pad: 0.15, me: { x: cam.position.x, z: cam.position.z, yaw: Math.atan2(e[8], e[10]) }, her: Number.isFinite(p?.x) ? { x: p.x, z: p.z } : null });
  }

  // ---- 草图控制：不属于正式界面 ----
  let devOpen = false, groups = [], noteText = '';
  const keysNow = () => zh`WASD 走动 · 鼠标转头 · Shift 快走 · 右键凑近 · E 或左键互动：${W.watch?.deaf ? zh`走到她跟前能看聊天记录` : zh`走到她跟前就是跟她说话`} · 她找你时按 R 直接过去 · C 看输出内容 · T 待办 · L 回看 · G 换会话 · Tab 总览 · P 遮挡 · M 声音 · N 小地图 · Esc 收起界面，没有界面就打开菜单 · 按住 Alt 放出鼠标 · \` 开关这块`;
  function drawDev() {
    const some = groups.length > 0 && !W.watch; show(nDev, !!(some || noteText)); nDev.classList.toggle('open', devOpen); const top = nDev.querySelector('.pn')?.scrollTop ?? 0;
    nDev.innerHTML = `${some ? `<div class="pn" role="group" aria-label="${zh`草图控制`}">${groups.map((g, i) => `<h4>${esc(g.title)}</h4><div class="bs">${g.buttons.map((b, k) => `<button type="button" data-g="${i}" data-b="${k}" aria-pressed="${!!b.active}">${esc(b.label)}</button>`).join('')}</div>`).join('')}<h4>${zh`按键`}</h4><p>${esc(keysNow())}</p></div>` : ''}<div class="row">${some ? `<button type="button" class="tg" aria-expanded="${devOpen}">${ico('up')}${zh`草图控制`}<span class="kbd">~</span></button>` : ''}${noteText ? `<span class="dn">${esc(noteText)}</span>` : ''}</div>`;
    const p = nDev.querySelector('.pn'); if (p) p.scrollTop = top;
  }
  const flip = () => { if (!devOpen) { if (ov.on) setOver(false); W.mods.player?.halt?.(); } devOpen = !devOpen; drawDev(); };      // 打开时总览让开，人也站住
  nDev.onclick = e => { if (e.target.closest('.tg')) return flip(); const b = e.target.closest('[data-g]'); if (b) { b.blur(); groups[+b.dataset.g]?.buttons[+b.dataset.b]?.act?.(); } };
  function dev(o) { if (o?.groups) groups = o.groups; if (o?.open != null) devOpen = !!o.open; drawDev(); if (menu.on && menu.page === 'set') drawMenu(); }
  const demoNote = t => { const n = nDev.querySelector('.dn'), was = noteText; noteText = t ?? ''; if (n && was && noteText) n.textContent = noteText; else drawDev(); };      // 重演时一秒一变：只换那几个字，开着的按钮不跟着重画

  // ---- 键盘 ----
  const OK = new Set(['Enter', 'NumpadEnter', 'Space', 'KeyE']), MOVE = /^(Arrow|Key[WASD]$|Shift)/;
  const roll = (u, c) => { const d = /^(ArrowDown|KeyS|PageDown)$/.test(c) ? 1 : /^(ArrowUp|KeyW|PageUp)$/.test(c) ? -1 : 0; if (d) u.scrollBy(0, d * (c.startsWith('Page') ? u.clientHeight * 0.85 : 90)); else if (c === 'Home' || c === 'End') u.scrollTop = c === 'Home' ? 0 : u.scrollHeight; else return false; if (rep.log && nRep.contains(u)) rep.log.mine = true; return true; };      // 长的东西上下滚。mine：你自己翻过了，图再读出来也不把你拽回开头
  // 返回 true = 这个键界面用掉了
  function onKey(e) {
    const c = e.code, digit = /^(?:Digit|Numpad)([1-9])$/.exec(c)?.[1], native = document.activeElement?.closest?.('#ui button') && (c === 'Enter' || c === 'Space');   // 焦点在按钮上时交给浏览器去点
    if (menu.on) { if (!e.repeat) { if (c === 'Escape') setMenu(false); else if (digit && lays[digit - 1] && nMenu.querySelector('.cs')) hop(lays[digit - 1].id); } return true; }
    // 正在打字，只是焦点不在框里了（刚点过上面的记录）：回车照样说出去，方向键翻记录，按别的就回到框里接着打
    if (rep.ink && !paper.on) { if (c === 'Escape') { if (!e.repeat) leaveTalk(); } else if (c.endsWith('Enter') && !native && !e.shiftKey) { e.preventDefault(); if (!e.repeat) sendTalk(); } else if (/^(Arrow(Up|Down)|Page(Up|Down)|Home|End)$/.test(c)) { e.preventDefault(); roll(repBody(), c); } else if (!native && c !== 'Tab') inkBox().focus(); return true; }
    const open = busy();
    if (phone.isOpen && !open && !ov.on && !bk.on) {
      if (c === 'Escape' || (c === 'KeyH' && !e.repeat)) { if (!e.repeat) phone.open(false); return true; }
      return true;
    }
    if (terminal.isOpen && !open && !ov.on && !bk.on) {
      if (c === 'Escape' || (c === 'KeyK' && !e.repeat)) { if (!e.repeat) terminal.open(false); return true; }
      return true;
    }
    if (conference.isOpen && !open && !ov.on && !bk.on) {
      if (c === 'KeyH' && !e.repeat) { phone.toggle(); return true; }
      if (c === 'KeyK' && !e.repeat) { terminal.toggle(); return true; }
      return conference.onKey(e);
    }
    if (c === 'Tab' && !open && !bk.on) { e.preventDefault(); if (e.repeat) return true; if (ov.on && ov.pin) setOver(false); else setOver(true); return true; }
    if (c === 'KeyP' && !e.repeat) { bus.emit('privacy', !priv); return true; }
    if (bk.on) { if (W.ut - bk.at < GUARD) return true; if (MOVE.test(c) && e.repeat) return false; const go = c === 'Enter' || c === 'KeyE' || c === 'Space'; shutBack(go); if (!/^Key[RTC]$/.test(c)) return go || c === 'Escape'; }      // 按的是 R、T、C：收了卡，接着照做
    const told = W.mods.director?.S?.done; if (c === 'KeyR' && !e.repeat && (!cur || paper.on) && (waiting || popped || (told && !told.heard))) { e.preventDefault(); if (waiting) answerWait(); else { makeWay(); setTimeout(() => bus.emit('use', 'hero')); } return true; }      // 她有事找你：不管在看什么，按 R 就到她跟前。晚一拍再过去：刚收起的那个窗口，先把你没说完的字存好
    if (priv && c === 'KeyE' && open) { if (!e.repeat) { root.classList.add('peek'); if (cur?.A && !paper.on) cur.A.saw = cur.A.i; foot(); } return true; }
    if (paper.on) {
      if (c === 'Escape' || (!e.repeat && W.ut - paper.at > 0.2 && (paper.todo ? c === 'KeyE' || c === 'KeyT' : c === (paper.log ? 'KeyL' : 'KeyF')))) { e.preventDefault(); shutPaper(); return true; }
      if (roll(nPaper.lastChild, c)) { e.preventDefault(); return true; } return !!native || OK.has(c) || MOVE.test(c) || c === 'KeyF' || c === 'KeyT';
    }
    // 看总结：上下滚，回车开始打字，E 是"知道了"，数字键是下面那几个"下一步"
    if (rep.on) {
      const ripe = !e.repeat && W.ut - rep.at > GUARD; if (c === 'Escape') { if (!e.repeat) shutRep(); return true; } if (native) return true;
      if (roll(repBody(), c)) { e.preventDefault(); return true; } if (digit) { e.preventDefault(); if (ripe && !rep.busy && rep.two[digit - 1]) ink(rep.two[digit - 1]); return true; } if (c.endsWith('Enter')) { e.preventDefault(); if (ripe) ink(); return true; }
      if (OK.has(c)) { e.preventDefault(); if (ripe) shutRep(); return true; } return c !== 'Tab';
    }
    if (goods.on) return goodsKey(e);
    if (minigames.isOpen) return minigames.onKey(e);
    if (c === 'KeyC' && !e.repeat && collect()) return true; if (c === 'KeyT' && !e.repeat && openTodo()) return true;
    if (cur) {
      const { A } = cur, many = A.qs[A.i].multiSelect, N = A.qs[A.i].options.length, focus = document.activeElement?.matches?.('#ui .opts button.opt:focus-visible') ? +document.activeElement.dataset.k : -1;
      if (c === 'Escape') { if (disarm() || A.shut || W.ut - A.at < GUARD) return true; if (A.edit) stopEdit(); else putOff(); return true; }
      if (digit) { e.preventDefault(); if (nDev.contains(document.activeElement)) document.activeElement.blur(); if (!e.repeat) pick(+digit - 1); return true; }      // 焦点还留在草图控制上的话先放开，不然接着按回车会点到那边去
      if (/^(Arrow(Up|Down)|Key[WS])$/.test(c)) { e.preventDefault(); stepOpt(/^(ArrowDown|KeyS)$/.test(c) ? 1 : -1); return true; }
      if (c === 'ArrowLeft' || c === 'KeyA') { goQ(A.i - 1); return true; } if (c === 'ArrowRight' || c === 'KeyD') { goQ(A.i + 1); return true; }
      const isE = c === 'KeyE', send = c.endsWith('Enter') || (!many && (isE || (priv && c === 'Space')));                                                             // 单选题 E 和回车一样是"交给她"；能选几个的，E 只管勾，回车才交
      if (armed && (send || isE)) { e.preventDefault(); if (!e.repeat && !isE) hurry(); return true; }
      if (focus >= 0 && (send || isE || c === 'Space')) { e.preventDefault(); if (!e.repeat) { if (!send || focus === N || !A.sel[A.i].has(focus)) pick(focus); else thatsAll(); } return true; }      // 焦点在哪条，回车就是哪条：没选上的先选上，选上的才交
      if (native && !document.activeElement.classList.contains('opt')) return true;                                                       // 焦点在"先等等"这类按钮上：回车就是点它
      if (OK.has(c)) { e.preventDefault(); if (!e.repeat) { if (typers.has(nTxt)) typers.get(nTxt).end(); else if (send && picked(A.i) && (many || slow)) thatsAll(); else if (send || isE) nope(nFt.firstChild); } return true; }      // 一路按 E 按过来的：什么都没选就只晃一下提示，不会替你选
      return MOVE.test(c) || c === 'KeyR';
    }
    if (c === 'KeyH' && !e.repeat) { phone.toggle(); return true; }
    if (c === 'KeyK' && !e.repeat) { terminal.toggle(); return true; }
    if (c === 'KeyV' && !e.repeat && !W.embed) { conference.toggle(); return true; }
    if (c === 'KeyB' && !e.repeat && minigames.held) { minigames.deliver(); return true; }
    if (phone.isOpen && c === 'Escape') { if (!e.repeat) phone.open(false); return true; }
    if (terminal.isOpen && c === 'Escape') { if (!e.repeat) terminal.open(false); return true; }
    if (devOpen && !ov.on && c === 'Escape') { if (!e.repeat) dev({ open: false }); return true; }      // 有界面先关界面
    if (ov.on && (c === 'Escape' || (ov.pin && c === 'KeyE'))) { if (!e.repeat) setOver(false); return true; }
    if (ov.on && digit) { e.preventDefault(); if (!e.repeat) goSes(D.sessions.filter((x, i) => i === digit - 1 && !x.off)[0]?.id); return true; }
    if (ov.on && ov.pin && MOVE.test(c) && !c.startsWith('Shift') && !e.repeat) setOver(false);                                              // 迈步就收起
    if (devOpen && MOVE.test(c) && !c.startsWith('Shift') && !e.repeat) dev({ open: false });
    if (c === 'KeyN' && !e.repeat) { setMap(!map.on); return true; }
    if (c === 'Backquote' && !e.repeat && groups.length && !W.watch) { flip(); return true; }
    return false;
  }
  const inBox = () => { const a = document.activeElement; if (!a) return null; if (a.closest?.('.termside')) return a; return (a.tagName === 'TEXTAREA' || a.tagName === 'INPUT' || a.tagName === 'SELECT' || a.isContentEditable) ? a : null; };
  let warming = false;                                                          // 开门前正在彩排：按什么键都不算数（F5 这些除外），不然会按到假会话、假菜单上
  addEventListener('keydown', e => {
    if (document.activeElement?.closest?.('.termside')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (warming) { if (!/^F\d/.test(e.key)) e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (W.overlay) { e.stopImmediatePropagation(); if (e.key === 'Escape') { e.preventDefault(); W.overlay(); } else if (e.code === 'KeyP' && !e.repeat) { W.overlay(); bus.emit('privacy', true); } else clipKey(root.querySelector('.zm video,.zm audio'), e); return; }   // 预览开着：Esc 只收预览，P 是收起再遮上，别的键谁都收不到
    if (W.tape && !inBox() && !menu.on && W.tape.key(e)) { e.preventDefault(); e.stopImmediatePropagation(); return; }      // 看重演：空格和左右键归播放条
    const box = inBox(); if (!box && W.ut < mute && e.key !== 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (box) {                                                 // 打字时别的模块一个键都收不到；中文选字时的回车不算交出去
      e.stopImmediatePropagation(); if (!e.repeat) box.typed = true; else if (!box.typed) { e.preventDefault(); return; }      // 按着键过来的：框打开以后还没新按过，连着冒出来的字都不算你写的
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape' && box.classList?.contains('conf-reply-in')) { e.preventDefault(); conference.cancelReply(); return; }
      if (rep.ink && nRep.contains(box)) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!e.repeat) sendTalk(); } else if (e.key === 'Escape') { e.preventDefault(); if (!e.repeat) leaveTalk(); } else if (/^Page(Up|Down)$/.test(e.code)) { e.preventDefault(); roll(repBody(), e.code); } return; }
      if (!nOpts.contains(box)) return;
      if (!cur?.A || cur.A.shut) { e.preventDefault(); box.blur(); return; }                                   // 题刚被收走，输入框还在淡出：这一下不算
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendOwn(); } else if (e.key === 'Escape') { e.preventDefault(); stopEdit(); }
      return;
    }
    if (!e.repeat) for (const t of [...toasts]) if (t.fail && W.t - t.at > 3) drop(t);
    if (clipKey(held(), e)) { e.stopImmediatePropagation(); return; }
    if (onKey(e)) e.stopImmediatePropagation(); else if (!e.repeat) { bus.emit('key', e.code); if (inBox()) e.preventDefault(); }      // 这一下打开了打字的框：它是快捷键，不算你打的字
  }, true);
  addEventListener('keyup', e => {
    if (e.code === 'KeyE' && root.classList.contains('peek')) { root.classList.remove('peek'); foot(); }
    if (e.code === 'Tab' && ov.on && !ov.pin) { if (W.ut - ov.at < 0.25) setOver(true, true); else setOver(false); }
    if (!inBox() && !phone.isOpen && !terminal.isOpen && !conference.isOpen) bus.emit('keyup', e.code);
  }, true);
  root.addEventListener('click', e => { const a = document.activeElement; if (e.detail && a?.closest?.('#ui button') && !a.closest('.phone, .termside, .minigame, .conf')) a.blur(); });      // 鼠标点过的按钮不留焦点：接着按回车是交、是收下，不是再点它一次
  addEventListener('blur', () => { if (ov.on && !ov.pin) setOver(false); root.classList.remove('peek'); });
  addEventListener('resize', fit); document.fonts.addEventListener?.('loadingdone', () => { if (cur) seat(); if (menu.on) drawMenu({ redrawCanvases: true }); });

  bus.on('use', id => { if (id === 'board') openTodo(); if (id === 'bulletin') phone.open(true, 'board'); if (id === 'pantry' || id === 'vend' || id === 'printer') { if (!busy()) minigames.open(id); } });
  bus.on('avatar:list', () => { if (menu.on && menu.page === 'set') drawMenu(); });
  bus.on('avatar:change', () => { if (menu.on && menu.page === 'set') drawMenu(); });
  bus.on('floor:name', () => { session(); if (menu.on && menu.page === 'set') drawMenu(); });
  bus.on('floor:change', () => { if (menu.on && menu.page === 'set') drawMenu(); });
  // 换会话（swap）或换一段演示（quiet）：开着的都收起来，不弹"收回了"。菜单不是哪个会话的，留着
  function clear(by = 'quiet') { const again = by === 'again', tape = by === 'tape' || again, keep = by === 'swap' || again; if (!tape) W.overlay?.(); if (minigames.isOpen && !again) minigames.close(); if (!again || cur?.kind !== 'ask' || cur.A.shut) closeAsk({ by: keep ? 'swap' : by }); if (rep.on && !again) { if (rep.ink) mute = W.ut + 1.5; shutRep(keep ? {} : { gone: true }); } if (goods.on) shutGoods({ closed: true }); shutBack(false); if (tape) return; if (paper.on) shutPaper(true); if (ov.on) setOver(false); if (by !== 'swap') ov.open.clear(); }      // tape：重演里往前往后跳，你自己开着的回看、总览都留着。again：接着真客户端，同一个会话重摆一次（断线重连、窗口被挡过），你开着的都留着，说话的窗口、答着的题也不收，还在不在由 director.js 的 stay 去对

  // ---- 开门前的彩排：每样界面在开门画面底下先露一次脸 ----
  // 浏览器头一回画一种样子（斜牌子、模糊的影子、斜纹、渐变），要现编一套画法，编的时候整个窗口都得等它：她头一次问你，画面会接连顿住好几下。所以先拿几句假话画一遍，编好了再开门。
  // 以后添了新界面，在这里加一行；忘了加也不坏事，只是它头一回出来会顿一下。rest：等画面顺下来
  async function warm(rest) {
    const was = { ...D, ses: { ...D.ses } }, say = zh`一句说明`, f = { name: zh`说明.md`, path: zh`docs/说明.md`, size: 1200, fresh: true, text: zh`# 说明` }, two = [f, { ...f, name: zh`图.png`, path: zh`图.png` }], q = { question: zh`先看哪一个？`, header: zh`先看`, options: [{ label: zh`这一个`, description: say }, { label: zh`那一个`, description: say }] };
    const rows = [{ who: 'you', text: zh`看一下`, at: new Date() }, { who: 'do', kind: 'read', name: 'a.js', path: 'a.js' }, { who: 'claude', text: zh`# 看过了\n改了 \`a.js\`，**没问题**：\n\n- 一处\n\n\`\`\`js\nlet a = 1\n\`\`\`` }, { who: 'files', files: [{ ...f, plus: 3, minus: 1 }, { ...f, name: 'a.js', path: 'a.js', plus: 1, minus: 2 }] }, { who: 'mark', text: zh`已停止` }].map((r, n) => ({ ...r, n: n + 1 }));
    const pin = (x, y, s) => { show(nPop, true); nPop.style.transform = `translate(${innerWidth * x}px,${innerHeight * y}px)`; nPop.firstChild.dataset.s = s; }, needs = (kind, status) => { session({ status, goods: 0 }); wait({ kind, text: say }); pop({ kind, text: say }); pin(0.5, 0.6, 'on'); };
    const acts = [
      () => { session({ title: zh`会话`, ctx: 0.3, tidyAt: 0.8, status: zh`编辑中`, todo: say, n: 1, total: 3, goods: 1 }); meter({ five: { left: 60, reset: '20:30' }, week: { left: 70, reset: zh`周五` } }); show(nMt, true); toast({ title: zh`通知`, text: say, safe: true }); toast({ title: zh`没做成`, text: say, level: 'fail', safe: true }); nSub.innerHTML = `<b>${esc(W.agentName())}</b><span class="tx">${say}</span>`; show(nSub, true); hint(zh`看看`); runHint(); },
      () => { show(nSub, false); needs('ask', zh`等待回答`); }, () => pin(0.05, 0.5, 'l'), () => pin(0.95, 0.5, 'r'), () => needs('permit', zh`等待批准`), () => needs('plan', zh`计划待确认`), () => { wait(null); pop({ kind: 'done', n: 2 }); pin(0.5, 0.6, 'on'); }, () => { pop({ kind: 'stop', text: say }); pin(0.5, 0.6, 'on'); banner(say); },
      () => { banner(''); pop(null); ask({ questions: [{ ...q, multiSelect: true }, q] }); nOpts.firstChild?.classList.add('sel'); }, () => { closeAsk({ by: 'quiet' }); talk({ rows, files: two, ask: say, actions: [zh`好`, zh`等等`] }); nRep.querySelector('.log')?.append(el('div', 'op', `<span class="fd go">${say}</span>`)); },
      () => { shutRep({ gone: true }); deliver({ files: two, recap: say }); }, () => setList(true),
      () => { shutGoods({ closed: true }); for (const n of [0, 1]) ov.open.set(`f${n}/${say}`, true); overview({ files: two, todos: ['done', 'doing', 'todo'].map(status => ({ text: say, status })), sessions: [{ id: 'a', title: zh`会话`, state: 'busy', here: true }, { id: 'b', title: zh`会话`, state: 'wait' }], tasks: [{ id: 'a', kind: 'cmd', name: say, cmd: 'npm test', tail: 'ok', state: 'run', sec: 3 }, { id: 'b', kind: 'cmd', name: say, state: 'done', sec: 3, over: 1 }, ...['run', 'done'].map((state, n) => ({ id: `f${n}`, kind: 'flow', name: say, what: q.question, state, sec: 3, over: 1, steps: [{ name: say, list: ['done', state].map(state => ({ name: say, state, sec: 3, tok: 12000 })) }, { name: q.header, list: [] }] }))] }); setOver(true, true); },
      () => { setOver(false); menu.on = true; menu.page = 'look'; show(nMenu, true); drawMenu(); }, () => { menu.page = 'set'; drawMenu(); }, () => { if (W.watch?.link) { menu.page = 'link'; drawMenu(); } }, () => { menu.on = false; show(nMenu, false); openPaper({ title: zh`全文`, text: zh`# 说明\n正文` }); }, () => { shutPaper(); back({ state: 'done', text: say }); },
    ];
    const far = W.watch; if (far) far.warm = true; warming = true; try { for (const a of acts) { try { a(); } catch (e) { W.note('界面彩排', e); } if (await rest() === false) break; } } finally {
      warming = false; if (far) far.warm = false; shutBack(false); clear(); mute = 0; banner(''); wait(null); pop(null); hint(null); runHint(); show(nSub, false); menu.on = false; show(nMenu, false); setOver(false); modes(); for (const t of [...toasts]) drop(t, true); Object.assign(D, was); ov.open.clear();
      for (const n of [nSes, nMt, nSub, nHn, nPop, nOpts, nGoods, nTray, nRep, nPaper, nOv, nBk, nMenu]) { n.innerHTML = ''; n.src_ = null; show(n, false); } nSteps.innerHTML = nTxt.innerHTML = nFt.innerHTML = '';      // 假话一句不留
    }
  }

  fit(); drawDev(); meter({ state: 'unknown' }); show(nMt, false);               // 数据来之前两块牌子都先不出现
  return {
    session, todo, meter: o => { meter(o); show(nMt, !!o); }, sub, ask, talk, closeAsk, half, regain, undone, tidy, hold: () => { if (cur?.kind !== 'ask' || cur.A.shut || cur.A.edit) return false; putOff(); return true; }, makeWay, clear, wait, pop, deliver, toast, tip: (id, t) => { if (TIP[id] !== t) { TIP[id] = t; shown = null; } }, clearToasts: title => { for (const t of [...toasts]) if (title ? t.title === title : !t.mine) drop(t, true); }, back, privacy, hint, banner, dev, demoNote,
    overview, state: overview, phone: (on = true, nextTab, opts) => phone.open(on, nextTab, opts), terminal: (on = true, opts) => terminal.open(on, opts), conference: (on = true, layoutId) => { if (layoutId) conference.setLayout(layoutId); conference.open(on); }, minigames, menu: (on = true, page) => { setMenu(!!on, page); return menu.on === !!on; }, linked: done => { if (!menu.on || menu.page !== 'link') return false; done ? setMenu(false) : drawMenu(); return true; }, map: (on = true) => setMap(!!on), showOverview: (on = true) => setOver(!!on, !!on), paper: (text, title, copy, cut, dir) => openPaper({ text, title, copy, cut, dir }), log: openLog, logged: rows => { if (rows && paper.was) paper.was.rows = rows; for (const v of [paper.log, rep.log]) if (v) { if (rows) v.rows = rows; v.stale = true; } }, auto, zoom, markdown,
    warm, room: () => (rep.on && size !== 's' ? nRep.offsetLeft / innerWidth / 2 : terminal.isOpen && size !== 's' ? (innerWidth - terminal.width) / innerWidth / 2 : null),      // 说话的窗口占着右边：她的脸该落在画面多靠左的地方
    get busy() { return busy(); }, get talking() { return rep.on; }, get writing() { return rep.on ? inkBox()?.value ?? rep.text : ''; }, get away() { return paper.on || ov.on || menu.on || goods.on || !!W.overlay; }, get asking() { return cur?.kind === 'ask'; }, get pending() { return !!later; },
    update(dt = 0) {
      for (const ty of typers.values()) { if (!ty.node.isConnected) { typers.delete(ty.node); continue; } const t = W.t - ty.t0; if (t >= ty.total) { ty.end(); continue; } let n = Math.max(0, ty.n); while (n < ty.s.length && ty.at[n] <= t) n++; ty.draw(n); }
      const beat = Math.floor(W.t), tick = beat !== clock1 && W.mods.director?.atHand?.(); clock1 = beat;      // 她在干活：最底下那一行一秒看一次
      for (const v of [paper.log, rep.log]) if (v?.stale || (v && tick)) { drawLog(v); if (v === rep.log) repEnd(); }
      if (cur?.A && cur.deaf !== !!W.watch?.deaf) foot(); runSub(); runHint(); runMap(); runPeek(); mind(); runTray(); runGo(); runPop(dt); minigames.update({ t: W.t, busy: busy() || ov.on || bk.on }); if (rep.on && (!!rep.o.busy?.() !== rep.busy || (rep.o.note?.() ?? '') !== rep.note || nextNow().k !== rep.nk)) repFoot(); if (rep.on && rep.o.goods && rep.o.goods() !== rep.files) repSide(); W.mods.mouse?.need?.('ui', wants());
      for (const t of [...toasts]) if (!under) { t.seen = (t.seen ?? 0) + dt; if (W.t >= t.end && t.seen >= t.see) drop(t); } else if (t.seen > Math.max(2.5, t.see) && W.t - t.at > 15 && t.end < Infinity) drop(t, true); else t.end += dt;      // 被压着的先等等；已经露过面、又过了一阵的，不再补出来。see：要紧的，窗口被挡着的时候到了点也先不收，至少让你看见这么久
      if (calm !== !!W.reduce) { calm = !!W.reduce; root.classList.toggle('calm', calm); }
    },
  };
}
