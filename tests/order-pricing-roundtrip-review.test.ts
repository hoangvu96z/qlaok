import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import {
  GET as getOrdersRoute,
  PATCH as patchOrdersRoute,
  POST as postOrdersRoute,
} from '@/app/api/orders/route';
import {
  setOrderAuditDbClientForTests,
  setSupabaseDbClientForTests,
} from '@/lib/db';
import { getGuestOrderIdempotencyKey } from '@/lib/guest-order-idempotency';
import {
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

function createPgliteSupabaseClient(db: PGlite) {
  class PgQueryBuilder {
    private table: string;
    private columns = '*';
    private eqFilters: Array<[string, unknown]> = [];
    private neqFilters: Array<[string, unknown]> = [];
    private likeFilters: Array<[string, string]> = [];
    private singleMode: 'none' | 'maybe' | 'single' = 'none';
    private insertPayload: Record<string, unknown> | null = null;
    private updatePayload: Record<string, unknown> | null = null;
    private limitCount: number | null = null;
    private orderSpec: { col: string; ascending: boolean } | null = null;

    constructor(table: string) {
      this.table = table;
    }

    select(columns = '*') {
      this.columns = columns;
      return this;
    }

    eq(column: string, value: unknown) {
      this.eqFilters.push([column, value]);
      return this;
    }

    neq(column: string, value: unknown) {
      this.neqFilters.push([column, value]);
      return this;
    }

    like(column: string, pattern: string) {
      this.likeFilters.push([column, pattern]);
      return this;
    }

    order(col: string, opts?: { ascending?: boolean }) {
      this.orderSpec = { col, ascending: opts?.ascending !== false };
      return this;
    }

    limit(count: number) {
      this.limitCount = count;
      return this;
    }

    maybeSingle() {
      this.singleMode = 'maybe';
      return this;
    }

    single() {
      this.singleMode = 'single';
      return this;
    }

    insert(payload: Record<string, unknown>) {
      this.insertPayload = payload;
      return this;
    }

    update(payload: Record<string, unknown>) {
      this.updatePayload = payload;
      return this;
    }

    async execute() {
      const ident = (value: string) => {
        assert.match(value, /^[a-z_][a-z0-9_]*$/i);
        return `"${value}"`;
      };
      const params: unknown[] = [];
      const buildWhere = () => {
        const clauses: string[] = [];
        for (const [col, val] of this.eqFilters) {
          params.push(val);
          clauses.push(`${ident(col)} = $${params.length}`);
        }
        for (const [col, val] of this.neqFilters) {
          params.push(val);
          clauses.push(`${ident(col)} <> $${params.length}`);
        }
        for (const [col, pattern] of this.likeFilters) {
          params.push(pattern);
          clauses.push(`${ident(col)} LIKE $${params.length}`);
        }
        return clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : '';
      };

      try {
        if (this.insertPayload) {
          const keys = Object.keys(this.insertPayload);
          const cols = keys.map(ident).join(', ');
          const vals = keys.map((k) => {
            const v = this.insertPayload![k];
            params.push(
              typeof v === 'object' && v !== null ? JSON.stringify(v) : v
            );
            return `$${params.length}`;
          });
          const { rows } = await db.query(
            `INSERT INTO ${ident(this.table)} (${cols}) VALUES (${vals.join(', ')}) RETURNING *`,
            params
          );
          return {
            data: this.singleMode !== 'none' ? (rows[0] ?? null) : rows,
            error: null,
          };
        }

        if (this.updatePayload) {
          const keys = Object.keys(this.updatePayload);
          const setClauses = keys.map((k) => {
            const v = this.updatePayload![k];
            params.push(
              typeof v === 'object' && v !== null ? JSON.stringify(v) : v
            );
            return `${ident(k)} = $${params.length}`;
          });
          const whereSql = buildWhere();
          const { rows } = await db.query(
            `UPDATE ${ident(this.table)} SET ${setClauses.join(', ')}${whereSql} RETURNING *`,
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
        const orderSql = this.orderSpec
          ? ` ORDER BY ${ident(this.orderSpec.col)} ${this.orderSpec.ascending ? 'ASC' : 'DESC'}`
          : '';
        const limitSql =
          typeof this.limitCount === 'number'
            ? ` LIMIT ${Math.max(0, Math.floor(this.limitCount))}`
            : '';
        const { rows } = await db.query(
          `SELECT ${selectCols} FROM ${ident(this.table)}${whereSql}${orderSql}${limitSql}`,
          params
        );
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

    then(
      resolve: (result: unknown) => unknown,
      reject: (err: unknown) => unknown
    ) {
      return this.execute().then(resolve, reject);
    }
  }

  return {
    from: (table: string) => new PgQueryBuilder(table),
    rpc: async (name: string, args: Record<string, unknown>) => {
      try {
        assert.match(name, /^[a-z0-9_]+$/i);
        const keys = Object.keys(args);
        const paramList = keys
          .map((k, idx) => `${k} := $${idx + 1}::${k === 'p_order_id' ? 'text' : 'jsonb'}`)
          .join(', ');
        const values = keys.map((k) =>
          k === 'p_order_id' ? args[k] : JSON.stringify(args[k])
        );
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

async function setupOrderPricingRoundtripFixture() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qlaok-pricing-roundtrip-'));
  const db = new PGlite({ extensions: { uuid_ossp } });
  const pgClient = createPgliteSupabaseClient(db);

  const ownerId = '00000000-0000-4000-8000-000000000701';
  const shopId = 'shop-pricing-roundtrip';
  const categoryId = 'cat-pricing-roundtrip';
  const itemId = 'item-pricing-35k';
  const optionGroupId = 'topping';
  const optionChoiceId = 'opt-topping-1k';

  setMposStoreFileForTests(path.join(tmpDir, 'mpos-store.json'));
  setOrderAuditLogFileForTests(path.join(tmpDir, 'order-audit.log.jsonl'));
  resetMposStoreForTests();

  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;
  `);
  for (const file of fs
    .readdirSync('supabase/migrations')
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    await db.exec(fs.readFileSync(path.join('supabase/migrations', file), 'utf8'));
  }

  await db.query(
    `INSERT INTO profiles (id, email) VALUES ($1, $2)`,
    [ownerId, 'owner-pricing@example.test']
  );
  await db.query(
    `INSERT INTO shops (id, owner_id, slug, name, is_published) VALUES ($1, $2, $3, $4, $5)`,
    [shopId, ownerId, 'shop-pricing-roundtrip', 'Pricing Roundtrip Shop', true]
  );
  await db.query(
    `INSERT INTO categories (id, shop_id, name_i18n) VALUES ($1, $2, $3::jsonb)`,
    [categoryId, shopId, JSON.stringify({ vi: 'Đồ uống' })]
  );

  const optionGroups = [
    {
      id: optionGroupId,
      name_i18n: { vi: 'Topping', en: 'Topping' },
      required: false,
      choices: [
        {
          id: optionChoiceId,
          label_vi: 'Thêm trân châu',
          label_i18n: { vi: 'Thêm trân châu', en: 'Extra pearls' },
          extra_price: 1000,
        },
      ],
    },
  ];

  await db.query(
    `INSERT INTO items (id, shop_id, category_id, name_i18n, price, stock_quantity, is_available, options_json)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8::jsonb)`,
    [
      itemId,
      shopId,
      categoryId,
      JSON.stringify({ vi: 'Trà sữa truyền thống', en: 'Classic Milk Tea' }),
      35000,
      20,
      true,
      JSON.stringify(optionGroups),
    ]
  );

  setMposDbClientForTests(pgClient, true);
  setSupabaseDbClientForTests(pgClient);
  setOrderAuditDbClientForTests(pgClient);
  setShopMembershipDbClientForTest(
    pgClient as unknown as Parameters<typeof setShopMembershipDbClientForTest>[0]
  );
  setShopTablesDbClientForTests(
    pgClient as unknown as Parameters<typeof setShopTablesDbClientForTests>[0]
  );

  return {
    db,
    ownerId,
    shopId,
    itemId,
    optionGroupId,
    optionChoiceId,
    cleanup: async () => {
      setShopTablesDbClientForTests(null);
      setShopMembershipDbClientForTest(null);
      setOrderAuditDbClientForTests(null);
      setSupabaseDbClientForTests(null);
      setMposDbClientForTests(null);
      setOrderAuditLogFileForTests(null);
      setMposStoreFileForTests(null);
      await db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('POST /api/orders -> PGlite -> GET /api/orders enforces server-authoritative pricing (35,000 + 1,000 option x 2 = 72,000) and ignores forged client prices', async () => {
  const fixture = await setupOrderPricingRoundtripFixture();
  const { db, ownerId, shopId, itemId, optionGroupId, optionChoiceId } = fixture;

  try {

    const ownerToken = issueSessionToken({
      id: ownerId,
      email: 'owner-pricing@example.test',
      role: 'owner',
    });

    // 1. Authenticated counter_pos order with forged client unit_price & extra_price
    const posRes = await postOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(ownerToken)}`,
        },
        body: JSON.stringify({
          shop_id: shopId,
          source: 'counter_pos',
          table_label: 'Mang về',
          payment_method: 'cash',
          idempotency_key: 'pos-web:pricing-roundtrip-qty2',
          items: [
            {
              item_id: itemId,
              name_vi: 'Trà sữa truyền thống',
              quantity: 2,
              unit_price: 1,
              extra_price: 999999,
              selected_choices: [
                {
                  id: optionChoiceId,
                  group_id: optionGroupId,
                  label_vi: 'Thêm trân châu',
                  extra_price: 0,
                },
              ],
            },
          ],
        }),
      })
    );
    assert.equal(posRes.status, 201);
    const posJson = (await posRes.json()) as { order: ShopOrder };
    const createdOrder = posJson.order;

    assert.equal(createdOrder.subtotal_amount, 72000);
    assert.equal(createdOrder.discount_amount, 0);
    assert.equal(createdOrder.total_amount, 72000);
    assert.equal(createdOrder.items.length, 1);
    assert.equal(createdOrder.items[0].quantity, 2);
    assert.equal(createdOrder.items[0].unit_price, 35000);
    assert.equal(createdOrder.items[0].extra_price, 1000);
    assert.equal(
      createdOrder.items[0].unit_price + createdOrder.items[0].extra_price,
      36000
    );
    assert.equal(createdOrder.items[0].selected_choices.length, 1);
    assert.equal(createdOrder.items[0].selected_choices[0].id, optionChoiceId);
    assert.equal(createdOrder.items[0].selected_choices[0].extra_price, 1000);

    // Verify PGlite persisted row directly
    const persisted = await db.query<{
      subtotal_amount: number;
      discount_amount: number;
      total_amount: number;
      items: ShopOrder['items'];
    }>(
      'SELECT subtotal_amount, discount_amount, total_amount, items FROM orders WHERE id = $1',
      [createdOrder.id]
    );
    assert.equal(persisted.rows.length, 1);
    assert.equal(Number(persisted.rows[0].subtotal_amount), 72000);
    assert.equal(Number(persisted.rows[0].discount_amount), 0);
    assert.equal(Number(persisted.rows[0].total_amount), 72000);
    assert.equal(persisted.rows[0].items[0].quantity, 2);
    assert.equal(persisted.rows[0].items[0].unit_price, 35000);
    assert.equal(persisted.rows[0].items[0].extra_price, 1000);
    assert.equal(persisted.rows[0].items[0].selected_choices[0].id, optionChoiceId);

    // Read back through real GET /api/orders?orderId=...
    const getPosRes = await getOrdersRoute(
      new Request(
        `http://localhost/api/orders?orderId=${encodeURIComponent(createdOrder.id)}`,
        {
          method: 'GET',
          headers: {
            cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(ownerToken)}`,
          },
        }
      )
    );
    assert.equal(getPosRes.status, 200);
    const getPosJson = (await getPosRes.json()) as { order: ShopOrder };
    assert.equal(getPosJson.order.id, createdOrder.id);
    assert.equal(getPosJson.order.subtotal_amount, 72000);
    assert.equal(getPosJson.order.discount_amount, 0);
    assert.equal(getPosJson.order.total_amount, 72000);
    assert.equal(getPosJson.order.items.length, 1);
    assert.equal(getPosJson.order.items[0].quantity, 2);
    assert.equal(getPosJson.order.items[0].unit_price, 35000);
    assert.equal(getPosJson.order.items[0].extra_price, 1000);
    assert.equal(
      getPosJson.order.items[0].unit_price + getPosJson.order.items[0].extra_price,
      36000
    );
    assert.equal(getPosJson.order.items[0].selected_choices.length, 1);
    assert.equal(getPosJson.order.items[0].selected_choices[0].id, optionChoiceId);
    assert.equal(getPosJson.order.items[0].selected_choices[0].extra_price, 1000);

    // 2. Guest qr_table takeaway round-trip with forged client unit_price & x-tracking-token read-back
    const guestPayloadBase = {
      shop_id: shopId,
      source: 'qr_table' as const,
      table_label: 'Mang về',
      payment_method: 'cash' as const,
      expected_total: 72000,
      items: [
        {
          item_id: itemId,
          name_vi: 'Trà sữa truyền thống',
          quantity: 2,
          unit_price: 500,
          extra_price: 0,
          selected_choices: [
            {
              id: optionChoiceId,
              group_id: optionGroupId,
              label_vi: 'Thêm trân châu',
              extra_price: 0,
            },
          ],
        },
      ],
    };
    const guestIdempKey = await getGuestOrderIdempotencyKey(guestPayloadBase);
    const guestRes = await postOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...guestPayloadBase,
          idempotency_key: guestIdempKey,
        }),
      })
    );
    assert.equal(guestRes.status, 201);
    const guestJson = (await guestRes.json()) as { order: ShopOrder };
    const guestOrder = guestJson.order;
    assert.ok(guestOrder.tracking_token, 'guest order must return tracking_token');
    assert.equal(guestOrder.subtotal_amount, 72000);
    assert.equal(guestOrder.discount_amount, 0);
    assert.equal(guestOrder.total_amount, 72000);
    assert.equal(guestOrder.items[0].quantity, 2);
    assert.equal(guestOrder.items[0].unit_price, 35000);
    assert.equal(guestOrder.items[0].extra_price, 1000);
    assert.equal(guestOrder.items[0].selected_choices[0].id, optionChoiceId);

    const getGuestRes = await getOrdersRoute(
      new Request(
        `http://localhost/api/orders?orderId=${encodeURIComponent(guestOrder.id)}`,
        {
          method: 'GET',
          headers: {
            'x-tracking-token': guestOrder.tracking_token!,
          },
        }
      )
    );
    assert.equal(getGuestRes.status, 200);
    const getGuestJson = (await getGuestRes.json()) as { order: ShopOrder };
    assert.equal(getGuestJson.order.id, guestOrder.id);
    assert.equal(getGuestJson.order.subtotal_amount, 72000);
    assert.equal(getGuestJson.order.discount_amount, 0);
    assert.equal(getGuestJson.order.total_amount, 72000);
    assert.equal(getGuestJson.order.items.length, 1);
    assert.equal(getGuestJson.order.items[0].quantity, 2);
    assert.equal(getGuestJson.order.items[0].unit_price, 35000);
    assert.equal(getGuestJson.order.items[0].extra_price, 1000);
    assert.equal(
      getGuestJson.order.items[0].unit_price + getGuestJson.order.items[0].extra_price,
      36000
    );
    assert.equal(getGuestJson.order.items[0].selected_choices.length, 1);
    assert.equal(getGuestJson.order.items[0].selected_choices[0].id, optionChoiceId);
    assert.equal(getGuestJson.order.items[0].selected_choices[0].extra_price, 1000);
  } finally {
    await fixture.cleanup();
  }
});

test('GET /api/orders?orderId=... enforces x-tracking-token boundary and sanitizes guest order response', async () => {
  const fixture = await setupOrderPricingRoundtripFixture();
  const { shopId, itemId, optionGroupId, optionChoiceId } = fixture;

  try {
    const createGuestOrder = async (quantity: number, expectedTotal: number, note: string) => {
      const payloadBase = {
        shop_id: shopId,
        source: 'qr_table' as const,
        table_label: 'Mang về',
        payment_method: 'cash' as const,
        expected_total: expectedTotal,
        customer_note: note,
        items: [
          {
            item_id: itemId,
            name_vi: 'Trà sữa truyền thống',
            quantity,
            unit_price: 35000,
            extra_price: 1000,
            selected_choices: [
              {
                id: optionChoiceId,
                group_id: optionGroupId,
                label_vi: 'Thêm trân châu',
                extra_price: 1000,
              },
            ],
          },
        ],
      };
      const idempotencyKey = await getGuestOrderIdempotencyKey(payloadBase);
      const res = await postOrdersRoute(
        new Request('http://localhost/api/orders', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ...payloadBase,
            idempotency_key: idempotencyKey,
          }),
        })
      );
      assert.equal(res.status, 201);
      const json = (await res.json()) as { order: ShopOrder };
      assert.ok(json.order.tracking_token, 'guest POST must return tracking_token');
      return json.order;
    };

    const primaryOrder = await createGuestOrder(2, 72000, 'Tracking boundary primary order');
    const secondaryOrder = await createGuestOrder(1, 36000, 'Tracking boundary secondary order');
    assert.notEqual(secondaryOrder.id, primaryOrder.id);
    assert.notEqual(secondaryOrder.tracking_token, primaryOrder.tracking_token);

    const primaryOrderUrl = `http://localhost/api/orders?orderId=${encodeURIComponent(primaryOrder.id)}`;

    // 1. Missing x-tracking-token -> HTTP 403
    const missingTokenRes = await getOrdersRoute(
      new Request(primaryOrderUrl, { method: 'GET' })
    );
    assert.equal(missingTokenRes.status, 403);

    // 2. Incorrect x-tracking-token (short and same-length) -> HTTP 403
    const wrongLengthRes = await getOrdersRoute(
      new Request(primaryOrderUrl, {
        method: 'GET',
        headers: { 'x-tracking-token': 'invalid-token' },
      })
    );
    assert.equal(wrongLengthRes.status, 403);

    const tokenToMutate = primaryOrder.tracking_token!;
    const sameLengthWrongToken =
      (tokenToMutate[0] === 'a' ? 'b' : 'a') + tokenToMutate.slice(1);
    const sameLengthWrongRes = await getOrdersRoute(
      new Request(primaryOrderUrl, {
        method: 'GET',
        headers: { 'x-tracking-token': sameLengthWrongToken },
      })
    );
    assert.equal(sameLengthWrongRes.status, 403);

    // 3. Another order's valid tracking token cannot read primaryOrder -> HTTP 403
    const crossOrderRes = await getOrdersRoute(
      new Request(primaryOrderUrl, {
        method: 'GET',
        headers: { 'x-tracking-token': secondaryOrder.tracking_token! },
      })
    );
    assert.equal(crossOrderRes.status, 403);

    // 4. Matching token returns HTTP 200 with public fields and omits sensitive fields
    const validRes = await getOrdersRoute(
      new Request(primaryOrderUrl, {
        method: 'GET',
        headers: { 'x-tracking-token': primaryOrder.tracking_token! },
      })
    );
    assert.equal(validRes.status, 200);
    const validJson = (await validRes.json()) as {
      order: Record<string, unknown> & Partial<ShopOrder>;
    };
    const publicOrder = validJson.order;

    assert.equal(publicOrder.id, primaryOrder.id);
    assert.equal(publicOrder.shop_id, shopId);
    assert.equal(publicOrder.order_code, primaryOrder.order_code);
    assert.equal(publicOrder.source, 'qr_table');
    assert.equal(publicOrder.table_label, 'Mang về');
    assert.equal(publicOrder.status, 'new');
    assert.equal(publicOrder.payment_status, 'unpaid');
    assert.equal(publicOrder.subtotal_amount, 72000);
    assert.equal(publicOrder.discount_amount, 0);
    assert.equal(publicOrder.total_amount, 72000);
    assert.equal(publicOrder.customer_note, 'Tracking boundary primary order');
    assert.equal(publicOrder.items?.length, 1);
    assert.equal(publicOrder.items?.[0].quantity, 2);

    const forbiddenKeys = [
      'tracking_token',
      'idempotency_key',
      'payment_idempotency_key',
      'paid_by',
      'refunded_by',
    ] as const;
    for (const key of forbiddenKeys) {
      assert.equal(
        Object.hasOwn(publicOrder, key),
        false,
        `GET /api/orders public view must omit ${key}`
      );
      assert.equal(publicOrder[key], undefined);
    }
  } finally {
    await fixture.cleanup();
  }
});

