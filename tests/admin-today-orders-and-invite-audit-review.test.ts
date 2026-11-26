import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import {
  ADMIN_TODAY_ORDER_COUNT_SEMANTICS,
  computeAdminTodayOrderMetrics,
  getAsiaHoChiMinhDateKey,
  getAsiaHoChiMinhDayBounds,
  resolveAdminOverviewTodayOrderCount,
} from '@/lib/admin-overview-metrics';
import { SUPER_ADMIN_EMAIL, SUPER_ADMIN_ID } from '@/lib/auth-session';
import {
  setOrderAuditDbClientForTests,
  setSupabaseDbClientForTests,
} from '@/lib/db';
import {
  dbGetPlatformTodayOrderMetrics,
  resetMposStoreForTests,
  setMposDbClientForTests,
} from '@/lib/mpos-store';
import {
  issueSessionToken,
  readAdminAuditLog,
  setAdminAuditLogFileForTests,
} from '@/lib/server-auth';
import { GET as adminAuditGet } from '@/app/api/admin/audit/route';
import { GET as adminGet, POST as adminPost } from '@/app/api/admin/route';

const repoRoot = process.cwd();
const tempFixtureDir = fs.mkdtempSync(
  path.join(os.tmpdir(), 'qlaok-admin-24-25-')
);
after(() => {
  setAdminAuditLogFileForTests(null);
  setOrderAuditDbClientForTests(null);
  setSupabaseDbClientForTests(null);
  setMposDbClientForTests(null);
  fs.rmSync(tempFixtureDir, { recursive: true, force: true });
});

function issueSuperAdminToken() {
  return issueSessionToken({
    id: SUPER_ADMIN_ID,
    email: SUPER_ADMIN_EMAIL,
    role: 'admin',
    is_admin: true,
  });
}

function makeOrderRow(overrides: {
  id: string;
  shop_id?: string;
  status?: 'new' | 'preparing' | 'completed' | 'cancelled';
  payment_status?: 'unpaid' | 'paid' | 'refunded';
  total_amount?: number;
  created_at?: string | null;
}) {
  return {
    id: overrides.id,
    order_code: `ORD-${overrides.id}`,
    shop_id: overrides.shop_id ?? 'shop-fnb-001',
    table_label: 'Bàn 1',
    visitor_lang: 'vi',
    customer_note: '',
    status: overrides.status ?? 'new',
    payment_method: 'cash',
    payment_status: overrides.payment_status ?? 'unpaid',
    subtotal_amount: overrides.total_amount ?? 50000,
    discount_amount: 0,
    total_amount: overrides.total_amount ?? 50000,
    items: [],
    source: 'qr_table',
    created_at:
      overrides.created_at !== undefined
        ? overrides.created_at
        : '2026-11-24T03:00:00.000Z',
    updated_at:
      overrides.created_at !== undefined
        ? overrides.created_at
        : '2026-11-24T03:00:00.000Z',
  };
}

interface FilterableOrdersMockOptions {
  orders: Array<Record<string, unknown>>;
  profiles?: Array<Record<string, unknown>>;
  shops?: Array<Record<string, unknown>>;
  supportsRange?: boolean;
  failTodayOrdersQuery?: { message: string } | null;
  onOrdersQuery?: (meta: {
    selectColumns: string;
    neqs: Array<[string, unknown]>;
    gtes: Array<[string, unknown]>;
    lts: Array<[string, unknown]>;
    range: [number, number] | null;
    limit: number | null;
  }) => void;
}

