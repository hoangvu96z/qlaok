import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  dbCreateOrder,
  dbGetOrderById,
  dbGetTableBill,
  dbSettleTableBill,
  quoteOrderPricing,
  resetMposStoreForTests,
  setMposDbClientForTests,
} from '@/lib/mpos-store';
import { setShopMembershipDbClientForTest } from '@/lib/shop-permissions';
import { setOrderAuditDbClientForTests, setSupabaseDbClientForTests } from '@/lib/db';
import { issueSessionToken, SESSION_COOKIE_NAME } from '@/lib/server-auth';
import { POST as postOrdersRoute } from '@/app/api/orders/route';
import type { CatalogItem, ShopMembership } from '@/types/qlaok';

function createDuplicateChoiceIdMilkTeaItem(shopId: string): CatalogItem {
  return {
    id: 'item-milk-tea-52',
    shop_id: shopId,
    category_id: 'cat-drinks',
    name_i18n: { vi: 'Trà sữa QA - mức đường và mức đá', en: 'QA Milk Tea' },
    desc_i18n: { vi: '' },
    price: 35000,
    options_json: [
      {
        id: 'sugar',
        name_i18n: { vi: 'Mức đường', en: 'Sugar level' },
        required: true,
        choices: [
          { id: 'it', label_i18n: { vi: 'Ít đường (30%)', en: '30% sugar' }, extra_price: 0 },
          { id: 'vua', label_i18n: { vi: 'Vừa đường (70%)', en: '70% sugar' }, extra_price: 2000 },
        ],
      },
      {
        id: 'ice',
        name_i18n: { vi: 'Mức đá', en: 'Ice level' },
        required: true,
        choices: [
          { id: 'it', label_i18n: { vi: 'Ít đá (30%)', en: '30% ice' }, extra_price: 1000 },
          { id: 'vua', label_i18n: { vi: 'Vừa đá (70%)', en: '70% ice' }, extra_price: 0 },
        ],
      },
    ],
    is_available: true,
    is_featured: false,
    view_count: 0,
    sort_order: 1,
  };
}

test('Task #52: quoteOrderPricing scopes choice IDs per option group and preserves legacy payloads without group_id', async () => {
  const shopId = 'shop-52-test';
  const item = createDuplicateChoiceIdMilkTeaItem(shopId);
  const itemMap = new Map<string, CatalogItem>([[item.id, item]]);

  // 1. Group-scoped choices with distinct IDs across groups (vua in sugar + it in ice)
  const scopedDistinct = await quoteOrderPricing({
    shop_id: shopId,
    itemMapOverride: itemMap,
    themeConfigOverride: null,
    items: [
      {
        item_id: item.id,
        name_vi: item.name_i18n.vi,
        quantity: 1,
        unit_price: item.price,
        extra_price: 0,
        selected_choices: [
          { id: 'vua', group_id: 'sugar', label_i18n: { vi: 'Vừa đường (70%)' }, extra_price: 0 },
          { id: 'it', group_id: 'ice', label_i18n: { vi: 'Ít đá (30%)' }, extra_price: 0 },
        ],
      },
    ],
  });
  assert.equal(scopedDistinct.items[0].selected_choices.length, 2);
  assert.equal(scopedDistinct.items[0].extra_price, 3000);
  assert.equal(scopedDistinct.total_amount, 38000);

  // 2. Group-scoped choices with the exact same ID (`it`) across both groups
  const scopedSameId = await quoteOrderPricing({
    shop_id: shopId,
    itemMapOverride: itemMap,
    themeConfigOverride: null,
    items: [
      {
        item_id: item.id,
        name_vi: item.name_i18n.vi,
        quantity: 2,
        unit_price: item.price,
        extra_price: 0,
        selected_choices: [
          { id: 'it', group_id: 'sugar', label_i18n: { vi: 'Ít đường (30%)' }, extra_price: 0 },
          { id: 'it', group_id: 'ice', label_i18n: { vi: 'Ít đá (30%)' }, extra_price: 0 },
        ],
      },
    ],
  });
  assert.equal(scopedSameId.items[0].selected_choices.length, 2);
  assert.equal(scopedSameId.items[0].extra_price, 1000);
  assert.equal(scopedSameId.total_amount, 72000);

  // 3. Legacy payload without group_id
  const legacyNoGroupId = await quoteOrderPricing({
    shop_id: shopId,
    itemMapOverride: itemMap,
    themeConfigOverride: null,
    items: [
      {
        item_id: item.id,
        name_vi: item.name_i18n.vi,
        quantity: 1,
        unit_price: item.price,
        extra_price: 0,
        selected_choices: [
          { id: 'vua', label_vi: 'Vừa đường (70%)', label_i18n: { vi: 'Vừa đường (70%)' }, extra_price: 0 },
          { id: 'it', label_vi: 'Ít đá (30%)', label_i18n: { vi: 'Ít đá (30%)' }, extra_price: 0 },
        ],
      },
    ],
  });
  assert.equal(legacyNoGroupId.items[0].selected_choices.length, 2);
  assert.equal(legacyNoGroupId.total_amount, 38000);

  // 4. Genuine duplicate choice within the SAME group still throws DUPLICATE_OPTION
  await assert.rejects(
    quoteOrderPricing({
      shop_id: shopId,
      itemMapOverride: itemMap,
      themeConfigOverride: null,
      items: [
        {
          item_id: item.id,
          name_vi: item.name_i18n.vi,
          quantity: 1,
          unit_price: item.price,
          extra_price: 0,
          selected_choices: [
            { id: 'it', group_id: 'sugar', label_i18n: { vi: 'Ít đường (30%)' }, extra_price: 0 },
            { id: 'it', group_id: 'sugar', label_i18n: { vi: 'Ít đường (30%)' }, extra_price: 0 },
          ],
        },
      ],
    }),
    /DUPLICATE_OPTION/
  );

  // 5. Selecting two distinct choices in the SAME required group still throws MULTIPLE_OPTIONS
  await assert.rejects(
    quoteOrderPricing({
      shop_id: shopId,
      itemMapOverride: itemMap,
      themeConfigOverride: null,
      items: [
        {
          item_id: item.id,
          name_vi: item.name_i18n.vi,
          quantity: 1,
          unit_price: item.price,
          extra_price: 0,
          selected_choices: [
            { id: 'it', group_id: 'sugar', label_i18n: { vi: 'Ít đường (30%)' }, extra_price: 0 },
            { id: 'vua', group_id: 'sugar', label_i18n: { vi: 'Vừa đường (70%)' }, extra_price: 0 },
          ],
        },
      ],
    }),
    /MULTIPLE_OPTIONS/
  );
});

