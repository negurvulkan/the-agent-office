// 演示用的内容，中英文各一份，形状一样：demo-zh.js、demo-en.js。这里只挑一份交出去，用的人不用管是哪一份。
import { EN } from 'cw/lang.js';
const D = await import(EN ? 'cw/demo-en.js' : 'cw/demo-zh.js');
export const { TASK, TODO, LONG, ASK, KEYS, FIRST, okay, READS, TESTS, BG, FIND, HITS, PAGE, SCOUTS, REVIEW, WORK, FLOW, DAYS, CHART, recap, full, build, DIG, LOOK, SAY, TEXT, tool, retitle, SWEEP, QUIZ, LOGIN, SESSIONS, SIDE } = D;
