// 演示用的内容：一个后端工程师真会交给它的大任务——把结账服务从支付接口 v1 迁到 v2。
// 大屏上写的、台上摆出来的、点"预览"打开的，是同一份东西。你在提问里怎么选，代码和总结就跟着变。
// 接口、网址、人数、金额都是编的示范数据。
import { PAL } from 'cw/core.js';

export const TASK = '把结账服务从支付接口 v1 迁到 v2。v1 月底停用，要求不停机、金额一分不差、能一键回滚。先摸清现状再动手，改完分头审一遍。';
export const TODO = ['摸清哪些地方在用 v1', '对照两版接口的差别', '定上线方式和旧单退款', '写 v2 客户端和统一入口', '改金额、退款、回调', '加数据库迁移和测试', '分二十路审查', '改掉审查找到的问题', '对账，写切换和回滚手册'];
export const LONG = ['搭四版布局：十五个工位和总管位', '重拍图，更新方案和说明，打包', '请五位新人验收，改挑出的毛病', '甲版三排工位对齐，另外三版也查', '撤掉领取台，输出内容摆上环台', '待办板装得下长清单，按 E 看全', '鼠标隐藏转视角，界面打开才放出来', '提问不打断，头顶冒气泡，走近按 E', '走近她发新消息、插话', '试玩复查这几处改动', '更新方案，核实说法，主角改成自制', '重拍图，重新打包，四版再验证'];      // 写不进板子的长清单

// ---------- 提问 ----------
export const ASK = [
  { header: '上线方式', question: 'v2 怎么上线？', multiSelect: false, options: [
    { label: '按比例放量', description: '先放 5% 的订单，对账没问题再到 25%、100%' },
    { label: '两边一起跑', description: '两个接口都算一遍，先只认 v1 的结果，对上了再切' },
    { label: '一次切过去', description: '最快。出了问题影响所有人，要靠回滚' },
  ] },
  { header: '旧单退款', question: '在 v1 付的旧订单，退款走哪边？', multiSelect: false, options: [
    { label: '退回原来的通道', description: 'v1 的退款接口停用后还能再用 90 天' },
    { label: '都走新接口', description: '要先把半年内 77 万条旧单号换成 v2 的编号' },
  ] },
];
const WAY = {      // 选项的代号 → 她怎么复述、开关文件里怎么写、总结里怎么写
  ratio: { pick: '按比例放量', say: '先放 5%，对账没问题再到 25%、100%', set: ['percent: 5,              // 多少订单走 v2', 'steps: [5, 25, 100],     // 对账没问题，一档一档往上放'], now: '开关现在放在 5%', steps: ['发版，开关保持 5%，看一天对账', '没有差额就到 25%，再看一天，然后 100%'] },
  shadow: { pick: '两边一起跑', say: '两边一起跑，先只认 v1 的结果，对上了再切', set: ['percent: 0,              // 多少订单走 v2', 'shadow: true,            // true = 两边都算，只认 v1', 'steps: [0, 100],'], now: '现在是两边都算，只认 v1', steps: ['发版，两边一起跑三天，每天看差额', '三天差额都是 0，再把 `percent` 改成 100'] },
  all: { pick: '一次切过去', say: '一次切过去，开关留着，随时能退回来', set: ['percent: 100,            // 多少订单走 v2'], now: '开关放在 100%，发版就全部走 v2', steps: ['挑下单最少的时段发版，有人守着看', '前两个小时每十分钟对一次账'] },
  old: { pick: '退回原来的通道', say: '旧单退款走原来的通道', end: '全部走 v2 满一周，删掉 v1 的下单代码；退款那部分留到 3 月 31 日', key: 'v1 的密钥还留着：旧单退款要用到 3 月 31 日。' }, new: { pick: '都走新接口', say: '旧单退款也走新接口，我先把单号换过去', end: '全部走 v2 满一周，再删 v1 的代码、撤 v1 的密钥', key: 'v1 的密钥还留着，全部切完再撤。' },
};
export const KEYS = Object.fromEntries(Object.entries(WAY).map(([k, v]) => [v.pick, k]));
export const FIRST = ['ratio', 'old'];                                          // 没选、或者自己写了别的：先按这两样做
export const okay = (ways, own) => `${own ? `你写的"${own}"我记下了。草图里先照这样做：` : '好，'}${WAY[ways[0]].say}；${WAY[ways[1]].say}。开始写。`;

// ---------- 代码 ----------
const V1 = `import { createHash } from 'node:crypto';

const KEY = process.env.PAY_V1_KEY!;
const md5 = (s: string) => createHash('md5').update(s).digest('hex');

export interface V1Charge { no: string; paid: boolean; cents: number }

/** 老接口：金额用元，签名用 MD5。月底停用 */
export const payV1 = {
  charge({ orderId, amount, token }): Promise<V1Charge> {
    const yuan = parseFloat(amount).toFixed(2);
    return post('/pay', { orderId, yuan, token, sign: md5(orderId + yuan + KEY) });
  },
  refund(no: string, yuan: number, reason: string) {
    return post('/refund', { no, yuan, reason, sign: md5(no + yuan + KEY) });
  },
  list(day: string): Promise<V1Charge[]> {
    return post('/list', { day, sign: md5(day + KEY) });
  },
};`;
const CHECKOUT = `import { Router } from 'express';
import { payV1 } from '../pay/client-v1';
import { orders } from '../db/orders';

export const checkout = Router();

checkout.post('/checkout', async (req, res) => {
  const order = await orders.create(req.body);
  const r = await payV1.charge({ orderId: order.id, amount: order.total, token: req.body.token });
  if (!r.paid) return res.status(402).json({ error: '付款没成功' });

  await orders.markPaid(order.id, r.no);
  res.json({ id: order.id });
});`;
const REFUND = `import { Router } from 'express';
import { payV1 } from '../pay/client-v1';
import { orders } from '../db/orders';

export const refunds = Router();

refunds.post('/orders/:id/refund', async (req, res) => {
  const order = await orders.get(req.params.id);
  await payV1.refund(order.payNo, order.total, req.body.reason);
  await orders.markRefunded(order.id);
  res.json({ ok: true });
});`;
const HOOK = `import { createHash } from 'node:crypto';
import { orders } from '../db/orders';

export function verify(raw: string, header: string): boolean {
  const want = createHash('md5').update(raw + process.env.PAY_V1_KEY).digest('hex');
  return want === header;
}

export async function onPayEvent(raw: string, header: string) {
  if (!verify(raw, header)) throw new Error('签名不对');
  const e = JSON.parse(raw);
  if (e.type === 'paid') await orders.markPaid(e.orderId, e.no);
}`;
const MONEY = `export type Currency = 'CNY' | 'USD' | 'EUR' | 'JPY' | 'KRW';

/** v1 用元，v2 用最小的货币单位 */
export function toMinor(amount: string, currency: Currency): number {
  return Math.round(parseFloat(amount) * 100);
}

/** 反过来换算，退回 v1 的时候用 */
export function toMajor(minor: number, currency: Currency): number {
  return minor / 100;
}`;
const RECON = `import { payV1 } from '../pay/client-v1';
import { payments } from '../db/payments';
import { alarm } from '../log';

/** 每晚两点跑：把昨天的收款和支付方的流水逐笔对 */
export async function reconcile(day: string) {
  const ours = await payments.byDay(day), theirs = await payV1.list(day);
  const miss = ours.filter(p => !theirs.some(t => t.no === p.payNo));
  if (miss.length) await alarm(\`\${day} 有 \${miss.length} 笔对不上\`);
}`;
export const READS = [['src/pay/client-v1.ts', V1], ['src/routes/checkout.ts', CHECKOUT], ['src/routes/refund.ts', REFUND], ['src/webhooks/pay.ts', HOOK], ['src/jobs/reconcile.ts', RECON]].map(([path, text]) => ({ path, text }));
// 十二个测试文件，一口气读完
const CASES = [['checkout', '下单', ['付款成功后订单变成已付', '余额不够时提示换卡', '同一单只能付一次']], ['refund', '退款', ['付过的能退', '没付过的不能退', '退完状态变成已退款']], ['webhook', '回调', ['签名对的收下', '签名错的退回', '重复的只记一次']], ['coupon', '优惠券', ['满减先算', '不能减成负数']], ['invoice', '发票', ['金额和订单一致', '退款后开红字']], ['currency', '货币', ['人民币两位小数', '美元两位小数']], ['retry', '重试', ['超时后重试一次', '第二次失败就报错']], ['ledger', '账本', ['借贷相等', '按天汇总']], ['limits', '限额', ['单笔不超过五万', '一天不超过二十万']], ['timeout', '超时', ['八秒没回就断开']], ['address', '地址', ['海外单要填邮编']], ['report', '报表', ['按货币分开算', '不含退款单']]];
export const TESTS = CASES.map(([f, name, l]) => ({ path: `test/${f}.test.ts`, text: `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { setup } from './helpers';\n\n${l.map((s, i) => `test('${name}：${s}', async () => {\n  const { api, order } = await setup('${f}-${i + 1}');\n  const r = await api.post('/${f}', order);\n  assert.equal(r.status, ${/不能|错的|不够|失败|超/.test(s) ? 409 : 200});\n});`).join('\n\n')}` }));

