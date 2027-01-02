import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import {
  resetMposStoreForTests,
  setMposDbClientForTests,
} from '@/lib/mpos-store';
import {
  setOrderAuditDbClientForTests,
  setSupabaseDbClientForTests,
} from '@/lib/db';
import { setShopMembershipDbClientForTest } from '@/lib/shop-permissions';
import {
  issueSessionToken,
  SESSION_COOKIE_NAME,
  setOrderAuditLogFileForTests,
} from '@/lib/server-auth';
import { setShopTablesDbClientForTests } from '@/lib/shop-tables';
import {
  GET as getOrdersRoute,
  PATCH as patchOrdersRoute,
  POST as postOrdersRoute,
} from '@/app/api/orders/route';

interface OrderSnapshotRow {
  id: string;
  order_code: string;
  session_id: string | null;
  status: string;
  payment_status: string;
  payment_method: string | null;
  total_amount: number;
  bill_version: number | null;
  paid_at: string | null;
  paid_by: string | null;
  payment_idempotency_key: string | null;
  refunded_at: string | null;
}

function createPgliteSupabaseClient(db: PGlite) {
  const ident = (value: string) => {
    assert.match(value, /^[a-z_][a-z0-9_]*$/i);
    return `"${value}"`;
  };

  class PgQueryBuilder {
    private table: string;
    private mode: 'select' | 'insert' | 'update' | 'delete' = 'select';
    private columns = '*';
    private eqFilters: Array<[string, unknown]> = [];
    private neqFilters: Array<[string, unknown]> = [];
    private ilikeFilters: Array<[string, string]> = [];
    private inFilters: Array<[string, unknown[]]> = [];
    private singleMode: 'none' | 'maybe' | 'single' = 'none';
    private payload: Record<string, unknown> | null = null;
    private orderSpecs: Array<{ col: string; ascending: boolean }> = [];
    private limitCount: number | null = null;
    private rangeSpec: { from: number; to: number } | null = null;

    constructor(table: string) {
      this.table = table;
    }

    select(columns = '*') {
      if (this.mode === 'select') {
        this.columns = columns;
      }
      return this;
    }

    insert(row: Record<string, unknown> | Array<Record<string, unknown>>) {
      this.mode = 'insert';
      this.payload = Array.isArray(row) ? (row[0] ?? {}) : row;
      return this;
    }

    update(patch: Record<string, unknown>) {
      this.mode = 'update';
      this.payload = patch;
      return this;
    }

    delete() {
      this.mode = 'delete';
      return this;
    }

    eq(col: string, val: unknown) {
      this.eqFilters.push([col, val]);
      return this;
    }

    neq(col: string, val: unknown) {
      this.neqFilters.push([col, val]);
      return this;
    }

    ilike(col: string, pattern: string) {
      this.ilikeFilters.push([col, pattern]);
      return this;
    }

    in(col: string, values: unknown[]) {
      this.inFilters.push([col, values]);
      return this;
    }

    order(col: string, opts?: { ascending?: boolean }) {
      this.orderSpecs.push({ col, ascending: opts?.ascending !== false });
      return this;
    }

    limit(n: number) {
      this.limitCount = n;
      return this;
    }

    range(from: number, to: number) {
      this.rangeSpec = { from, to };
      return this;
    }

    maybeSingle() {
      this.singleMode = 'maybe';
      return this.execute();
    }

    single() {
      this.singleMode = 'single';
      return this.execute();
    }

    then<TResult1 = unknown, TResult2 = never>(
      onfulfilled?:
        | ((value: { data: unknown; error: unknown }) => TResult1 | PromiseLike<TResult1>)
        | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ): Promise<TResult1 | TResult2> {
      return this.execute().then(onfulfilled ?? undefined, onrejected ?? undefined);
    }

    private async execute(): Promise<{ data: unknown; error: unknown }> {
      try {
        const params: unknown[] = [];
        const buildWhere = () => {
          const clauses: string[] = [];
          for (const [col, val] of this.eqFilters) {
            if (val === null) {
              clauses.push(`${ident(col)} IS NULL`);
            } else {
              params.push(val);
              clauses.push(`${ident(col)} = $${params.length}`);
            }
          }
          for (const [col, val] of this.neqFilters) {
            params.push(val);
            clauses.push(`${ident(col)} <> $${params.length}`);
          }
          for (const [col, pat] of this.ilikeFilters) {
            params.push(pat);
            clauses.push(`${ident(col)} ILIKE $${params.length}`);
          }
          for (const [col, vals] of this.inFilters) {
            if (vals.length === 0) {
              clauses.push('FALSE');
            } else {
              const ph = vals.map((v) => {
                params.push(v);
                return `$${params.length}`;
              });
              clauses.push(`${ident(col)} IN (${ph.join(', ')})`);
            }
          }
          return clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';
        };

        if (this.mode === 'insert' && this.payload) {
          const keys = Object.keys(this.payload).filter(
            (k) => this.payload![k] !== undefined
          );
          const cols = keys.map(ident).join(', ');
          const placeholders = keys.map((k) => {
            const v = this.payload![k];
            if (v !== null && typeof v === 'object') {
              params.push(JSON.stringify(v));
              return `$${params.length}::jsonb`;
            }
            params.push(v);
            return `$${params.length}`;
          });
          const { rows } = await db.query(
            `INSERT INTO ${ident(this.table)} (${cols}) VALUES (${placeholders.join(', ')}) RETURNING *`,
            params
          );
          return {
            data: this.singleMode !== 'none' ? (rows[0] ?? null) : rows,
            error: null,
          };
        }

        if (this.mode === 'update' && this.payload) {
          const keys = Object.keys(this.payload).filter(
            (k) => this.payload![k] !== undefined
          );
          const sets = keys.map((k) => {
            const v = this.payload![k];
            if (v !== null && typeof v === 'object') {
              params.push(JSON.stringify(v));
              return `${ident(k)} = $${params.length}::jsonb`;
            }
            params.push(v);
            return `${ident(k)} = $${params.length}`;
          });
          const whereSql = buildWhere();
          const { rows } = await db.query(
            `UPDATE ${ident(this.table)} SET ${sets.join(', ')}${whereSql} RETURNING *`,
            params
          );
          return {
            data: this.singleMode !== 'none' ? (rows[0] ?? null) : rows,
            error: null,
          };
        }

        if (this.mode === 'delete') {
          const whereSql = buildWhere();
          const { rows } = await db.query(
            `DELETE FROM ${ident(this.table)}${whereSql} RETURNING *`,
            params
          );
          return {
            data: this.singleMode !== 'none' ? (rows[0] ?? null) : rows,
            error: null,
          };
        }

        const selectCols =
          this.columns === '*'
            ? '*'
            : this.columns
                .split(',')
                .map((c) => ident(c.trim()))
                .join(', ');
        const whereSql = buildWhere();
        const orderSql = this.orderSpecs.length
          ? ` ORDER BY ${this.orderSpecs
              .map((o) => `${ident(o.col)} ${o.ascending ? 'ASC' : 'DESC'}`)
              .join(', ')}`
          : '';
        let limitOffsetSql = '';
        if (this.rangeSpec) {
          const count = Math.max(0, this.rangeSpec.to - this.rangeSpec.from + 1);
          limitOffsetSql = ` LIMIT ${count} OFFSET ${Math.max(0, this.rangeSpec.from)}`;
        } else if (typeof this.limitCount === 'number') {
          limitOffsetSql = ` LIMIT ${Math.max(0, Math.floor(this.limitCount))}`;
        }

        const { rows } = await db.query(
          `SELECT ${selectCols} FROM ${ident(this.table)}${whereSql}${orderSql}${limitOffsetSql}`,
          params
        );
        return {
          data: this.singleMode !== 'none' ? (rows[0] ?? null) : rows,
          error: null,
        };
      } catch (err) {
        const pgErr = err as { code?: string; message?: string };
        return {
          data: null,
          error: {
            code: pgErr?.code || 'PGLITE_ERR',
            message: err instanceof Error ? err.message : String(err),
          },
        };
      }
    }
  }

  return {
    from(table: string) {
      return new PgQueryBuilder(table);
    },
    async rpc(name: string, args: Record<string, unknown> = {}) {
      try {
        assert.match(name, /^[a-z_]+$/);
        const keys = Object.keys(args);
        const values: unknown[] = [];
        const paramList = keys
          .map((k) => {
            assert.match(k, /^[a-z_]+$/);
            const v = args[k];
            if (v !== null && typeof v === 'object') {
              values.push(JSON.stringify(v));
              return `${k} := $${values.length}::jsonb`;
            }
            values.push(v);
            return `${k} := $${values.length}`;
          })
          .join(', ');
        const { rows } = await db.query<{ result: unknown }>(
          `SELECT public.${name}(${paramList}) AS result`,
          values
        );
        return { data: rows[0]?.result ?? null, error: null };
      } catch (err) {
        return {
          data: null,
          error: { message: err instanceof Error ? err.message : String(err) },
        };
      }
    },
  };
}