test('PATCH /api/orders reprices guest edits and rejects stale totals without changing order or stock', async () => {
  const fixture = await setupOrderPricingRoundtripFixture();
  const { db, shopId, itemId, optionGroupId, optionChoiceId } = fixture;

  try {
    const createPayload = {
      shop_id: shopId,
      source: 'qr_table' as const,
      table_label: 'Mang về',
      payment_method: 'cash' as const,
      expected_total: 72000,
      items: [
        {
          item_id: itemId,
          name_vi: 'Trà sữa truyền thống',
          quantity: 2,
          unit_price: 35000,
          extra_price: 1000,
          selected_choices: [
            {
              id: optionChoiceId,
              group_id: optionGroupId,
              label_vi: 'Thêm trân châu',
              extra_price: 1000,
            },
          ],
        },
      ],
    };
    const idempotencyKey = await getGuestOrderIdempotencyKey(createPayload);
    const createRes = await postOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...createPayload, idempotency_key: idempotencyKey }),
      })
    );
    assert.equal(createRes.status, 201);
    const created = (await createRes.json() as { order: ShopOrder }).order;
    assert.ok(created.tracking_token);

    const inventory = async () => {
      const result = await db.query<{
        stock_quantity: number | null;
        sold_count: number;
      }>('SELECT stock_quantity, sold_count FROM items WHERE id = $1', [itemId]);
      return {
        stock: result.rows[0].stock_quantity,
        sold: Number(result.rows[0].sold_count),
      };
    };
    const orderState = async () => {
      const result = await db.query<{
        items: ShopOrder['items'];
        total_amount: number;
        bill_version: number;
      }>(
        'SELECT items, total_amount, bill_version FROM orders WHERE id = $1',
        [created.id]
      );
      return {
        ...result.rows[0],
        total_amount: Number(result.rows[0].total_amount),
        bill_version: Number(result.rows[0].bill_version),
      };
    };
    const editAuditCount = async () => {
      const result = await db.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM order_audit_logs
         WHERE order_id = $1 AND action = 'customer_edit_order'`,
        [created.id]
      );
      return Number(result.rows[0].count);
    };

    const initialOrderState = await orderState();
    const initialInventory = await inventory();
    assert.equal(initialOrderState.total_amount, 72000);
    assert.equal(initialInventory.stock, 18);
    assert.equal(initialInventory.sold, 2);

    const editedItems = [
      {
        item_id: itemId,
        name_vi: 'Trà sữa truyền thống',
        quantity: 3,
        unit_price: 1,
        extra_price: 0,
        selected_choices: [
          {
            id: optionChoiceId,
            group_id: optionGroupId,
            label_vi: 'Thêm trân châu',
            extra_price: 0,
          },
        ],
      },
    ];
    const patch = async (
      expectedTotal: number,
      itemsToEdit: typeof editedItems = editedItems
    ) =>
      patchOrdersRoute(
        new Request('http://localhost/api/orders', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            order_id: created.id,
            tracking_token: created.tracking_token,
            expected_total: expectedTotal,
            customer_note: 'Changed from guest tracker',
            items: itemsToEdit,
          }),
        })
      );

    const stalePriceRes = await patch(72000);
    assert.equal(stalePriceRes.status, 409);
    assert.equal((await stalePriceRes.json()).code, 'PRICE_CHANGED');
    assert.deepEqual(await orderState(), initialOrderState);
    assert.deepEqual(await inventory(), initialInventory);
    assert.equal(await editAuditCount(), 0);

    const oversellRes = await patch(756000, [
      { ...editedItems[0], quantity: 21 },
    ]);
    assert.equal(oversellRes.status, 400);
    assert.equal((await oversellRes.json()).code, 'INSUFFICIENT_STOCK');
    assert.deepEqual(await orderState(), initialOrderState);
    assert.deepEqual(await inventory(), initialInventory);
    assert.equal(await editAuditCount(), 0);

    const editRes = await patch(108000);
    assert.equal(
      editRes.status,
      200,
      `guest edit response: ${JSON.stringify(await editRes.clone().json())}`
    );
    const edited = (await editRes.json() as { order: ShopOrder }).order;
    assert.equal(edited.status, 'new');
    assert.equal(edited.payment_status, 'unpaid');
    assert.equal(edited.total_amount, 108000);
    assert.equal(edited.items[0].quantity, 3);
    assert.equal(edited.items[0].unit_price, 35000);
    assert.equal(edited.items[0].extra_price, 1000);
    assert.deepEqual(await inventory(), { stock: 17, sold: 3 });
    assert.equal((await orderState()).bill_version, initialOrderState.bill_version + 1);
    assert.equal(await editAuditCount(), 1);
  } finally {
    await fixture.cleanup();
  }
});

test('PATCH /api/orders enforces customer tracking token before canceling and restores stock once', async () => {
  const fixture = await setupOrderPricingRoundtripFixture();
  const { db, shopId, itemId, optionGroupId, optionChoiceId } = fixture;

  try {
    const payloadBase = {
      shop_id: shopId,
      source: 'qr_table' as const,
      table_label: 'Mang về',
      payment_method: 'cash' as const,
      expected_total: 72000,
      items: [
        {
          item_id: itemId,
          name_vi: 'Trà sữa truyền thống',
          quantity: 2,
          unit_price: 35000,
          extra_price: 1000,
          selected_choices: [
            {
              id: optionChoiceId,
              group_id: optionGroupId,
              label_vi: 'Thêm trân châu',
              extra_price: 1000,
            },
          ],
        },
      ],
    };
    const idempotencyKey = await getGuestOrderIdempotencyKey(payloadBase);
    const createRes = await postOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...payloadBase,
          idempotency_key: idempotencyKey,
        }),
      })
    );
    assert.equal(createRes.status, 201);
    const createJson = (await createRes.json()) as { order: ShopOrder };
    const order = createJson.order;
    assert.ok(order.tracking_token);

    const readItemInventory = async () => {
      const result = await db.query<{
        stock_quantity: number | null;
        sold_count: number;
      }>('SELECT stock_quantity, sold_count FROM items WHERE id = $1', [itemId]);
      assert.equal(result.rows.length, 1);
      return {
        stock: result.rows[0].stock_quantity,
        sold: Number(result.rows[0].sold_count),
      };
    };
    const readOrderState = async () => {
      const result = await db.query<{
        status: string;
        payment_status: string;
        total_amount: number;
      }>(
        'SELECT status, payment_status, total_amount FROM orders WHERE id = $1',
        [order.id]
      );
      assert.equal(result.rows.length, 1);
      return {
        ...result.rows[0],
        total_amount: Number(result.rows[0].total_amount),
      };
    };
    const readCustomerCancelAudit = async () => {
      const result = await db.query<{
        actor_role: string;
        action: string;
      }>(
        `SELECT actor_role, action FROM order_audit_logs
         WHERE order_id = $1 AND action = 'customer_cancel_order'`,
        [order.id]
      );
      return result.rows;
    };

    const inventoryAfterCreate = await readItemInventory();
    assert.equal(inventoryAfterCreate.stock, 18);
    assert.equal(inventoryAfterCreate.sold, 2);
    const auditBeforeCancel = await readCustomerCancelAudit();
    assert.equal(auditBeforeCancel.length, 0);

    const orderUrl = 'http://localhost/api/orders';
    const wrongTokenRes = await patchOrdersRoute(
      new Request(orderUrl, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          orderId: order.id,
          trackingToken: 'wrong-tracking-token',
          status: 'cancelled',
        }),
      })
    );
    assert.equal(wrongTokenRes.status, 403);
    assert.equal((await wrongTokenRes.json()).code, 'INVALID_TRACKING_TOKEN');
    assert.deepEqual(await readOrderState(), {
      status: 'new',
      payment_status: 'unpaid',
      total_amount: 72000,
    });
    assert.deepEqual(await readItemInventory(), inventoryAfterCreate);
    assert.equal((await readCustomerCancelAudit()).length, 0);

    const forbiddenMutationRes = await patchOrdersRoute(
      new Request(orderUrl, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          orderId: order.id,
          trackingToken: order.tracking_token,
          status: 'completed',
          payment_status: 'paid',
          discount_amount: 10000,
        }),
      })
    );
    assert.equal(forbiddenMutationRes.status, 403);
    assert.equal(
      (await forbiddenMutationRes.json()).code,
      'CUSTOMER_ACTION_FORBIDDEN'
    );
    assert.deepEqual(await readOrderState(), {
      status: 'new',
      payment_status: 'unpaid',
      total_amount: 72000,
    });
    assert.deepEqual(await readItemInventory(), inventoryAfterCreate);
    assert.equal((await readCustomerCancelAudit()).length, 0);

    const cancelRequest = () => new Request(orderUrl, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          orderId: order.id,
          trackingToken: order.tracking_token,
          status: 'cancelled',
        }),
      });
    const [cancelRes, overlappingCancelRes] = await Promise.all([
      patchOrdersRoute(cancelRequest()),
      patchOrdersRoute(cancelRequest()),
    ]);
    assert.equal(
      cancelRes.status,
      200,
      `customer cancel response: ${JSON.stringify(await cancelRes.clone().json())}`
    );
    const cancelJson = (await cancelRes.json()) as { order: ShopOrder };
    assert.equal(overlappingCancelRes.status, 200,
      `overlapping cancel response: ${JSON.stringify(await overlappingCancelRes.clone().json())}`);
    const overlapJson = (await overlappingCancelRes.json()) as { order: ShopOrder };
    assert.equal(overlapJson.order.id, cancelJson.order.id);
    assert.equal(overlapJson.order.status, 'cancelled');
    assert.equal(overlapJson.order.payment_status, 'unpaid');
    assert.equal(cancelJson.order.status, 'cancelled');
    assert.equal(cancelJson.order.payment_status, 'unpaid');
    assert.equal((await readItemInventory()).stock, 20);
    assert.equal((await readItemInventory()).sold, 0);
    const auditAfterCancel = await readCustomerCancelAudit();
    assert.equal(auditAfterCancel.length, 1);
    assert.equal(auditAfterCancel[0].actor_role, 'customer');

    const retryRes = await patchOrdersRoute(
      new Request(orderUrl, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          orderId: order.id,
          trackingToken: order.tracking_token,
          status: 'cancelled',
        }),
      })
    );
    assert.equal(retryRes.status, 200);
    const retryJson = (await retryRes.json()) as { order: ShopOrder };
    assert.equal(retryJson.order.id, order.id);
    assert.equal(retryJson.order.status, 'cancelled');
    assert.equal(retryJson.order.payment_status, 'unpaid');
    assert.equal(retryJson.order.total_amount, cancelJson.order.total_amount);
    assert.equal(retryJson.order.bill_version, cancelJson.order.bill_version);

    const mutateCancelledRes = await patchOrdersRoute(
      new Request(orderUrl, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          orderId: order.id,
          trackingToken: order.tracking_token,
          status: 'cancelled',
          customer_note: 'should not mutate cancelled order',
        }),
      })
    );
    assert.equal(mutateCancelledRes.status, 409);
    assert.equal(
      (await mutateCancelledRes.json()).code,
      'ORDER_ALREADY_ACCEPTED'
    );

    assert.deepEqual(await readOrderState(), {
      status: 'cancelled',
      payment_status: 'unpaid',
      total_amount: 72000,
    });
    assert.equal((await readItemInventory()).stock, 20);
    assert.equal((await readItemInventory()).sold, 0);
    assert.equal((await readCustomerCancelAudit()).length, 1);
  } finally {
    await fixture.cleanup();
  }
});

test('POST /api/orders guest qr_table idempotency replay ignores visitor_lang and stock depletion, and rejects payload mismatch', async () => {
  const fixture = await setupOrderPricingRoundtripFixture();
  const { db, shopId, itemId, optionGroupId, optionChoiceId } = fixture;

  try {
    const guestPayloadBase = {
      shop_id: shopId,
      source: 'qr_table' as const,
      table_label: 'Mang về',
      payment_method: 'cash' as const,
      expected_total: 72000,
      visitor_lang: 'vi' as const,
      items: [
        {
          item_id: itemId,
          name_vi: 'Trà sữa truyền thống',
          quantity: 2,
          unit_price: 35000,
          extra_price: 1000,
          selected_choices: [
            {
              id: optionChoiceId,
              group_id: optionGroupId,
              label_vi: 'Thêm trân châu',
              extra_price: 1000,
            },
          ],
        },
      ],
    };

    const readOrderCount = async () => {
      const result = await db.query<{ count: number }>(
        'SELECT COUNT(*)::int AS count FROM orders WHERE shop_id = $1',
        [shopId]
      );
      return Number(result.rows[0].count);
    };

    const readItemState = async () => {
      const result = await db.query<{
        stock_quantity: number | null;
        sold_count: number;
        is_available: boolean;
      }>(
        'SELECT stock_quantity, sold_count, is_available FROM items WHERE id = $1',
        [itemId]
      );
      assert.equal(result.rows.length, 1);
      return {
        stock: result.rows[0].stock_quantity,
        sold: Number(result.rows[0].sold_count),
        isAvailable: result.rows[0].is_available,
      };
    };

    const readCreateOrderAuditCount = async () => {
      const result = await db.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM order_audit_logs
         WHERE shop_id = $1 AND action = 'create_order'`,
        [shopId]
      );
      return Number(result.rows[0].count);
    };

    const idempotencyKey = await getGuestOrderIdempotencyKey(guestPayloadBase);
    const createRes = await postOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...guestPayloadBase,
          idempotency_key: idempotencyKey,
        }),
      })
    );
    assert.equal(createRes.status, 201);
    const createJson = (await createRes.json()) as { order: ShopOrder };
    const createdOrder = createJson.order;
    assert.ok(createdOrder.id);
    assert.ok(createdOrder.tracking_token);
    assert.equal(createdOrder.total_amount, 72000);
    assert.equal(await readOrderCount(), 1);
    assert.deepEqual(await readItemState(), {
      stock: 18,
      sold: 2,
      isAvailable: true,
    });
    assert.equal(await readCreateOrderAuditCount(), 1);

    // Make remaining item stock unavailable before replaying the same intent.
    await db.query(
      'UPDATE items SET stock_quantity = 0, is_available = false WHERE id = $1',
      [itemId]
    );

    const replayRes = await postOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...guestPayloadBase,
          visitor_lang: 'en',
          idempotency_key: idempotencyKey,
        }),
      })
    );
    assert.equal(replayRes.status, 201);
    const replayJson = (await replayRes.json()) as { order: ShopOrder };
    assert.equal(replayJson.order.id, createdOrder.id);
    assert.equal(replayJson.order.tracking_token, createdOrder.tracking_token);
    assert.equal(await readOrderCount(), 1);
    assert.deepEqual(await readItemState(), {
      stock: 0,
      sold: 2,
      isAvailable: false,
    });
    assert.equal(await readCreateOrderAuditCount(), 1);

    // Reusing the same idempotency_key with a changed quantity/expected_total must fail with 409.
    const mismatchRes = await postOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...guestPayloadBase,
          expected_total: 108000,
          items: [
            {
              ...guestPayloadBase.items[0],
              quantity: 3,
            },
          ],
          idempotency_key: idempotencyKey,
        }),
      })
    );
    assert.equal(mismatchRes.status, 409);
    const mismatchJson = (await mismatchRes.json()) as { code?: string };
    assert.equal(mismatchJson.code, 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH');
    assert.equal(await readOrderCount(), 1);
    assert.deepEqual(await readItemState(), {
      stock: 0,
      sold: 2,
      isAvailable: false,
    });
    assert.equal(await readCreateOrderAuditCount(), 1);
  } finally {
    await fixture.cleanup();
  }
});