function createAdminOverviewMockDb(options: FilterableOrdersMockOptions) {
  const supportsRange = options.supportsRange !== false;
  const profiles = options.profiles ?? [
    {
      id: SUPER_ADMIN_ID,
      email: SUPER_ADMIN_EMAIL,
      full_name: 'Super Admin',
      plan: 'premium',
      is_admin: true,
      role: 'admin',
      session_version: 1,
    },
  ];
  const shops = options.shops ?? [
    {
      id: 'shop-fnb-001',
      owner_id: SUPER_ADMIN_ID,
      slug: 'pho-demo',
      name: 'Phở Demo',
      vertical: 'fnb',
      is_published: true,
    },
  ];

  function createQueryBuilder(table: string, selectColumns = '*') {
    const eqs: Array<[string, unknown]> = [];
    const neqs: Array<[string, unknown]> = [];
    const gtes: Array<[string, unknown]> = [];
    const lts: Array<[string, unknown]> = [];
    const ilikes: Array<[string, string]> = [];
    const ordersSpec: Array<{ col: string; ascending: boolean }> = [];
    let rangeSpec: [number, number] | null = null;
    let limitCount: number | null = null;

    const execute = async (): Promise<{
      data: unknown;
      error: { message: string } | null;
    }> => {
      if (table === 'orders') {
        options.onOrdersQuery?.({
          selectColumns,
          neqs: [...neqs],
          gtes: [...gtes],
          lts: [...lts],
          range: rangeSpec,
          limit: limitCount,
        });
        if (options.failTodayOrdersQuery && selectColumns !== '*') {
          return { data: null, error: options.failTodayOrdersQuery };
        }
      }

      let rows: Array<Record<string, unknown>> =
        table === 'profiles'
          ? [...profiles]
          : table === 'shops'
            ? [...shops]
            : table === 'orders'
              ? [...options.orders]
              : [];

      for (const [col, val] of eqs) {
        rows = rows.filter((r) => r[col] === val);
      }
      for (const [col, val] of neqs) {
        rows = rows.filter((r) => r[col] !== val);
      }
      for (const [col, val] of gtes) {
        const minMs = Date.parse(String(val));
        rows = rows.filter((r) => {
          const rowMs = Date.parse(String(r[col] ?? ''));
          return Number.isFinite(rowMs) && rowMs >= minMs;
        });
      }
      for (const [col, val] of lts) {
        const maxMs = Date.parse(String(val));
        rows = rows.filter((r) => {
          const rowMs = Date.parse(String(r[col] ?? ''));
          return Number.isFinite(rowMs) && rowMs < maxMs;
        });
      }
      for (const [col, pat] of ilikes) {
        const literal = pat.replace(/\\([\\%_])/g, '$1').toLowerCase();
        rows = rows.filter(
          (r) => String(r[col] ?? '').toLowerCase() === literal
        );
      }

      if (ordersSpec.length > 0) {
        rows.sort((a, b) => {
          for (const spec of ordersSpec) {
            const av = String(a[spec.col] ?? '');
            const bv = String(b[spec.col] ?? '');
            if (av !== bv) {
              return spec.ascending
                ? av.localeCompare(bv)
                : bv.localeCompare(av);
            }
          }
          return 0;
        });
      }

      if (rangeSpec) {
        rows = rows.slice(rangeSpec[0], rangeSpec[1] + 1);
      } else if (limitCount !== null) {
        rows = rows.slice(0, limitCount);
      }

      return { data: rows, error: null };
    };

    const builder: Record<string, unknown> = {
      eq(col: string, val: unknown) {
        eqs.push([col, val]);
        return builder;
      },
      neq(col: string, val: unknown) {
        neqs.push([col, val]);
        return builder;
      },
      gte(col: string, val: unknown) {
        gtes.push([col, val]);
        return builder;
      },
      lt(col: string, val: unknown) {
        lts.push([col, val]);
        return builder;
      },
      ilike(col: string, pat: string) {
        ilikes.push([col, pat]);
        return builder;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        ordersSpec.push({ col, ascending: opts?.ascending !== false });
        return builder;
      },
      limit(count: number) {
        limitCount = count;
        return builder;
      },
      maybeSingle: async () => {
        const res = await execute();
        if (res.error) return res;
        const arr = Array.isArray(res.data) ? res.data : [];
        return { data: arr[0] ?? null, error: null };
      },
      then(
        onFulfilled?: ((value: unknown) => unknown) | null,
        onRejected?: ((reason: unknown) => unknown) | null
      ) {
        return execute().then(onFulfilled ?? undefined, onRejected ?? undefined);
      },
    };

    if (supportsRange) {
      builder.range = (from: number, to: number) => {
        rangeSpec = [from, to];
        return builder;
      };
    }

    return builder;
  }

  return {
    from(table: string) {
      return {
        select(columns = '*') {
          return createQueryBuilder(table, columns);
        },
      };
    },
  };
}

