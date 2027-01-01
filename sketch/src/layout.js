// 四版布局的总表。地址后面加 ?layout=a|b|c|d 换一版；数据各在自己的文件里，补全的规矩在 layout-kit.js。
import { finish } from 'cw/layout-kit.js';
import a from 'cw/layout-a.js';
import b from 'cw/layout-b.js';
import c from 'cw/layout-c.js';
import e from 'cw/layout-d.js';

export const LAYOUT = { a: finish(a), b: finish(b), c: finish(c), d: finish(e) };