test('POST /api/orders blocks unauthenticated public quote and guest qr_table orders for unpublished shop while allowing owner counter_pos', async () => {
  const fixture = await setupOrderPricingRoundtripFixture();
  const { db, ownerId, shopId, itemId, optionGroupId, optionChoiceId } = fixture;

  try {
    await db.query('UPDATE shops SET is_published = false WHERE id = $1', [
      shopId,
    ]);

    const readOrderCount = async () => {
      const result = await db.query<{ count: number }>(
        'SELECT COUNT(*)::int AS count FROM orders WHERE shop_id = $1',
        [shopId]
      );
      return Number(result.rows[0].count);
    };

    const readItemState = async () => {
      const result = await db.query<{
        stock_quantity: number | null;
        sold_count: number;
        is_available: boolean;
      }>(
        'SELECT stock_quantity, sold_count, is_available FROM items WHERE id = $1',
        [itemId]
      );
      assert.equal(result.rows.length, 1);
      return {
        stock: result.rows[0].stock_quantity,
        sold: Number(result.rows[0].sold_count),
        isAvailable: result.rows[0].is_available,
      };
    };

    const readCreateOrderAuditCount = async () => {
      const result = await db.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM order_audit_logs
         WHERE shop_id = $1 AND action = 'create_order'`,
        [shopId]
      );
      return Number(result.rows[0].count);
    };

    const requestItems = [
      {
        item_id: itemId,
        name_vi: 'Trà sữa truyền thống',
        quantity: 1,
        unit_price: 1,
        extra_price: 999999,
        selected_choices: [
          {
            id: optionChoiceId,
            group_id: optionGroupId,
            label_vi: 'Thêm trân châu',
            extra_price: 0,
          },
        ],
      },
    ];

    const clientIp = '198.51.100.77';

    // 1. Unauthenticated public quote request must return 404 SHOP_NOT_PUBLISHED
    const quoteRes = await postOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-real-ip': clientIp,
        },
        body: JSON.stringify({
          action: 'quote',
          shop_id: shopId,
          items: requestItems,
        }),
      })
    );
    assert.equal(quoteRes.status, 404);
    const quoteJson = (await quoteRes.json()) as { code?: string };
    assert.equal(quoteJson.code, 'SHOP_NOT_PUBLISHED');

    // 2. Unauthenticated guest qr_table order POST must return 404 SHOP_NOT_PUBLISHED
    const guestOrderRes = await postOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-real-ip': clientIp,
        },
        body: JSON.stringify({
          shop_id: shopId,
          source: 'qr_table',
          table_label: 'Mang về',
          payment_method: 'cash',
          expected_total: 36000,
          items: requestItems,
        }),
      })
    );
    assert.equal(guestOrderRes.status, 404);
    const guestOrderJson = (await guestOrderRes.json()) as { code?: string };
    assert.equal(guestOrderJson.code, 'SHOP_NOT_PUBLISHED');

    // 3. Verify no order exists and item stock/sold/audit state is unchanged
    assert.equal(await readOrderCount(), 0);
    assert.deepEqual(await readItemState(), {
      stock: 20,
      sold: 0,
      isAvailable: true,
    });
    assert.equal(await readCreateOrderAuditCount(), 0);

    // 4. Authenticated shop owner with orders.create may still create a counter_pos order (unpaid)
    const ownerToken = issueSessionToken({
      id: ownerId,
      email: 'owner-pricing@example.test',
      role: 'owner',
    });

    const ownerOrderRes = await postOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(ownerToken)}`,
        },
        body: JSON.stringify({
          shop_id: shopId,
          source: 'counter_pos',
          table_label: 'Mang về',
          payment_method: 'cash',
          payment_status: 'unpaid',
          idempotency_key: 'pos-web:unpublished-shop-owner-qty1',
          items: requestItems,
        }),
      })
    );
    assert.equal(ownerOrderRes.status, 201);
    const ownerOrderJson = (await ownerOrderRes.json()) as { order: ShopOrder };
    const createdOrder = ownerOrderJson.order;
    assert.equal(createdOrder.subtotal_amount, 36000);
    assert.equal(createdOrder.discount_amount, 0);
    assert.equal(createdOrder.total_amount, 36000);
    assert.equal(createdOrder.payment_status, 'unpaid');
    assert.equal(createdOrder.source, 'counter_pos');

    assert.equal(await readOrderCount(), 1);
    assert.deepEqual(await readItemState(), {
      stock: 19,
      sold: 1,
      isAvailable: true,
    });
    assert.equal(await readCreateOrderAuditCount(), 1);
  } finally {
    await fixture.cleanup();
  }
});