test('Task #24: Asia/Ho_Chi_Minh day boundary, stale orders, status semantics, and paid GMV vs count separation', () => {
  const refNow = '2026-11-24T03:00:00.000Z'; // 2026-11-24 10:00:00+07:00
  const bounds = getAsiaHoChiMinhDayBounds(refNow);
  assert.equal(bounds.dateKey, '2026-11-24');
  assert.equal(bounds.startIso, '2026-11-23T17:00:00.000Z');
  assert.equal(bounds.endExclusiveIso, '2026-11-24T17:00:00.000Z');

  // Verify against Intl Asia/Ho_Chi_Minh formatter across boundary instants
  const vnFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  for (const iso of [
    '2026-11-23T16:59:59.999Z',
    '2026-11-23T17:00:00.000Z',
    '2026-11-24T16:59:59.999Z',
    '2026-11-24T17:00:00.000Z',
  ]) {
    assert.equal(
      getAsiaHoChiMinhDateKey(iso),
      vnFormatter.format(new Date(iso)),
      `getAsiaHoChiMinhDateKey must match Intl Asia/Ho_Chi_Minh for ${iso}`
    );
  }
  assert.equal(getAsiaHoChiMinhDateKey(''), null);
  assert.equal(getAsiaHoChiMinhDateKey(null), null);
  assert.equal(getAsiaHoChiMinhDateKey('not-a-timestamp'), null);

  const metrics = computeAdminTodayOrderMetrics(
    [
      // Boundary: 1ms before VN midnight (2026-11-23 23:59:59.999+07:00) -> excluded
      makeOrderRow({
        id: 'yesterday-last-ms',
        status: 'completed',
        payment_status: 'paid',
        total_amount: 100000,
        created_at: '2026-11-23T16:59:59.999Z',
      }),
      // Stale open/unpaid order from 5 days ago -> excluded even though still active
      makeOrderRow({
        id: 'stale-new-unpaid',
        status: 'new',
        payment_status: 'unpaid',
        total_amount: 75000,
        created_at: '2026-11-19T05:00:00.000Z',
      }),
      makeOrderRow({
        id: 'stale-preparing-unpaid',
        status: 'preparing',
        payment_status: 'unpaid',
        total_amount: 65000,
        created_at: '2026-11-23T08:00:00.000Z',
      }),
      // Boundary: exact VN midnight start (2026-11-24 00:00:00.000+07:00) -> included
      makeOrderRow({
        id: 'today-start-new-unpaid',
        status: 'new',
        payment_status: 'unpaid',
        total_amount: 50000,
        created_at: '2026-11-23T17:00:00.000Z',
      }),
      // Today preparing unpaid -> included in count & GMV, NOT in paid count/GMV
      makeOrderRow({
        id: 'today-preparing-unpaid',
        status: 'preparing',
        payment_status: 'unpaid',
        total_amount: 70000,
        created_at: '2026-11-24T04:00:00.000Z',
      }),
      // Today completed unpaid -> fulfillment != payment: included in count & GMV, NOT paid
      makeOrderRow({
        id: 'today-completed-unpaid',
        status: 'completed',
        payment_status: 'unpaid',
        total_amount: 80000,
        created_at: '2026-11-24T08:00:00.000Z',
      }),
      // Boundary: 1ms before next VN midnight (2026-11-24 23:59:59.999+07:00) -> included & paid
      makeOrderRow({
        id: 'today-end-completed-paid',
        status: 'completed',
        payment_status: 'paid',
        total_amount: 120000,
        created_at: '2026-11-24T16:59:59.999Z',
      }),
      // Duplicate ID must not be double-counted
      makeOrderRow({
        id: 'today-end-completed-paid',
        status: 'completed',
        payment_status: 'paid',
        total_amount: 120000,
        created_at: '2026-11-24T16:59:59.999Z',
      }),
      // Cancelled today (unpaid and refunded) -> excluded from count & GMV
      makeOrderRow({
        id: 'today-cancelled-unpaid',
        status: 'cancelled',
        payment_status: 'unpaid',
        total_amount: 90000,
        created_at: '2026-11-24T06:00:00.000Z',
      }),
      makeOrderRow({
        id: 'today-cancelled-refunded',
        status: 'cancelled',
        payment_status: 'refunded',
        total_amount: 110000,
        created_at: '2026-11-24T07:00:00.000Z',
      }),
      // Boundary: exact start of tomorrow VN day -> excluded
      makeOrderRow({
        id: 'tomorrow-first-ms',
        status: 'completed',
        payment_status: 'paid',
        total_amount: 200000,
        created_at: '2026-11-24T17:00:00.000Z',
      }),
      // Missing/invalid created_at -> never silently counted as today
      makeOrderRow({
        id: 'invalid-created-at',
        status: 'new',
        payment_status: 'paid',
        total_amount: 99999,
        created_at: '',
      }),
    ],
    refNow
  );

  assert.equal(metrics.dateKey, '2026-11-24');
  assert.equal(metrics.statusSemantics, ADMIN_TODAY_ORDER_COUNT_SEMANTICS);
  assert.equal(metrics.todayOrdersCount, 4);
  assert.equal(metrics.todayMposGmv, 320000);
  assert.equal(metrics.todayPaidOrdersCount, 1);
  assert.equal(metrics.todayPaidMposGmv, 120000);
});