interface SettleAuditRow {
  order_id: string | null;
  action: string;
}

interface SessionBillFixture {
  db: PGlite;
  shopId: string;
  sessionId: string;
  tableId: string;
  tableLabel: string;
  ownerId: string;
  ownerCookie: string;
  createOrder: (itemId: 'item-repro-10k' | 'item-repro-20k') => Promise<string>;
  getOrderRows: () => Promise<OrderSnapshotRow[]>;
  getSettleAuditRows: () => Promise<SettleAuditRow[]>;
}

async function withSessionBillFixture(
  opts: {
    shopId: string;
    sessionId: string;
    tableId: string;
    tableLabel: string;
  },
  fn: (fixture: SessionBillFixture) => Promise<void>
): Promise<void> {
  const db = new PGlite({ extensions: { uuid_ossp } });
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qlaok-session-bill-refund-repro-'));
  const previousSessionSecret = process.env.SESSION_SECRET;
  const previousStoreFile = process.env.QLAOK_MPOS_STORE_FILE;

  try {
    process.env.SESSION_SECRET = 'synthetic-test-session-secret-refund-repro-0000';
    process.env.QLAOK_MPOS_STORE_FILE = path.join(tempDir, 'mpos-store.json');

    await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA auth;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;`);
    for (const file of fs
      .readdirSync('supabase/migrations')
      .filter((file) => file.endsWith('.sql'))
      .sort()) {
      await db.exec(fs.readFileSync(path.join('supabase/migrations', file), 'utf8'));
    }

    const { shopId, sessionId, tableId, tableLabel } = opts;
    const ownerId = 'owner-repro-refund';

    await db.exec(`
      INSERT INTO profiles (id, email, plan) VALUES
        ('${ownerId}', 'owner-repro@test.local', 'premium');
      INSERT INTO shops (id, owner_id, slug, name, is_published) VALUES (
        '${shopId}',
        '${ownerId}',
        '${shopId}',
        'Repro Refund Shop',
        true
      );
      INSERT INTO categories (id, shop_id, name_i18n) VALUES
        ('cat-repro', '${shopId}', '{"vi":"Món thử"}');
      INSERT INTO shop_tables (id, shop_id, table_code, name, is_active, sort_order) VALUES
        ('${tableId}', '${shopId}', 'T01', '${tableLabel}', true, 1);
      INSERT INTO items (id, shop_id, category_id, price, stock_quantity, sold_count, is_available, name_i18n) VALUES
        ('item-repro-10k', '${shopId}', 'cat-repro', 10000, 10, 0, true, '{"vi":"Món 10k"}'),
        ('item-repro-20k', '${shopId}', 'cat-repro', 20000, 10, 0, true, '{"vi":"Món 20k"}');
    `);

    const pgClient = createPgliteSupabaseClient(db);
    resetMposStoreForTests();
    setSupabaseDbClientForTests(pgClient as never);
    setMposDbClientForTests(pgClient as never, true);
    setShopMembershipDbClientForTest(pgClient as never);
    setShopTablesDbClientForTests(pgClient as never, true);
    setOrderAuditDbClientForTests(pgClient as never, { forceDbMode: true });
    setOrderAuditLogFileForTests(path.join(tempDir, 'order-audit.jsonl'));

    const ownerCookie = `${SESSION_COOKIE_NAME}=${issueSessionToken({
      id: ownerId,
      email: 'owner-repro@test.local',
    })}`;

    const createOrder = async (itemId: 'item-repro-10k' | 'item-repro-20k') => {
      const unitPrice = itemId === 'item-repro-10k' ? 10000 : 20000;
      const nameVi = itemId === 'item-repro-10k' ? 'Món 10k' : 'Món 20k';
      const res = await postOrdersRoute(
        new Request('http://localhost/api/orders', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            cookie: ownerCookie,
          },
          body: JSON.stringify({
            shop_id: shopId,
            source: 'counter_pos',
            table_id: tableId,
            table_label: tableLabel,
            session_id: sessionId,
            items: [
              {
                item_id: itemId,
                name_vi: nameVi,
                quantity: 1,
                unit_price: unitPrice,
                extra_price: 0,
                selected_choices: [],
              },
            ],
          }),
        })
      );
      const json = await res.json();
      assert.equal(res.status, 201, JSON.stringify(json));
      return json.order.id as string;
    };

    const getOrderRows = async () =>
      (
        await db.query<OrderSnapshotRow>(
          `SELECT id, order_code, session_id, status, payment_status, payment_method, total_amount::int AS total_amount, bill_version::int AS bill_version, paid_at, paid_by, payment_idempotency_key, refunded_at
           FROM orders
           WHERE shop_id = $1
           ORDER BY created_at ASC`,
          [shopId]
        )
      ).rows;

    const getSettleAuditRows = async () =>
      (
        await db.query<SettleAuditRow>(
          `SELECT order_id, action FROM order_audit_logs WHERE shop_id = $1 AND action = 'settle_table_bill' ORDER BY created_at ASC`,
          [shopId]
        )
      ).rows;

    await fn({
      db,
      shopId,
      sessionId,
      tableId,
      tableLabel,
      ownerId,
      ownerCookie,
      createOrder,
      getOrderRows,
      getSettleAuditRows,
    });
  } finally {
    setMposDbClientForTests(null);
    setSupabaseDbClientForTests(null);
    setShopMembershipDbClientForTest(null);
    setShopTablesDbClientForTests(null);
    setOrderAuditDbClientForTests(null);
    setOrderAuditLogFileForTests(null);
    // Keep the reset pointed at this test's temporary store until after it runs.
    resetMposStoreForTests();

    if (previousSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = previousSessionSecret;

    if (previousStoreFile === undefined) delete process.env.QLAOK_MPOS_STORE_FILE;
    else process.env.QLAOK_MPOS_STORE_FILE = previousStoreFile;

    fs.rmSync(tempDir, { recursive: true, force: true });
    await db.close();
  }
}

test('session table_bill excludes refunded orders, matches table-label read, preserves conflict guards, and settles unpaid balance exactly once', async () => {
  await withSessionBillFixture(
    {
      shopId: 'shop-repro-refund',
      sessionId: 'sess-repro-refund-mixed',
      tableId: 'tbl-repro-01',
      tableLabel: 'Bàn QA Refund',
    },
    async ({
      shopId,
      sessionId,
      tableId,
      tableLabel,
      ownerId,
      ownerCookie,
      createOrder,
      getOrderRows,
      getSettleAuditRows,
    }) => {
      // Create Order A (10,000 VND), pay it, then mark it refunded
      const orderAId = await createOrder('item-repro-10k');

      const payOrderARes = await patchOrdersRoute(
        new Request('http://localhost/api/orders', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            cookie: ownerCookie,
          },
          body: JSON.stringify({
            orderId: orderAId,
            payment_status: 'paid',
            payment_method: 'cash',
          }),
        })
      );
      const payOrderAJson = await payOrderARes.json();
      assert.equal(payOrderARes.status, 200, JSON.stringify(payOrderAJson));

      const refundOrderARes = await patchOrdersRoute(
        new Request('http://localhost/api/orders', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            cookie: ownerCookie,
          },
          body: JSON.stringify({
            orderId: orderAId,
            payment_status: 'refunded',
            refund_reason: 'QA refund reproduction',
          }),
        })
      );
      const refundOrderAJson = await refundOrderARes.json();
      assert.equal(refundOrderARes.status, 200, JSON.stringify(refundOrderAJson));
      assert.equal(refundOrderAJson.order.payment_status, 'refunded');

      // Create Order B (20,000 VND) in the same shop/session/table, left unpaid
      const orderBId = await createOrder('item-repro-20k');

      const beforeRows = await getOrderRows();
      assert.equal(beforeRows.length, 2);
      assert.equal(beforeRows[0].id, orderAId);
      assert.equal(beforeRows[0].total_amount, 10000);
      assert.equal(beforeRows[0].payment_status, 'refunded');
      assert.ok(beforeRows[0].refunded_at);
      assert.equal(beforeRows[1].id, orderBId);
      assert.equal(beforeRows[1].total_amount, 20000);
      assert.equal(beforeRows[1].payment_status, 'unpaid');

      // 1. GET by session_id and GET by tableLabel both include only the unpaid 20,000 VND order (version 1)
      const sessionBillRes = await getOrdersRoute(
        new Request(
          `http://localhost/api/orders?action=table_bill&shopId=${encodeURIComponent(shopId)}&session_id=${encodeURIComponent(sessionId)}`,
          { headers: { cookie: ownerCookie } }
        )
      );
      const sessionBillJson = await sessionBillRes.json();
      assert.equal(sessionBillRes.status, 200, JSON.stringify(sessionBillJson));
      assert.deepEqual(sessionBillJson.tableBill.order_ids, [orderBId]);
      assert.equal(sessionBillJson.tableBill.total_amount, 20000);
      assert.equal(sessionBillJson.tableBill.bill_version, 1);
      assert.equal(sessionBillJson.tableBill.payment_status, 'unpaid');
      assert.equal(sessionBillJson.tableBill.session_id, sessionId);
      assert.equal(sessionBillJson.tableBill.table_id, tableId);

      const tableBillRes = await getOrdersRoute(
        new Request(
          `http://localhost/api/orders?action=table_bill&shopId=${encodeURIComponent(shopId)}&tableLabel=${encodeURIComponent(tableLabel)}`,
          { headers: { cookie: ownerCookie } }
        )
      );
      const tableBillJson = await tableBillRes.json();
      assert.equal(tableBillRes.status, 200, JSON.stringify(tableBillJson));
      assert.deepEqual(tableBillJson.tableBill.order_ids, sessionBillJson.tableBill.order_ids);
      assert.equal(tableBillJson.tableBill.total_amount, sessionBillJson.tableBill.total_amount);
      assert.equal(tableBillJson.tableBill.bill_version, sessionBillJson.tableBill.bill_version);
      assert.equal(tableBillJson.tableBill.payment_status, sessionBillJson.tableBill.payment_status);
      assert.equal(tableBillJson.tableBill.table_id, tableId);

      // 2. Stale expected_bill_version and stale expected_total conflict guards remain enforced without DB writes
      const staleVersionRes = await postOrdersRoute(
        new Request('http://localhost/api/orders', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            cookie: ownerCookie,
          },
          body: JSON.stringify({
            action: 'settle_table_bill',
            shop_id: shopId,
            session_id: sessionId,
            payment_method: 'cash',
            expected_total: 20000,
            expected_bill_version: 2,
            payment_idempotency_key: 'stale-version-refund-mixed-01',
          }),
        })
      );
      const staleVersionJson = await staleVersionRes.json();
      assert.notEqual(staleVersionRes.status, 200, JSON.stringify(staleVersionJson));
      assert.match(String(staleVersionJson.error), /CONCURRENT_ORDER_UPDATE/);

      const staleTotalRes = await postOrdersRoute(
        new Request('http://localhost/api/orders', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            cookie: ownerCookie,
          },
          body: JSON.stringify({
            action: 'settle_table_bill',
            shop_id: shopId,
            session_id: sessionId,
            payment_method: 'cash',
            expected_total: 30000,
            expected_bill_version: 1,
            payment_idempotency_key: 'stale-total-refund-mixed-01',
          }),
        })
      );
      const staleTotalJson = await staleTotalRes.json();
      assert.notEqual(staleTotalRes.status, 200, JSON.stringify(staleTotalJson));
      assert.match(String(staleTotalJson.error), /PRICE_CHANGED/);
      assert.deepEqual(await getOrderRows(), beforeRows);
      assert.equal((await getSettleAuditRows()).length, 0);

      // 3. Settle using the exact GET amount and version -> succeeds
      const settleKey = 'settle-refund-mixed-01';
      const settleRes = await postOrdersRoute(
        new Request('http://localhost/api/orders', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            cookie: ownerCookie,
          },
          body: JSON.stringify({
            action: 'settle_table_bill',
            shop_id: shopId,
            session_id: sessionId,
            payment_method: 'cash',
            expected_total: sessionBillJson.tableBill.total_amount,
            expected_bill_version: sessionBillJson.tableBill.bill_version,
            payment_idempotency_key: settleKey,
          }),
        })
      );
      const settleJson = await settleRes.json();
      assert.equal(settleRes.status, 200, JSON.stringify(settleJson));
      assert.deepEqual(settleJson.tableBill.order_ids, [orderBId]);
      assert.equal(settleJson.tableBill.total_amount, 20000);
      assert.equal(settleJson.tableBill.payment_status, 'paid');

      // 4. Verify DB state and audit log: A remains refunded untouched, B is paid once (fulfillment unchanged)
      const afterRows = await getOrderRows();
      assert.equal(afterRows.length, 2);
      assert.deepEqual(afterRows[0], beforeRows[0]);
      assert.equal(afterRows[1].id, orderBId);
      assert.equal(afterRows[1].status, 'new');
      assert.equal(afterRows[1].payment_status, 'paid');
      assert.equal(afterRows[1].payment_method, 'cash');
      assert.equal(afterRows[1].total_amount, 20000);
      assert.equal(afterRows[1].paid_by, ownerId);
      assert.ok(afterRows[1].paid_at);
      assert.equal(afterRows[1].payment_idempotency_key, `${settleKey}:${orderBId}`);
      assert.equal(afterRows[1].refunded_at, null);

      const settleAuditRows = await getSettleAuditRows();
      assert.equal(settleAuditRows.length, 1);
      assert.equal(settleAuditRows[0].order_id, orderBId);

      // 5. Idempotent replay settles nothing a second time and creates no duplicate audit row
      const replayRes = await postOrdersRoute(
        new Request('http://localhost/api/orders', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            cookie: ownerCookie,
          },
          body: JSON.stringify({
            action: 'settle_table_bill',
            shop_id: shopId,
            session_id: sessionId,
            payment_method: 'cash',
            expected_total: sessionBillJson.tableBill.total_amount,
            expected_bill_version: sessionBillJson.tableBill.bill_version,
            payment_idempotency_key: settleKey,
          }),
        })
      );
      const replayJson = await replayRes.json();
      assert.equal(replayRes.status, 200, JSON.stringify(replayJson));
      assert.deepEqual(replayJson.tableBill.order_ids, [orderBId]);
      assert.equal(replayJson.tableBill.total_amount, 20000);
      assert.equal(replayJson.tableBill.payment_status, 'paid');
      assert.deepEqual(await getOrderRows(), afterRows);
      assert.equal((await getSettleAuditRows()).length, 1);

      // 6. Post-settlement reads agree that no unpaid orders remain
      const postSessionBillRes = await getOrdersRoute(
        new Request(
          `http://localhost/api/orders?action=table_bill&shopId=${encodeURIComponent(shopId)}&session_id=${encodeURIComponent(sessionId)}`,
          { headers: { cookie: ownerCookie } }
        )
      );
      const postSessionBillJson = await postSessionBillRes.json();
      assert.equal(postSessionBillRes.status, 200, JSON.stringify(postSessionBillJson));
      assert.deepEqual(postSessionBillJson.tableBill.order_ids, []);
      assert.equal(postSessionBillJson.tableBill.total_amount, 0);
      assert.equal(postSessionBillJson.tableBill.bill_version, 1);
    }
  );
});