test('POST /api/orders ignores forged payment_status, markCompletedImmediately, and paid metadata on guest qr_table order', async () => {
  const fixture = await setupOrderPricingRoundtripFixture();
  const { db, shopId, itemId, optionGroupId, optionChoiceId } = fixture;

  try {
    const guestPayloadBase = {
      shop_id: shopId,
      source: 'qr_table' as const,
      table_label: 'Mang về',
      payment_method: 'cash' as const,
      expected_total: 36000,
      payment_status: 'paid' as const,
      markCompletedImmediately: true,
      payment_idempotency_key: 'forged-guest-pay-key-1',
      paid_by: 'forged-actor-id',
      paid_at: '2026-10-18T00:00:00.000Z',
      items: [
        {
          item_id: itemId,
          name_vi: 'Trà sữa truyền thống',
          quantity: 1,
          unit_price: 35000,
          extra_price: 1000,
          selected_choices: [
            {
              id: optionChoiceId,
              group_id: optionGroupId,
              label_vi: 'Thêm trân châu',
              extra_price: 1000,
            },
          ],
        },
      ],
    };

    const guestIdempKey = await getGuestOrderIdempotencyKey(guestPayloadBase);
    const res = await postOrdersRoute(
      new Request('http://localhost/api/orders', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-real-ip': '198.51.100.88',
        },
        body: JSON.stringify({
          ...guestPayloadBase,
          idempotency_key: guestIdempKey,
        }),
      })
    );
    assert.equal(res.status, 201);

    const { order: createdOrder } = (await res.json()) as { order: ShopOrder };
    assert.ok(createdOrder.id);
    assert.ok(createdOrder.tracking_token);
    assert.equal(createdOrder.status, 'new');
    assert.equal(createdOrder.payment_status, 'unpaid');
    assert.equal(createdOrder.subtotal_amount, 36000);
    assert.equal(createdOrder.discount_amount, 0);
    assert.equal(createdOrder.total_amount, 36000);
    assert.equal(createdOrder.payment_idempotency_key ?? null, null);
    assert.equal(createdOrder.paid_by ?? null, null);
    assert.equal(createdOrder.paid_at ?? null, null);

    const persisted = await db.query<{
      status: string;
      payment_status: string;
      subtotal_amount: number;
      discount_amount: number;
      total_amount: number;
      payment_idempotency_key: string | null;
      paid_by: string | null;
      paid_at: string | null;
    }>(
      `SELECT status, payment_status, subtotal_amount, discount_amount, total_amount,
              payment_idempotency_key, paid_by, paid_at
       FROM orders WHERE id = $1`,
      [createdOrder.id]
    );
    assert.equal(persisted.rows.length, 1);
    assert.equal(persisted.rows[0].status, 'new');
    assert.equal(persisted.rows[0].payment_status, 'unpaid');
    assert.equal(Number(persisted.rows[0].subtotal_amount), 36000);
    assert.equal(Number(persisted.rows[0].discount_amount), 0);
    assert.equal(Number(persisted.rows[0].total_amount), 36000);
    assert.equal(persisted.rows[0].payment_idempotency_key, null);
    assert.equal(persisted.rows[0].paid_by, null);
    assert.equal(persisted.rows[0].paid_at, null);

    const itemState = await db.query<{
      stock_quantity: number | null;
      sold_count: number;
      is_available: boolean;
    }>(
      'SELECT stock_quantity, sold_count, is_available FROM items WHERE id = $1',
      [itemId]
    );
    assert.equal(itemState.rows.length, 1);
    assert.equal(itemState.rows[0].stock_quantity, 19);
    assert.equal(Number(itemState.rows[0].sold_count), 1);
    assert.equal(itemState.rows[0].is_available, true);

    const auditRows = await db.query<{
      action: string;
      actor_user_id: string;
      actor_role: string;
      next_state: Record<string, unknown> | null;
    }>(
      `SELECT action, actor_user_id, actor_role, next_state
       FROM order_audit_logs
       WHERE shop_id = $1
       ORDER BY created_at ASC`,
      [shopId]
    );
    assert.equal(auditRows.rows.length, 1);
    assert.equal(auditRows.rows[0].action, 'create_order');
    assert.equal(auditRows.rows[0].actor_user_id, 'customer_qr');
    assert.equal(auditRows.rows[0].actor_role, 'customer');
    assert.deepEqual(auditRows.rows[0].next_state, {
      status: 'new',
      payment_status: 'unpaid',
      subtotal_amount: 36000,
      discount_amount: 0,
      total_amount: 36000,
      source: 'qr_table',
    });
  } finally {
    await fixture.cleanup();
  }
});
