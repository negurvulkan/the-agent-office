// 说哪种话。代码里照写中文原句，前面加个 zh：zh`已读取 ${n} 个文件`。中文界面原样出来；英文界面拿原句去 en.js 里查，要填的空在那边写成 {}。
// 语言在 index.html 最前头就定好了：网址里的 ?lang=、设置里选过的、系统的。换语言和换布景一样，要重开这一页，所以各模块开头那些常量也能放心用。
export const EN = !document.documentElement.lang.startsWith('zh');
export const LANG = document.documentElement.lang.startsWith('de') ? 'de' : EN ? 'en' : 'zh';
export const NAME = 'The Agent Office';                                          // 这个作品叫什么，中英文都一样。要改名，还有几处写死的：index.html 的标题和开门画面、host/server.mjs、anti-office-plugin/plugin.json
const BOOK = LANG === 'de' ? (await import('cw/de.js')).default : LANG === 'en' ? (await import('cw/en.js')).default : null;
export const lost = new Set();                                                 // en.js 里还没有的原句：先照写中文，测试时翻出来补
const fill = (s, v) => { let o = s[0]; for (let i = 1; i < s.length; i++) o += `${v[i - 1]}${s[i]}`; return o; };
// 同一句中文，英文要分两种说法的：zh.of('单子')`收起`，在 en.js 里写成 '单子|收起'
function say(ctx) {
  const seen = new WeakMap();                                                  // 每一处只查一次，记在它自己那几截原文上
  return (s, ...v) => {
    if (!BOOK) return fill(s, v);
    let e = seen.get(s); if (e === undefined) { const k = s.join('{}'); e = BOOK[ctx + k] ?? BOOK[k] ?? null; if (e === null) lost.add(ctx + k); else if (typeof e === 'string') e = e.split('{}'); seen.set(s, e); }
    return e === null ? fill(s, v) : typeof e === 'function' ? e(...v) : fill(e, v);
  };
}
const ways = new Map();
export const zh = Object.assign(say(''), { of: ctx => { if (!ways.has(ctx)) ways.set(ctx, say(ctx + '|')); return ways.get(ctx); } });
// 按字数截断的地方：英文一个字母只有半个汉字宽，多留一些
export const chars = n => (EN ? Math.round(n * 1.8) : n);
// 小模组裁短、遮掉的地方写的是中文记号（claudeoffice/hooks/trim.ts、mask.ts），英文界面在进门时换掉。translate.js 数全文有多长，两种写法都认
const MARKS = LANG === 'de'
  ? [[/…\[共 (\d+) 字(?:，(\d+) 行)?\]/g, (_, n, l) => `…[${n} Zeichen${l ? `, ${l} Zeilen` : ''}]`], [/\[一段数据，共 (\d+) 字\]/g, '[Daten, $1 Zeichen]'], [/\[遮掉\]/g, '[verborgen]'], [/\[没能检查有没有钥匙，没送\]/g, '[nicht gesendet, Schlüsselprüfung fehlgeschlagen]'], [/\[太深，没记\]/g, '[…]']]
  : [[/…\[共 (\d+) 字(?:，(\d+) 行)?\]/g, (_, n, l) => `…[${n} characters${l ? `, ${l} lines` : ''}]`], [/\[一段数据，共 (\d+) 字\]/g, '[data, $1 characters]'], [/\[遮掉\]/g, '[hidden]'], [/\[没能检查有没有钥匙，没送\]/g, '[not sent, couldn’t check it for keys]'], [/\[太深，没记\]/g, '[…]']];
export const relabel = EN ? s => MARKS.reduce((t, [a, b]) => t.replace(a, b), s) : s => s;