test('session table_bill excludes already-paid orders, matches table-label read, and settles only the remaining unpaid order', async () => {
  await withSessionBillFixture(
    {
      shopId: 'shop-repro-paid',
      sessionId: 'sess-repro-paid-mixed',
      tableId: 'tbl-repro-02',
      tableLabel: 'Bàn QA Paid',
    },
    async ({
      shopId,
      sessionId,
      tableId,
      tableLabel,
      ownerId,
      ownerCookie,
      createOrder,
      getOrderRows,
      getSettleAuditRows,
    }) => {
      // Create Order A (10,000 VND) and pay it via vietqr
      const orderAId = await createOrder('item-repro-10k');
      const payOrderARes = await patchOrdersRoute(
        new Request('http://localhost/api/orders', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            cookie: ownerCookie,
          },
          body: JSON.stringify({
            orderId: orderAId,
            payment_status: 'paid',
            payment_method: 'vietqr',
          }),
        })
      );
      const payOrderAJson = await payOrderARes.json();
      assert.equal(payOrderARes.status, 200, JSON.stringify(payOrderAJson));

      // Create Order B (20,000 VND) in the same session/table, left unpaid
      const orderBId = await createOrder('item-repro-20k');

      const beforeRows = await getOrderRows();
      assert.equal(beforeRows.length, 2);
      assert.equal(beforeRows[0].id, orderAId);
      assert.equal(beforeRows[0].payment_status, 'paid');
      assert.equal(beforeRows[0].payment_method, 'vietqr');
      assert.equal(beforeRows[1].id, orderBId);
      assert.equal(beforeRows[1].payment_status, 'unpaid');

      // Session GET and table-label GET must agree on only Order B (20,000 VND, version 1)
      const sessionBillRes = await getOrdersRoute(
        new Request(
          `http://localhost/api/orders?action=table_bill&shopId=${encodeURIComponent(shopId)}&session_id=${encodeURIComponent(sessionId)}`,
          { headers: { cookie: ownerCookie } }
        )
      );
      const sessionBillJson = await sessionBillRes.json();
      assert.equal(sessionBillRes.status, 200, JSON.stringify(sessionBillJson));
      assert.deepEqual(sessionBillJson.tableBill.order_ids, [orderBId]);
      assert.equal(sessionBillJson.tableBill.total_amount, 20000);
      assert.equal(sessionBillJson.tableBill.bill_version, 1);
      assert.equal(sessionBillJson.tableBill.payment_status, 'unpaid');
      assert.equal(sessionBillJson.tableBill.table_id, tableId);

      const tableBillRes = await getOrdersRoute(
        new Request(
          `http://localhost/api/orders?action=table_bill&shopId=${encodeURIComponent(shopId)}&tableLabel=${encodeURIComponent(tableLabel)}`,
          { headers: { cookie: ownerCookie } }
        )
      );
      const tableBillJson = await tableBillRes.json();
      assert.equal(tableBillRes.status, 200, JSON.stringify(tableBillJson));
      assert.deepEqual(tableBillJson.tableBill.order_ids, [orderBId]);
      assert.equal(tableBillJson.tableBill.total_amount, 20000);
      assert.equal(tableBillJson.tableBill.bill_version, 1);

      // Stale total/version attempt still rejected cleanly
      const staleRes = await postOrdersRoute(
        new Request('http://localhost/api/orders', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            cookie: ownerCookie,
          },
          body: JSON.stringify({
            action: 'settle_table_bill',
            shop_id: shopId,
            session_id: sessionId,
            payment_method: 'cash',
            expected_total: 30000,
            expected_bill_version: 2,
            payment_idempotency_key: 'stale-paid-mixed-01',
          }),
        })
      );
      assert.notEqual(staleRes.status, 200);
      assert.deepEqual(await getOrderRows(), beforeRows);
      assert.equal((await getSettleAuditRows()).length, 0);

      // Settle with exact session GET amount/version succeeds and touches only Order B
      const settleKey = 'settle-paid-mixed-01';
      const settleRes = await postOrdersRoute(
        new Request('http://localhost/api/orders', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            cookie: ownerCookie,
          },
          body: JSON.stringify({
            action: 'settle_table_bill',
            shop_id: shopId,
            session_id: sessionId,
            payment_method: 'cash',
            expected_total: sessionBillJson.tableBill.total_amount,
            expected_bill_version: sessionBillJson.tableBill.bill_version,
            payment_idempotency_key: settleKey,
          }),
        })
      );
      const settleJson = await settleRes.json();
      assert.equal(settleRes.status, 200, JSON.stringify(settleJson));
      assert.deepEqual(settleJson.tableBill.order_ids, [orderBId]);
      assert.equal(settleJson.tableBill.total_amount, 20000);
      assert.equal(settleJson.tableBill.payment_status, 'paid');

      const afterRows = await getOrderRows();
      assert.equal(afterRows.length, 2);
      // Already-paid Order A must remain completely untouched (vietqr, original paid_at/key)
      assert.deepEqual(afterRows[0], beforeRows[0]);
      // Unpaid Order B is now paid via cash with expected key and fulfillment status unchanged
      assert.equal(afterRows[1].id, orderBId);
      assert.equal(afterRows[1].status, 'new');
      assert.equal(afterRows[1].payment_status, 'paid');
      assert.equal(afterRows[1].payment_method, 'cash');
      assert.equal(afterRows[1].total_amount, 20000);
      assert.equal(afterRows[1].paid_by, ownerId);
      assert.ok(afterRows[1].paid_at);
      assert.equal(afterRows[1].payment_idempotency_key, `${settleKey}:${orderBId}`);

      const settleAuditRows = await getSettleAuditRows();
      assert.equal(settleAuditRows.length, 1);
      assert.equal(settleAuditRows[0].order_id, orderBId);

      // Replay with the same idempotency key does not double-pay or duplicate audit rows
      const replayRes = await postOrdersRoute(
        new Request('http://localhost/api/orders', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            cookie: ownerCookie,
          },
          body: JSON.stringify({
            action: 'settle_table_bill',
            shop_id: shopId,
            session_id: sessionId,
            payment_method: 'cash',
            expected_total: sessionBillJson.tableBill.total_amount,
            expected_bill_version: sessionBillJson.tableBill.bill_version,
            payment_idempotency_key: settleKey,
          }),
        })
      );
      const replayJson = await replayRes.json();
      assert.equal(replayRes.status, 200, JSON.stringify(replayJson));
      assert.deepEqual(replayJson.tableBill.order_ids, [orderBId]);
      assert.deepEqual(await getOrderRows(), afterRows);
      assert.equal((await getSettleAuditRows()).length, 1);
    }
  );
});

