import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { POST as postOrdersRoute } from '@/app/api/orders/route';
import {
  setOrderAuditDbClientForTests,
  setSupabaseDbClientForTests,
} from '@/lib/db';
import {
  dbGetOrderById,
  dbSettleTableBill,
  resetMposStoreForTests,
  setMposDbClientForTests,
  setMposStoreFileForTests,
} from '@/lib/mpos-store';
import {
  issueSessionToken,
  SESSION_COOKIE_NAME,
  setOrderAuditLogFileForTests,
} from '@/lib/server-auth';
import { setShopMembershipDbClientForTest } from '@/lib/shop-permissions';
import { setShopTablesDbClientForTests } from '@/lib/shop-tables';
import type { ShopOrder } from '@/types/qlaok';

function makeUnpaidOrder(overrides: Partial<ShopOrder> & { id: string }): ShopOrder {
  const { id, ...rest } = overrides;
  const now = '2026-12-03T00:00:00.000Z';
  const total = overrides.total_amount ?? 10000;
  return {
    id,
    order_code: overrides.order_code ?? id.toUpperCase(),
    shop_id: 'shop-fnb-001',
    table_id: overrides.table_id ?? null,
    table_label: overrides.table_label ?? 'Bàn 01',
    session_id: overrides.session_id ?? 'session-a',
    visitor_lang: 'vi',
    customer_note: '',
    status: 'new',
    payment_method: 'cash',
    payment_status: 'unpaid',
    source: 'qr_table',
    subtotal_amount: total,
    discount_amount: 0,
    total_amount: total,
    bill_version: 1,
    created_at: now,
    updated_at: now,
    items: [
      {
        item_id: 'item-1',
        name_vi: 'Phở bò',
        unit_price: total,
        extra_price: 0,
        quantity: 1,
        selected_choices: [],
      },
    ],
    ...rest,
  };
}

function readAuditLines(auditFile: string): Array<Record<string, unknown>> {
  if (!fs.existsSync(auditFile)) return [];
  const raw = fs.readFileSync(auditFile, 'utf8').trim();
  if (!raw) return [];
  return raw.split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);
}