const CLIENT = `import { createHmac, randomUUID } from 'node:crypto';
import { toMinor, type Currency } from './money';

const BASE = process.env.PAY_V2_URL ?? 'https://pay.example.com/v2';
const TIMEOUT = 8_000;

export interface ChargeInput {
  orderId: string;
  amount: string;                    // 用文字传，如 "19.90"
  currency: Currency;
  token: string;
}
export interface ChargeResult {
  id: string;
  status: 'succeeded' | 'pending' | 'failed';
  capturedMinor: number;
}

export class PayError extends Error {
  constructor(readonly code: string, readonly retryable: boolean) {
    super(\`pay-v2: \${code}\`);
  }
}

async function call<T>(path: string, body: unknown, key: string): Promise<T> {
  const payload = JSON.stringify(body);
  const sign = createHmac('sha256', process.env.PAY_V2_SECRET!).update(payload).digest('hex');

  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'idempotency-key': key,        // 同一个编号，对方只办一次
      'x-signature': sign,
    },
    body: payload,
    signal: AbortSignal.timeout(TIMEOUT),
  });

  if (res.ok) return (await res.json()) as T;
  const { code = 'unknown' } = await res.json().catch(() => ({}));
  throw new PayError(code, res.status >= 500 || res.status === 429);
}

export const payV2 = {
  charge: (input: ChargeInput) =>
    call<ChargeResult>('/charges', {
      order_id: input.orderId,
      amount: toMinor(input.amount, input.currency),
      currency: input.currency,
      source: input.token,
    }, \`charge:\${input.orderId}\`),

  refund: (id: string, minor: number, no: string) =>
    call<{ id: string }>(\`/charges/\${id}/refunds\`, { amount: minor, refund_no: no },
      \`refund:\${id}:\${randomUUID()}\`),
};`;
const BACK = {
  old: `/** 在 v1 付的退回 v1，新单走 v2 */
export async function refund(id: string, minor: number, no: string, currency: Currency) {
  if (id.startsWith('v1_')) {
    return payV1.refund(id.slice(3), toMajor(minor, currency), no);
  }
  return payV2.refund(id, minor, no);
}`,
  new: `/** 旧单先换成 v2 的编号，再统一走 v2 */
export async function refund(id: string, minor: number, no: string) {
  const to = id.startsWith('v1_') ? await legacyIds.toV2(id) : id;
  return payV2.refund(to, minor, no);
}`,
};
const IDS = `import { db } from '../db';

/** 旧单号换成 v2 的编号。对照表由支付方给，存在 legacy_ids 里 */
export const legacyIds = {
  async toV2(id: string): Promise<string> {
    const row = await db.one('select v2_id from legacy_ids where v1_id = $1', [id]);
    if (!row) throw new Error(\`旧单号还没换过：\${id}\`);
    return row.v2_id;
  },
};`;
const gate = (way, both) => `import { payV1, type V1Charge } from './client-v1';
import { payV2, PayError, type ChargeInput, type ChargeResult } from './client-v2';${way === 'new' ? "\nimport { legacyIds } from './legacy-ids';" : ''}${both || way === 'old' ? `\nimport { ${[both && 'toMinor', way === 'old' && 'toMajor, type Currency'].filter(Boolean).join(', ')} } from './money';` : ''}
import { rollout } from '../../config/rollout';
import { log${both ? ', alarm' : ''} } from '../log';

/** 一笔订单走哪边，只看订单号：重试不会换边 */
export function useV2(orderId: string): boolean {
  if (rollout.kill) return false;
  let h = 0;
  for (const c of orderId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 100 < rollout.percent;
}

export async function charge(input: ChargeInput): Promise<ChargeResult> {
  if (!useV2(input.orderId)) return payV1.charge(input);

  try {
    return await payV2.charge(input);
  } catch (e) {
    if (!(e instanceof PayError) || !e.retryable) throw e;
    log.warn('pay-v2 retry', { orderId: input.orderId, code: e.code });
    return payV2.charge(input);      // 编号没变，不会扣两次
  }
}

${BACK[way]}`;
const roll = way => `import { live } from '../src/config-center';

/** 放量开关。存在配置中心里，改了十秒内生效，不用重新发版 */
export const rollout = live('pay-rollout', {
  kill: false,             // 一键回滚：true = 全部走 v1
  ${WAY[way].set.join('\n  ')}
});`;
const SQL = `-- 0042：收款表加上 v2 要用的列。先加列，再建索引，最后分批补数据，全程不锁表
ALTER TABLE payments
  ADD COLUMN charge_id      text,
  ADD COLUMN paid_minor     bigint,
  ADD COLUMN refunded_minor bigint   NOT NULL DEFAULT 0,
  ADD COLUMN pay_version    smallint NOT NULL DEFAULT 1;

CREATE UNIQUE INDEX CONCURRENTLY payments_charge_id_key
  ON payments (charge_id);

-- 旧单补数据：一次两千条，跑到没有为止
WITH batch AS (
  SELECT id FROM payments
  WHERE charge_id IS NULL
  ORDER BY id
  LIMIT 2000
  FOR UPDATE SKIP LOCKED
)
UPDATE payments p
SET charge_id  = 'v1_' || p.pay_no,
    paid_minor = round(p.amount * CASE p.currency
                   WHEN 'JPY' THEN 1 WHEN 'KRW' THEN 1 ELSE 100 END)
FROM batch b
WHERE p.id = b.id;`;
const SPEC = `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toMinor } from '../../src/pay/money';
import { charge, useV2 } from '../../src/pay/gateway';
import { rollout } from '../../config/rollout';
import { api, paidOrder } from '../helpers';

test('金额：元转成分，一分不差', () => {
  assert.equal(toMinor('19.9', 'CNY'), 1990);
  assert.equal(toMinor('0.01', 'USD'), 1);
  assert.throws(() => toMinor('1.234', 'CNY'));
});

test('入口：同一个订单号，每次都走同一边', () => {
  const first = useV2('A1001');
  for (let i = 0; i < 100; i++) assert.equal(useV2('A1001'), first);
});

test('入口：拉下开关，全部走 v1', async () => {
  rollout.kill = true;
  assert.equal(useV2('A1001'), false);
  const r = await charge({ orderId: 'A1001', amount: '88.00', currency: 'CNY', token: 't' });
  assert.match(r.id, /^v1_/);
});

test('退款：超过原单的要拒绝', async () => {
  const order = await paidOrder('100.00');
  const r = await api.post(\`/orders/\${order.id}/refund\`, { amount: '100.01' });
  assert.equal(r.status, 409);
});`;