test('concurrent table-bill settlement requests with the same key charge once and write one audit row', async () => {
  await withSessionBillFixture(
    {
      shopId: 'shop-repro-concurrent-settle',
      sessionId: 'sess-repro-concurrent-settle',
      tableId: 'tbl-repro-concurrent-settle',
      tableLabel: 'Bàn QA Concurrent',
    },
    async ({
      shopId,
      sessionId,
      ownerId,
      ownerCookie,
      createOrder,
      getOrderRows,
      getSettleAuditRows,
    }) => {
      const orderId = await createOrder('item-repro-20k');
      const billRes = await getOrdersRoute(
        new Request(
          `http://localhost/api/orders?action=table_bill&shopId=${encodeURIComponent(shopId)}&session_id=${encodeURIComponent(sessionId)}`,
          { headers: { cookie: ownerCookie } }
        )
      );
      const billJson = await billRes.json();
      assert.equal(billRes.status, 200, JSON.stringify(billJson));
      assert.deepEqual(billJson.tableBill.order_ids, [orderId]);
      assert.equal(billJson.tableBill.total_amount, 20000);
      assert.equal(billJson.tableBill.bill_version, 1);

      const idempotencyKey = 'settle-concurrent-same-key';
      const makeSettleRequest = () =>
        postOrdersRoute(
          new Request('http://localhost/api/orders', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              cookie: ownerCookie,
            },
            body: JSON.stringify({
              action: 'settle_table_bill',
              shop_id: shopId,
              session_id: sessionId,
              payment_method: 'cash',
              expected_total: billJson.tableBill.total_amount,
              expected_bill_version: billJson.tableBill.bill_version,
              payment_idempotency_key: idempotencyKey,
            }),
          })
        );

      const responses = await Promise.all([
        makeSettleRequest(),
        makeSettleRequest(),
      ]);
      const resultJson = await Promise.all(responses.map((response) => response.json()));
      for (let index = 0; index < responses.length; index += 1) {
        assert.equal(responses[index].status, 200, JSON.stringify(resultJson[index]));
        assert.deepEqual(resultJson[index].tableBill.order_ids, [orderId]);
        assert.equal(resultJson[index].tableBill.total_amount, 20000);
        assert.equal(resultJson[index].tableBill.payment_status, 'paid');
      }

      const settledRows = await getOrderRows();
      assert.equal(settledRows.length, 1);
      assert.equal(settledRows[0].id, orderId);
      assert.equal(settledRows[0].status, 'new');
      assert.equal(settledRows[0].payment_status, 'paid');
      assert.equal(settledRows[0].payment_method, 'cash');
      assert.equal(settledRows[0].total_amount, 20000);
      assert.equal(settledRows[0].paid_by, ownerId);
      assert.equal(
        settledRows[0].payment_idempotency_key,
        `${idempotencyKey}:${orderId}`
      );

      const auditRows = await getSettleAuditRows();
      assert.equal(auditRows.length, 1);
      assert.equal(auditRows[0].order_id, orderId);
      assert.equal(auditRows[0].action, 'settle_table_bill');

      const afterBillRes = await getOrdersRoute(
        new Request(
          `http://localhost/api/orders?action=table_bill&shopId=${encodeURIComponent(shopId)}&session_id=${encodeURIComponent(sessionId)}`,
          { headers: { cookie: ownerCookie } }
        )
      );
      const afterBillJson = await afterBillRes.json();
      assert.equal(afterBillRes.status, 200, JSON.stringify(afterBillJson));
      assert.deepEqual(afterBillJson.tableBill.order_ids, []);
      assert.equal(afterBillJson.tableBill.total_amount, 0);
      assert.equal((await getOrderRows()).length, 1);
      assert.equal((await getSettleAuditRows()).length, 1);
    }
  );
});