test('local fallback table-bill payment idempotency rejects cross-session reuse and replays same session without extra writes', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qlaok-table-bill-idemp-'));
  const storeFile = path.join(tempDir, 'mpos-store.json');
  const auditFile = path.join(tempDir, 'order-audit.log.jsonl');

  setMposStoreFileForTests(storeFile);
  setMposDbClientForTests(null, false);
  setOrderAuditDbClientForTests(null);
  setOrderAuditLogFileForTests(auditFile);
  setSupabaseDbClientForTests(null);
  setShopMembershipDbClientForTest(null);
  setShopTablesDbClientForTests(null);

  try {
    resetMposStoreForTests();
    const orderA = makeUnpaidOrder({
      id: 'ord-session-a',
      order_code: 'ORD-A',
      session_id: 'session-a',
      table_label: 'Bàn Legacy 01',
      total_amount: 10000,
    });
    const orderB = makeUnpaidOrder({
      id: 'ord-session-b',
      order_code: 'ORD-B',
      session_id: 'session-b',
      table_label: 'Bàn Legacy 02',
      total_amount: 20000,
    });
    fs.writeFileSync(
      storeFile,
      JSON.stringify({ inventory: {}, orders: [orderA, orderB] }, null, 2),
      'utf8'
    );

    const ownerToken = issueSessionToken({
      id: 'owner-demo-001',
      email: 'owner@demo.local',
      role: 'owner',
    });
    const idempotencyKey = 'tbl-settle-key-k';

    const makeSettleRequest = (body: Record<string, unknown>) =>
      new Request('http://localhost/api/orders', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `${SESSION_COOKIE_NAME}=${ownerToken}`,
        },
        body: JSON.stringify({
          action: 'settle_table_bill',
          shop_id: 'shop-fnb-001',
          payment_method: 'cash',
          payment_idempotency_key: idempotencyKey,
          ...body,
        }),
      });

    // 1. Settle session A for 10,000 VND using key K
    const settleARes = await postOrdersRoute(
      makeSettleRequest({
        session_id: 'session-a',
        table_label: 'Bàn 01',
        expected_total: 10000,
      })
    );
    assert.equal(settleARes.status, 200);
    const settleAJson = (await settleARes.json()) as {
      tableBill: {
        session_id: string;
        total_amount: number;
        payment_status: string;
        order_ids: string[];
      };
    };
    assert.equal(settleAJson.tableBill.session_id, 'session-a');
    assert.equal(settleAJson.tableBill.total_amount, 10000);
    assert.equal(settleAJson.tableBill.payment_status, 'paid');
    assert.deepEqual(settleAJson.tableBill.order_ids, ['ord-session-a']);

    const afterSettleA = await dbGetOrderById('ord-session-a');
    assert.equal(afterSettleA?.payment_status, 'paid');
    const paidAtA = afterSettleA?.paid_at;
    const updatedAtA = afterSettleA?.updated_at;
    assert.ok(paidAtA);

    const auditAfterA = readAuditLines(auditFile);
    assert.equal(auditAfterA.length, 1);
    assert.equal(auditAfterA[0]?.action, 'settle_table_bill');

    // A replay key without any requested session/table must not bypass the
    // same target requirement enforced by the SQL settlement RPC.
    const missingScopeRes = await postOrdersRoute(makeSettleRequest({}));
    assert.equal(missingScopeRes.status, 400);
    const missingScopeJson = (await missingScopeRes.json()) as { code?: string };
    assert.equal(missingScopeJson.code, 'TABLE_BILL_EMPTY');
    assert.equal(readAuditLines(auditFile).length, 1);

    // 2. Reuse key K for session B (20,000 VND) -> must reject with DUPLICATE_PAYMENT_IDEMPOTENCY_KEY
    const settleBRes = await postOrdersRoute(
      makeSettleRequest({
        session_id: 'session-b',
        table_label: 'Bàn 02',
        expected_total: 20000,
      })
    );
    assert.equal(settleBRes.status, 409);
    const settleBJson = (await settleBRes.json()) as { code?: string; error?: string };
    assert.equal(settleBJson.code, 'DUPLICATE_PAYMENT_IDEMPOTENCY_KEY');

    // A remains paid, B remains unpaid, no second settlement audit recorded
    const afterRejectA = await dbGetOrderById('ord-session-a');
    const afterRejectB = await dbGetOrderById('ord-session-b');
    assert.equal(afterRejectA?.payment_status, 'paid');
    assert.equal(afterRejectA?.paid_at, paidAtA);
    assert.equal(afterRejectA?.updated_at, updatedAtA);
    assert.equal(afterRejectB?.payment_status, 'unpaid');
    assert.equal(afterRejectB?.payment_idempotency_key, undefined);
    assert.equal(readAuditLines(auditFile).length, 1);

    // 3. Replay key K against session A -> returns A's same bill without extra store writes
    const storeBeforeReplay = fs.readFileSync(storeFile, 'utf8');
    const replayARes = await postOrdersRoute(
      makeSettleRequest({
        session_id: 'session-a',
        table_label: 'Bàn 01',
        expected_total: 10000,
      })
    );
    assert.equal(replayARes.status, 200);
    const replayAJson = (await replayARes.json()) as {
      tableBill: {
        session_id: string;
        total_amount: number;
        payment_status: string;
        order_ids: string[];
      };
    };
    assert.deepEqual(replayAJson.tableBill, settleAJson.tableBill);
    assert.equal(fs.readFileSync(storeFile, 'utf8'), storeBeforeReplay);
  } finally {
    setMposStoreFileForTests(null);
    setMposDbClientForTests(null);
    setOrderAuditDbClientForTests(null);
    setOrderAuditLogFileForTests(null);
    setSupabaseDbClientForTests(null);
    setShopMembershipDbClientForTest(null);
    setShopTablesDbClientForTests(null);
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('local fallback table-bill payment idempotency enforces managed table_id and normalized legacy table_label scopes', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qlaok-table-scope-idemp-'));
  const storeFile = path.join(tempDir, 'mpos-store.json');

  setMposStoreFileForTests(storeFile);
  setMposDbClientForTests(null, false);
  setSupabaseDbClientForTests(null);
  setShopTablesDbClientForTests(null);

  try {
    resetMposStoreForTests();
    const legacyT1 = makeUnpaidOrder({
      id: 'ord-legacy-1',
      order_code: 'LEG-1',
      session_id: 'legacy-s1',
      table_id: null,
      table_label: 'Bàn Legacy 01',
      total_amount: 10000,
    });
    const legacyT2 = makeUnpaidOrder({
      id: 'ord-legacy-2',
      order_code: 'LEG-2',
      session_id: 'legacy-s2',
      table_id: null,
      table_label: 'Bàn Legacy 02',
      total_amount: 20000,
    });
    const managedT1 = makeUnpaidOrder({
      id: 'ord-managed-1',
      order_code: 'MGD-1',
      session_id: 'managed-s1',
      table_id: 'tbl-1',
      table_label: 'VIP 1',
      total_amount: 15000,
    });
    const managedT2 = makeUnpaidOrder({
      id: 'ord-managed-2',
      order_code: 'MGD-2',
      session_id: 'managed-s2',
      table_id: 'tbl-2',
      table_label: 'VIP 2',
      total_amount: 25000,
    });
    fs.writeFileSync(
      storeFile,
      JSON.stringify(
        { inventory: {}, orders: [legacyT1, legacyT2, managedT1, managedT2] },
        null,
        2
      ),
      'utf8'
    );

    // Legacy table_label scope (no session_id, no table_id)
    const legacyBill = await dbSettleTableBill({
      shop_id: 'shop-fnb-001',
      table_label: 'Bàn Legacy 01',
      expected_total: 10000,
      payment_method: 'cash',
      payment_idempotency_key: 'key-legacy',
    });
    assert.deepEqual(legacyBill.order_ids, ['ord-legacy-1']);

    await assert.rejects(
      dbSettleTableBill({
        shop_id: 'shop-fnb-001',
        table_label: 'Bàn Legacy 02',
        expected_total: 20000,
        payment_method: 'cash',
        payment_idempotency_key: 'key-legacy',
      }),
      /DUPLICATE_PAYMENT_IDEMPOTENCY_KEY/
    );

    const legacyReplay = await dbSettleTableBill({
      shop_id: 'shop-fnb-001',
      table_label: '  bàn legacy 01  ',
      payment_method: 'cash',
      payment_idempotency_key: 'key-legacy',
    });
    assert.deepEqual(legacyReplay.order_ids, ['ord-legacy-1']);

    // Managed table_id scope (no session_id)
    const managedBill = await dbSettleTableBill({
      shop_id: 'shop-fnb-001',
      table_id: 'tbl-1',
      payment_method: 'cash',
      payment_idempotency_key: 'key-managed',
    });
    assert.deepEqual(managedBill.order_ids, ['ord-managed-1']);

    await assert.rejects(
      dbSettleTableBill({
        shop_id: 'shop-fnb-001',
        table_id: 'tbl-2',
        payment_method: 'cash',
        payment_idempotency_key: 'key-managed',
      }),
      /DUPLICATE_PAYMENT_IDEMPOTENCY_KEY/
    );

    const managedReplay = await dbSettleTableBill({
      shop_id: 'shop-fnb-001',
      table_id: 'tbl-1',
      payment_method: 'cash',
      payment_idempotency_key: 'key-managed',
    });
    assert.deepEqual(managedReplay.order_ids, ['ord-managed-1']);
  } finally {
    setMposStoreFileForTests(null);
    setMposDbClientForTests(null);
    setSupabaseDbClientForTests(null);
    setShopTablesDbClientForTests(null);
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
