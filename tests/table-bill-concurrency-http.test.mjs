import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';

// Explicitly enabled only with the isolated stack bound to these loopback ports.
const enabled = process.env.QLAOK_DISPOSABLE_PG_TEST === '1';
const origins = ['http://127.0.0.1:33341', 'http://127.0.0.1:33342'];
const dbConfig = { host: '127.0.0.1', port: 55449, user: 'postgres', database: 'qlaok_e2e' };
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('two application processes replay the same table settlement without a second charge or audit', { skip: !enabled, timeout: 45000 }, async () => {
  const login = await fetch(`${origins[0]}/api/auth`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'demo_login' }),
  });
  assert.equal(login.status, 200);
  const auth = await login.json();
  assert.ok(auth.accessToken);
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${auth.accessToken}` };
  const suffix = randomUUID();
  const session = `qa-http-session-${suffix}`;
  const key = `qa-http-settle-${suffix}`;
  const create = await fetch(`${origins[0]}/api/orders`, {
    method: 'POST', headers,
    body: JSON.stringify({
      shop_id: 'shop-fnb-001', source: 'counter_pos', session_id: session,
      table_label: 'QA HTTP race', payment_method: 'cash',
      idempotency_key: `qa-http-create-${suffix}`,
      items: [{ item_id: 'item-fnb-3', quantity: 1 }],
    }),
  });
  const created = await create.json();
  assert.equal(create.status, 201, JSON.stringify(created));
  const orderId = created.order.id;
  const billResponse = await fetch(`${origins[0]}/api/orders?action=table_bill&shopId=shop-fnb-001&session_id=${encodeURIComponent(session)}`, { headers });
  const bill = await billResponse.json();
  assert.equal(billResponse.status, 200, JSON.stringify(bill));

  const blocker = new pg.Client(dbConfig);
  const monitor = new pg.Client(dbConfig);
  await Promise.all([blocker.connect(), monitor.connect()]);
  try {
    await blocker.query('BEGIN');
    await blocker.query('SELECT id FROM orders WHERE id=$1 FOR UPDATE', [orderId]);
    const body = JSON.stringify({
      action: 'settle_table_bill', shop_id: 'shop-fnb-001', session_id: session,
      payment_method: 'cash', expected_total: bill.tableBill.total_amount,
      expected_bill_version: bill.tableBill.bill_version, payment_idempotency_key: key,
    });
    const submit = async (origin) => {
      const response = await fetch(`${origin}/api/orders`, { method: 'POST', headers, body, signal: AbortSignal.timeout(30000) });
      return { status: response.status, body: await response.json() };
    };
    const pending = origins.map(submit);
    let waiting = 0;
    for (let attempt = 0; attempt < 120 && waiting < 2; attempt++) {
      await pause(250);
      const result = await monitor.query("SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname='qlaok_e2e' AND wait_event_type='Lock' AND query ILIKE '%settle_table_bill_atomic%'");
      waiting = result.rows[0].count;
    }
    assert.ok(waiting >= 2, `Expected both RPCs to wait; observed ${waiting}`);
    await blocker.query('COMMIT');
    const results = await Promise.all(pending);
    for (const result of results) {
      assert.equal(result.status, 200, JSON.stringify(result.body));
      assert.deepEqual(result.body.tableBill.order_ids, [orderId]);
      assert.equal(result.body.tableBill.payment_status, 'paid');
    }
    const persisted = (await monitor.query('SELECT status, payment_status, total_amount, payment_idempotency_key FROM orders WHERE id=$1', [orderId])).rows[0];
    assert.equal(persisted.status, 'new');
    assert.equal(persisted.payment_status, 'paid');
    assert.equal(Number(persisted.total_amount), bill.tableBill.total_amount);
    assert.equal(persisted.payment_idempotency_key, `${key}:${orderId}`);
    const audit = await monitor.query("SELECT count(*)::int AS count FROM order_audit_logs WHERE order_id=$1 AND action='settle_table_bill'", [orderId]);
    assert.equal(audit.rows[0].count, 1);
    const replay = await submit(origins[0]);
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.body.tableBill.order_ids, [orderId]);
    const replayAudit = await monitor.query("SELECT count(*)::int AS count FROM order_audit_logs WHERE order_id=$1 AND action='settle_table_bill'", [orderId]);
    assert.equal(replayAudit.rows[0].count, 1);
  } finally {
    await Promise.all([blocker.end().catch(() => {}), monitor.end().catch(() => {})]);
  }
});