test('reports history includes an older refund beyond 1000 recent orders and requires authentication', async () => {
  await withSessionBillFixture({ shopId: 'shop-report-history', sessionId: 'session-report-history', tableId: 'table-report-history', tableLabel: 'Bàn QA' }, async ({ db, shopId, ownerCookie }) => {
    await db.exec(`
      INSERT INTO orders (id, order_code, shop_id, status, payment_status, total_amount, subtotal_amount, table_label, source, items, created_at)
      SELECT 'qa-report-' || n, 'QA-REPORT-' || n, '${shopId}', 'new', 'unpaid', 1000, 1000, 'Mang về', 'counter_pos', '[]'::jsonb, now()
      FROM generate_series(1, 1000) n;
      INSERT INTO orders (id, order_code, shop_id, status, payment_status, total_amount, subtotal_amount, table_label, source, items, created_at, paid_at)
      VALUES ('qa-report-old', 'QA-REPORT-OLD', '${shopId}', 'completed', 'paid', 50000, 50000, 'Mang về', 'counter_pos', '[]'::jsonb, now() - interval '30 days', now() - interval '30 days');
      UPDATE orders SET payment_status = 'refunded', refunded_at = now(), refund_reason = 'QA' WHERE id = 'qa-report-old';
    `);
    const url = `http://localhost/api/orders?shopId=${shopId}&view=reports`;
    const denied = await getOrdersRoute(new Request(url));
    assert.equal(denied.status, 401);
    await db.exec(`
      INSERT INTO profiles (id, email, plan) VALUES ('qa-limited', 'qa-limited@test.local', 'free');
      INSERT INTO shop_memberships (id, shop_id, user_id, role, permissions, is_active)
      VALUES ('qa-limited-membership', '${shopId}', 'qa-limited', 'staff', '["orders.view"]'::jsonb, true);
    `);
    const limitedCookie = `${SESSION_COOKIE_NAME}=${issueSessionToken({ id: 'qa-limited', email: 'qa-limited@test.local' })}`;
    const noReports = await getOrdersRoute(new Request(url, { headers: { cookie: limitedCookie } }));
    assert.equal(noReports.status, 403);
    await db.exec(`UPDATE shop_memberships SET permissions = '["reports.view"]'::jsonb WHERE id = 'qa-limited-membership'`);
    const noOrders = await getOrdersRoute(new Request(url, { headers: { cookie: limitedCookie } }));
    assert.equal(noOrders.status, 403);
    await db.exec(`
      INSERT INTO profiles (id, email, plan) VALUES ('qa-other-owner', 'qa-other-owner@test.local', 'free');
      INSERT INTO shops (id, owner_id, slug, name, is_published) VALUES ('qa-other-shop', 'qa-other-owner', 'qa-other-shop', 'Other shop', true);
    `);
    const crossShop = await getOrdersRoute(new Request('http://localhost/api/orders?shopId=qa-other-shop&view=reports', { headers: { cookie: ownerCookie } }));
    assert.equal(crossShop.status, 403);
    const response = await getOrdersRoute(new Request(url, { headers: { cookie: ownerCookie } }));
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    assert.equal(data.orders.length, 1001);
    assert.equal(data.orders.find((row: { id: string }) => row.id === 'qa-report-old')?.payment_status, 'refunded');
    assert.ok(data.orders.every((row: { shop_id: string }) => row.shop_id === shopId));
    const permissions = await db.query<{ anon: boolean; authenticated: boolean; service_role: boolean }>(`
      SELECT has_function_privilege('anon', 'public.report_orders_snapshot(text)', 'EXECUTE') AS anon,
             has_function_privilege('authenticated', 'public.report_orders_snapshot(text)', 'EXECUTE') AS authenticated,
             has_function_privilege('service_role', 'public.report_orders_snapshot(text)', 'EXECUTE') AS service_role
    `);
    assert.deepEqual(permissions.rows[0], { anon: false, authenticated: false, service_role: true });
  });
});