test('Task #24: dbGetPlatformTodayOrderMetrics paginates > 1000 today orders and fails closed on truncation', async () => {
  const refNow = '2026-11-24T10:00:00.000Z';
  const bounds = getAsiaHoChiMinhDayBounds(refNow);
  const allRows: Array<Record<string, unknown>> = [];

  // 1,250 non-cancelled orders today (400 paid @ 25k, 850 unpaid @ 10k)
  for (let i = 0; i < 1250; i++) {
    const isPaid = i < 400;
    allRows.push(
      makeOrderRow({
        id: `today-${String(i).padStart(4, '0')}`,
        status: isPaid ? 'completed' : i % 2 === 0 ? 'new' : 'preparing',
        payment_status: isPaid ? 'paid' : 'unpaid',
        total_amount: isPaid ? 25000 : 10000,
        created_at: new Date(bounds.startMs + (i + 1) * 1000).toISOString(),
      })
    );
  }
  // 80 cancelled orders today -> must be excluded
  for (let i = 0; i < 80; i++) {
    allRows.push(
      makeOrderRow({
        id: `today-cancel-${i}`,
        status: 'cancelled',
        payment_status: 'unpaid',
        total_amount: 99000,
        created_at: new Date(bounds.startMs + 500000 + i * 1000).toISOString(),
      })
    );
  }
  // 300 stale orders from previous days -> must be excluded
  for (let i = 0; i < 300; i++) {
    allRows.push(
      makeOrderRow({
        id: `stale-${i}`,
        status: 'new',
        payment_status: 'unpaid',
        total_amount: 50000,
        created_at: new Date(bounds.startMs - (i + 1) * 60000).toISOString(),
      })
    );
  }

  const seenRanges: Array<[number, number] | null> = [];
  const seenFilters: Array<{
    neqs: Array<[string, unknown]>;
    gtes: Array<[string, unknown]>;
    lts: Array<[string, unknown]>;
  }> = [];
  const paginatedDb = createAdminOverviewMockDb({
    orders: allRows,
    onOrdersQuery(meta) {
      seenRanges.push(meta.range);
      seenFilters.push({ neqs: meta.neqs, gtes: meta.gtes, lts: meta.lts });
    },
  });

  const metrics = await dbGetPlatformTodayOrderMetrics({
    clientOverride: paginatedDb as never,
    now: refNow,
    pageSize: 500,
    maxPages: 10,
  });

  assert.equal(metrics.dateKey, '2026-11-24');
  assert.equal(metrics.todayOrdersCount, 1250);
  assert.equal(metrics.todayMposGmv, 400 * 25000 + 850 * 10000);
  assert.equal(metrics.todayPaidOrdersCount, 400);
  assert.equal(metrics.todayPaidMposGmv, 400 * 25000);
  assert.deepEqual(seenRanges, [
    [0, 499],
    [500, 999],
    [1000, 1499],
  ]);
  assert.deepEqual(seenFilters[0], {
    neqs: [['status', 'cancelled']],
    gtes: [['created_at', bounds.startIso]],
    lts: [['created_at', bounds.endExclusiveIso]],
  });

  // Fail-closed when maxPages is exceeded on a full page
  await assert.rejects(
    () =>
      dbGetPlatformTodayOrderMetrics({
        clientOverride: paginatedDb as never,
        now: refNow,
        pageSize: 500,
        maxPages: 2,
      }),
    /DB_TODAY_ORDERS_PAGE_LIMIT_REACHED/
  );

  // Fail-closed when client lacks .range() for a full page
  const noRangeDb = createAdminOverviewMockDb({
    orders: allRows,
    supportsRange: false,
  });
  await assert.rejects(
    () =>
      dbGetPlatformTodayOrderMetrics({
        clientOverride: noRangeDb as never,
        now: refNow,
        pageSize: 500,
        maxPages: 10,
      }),
    /DB_TODAY_ORDERS_PAGE_LIMIT_REACHED/
  );
});

