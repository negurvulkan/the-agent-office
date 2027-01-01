// 演示内容的英文版，和 demo-zh.js 一一对应：名字、形状、编号、快慢都一样，只有写的话不同。改了一边，另一边也要改。
// 不是逐句翻的：钱用美元和美分，文件名用英文。没有小数位的货币（日元、韩元）照旧是那个伏笔。
// 接口、网址、人数、金额都是编的示范数据。
import { PAL } from 'cw/core.js';

export const TASK = 'Move the checkout service from payment API v1 to v2. v1 shuts down at the end of the month. No downtime, exact to the cent, and one switch to roll back. Look at what we have before you change anything, then split up the review.';
export const TODO = ['Find every use of v1', 'Compare the two API versions', 'Settle rollout and old refunds', 'Write v2 client and gateway', 'Fix amounts, refunds, webhooks', 'Add DB migration and tests', 'Review in 20 parts', 'Fix what the review found', 'Reconcile, write the runbooks'];
export const LONG = ['Build four layouts: fifteen desks plus hers', 'Retake pictures, update the plan, package', 'Five newcomers test it, fix what they find', 'Line up the desks in all four layouts', 'Drop the pickup counter, outputs go on her desk', 'Fit long lists, E shows all', 'Hide the mouse until a window opens', 'Questions wait in a bubble, press E', 'Walk up to send a message or chime in', 'Play through these changes once more', 'Update the plan, check facts, make our own hero', 'Retake pictures, repackage, verify all four layouts'];      // 写不进板子的长清单

// ---------- 提问 ----------
export const ASK = [
  { header: 'Rollout', question: 'How should v2 go live?', multiSelect: false, options: [
    { label: 'Gradual rollout', description: '5%, 25%, then 100% if the books match' },
    { label: 'Shadow run', description: 'Run both, trust v1 for now' },
    { label: 'Full switch', description: 'Fastest, but a problem would hit everyone' },
  ] },
  { header: 'Old refunds', question: 'Orders already paid on v1: where do their refunds go?', multiSelect: false, options: [
    { label: 'Refund through v1', description: 'Its refunds stay up 90 more days' },
    { label: 'Refund through v2', description: 'First map 770k old order IDs' },
  ] },
];
const WAY = {      // 选项的代号 → 她怎么复述、开关文件里怎么写、总结里怎么写
  ratio: { pick: 'Gradual rollout', say: 'We start at 5%, then go to 25% and 100% as long as the books match', set: ['percent: 5,              // share of orders on v2', 'steps: [5, 25, 100],     // books match? go up one step'], now: 'The flag is set to 5%', steps: ['Deploy with the flag at 5% and watch the books for a day', 'No gap? Go to 25%, watch for another day, then 100%'] },
  shadow: { pick: 'Shadow run', say: 'Both run side by side and only v1 counts until they match', set: ['percent: 0,              // share of orders on v2', 'shadow: true,            // true = compute both, only v1 counts', 'steps: [0, 100],'], now: 'Both APIs compute every order and only v1 counts', steps: ['Deploy, run both side by side for three days, check the gap daily', 'Three days with a gap of 0? Set `percent` to 100'] },
  all: { pick: 'Full switch', say: 'We switch in one go and keep the flag, so there is always a way back', set: ['percent: 100,            // share of orders on v2'], now: 'The flag is at 100%, so the deploy moves everything to v2', steps: ['Deploy in the quietest hour, with someone watching', 'Reconcile every ten minutes for the first two hours'] },
  old: { pick: 'Refund through v1', say: 'Old orders get refunded through v1', end: 'After a full week on v2, delete the v1 charge code. The refund part stays until March 31', key: 'The v1 key is still active: old refunds need it until March 31.' }, new: { pick: 'Refund through v2', say: 'Old orders get refunded through v2 as well, so I’ll map their IDs first', end: 'After a full week on v2, delete the v1 code and revoke the v1 key', key: 'The v1 key is still active. Revoke it once everything has moved.' },
};
export const KEYS = Object.fromEntries(Object.entries(WAY).map(([k, v]) => [v.pick, k]));
export const FIRST = ['ratio', 'old'];                                          // 没选、或者自己写了别的：先按这两样做
export const okay = (ways, own) => `${own ? `I noted what you wrote: “${own}”. For the demo I’ll go with this: ` : 'Good. '}${WAY[ways[0]].say}. ${WAY[ways[1]].say}. Writing it now.`;

// ---------- 代码 ----------
const V1 = `import { createHash } from 'node:crypto';

const KEY = process.env.PAY_V1_KEY!;
const md5 = (s: string) => createHash('md5').update(s).digest('hex');

export interface V1Charge { no: string; paid: boolean; cents: number }

/** Old API: amounts in dollars, signed with MD5. Shuts down at the end of the month */
export const payV1 = {
  charge({ orderId, amount, token }): Promise<V1Charge> {
    const dollars = parseFloat(amount).toFixed(2);
    return post('/pay', { orderId, dollars, token, sign: md5(orderId + dollars + KEY) });
  },
  refund(no: string, dollars: number, reason: string) {
    return post('/refund', { no, dollars, reason, sign: md5(no + dollars + KEY) });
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
  if (!r.paid) return res.status(402).json({ error: 'Payment failed' });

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
  if (!verify(raw, header)) throw new Error('bad signature');
  const e = JSON.parse(raw);
  if (e.type === 'paid') await orders.markPaid(e.orderId, e.no);
}`;
const MONEY = `export type Currency = 'USD' | 'EUR' | 'GBP' | 'JPY' | 'KRW';

/** v1 takes dollars, v2 takes the smallest unit of the currency */
export function toMinor(amount: string, currency: Currency): number {
  return Math.round(parseFloat(amount) * 100);
}

/** The other way around, for falling back to v1 */
export function toMajor(minor: number, currency: Currency): number {
  return minor / 100;
}`;
const RECON = `import { payV1 } from '../pay/client-v1';
import { payments } from '../db/payments';
import { alarm } from '../log';

/** Runs at 2 am: match yesterday's payments against the provider's list, one by one */
export async function reconcile(day: string) {
  const ours = await payments.byDay(day), theirs = await payV1.list(day);
  const miss = ours.filter(p => !theirs.some(t => t.no === p.payNo));
  if (miss.length) await alarm(\`\${day}: \${miss.length} payments don't match\`);
}`;
export const READS = [['src/pay/client-v1.ts', V1], ['src/routes/checkout.ts', CHECKOUT], ['src/routes/refund.ts', REFUND], ['src/webhooks/pay.ts', HOOK], ['src/jobs/reconcile.ts', RECON]].map(([path, text]) => ({ path, text }));
// 十二个测试文件，一口气读完
const CASES = [['checkout', 'checkout', ['a paid order is marked paid', 'a declined card asks for another one', 'an order can only be paid once']], ['refund', 'refund', ['a paid order can be refunded', 'an unpaid order is rejected', 'a refunded order is marked refunded']], ['webhook', 'webhook', ['a valid signature is accepted', 'a wrong signature is rejected', 'a repeat is recorded once']], ['coupon', 'coupon', ['fixed discounts apply first', 'the total never drops below zero']], ['invoice', 'invoice', ['the amount matches the order', 'a refund issues a credit note']], ['currency', 'currency', ['USD has two decimals', 'EUR has two decimals']], ['retry', 'retry', ['retries once after a timeout', 'gives up after a second failure']], ['ledger', 'ledger', ['debits equal credits', 'adds up by day']], ['limits', 'limits', ['a payment over $50,000 is rejected', 'more than $200,000 in a day is rejected']], ['timeout', 'timeout', ['hangs up after eight seconds']], ['address', 'address', ['foreign orders need a postal code']], ['report', 'report', ['totals are split by currency', 'refunds are left out']]];
export const TESTS = CASES.map(([f, name, l]) => ({ path: `test/${f}.test.ts`, text: `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { setup } from './helpers';\n\n${l.map((s, i) => `test('${name}: ${s}', async () => {\n  const { api, order } = await setup('${f}-${i + 1}');\n  const r = await api.post('/${f}', order);\n  assert.equal(r.status, ${/reject|declin|never|fail|timeout/.test(s) ? 409 : 200});\n});`).join('\n\n')}` }));

