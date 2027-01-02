import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';

// Run only against the disposable local stack started for this test. The fixed
// destination and explicit opt-in prevent this fixture from reaching a real DB.
const enabled = process.env.QLAOK_DISPOSABLE_PG_TEST === '1';
const connection = {
  host: '127.0.0.1',
  port: 55449,
  user: 'postgres',
  database: 'qlaok_e2e',
};
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('PostgreSQL serializes same-key table settlement and preserves replay scope', { skip: !enabled, timeout: 30000 }, async () => {
  const suffix = randomUUID().slice(0, 12);
  const owner = `qa-owner-${suffix}`;
  const shop = `qa-shop-${suffix}`;
  const session = `qa-session-${suffix}`;
  const otherSession = `qa-other-${suffix}`;
  const key = `qa-pay-${suffix}`;
  const order = `qa-order-${suffix}`;
  const later = `qa-later-${suffix}`;
  const other = `qa-other-order-${suffix}`;
  const admin = new pg.Client({ ...connection, application_name: `qa-admin-${suffix}` });
  const blocker = new pg.Client({ ...connection, application_name: `qa-block-${suffix}` });
  const first = new pg.Client({ ...connection, application_name: `qa-first-${suffix}` });
  const second = new pg.Client({ ...connection, application_name: `qa-second-${suffix}` });
  const clients = [admin, blocker, first, second];

  try {
    await Promise.all(clients.map((client) => client.connect()));
    await admin.query('INSERT INTO profiles (id, email) VALUES ($1, $2)', [owner, `${suffix}@example.test`]);
    await admin.query('INSERT INTO shops (id, owner_id, slug, name, is_published) VALUES ($1, $2, $3, $4, true)', [shop, owner, shop, 'QA settlement']);
    await admin.query(`INSERT INTO orders
      (id, order_code, shop_id, table_label, session_id, status, payment_status,
       subtotal_amount, total_amount, bill_version, items, idempotency_key)
      VALUES ($1::text, $1::text, $2, 'QA table', $3, 'new', 'unpaid', 35000, 35000, 1, '[]'::jsonb, $4)`,
    [order, shop, session, `create-${suffix}`]);

    await blocker.query('BEGIN');
    await blocker.query('SELECT id FROM orders WHERE id = $1 FOR UPDATE', [order]);
    const sql = 'SELECT public.settle_table_bill_atomic($1, $2, NULL, $3, $4, $5, false, NOW(), $6, $7) AS result';
    const args = [shop, session, 'cash', key, owner, 35000, 1];
    const firstResult = first.query(sql, args);
    const waitForLocks = async (count) => {
      for (let attempt = 0; attempt < 100; attempt++) {
        const { rows } = await admin.query(
          "SELECT count(*)::int AS count FROM pg_stat_activity WHERE application_name = ANY($1::text[]) AND wait_event_type = 'Lock'",
          [[`qa-first-${suffix}`, `qa-second-${suffix}`]]
        );
        if (rows[0].count >= count) return;
        await pause(50);
      }
      throw new Error(`Expected ${count} settlement connection(s) to wait on a lock`);
    };
    await waitForLocks(1);
    const secondResult = second.query(sql, args);
    await waitForLocks(2);
    await blocker.query('COMMIT');

    const [a, b] = await Promise.all([firstResult, secondResult]);
    assert.deepEqual(a.rows[0].result.map((row) => row.id), [order]);
    assert.deepEqual(b.rows[0].result.map((row) => row.id), [order]);
    const settled = (await admin.query('SELECT status, payment_status, payment_idempotency_key FROM orders WHERE id = $1', [order])).rows[0];
    assert.equal(settled.status, 'new');
    assert.equal(settled.payment_status, 'paid');
    assert.equal(settled.payment_idempotency_key, `${key}:${order}`);

    await admin.query(`INSERT INTO orders
      (id, order_code, shop_id, table_label, session_id, status, payment_status,
       subtotal_amount, total_amount, bill_version, items, idempotency_key)
      VALUES ($1::text, $1::text, $3, 'QA table', $4, 'new', 'unpaid', 12000, 12000, 1, '[]'::jsonb, $6),
             ($2::text, $2::text, $3, 'Other table', $5, 'new', 'unpaid', 18000, 18000, 1, '[]'::jsonb, $7)`,
    [later, other, shop, session, otherSession, `later-${suffix}`, `other-${suffix}`]);
    const replay = await first.query(sql, args);
    assert.deepEqual(replay.rows[0].result.map((row) => row.id), [order]);
    await assert.rejects(
      second.query(sql, [shop, otherSession, 'cash', key, owner, 18000, 1]),
      /DUPLICATE_PAYMENT_IDEMPOTENCY_KEY/
    );
    const unpaid = (await admin.query('SELECT id, payment_status FROM orders WHERE id = ANY($1::text[]) ORDER BY id', [[later, other]])).rows;
    assert.equal(unpaid.length, 2);
    assert.ok(unpaid.every((row) => row.payment_status === 'unpaid'));

    const privileges = (await admin.query(`SELECT
      has_function_privilege('anon', 'public.settle_table_bill_atomic(text,text,text,text,text,text,boolean,timestamptz,numeric,integer)', 'EXECUTE') AS anon,
      has_function_privilege('authenticated', 'public.settle_table_bill_atomic(text,text,text,text,text,text,boolean,timestamptz,numeric,integer)', 'EXECUTE') AS authenticated,
      has_function_privilege('service_role', 'public.settle_table_bill_atomic(text,text,text,text,text,text,boolean,timestamptz,numeric,integer)', 'EXECUTE') AS service_role`)).rows[0];
    assert.deepEqual(privileges, { anon: false, authenticated: false, service_role: true });
  } finally {
    await Promise.all(clients.map((client) => client.end().catch(() => {})));
  }
});