// 一处改动：整份文件里哪几行换成哪几行。text 是改完的样子，行号是真的
const LANG = p => p.split('.').pop();
const edit = (path, was, del, add) => { if (!was.includes(del)) throw new Error(`${path} 里没有要改的那几行`); const text = was.replace(del, () => add); return { path, lang: LANG(path), op: 'edit', whole: true, text, del: del.split('\n'), add: add.split('\n') }; }, make = (path, text) => ({ path, lang: LANG(path), op: 'create', text });

// ---------- 命令和输出 ----------
const GREP = { cmd: 'rg -c "payV1|client-v1" src', out: `src/admin/orders.ts:3
src/jobs/reconcile.ts:2
src/pay/client-v1.ts:1
src/routes/checkout.ts:2
src/routes/refund.ts:2` };
const CHECK = 'npx tsc --noEmit', bad1 = text => { const l = text.split('\n'), n = l.findIndex(s => s.includes('return payV1.charge')); return `src/pay/gateway.ts(${n + 1},${l[n].indexOf('return') + 1}): error TS2739:
  Type 'V1Charge' is missing the following properties
  from type 'ChargeResult': id, status, capturedMinor

Found 1 error in src/pay/gateway.ts:${n + 1}`; };      // 报错的行号照真的来
const ALL = 'npm test', sums = o => { const l = Object.entries({ ...o, 其余: 136 }), n = l.reduce((a, [, k]) => a + k, 0); return [l.map(([k, v]) => `✔ ${k} ${v} 项`), n]; };
const tests = o => { const [l, n] = sums(o); return `${l.join('\n')}\n\n${n} 项，通过 ${n}，失败 0`; }, tests1 = () => { const [l, n] = sums({ 下单: 38, 退款: 25, 回调: 17, 金额换算: 15 }); return `${l.filter(s => !s.includes('退款')).join('\n')}\n✖ 退款：超过原单的要拒绝\n    期望 409，实际 200\n\n${n} 项，通过 ${n - 1}，失败 1`; };
export const BG = { id: 'b1', name: '跑全套测试', cmd: ALL, tail: tests1() };
const MONEYS = '41,902,337.18', RECON2 = { cmd: 'node scripts/reconcile.mjs --days 30', out: `读取最近 30 天，128,406 笔
v1 合计   ${MONEYS}
v2 合计   ${MONEYS}
差额               0.00
✔ 全部对上，写入 reports/对账结果.csv、金额对比.png` };
const MAPS = { cmd: 'node scripts/map-legacy-ids.mjs', out: `要换的旧单    770,214 条
支付方返回    770,214 条
没换成              0 条
✔ 写入 legacy_ids 表` };
// 改了多少行，照上面这些文件真的数出来
const stat = l => { const c = l.map(f => (f.op === 'edit' && f.del ? [f.path, f.add.length, f.del.length] : [f.path, f.text.split('\n').length, 0])), w = Math.max(...c.map(x => x[0].length)), sum = i => c.reduce((a, x) => a + x[i], 0); return `${c.map(([p, a, d]) => ` ${p.padEnd(w)} | ${String(a + d).padStart(3)} ${'+'.repeat(Math.ceil(a / 8))}${'-'.repeat(Math.ceil(d / 8))}`).join('\n')}\n ${c.length} files changed, ${sum(1)} insertions(+), ${sum(2)} deletions(-)`; };
export const FIND = '支付接口 v2 迁移 防重复扣款';
export const HITS = [
  { title: '支付接口 v2：从 v1 迁移', url: 'pay.example.com/docs/v2/migrate' },
  { title: '防重复扣款：编号怎么起', url: 'pay.example.com/docs/v2/idempotency' },
  { title: '部分退款和多次退款', url: 'pay.example.com/docs/v2/refunds' },
  { title: '回调签名换成 HMAC-SHA256', url: 'pay.example.com/docs/v2/webhooks' },
  { title: '不停机换支付接口的几种办法', url: 'example.org/zero-downtime-payments' },
  { title: '各国货币有几位小数', url: 'example.com/currency-minor-units' },
];
export const PAGE = { title: HITS[0].title, url: HITS[0].url };