test('Task #52: ItemDetailDrawer and ShowToStaffModal scope selections by group_id', () => {
  const drawerSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/storefront/ItemDetailDrawer.tsx'),
    'utf8'
  );
  const modalSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/storefront/ShowToStaffModal.tsx'),
    'utf8'
  );
  assert.match(drawerSrc, /group_id:\s*group\.id/);
  assert.match(drawerSrc, /isChoiceSelectedInGroup/);
  assert.match(modalSrc, /c\.group_id\s*\?\s*\{\s*group_id:\s*c\.group_id\s*\}/);
});

test('Task #53: POST /api/orders settle_table_bill rejects stale expected_total and expected_bill_version with HTTP 409', async () => {
  resetMposStoreForTests();
  setMposDbClientForTests(null);
  setSupabaseDbClientForTests(null);
  setOrderAuditDbClientForTests(null);

  const shopId = 'shop-demo-pho';
  const cashierId = '00000000-0000-4000-8000-000000000053';
  const membership: ShopMembership = {
    id: 'mem-53',
    shop_id: shopId,
    user_id: cashierId,
    role: 'cashier',
    permissions: ['orders.view', 'orders.create', 'payment.collect'],
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  setShopMembershipDbClientForTest({
    from(table: string) {
      const builder = {
        select() {
          return builder;
        },
        eq() {
          return builder;
        },
        order() {
          return builder;
        },
        async maybeSingle() {
          if (table === 'shops') {
            return {
              data: { id: shopId, owner_id: 'owner-other', is_published: true },
              error: null,
            };
          }
          if (table === 'shop_memberships') {
            return { data: membership, error: null };
          }
          return { data: null, error: null };
        },
        then(resolve: (val: { data: unknown; error: null }) => void) {
          if (table === 'shop_memberships') {
            resolve({ data: [membership], error: null });
            return;
          }
          resolve({ data: [], error: null });
        },
      };
      return builder;
    },
  } as unknown as Parameters<typeof setShopMembershipDbClientForTest>[0]);

  try {
    const order1 = await dbCreateOrder({
      shop_id: shopId,
      table_label: 'Bàn 53 QA',
      visitor_lang: 'vi',
      source: 'counter_pos',
      isStaffAuthorized: true,
      idempotency_key: 'ord-53-round-1',
      items: [
        {
          item_id: 'item-unit-test-pho',
          name_vi: 'Phở QA',
          quantity: 1,
          unit_price: 65000,
          extra_price: 0,
          selected_choices: [],
        },
      ],
    });

    const billV1 = await dbGetTableBill({
      shop_id: shopId,
      table_label: 'Bàn 53 QA',
    });
    assert.equal(billV1.total_amount, 65000);
    assert.equal(billV1.bill_version, 1);

    const order2 = await dbCreateOrder({
      shop_id: shopId,
      table_label: 'Bàn 53 QA',
      visitor_lang: 'vi',
      source: 'counter_pos',
      isStaffAuthorized: true,
      idempotency_key: 'ord-53-round-2',
      items: [
        {
          item_id: 'item-unit-test-pho',
          name_vi: 'Phở QA',
          quantity: 1,
          unit_price: 65000,
          extra_price: 0,
          selected_choices: [],
        },
      ],
    });

    const token = issueSessionToken({
      id: cashierId,
      email: 'cashier53@example.test',
      role: 'cashier',
    });

    // Stale bill_version=1 & expected_total=65000 must return HTTP 409 and NOT mark any order paid
    const staleRes = await postOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
        },
        body: JSON.stringify({
          action: 'settle_table_bill',
          shop_id: shopId,
          table_label: 'Bàn 53 QA',
          payment_method: 'cash',
          expected_total: 65000,
          expected_bill_version: 1,
          payment_idempotency_key: 'pay-stale-53',
        }),
      })
    );
    assert.equal(staleRes.status, 409);
    const staleJson = (await staleRes.json()) as { code?: string };
    assert.equal(staleJson.code, 'CONCURRENT_ORDER_UPDATE');

    assert.equal((await dbGetOrderById(order1.id))?.payment_status, 'unpaid');
    assert.equal((await dbGetOrderById(order2.id))?.payment_status, 'unpaid');

    // Stale expected_total even with updated bill_version=2 must also return HTTP 409 PRICE_CHANGED
    const staleTotalRes = await postOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
        },
        body: JSON.stringify({
          action: 'settle_table_bill',
          shop_id: shopId,
          table_label: 'Bàn 53 QA',
          payment_method: 'cash',
          expected_total: 65000,
          expected_bill_version: 2,
          payment_idempotency_key: 'pay-stale-total-53',
        }),
      })
    );
    assert.equal(staleTotalRes.status, 409);
    assert.equal(
      ((await staleTotalRes.json()) as { code?: string }).code,
      'PRICE_CHANGED'
    );

    // Settling with refreshed expected_total=130000 and expected_bill_version=2 succeeds
    const okRes = await postOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
        },
        body: JSON.stringify({
          action: 'settle_table_bill',
          shop_id: shopId,
          table_label: 'Bàn 53 QA',
          payment_method: 'cash',
          expected_total: 130000,
          expected_bill_version: 2,
          payment_idempotency_key: 'pay-fresh-53',
        }),
      })
    );
    assert.equal(okRes.status, 200);
    const okJson = (await okRes.json()) as { tableBill: { total_amount: number; order_ids: string[] } };
    assert.equal(okJson.tableBill.total_amount, 130000);
    assert.equal(okJson.tableBill.order_ids.length, 2);
    assert.equal((await dbGetOrderById(order1.id))?.payment_status, 'paid');
    assert.equal((await dbGetOrderById(order2.id))?.payment_status, 'paid');

    // Direct dbSettleTableBill rejects invalid expected_total
    await assert.rejects(
      dbSettleTableBill({
        shop_id: shopId,
        table_label: 'Bàn 53 QA',
        payment_method: 'cash',
        expected_total: -1,
      }),
      /INVALID_EXPECTED_TOTAL/
    );
  } finally {
    setShopMembershipDbClientForTest(null);
    resetMposStoreForTests();
  }
});

test('newly required option prevents stale cart quote until the customer chooses it', async () => {
  const shopId = 'shop-required-option-qa';
  const item = createDuplicateChoiceIdMilkTeaItem(shopId);
  const baseLine = {
    item_id: item.id,
    name_vi: item.name_i18n.vi,
    quantity: 1,
    unit_price: item.price,
    extra_price: 0,
    selected_choices: [
      { id: 'it', group_id: 'sugar', label_i18n: { vi: 'Ít đường (30%)' }, extra_price: 0 },
    ],
  };
  const quote = (line: typeof baseLine) => quoteOrderPricing({
    shop_id: shopId, itemMapOverride: new Map([[item.id, item]]), themeConfigOverride: null, items: [line],
  });
  await assert.rejects(quote(baseLine), /REQUIRED_OPTION/);
  const updated = await quote({ ...baseLine, selected_choices: [
    ...baseLine.selected_choices,
    { id: 'it', group_id: 'ice', label_i18n: { vi: 'Ít đá (30%)' }, extra_price: 0 },
  ] });
  assert.equal(updated.total_amount, 36000);
  assert.equal(updated.items[0].selected_choices.length, 2);
});
