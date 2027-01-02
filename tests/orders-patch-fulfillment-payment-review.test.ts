import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import {
  dbCreateOrder,
  dbGetOrderById,
  dbUpdateOrderStatus,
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
  PATCH as patchOrdersRoute,
  POST as postOrdersRoute,
} from '@/app/api/orders/route';
import { GET as getAuthRoute, POST as postAuthRoute } from '@/app/api/auth/route';
import { GET as getShopsRoute } from '@/app/api/shops/route';
import { requireAiCaller } from '@/app/api/ai/_lib/guard';

test('PATCH /api/orders rejects combining status="completed" with payment_status="paid" and makes no partial state changes', async () => {
  const db = new PGlite({ extensions: { uuid_ossp } });
  const tempAuditDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'qlaok-patch-fulfillment-payment-qa-')
  );
  const previousSessionSecret = process.env.SESSION_SECRET;
  const previousMposStoreFile = process.env.QLAOK_MPOS_STORE_FILE;
  process.env.QLAOK_MPOS_STORE_FILE = path.join(tempAuditDir, 'mpos-store.json');

  const ident = (name: string) => {
    assert.match(name, /^[a-z_][a-z0-9_]*$/i);
    return `"${name}"`;
  };

  let concurrentAuthBarrier:
    | { expected: number; arrived: number; release: () => void; ready: Promise<void> }
    | null = null;
  const rpcCalls: Array<{ name: string; orderId: string | null }> = [];
  let failStaffCredentialRead = false;
  let failStaffMembershipRead = false;

  class PgQueryBuilder {
    private table: string;
    private mode: 'select' | 'insert' | 'update' | 'delete' = 'select';
    private columns = '*';
    private eqFilters: Array<[string, unknown]> = [];
    private singleMode: 'none' | 'maybe' | 'single' = 'none';
    private payload: Record<string, unknown> | null = null;
    private orderSpecs: Array<{ col: string; ascending: boolean }> = [];
    private limitCount: number | null = null;

    constructor(table: string) {
      this.table = table;
    }

    select(columns = '*') {
      if (this.mode === 'select') this.columns = columns;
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

    order(col: string, opts?: { ascending?: boolean }) {
      this.orderSpecs.push({ col, ascending: opts?.ascending !== false });
      return this;
    }

    limit(n: number) {
      this.limitCount = n;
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
      if (this.table === 'shop_staff_credentials' && failStaffCredentialRead) {
        return { data: null, error: { message: 'synthetic database outage' } };
      }
      if (this.table === 'shop_memberships' && failStaffMembershipRead) {
        return { data: null, error: { message: 'synthetic database outage' } };
      }
      try {
        const params: unknown[] = [];
        const pushParam = (v: unknown) => {
          params.push(v);
          return `$${params.length}`;
        };
        const whereSql =
          this.eqFilters.length > 0
            ? ` WHERE ${this.eqFilters.map(([col, val]) => `${ident(col)} = ${pushParam(val)}`).join(' AND ')}`
            : '';

        if (this.mode === 'insert' && this.payload) {
          const cols = Object.keys(this.payload);
          const vals = cols.map((c) => pushParam(this.payload![c]));
          const { rows } = await db.query(
            `INSERT INTO ${ident(this.table)} (${cols.map(ident).join(', ')}) VALUES (${vals.join(', ')}) RETURNING *`,
            params
          );
          return {
            data: this.singleMode !== 'none' ? (rows[0] ?? null) : rows,
            error: null,
          };
        }

        if (this.mode === 'update' && this.payload) {
          const cols = Object.keys(this.payload);
          const sets = cols.map((c) => `${ident(c)} = ${pushParam(this.payload![c])}`);
          const { rows } = await db.query(
            `UPDATE ${ident(this.table)} SET ${sets.join(', ')}${whereSql} RETURNING *`,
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
        const orderSql =
          this.orderSpecs.length > 0
            ? ` ORDER BY ${this.orderSpecs.map((o) => `${ident(o.col)} ${o.ascending ? 'ASC' : 'DESC'}`).join(', ')}`
            : '';
        const limitSql = this.limitCount !== null ? ` LIMIT ${this.limitCount}` : '';
        const { rows } = await db.query(
          `SELECT ${selectCols} FROM ${ident(this.table)}${whereSql}${orderSql}${limitSql}`,
          params
        );
        if (this.table === 'shop_memberships' && concurrentAuthBarrier) {
          concurrentAuthBarrier.arrived += 1;
          if (concurrentAuthBarrier.arrived >= concurrentAuthBarrier.expected) {
            concurrentAuthBarrier.release();
          }
          await concurrentAuthBarrier.ready;
        }
        return {
          data: this.singleMode !== 'none' ? (rows[0] ?? null) : rows,
          error: null,
        };
      } catch (err) {
        return {
          data: null,
          error: { message: err instanceof Error ? err.message : String(err) },
        };
      }
    }
  }

  const pgClient = {
    from(table: string) {
      return new PgQueryBuilder(table);
    },
    async rpc(name: string, args: Record<string, unknown> = {}) {
      rpcCalls.push({
        name,
        orderId: typeof args.p_order_id === 'string' ? args.p_order_id : null,
      });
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

  try {
    process.env.SESSION_SECRET = 'synthetic-test-session-secret-patch-qa-0000';
    process.env.QLAOK_MPOS_STORE_FILE = path.join(tempAuditDir, 'mpos-store.json');

    await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA auth;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;`);
    for (const file of fs
      .readdirSync('supabase/migrations')
      .filter((file) => file.endsWith('.sql'))
      .sort()) {
      await db.exec(fs.readFileSync(path.join('supabase/migrations', file), 'utf8'));
    }

    await db.exec(`
      INSERT INTO profiles(id) VALUES ('owner-patch-qa'), ('owner-patch-qa-b');
      INSERT INTO shops(id, owner_id, slug, name, is_published)
      VALUES
        ('shop-patch-qa', 'owner-patch-qa', 'shop-patch-qa', 'Patch QA Shop', true),
        ('shop-patch-qa-b', 'owner-patch-qa-b', 'shop-patch-qa-b', 'Patch QA Shop B', true);
      INSERT INTO categories(id, shop_id, name_i18n)
      VALUES ('cat-patch-qa', 'shop-patch-qa', '{"vi":"Đồ uống"}');
      INSERT INTO items(id, shop_id, category_id, name_i18n, price, is_available, stock_quantity, sold_count)
      VALUES ('item-patch-qa', 'shop-patch-qa', 'cat-patch-qa', '{"vi":"Cà phê sữa"}', 25000, true, 10, 0);
      INSERT INTO shop_memberships(id, shop_id, user_id, role, permissions, is_active)
      VALUES (
        'mem-cashier-patch-qa',
        'shop-patch-qa',
        'staff-acct-cashier-qa',
        'cashier',
        '["orders.view","orders.create","payment.collect"]'::jsonb,
        true
      );
      INSERT INTO shop_staff_credentials(user_id, shop_id, username, password_hash, role, is_active, session_version)
      VALUES (
        'staff-acct-cashier-qa',
        'shop-patch-qa',
        'cashierqa',
        'scrypt$syntheticsalt0000000000000000$synthetichash0000000000000000000000000000',
        'cashier',
        true,
        1
      );
      INSERT INTO shop_memberships(id, shop_id, user_id, role, permissions, is_active)
      VALUES (
        'mem-refund-patch-qa',
        'shop-patch-qa',
        'staff-acct-refund-qa',
        'cashier',
        '["orders.view","orders.create","payment.collect","payment.refund"]'::jsonb,
        true
      );
      INSERT INTO shop_staff_credentials(user_id, shop_id, username, password_hash, role, is_active, session_version)
      VALUES (
        'staff-acct-refund-qa',
        'shop-patch-qa',
        'refundqa',
        'scrypt$syntheticsalt0000000000000000$synthetichash0000000000000000000000000000',
        'cashier',
        true,
        1
      );
    `);

    resetMposStoreForTests();
    setSupabaseDbClientForTests(pgClient as never);
    setMposDbClientForTests(pgClient as never, true);
    setShopMembershipDbClientForTest(pgClient as never);
    setShopTablesDbClientForTests(pgClient as never, true);
    setOrderAuditDbClientForTests(pgClient as never, { forceDbMode: true });
    setOrderAuditLogFileForTests(path.join(tempAuditDir, 'order-audit.jsonl'));

    const order = await dbCreateOrder({
      shop_id: 'shop-patch-qa',
      source: 'counter_pos',
      table_label: 'Mang về',
      items: [
        {
          item_id: 'item-patch-qa',
          name_vi: 'Cà phê sữa',
          quantity: 1,
          unit_price: 25000,
          extra_price: 0,
          selected_choices: [],
        },
      ],
    });
    await dbUpdateOrderStatus(order.id, { status: 'preparing' });

    const beforeRow = await db.query<{
      status: string;
      payment_status: string;
      bill_version: number;
    }>(`SELECT status, payment_status, bill_version FROM orders WHERE id = $1`, [
      order.id,
    ]);
    assert.equal(beforeRow.rows[0]?.status, 'preparing');
    assert.equal(beforeRow.rows[0]?.payment_status, 'unpaid');
    const initialBillVersion = beforeRow.rows[0]?.bill_version;

    const ownerCookie = `${SESSION_COOKIE_NAME}=${issueSessionToken({
      id: 'owner-patch-qa',
      email: 'owner-patch-qa@test.local',
      role: 'owner',
    })}`;

    const combinedRes = await patchOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Cookie: ownerCookie,
        },
        body: JSON.stringify({
          orderId: order.id,
          status: 'completed',
          payment_status: 'paid',
          payment_method: 'cash',
        }),
      })
    );

    assert.equal(combinedRes.status, 400);
    const combinedJson = (await combinedRes.json()) as {
      error?: string;
      code?: string;
    };
    assert.equal(combinedJson.code, 'FULFILLMENT_CANNOT_COLLECT_PAYMENT');

    const afterRow = await db.query<{
      status: string;
      payment_status: string;
      bill_version: number;
    }>(`SELECT status, payment_status, bill_version FROM orders WHERE id = $1`, [
      order.id,
    ]);
    assert.equal(afterRow.rows[0]?.status, 'preparing');
    assert.equal(afterRow.rows[0]?.payment_status, 'unpaid');
    assert.equal(afterRow.rows[0]?.bill_version, initialBillVersion);

    const afterStoreOrder = await dbGetOrderById(order.id);
    assert.equal(afterStoreOrder?.status, 'preparing');
    assert.equal(afterStoreOrder?.payment_status, 'unpaid');

    // Tenant isolation: authenticated owner of Shop B cannot mutate Shop A's order via PATCH /api/orders
    const shopBOwnerCookie = `${SESSION_COOKIE_NAME}=${issueSessionToken({
      id: 'owner-patch-qa-b',
      email: 'owner-patch-qa-b@test.local',
      role: 'owner',
    })}`;
    const crossTenantRes = await patchOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Cookie: shopBOwnerCookie,
        },
        body: JSON.stringify({
          orderId: order.id,
          status: 'completed',
        }),
      })
    );
    assert.equal(crossTenantRes.status, 403);

    const afterCrossTenantRow = await db.query<{
      status: string;
      payment_status: string;
      bill_version: number;
    }>(`SELECT status, payment_status, bill_version FROM orders WHERE id = $1`, [
      order.id,
    ]);
    assert.equal(afterCrossTenantRow.rows[0]?.status, 'preparing');
    assert.equal(afterCrossTenantRow.rows[0]?.payment_status, 'unpaid');
    assert.equal(afterCrossTenantRow.rows[0]?.bill_version, initialBillVersion);

    const afterCrossTenantStoreOrder = await dbGetOrderById(order.id);
    assert.equal(afterCrossTenantStoreOrder?.status, 'preparing');
    assert.equal(afterCrossTenantStoreOrder?.payment_status, 'unpaid');
    assert.equal(afterCrossTenantStoreOrder?.bill_version, initialBillVersion);

    const crossTenantAuditCount = await db.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM order_audit_logs WHERE order_id = $1`,
      [order.id]
    );
    assert.equal(crossTenantAuditCount.rows[0]?.count, 0);

    // Transition order to paid, then verify PATCH refund with blank/whitespace refund_reason is rejected with no state change
    await dbUpdateOrderStatus(order.id, {
      payment_status: 'paid',
      payment_method: 'cash',
    });

    const beforeRefundRow = await db.query<{
      status: string;
      payment_status: string;
      bill_version: number;
    }>(`SELECT status, payment_status, bill_version FROM orders WHERE id = $1`, [
      order.id,
    ]);
    assert.equal(beforeRefundRow.rows[0]?.status, 'preparing');
    assert.equal(beforeRefundRow.rows[0]?.payment_status, 'paid');
    const billVersionBeforeRefund = beforeRefundRow.rows[0]?.bill_version;

    const blankRefundRes = await patchOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Cookie: ownerCookie,
        },
        body: JSON.stringify({
          orderId: order.id,
          payment_status: 'refunded',
          refund_reason: '   ',
        }),
      })
    );
    assert.equal(blankRefundRes.status, 400);
    const blankRefundJson = (await blankRefundRes.json()) as {
      error?: string;
      code?: string;
    };
    assert.equal(blankRefundJson.code, 'REFUND_REASON_REQUIRED');

    const afterRefundRow = await db.query<{
      status: string;
      payment_status: string;
      bill_version: number;
    }>(`SELECT status, payment_status, bill_version FROM orders WHERE id = $1`, [
      order.id,
    ]);
    assert.equal(afterRefundRow.rows[0]?.status, 'preparing');
    assert.equal(afterRefundRow.rows[0]?.payment_status, 'paid');
    assert.equal(afterRefundRow.rows[0]?.bill_version, billVersionBeforeRefund);

    const afterRefundStoreOrder = await dbGetOrderById(order.id);
    assert.equal(afterRefundStoreOrder?.status, 'preparing');
    assert.equal(afterRefundStoreOrder?.payment_status, 'paid');
    assert.equal(afterRefundStoreOrder?.bill_version, billVersionBeforeRefund);

    // Active non-owner cashier/staff membership without payment.refund cannot refund a paid order even with a valid reason
    const cashierStaffBearerToken = issueSessionToken({
      id: 'staff-acct-cashier-qa',
      username: 'cashierqa',
      shop_id: 'shop-patch-qa',
      account_type: 'staff',
      role: 'cashier',
      sv: 1,
    });

    const cashierRefundRes = await patchOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cashierStaffBearerToken}`,
        },
        body: JSON.stringify({
          orderId: order.id,
          payment_status: 'refunded',
          refund_reason: 'Khách yêu cầu hoàn tiền hợp lệ',
        }),
      })
    );
    assert.equal(cashierRefundRes.status, 403);
    const cashierRefundJson = (await cashierRefundRes.json()) as {
      error?: string;
      code?: string;
      role?: string;
      requiredPermissions?: string[];
    };
    assert.equal(cashierRefundJson.code, 'INSUFFICIENT_SHOP_PERMISSION');
    assert.equal(cashierRefundJson.role, 'cashier');
    assert.ok(cashierRefundJson.requiredPermissions?.includes('payment.refund'));

    const afterCashierDenyRow = await db.query<{
      status: string;
      payment_status: string;
      bill_version: number;
    }>(`SELECT status, payment_status, bill_version FROM orders WHERE id = $1`, [
      order.id,
    ]);
    assert.equal(afterCashierDenyRow.rows[0]?.status, 'preparing');
    assert.equal(afterCashierDenyRow.rows[0]?.payment_status, 'paid');
    assert.equal(afterCashierDenyRow.rows[0]?.bill_version, billVersionBeforeRefund);

    const afterCashierDenyStoreOrder = await dbGetOrderById(order.id);
    assert.equal(afterCashierDenyStoreOrder?.status, 'preparing');
    assert.equal(afterCashierDenyStoreOrder?.payment_status, 'paid');
    assert.equal(afterCashierDenyStoreOrder?.bill_version, billVersionBeforeRefund);

    // Shop-scoped staff Bearer token with payment.refund becomes unusable after session_version is incremented
    const staleStaffToken = issueSessionToken({
      id: 'staff-acct-refund-qa',
      username: 'refundqa',
      shop_id: 'shop-patch-qa',
      account_type: 'staff',
      role: 'cashier',
      sv: 1,
    });

    await db.query(
      `UPDATE shop_staff_credentials SET session_version = 2 WHERE user_id = 'staff-acct-refund-qa'`
    );

    const staleSessionRes = await patchOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${staleStaffToken}`,
        },
        body: JSON.stringify({
          orderId: order.id,
          payment_status: 'refunded',
          refund_reason: 'Khách yêu cầu hoàn tiền hợp lệ',
        }),
      })
    );
    assert.equal(staleSessionRes.status, 403);
    const staleSessionJson = (await staleSessionRes.json()) as {
      error?: string;
      code?: string;
    };
    assert.equal(
      staleSessionJson.error,
      'Phiên nhân viên đã bị thu hồi. Vui lòng đăng nhập lại.'
    );
    assert.equal(staleSessionJson.code, 'STAFF_SESSION_REVOKED');

    const afterStaleSessionRow = await db.query<{
      status: string;
      payment_status: string;
      bill_version: number;
    }>(`SELECT status, payment_status, bill_version FROM orders WHERE id = $1`, [
      order.id,
    ]);
    assert.equal(afterStaleSessionRow.rows[0]?.status, 'preparing');
    assert.equal(afterStaleSessionRow.rows[0]?.payment_status, 'paid');
    assert.equal(afterStaleSessionRow.rows[0]?.bill_version, billVersionBeforeRefund);

    const afterStaleSessionStoreOrder = await dbGetOrderById(order.id);
    assert.equal(afterStaleSessionStoreOrder?.status, 'preparing');
    assert.equal(afterStaleSessionStoreOrder?.payment_status, 'paid');
    assert.equal(afterStaleSessionStoreOrder?.bill_version, billVersionBeforeRefund);

    // The mobile staff workflow uses POST counter_pos; revoked sessions must not create or restock an order.
    const beforeStalePosPost = await db.query<{
      orders: number;
      stock_quantity: number;
      audit_count: number;
    }>(
      `SELECT
         (SELECT COUNT(*)::int FROM orders WHERE shop_id = 'shop-patch-qa') AS orders,
         (SELECT stock_quantity::int FROM items WHERE id = 'item-patch-qa') AS stock_quantity,
         (SELECT COUNT(*)::int FROM order_audit_logs WHERE order_id = $1) AS audit_count`,
      [order.id]
    );
    const stalePosPostRes = await postOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${staleStaffToken}`,
        },
        body: JSON.stringify({
          shop_id: 'shop-patch-qa',
          source: 'counter_pos',
          table_label: 'Mang về',
          items: [
            {
              item_id: 'item-patch-qa',
              name_vi: 'Cà phê sữa',
              quantity: 1,
              unit_price: 25000,
              extra_price: 0,
              selected_choices: [],
            },
          ],
        }),
      })
    );
    assert.equal(stalePosPostRes.status, 403);
    const stalePosPostJson = (await stalePosPostRes.json()) as {
      error?: string;
      code?: string;
    };
    assert.equal(
      stalePosPostJson.error,
      'Phiên nhân viên đã bị thu hồi. Vui lòng đăng nhập lại.'
    );
    assert.equal(stalePosPostJson.code, 'STAFF_SESSION_REVOKED');
    const afterStalePosPost = await db.query<{
      orders: number;
      stock_quantity: number;
      audit_count: number;
    }>(
      `SELECT
         (SELECT COUNT(*)::int FROM orders WHERE shop_id = 'shop-patch-qa') AS orders,
         (SELECT stock_quantity::int FROM items WHERE id = 'item-patch-qa') AS stock_quantity,
         (SELECT COUNT(*)::int FROM order_audit_logs WHERE order_id = $1) AS audit_count`,
      [order.id]
    );
    assert.deepEqual(afterStalePosPost.rows[0], beforeStalePosPost.rows[0]);

    // Settlement calls requireShopPermission directly, rather than the optional
    // membership path used by the ordinary create and update endpoints.
    const staleSettleRes = await postOrdersRoute(new Request('http://localhost/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staleStaffToken}` },
      body: JSON.stringify({ action: 'settle_table_bill', shop_id: 'shop-patch-qa' }),
    }));
    assert.equal(staleSettleRes.status, 403);
    assert.equal((await staleSettleRes.json()).code, 'STAFF_SESSION_REVOKED');

    // A database error is not proof of revocation and must not trigger logout.
    failStaffCredentialRead = true;
    const failedLookupRes = await postOrdersRoute(new Request('http://localhost/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staleStaffToken}` },
      body: JSON.stringify({ action: 'settle_table_bill', shop_id: 'shop-patch-qa' }),
    }));
    failStaffCredentialRead = false;
    assert.equal(failedLookupRes.status, 503);
    assert.equal((await failedLookupRes.json()).code, 'STAFF_SESSION_UNAVAILABLE');

    const staffV2 = issueSessionToken({ id: 'staff-acct-refund-qa', username: 'refundqa', shop_id: 'shop-patch-qa', account_type: 'staff', role: 'cashier', sv: 2 });
    const settleWithV2 = () => postOrdersRoute(new Request('http://localhost/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staffV2}` },
      body: JSON.stringify({ action: 'settle_table_bill', shop_id: 'shop-patch-qa' }),
    }));
    failStaffMembershipRead = true;
    const failedMembershipRes = await settleWithV2();
    const authHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${staffV2}` };
    const failedAuthGet = await getAuthRoute(new Request('http://localhost/api/auth', { headers: authHeaders }));
    const failedAuthSync = await postAuthRoute(new Request('http://localhost/api/auth', {
      method: 'POST', headers: authHeaders, body: JSON.stringify({ action: 'sync_user' }),
    }));
    const failedShops = await getShopsRoute(new Request('http://localhost/api/shops?member=1', { headers: authHeaders }));
    const failedAi = await requireAiCaller(new Request('http://localhost/api/ai/translate', { headers: authHeaders }), 'translate');
    failStaffMembershipRead = false;
    assert.equal(failedMembershipRes.status, 503);
    assert.equal((await failedMembershipRes.json()).code, 'STAFF_SESSION_UNAVAILABLE');
    for (const response of [failedAuthGet, failedAuthSync, failedShops, failedAi.errorResponse]) {
      assert.ok(response);
      assert.equal(response.status, 503);
      assert.equal((await response.json()).code, 'STAFF_SESSION_UNAVAILABLE');
    }

    await db.query(`UPDATE shop_memberships SET is_active = false WHERE user_id = 'staff-acct-refund-qa'`);
    const inactiveMembershipRes = await settleWithV2();
    assert.equal(inactiveMembershipRes.status, 403);
    assert.equal((await inactiveMembershipRes.json()).code, 'STAFF_SESSION_REVOKED');
    await db.query(`UPDATE shop_memberships SET is_active = true WHERE user_id = 'staff-acct-refund-qa'`);

    await db.exec('BEGIN');
    await db.query(`DELETE FROM shop_memberships WHERE user_id = 'staff-acct-refund-qa'`);
    const deletedMembershipRes = await settleWithV2();
    assert.equal(deletedMembershipRes.status, 403);
    assert.equal((await deletedMembershipRes.json()).code, 'STAFF_SESSION_REVOKED');
    await db.exec('ROLLBACK');

    await db.exec('BEGIN');
    await db.query(`DELETE FROM shop_staff_credentials WHERE user_id = 'staff-acct-refund-qa'`);
    const deletedCredentialRes = await settleWithV2();
    assert.equal(deletedCredentialRes.status, 403);
    assert.equal((await deletedCredentialRes.json()).code, 'STAFF_SESSION_REVOKED');
    await db.exec('ROLLBACK');

    // Fresh staff Bearer token with updated session_version (2) and payment.refund succeeds with a valid refund reason
    const refundReason = 'Khách yêu cầu hoàn tiền hợp lệ';
    const freshStaffToken = issueSessionToken({
      id: 'staff-acct-refund-qa',
      username: 'refundqa',
      shop_id: 'shop-patch-qa',
      account_type: 'staff',
      role: 'cashier',
      sv: 2,
    });

    const authorizedRefundRes = await patchOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${freshStaffToken}`,
        },
        body: JSON.stringify({
          orderId: order.id,
          payment_status: 'refunded',
          refund_reason: refundReason,
        }),
      })
    );
    assert.equal(authorizedRefundRes.status, 200);
    const authorizedRefundJson = (await authorizedRefundRes.json()) as {
      order?: {
        id?: string;
        status?: string;
        payment_status?: string;
        refund_reason?: string;
        refunded_by?: string;
        bill_version?: number;
      };
    };
    assert.equal(authorizedRefundJson.order?.id, order.id);
    assert.equal(authorizedRefundJson.order?.status, 'preparing');
    assert.equal(authorizedRefundJson.order?.payment_status, 'refunded');
    assert.equal(authorizedRefundJson.order?.refund_reason, refundReason);
    assert.equal(authorizedRefundJson.order?.refunded_by, 'staff-acct-refund-qa');

    const afterAuthorizedRefundRow = await db.query<{
      status: string;
      payment_status: string;
      refund_reason: string | null;
      refunded_by: string | null;
      bill_version: number;
    }>(
      `SELECT status, payment_status, refund_reason, refunded_by, bill_version FROM orders WHERE id = $1`,
      [order.id]
    );
    assert.equal(afterAuthorizedRefundRow.rows[0]?.status, 'preparing');
    assert.equal(afterAuthorizedRefundRow.rows[0]?.payment_status, 'refunded');
    assert.equal(afterAuthorizedRefundRow.rows[0]?.refund_reason, refundReason);
    assert.equal(
      afterAuthorizedRefundRow.rows[0]?.refunded_by,
      'staff-acct-refund-qa'
    );
    assert.equal(
      afterAuthorizedRefundRow.rows[0]?.bill_version,
      authorizedRefundJson.order?.bill_version
    );

    const afterAuthorizedRefundStoreOrder = await dbGetOrderById(order.id);
    assert.equal(afterAuthorizedRefundStoreOrder?.status, 'preparing');
    assert.equal(afterAuthorizedRefundStoreOrder?.payment_status, 'refunded');
    assert.equal(afterAuthorizedRefundStoreOrder?.refund_reason, refundReason);
    assert.equal(
      afterAuthorizedRefundStoreOrder?.refunded_by,
      'staff-acct-refund-qa'
    );
    assert.equal(
      afterAuthorizedRefundStoreOrder?.bill_version,
      afterAuthorizedRefundRow.rows[0]?.bill_version
    );

    const auditRows = await db.query<{
      shop_id: string;
      subject_type: string;
      order_id: string | null;
      actor_user_id: string;
      actor_role: string;
      action: string;
      previous_state: {
        status?: string;
        payment_status?: string;
        refund_reason?: string | null;
        bill_version?: number;
      } | null;
      next_state: {
        status?: string;
        payment_status?: string;
        refund_reason?: string | null;
        bill_version?: number;
      } | null;
      reason: string | null;
    }>(
      `SELECT shop_id, subject_type, order_id, actor_user_id, actor_role, action, previous_state, next_state, reason
       FROM order_audit_logs
       WHERE order_id = $1
       ORDER BY created_at ASC`,
      [order.id]
    );
    assert.equal(auditRows.rows.length, 1);
    const refundAudit = auditRows.rows[0]!;
    assert.equal(refundAudit.shop_id, 'shop-patch-qa');
    assert.equal(refundAudit.subject_type, 'order');
    assert.equal(refundAudit.order_id, order.id);
    assert.equal(refundAudit.actor_user_id, 'staff-acct-refund-qa');
    assert.equal(refundAudit.actor_role, 'cashier');
    assert.equal(refundAudit.action, 'update_order');
    assert.equal(refundAudit.previous_state?.status, 'preparing');
    assert.equal(refundAudit.previous_state?.payment_status, 'paid');
    assert.equal(refundAudit.previous_state?.refund_reason, null);
    assert.equal(refundAudit.previous_state?.bill_version, billVersionBeforeRefund);
    assert.equal(refundAudit.next_state?.status, 'preparing');
    assert.equal(refundAudit.next_state?.payment_status, 'refunded');
    assert.equal(refundAudit.next_state?.refund_reason, refundReason);
    assert.equal(
      refundAudit.next_state?.bill_version,
      afterAuthorizedRefundRow.rows[0]?.bill_version
    );
    assert.equal(refundAudit.reason, refundReason);

    // Replaying the identical refund request must not create a second refund transition or audit row.
    const duplicateRefundRes = await patchOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${freshStaffToken}`,
        },
        body: JSON.stringify({
          orderId: order.id,
          payment_status: 'refunded',
          refund_reason: refundReason,
        }),
      })
    );
    assert.equal(duplicateRefundRes.status, 200);
    const duplicateRefundJson = (await duplicateRefundRes.json()) as {
      order?: { payment_status?: string; refund_reason?: string };
    };
    assert.equal(duplicateRefundJson.order?.payment_status, 'refunded');
    assert.equal(duplicateRefundJson.order?.refund_reason, refundReason);

    const afterDuplicateRefund = await dbGetOrderById(order.id);
    assert.equal(afterDuplicateRefund?.payment_status, 'refunded');
    assert.equal(afterDuplicateRefund?.refund_reason, refundReason);
    assert.equal(afterDuplicateRefund?.refunded_by, 'staff-acct-refund-qa');
    assert.equal(
      afterDuplicateRefund?.refunded_at?.toString(),
      afterAuthorizedRefundStoreOrder?.refunded_at?.toString()
    );
    assert.equal(
      afterDuplicateRefund?.bill_version,
      afterAuthorizedRefundStoreOrder?.bill_version
    );
    const auditCountAfterDuplicateRefund = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM order_audit_logs WHERE order_id = $1`,
      [order.id]
    );
    assert.equal(auditCountAfterDuplicateRefund.rows[0]?.count, '1');

    // 1. Authenticated payment collector cannot move an already-paid order back to unpaid.
    const paidOrder = await dbCreateOrder({
      shop_id: 'shop-patch-qa',
      items: [{ item_id: 'item-patch-qa', name_vi: 'Matcha Latte', quantity: 1, unit_price: 45000, extra_price: 0, selected_choices: [] }],
      payment_method: 'cash',
      source: 'counter_pos',
    });

    const markPaidRes = await patchOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${freshStaffToken}`,
        },
        body: JSON.stringify({
          orderId: paidOrder.id,
          payment_status: 'paid',
        }),
      })
    );
    assert.equal(markPaidRes.status, 200);

    const beforeUnpaidAttemptRow = await db.query<{
      payment_status: string;
      paid_at: string | null;
      paid_by: string | null;
      bill_version: number;
    }>(
      `SELECT payment_status, paid_at, paid_by, bill_version FROM orders WHERE id = $1`,
      [paidOrder.id]
    );
    const beforeUnpaidAuditCount = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM order_audit_logs WHERE order_id = $1`,
      [paidOrder.id]
    );

    const revertToUnpaidRes = await patchOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${freshStaffToken}`,
        },
        body: JSON.stringify({
          orderId: paidOrder.id,
          payment_status: 'unpaid',
        }),
      })
    );
    assert.equal(revertToUnpaidRes.status, 400);

    const afterUnpaidAttemptRow = await db.query<{
      payment_status: string;
      paid_at: string | null;
      paid_by: string | null;
      bill_version: number;
    }>(
      `SELECT payment_status, paid_at, paid_by, bill_version FROM orders WHERE id = $1`,
      [paidOrder.id]
    );
    const afterUnpaidAuditCount = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM order_audit_logs WHERE order_id = $1`,
      [paidOrder.id]
    );

    assert.equal(afterUnpaidAttemptRow.rows[0]?.payment_status, 'paid');
    assert.deepEqual(
      afterUnpaidAttemptRow.rows[0]?.paid_at,
      beforeUnpaidAttemptRow.rows[0]?.paid_at
    );
    assert.equal(
      afterUnpaidAttemptRow.rows[0]?.paid_by,
      beforeUnpaidAttemptRow.rows[0]?.paid_by
    );
    assert.equal(
      afterUnpaidAttemptRow.rows[0]?.bill_version,
      beforeUnpaidAttemptRow.rows[0]?.bill_version
    );
    assert.equal(
      afterUnpaidAuditCount.rows[0]?.count,
      beforeUnpaidAuditCount.rows[0]?.count
    );

    // 2. Client-supplied forged paid_by / paid_at cannot set payment provenance.
    const freshUnpaidOrder = await dbCreateOrder({
      shop_id: 'shop-patch-qa',
      items: [{ item_id: 'item-patch-qa', name_vi: 'Matcha Latte', quantity: 1, unit_price: 45000, extra_price: 0, selected_choices: [] }],
      payment_method: 'cash',
      source: 'counter_pos',
    });

    const forgedPaidAt = '1999-01-01T00:00:00.000Z';
    const beforePayMs = Date.now();
    const forgedPayRes = await patchOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${freshStaffToken}`,
        },
        body: JSON.stringify({
          orderId: freshUnpaidOrder.id,
          payment_status: 'paid',
          paid_by: 'forged-actor-id',
          paid_at: forgedPaidAt,
        }),
      })
    );
    assert.equal(forgedPayRes.status, 200);

    const afterForgedPayRow = await db.query<{
      payment_status: string;
      paid_at: string | null;
      paid_by: string | null;
    }>(
      `SELECT payment_status, paid_at, paid_by FROM orders WHERE id = $1`,
      [freshUnpaidOrder.id]
    );
    assert.equal(afterForgedPayRow.rows[0]?.payment_status, 'paid');
    assert.equal(afterForgedPayRow.rows[0]?.paid_by, 'staff-acct-refund-qa');
    assert.notEqual(afterForgedPayRow.rows[0]?.paid_at, forgedPaidAt);
    assert.ok(afterForgedPayRow.rows[0]?.paid_at);
    const persistedPaidAtMs = new Date(afterForgedPayRow.rows[0]!.paid_at!).getTime();
    assert.ok(Number.isFinite(persistedPaidAtMs));
    assert.ok(persistedPaidAtMs >= beforePayMs - 5000);

    // 3. Reopening a cancelled order requires orders.fulfill and enforces stock availability.
    await db.query(
      `INSERT INTO items (id, shop_id, category_id, name_i18n, price, is_available, stock_quantity, sold_count)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      ['item-reopen-stock-qa', 'shop-patch-qa', 'cat-patch-qa', '{"vi":"Trà đào"}', 30000, true, 1, 0]
    );

    const orderA = await dbCreateOrder({
      shop_id: 'shop-patch-qa',
      source: 'counter_pos',
      items: [
        {
          item_id: 'item-reopen-stock-qa',
          name_vi: 'Trà đào',
          quantity: 1,
          unit_price: 30000,
          extra_price: 0,
          selected_choices: [],
        },
      ],
    });

    const cancelARes = await patchOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Cookie: ownerCookie,
        },
        body: JSON.stringify({
          orderId: orderA.id,
          status: 'cancelled',
        }),
      })
    );
    assert.equal(cancelARes.status, 200);

    const stockAfterCancelA = await db.query<{
      stock_quantity: number;
      sold_count: number;
    }>(`SELECT stock_quantity::int, sold_count::int FROM items WHERE id = $1`, [
      'item-reopen-stock-qa',
    ]);
    assert.equal(stockAfterCancelA.rows[0]?.stock_quantity, 1);
    assert.equal(stockAfterCancelA.rows[0]?.sold_count, 0);

    const orderB = await dbCreateOrder({
      shop_id: 'shop-patch-qa',
      source: 'counter_pos',
      items: [
        {
          item_id: 'item-reopen-stock-qa',
          name_vi: 'Trà đào',
          quantity: 1,
          unit_price: 30000,
          extra_price: 0,
          selected_choices: [],
        },
      ],
    });

    const stockAfterOrderB = await db.query<{
      stock_quantity: number;
      sold_count: number;
    }>(`SELECT stock_quantity::int, sold_count::int FROM items WHERE id = $1`, [
      'item-reopen-stock-qa',
    ]);
    assert.equal(stockAfterOrderB.rows[0]?.stock_quantity, 0);
    assert.equal(stockAfterOrderB.rows[0]?.sold_count, 1);

    const beforeReopenOrderA = await db.query<{
      status: string;
      bill_version: number;
    }>(`SELECT status, bill_version FROM orders WHERE id = $1`, [orderA.id]);
    const beforeReopenOrderB = await db.query<{
      status: string;
      payment_status: string;
      bill_version: number;
    }>(`SELECT status, payment_status, bill_version FROM orders WHERE id = $1`, [
      orderB.id,
    ]);
    const beforeReopenAuditA = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM order_audit_logs WHERE order_id = $1`,
      [orderA.id]
    );
    const beforeReopenAuditB = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM order_audit_logs WHERE order_id = $1`,
      [orderB.id]
    );

    // 3a. Active cashier without orders.fulfill cannot reopen cancelled order A.
    const cashierReopenRes = await patchOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cashierStaffBearerToken}`,
        },
        body: JSON.stringify({
          orderId: orderA.id,
          status: 'new',
        }),
      })
    );
    assert.equal(cashierReopenRes.status, 403);
    const cashierReopenJson = (await cashierReopenRes.json()) as {
      code?: string;
      requiredPermissions?: string[];
    };
    assert.equal(cashierReopenJson.code, 'INSUFFICIENT_SHOP_PERMISSION');
    assert.ok(cashierReopenJson.requiredPermissions?.includes('orders.fulfill'));

    const afterCashierReopenA = await db.query<{
      status: string;
      bill_version: number;
    }>(`SELECT status, bill_version FROM orders WHERE id = $1`, [orderA.id]);
    assert.equal(afterCashierReopenA.rows[0]?.status, 'cancelled');
    assert.equal(
      afterCashierReopenA.rows[0]?.bill_version,
      beforeReopenOrderA.rows[0]?.bill_version
    );
    const afterCashierReopenStoreA = await dbGetOrderById(orderA.id);
    assert.equal(afterCashierReopenStoreA?.status, 'cancelled');

    const afterCashierReopenB = await db.query<{
      status: string;
      payment_status: string;
      bill_version: number;
    }>(`SELECT status, payment_status, bill_version FROM orders WHERE id = $1`, [
      orderB.id,
    ]);
    assert.equal(afterCashierReopenB.rows[0]?.status, 'new');
    assert.equal(afterCashierReopenB.rows[0]?.payment_status, 'unpaid');
    assert.equal(
      afterCashierReopenB.rows[0]?.bill_version,
      beforeReopenOrderB.rows[0]?.bill_version
    );
    const afterCashierReopenStoreB = await dbGetOrderById(orderB.id);
    assert.equal(afterCashierReopenStoreB?.status, 'new');
    assert.equal(afterCashierReopenStoreB?.payment_status, 'unpaid');

    const stockAfterCashierReopen = await db.query<{
      stock_quantity: number;
      sold_count: number;
    }>(`SELECT stock_quantity::int, sold_count::int FROM items WHERE id = $1`, [
      'item-reopen-stock-qa',
    ]);
    assert.equal(stockAfterCashierReopen.rows[0]?.stock_quantity, 0);
    assert.equal(stockAfterCashierReopen.rows[0]?.sold_count, 1);

    const auditAfterCashierReopenA = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM order_audit_logs WHERE order_id = $1`,
      [orderA.id]
    );
    assert.equal(
      auditAfterCashierReopenA.rows[0]?.count,
      beforeReopenAuditA.rows[0]?.count
    );

    // 3b. Owner reopening cancelled order A when stock is 0 is rejected with INSUFFICIENT_STOCK.
    const ownerReopenRes = await patchOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Cookie: ownerCookie,
        },
        body: JSON.stringify({
          orderId: orderA.id,
          status: 'new',
        }),
      })
    );
    assert.equal(ownerReopenRes.status, 400);
    const ownerReopenJson = (await ownerReopenRes.json()) as {
      code?: string;
    };
    assert.equal(ownerReopenJson.code, 'ITEM_UNAVAILABLE');

    const afterOwnerReopenA = await db.query<{
      status: string;
      bill_version: number;
    }>(`SELECT status, bill_version FROM orders WHERE id = $1`, [orderA.id]);
    assert.equal(afterOwnerReopenA.rows[0]?.status, 'cancelled');
    assert.equal(
      afterOwnerReopenA.rows[0]?.bill_version,
      beforeReopenOrderA.rows[0]?.bill_version
    );
    const afterOwnerReopenStoreA = await dbGetOrderById(orderA.id);
    assert.equal(afterOwnerReopenStoreA?.status, 'cancelled');

    const afterOwnerReopenB = await db.query<{
      status: string;
      payment_status: string;
      bill_version: number;
    }>(`SELECT status, payment_status, bill_version FROM orders WHERE id = $1`, [
      orderB.id,
    ]);
    assert.equal(afterOwnerReopenB.rows[0]?.status, 'new');
    assert.equal(afterOwnerReopenB.rows[0]?.payment_status, 'unpaid');
    assert.equal(
      afterOwnerReopenB.rows[0]?.bill_version,
      beforeReopenOrderB.rows[0]?.bill_version
    );
    const afterOwnerReopenStoreB = await dbGetOrderById(orderB.id);
    assert.equal(afterOwnerReopenStoreB?.status, 'new');
    assert.equal(afterOwnerReopenStoreB?.payment_status, 'unpaid');

    const stockAfterOwnerReopen = await db.query<{
      stock_quantity: number;
      sold_count: number;
    }>(`SELECT stock_quantity::int, sold_count::int FROM items WHERE id = $1`, [
      'item-reopen-stock-qa',
    ]);
    assert.equal(stockAfterOwnerReopen.rows[0]?.stock_quantity, 0);
    assert.equal(stockAfterOwnerReopen.rows[0]?.sold_count, 1);

    const auditAfterOwnerReopenA = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM order_audit_logs WHERE order_id = $1`,
      [orderA.id]
    );
    const auditAfterOwnerReopenB = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM order_audit_logs WHERE order_id = $1`,
      [orderB.id]
    );
    assert.equal(
      auditAfterOwnerReopenA.rows[0]?.count,
      beforeReopenAuditA.rows[0]?.count
    );
    assert.equal(
      auditAfterOwnerReopenB.rows[0]?.count,
      beforeReopenAuditB.rows[0]?.count
    );

    // 4. Table-bill settlement permission & fulfillment/payment separation via POST /api/orders.
    await db.exec(`
      INSERT INTO shop_memberships(id, shop_id, user_id, role, permissions, is_active)
      VALUES (
        'mem-viewer-patch-qa',
        'shop-patch-qa',
        'staff-acct-viewer-qa',
        'staff',
        '["orders.view"]'::jsonb,
        true
      );
      INSERT INTO shop_staff_credentials(user_id, shop_id, username, password_hash, role, is_active, session_version)
      VALUES (
        'staff-acct-viewer-qa',
        'shop-patch-qa',
        'viewerqa',
        'scrypt$syntheticsalt0000000000000000$synthetichash0000000000000000000000000000',
        'staff',
        true,
        1
      );
    `);

    const viewerStaffToken = issueSessionToken({
      id: 'staff-acct-viewer-qa',
      username: 'viewerqa',
      shop_id: 'shop-patch-qa',
      account_type: 'staff',
      role: 'staff',
      session_version: 1,
    });

    const tableOrder = await dbCreateOrder({
      shop_id: 'shop-patch-qa',
      source: 'qr_table',
      table_label: 'Bàn T-Settle',
      session_id: 'session-t-settle-qa',
      payment_method: 'cash',
      items: [
        {
          item_id: 'item-patch-qa',
          name_vi: 'Cà phê sữa',
          quantity: 1,
          unit_price: 25000,
          extra_price: 0,
          selected_choices: [],
        },
      ],
    });

    const beforeSettleOrder = await db.query<{
      status: string;
      payment_status: string;
      bill_version: number;
    }>(`SELECT status, payment_status, bill_version FROM orders WHERE id = $1`, [
      tableOrder.id,
    ]);
    assert.equal(beforeSettleOrder.rows[0]?.status, 'new');
    assert.equal(beforeSettleOrder.rows[0]?.payment_status, 'unpaid');

    const beforeSettleStock = await db.query<{
      stock_quantity: number;
      sold_count: number;
    }>(`SELECT stock_quantity::int, sold_count::int FROM items WHERE id = $1`, [
      'item-patch-qa',
    ]);
    const beforeSettleAuditCount = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM order_audit_logs WHERE order_id = $1`,
      [tableOrder.id]
    );

    const viewerSettleRes = await postOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${viewerStaffToken}`,
        },
        body: JSON.stringify({
          action: 'settle_table_bill',
          shop_id: 'shop-patch-qa',
          table_label: 'Bàn T-Settle',
          session_id: 'session-t-settle-qa',
          payment_method: 'cash',
        }),
      })
    );
    assert.equal(viewerSettleRes.status, 403);
    const viewerSettleJson = (await viewerSettleRes.json()) as { code?: string };
    assert.equal(viewerSettleJson.code, 'INSUFFICIENT_SHOP_PERMISSION');

    const afterViewerSettleOrder = await db.query<{
      status: string;
      payment_status: string;
      bill_version: number;
    }>(`SELECT status, payment_status, bill_version FROM orders WHERE id = $1`, [
      tableOrder.id,
    ]);
    assert.deepEqual(afterViewerSettleOrder.rows[0], beforeSettleOrder.rows[0]);

    const afterViewerSettleStock = await db.query<{
      stock_quantity: number;
      sold_count: number;
    }>(`SELECT stock_quantity::int, sold_count::int FROM items WHERE id = $1`, [
      'item-patch-qa',
    ]);
    assert.deepEqual(afterViewerSettleStock.rows[0], beforeSettleStock.rows[0]);

    const afterViewerSettleAuditCount = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM order_audit_logs WHERE order_id = $1`,
      [tableOrder.id]
    );
    assert.equal(
      afterViewerSettleAuditCount.rows[0]?.count,
      beforeSettleAuditCount.rows[0]?.count
    );

    const cashierMarkCompletedRes = await postOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${freshStaffToken}`,
        },
        body: JSON.stringify({
          action: 'settle_table_bill',
          shop_id: 'shop-patch-qa',
          table_label: 'Bàn T-Settle',
          session_id: 'session-t-settle-qa',
          payment_method: 'cash',
          markCompleted: true,
        }),
      })
    );
    assert.equal(cashierMarkCompletedRes.status, 403);
    const cashierMarkCompletedJson = (await cashierMarkCompletedRes.json()) as {
      code?: string;
    };
    assert.equal(cashierMarkCompletedJson.code, 'INSUFFICIENT_SHOP_PERMISSION');

    const afterCashierDeniedOrder = await db.query<{
      status: string;
      payment_status: string;
      bill_version: number;
    }>(`SELECT status, payment_status, bill_version FROM orders WHERE id = $1`, [
      tableOrder.id,
    ]);
    assert.deepEqual(afterCashierDeniedOrder.rows[0], beforeSettleOrder.rows[0]);

    const afterCashierDeniedStock = await db.query<{
      stock_quantity: number;
      sold_count: number;
    }>(`SELECT stock_quantity::int, sold_count::int FROM items WHERE id = $1`, [
      'item-patch-qa',
    ]);
    assert.deepEqual(afterCashierDeniedStock.rows[0], beforeSettleStock.rows[0]);

    const afterCashierDeniedAuditCount = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM order_audit_logs WHERE order_id = $1`,
      [tableOrder.id]
    );
    assert.equal(
      afterCashierDeniedAuditCount.rows[0]?.count,
      beforeSettleAuditCount.rows[0]?.count
    );

    const cashierSettleRes = await postOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${freshStaffToken}`,
        },
        body: JSON.stringify({
          action: 'settle_table_bill',
          shop_id: 'shop-patch-qa',
          table_label: 'Bàn T-Settle',
          session_id: 'session-t-settle-qa',
          payment_method: 'cash',
        }),
      })
    );
    assert.equal(cashierSettleRes.status, 200);

    const afterCashierSettleOrder = await db.query<{
      status: string;
      payment_status: string;
      paid_by: string | null;
    }>(`SELECT status, payment_status, paid_by FROM orders WHERE id = $1`, [
      tableOrder.id,
    ]);
    assert.equal(afterCashierSettleOrder.rows[0]?.payment_status, 'paid');
    assert.equal(afterCashierSettleOrder.rows[0]?.status, 'new');
    assert.equal(afterCashierSettleOrder.rows[0]?.paid_by, 'staff-acct-refund-qa');

    const afterCashierSettleStock = await db.query<{
      stock_quantity: number;
      sold_count: number;
    }>(`SELECT stock_quantity::int, sold_count::int FROM items WHERE id = $1`, [
      'item-patch-qa',
    ]);
    assert.deepEqual(afterCashierSettleStock.rows[0], beforeSettleStock.rows[0]);

    const afterCashierSettleAuditCount = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM order_audit_logs WHERE order_id = $1 AND action = 'settle_table_bill'`,
      [tableOrder.id]
    );
    assert.equal(afterCashierSettleAuditCount.rows[0]?.count, '1');

    // Concurrent identical refund PATCH requests must apply the paid->refunded transition
    // and write the order_audit_logs row at most once, even when both handlers read the
    // initial paid snapshot before the mutation lock is acquired.
    const concurrentRefundOrder = await dbCreateOrder({
      shop_id: 'shop-patch-qa',
      table_label: 'Bàn T-Concurrent-Refund',
      items: [
        {
          item_id: 'item-patch-qa',
          name_vi: 'Cà phê sữa',
          quantity: 1,
          unit_price: 25000,
          extra_price: 0,
          selected_choices: [],
        },
      ],
      payment_method: 'cash',
      source: 'counter_pos',
    });
    await dbUpdateOrderStatus(concurrentRefundOrder.id, { status: 'preparing' });
    const paidConcurrentOrder = await dbUpdateOrderStatus(concurrentRefundOrder.id, {
      payment_status: 'paid',
      payment_method: 'cash',
      paid_by: 'staff-acct-refund-qa',
    });
    const concurrentBillVersionBeforeRefund = paidConcurrentOrder.bill_version;
    const stockBeforeConcurrentRefund = await db.query<{
      stock_quantity: number;
      sold_count: number;
    }>(`SELECT stock_quantity::int, sold_count::int FROM items WHERE id = $1`, [
      'item-patch-qa',
    ]);

    const concurrentRefundReason = 'Khách yêu cầu hoàn tiền hợp lệ';
    const makeConcurrentRefundRequest = () =>
      new Request('http://localhost/api/orders', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${freshStaffToken}`,
        },
        body: JSON.stringify({
          orderId: concurrentRefundOrder.id,
          payment_status: 'refunded',
          refund_reason: concurrentRefundReason,
        }),
      });

    rpcCalls.length = 0;
    let releaseBarrier!: () => void;
    const barrierReady = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });
    concurrentAuthBarrier = {
      expected: 2,
      arrived: 0,
      release: releaseBarrier,
      ready: barrierReady,
    };
    let concurrentResponses: [Response, Response];
    try {
      concurrentResponses = (await Promise.all([
        patchOrdersRoute(makeConcurrentRefundRequest()),
        patchOrdersRoute(makeConcurrentRefundRequest()),
      ])) as [Response, Response];
    } finally {
      concurrentAuthBarrier = null;
    }

    assert.equal(concurrentResponses[0].status, 200);
    assert.equal(concurrentResponses[1].status, 200);
    const concurrentJsonA = (await concurrentResponses[0].json()) as {
      order?: {
        status?: string;
        payment_status?: string;
        refund_reason?: string;
        refunded_by?: string;
        refunded_at?: string;
        bill_version?: number;
      };
    };
    const concurrentJsonB = (await concurrentResponses[1].json()) as {
      order?: {
        status?: string;
        payment_status?: string;
        refund_reason?: string;
        refunded_by?: string;
        refunded_at?: string;
        bill_version?: number;
      };
    };
    assert.equal(concurrentJsonA.order?.status, 'preparing');
    assert.equal(concurrentJsonA.order?.payment_status, 'refunded');
    assert.equal(concurrentJsonA.order?.refund_reason, concurrentRefundReason);
    assert.equal(concurrentJsonA.order?.refunded_by, 'staff-acct-refund-qa');
    assert.equal(concurrentJsonB.order?.status, 'preparing');
    assert.equal(concurrentJsonB.order?.payment_status, 'refunded');
    assert.equal(concurrentJsonB.order?.refund_reason, concurrentRefundReason);
    assert.equal(concurrentJsonB.order?.refunded_by, 'staff-acct-refund-qa');
    assert.ok(concurrentJsonA.order?.refunded_at);
    assert.ok(concurrentJsonB.order?.refunded_at);
    assert.equal(
      Date.parse(concurrentJsonA.order.refunded_at),
      Date.parse(concurrentJsonB.order.refunded_at)
    );

    const concurrentUpdateRpcCalls = rpcCalls.filter(
      (call) =>
        call.name === 'update_order_with_inventory' &&
        call.orderId === concurrentRefundOrder.id
    );
    assert.equal(concurrentUpdateRpcCalls.length, 1);

    const afterConcurrentRefundRow = await db.query<{
      status: string;
      payment_status: string;
      refund_reason: string | null;
      refunded_by: string | null;
      refunded_at: Date | string | null;
      bill_version: number;
    }>(
      `SELECT status, payment_status, refund_reason, refunded_by, refunded_at, bill_version
       FROM orders
       WHERE id = $1`,
      [concurrentRefundOrder.id]
    );
    assert.equal(afterConcurrentRefundRow.rows[0]?.status, 'preparing');
    assert.equal(afterConcurrentRefundRow.rows[0]?.payment_status, 'refunded');
    assert.equal(
      afterConcurrentRefundRow.rows[0]?.refund_reason,
      concurrentRefundReason
    );
    assert.equal(
      afterConcurrentRefundRow.rows[0]?.refunded_by,
      'staff-acct-refund-qa'
    );
    assert.ok(afterConcurrentRefundRow.rows[0]?.refunded_at);
    assert.equal(
      afterConcurrentRefundRow.rows[0]?.bill_version,
      concurrentBillVersionBeforeRefund
    );

    const stockAfterConcurrentRefund = await db.query<{
      stock_quantity: number;
      sold_count: number;
    }>(`SELECT stock_quantity::int, sold_count::int FROM items WHERE id = $1`, [
      'item-patch-qa',
    ]);
    assert.deepEqual(
      stockAfterConcurrentRefund.rows[0],
      stockBeforeConcurrentRefund.rows[0]
    );

    const concurrentAuditRows = await db.query<{
      shop_id: string;
      subject_type: string;
      order_id: string;
      actor_user_id: string | null;
      actor_role: string | null;
      action: string;
      previous_state: {
        status?: string;
        payment_status?: string;
        refund_reason?: string | null;
        bill_version?: number;
      } | null;
      next_state: {
        status?: string;
        payment_status?: string;
        refund_reason?: string | null;
        bill_version?: number;
      } | null;
      reason: string | null;
    }>(
      `SELECT shop_id, subject_type, order_id, actor_user_id, actor_role, action, previous_state, next_state, reason
       FROM order_audit_logs
       WHERE order_id = $1
       ORDER BY created_at ASC`,
      [concurrentRefundOrder.id]
    );
    assert.equal(concurrentAuditRows.rows.length, 1);
    const concurrentAudit = concurrentAuditRows.rows[0]!;
    assert.equal(concurrentAudit.shop_id, 'shop-patch-qa');
    assert.equal(concurrentAudit.subject_type, 'order');
    assert.equal(concurrentAudit.order_id, concurrentRefundOrder.id);
    assert.equal(concurrentAudit.actor_user_id, 'staff-acct-refund-qa');
    assert.equal(concurrentAudit.actor_role, 'cashier');
    assert.equal(concurrentAudit.action, 'update_order');
    assert.equal(concurrentAudit.previous_state?.status, 'preparing');
    assert.equal(concurrentAudit.previous_state?.payment_status, 'paid');
    assert.equal(concurrentAudit.previous_state?.refund_reason, null);
    assert.equal(
      concurrentAudit.previous_state?.bill_version,
      concurrentBillVersionBeforeRefund
    );
    assert.equal(concurrentAudit.next_state?.status, 'preparing');
    assert.equal(concurrentAudit.next_state?.payment_status, 'refunded');
    assert.equal(
      concurrentAudit.next_state?.refund_reason,
      concurrentRefundReason
    );
    assert.equal(
      concurrentAudit.next_state?.bill_version,
      concurrentBillVersionBeforeRefund
    );
    assert.equal(concurrentAudit.reason, concurrentRefundReason);

    // Exact sequential retry afterward must remain a no-op and must not add another audit row.
    const sequentialRetryRes = await patchOrdersRoute(
      makeConcurrentRefundRequest()
    );
    assert.equal(sequentialRetryRes.status, 200);
    const sequentialRetryJson = (await sequentialRetryRes.json()) as {
      order?: {
        payment_status?: string;
        refund_reason?: string;
        refunded_at?: string;
      };
    };
    assert.equal(sequentialRetryJson.order?.payment_status, 'refunded');
    assert.equal(
      sequentialRetryJson.order?.refund_reason,
      concurrentRefundReason
    );
    assert.ok(sequentialRetryJson.order?.refunded_at);
    assert.equal(
      Date.parse(sequentialRetryJson.order.refunded_at),
      Date.parse(concurrentJsonA.order.refunded_at)
    );
    const auditCountAfterSequentialRetry = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM order_audit_logs WHERE order_id = $1`,
      [concurrentRefundOrder.id]
    );
    assert.equal(auditCountAfterSequentialRetry.rows[0]?.count, '1');
  } finally {
    if (previousSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = previousSessionSecret;

    setMposDbClientForTests(null);
    setSupabaseDbClientForTests(null);
    setShopMembershipDbClientForTest(null);
    setShopTablesDbClientForTests(null);
    setOrderAuditDbClientForTests(null);
    setOrderAuditLogFileForTests(null);
    resetMposStoreForTests();
    if (previousMposStoreFile === undefined) delete process.env.QLAOK_MPOS_STORE_FILE;
    else process.env.QLAOK_MPOS_STORE_FILE = previousMposStoreFile;
    fs.rmSync(tempAuditDir, { recursive: true, force: true });
    await db.close();
  }
});