test('Task #24: GET /api/admin returns accurate todayOrdersCount distinct from all-time totalOrders and fails closed on DB error', async () => {
  const now = new Date();
  const bounds = getAsiaHoChiMinhDayBounds(now);
  const orders: Array<Record<string, unknown>> = [
    // 3 non-cancelled orders today (1 paid, 2 unpaid including 1 completed-unpaid)
    makeOrderRow({
      id: 'api-today-paid',
      status: 'completed',
      payment_status: 'paid',
      total_amount: 120000,
      created_at: new Date(bounds.startMs + 60_000).toISOString(),
    }),
    makeOrderRow({
      id: 'api-today-completed-unpaid',
      status: 'completed',
      payment_status: 'unpaid',
      total_amount: 80000,
      created_at: new Date(bounds.startMs + 120_000).toISOString(),
    }),
    makeOrderRow({
      id: 'api-today-new-unpaid',
      status: 'new',
      payment_status: 'unpaid',
      total_amount: 45000,
      created_at: new Date(bounds.startMs + 180_000).toISOString(),
    }),
    // 2 cancelled orders today -> excluded from todayOrdersCount and todayMposGmv
    makeOrderRow({
      id: 'api-today-cancelled-1',
      status: 'cancelled',
      payment_status: 'unpaid',
      total_amount: 50000,
      created_at: new Date(bounds.startMs + 240_000).toISOString(),
    }),
    makeOrderRow({
      id: 'api-today-cancelled-2',
      status: 'cancelled',
      payment_status: 'refunded',
      total_amount: 60000,
      created_at: new Date(bounds.startMs + 300_000).toISOString(),
    }),
  ];
  // Add 1,050 stale orders from previous days (exceeding 1,000-row list cap)
  for (let i = 0; i < 1050; i++) {
    orders.push(
      makeOrderRow({
        id: `api-stale-${i}`,
        status: i % 3 === 0 ? 'new' : 'completed',
        payment_status: i % 3 === 0 ? 'unpaid' : 'paid',
        total_amount: 30000,
        created_at: new Date(bounds.startMs - (i + 1) * 60_000).toISOString(),
      })
    );
  }

  const adminToken = issueSuperAdminToken();
  const mockDb = createAdminOverviewMockDb({ orders });
  resetMposStoreForTests();
  setSupabaseDbClientForTests(mockDb as never);
  setMposDbClientForTests(mockDb as never, true);

  try {
    const res = await adminGet(
      new Request('http://localhost/api/admin', {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.kpis.totalOrders, 1000, 'recent orders list stays capped at 1000');
    assert.equal(
      body.kpis.todayOrdersCount,
      3,
      'todayOrdersCount must reflect only today non-cancelled orders, never all-time totalOrders'
    );
    assert.equal(body.kpis.todayMposGmv, 245000);
    assert.equal(body.kpis.todayPaidOrdersCount, 1);
    assert.equal(body.kpis.todayPaidMposGmv, 120000);
    assert.equal(body.kpis.todayOrdersDateKey, bounds.dateKey);
    assert.equal(
      body.kpis.todayOrdersStatusSemantics,
      ADMIN_TODAY_ORDER_COUNT_SEMANTICS
    );

    // High-volume day (> 1,000 non-cancelled orders today): GET /api/admin paginates past the 1,000-row list cap
    const highVolumeOrders: Array<Record<string, unknown>> = [];
    for (let i = 0; i < 1150; i++) {
      const isPaid = i < 300;
      highVolumeOrders.push(
        makeOrderRow({
          id: `hv-today-${String(i).padStart(4, '0')}`,
          status: isPaid ? 'completed' : 'new',
          payment_status: isPaid ? 'paid' : 'unpaid',
          total_amount: isPaid ? 40000 : 15000,
          created_at: new Date(bounds.startMs + (i + 1) * 1000).toISOString(),
        })
      );
    }
    const highVolumeDb = createAdminOverviewMockDb({ orders: highVolumeOrders });
    setSupabaseDbClientForTests(highVolumeDb as never);
    setMposDbClientForTests(highVolumeDb as never, true);

    const hvRes = await adminGet(
      new Request('http://localhost/api/admin', {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    );
    assert.equal(hvRes.status, 200);
    const hvBody = await hvRes.json();
    assert.equal(hvBody.kpis.totalOrders, 1000);
    assert.equal(hvBody.kpis.todayOrdersCount, 1150);
    assert.equal(hvBody.kpis.todayMposGmv, 300 * 40000 + 850 * 15000);
    assert.equal(hvBody.kpis.todayPaidOrdersCount, 300);
    assert.equal(hvBody.kpis.todayPaidMposGmv, 300 * 40000);

    // Verify fail-closed 500 when today orders query errors
    const failingTodayDb = createAdminOverviewMockDb({
      orders,
      failTodayOrdersQuery: { message: 'simulated orders timeout' },
    });
    setSupabaseDbClientForTests(failingTodayDb as never);
    setMposDbClientForTests(failingTodayDb as never, true);

    const failRes = await adminGet(
      new Request('http://localhost/api/admin', {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    );
    assert.equal(failRes.status, 500);
    const failBody = await failRes.json();
    assert.equal(failBody.code, 'ADMIN_DB_QUERY_FAILED');
    assert.equal(failBody.table, 'orders');
  } finally {
    setSupabaseDbClientForTests(null);
    setMposDbClientForTests(null);
  }
});

test('Task #24: Super Admin UI resolves todayOrdersCount safely and never falls back to all-time totalOrders', () => {
  assert.equal(
    resolveAdminOverviewTodayOrderCount({
      todayOrdersCount: 0,
      totalOrders: 500,
    }),
    0
  );
  assert.equal(
    resolveAdminOverviewTodayOrderCount({
      todayOrdersCount: 12,
      totalOrders: 500,
    }),
    12
  );
  assert.equal(
    resolveAdminOverviewTodayOrderCount({
      todayOrdersCount: undefined,
      totalOrders: 500,
    }),
    null,
    'missing todayOrdersCount must not fall back to totalOrders'
  );
  assert.equal(
    resolveAdminOverviewTodayOrderCount({
      todayOrdersCount: null,
      totalOrders: 500,
    }),
    null
  );
  assert.equal(
    resolveAdminOverviewTodayOrderCount({
      todayOrdersCount: -1,
      totalOrders: 500,
    }),
    null
  );

  const adminPageSource = fs.readFileSync(
    path.join(repoRoot, 'src/app/(admin)/admin/page.tsx'),
    'utf8'
  );
  assert.match(
    adminPageSource,
    /resolveAdminOverviewTodayOrderCount\(kpis\)/,
    'Admin overview card must resolve todayOrdersCount via resolveAdminOverviewTodayOrderCount'
  );
  assert.doesNotMatch(
    adminPageSource,
    /Hôm nay \(\{count\} đơn\):[\s\S]{0,120}kpis\.totalOrders/,
    'Admin overview Today label must never interpolate kpis.totalOrders'
  );
});

test('Task #25: create_owner stores actual target owner ID in admin_audit_logs and preserves auth, failure, and audit invariants', async () => {
  const adminToken = issueSuperAdminToken();
  const nonAdminToken = issueSessionToken({
    id: 'owner-non-admin-1',
    email: 'merchant@example.test',
    role: 'owner',
    is_admin: false,
  });

  const profilesTable: Array<Record<string, unknown>> = [
    {
      id: SUPER_ADMIN_ID,
      email: SUPER_ADMIN_EMAIL,
      full_name: 'Super Admin',
      plan: 'premium',
      is_admin: true,
      role: 'admin',
      session_version: 1,
    },
    {
      id: 'owner-existing-1',
      email: 'Existing.Owner@Example.test',
      full_name: 'Existing Owner',
      plan: 'free',
    },
  ];
  const adminAuditRows: Array<Record<string, unknown>> = [];

  let lookupError: { message: string } | null = null;
  let upsertError: { message: string } | null = null;
  let upsertOverrideData: unknown = undefined;
  let failAuditInsert = false;

  const mockDb = {
    from(table: string) {
      if (table === 'shops') {
        return {
          select() {
            return {
              async limit() {
                return { data: [{ id: 'ready-shop' }], error: null };
              },
            };
          },
        };
      }
      if (table === 'profiles') {
        return {
          select() {
            return {
              eq(col: string, val: unknown) {
                const matched = profilesTable.find((p) => p[col] === val) ?? null;
                return {
                  async maybeSingle() {
                    return { data: matched, error: null };
                  },
                };
              },
              ilike(col: string, pattern: string) {
                const literal = pattern.replace(/\\([\\%_])/g, '$1').toLowerCase();
                return {
                  async limit() {
                    if (lookupError) {
                      return { data: null, error: lookupError };
                    }
                    const matches = profilesTable.filter(
                      (p) => String(p[col] ?? '').toLowerCase() === literal
                    );
                    return { data: matches.slice(0, 1), error: null };
                  },
                };
              },
            };
          },
          upsert(payload: Record<string, unknown>) {
            return {
              select() {
                return {
                  async single() {
                    if (upsertError) {
                      return { data: null, error: upsertError };
                    }
                    if (upsertOverrideData !== undefined) {
                      return { data: upsertOverrideData, error: null };
                    }
                    const persisted = { ...payload };
                    profilesTable.push(persisted);
                    return { data: persisted, error: null };
                  },
                };
              },
            };
          },
        };
      }
      if (table === 'admin_audit_logs') {
        return {
          async insert(row: Record<string, unknown>) {
            if (failAuditInsert) {
              return {
                data: null,
                error: { message: 'simulated audit DB failure' },
              };
            }
            adminAuditRows.unshift({ ...row });
            return { data: row, error: null };
          },
          select() {
            return {
              order() {
                return {
                  async limit(limitCount: number) {
                    return {
                      data: adminAuditRows.slice(0, limitCount),
                      error: null,
                    };
                  },
                };
              },
            };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };

  const backupAuditFile = path.join(tempFixtureDir, 'admin-audit-25.jsonl');
  const previousConsoleError = console.error;
  setAdminAuditLogFileForTests(backupAuditFile);
  setSupabaseDbClientForTests(mockDb as never);
  setOrderAuditDbClientForTests(mockDb as never, { forceDbMode: true });

  const postCreateOwner = (
    payload: Record<string, unknown>,
    token: string | null = adminToken
  ) =>
    adminPost(
      new Request('http://localhost/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ action: 'create_owner', ...payload }),
      })
    );

  try {
    // 1. Authorization invariants: unauthenticated & non-admin rejected with zero audit rows
    const unauthRes = await postCreateOwner(
      { email: 'unauth@example.test', plan: 'free' },
      null
    );
    assert.equal(unauthRes.status, 401);
    const nonAdminRes = await postCreateOwner(
      { email: 'nonadmin@example.test', plan: 'free' },
      nonAdminToken
    );
    assert.equal(nonAdminRes.status, 403);
    assert.equal(adminAuditRows.length, 0);

    // 2. Validation failures: invalid email, non-string email, invalid plan -> 400, zero audit rows
    assert.equal((await postCreateOwner({ email: 'bad-email' })).status, 400);
    assert.equal((await postCreateOwner({ email: 12345 })).status, 400);
    const invalidPlanRes = await postCreateOwner({
      email: 'valid@example.test',
      plan: 'enterprise',
    });
    assert.equal(invalidPlanRes.status, 400);
    assert.equal((await invalidPlanRes.json()).code, 'INVALID_OWNER_PLAN');
    assert.equal(adminAuditRows.length, 0);

    // 3. Profile lookup DB error -> 500, zero audit rows
    lookupError = { message: 'profiles lookup unavailable' };
    assert.equal(
      (await postCreateOwner({ email: 'lookup-fail@example.test' })).status,
      500
    );
    lookupError = null;
    assert.equal(adminAuditRows.length, 0);

    // 4. Duplicate email (case-insensitive) -> 409, zero audit rows
    const dupRes = await postCreateOwner({
      email: 'existing.owner@example.test',
      plan: 'basic',
    });
    assert.equal(dupRes.status, 409);
    assert.equal((await dupRes.json()).code, 'OWNER_EMAIL_ALREADY_EXISTS');
    assert.equal(adminAuditRows.length, 0);

    // 5. Upsert DB error -> 400, zero audit rows
    upsertError = { message: 'unique constraint violation' };
    assert.equal(
      (await postCreateOwner({ email: 'upsert-fail@example.test' })).status,
      400
    );
    upsertError = null;
    assert.equal(adminAuditRows.length, 0);

    // 6. Empty/malformed DB upsert return (no created.id) -> 500 OWNER_CREATE_FAILED, never 201, zero audit rows
    upsertOverrideData = null;
    const nullDataRes = await postCreateOwner({
      email: 'null-return@example.test',
    });
    assert.equal(nullDataRes.status, 500);
    assert.equal((await nullDataRes.json()).code, 'OWNER_CREATE_FAILED');
    upsertOverrideData = { email: 'missing-id@example.test' };
    const missingIdRes = await postCreateOwner({
      email: 'missing-id@example.test',
    });
    assert.equal(missingIdRes.status, 500);
    assert.equal((await missingIdRes.json()).code, 'OWNER_CREATE_FAILED');
    upsertOverrideData = undefined;
    assert.equal(adminAuditRows.length, 0);

    // 7. Successful create_owner stores actual created owner ID in admin_audit_logs (ignoring spoofed body.ownerId)
    const okRes = await postCreateOwner({
      ownerId: 'spoofed-owner-id',
      email: '  Invited.Owner@Example.test ',
      fullName: 'Invited Owner',
      phone: '0901234567',
      plan: 'premium',
    });
    assert.equal(okRes.status, 201);
    const okBody = await okRes.json();
    assert.match(okBody.owner.id, /^owner-[0-9a-f-]+$/i);
    assert.equal(okBody.owner.owner_invite_pending, true);
    assert.equal(okBody.owner.email, 'invited.owner@example.test');
    assert.equal(adminAuditRows.length, 1);
    assert.equal(adminAuditRows[0].action, 'create_owner');
    assert.equal(
      adminAuditRows[0].target_id,
      okBody.owner.id,
      'create_owner audit row must store the actual persisted owner ID'
    );
    assert.notEqual(adminAuditRows[0].target_id, 'spoofed-owner-id');
    assert.deepEqual(adminAuditRows[0].details, {
      plan: 'premium',
      email: 'invited.owner@example.test',
      ownerInvitePending: true,
    });

    // Queryable via GET /api/admin/audit with matching target_id
    const auditRes = await adminAuditGet(
      new Request('http://localhost/api/admin/audit?limit=10', {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    );
    assert.equal(auditRes.status, 200);
    const auditBody = await auditRes.json();
    assert.equal(auditBody.auditLogs[0]?.action, 'create_owner');
    assert.equal(auditBody.auditLogs[0]?.target_id, okBody.owner.id);

    // 8. Default plan ('free') when omitted still audits authoritative plan and created owner ID
    const defaultPlanRes = await postCreateOwner({
      email: 'default-plan@example.test',
    });
    assert.equal(defaultPlanRes.status, 201);
    const defaultPlanBody = await defaultPlanRes.json();
    assert.equal(adminAuditRows.length, 2);
    assert.equal(adminAuditRows[0].target_id, defaultPlanBody.owner.id);
    assert.deepEqual(adminAuditRows[0].details, {
      plan: 'free',
      email: 'default-plan@example.test',
      ownerInvitePending: true,
    });

    // 9. Audit DB insert failure does not turn a succeeded owner creation into an error and writes 0600 backup with actual target_id
    failAuditInsert = true;
    console.error = () => {};
    const auditFallbackRes = await postCreateOwner({
      email: 'audit-backup@example.test',
      plan: 'basic',
    });
    assert.equal(auditFallbackRes.status, 201);
    const auditFallbackBody = await auditFallbackRes.json();
    const backupRows = readAdminAuditLog(5);
    assert.equal(backupRows[0]?.action, 'create_owner');
    assert.equal(backupRows[0]?.targetId, auditFallbackBody.owner.id);
    assert.equal(fs.statSync(backupAuditFile).mode & 0o777, 0o600);
  } finally {
    console.error = previousConsoleError;
    setAdminAuditLogFileForTests(null);
    setOrderAuditDbClientForTests(null);
    setSupabaseDbClientForTests(null);
  }
});