// ---------- 小助手：名字、派的活、先用什么、在看什么、交回来一句话、第几秒做完。中英文都有，起什么就显示什么 ----------
// tok：用了多少 token；step：在工作流的哪个阶段，要真跑一遍的算"实测"，只看不跑的算"审查"
const crew = (k, l) => l.map(([name, what, tool, text, said, at, bad], i) => ({ id: k + i, name, what, tool, text, said, at, tok: Math.round(6e4 + at * 3100 + (i * 7919 % 43) * 900), step: tool === 'run' ? '实测' : '审查', state: bad ? 'stop' : 'done' }));
export const SCOUTS = crew('e', [
  ['map-legacy-payment-callsites', '找出所有还在用 v1 的地方', 'search', 'rg payV1', '5 个文件 10 处，后台页面也在用', 13],
  ['compare-v1-v2-refund-semantics', '两版退款的规则哪里不一样', 'read', 'docs/v2/refunds', 'v2 能部分退款，v1 只能全退', 15.5],
  ['trace-webhook-signature-flow', '回调验签走了哪几步', 'read', 'src/webhooks/pay.ts', 'v1 用 MD5，v2 要换成 HMAC', 17],
  ['audit-idempotency-and-retries', '现在靠什么防重复扣款', 'run', 'rg -n retry src', '只靠按钮变灰，后端没有防', 18.5],
  ['查金额精度', '元和分在哪些地方换算', 'read', 'src/pay/money.ts', '有 3 处在用小数算钱', 20],
  ['查对账脚本', '每晚对账要用哪些字段', 'read', 'src/jobs/reconcile.ts', '要多记一列 charge_id', 21.5],
]);
export const REVIEW = crew('r', [
  ['review-amount-rounding-edge-cases', '四舍五入会不会差一分', 'run', 'node scripts/round.mjs', '一万组金额，没有差', 16],
  ['verify-idempotency-key-reuse', '重试会不会扣两次、退两次', 'read', 'src/pay/client-v2.ts', '退款的编号里混了随机数，重试会退两次', 36],
  ['review-currency-minor-units', '没有小数位的货币算得对吗', 'read', 'src/pay/money.ts', '日元、韩元会多收一百倍', 25],
  ['check-partial-and-over-limit-refund', '部分退款、超额退款', 'write', 'test/refund-limit.ts', '超额的都拦住了', 21],
  ['audit-webhook-replay-protection', '旧回调重发一遍会怎样', 'run', 'node replay.mjs', '没有查时间，旧的也收', 46],
  ['review-feature-flag-kill-switch', '拉下开关是不是全走 v1', 'read', 'config/rollout.ts', '拉下开关，全部走 v1', 14.5],
  ['simulate-gateway-outage-fallback', '新接口挂了会怎样', 'run', 'node chaos.mjs --down v2', '八秒超时，报错说得清', 33],
  ['inspect-secrets-and-log-redaction', '日志里有没有密钥和卡号', 'search', 'rg log src/pay', '没有漏', 28],
  ['compare-ledger-before-after', '新旧两边的账对不对得上', 'run', 'node compare.mjs', '抽查 5,000 笔，都对得上', 40],
  ['check-db-migration-lock-time', '改表会不会卡住下单', 'run', 'psql -f 0042_pay_v2.sql', '最长锁 40 毫秒', 18.5],
  ['verify-rollback-restores-v1', '回滚以后真的回到旧版吗', 'run', 'node rollback.mjs', '8 秒内全部回到 v1', 38],
  ['核对接口文档', '字段和新文档一条条对', 'read', 'docs/v2/charges', '26 个字段都对上了', 23],
  ['核实重复扣款', '同时点两次付款', 'run', 'node double-click.mjs', '只扣一次', 31],
  ['试沙箱真付一笔', '用沙箱走完整的一单', 'run', 'curl sandbox/charges', '沙箱连不上，试了 3 次', 29.5, true],
  ['查并发下单', '两百个人同时付款', 'run', 'node load.mjs --rps 200', '没有串单', 43],
  ['看监控和告警', '出错了多久能发现', 'read', 'ops/alerts.yml', '一分钟内会告警', 48],
  ['对报错文案', '付款失败时用户看到什么', 'read', 'src/i18n/zh.json', '都说得清，没有露内部代号', 50],
  ['check-old-app-compatibility', '旧版客户端还能不能付', 'run', 'node old-apps.mjs', '三个旧版本都能付', 52],
  ['trace-timeout-and-retry-storms', '超时后会不会越试越多', 'think', '画出重试的路线', '最多重试一次', 54],
  ['复查删掉的代码', '有没有删了还在用的', 'search', 'rg toYuan src', '没有', 56],
]);
export const WORK = { id: 'w1', name: 'review-pay-v2', what: '二十路审查，分头看同一次改动', steps: [{ name: '审查' }, { name: '实测' }] };      // 二十路审查是一个工作流，分两个阶段一起跑
const FOUND = { money: 'r2', key: 'r1', replay: 'r4' };                        // 找到真问题的是哪三个：一报上来，她当场去改