const CLIENT = `import { createHmac, randomUUID } from 'node:crypto';
import { toMinor, type Currency } from './money';

const BASE = process.env.PAY_V2_URL ?? 'https://pay.example.com/v2';
const TIMEOUT = 8_000;

export interface ChargeInput {
  orderId: string;
  amount: string;                    // passed as text, e.g. "19.90"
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
      'idempotency-key': key,        // same key, handled only once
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
  old: `/** Paid on v1: refund on v1. New orders go through v2 */
export async function refund(id: string, minor: number, no: string, currency: Currency) {
  if (id.startsWith('v1_')) {
    return payV1.refund(id.slice(3), toMajor(minor, currency), no);
  }
  return payV2.refund(id, minor, no);
}`,
  new: `/** Map old orders to their v2 ID first, then everything goes through v2 */
export async function refund(id: string, minor: number, no: string) {
  const to = id.startsWith('v1_') ? await legacyIds.toV2(id) : id;
  return payV2.refund(to, minor, no);
}`,
};
const IDS = `import { db } from '../db';

/** Maps old v1 IDs to v2 IDs. The provider sends the table, we keep it in legacy_ids */
export const legacyIds = {
  async toV2(id: string): Promise<string> {
    const row = await db.one('select v2_id from legacy_ids where v1_id = $1', [id]);
    if (!row) throw new Error(\`no v2 ID for old order \${id}\`);
    return row.v2_id;
  },
};`;
const gate = (way, both) => `import { payV1, type V1Charge } from './client-v1';
import { payV2, PayError, type ChargeInput, type ChargeResult } from './client-v2';${way === 'new' ? "\nimport { legacyIds } from './legacy-ids';" : ''}${both || way === 'old' ? `\nimport { ${[both && 'toMinor', way === 'old' && 'toMajor, type Currency'].filter(Boolean).join(', ')} } from './money';` : ''}
import { rollout } from '../../config/rollout';
import { log${both ? ', alarm' : ''} } from '../log';

/** The order ID alone decides the side, so a retry never switches over */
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
    return payV2.charge(input);      // same key, so no double charge
  }
}

${BACK[way]}`;
const roll = way => `import { live } from '../src/config-center';

/** Rollout flag. Lives in the config service: a change is live in ten seconds, no deploy */
export const rollout = live('pay-rollout', {
  kill: false,             // one-switch rollback: true = everything on v1
  ${WAY[way].set.join('\n  ')}
});`;
const SQL = `-- 0042: columns v2 needs on payments. Columns first, then the index, then backfill in batches. No table locks
ALTER TABLE payments
  ADD COLUMN charge_id      text,
  ADD COLUMN paid_minor     bigint,
  ADD COLUMN refunded_minor bigint   NOT NULL DEFAULT 0,
  ADD COLUMN pay_version    smallint NOT NULL DEFAULT 1;

CREATE UNIQUE INDEX CONCURRENTLY payments_charge_id_key
  ON payments (charge_id);

-- Backfill old rows, two thousand at a time, until none are left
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

test('money: dollars to cents, not a cent off', () => {
  assert.equal(toMinor('19.9', 'USD'), 1990);
  assert.equal(toMinor('0.01', 'EUR'), 1);
  assert.throws(() => toMinor('1.234', 'USD'));
});

test('gateway: an order always takes the same side', () => {
  const first = useV2('A1001');
  for (let i = 0; i < 100; i++) assert.equal(useV2('A1001'), first);
});

test('gateway: the kill switch sends everything to v1', async () => {
  rollout.kill = true;
  assert.equal(useV2('A1001'), false);
  const r = await charge({ orderId: 'A1001', amount: '88.00', currency: 'USD', token: 't' });
  assert.match(r.id, /^v1_/);
});

test('refund: more than was paid is rejected', async () => {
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
const ALL = 'npm test', sums = o => { const l = Object.entries({ ...o, 'everything else': 136 }), n = l.reduce((a, [, k]) => a + k, 0); return [l.map(([k, v]) => `✔ ${k} ${v} tests`), n]; };
const tests = o => { const [l, n] = sums(o); return `${l.join('\n')}\n\n${n} tests, ${n} passed, 0 failed`; }, tests1 = () => { const [l, n] = sums({ checkout: 38, refund: 25, webhook: 17, money: 15 }); return `${l.filter(s => !s.includes('refund')).join('\n')}\n✖ refund: more than was paid is rejected\n    expected: 409, actual: 200\n\n${n} tests, ${n - 1} passed, 1 failed`; };
export const BG = { id: 'b1', name: 'Run the full test suite', cmd: ALL, tail: tests1() };
const MONEYS = '$41,902,337.18', RECON2 = { cmd: 'node scripts/reconcile.mjs --days 30', out: `Reading the last 30 days, 128,406 payments
v1 total   ${MONEYS}
v2 total   ${MONEYS}
gap                 $0.00
✔ All matched, wrote reports/reconciliation.csv, amount-check.png` };
const MAPS = { cmd: 'node scripts/map-legacy-ids.mjs', out: `Old orders to map    770,214
IDs from provider    770,214
Still unmapped             0
✔ Written to table legacy_ids` };
// 改了多少行，照上面这些文件真的数出来
const stat = l => { const c = l.map(f => (f.op === 'edit' && f.del ? [f.path, f.add.length, f.del.length] : [f.path, f.text.split('\n').length, 0])), w = Math.max(...c.map(x => x[0].length)), sum = i => c.reduce((a, x) => a + x[i], 0); return `${c.map(([p, a, d]) => ` ${p.padEnd(w)} | ${String(a + d).padStart(3)} ${'+'.repeat(Math.ceil(a / 8))}${'-'.repeat(Math.ceil(d / 8))}`).join('\n')}\n ${c.length} files changed, ${sum(1)} insertions(+), ${sum(2)} deletions(-)`; };
export const FIND = 'payment api v2 migration idempotency';
export const HITS = [
  { title: 'Payment API v2: migrating from v1', url: 'pay.example.com/docs/v2/migrate' },
  { title: 'Idempotency: how to choose a key', url: 'pay.example.com/docs/v2/idempotency' },
  { title: 'Partial and repeated refunds', url: 'pay.example.com/docs/v2/refunds' },
  { title: 'Webhook signatures move to HMAC-SHA256', url: 'pay.example.com/docs/v2/webhooks' },
  { title: 'Ways to switch payment APIs without downtime', url: 'example.org/zero-downtime-payments' },
  { title: 'How many decimals each currency has', url: 'example.com/currency-minor-units' },
];
export const PAGE = { title: HITS[0].title, url: HITS[0].url };

// ---------- 小助手：名字、派的活、先用什么、在看什么、交回来一句话、第几秒做完。有的是短代号，有的是一句短话，起什么就显示什么 ----------
// tok：用了多少 token；step：在工作流的哪个阶段，要真跑一遍的算"Live run"，只看不跑的算"Review"
const crew = (k, l) => l.map(([name, what, tool, text, said, at, bad], i) => ({ id: k + i, name, what, tool, text, said, at, tok: Math.round(6e4 + at * 3100 + (i * 7919 % 43) * 900), step: tool === 'run' ? 'Live run' : 'Review', state: bad ? 'stop' : 'done' }));
export const SCOUTS = crew('e', [
  ['map-legacy-payment-callsites', 'Find everything still using v1', 'search', 'rg payV1', '10 uses in 5 files, admin pages included', 13],
  ['compare-v1-v2-refund-semantics', 'How do the refund rules differ?', 'read', 'docs/v2/refunds', 'v2 does partial refunds, v1 full only', 15.5],
  ['trace-webhook-signature-flow', 'How are webhooks verified today?', 'read', 'src/webhooks/pay.ts', 'v1 uses MD5, v2 needs HMAC', 17],
  ['audit-idempotency-and-retries', 'What stops double charges today?', 'run', 'rg -n retry src', 'Only a grayed-out button, nothing server-side', 18.5],
  ['Check amount precision', 'Where do dollars become cents?', 'read', 'src/pay/money.ts', '3 places do money math in floats', 20],
  ['Check the reconcile job', 'Which fields does the nightly job need?', 'read', 'src/jobs/reconcile.ts', 'Needs one more column, charge_id', 21.5],
]);
export const REVIEW = crew('r', [
  ['review-amount-rounding-edge-cases', 'Can rounding be a cent off?', 'run', 'node scripts/round.mjs', '10,000 amounts, none off', 16],
  ['verify-idempotency-key-reuse', 'Can a retry charge or refund twice?', 'read', 'src/pay/client-v2.ts', 'Refund key is random, so retries pay twice', 36],
  ['review-currency-minor-units', 'Are currencies without decimals right?', 'read', 'src/pay/money.ts', 'JPY and KRW are charged 100 times too much', 25],
  ['check-partial-and-over-limit-refund', 'Partial refunds and refunds over the limit', 'write', 'test/refund-limit.ts', 'Everything over the limit is stopped', 21],
  ['audit-webhook-replay-protection', 'What if an old webhook is resent?', 'run', 'node replay.mjs', 'No time check, so old ones get in', 46],
  ['review-feature-flag-kill-switch', 'Does the kill switch send all to v1?', 'read', 'config/rollout.ts', 'Switch flipped, everything goes to v1', 14.5],
  ['simulate-gateway-outage-fallback', 'What if the new API goes down?', 'run', 'node chaos.mjs --down v2', 'Times out at 8s with a clear message', 33],
  ['inspect-secrets-and-log-redaction', 'Any keys or card numbers in the logs?', 'search', 'rg log src/pay', 'Nothing leaks', 28],
  ['compare-ledger-before-after', 'Do the old and new books agree?', 'run', 'node compare.mjs', '5,000 payments sampled, all match', 40],
  ['check-db-migration-lock-time', 'Does the migration block checkout?', 'run', 'psql -f 0042_pay_v2.sql', 'Longest lock was 40 ms', 18.5],
  ['verify-rollback-restores-v1', 'Does a rollback really restore v1?', 'run', 'node rollback.mjs', 'Everything back on v1 within 8 seconds', 38],
  ['Check the API docs', 'Compare every field with the new docs', 'read', 'docs/v2/charges', 'All 26 fields match', 23],
  ['Verify double charges', 'Click Pay twice at the same moment', 'run', 'node double-click.mjs', 'Charged only once', 31],
  ['Make a sandbox payment', 'Take one full order through the sandbox', 'run', 'curl sandbox/charges', 'Sandbox unreachable after 3 tries', 29.5, true],
  ['Load-test checkout', 'Two hundred people paying at once', 'run', 'node load.mjs --rps 200', 'No orders got mixed up', 43],
  ['Check monitoring and alerts', 'How fast would we notice a failure?', 'read', 'ops/alerts.yml', 'Alerts fire within a minute', 48],
  ['Check the error messages', 'What do users see when payment fails?', 'read', 'src/i18n/en.json', 'All clear, no internal codes shown', 50],
  ['check-old-app-compatibility', 'Can old app versions still pay?', 'run', 'node old-apps.mjs', 'All three old versions can pay', 52],
  ['trace-timeout-and-retry-storms', 'Do timeouts pile up retries?', 'think', 'Sketching the retry paths', 'One retry at most', 54],
  ['Recheck the removed code', 'Is anything we deleted still in use?', 'search', 'rg toDollars src', 'Nothing left', 56],
]);
export const WORK = { id: 'w1', name: 'review-pay-v2', what: 'Twenty reviewers, one change, each on a different angle', steps: [{ name: 'Review' }, { name: 'Live run' }] };      // 二十路审查是一个工作流，分两个阶段一起跑
const FOUND = { money: 'r2', key: 'r1', replay: 'r4' };                        // 找到真问题的是哪三个：一报上来，她当场去改

// ---------- 图 ----------
const label = (g, px, w = 700) => { g.font = `${w} ${px}px 'Noto Sans SC','Microsoft YaHei UI',sans-serif`; };
// 现在的结账流程：她动手前先看的那张
export const FLOW = { path: 'docs/checkout-flow.png', name: 'checkout-flow.png', draw(g, w, h) {
  const u = Math.min(w / 16, h / 9), ox = (w - 16 * u) / 2, oy = (h - 9 * u) / 2, X = x => ox + x * u, Y = y => oy + y * u; g.fillStyle = '#FFFDF7'; g.fillRect(0, 0, w, h); g.lineJoin = g.lineCap = 'round'; g.textBaseline = 'middle';
  const box = (x, y, bw, t, fill = '#fff', ink = PAL.navy) => { g.fillStyle = fill; g.strokeStyle = PAL.navy; g.lineWidth = u * 0.07; g.beginPath(); g.roundRect(X(x), Y(y), bw * u, 1.5 * u, u * 0.22); g.fill(); g.stroke(); g.fillStyle = ink; g.textAlign = 'center'; label(g, u * 0.52); label(g, u * 0.52 * Math.min(1, (bw - 0.44) * u / g.measureText(t).width)); g.fillText(t, X(x + bw / 2), Y(y + 0.77)); };      // 字比框宽就缩一点
  const line = (pts, c = PAL.navy) => { g.strokeStyle = g.fillStyle = c; g.lineWidth = u * 0.08; g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(X(x), Y(y)) : g.moveTo(X(x), Y(y)))); g.stroke(); const [a, b] = pts.slice(-2), r = Math.atan2(b[1] - a[1], b[0] - a[0]), z = u * 0.28; g.beginPath(); g.moveTo(X(b[0]), Y(b[1])); for (const q of [0.45, -0.45]) g.lineTo(X(b[0]) - Math.cos(r + q) * z, Y(b[1]) - Math.sin(r + q) * z); g.closePath(); g.fill(); };
  g.fillStyle = PAL.navy; g.textAlign = 'left'; label(g, u * 0.66); g.fillText('Checkout flow (today)', X(0.9), Y(1)); box(0.9, 2.3, 2.7, 'Cart'); box(5, 2.3, 2.9, 'Checkout', PAL.apricot); box(9.6, 2.3, 4.4, 'Payment API v1', PAL.ember, PAL.milk); box(9.6, 6, 2.6, 'Webhook'); box(5, 6, 2.9, 'Ledger'); box(0.9, 6, 2.7, 'Reconcile');
  line([[3.7, 3.05], [4.85, 3.05]]); line([[8, 3.05], [9.45, 3.05]]); line([[10.9, 3.9], [10.9, 5.85]]); line([[9.5, 6.75], [8.05, 6.75]]); line([[4.9, 6.75], [3.75, 6.75]]); line([[6.45, 3.9], [6.45, 4.95], [13.2, 4.95], [13.2, 3.95]], '#C2415A');
  g.fillStyle = '#C2415A'; label(g, u * 0.42); g.textAlign = 'center'; g.fillText('Refunds', X(8.4), Y(4.6)); g.fillStyle = PAL.ember; g.textAlign = 'left'; g.fillText('Ends', X(14.2), Y(2.8)); g.fillText('Dec 31', X(14.2), Y(3.34)); g.textAlign = 'left'; g.textBaseline = 'alphabetic';
} };
// 近 30 天每天收多少：两个接口各算一遍。按总数摊到每一天，周末多一点
const SHARE = Array.from({ length: 30 }, (_, i) => 1 + 0.16 * Math.sin(i * 0.9) + 0.09 * Math.sin(i * 2.3 + 1) + ([5, 6].includes(i % 7) ? 0.34 : 0)), SUM = SHARE.reduce((a, b) => a + b, 0), TOTAL = 4190233718, COUNT = 128406;
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const DAYS = (() => { const now = new Date(), l = SHARE.map((s, i) => ({ d: new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30 + i), fen: Math.round(TOTAL * s / SUM), n: Math.round(COUNT * s / SUM) })); l[29].fen += TOTAL - l.reduce((a, x) => a + x.fen, 0); l[29].n += COUNT - l.reduce((a, x) => a + x.n, 0); return l.map(x => ({ ...x, day: `${MONTH[x.d.getMonth()]} ${x.d.getDate()}` })); })();      // fen：美分
export const CHART = { path: 'reports/amount-check.png', name: 'amount-check.png', draw(g, w, h) {
  const u = Math.min(w / 16, h / 9), l = w * 0.075, r = w * 0.965, t = h * 0.27, b = h * 0.86, max = 200, step = (r - l) / 30, y = v => b - (b - t) * v / max; g.fillStyle = '#FFFDF7'; g.fillRect(0, 0, w, h); g.textBaseline = 'middle'; g.textAlign = 'left';
  g.fillStyle = PAL.navy; label(g, u * 0.62); g.fillText('Last 30 days of payments, both APIs', l, h * 0.09); label(g, u * 0.36, 500); g.fillStyle = PAL.orange; g.fillRect(l, h * 0.168, u * 0.34, u * 0.34); g.fillStyle = PAL.navy; g.fillText('v1', l + u * 0.5, h * 0.19); g.beginPath(); g.arc(l + u * 1.75, h * 0.19, u * 0.13, 0, 7); g.fill(); g.fillText('v2', l + u * 2.02, h * 0.19); g.textAlign = 'right'; label(g, u * 0.5); g.fillText('Gap: $0.00', r, h * 0.185);
  for (const v of [0, 50, 100, 150, 200]) { g.fillStyle = v ? 'rgba(30,42,90,.12)' : PAL.navy; g.fillRect(l, y(v) - 1, r - l, v ? 1.5 : 2.5); g.fillStyle = '#5A618A'; label(g, u * 0.3, 500); g.fillText(v ? `$${v / 100}M` : '0', l - u * 0.14, y(v)); }
  DAYS.forEach((d, i) => { const v = d.fen / 1e6, x = l + step * i; g.fillStyle = PAL.orange; g.beginPath(); g.roundRect(x + step * 0.16, y(v), step * 0.68, b - y(v), [u * 0.07, u * 0.07, 0, 0]); g.fill(); g.fillStyle = PAL.navy; g.beginPath(); g.arc(x + step / 2, y(v), u * 0.095, 0, 7); g.fill(); if (i % 5 === 0 || i === 29) { g.fillStyle = '#5A618A'; g.textAlign = 'center'; label(g, u * 0.3, 500); g.fillText(d.day, x + step / 2, b + u * 0.36); } });
  g.textAlign = 'left'; g.textBaseline = 'alphabetic';
} };

// ---------- 做出来的文件 ----------
const FIXED = [['JPY and KRW were charged 100 times too much', 'These two have no decimals, but every amount was multiplied by 100. Each currency now lists its own decimals, and an amount with too many is rejected.', 'src/pay/money.ts'], ['A retried refund paid out twice', 'The idempotency key had a random part, so every retry looked like a new refund. The key is now the refund number: however often it retries, it pays out once.', 'src/pay/client-v2.ts'], ['Old webhooks could be replayed', 'Only the signature was checked, not the time. Anything more than five minutes old is now refused.', 'src/webhooks/pay.ts']];
const steps = w => `# Cutover steps

> Rollout: ${WAY[w[0]].pick}. Old refunds: ${w[1] === 'old' ? 'through v1' : 'through v2'}.

## Before you start

- The person on call and Finance both know it’s today
- The rollback runbook is open next to you
- The nightly reconcile job checks both sides (it only knows v1 right now)
- Someone has made a small payment in the sandbox by hand (I couldn’t test this)

## Step by step

1. Run the database migration \`0042_pay_v2.sql\`. It takes about 6 minutes and doesn’t block orders
2. ${WAY[w[0]].steps[0]}
3. ${WAY[w[0]].steps[1]}
4. ${WAY[w[1]].end}

## Three numbers to watch at every step

| What | Normal | Stop if |
| --- | --- | --- |
| Payment success rate | above 97% | below 95% |
| Gap between v1 and v2 | $0.00 | anything else |
| Average response time | under 1.2 s | over 3 s |
`;
const rollback = w => `# Rollback runbook

## One switch

In the config service, set \`kill\` in \`pay-rollout\` to \`true\`. Within ten seconds every new order is back on v1. No deploy needed.

\`\`\`ts
kill: true,              // change this one, leave the rest
\`\`\`

## After you flip it

1. Check the payment success rate. It should recover within a minute
2. Leave orders already paid on v2 alone. Their refunds still go through v2
3. ${w[1] === 'old' ? 'Refunds for old orders go through v1 anyway, so nothing changes' : 'Old orders already have v2 IDs, so their refunds still go through v2'}
4. Save the order IDs from the bad stretch, then look for the cause

## When the switch isn’t enough

- The database migration fails: stop at the current batch, don’t go back and drop columns
- v1 has already shut down: the switch does nothing, the only way forward is to fix v2
`;
const csv = () => ['date,payments,v1 total,v2 total,gap', ...DAYS.map(d => `${d.d.getFullYear()}-${String(d.d.getMonth() + 1).padStart(2, '0')}-${String(d.d.getDate()).padStart(2, '0')},${d.n},${(d.fen / 100).toFixed(2)},${(d.fen / 100).toFixed(2)},0.00`), `Total,${COUNT},${(TOTAL / 100).toFixed(2)},${(TOTAL / 100).toFixed(2)},0.00`].join('\n');
const report = w => `<!DOCTYPE html>
<html lang="en">
<meta charset="utf-8">
<title>Preflight check</title>
<style>
  body  { margin: 0 auto; max-width: 860px; padding: 34px 26px 60px;
          background: #FFF8EC; color: #1E2A5A;
          font: 500 15px/1.65 system-ui, "Segoe UI", sans-serif; }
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
<h1>Preflight check</h1>
<p>Checkout service, payment API v1 to v2. ${WAY[w[0]].now}.</p>
<div class="nums">
  <div><b>238</b>tests, all passed</div>
  <div><b>$0.00</b>gap across ${COUNT.toLocaleString('en-US')} payments in 30 days</div>
  <div><b>${REVIEW.filter(r => r.state === 'done').length} / ${REVIEW.length}</b>review parts finished</div>
  <div><b>3</b>real problems, all fixed</div>
</div>
<h2>The three problems, fixed</h2>
<ol>
${FIXED.map(([a, b, f]) => `  <li><b>${a}.</b> ${b}<br><code>${f}</code></li>`).join('\n')}
</ol>
<h2>The twenty-part review</h2>
<table>
${REVIEW.map(r => `  <tr${r.state === 'stop' ? ' class="bad"' : ''}><td${r.state === 'stop' ? '' : ' class="ok"'}>${r.state === 'stop' ? '✖' : '✔'}</td><td>${r.name}</td><td>${r.what}</td><td>${r.said}${Object.values(FOUND).includes(r.id) ? '. <b>Now fixed</b>' : ''}</td></tr>`).join('\n')}
</table>`;
export const recap = (ways, own) => [`Checkout can now run on the new payment API, and one switch puts it back on the old one. ${WAY[ways[0]].now}. Nothing is live yet: that’s your call.`, `All 238 tests pass, and 30 days of payments match on both sides. The twenty-part review found 3 real problems, all fixed.${own ? ` I didn’t act on the other thing you wrote, “${own}”. Tell me if you want it.` : ''}`];
export const full = (ways, own) => `## Where things stand

Checkout can now run on payment API v2, and one switch puts it back on v1. **Nothing is live yet.** ${WAY[ways[0]].now}, and it ships when you say so.

- The full test suite passes, all 238 tests
- 30 days, 128,406 payments through both APIs: a $0.00 gap
- Nineteen of the twenty review parts finished and found 3 real problems, all fixed. One never ran, see the last section

## What changed

| File | What it does now |
| --- | --- |
| \`src/pay/client-v2.ts\` | Client for the new API: signing, timeouts, no double charges |
| \`src/pay/gateway.ts\` | The single entry point. The order ID alone picks the side, so a retry never switches over${ways[0] === 'shadow' ? '. During the shadow run v2 only computes, and a mismatch raises an alarm' : ''} |${ways[1] === 'new' ? '\n| `src/pay/legacy-ids.ts` | Maps old order IDs to v2 IDs, looked up on refund |' : ''}
| \`src/pay/money.ts\` | No more floats for money. Each currency lists its own decimals |
| \`src/routes/checkout.ts\` | Orders go through the gateway |
| \`src/routes/refund.ts\` | Partial refunds work, refunding too much is stopped |
| \`src/webhooks/pay.ts\` | Accepts webhooks from both versions: v1 is checked as before, v2 with the new signature, five minutes at most |
| \`config/rollout.ts\` | Rollout percentage and the rollback switch, kept in the config service |
| \`db/migrations/0042_pay_v2.sql\` | Adds four columns and backfills in batches, no table locks |

## The three real problems

${FIXED.map(([a, b], i) => `${i + 1}. **${a}.** ${b}`).join('\n')}

## Going live

You picked **${WAY[ways[0]].pick}**, with old refunds ${ways[1] === 'old' ? '**through v1**, which works for 90 days after v1 shuts down' : '**through v2**. All 770k order IDs from the last six months are mapped'}.${own ? ` I didn’t act on the other thing you wrote, “${own}”. Tell me if you want it.` : ''}

1. Run the database migration. It takes about 6 minutes and doesn’t block orders
2. ${WAY[ways[0]].steps[0]}
3. ${WAY[ways[0]].steps[1]}
4. ${WAY[ways[1]].end}

Which numbers to watch at each step, and when to stop, is in \`docs/cutover-steps.md\`.

## Rolling back

In the config service, set \`kill\` in \`pay-rollout\` to \`true\`. Within ten seconds every new order is back on v1, no deploy needed:

\`\`\`ts
kill: true,              // change this one, leave the rest
\`\`\`

Orders already paid on v2 aren’t affected, and their refunds still go through v2. Details are in \`docs/rollback-runbook.md\`.

## Not done, and worth knowing

- **No real payment has gone through the sandbox.** It was unreachable: three tries, three timeouts. Have someone make a small payment by hand before going live.
- The admin pages still call v1 refunds directly in 2 places. I left them alone: Support uses them every day, so agree on a time first.
- The nightly 2 am reconcile job still only knows v1. It has to check both sides before the rollout grows. I ran this 30-day check by hand.
- ${WAY[ways[1]].key}
`;

// 按你选的做出来的全部内容：每个文件一步步变成什么样，最后交出来哪几件
export function build(ways = FIRST) {
  const [w, r] = ways, both = w === 'shadow', ids = r === 'new' ? make('src/pay/legacy-ids.ts', IDS) : null, gate1 = gate(r, both), gate2 = edit('src/pay/gateway.ts', gate1, `export async function charge(input: ChargeInput): Promise<ChargeResult> {
  if (!useV2(input.orderId)) return payV1.charge(input);`, `const fromV1 = (r: V1Charge): ChargeResult => ({
  id: \`v1_\${r.no}\`, status: r.paid ? 'succeeded' : 'failed', capturedMinor: r.cents,
});
${both ? `
/** Shadow run: v2 only computes, never charges. Raise an alarm if it doesn't match v1 */
async function compare(input: ChargeInput, real: ChargeResult) {
  const gap = toMinor(input.amount, input.currency) - real.capturedMinor;
  if (gap) await alarm(\`\${input.orderId}: v1 and v2 differ by \${gap}\`);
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
  if (!m) throw new RangeError(\`bad amount: \${amount}\`);
  return Number(m[1] + (m[2] ?? '').padEnd(2, '0'));`);
  const money2 = edit('src/pay/money.ts', money1.text, `/** v1 takes dollars, v2 takes the smallest unit of the currency */
export function toMinor(amount: string, currency: Currency): number {
  const m = /^(\\d+)(?:\\.(\\d{1,2}))?$/.exec(amount);
  if (!m) throw new RangeError(\`bad amount: \${amount}\`);
  return Number(m[1] + (m[2] ?? '').padEnd(2, '0'));
}

/** The other way around, for falling back to v1 */
export function toMajor(minor: number, currency: Currency): number {
  return minor / 100;`, `/** Decimals per currency. JPY and KRW have none */
const DIGITS: Record<Currency, number> = { USD: 2, EUR: 2, GBP: 2, JPY: 0, KRW: 0 };

/** v1 takes dollars, v2 takes the smallest unit of the currency */
export function toMinor(amount: string, currency: Currency): number {
  const n = DIGITS[currency], m = /^(\\d+)(?:\\.(\\d+))?$/.exec(amount);
  if (!m || (m[2]?.length ?? 0) > n) throw new RangeError(\`bad amount: \${amount} \${currency}\`);
  return Number(m[1] + (m[2] ?? '').padEnd(n, '0'));
}

/** The other way around, for falling back to v1 */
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
  if (minor > left) return res.status(409).json({ error: 'More than can still be refunded', left });

  const no = await orders.openRefund(order.id, minor, req.body.reason);`);
  const hook1 = edit('src/webhooks/pay.ts', HOOK.replace('import { createHash }', 'import { createHash, createHmac, timingSafeEqual }'), `  const want = createHash('md5').update(raw + process.env.PAY_V1_KEY).digest('hex');
  return want === header;`, `  if (!header.startsWith('t=')) {      // still on v1: check as before, delete after cutover
    const old = createHash('md5').update(raw + process.env.PAY_V1_KEY).digest('hex');
    return old === header;
  }
  const [t, sig] = header.split(',').map(s => s.split('=')[1]);
  const want = createHmac('sha256', process.env.PAY_V2_SECRET!).update(\`\${t}.\${raw}\`).digest();
  return timingSafeEqual(want, Buffer.from(sig, 'hex'));`);
  const hook2 = edit('src/webhooks/pay.ts', hook1.text, `  const [t, sig] = header.split(',').map(s => s.split('=')[1]);`, `  const [t, sig] = header.split(',').map(s => s.split('=')[1]);
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;      // older than five minutes: refuse`);
  const shop = edit('src/routes/checkout.ts', CHECKOUT.replace("import { payV1 } from '../pay/client-v1';", "import { charge } from '../pay/gateway';"), `  const r = await payV1.charge({ orderId: order.id, amount: order.total, token: req.body.token });
  if (!r.paid) return res.status(402).json({ error: 'Payment failed' });

  await orders.markPaid(order.id, r.no);`, `  const r = await charge({
    orderId: order.id, amount: order.total, currency: order.currency, token: req.body.token,
  });
  if (r.status !== 'succeeded') return res.status(402).json({ error: 'Payment failed, try another card' });

  await orders.markPaid(order.id, r.id, r.capturedMinor);`);
  const client2 = edit('src/pay/client-v2.ts', CLIENT.replace('import { createHmac, randomUUID }', 'import { createHmac }'), `      \`refund:\${id}:\${randomUUID()}\`),`, `      \`refund:\${no}\`),                  // refund number: every retry is the same refund`);
  const sql = make('db/migrations/0042_pay_v2.sql', SQL), spec = make('test/pay/gateway.test.ts', SPEC), flag = make('config/rollout.ts', roll(w)), client1 = make('src/pay/client-v2.ts', CLIENT);
  const guide = steps(ways), undo = rollback(ways), html = report(ways), book = csv(), size = s => new TextEncoder().encode(s).length, file = (path, kind, text, more) => ({ name: path.split('/').pop(), path, kind, text, size: text ? size(text) : 0, plus: text ? text.replace(/\n$/, "").split("\n").length : 0, fresh: true, ...more });
  // 做什么、内容、结果、{ lead: 写多久内容才到，run: 跑多久，gap: 做完隔多久来下一件 }。gap 短的那几处，是故意让新的打断旧的
  const code = (f, lead, gap) => ['code', f, {}, { lead, run: 0, gap }], run = (cmd, out, sec, gap, more) => ['run', { cmd }, { out, ...more }, { run: sec, gap }];
  return {
    html, files: [file('reports/preflight-check.html', 'page', html), file('docs/cutover-steps.md', 'file', guide), file('docs/rollback-runbook.md', 'file', undo), { ...CHART, kind: 'image', size: 61400, fresh: true }, file('src/pay/gateway.ts', 'file', gate2.text), file('src/pay/client-v2.ts', 'file', client2.text), file('db/migrations/0042_pay_v2.sql', 'file', SQL), file('reports/reconciliation.csv', 'file', book)],
    build: [
      code(flag, 0.8, 1.9), ...(ids ? [code(ids, 0.6, 1.6), run(MAPS.cmd, MAPS.out, 1.6, 1.4)] : []), code(client1, 1.4, 1.3), code(make('src/pay/gateway.ts', gate1), 1.2, 3.2),                                                              // 客户端还在往外写，下一个文件就开始了
      run(CHECK, bad1(gate1), 2.2, 1.5, { ok: false }), code(gate2, 0.8, 2.8), run(CHECK, 'No errors', 1.8, 1.3), 4,                                                          // 报错刚看清，就去改
      code(money1, 0.6, 1.1), code(back1, 0.4, 1), code(hook1, 0.4, 2.6), 5, code(sql, 1, 2.5), code(spec, 1.1, 2.5),                                              // 连着改三个
      run(ALL, '', 1.3, 0.3, { bg: true }),
    ],
    after: [run('git diff --stat', stat([flag, sql, client1, { path: 'src/pay/gateway.ts', text: gate2.text }, ...(ids ? [ids] : []), money1, back1, hook1, spec]), 0.4, 1.3), { all: [['read', { path: 'src/routes/checkout.ts', text: CHECKOUT }, {}, { run: 0.3 }], ['read', { path: 'src/routes/refund.ts', text: back1.text }, {}, { run: 0.4 }], ['search', { q: 'payment rollout split by order id' }, { hits: HITS.slice(0, 4) }, { run: 1.6 }], run('npx eslint src/pay', 'No problems', 2.4)], gap: 0.9 }, code(shop, 0.9, 2.6)],      // 一下子来四件
    limit: ['One test fails: nothing stops a refund larger than the payment. Adding that.', code(back2, 0.8, 2.4), run('npm test -- refund', '✔ refund 25 tests\n\n25 tests, 25 passed, 0 failed', 1.9, 1.2)],
    fix: {
      [FOUND.money]: ['JPY has no decimals, so right now we’d charge a hundred times too much. Fixing it.', code(money2, 0.8, 2.7), run('npm test -- money', '✔ money 19 tests\n\n19 tests, 19 passed, 0 failed', 1.3, 0.8)],
      [FOUND.key]: ['The refund key has a random part, so a retry pays out twice. I’ll use the refund number instead.', code(client2, 0.8, 2.5)], [FOUND.replay]: ['The webhook checks the signature but not the time. Adding a five-minute limit.', code(hook2, 0.8, 2.4)],
    },
    last: [
      run(ALL, tests({ checkout: 38, refund: 25, webhook: 20, money: 19 }), 3.2, 1.6), run(RECON2.cmd, RECON2.out, 3.2, 1.8), ['image', { path: CHART.path, name: CHART.name, draw: CHART.draw }, {}, { run: 0.2, gap: 2.6 }],
      code(make('docs/cutover-steps.md', guide), 0.9, 1.4), code(make('docs/rollback-runbook.md', undo), 0.8, 1.9), code(make('reports/preflight-check.html', html), 1.1, 3),
    ],
  };
}
export const DIG = [...TESTS.map((f, i) => ['read', f, {}, { run: 0.18, gap: i === 11 ? 0.1 : 0.03 }]), ['run', { cmd: ALL }, { out: '✔ checkout 38 tests\n✔ refund 21 tests\n✔ webhook 17 tests\n✔ everything else 136 tests\n\n212 tests, 212 passed, 0 failed' }, { run: 3.2, gap: 1.4 }],      // 十二个文件刚读完，马上跑命令
  ['search', { q: FIND }, { hits: HITS }, { run: 1.6, gap: 1.3 }], ['page', PAGE, {}, { run: 2.1, gap: 1.2 }], ['image', { path: FLOW.path, name: FLOW.name, draw: FLOW.draw }, {}, { run: 0.2, gap: 2.4 }]];
export const LOOK = [{ all: READS.map((f, i) => ['read', f, {}, { run: 0.15 + i * 0.06 }]), gap: 1.6 }, ['run', { cmd: GREP.cmd }, { out: GREP.out }, { run: 0.5, gap: 1.8 }]];
export const SAY = { look: 'I won’t touch the code yet. I’ll read the checkout path myself and send six helpers to look into the rest.', found: 'I’ve got the picture: 10 uses of v1 in 5 files, different rules for refunds and signatures, and 3 places doing money math in floats. Two things are yours to decide.', split: 'The full test suite goes to the background, and the review starts right now, in twenty parts.', all: 'Nineteen of twenty review parts are back. One never ran: the sandbox is unreachable. All three real problems are fixed, so now I’ll check everything from start to finish.' };

export const TEXT = JSON.stringify([['ratio', 'old'], ['shadow', 'new'], ['all', 'old']].map(w => [build(w), full(w, ''), recap(w, ''), okay(w, '')]));      // 演到时会出现的全部字，开门前先把字体取好

// ---------- 小场景用的 ----------
// "连读 12 个文件"和"一口气 16 件事"用的小工具：每个文件内容不一样，改的就是标题那一行
const TOOLS = ['Sticky notes', 'Countdown', 'Unit converter', 'Random picker', 'Expenses', 'Water reminder', 'Color picker', 'QR codes', 'Word count', 'Passwords', 'Checklist', 'World clock'];
export const tool = (i, title = `<title>${TOOLS[i - 1]}</title>`) => `<!DOCTYPE html>\n<html lang="en">\n<meta charset="utf-8">\n${title}\n<style>\n  body { background: #FFF8EC; color: #1E2A5A; }\n  main { width: 640px; margin: 48px auto; }\n</style>\n<main id="app"><h1>${TOOLS[i - 1]}</h1></main>`;
export const retitle = (i, slip) => { const del = `<title>tool-${i}</title>`, add = `<title>${TOOLS[i - 1]}<${slip ? '' : '/'}title>`; return { lang: 'html', op: 'edit', whole: true, text: tool(i, add), del: [del], add: [add] }; };      // slip：结束标签少写一道斜杠，后面的检查才真有东西可报
// 工作流：十二个小工具每个查五样，最后汇总，一共六十一个。便签的打印样式那一个会失败
export const SWEEP = [...[['load speed', 'Find issues'], ['print styles', 'Find issues'], ['mobile layout', 'Find issues'], ['keyboard use', 'Verify each'], ['wording', 'Verify each']].flatMap(([look, step]) => TOOLS.map((t, k) => ({ name: `${t}: ${look}`, what: `Check the ${look} of “${t}”`, step, bad: k === 0 && look === 'print styles' }))), { name: 'Sum up', what: 'Put all the findings together', step: 'Sum up' }].map((a, i) => ({ id: 'x' + i, ...a, said: a.bad ? 'The browser stopped responding' : 'No issues', need: Math.round(5e4 + (i * 7919 % 61) * 1300) }));
// 一次问三题：一道单选，一道多选，一道选项带样子
export const QUIZ = [
  { header: 'Storage', question: 'Where should finished notes be saved?', multiSelect: false, options: [
    { label: 'In the browser', description: 'Easiest, but only on this computer' },
    { label: 'A text file', description: 'You can back it up, but you save by hand' },
  ] },
  { header: 'Features', question: 'What goes into the first version? Pick as many as you like.', multiSelect: true, options: [
    { label: 'Search', description: 'Finds notes as you type' },
    { label: 'Pinning', description: 'Important notes stay on top' },
    { label: 'Colors', description: 'Six backgrounds' },
  ] },
  { header: 'Layout', question: 'How should the notes be arranged?', multiSelect: false, options: [
    { label: 'Grid', description: 'See many notes at a glance', preview: '┌───────┐ ┌───────┐ ┌───────┐\n│ ───── │ │ ───── │ │ ───── │\n│ ───   │ │ ────  │ │ ──    │\n└───────┘ └───────┘ └───────┘\n┌───────┐ ┌───────┐ ┌───────┐\n│ ───── │ │ ───── │ │   +   │\n│ ──    │ │ ───   │ │       │\n└───────┘ └───────┘ └───────┘' },
    { label: 'List', description: 'Read more of each note', preview: '┌───────────────────────────┐\n│ ───────────────────────── │\n│ ──────────────────        │\n└───────────────────────────┘\n┌───────────────────────────┐\n│ ───────────────────────── │\n│ ────────────              │\n└───────────────────────────┘' },
  ] },
];

// ---------- 另外几个会话 ----------
// 前面聊过、做过的。写法：['you', 几分钟前, 说了什么]、['claude', 说了什么]、[做的事, 写上什么]
export const LOGIN = {
  todo: ['Read three days of logs', 'Find the cause', 'Fix it and add tests'],
  story: [['you', 9, 'Some users get logged out in the middle of things. Can you find out why?'], ['claude', 'I’ll start with the last three days of logs and line up the times.'], ['run', 'node scripts/logs.mjs --status 401 --days 3'], ['claude', 'They all fall in the first minute of the hour, which is exactly when login tokens are refreshed.'], ['read', 'src/auth/refresh.ts'], ['run', 'node scripts/replay.mjs --case refresh']],
  ask: [{ header: 'How to fix', question: 'When two tabs refresh the login token at once, the second cancels the first. How should we fix it?', multiSelect: false, options: [
    { label: 'Grace period', description: 'The old token works one more minute' },
    { label: 'Single refresh', description: 'Other tabs wait. A slightly bigger change' },
    { label: 'Just add logs', description: 'Watch it for two more days' },
  ] }],
  done: {
    'Grace period': 'Fixed: after a refresh, the old token works for one more minute. Two tabs refreshing at once no longer log anyone out. I added 3 tests, all passing.',
    'Single refresh': 'Fixed: only one tab refreshes at a time, and the others wait for its result. I added 5 tests, all passing.',
    'Just add logs': 'I left the logic alone and only added logs around the token refresh. Look at the 401 entries in two days and we’ll know whether this is it.',
  },
  other: 'I noted what you wrote. Say so if you want me to go ahead with it. The code is unchanged for now.',
};
// 演示用的四个会话。s1a 是第一个会话开出来的子会话
export const SESSIONS = [
  { id: 's1', title: 'Payment API to v2' },
  { id: 's1a', title: 'Read the v1 notice', parent: 's1' },
  { id: 's2', title: 'Random logouts' },
  { id: 's3', title: 'Weekly report sheet' },
];
const NOTICE = `# Deprecation notice, in short

- v1 stops taking payments on December 31 at 23:59
- The refund endpoint stays up 90 more days, until March 31
- The v1 key expires together with the refund endpoint
- Moving to v2 is free, but you need to request a new key
`;
// 早就做完的两个：子会话已经看过，周报那个还没看
export const SIDE = {
  s1a: { story: [['you', 52, 'The payment provider sent a long deprecation notice. What does it mean for us?'], ['claude', 'I’ll read all of it and keep only what affects us.'], ['read', 'inbox/deprecation-notice.pdf'], ['make', 'docs/deprecation-notice.md']], todo: ['Read the whole notice', 'Note what affects us'], recap: ['The notice says: v1 stops taking payments on December 31 at 23:59, refunds stay open 90 more days, and the key expires with them.', 'The short version stays here. The migration session only gets this paragraph.'], files: [{ name: 'deprecation-notice.md', path: 'docs/deprecation-notice.md', kind: 'file', text: NOTICE, size: 256, fresh: false }] },
  s3: { story: [['you', 95, 'Merge these three weekly reports into one sheet'], ['claude', 'I’ll read all three first, then decide on the columns.'], ['read', 'weekly-team-1.docx'], ['read', 'weekly-team-2.docx'], ['read', 'weekly-team-3.docx'], ['claude', 'Each one is written differently, so they all get the same three columns: done, in progress, blocked.'], ['make', 'weekly-report.xlsx'], ['run', 'python check.py weekly-report.xlsx']], todo: ['Read the three reports', 'Merge them into one sheet', 'Check the numbers'], recap: ['The three weekly reports are now one sheet: a row per person, with columns for done, in progress and blocked. The originals are untouched.'], files: [{ name: 'weekly-report.xlsx', path: 'weekly-report.xlsx', kind: 'file', size: 14300, fresh: true }] },
};