// ---------- 图 ----------
const label = (g, px, w = 700) => { g.font = `${w} ${px}px 'Noto Sans SC','Microsoft YaHei UI',sans-serif`; };
// 现在的结账流程：她动手前先看的那张
export const FLOW = { path: 'docs/结账流程.png', name: '结账流程.png', draw(g, w, h) {
  const u = Math.min(w / 16, h / 9), ox = (w - 16 * u) / 2, oy = (h - 9 * u) / 2, X = x => ox + x * u, Y = y => oy + y * u; g.fillStyle = '#FFFDF7'; g.fillRect(0, 0, w, h); g.lineJoin = g.lineCap = 'round'; g.textBaseline = 'middle';
  const box = (x, y, bw, t, fill = '#fff', ink = PAL.navy) => { g.fillStyle = fill; g.strokeStyle = PAL.navy; g.lineWidth = u * 0.07; g.beginPath(); g.roundRect(X(x), Y(y), bw * u, 1.5 * u, u * 0.22); g.fill(); g.stroke(); g.fillStyle = ink; g.textAlign = 'center'; label(g, u * 0.52); g.fillText(t, X(x + bw / 2), Y(y + 0.77)); };
  const line = (pts, c = PAL.navy) => { g.strokeStyle = g.fillStyle = c; g.lineWidth = u * 0.08; g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(X(x), Y(y)) : g.moveTo(X(x), Y(y)))); g.stroke(); const [a, b] = pts.slice(-2), r = Math.atan2(b[1] - a[1], b[0] - a[0]), z = u * 0.28; g.beginPath(); g.moveTo(X(b[0]), Y(b[1])); for (const q of [0.45, -0.45]) g.lineTo(X(b[0]) - Math.cos(r + q) * z, Y(b[1]) - Math.sin(r + q) * z); g.closePath(); g.fill(); };
  g.fillStyle = PAL.navy; g.textAlign = 'left'; label(g, u * 0.66); g.fillText('结账流程（现在）', X(0.9), Y(1)); box(0.9, 2.3, 2.7, '购物车'); box(5, 2.3, 2.9, '结账服务', PAL.apricot); box(9.6, 2.3, 4.4, '支付接口 v1', PAL.ember, PAL.milk); box(9.6, 6, 2.6, '回调'); box(5, 6, 2.9, '入账'); box(0.9, 6, 2.7, '每晚对账');
  line([[3.7, 3.05], [4.85, 3.05]]); line([[8, 3.05], [9.45, 3.05]]); line([[10.9, 3.9], [10.9, 5.85]]); line([[9.5, 6.75], [8.05, 6.75]]); line([[4.9, 6.75], [3.75, 6.75]]); line([[6.45, 3.9], [6.45, 4.95], [13.2, 4.95], [13.2, 3.95]], '#C2415A');
  g.fillStyle = '#C2415A'; label(g, u * 0.42); g.textAlign = 'center'; g.fillText('退款', X(8.4), Y(4.6)); g.fillStyle = PAL.ember; g.textAlign = 'left'; g.fillText('月底停用', X(14.2), Y(3.07)); g.textAlign = 'left'; g.textBaseline = 'alphabetic';
} };
// 近 30 天每天收多少：两个接口各算一遍。按总数摊到每一天，周末多一点
const SHARE = Array.from({ length: 30 }, (_, i) => 1 + 0.16 * Math.sin(i * 0.9) + 0.09 * Math.sin(i * 2.3 + 1) + ([5, 6].includes(i % 7) ? 0.34 : 0)), SUM = SHARE.reduce((a, b) => a + b, 0), TOTAL = 4190233718, COUNT = 128406;
export const DAYS = (() => { const now = new Date(), l = SHARE.map((s, i) => ({ d: new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30 + i), fen: Math.round(TOTAL * s / SUM), n: Math.round(COUNT * s / SUM) })); l[29].fen += TOTAL - l.reduce((a, x) => a + x.fen, 0); l[29].n += COUNT - l.reduce((a, x) => a + x.n, 0); return l.map(x => ({ ...x, day: `${x.d.getMonth() + 1}-${String(x.d.getDate()).padStart(2, '0')}` })); })();
const yuan = fen => (fen / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const CHART = { path: 'reports/金额对比.png', name: '金额对比.png', draw(g, w, h) {
  const u = Math.min(w / 16, h / 9), l = w * 0.075, r = w * 0.965, t = h * 0.27, b = h * 0.86, max = 200, step = (r - l) / 30, y = v => b - (b - t) * v / max; g.fillStyle = '#FFFDF7'; g.fillRect(0, 0, w, h); g.textBaseline = 'middle'; g.textAlign = 'left';
  g.fillStyle = PAL.navy; label(g, u * 0.62); g.fillText('近 30 天收款，两个接口各算一遍', l, h * 0.09); label(g, u * 0.36, 500); g.fillStyle = PAL.orange; g.fillRect(l, h * 0.168, u * 0.34, u * 0.34); g.fillStyle = PAL.navy; g.fillText('v1', l + u * 0.5, h * 0.19); g.beginPath(); g.arc(l + u * 1.75, h * 0.19, u * 0.13, 0, 7); g.fill(); g.fillText('v2', l + u * 2.02, h * 0.19); g.textAlign = 'right'; label(g, u * 0.5); g.fillText('差额 0.00 元', r, h * 0.185);
  for (const v of [0, 50, 100, 150, 200]) { g.fillStyle = v ? 'rgba(30,42,90,.12)' : PAL.navy; g.fillRect(l, y(v) - 1, r - l, v ? 1.5 : 2.5); g.fillStyle = '#5A618A'; label(g, u * 0.3, 500); g.fillText(v ? `${v} 万` : '0', l - u * 0.14, y(v)); }
  DAYS.forEach((d, i) => { const v = d.fen / 1e6, x = l + step * i; g.fillStyle = PAL.orange; g.beginPath(); g.roundRect(x + step * 0.16, y(v), step * 0.68, b - y(v), [u * 0.07, u * 0.07, 0, 0]); g.fill(); g.fillStyle = PAL.navy; g.beginPath(); g.arc(x + step / 2, y(v), u * 0.095, 0, 7); g.fill(); if (i % 5 === 0 || i === 29) { g.fillStyle = '#5A618A'; g.textAlign = 'center'; label(g, u * 0.3, 500); g.fillText(d.day, x + step / 2, b + u * 0.36); } });
  g.textAlign = 'left'; g.textBaseline = 'alphabetic';
} };

// ---------- 做出来的文件 ----------
const FIXED = [['日元、韩元会多收一百倍', '这两种货币没有小数位，原来一律乘 100。现在每种货币几位小数单独列，写错位数的直接拒绝。', 'src/pay/money.ts'], ['退款重试会退两次', '防重复的编号里混了随机数，每次重试都当成新的一笔。现在直接用退款单号，重试多少次都只退一笔。', 'src/pay/client-v2.ts'], ['旧回调能重放', '只验了签名，没看时间。现在超过五分钟的一律不收。', 'src/webhooks/pay.ts']];
const steps = w => `# 切换步骤

> 你选的是：${WAY[w[0]].pick}；旧单退款${w[1] === 'old' ? '退回原来的通道' : '走新接口'}。

## 开始之前

- 值班的人和财务都知道今天要切
- 《回滚手册》打开放在手边
- 每晚的自动对账改成两边都对（现在只认 v1）
- 人工在沙箱里付一笔小额的（这次没测成）

## 一步步来

1. 跑数据库迁移 \`0042_pay_v2.sql\`，大约 6 分钟，不影响下单
2. ${WAY[w[0]].steps[0]}
3. ${WAY[w[0]].steps[1]}
4. ${WAY[w[1]].end}

## 每一步看三个数

| 看什么 | 正常 | 不正常就停 |
| --- | --- | --- |
| 付款成功率 | 97% 以上 | 低于 95% |
| 两边差额 | 0.00 | 不是 0 |
| 平均耗时 | 1.2 秒以内 | 超过 3 秒 |
`;
const rollback = w => `# 回滚手册

## 一键回滚

在配置中心把 \`pay-rollout\` 的 \`kill\` 改成 \`true\`，十秒内新订单全部回到 v1，不用重新发版。

\`\`\`ts
kill: true,              // 只改这一项，别的不动
\`\`\`

## 拉下开关以后

1. 看一眼付款成功率，应该在一分钟内恢复
2. 已经在 v2 付掉的单不用动，退款照样走 v2
3. ${w[1] === 'old' ? '旧单的退款一直走 v1，不受影响' : '旧单的编号已经换过，退款仍然走 v2'}
4. 把出问题那段时间的订单号留下，再查原因

## 什么时候不能只靠开关

- 数据库迁移失败：先停在当前这一批，不要倒回去删列
- v1 已经停用以后：开关拉下来也没有用，只能修 v2
`;
const csv = () => ['日期,笔数,v1 合计,v2 合计,差额', ...DAYS.map(d => `${d.day},${d.n},${(d.fen / 100).toFixed(2)},${(d.fen / 100).toFixed(2)},0.00`), `合计,${COUNT},${(TOTAL / 100).toFixed(2)},${(TOTAL / 100).toFixed(2)},0.00`].join('\n');
const report = w => `<!DOCTYPE html>
<html lang="zh-CN">
<meta charset="utf-8">
<title>上线前检查</title>
<style>
  body  { margin: 0 auto; max-width: 860px; padding: 34px 26px 60px;
          background: #FFF8EC; color: #1E2A5A;
          font: 500 15px/1.65 system-ui, "Microsoft YaHei UI", sans-serif; }
  h1    { font-size: 30px; margin: 0; }
  h2    { font-size: 20px; margin: 34px 0 10px; }
  .nums { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
          gap: 12px; margin: 22px 0 0; }
  .nums div { background: #fff; border-radius: 12px; padding: 14px 16px; }
  .nums b   { display: block; font-size: 28px; line-height: 1.3; }
  li    { margin: 0 0 12px; }
  code  { background: #FFE8D0; border-radius: 5px; padding: 1px 6px; }
  table { width: 100%; border-collapse: collapse; background: #fff;
          border-radius: 12px; overflow: hidden; }
  td    { padding: 8px 12px; border-top: 1px solid #F3E6D3; vertical-align: top; }
  .ok   { color: #137A58; }
  .bad  { color: #B5122F; background: #FFE9EC; }
</style>
<h1>上线前检查</h1>
<p>结账服务，支付接口 v1 换到 v2。${WAY[w[0]].now}。</p>
<div class="nums">
  <div><b>238</b>项测试，全部通过</div>
  <div><b>0.00</b>元差额，近 30 天 ${COUNT.toLocaleString('en-US')} 笔</div>
  <div><b>${REVIEW.filter(r => r.state === 'done').length} / ${REVIEW.length}</b>路审查跑完</div>
  <div><b>3</b>个真问题，都改好了</div>
</div>
<h2>改好的三个问题</h2>
<ol>
${FIXED.map(([a, b, f]) => `  <li><b>${a}。</b>${b}<br><code>${f}</code></li>`).join('\n')}
</ol>
<h2>二十路审查</h2>
<table>
${REVIEW.map(r => `  <tr${r.state === 'stop' ? ' class="bad"' : ''}><td${r.state === 'stop' ? '' : ' class="ok"'}>${r.state === 'stop' ? '✖' : '✔'}</td><td>${r.name}</td><td>${r.what}</td><td>${r.said}${Object.values(FOUND).includes(r.id) ? '。<b>已经改好</b>' : ''}</td></tr>`).join('\n')}
</table>`;
export const recap = (ways, own) => [`结账服务已经能走新支付接口，旧接口随时能一键切回去。${WAY[ways[0]].now}，还没有上线，等你点头。`, `238 项测试都过了，30 天的账两边对得上。二十路审查找到 3 个真问题，都改好了。${own ? `你另外写的"${own}"这次没照着做，要的话跟我说一声。` : ''}`];
export const full = (ways, own) => `## 结论

结账服务已经能走新支付接口 v2，旧接口 v1 随时能一键切回去。**还没有上线**：${WAY[ways[0]].now}，等你点头再发。

- 全套测试 238 项，都过了
- 最近 30 天 128,406 笔订单，两个接口各算一遍，差额 0.00 元
- 二十路审查跑完十九路，找到 3 个真问题，都改好了；有一路没跑成，见最后一节

## 改了什么

| 文件 | 做了什么 |
| --- | --- |
| \`src/pay/client-v2.ts\` | 新接口的客户端：签名、超时、防重复扣款 |
| \`src/pay/gateway.ts\` | 统一入口。一笔订单走哪边只看订单号，重试不会换边${ways[0] === 'shadow' ? '；两边一起跑时，v2 只试算，对不上就报警' : ''} |${ways[1] === 'new' ? '\n| `src/pay/legacy-ids.ts` | 旧单号换成 v2 的编号，退款时查表 |' : ''}
| \`src/pay/money.ts\` | 金额不再用小数算，每种货币几位小数单独列 |
| \`src/routes/checkout.ts\` | 下单改走统一入口 |
| \`src/routes/refund.ts\` | 能退一部分，退多了直接拦下 |
| \`src/webhooks/pay.ts\` | 两版的回调都收：v1 照旧验，v2 用新的验签，超过五分钟不收 |
| \`config/rollout.ts\` | 放量比例和一键回滚的开关，存在配置中心 |
| \`db/migrations/0042_pay_v2.sql\` | 加四列，分批补数据，不锁表 |

## 审查找到的三个真问题

${FIXED.map(([a, b], i) => `${i + 1}. **${a}。** ${b}`).join('\n')}

## 怎么上线

你选的是**${WAY[ways[0]].pick}**，旧单退款${ways[1] === 'old' ? '**退回原来的通道**，能用到 v1 停用后 90 天' : '**都走新接口**，半年内的 77 万条旧单号已经换好'}。${own ? `你另外写的"${own}"这次没照着做，要的话跟我说一声。` : ''}

1. 跑数据库迁移，大约 6 分钟，不影响下单
2. ${WAY[ways[0]].steps[0]}
3. ${WAY[ways[0]].steps[1]}
4. ${WAY[ways[1]].end}

每一步看哪几个数、到多少就停，写在 \`docs/切换步骤.md\` 里。

## 出问题怎么退回去

在配置中心把 \`pay-rollout\` 的 \`kill\` 改成 \`true\`，十秒内新订单全部回到 v1，不用重新发版：

\`\`\`ts
kill: true,              // 只改这一项，别的不动
\`\`\`

已经在 v2 付掉的单不受影响，退款照样走 v2。细节在 \`docs/回滚手册.md\` 里。

## 没做的，要你知道

- **沙箱里没有真付过一笔。** 沙箱一直连不上，试了三次都超时。上线前请人工付一笔小额的。
- 后台页面里还有 2 处直接调用 v1 退款，没有动：客服每天在用，要和他们约时间。
- 每晚两点的自动对账还只认 v1 的流水，放量前要改成两边都对。这次 30 天的账是手动跑的。
- ${WAY[ways[1]].key}
`;

// 按你选的做出来的全部内容：每个文件一步步变成什么样，最后交出来哪几件
export function build(ways = FIRST) {
  const [w, r] = ways, both = w === 'shadow', ids = r === 'new' ? make('src/pay/legacy-ids.ts', IDS) : null, gate1 = gate(r, both), gate2 = edit('src/pay/gateway.ts', gate1, `export async function charge(input: ChargeInput): Promise<ChargeResult> {
  if (!useV2(input.orderId)) return payV1.charge(input);`, `const fromV1 = (r: V1Charge): ChargeResult => ({
  id: \`v1_\${r.no}\`, status: r.paid ? 'succeeded' : 'failed', capturedMinor: r.cents,
});
${both ? `
/** 两边一起跑：v2 只试算、不扣钱，和 v1 对不上就报警 */
async function compare(input: ChargeInput, real: ChargeResult) {
  const gap = toMinor(input.amount, input.currency) - real.capturedMinor;
  if (gap) await alarm(\`\${input.orderId} 两边差 \${gap}\`);
}

export async function charge(input: ChargeInput): Promise<ChargeResult> {
  if (!useV2(input.orderId)) {
    const real = fromV1(await payV1.charge(input));
    if (rollout.shadow) await compare(input, real);
    return real;
  }` : `
export async function charge(input: ChargeInput): Promise<ChargeResult> {
  if (!useV2(input.orderId)) return fromV1(await payV1.charge(input));`}`);
  const money1 = edit('src/pay/money.ts', MONEY, `  return Math.round(parseFloat(amount) * 100);`, `  const m = /^(\\d+)(?:\\.(\\d{1,2}))?$/.exec(amount);
  if (!m) throw new RangeError(\`金额写法不对：\${amount}\`);
  return Number(m[1] + (m[2] ?? '').padEnd(2, '0'));`);
  const money2 = edit('src/pay/money.ts', money1.text, `/** v1 用元，v2 用最小的货币单位 */
export function toMinor(amount: string, currency: Currency): number {
  const m = /^(\\d+)(?:\\.(\\d{1,2}))?$/.exec(amount);
  if (!m) throw new RangeError(\`金额写法不对：\${amount}\`);
  return Number(m[1] + (m[2] ?? '').padEnd(2, '0'));
}

/** 反过来换算，退回 v1 的时候用 */
export function toMajor(minor: number, currency: Currency): number {
  return minor / 100;`, `/** 每种货币有几位小数。日元、韩元没有 */
const DIGITS: Record<Currency, number> = { CNY: 2, USD: 2, EUR: 2, JPY: 0, KRW: 0 };

/** v1 用元，v2 用最小的货币单位 */
export function toMinor(amount: string, currency: Currency): number {
  const n = DIGITS[currency], m = /^(\\d+)(?:\\.(\\d+))?$/.exec(amount);
  if (!m || (m[2]?.length ?? 0) > n) throw new RangeError(\`金额写法不对：\${amount} \${currency}\`);
  return Number(m[1] + (m[2] ?? '').padEnd(n, '0'));
}

/** 反过来换算，退回 v1 的时候用 */
export function toMajor(minor: number, currency: Currency): number {
  return minor / 10 ** DIGITS[currency];`);
  const back0 = REFUND.replace("import { payV1 } from '../pay/client-v1';", "import { refund } from '../pay/gateway';\nimport { toMinor } from '../pay/money';");
  const back1 = edit('src/routes/refund.ts', back0, `  await payV1.refund(order.payNo, order.total, req.body.reason);
  await orders.markRefunded(order.id);
  res.json({ ok: true });`, `  const minor = toMinor(req.body.amount ?? order.total, order.currency);
  const no = await orders.openRefund(order.id, minor, req.body.reason);
  await refund(order.chargeId, minor, no${r === 'old' ? ', order.currency' : ''});
  await orders.closeRefund(no);
  res.json({ ok: true, no });`);
  const back2 = edit('src/routes/refund.ts', back1.text, `  const no = await orders.openRefund(order.id, minor, req.body.reason);`, `  const left = order.paidMinor - order.refundedMinor;
  if (minor > left) return res.status(409).json({ error: '超过还能退的金额', left });

  const no = await orders.openRefund(order.id, minor, req.body.reason);`);
  const hook1 = edit('src/webhooks/pay.ts', HOOK.replace('import { createHash }', 'import { createHash, createHmac, timingSafeEqual }'), `  const want = createHash('md5').update(raw + process.env.PAY_V1_KEY).digest('hex');
  return want === header;`, `  if (!header.startsWith('t=')) {      // 还走 v1 的单：照旧验，切完再删
    const old = createHash('md5').update(raw + process.env.PAY_V1_KEY).digest('hex');
    return old === header;
  }
  const [t, sig] = header.split(',').map(s => s.split('=')[1]);
  const want = createHmac('sha256', process.env.PAY_V2_SECRET!).update(\`\${t}.\${raw}\`).digest();
  return timingSafeEqual(want, Buffer.from(sig, 'hex'));`);
  const hook2 = edit('src/webhooks/pay.ts', hook1.text, `  const [t, sig] = header.split(',').map(s => s.split('=')[1]);`, `  const [t, sig] = header.split(',').map(s => s.split('=')[1]);
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;      // 五分钟以外的不收`);
  const shop = edit('src/routes/checkout.ts', CHECKOUT.replace("import { payV1 } from '../pay/client-v1';", "import { charge } from '../pay/gateway';"), `  const r = await payV1.charge({ orderId: order.id, amount: order.total, token: req.body.token });
  if (!r.paid) return res.status(402).json({ error: '付款没成功' });

  await orders.markPaid(order.id, r.no);`, `  const r = await charge({
    orderId: order.id, amount: order.total, currency: order.currency, token: req.body.token,
  });
  if (r.status !== 'succeeded') return res.status(402).json({ error: '付款没成功，换张卡试试' });

  await orders.markPaid(order.id, r.id, r.capturedMinor);`);
  const client2 = edit('src/pay/client-v2.ts', CLIENT.replace('import { createHmac, randomUUID }', 'import { createHmac }'), `      \`refund:\${id}:\${randomUUID()}\`),`, `      \`refund:\${no}\`),                  // 退款单号：重试多少次都是同一笔`);
  const sql = make('db/migrations/0042_pay_v2.sql', SQL), spec = make('test/pay/gateway.test.ts', SPEC), flag = make('config/rollout.ts', roll(w)), client1 = make('src/pay/client-v2.ts', CLIENT);
  const guide = steps(ways), undo = rollback(ways), html = report(ways), book = csv(), size = s => new TextEncoder().encode(s).length, file = (path, kind, text, more) => ({ name: path.split('/').pop(), path, kind, text, size: text ? size(text) : 0, plus: text ? text.replace(/\n$/, "").split("\n").length : 0, fresh: true, ...more });
  // 做什么、内容、结果、{ lead: 写多久内容才到，run: 跑多久，gap: 做完隔多久来下一件 }。gap 短的那几处，是故意让新的打断旧的
  const code = (f, lead, gap) => ['code', f, {}, { lead, run: 0, gap }], run = (cmd, out, sec, gap, more) => ['run', { cmd }, { out, ...more }, { run: sec, gap }];
  return {
    html, files: [file('reports/上线前检查.html', 'page', html), file('docs/切换步骤.md', 'file', guide), file('docs/回滚手册.md', 'file', undo), { ...CHART, kind: 'image', size: 61400, fresh: true }, file('src/pay/gateway.ts', 'file', gate2.text), file('src/pay/client-v2.ts', 'file', client2.text), file('db/migrations/0042_pay_v2.sql', 'file', SQL), file('reports/对账结果.csv', 'file', book)],
    build: [
      code(flag, 0.8, 1.9), ...(ids ? [code(ids, 0.6, 1.6), run(MAPS.cmd, MAPS.out, 1.6, 1.4)] : []), code(client1, 1.4, 1.3), code(make('src/pay/gateway.ts', gate1), 1.2, 3.2),                                                              // 客户端还在往外写，下一个文件就开始了
      run(CHECK, bad1(gate1), 2.2, 1.5, { ok: false }), code(gate2, 0.8, 2.8), run(CHECK, '没有错误', 1.8, 1.3), 4,                                                          // 报错刚看清，就去改
      code(money1, 0.6, 1.1), code(back1, 0.4, 1), code(hook1, 0.4, 2.6), 5, code(sql, 1, 2.5), code(spec, 1.1, 2.5),                                              // 连着改三个
      run(ALL, '', 1.3, 0.3, { bg: true }),
    ],
    after: [run('git diff --stat', stat([flag, sql, client1, { path: 'src/pay/gateway.ts', text: gate2.text }, ...(ids ? [ids] : []), money1, back1, hook1, spec]), 0.4, 1.3), { all: [['read', { path: 'src/routes/checkout.ts', text: CHECKOUT }, {}, { run: 0.3 }], ['read', { path: 'src/routes/refund.ts', text: back1.text }, {}, { run: 0.4 }], ['search', { q: '订单支付 灰度 按订单号分流' }, { hits: HITS.slice(0, 4) }, { run: 1.6 }], run('npx eslint src/pay', '没有问题', 2.4)], gap: 0.9 }, code(shop, 0.9, 2.6)],      // 一下子来四件
    limit: ['有一项没过：退款超过原单时没拦住。补上。', code(back2, 0.8, 2.4), run('npm test -- refund', '✔ 退款 25 项\n\n25 项，通过 25，失败 0', 1.9, 1.2)],
    fix: {
      [FOUND.money]: ['日元没有小数位，现在会多收一百倍。马上改。', code(money2, 0.8, 2.7), run('npm test -- money', '✔ 金额换算 19 项\n\n19 项，通过 19，失败 0', 1.3, 0.8)],
      [FOUND.key]: ['退款的编号里混了随机数，重试会退两次。改成直接用退款单号。', code(client2, 0.8, 2.5)], [FOUND.replay]: ['回调只验了签名，没看时间。加上五分钟的限制。', code(hook2, 0.8, 2.4)],
    },
    last: [
      run(ALL, tests({ 下单: 38, 退款: 25, 回调: 20, 金额换算: 19 }), 3.2, 1.6), run(RECON2.cmd, RECON2.out, 3.2, 1.8), ['image', { path: CHART.path, name: CHART.name, draw: CHART.draw }, {}, { run: 0.2, gap: 2.6 }],
      code(make('docs/切换步骤.md', guide), 0.9, 1.4), code(make('docs/回滚手册.md', undo), 0.8, 1.9), code(make('reports/上线前检查.html', html), 1.1, 3),
    ],
  };
}
export const DIG = [...TESTS.map((f, i) => ['read', f, {}, { run: 0.18, gap: i === 11 ? 0.1 : 0.03 }]), ['run', { cmd: ALL }, { out: '✔ 下单 38 项\n✔ 退款 21 项\n✔ 回调 17 项\n✔ 其余 136 项\n\n212 项，通过 212，失败 0' }, { run: 3.2, gap: 1.4 }],      // 十二个文件刚读完，马上跑命令
  ['search', { q: FIND }, { hits: HITS }, { run: 1.6, gap: 1.3 }], ['page', PAGE, {}, { run: 2.1, gap: 1.2 }], ['image', { path: FLOW.path, name: FLOW.name, draw: FLOW.draw }, {}, { run: 0.2, gap: 2.4 }]];
export const LOOK = [{ all: READS.map((f, i) => ['read', f, {}, { run: 0.15 + i * 0.06 }]), gap: 1.6 }, ['run', { cmd: GREP.cmd }, { out: GREP.out }, { run: 0.5, gap: 1.8 }]];
export const SAY = { look: '先不动代码。我把结账这条路读一遍，再派六个小助手分头查现状。', found: '摸清了：5 个文件里有 10 处在用 v1，两版的退款和验签规则不一样，还有 3 处在用小数算钱。有两件事要你定。', split: '全套测试放到后台跑，审查现在就派出去，分二十路。', all: '二十路跑完十九路，一路没跑成：沙箱连不上。三个真问题都改了，再从头到尾验一遍。' };

export const TEXT = JSON.stringify([['ratio', 'old'], ['shadow', 'new'], ['all', 'old']].map(w => [build(w), full(w, ''), recap(w, ''), okay(w, '')]));      // 演到时会出现的全部字，开门前先把字体取好

// ---------- 小场景用的 ----------
// "连读 12 个文件"和"一口气 16 件事"用的小工具：每个文件内容不一样，改的就是标题那一行
const TOOLS = ['便签', '倒数日', '单位换算', '抽签', '记账', '喝水提醒', '取色', '二维码', '字数统计', '随机密码', '清单', '世界时钟'];
export const tool = (i, title = `<title>${TOOLS[i - 1]}</title>`) => `<!DOCTYPE html>\n<html lang="zh-CN">\n<meta charset="utf-8">\n${title}\n<style>\n  body { background: #FFF8EC; color: #1E2A5A; }\n  main { width: 640px; margin: 48px auto; }\n</style>\n<main id="app"><h1>${TOOLS[i - 1]}</h1></main>`;
export const retitle = (i, slip) => { const del = `<title>tool-${i}</title>`, add = `<title>${TOOLS[i - 1]}<${slip ? '' : '/'}title>`; return { lang: 'html', op: 'edit', whole: true, text: tool(i, add), del: [del], add: [add] }; };      // slip：结束标签少写一道斜杠，后面的检查才真有东西可报
// 工作流：十二个小工具每个查五样，最后汇总，一共六十一个。便签的打印样式那一个会失败
export const SWEEP = [...[['打开速度', '找问题'], ['打印样式', '找问题'], ['手机上的样子', '找问题'], ['键盘操作', '逐个核对'], ['文案', '逐个核对']].flatMap(([look, step]) => TOOLS.map(t => ({ name: `${t}：${look}`, what: `看"${t}"的${look}有没有毛病`, step, bad: t === '便签' && look === '打印样式' }))), { name: '汇总', what: '把找到的毛病归到一起', step: '汇总' }].map((a, i) => ({ id: 'x' + i, ...a, said: a.bad ? '浏览器没有响应' : '没有毛病', need: Math.round(5e4 + (i * 7919 % 61) * 1300) }));
// 一次问三题：一道单选，一道多选，一道选项带样子
export const QUIZ = [
  { header: '存在哪', question: '便签写完，存在哪里？', multiSelect: false, options: [
    { label: '浏览器里', description: '最省事；换一台电脑就看不到了' },
    { label: '一个文本文件', description: '自己能备份；每次要点一下保存' },
  ] },
  { header: '功能', question: '第一版先做哪几样？可以多选。', multiSelect: true, options: [
    { label: '搜索', description: '边打字边找' },
    { label: '置顶', description: '重要的一直在最上面' },
    { label: '换颜色', description: '六种底色' },
  ] },
  { header: '排法', question: '便签怎么排？', multiSelect: false, options: [
    { label: '排成格子', description: '一眼看到很多张', preview: '┌───────┐ ┌───────┐ ┌───────┐\n│ ───── │ │ ───── │ │ ───── │\n│ ───   │ │ ────  │ │ ──    │\n└───────┘ └───────┘ └───────┘\n┌───────┐ ┌───────┐ ┌───────┐\n│ ───── │ │ ───── │ │   +   │\n│ ──    │ │ ───   │ │       │\n└───────┘ └───────┘ └───────┘' },
    { label: '排成一列', description: '每张能看到更多字', preview: '┌───────────────────────────┐\n│ ───────────────────────── │\n│ ──────────────────        │\n└───────────────────────────┘\n┌───────────────────────────┐\n│ ───────────────────────── │\n│ ────────────              │\n└───────────────────────────┘' },
  ] },
];

// ---------- 另外几个会话 ----------
// 前面聊过、做过的。写法：['you', 几分钟前, 说了什么]、['claude', 说了什么]、[做的事, 写上什么]
export const LOGIN = {
  todo: ['看三天的日志', '找到原因', '改好，补上测试'],
  story: [['you', 9, '有用户说用着用着就要重新登录，查一下原因'], ['claude', '先看最近三天的日志，对一对时间点。'], ['run', 'node scripts/logs.mjs --status 401 --days 3'], ['claude', '都集中在整点后一分钟内，和换登录凭证的时间对得上。'], ['read', 'src/auth/refresh.ts'], ['run', 'node scripts/replay.mjs --case refresh']],
  ask: [{ header: '怎么改', question: '两个页面同时换登录凭证，后到的会把前一个作废。怎么改？', multiSelect: false, options: [
    { label: '旧凭证多留一分钟', description: '改动最小，后到的那个也能用' },
    { label: '同一时间只换一次', description: '别的页面等着用结果，改得多一点' },
    { label: '先不改，加日志', description: '再观察两天' },
  ] }],
  done: {
    旧凭证多留一分钟: '改好了：换凭证以后，旧的那个再管用一分钟。两个页面同时换也不会掉线，补了 3 项测试，都过了。',
    同一时间只换一次: '改好了：同一时间只让一个页面去换，别的等着用结果。补了 5 项测试，都过了。',
    '先不改，加日志': '没有动逻辑，只在换凭证的地方加了日志。两天后看一眼 401 那几条，就能确定是不是它。',
  },
  other: '你写的那条我记下了，要我照着做就说一声。代码先没有动。',
};
// 演示用的四个会话。s1a 是第一个会话开出来的子会话
export const SESSIONS = [
  { id: 's1', title: '支付接口迁到 v2' },
  { id: 's1a', title: '看懂停用通知', parent: 's1' },
  { id: 's2', title: '查登录偶发掉线' },
  { id: 's3', title: '周报改成表格' },
];
const NOTICE = `# 停用通知（中文）

- v1 在 12 月 31 日 23:59 停止收款
- 退款接口多留 90 天，到 3 月 31 日
- 密钥跟着退款接口一起作废
- 换到 v2 不收费，要重新申请密钥
`;
// 早就做完的两个：子会话已经看过，周报那个还没看
export const SIDE = {
  s1a: { story: [['you', 52, '支付那边发来的停用通知是英文的，帮我看懂'], ['claude', '先把全文读一遍，只挑和我们有关的。'], ['read', 'inbox/deprecation-notice.pdf'], ['make', 'docs/停用通知.md']], todo: ['读完通知', '挑出和我们有关的'], recap: ['通知说的是：v1 在 12 月 31 日 23:59 停止收款，退款接口多留 90 天，密钥到时一起作废。', '整理好的中文版留在这边，迁移那边只会收到这段话。'], files: [{ name: '停用通知.md', path: 'docs/停用通知.md', kind: 'file', text: NOTICE, size: 318, fresh: false }] },
  s3: { story: [['you', 95, '把这三份周报合成一张表'], ['claude', '先把三份都读一遍，再定表头。'], ['read', '周报-一组.docx'], ['read', '周报-二组.docx'], ['read', '周报-三组.docx'], ['claude', '三份写法不一样，表头统一成三列：做完的、在做的、卡住的。'], ['make', '周报.xlsx'], ['run', 'python check.py 周报.xlsx']], todo: ['读三份周报', '合成一张表', '核对数字'], recap: ['三份周报合成一张表了：每人一行，做完的、在做的、卡住的各一列。原来的三份没有动。'], files: [{ name: '周报.xlsx', path: '周报.xlsx', kind: 'file', size: 14300, fresh: true }] },
};
