import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { POST as authPost } from '../src/app/api/auth/route';
import { GET as shopsGet, POST as shopsPost } from '../src/app/api/shops/route';
import {
  isCatalogItemLimitReached,
  parseAuthoritativePlanTier,
  parseShopPlansRecord,
  resolveCatalogDisplayPlan,
  shouldShowCatalogPlanQuotaNotice,
} from '../src/lib/dashboard-catalog';
import {
  resolveCounterRevenueCardState,
  resolveEffectiveCounterMembership,
} from '../src/lib/dashboard-nav';
import { setSupabaseDbClientForTests } from '../src/lib/db';
import {
  isStaffAccountForbiddenFromShopCreation,
  resolveOnboardingAccessState,
} from '../src/lib/onboarding-flow';
import { issueSessionToken } from '../src/lib/server-auth';
import {
  getDefaultPermissionsForRole,
  setShopMembershipDbClientForTest,
} from '../src/lib/shop-permissions';
import {
  clearInMemoryStaffCredentialsForTest,
  extractShopIdentifierCandidate,
} from '../src/lib/staff-accounts';
import type { Profile, Shop, ShopMembership } from '../src/types/qlaok';

const txVi = (vi: string, _en: string) => vi;
const txEn = (_vi: string, en: string) => en;

function makeMembership(
  overrides: Partial<ShopMembership> = {}
): ShopMembership {
  const nowIso = new Date().toISOString();
  return {
    id: 'mem-test-1',
    shop_id: 'shop-1',
    user_id: 'staff-acct-1',
    username: 'cashier1',
    account_type: 'staff',
    role: 'cashier',
    permissions: getDefaultPermissionsForRole('cashier'),
    is_active: true,
    created_at: nowIso,
    updated_at: nowIso,
    ...overrides,
  };
}

function makeShop(overrides: Partial<Shop> = {}): Shop {
  return {
    id: 'shop-1',
    owner_id: 'owner-1',
    slug: 'pho-hoi-an',
    name: 'Phở Hội An',
    vertical: 'fnb',
    tagline_i18n: { vi: 'Phở ngon' },
    description_i18n: { vi: 'Mô tả' },
    logo_url: null,
    cover_urls: [],
    address: '123 Trần Phú',
    city: 'Hội An',
    google_maps_url: null,
    google_review_url: null,
    phone_contact: '0901234567',
    zalo_phone: null,
    wifi_info: { ssid: 'PhoHoiAn' },
    opening_hours: {
      mon: { open: '07:00', close: '22:00', closed: false },
      tue: { open: '07:00', close: '22:00', closed: false },
      wed: { open: '07:00', close: '22:00', closed: false },
      thu: { open: '07:00', close: '22:00', closed: false },
      fri: { open: '07:00', close: '22:00', closed: false },
      sat: { open: '07:00', close: '22:00', closed: false },
      sun: { open: '07:00', close: '22:00', closed: false },
    },
    supported_langs: ['vi', 'en'],
    currency: 'VND',
    theme_config: { primaryColor: '#10b981', layout: 'list' },
    is_published: true,
    ...overrides,
  };
}

function createMockSupabaseForShops(tables: {
  shops: Shop[];
  profiles: Array<Partial<Profile> & { id: string }>;
  memberships: Array<Record<string, unknown>>;
  credentials?: Array<Record<string, unknown>>;
  failProfileInLookup?: boolean;
}): SupabaseClient {
  const buildQuery = (tableName: string) => {
    const filters: Array<{ op: 'eq' | 'in'; col: string; val: unknown }> = [];
    let limitCount: number | null = null;

    const execute = () => {
      if (
        tableName === 'profiles' &&
        tables.failProfileInLookup &&
        filters.some((f) => f.op === 'in')
      ) {
        return { data: null, error: { message: 'SIMULATED_PROFILE_IN_ERROR' } };
      }

      const sourceRows: Array<Record<string, unknown>> =
        tableName === 'shops'
          ? (tables.shops as unknown as Array<Record<string, unknown>>)
          : tableName === 'profiles'
            ? (tables.profiles as unknown as Array<Record<string, unknown>>)
            : tableName === 'shop_memberships'
              ? tables.memberships
              : tableName === 'shop_staff_credentials'
                ? tables.credentials || []
                : [];

      let rows = sourceRows.filter((row) =>
        filters.every((f) => {
          if (f.op === 'eq') return row[f.col] === f.val;
          if (f.op === 'in' && Array.isArray(f.val)) {
            return f.val.includes(row[f.col]);
          }
          return true;
        })
      );
      if (limitCount !== null) {
        rows = rows.slice(0, limitCount);
      }
      return { data: rows, error: null };
    };

    const query: Record<string, unknown> = {
      select: () => query,
      order: () => query,
      eq: (col: string, val: unknown) => {
        filters.push({ op: 'eq', col, val });
        return query;
      },
      in: (col: string, val: unknown) => {
        filters.push({ op: 'in', col, val });
        return query;
      },
      limit: (n: number) => {
        limitCount = n;
        return query;
      },
      maybeSingle: async () => {
        const res = execute();
        if (res.error) return { data: null, error: res.error };
        return { data: res.data?.[0] ?? null, error: null };
      },
      single: async () => {
        const res = execute();
        if (res.error) return { data: null, error: res.error };
        return { data: res.data?.[0] ?? null, error: null };
      },
      then: (
        resolve: (value: unknown) => unknown,
        reject?: (reason: unknown) => unknown
      ) => Promise.resolve(execute()).then(resolve, reject),
    };

    return query;
  };

  return {
    from: (tableName: string) => buildQuery(tableName),
  } as unknown as SupabaseClient;
}

describe('Vikunja #17: Web staff login shop identifier clarity and safe auth preservation', () => {
  it('extractShopIdentifierCandidate resolves slugs, links, and IDs without pretending display names map to slugs', () => {
    assert.equal(extractShopIdentifierCandidate('pho-hoi-an'), 'pho-hoi-an');
    assert.equal(extractShopIdentifierCandidate('/s/pho-hoi-an'), 'pho-hoi-an');
    assert.equal(
      extractShopIdentifierCandidate('https://qlaok.vunph.click/s/pho-hoi-an/menu?src=table'),
      'pho-hoi-an'
    );
    assert.equal(extractShopIdentifierCandidate('shop-fnb-001'), 'shop-fnb-001');
    // Display names are NOT slugified or matched by name
    assert.notEqual(extractShopIdentifierCandidate('Phở Hội An'), 'pho-hoi-an');
  });

  it('staff login page copy clearly accepts store slug/ID or link and makes no display-name promise', () => {
    const loginSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/app/(auth)/login/page.tsx'),
      'utf8'
    );

    assert.match(loginSource, /Slug \/ mã cửa hàng hoặc liên kết \*/);
    assert.match(loginSource, /Store slug \/ ID or link \*/);
    assert.match(loginSource, /data-testid="login-staff-shop-identifier-hint"/);
    assert.match(loginSource, /không dùng tên hiển thị của quán/i);
    assert.match(loginSource, /not the store display name/i);
    assert.match(loginSource, /pho-hoi-an/);

    // Must NOT promise store display name in label, subtitle, or placeholder
    assert.doesNotMatch(loginSource, /Tên cửa hàng hoặc liên kết/);
    assert.doesNotMatch(loginSource, /Store name or link/);
    assert.doesNotMatch(loginSource, /VD: Phở Hội An/);
    assert.doesNotMatch(loginSource, /e\.g\. Pho Hoi An/);
  });

  it('POST /api/auth staff_login preserves safe generic error when given display name and succeeds with slug/link/ID', async () => {
    const prevLocalMode = process.env.QLAOK_TEST_LOCAL_DB;
    process.env.QLAOK_TEST_LOCAL_DB = '1';
    const membershipsFile = path.join(
      process.cwd(),
      '.local-db',
      'shop-memberships.json'
    );
    const hadMemFile = fs.existsSync(membershipsFile);
    const prevMemRaw = hadMemFile ? fs.readFileSync(membershipsFile, 'utf8') : '';
    clearInMemoryStaffCredentialsForTest();

    const ownerToken = issueSessionToken({
      id: 'owner-demo-001',
      email: 'chuquan@qlaok.vn',
      role: 'owner',
    });

    try {
      const createRes = await shopsPost(
        new Request('http://localhost:3000/api/shops', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerToken}`,
          },
          body: JSON.stringify({
            action: 'create_staff_member',
            shop_id: 'shop-fnb-001',
            username: 'staff_t17',
            password: 'StaffPass#17',
            role: 'cashier',
          }),
        })
      );
      assert.equal(createRes.status, 201);

      // Display name fails with safe generic credentials error (no enumeration)
      const displayNameRes = await authPost(
        new Request('http://localhost:3000/api/auth', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'staff_login',
            shopIdentifier: 'Phở Hội An',
            username: 'staff_t17',
            password: 'StaffPass#17',
          }),
        })
      );
      assert.equal(displayNameRes.status, 401);
      const displayNameBody = await displayNameRes.json();
      assert.equal(displayNameBody.code, 'INVALID_STAFF_CREDENTIALS');

      // Slug, link, and ID all authenticate cleanly
      for (const validIdentifier of [
        'pho-hoi-an',
        '/s/pho-hoi-an/menu',
        'shop-fnb-001',
      ]) {
        const okRes = await authPost(
          new Request('http://localhost:3000/api/auth', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'staff_login',
              shopIdentifier: validIdentifier,
              username: 'staff_t17',
              password: 'StaffPass#17',
            }),
          })
        );
        assert.equal(okRes.status, 200, `Expected 200 for ${validIdentifier}`);
        const okBody = await okRes.json();
        assert.equal(okBody.activeShopId, 'shop-fnb-001');
      }
    } finally {
      clearInMemoryStaffCredentialsForTest();
      if (hadMemFile) {
        fs.writeFileSync(membershipsFile, prevMemRaw, 'utf8');
      } else if (fs.existsSync(membershipsFile)) {
        fs.unlinkSync(membershipsFile);
      }
      if (prevLocalMode === undefined) {
        delete process.env.QLAOK_TEST_LOCAL_DB;
      } else {
        process.env.QLAOK_TEST_LOCAL_DB = prevLocalMode;
      }
    }
  });
});

describe('Vikunja #18: Revenue KPI card locked copy matches reports.view and never broadens access', () => {
  it('resolveEffectiveCounterMembership fails closed on expired session or shop mismatch', () => {
    const ordersMem = makeMembership({ shop_id: 'shop-1', role: 'cashier' });
    const dashMem = makeMembership({ shop_id: 'shop-1', role: 'owner' });

    // Session expired -> always null, never restores permissions
    assert.equal(
      resolveEffectiveCounterMembership({
        activeShopId: 'shop-1',
        ordersMembership: ordersMem,
        dashboardMembership: dashMem,
        membershipsLoaded: true,
        sessionExpired: true,
      }),
      null
    );

    // Cross-shop membership -> never leaked across shop switches
    assert.equal(
      resolveEffectiveCounterMembership({
        activeShopId: 'shop-2',
        ordersMembership: ordersMem,
        dashboardMembership: dashMem,
        membershipsLoaded: true,
        sessionExpired: false,
      }),
      null
    );

    // Prefers authoritative orders endpoint membership for active shop
    assert.equal(
      resolveEffectiveCounterMembership({
        activeShopId: 'shop-1',
        ordersMembership: ordersMem,
        dashboardMembership: dashMem,
        membershipsLoaded: true,
        sessionExpired: false,
      }),
      ordersMem
    );

    // Falls back to server dashboardMembership only when loaded for same shop
    assert.equal(
      resolveEffectiveCounterMembership({
        activeShopId: 'shop-1',
        ordersMembership: null,
        dashboardMembership: dashMem,
        membershipsLoaded: false,
        sessionExpired: false,
      }),
      null
    );
    assert.equal(
      resolveEffectiveCounterMembership({
        activeShopId: 'shop-1',
        ordersMembership: null,
        dashboardMembership: dashMem,
        membershipsLoaded: true,
        sessionExpired: false,
      }),
      dashMem
    );
  });

  it('default cashier and staff without reports.view stay locked with permission-accurate copy (never "Owner / Cashier only")', () => {
    const defaultCashier = makeMembership({
      role: 'cashier',
      permissions: getDefaultPermissionsForRole('cashier'),
    });
    assert.equal(defaultCashier.permissions.includes('reports.view'), false);

    const cashierVi = resolveCounterRevenueCardState({
      membership: defaultCashier,
      hasAuthoritativeOrdersSnapshot: true,
      todayRevenueFormatted: '500.000đ',
      tx: txVi,
    });
    assert.equal(cashierVi.state, 'locked');
    assert.match(cashierVi.valueText, /quyền xem báo cáo/i);
    assert.doesNotMatch(cashierVi.valueText, /Thu ngân/i);
    assert.doesNotMatch(cashierVi.valueText, /500\.000/);

    const cashierEn = resolveCounterRevenueCardState({
      membership: defaultCashier,
      hasAuthoritativeOrdersSnapshot: true,
      todayRevenueFormatted: '500,000đ',
      tx: txEn,
    });
    assert.equal(cashierEn.state, 'locked');
    assert.match(cashierEn.valueText, /Reports permission required/i);
    assert.doesNotMatch(cashierEn.valueText, /Cashier/i);

    const defaultStaff = makeMembership({
      role: 'staff',
      permissions: getDefaultPermissionsForRole('staff'),
    });
    const staffCard = resolveCounterRevenueCardState({
      membership: defaultStaff,
      hasAuthoritativeOrdersSnapshot: true,
      todayRevenueFormatted: '500.000đ',
      tx: txVi,
    });
    assert.equal(staffCard.state, 'locked');
    assert.match(staffCard.valueText, /quyền xem báo cáo/i);
  });

  it('only active owners or members with explicit reports.view see revenue, and loading/expired states fail closed', () => {
    const owner = makeMembership({
      role: 'owner',
      permissions: getDefaultPermissionsForRole('owner'),
    });
    const staffWithReports = makeMembership({
      role: 'staff',
      permissions: ['orders.view', 'reports.view'],
    });
    const inactiveWithReports = makeMembership({
      role: 'cashier',
      permissions: ['orders.view', 'reports.view'],
      is_active: false,
    });

    assert.equal(
      resolveCounterRevenueCardState({
        membership: owner,
        hasAuthoritativeOrdersSnapshot: true,
        todayRevenueFormatted: '1.250.000đ',
        tx: txVi,
      }).valueText,
      '1.250.000đ'
    );
    // Loading/failed orders snapshot shows dash even for owner
    assert.equal(
      resolveCounterRevenueCardState({
        membership: owner,
        hasAuthoritativeOrdersSnapshot: false,
        todayRevenueFormatted: '1.250.000đ',
        tx: txVi,
      }).valueText,
      '—'
    );
    // Explicit reports.view grants visibility
    assert.equal(
      resolveCounterRevenueCardState({
        membership: staffWithReports,
        hasAuthoritativeOrdersSnapshot: true,
        todayRevenueFormatted: '1.250.000đ',
        tx: txVi,
      }).valueText,
      '1.250.000đ'
    );
    // Inactive membership NEVER gets access
    assert.equal(
      resolveCounterRevenueCardState({
        membership: inactiveWithReports,
        hasAuthoritativeOrdersSnapshot: true,
        todayRevenueFormatted: '1.250.000đ',
        tx: txVi,
      }).state,
      'locked'
    );
    // Null membership (loading / expired) stays pending without exposing revenue
    const pending = resolveCounterRevenueCardState({
      membership: null,
      hasAuthoritativeOrdersSnapshot: true,
      todayRevenueFormatted: '1.250.000đ',
      tx: txVi,
    });
    assert.equal(pending.state, 'pending');
    assert.equal(pending.valueText, '—');

    const ordersPageSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/app/(dashboard)/dashboard/orders/page.tsx'),
      'utf8'
    );
    assert.doesNotMatch(ordersPageSource, /Chỉ Chủ quán \/ Thu ngân/);
    assert.doesNotMatch(ordersPageSource, /Owner \/ Cashier only/);
    assert.match(ordersPageSource, /resolveCounterRevenueCardState/);
  });
});

describe('Vikunja #19: Staff onboarding blocks forbidden shop creation and directs to workspace', () => {
  it('identifies all staff session/profile shapes forbidden from shop creation', () => {
    assert.equal(
      isStaffAccountForbiddenFromShopCreation({
        id: 'staff-acct-abc',
        role: 'cashier',
        account_type: 'staff',
        shop_id: 'shop-1',
      }),
      true
    );
    assert.equal(
      isStaffAccountForbiddenFromShopCreation({
        id: 'staff-acct-only-prefix',
      }),
      true
    );
    assert.equal(
      isStaffAccountForbiddenFromShopCreation({
        id: 'uuid-user',
        role: 'staff',
      }),
      true
    );
    assert.equal(
      isStaffAccountForbiddenFromShopCreation({
        id: 'uuid-owner',
        role: 'owner',
        account_type: 'owner',
      }),
      false
    );
    assert.equal(
      isStaffAccountForbiddenFromShopCreation({
        id: 'admin-hoangvu96z',
        role: 'admin',
        account_type: 'admin',
      }),
      false
    );
  });

  it('resolveOnboardingAccessState blocks staff across assigned, new_branch, empty, and loadError states and directs to permitted workspace', () => {
    const staffProfile: Pick<Profile, 'id' | 'role' | 'account_type' | 'shop_id'> = {
      id: 'staff-acct-001',
      role: 'cashier',
      account_type: 'staff',
      shop_id: 'shop-1',
    };

    // Assigned cashier with orders.view -> directed to /dashboard/orders, cannot create shop
    const cashierAccess = resolveOnboardingAccessState({
      profile: staffProfile,
      shops: [{ id: 'shop-1', owner_id: 'owner-1', name: 'Phở Hội An' }],
      memberships: {
        'shop-1': makeMembership({
          shop_id: 'shop-1',
          role: 'cashier',
          permissions: ['orders.view', 'payment.collect'],
        }),
      },
      wantsNewBranch: true,
    });
    assert.equal(cashierAccess.kind, 'staff_blocked');
    assert.equal(cashierAccess.canCreateShop, false);
    if (cashierAccess.kind === 'staff_blocked') {
      assert.equal(cashierAccess.workspaceHref, '/dashboard/orders');
      assert.equal(cashierAccess.shopName, 'Phở Hội An');
    }

    // Catalog-only staff -> directed straight to /dashboard/catalog
    const catalogOnlyAccess = resolveOnboardingAccessState({
      profile: staffProfile,
      shops: [{ id: 'shop-1', owner_id: 'owner-1', name: 'Phở Hội An' }],
      memberships: {
        'shop-1': makeMembership({
          shop_id: 'shop-1',
          role: 'staff',
          permissions: ['catalog.manage'],
        }),
      },
    });
    assert.equal(catalogOnlyAccess.kind, 'staff_blocked');
    if (catalogOnlyAccess.kind === 'staff_blocked') {
      assert.equal(catalogOnlyAccess.workspaceHref, '/dashboard/catalog');
    }

    // Staff with zero shops -> STILL blocked, no wizard, no redirect loop
    const zeroShopStaff = resolveOnboardingAccessState({
      profile: staffProfile,
      shops: [],
      memberships: {},
    });
    assert.equal(zeroShopStaff.kind, 'staff_blocked');
    assert.equal(zeroShopStaff.canCreateShop, false);
    if (zeroShopStaff.kind === 'staff_blocked') {
      assert.equal(zeroShopStaff.workspaceHref, null);
    }

    // Staff when /api/shops fails -> STILL blocked, never falls into wizard
    const errorStaff = resolveOnboardingAccessState({
      profile: staffProfile,
      shops: [],
      memberships: null,
      loadError: true,
    });
    assert.equal(errorStaff.kind, 'staff_blocked');
    assert.equal(errorStaff.canCreateShop, false);
    if (errorStaff.kind === 'staff_blocked') {
      assert.equal(errorStaff.loadError, true);
      assert.equal(errorStaff.workspaceHref, '/dashboard/orders');
    }

    // Non-staff email owner account who is member of another shop retains existing_shops state
    const emailOwnerMember = resolveOnboardingAccessState({
      profile: { id: 'owner-2', role: 'owner', account_type: 'owner' },
      shops: [{ id: 'shop-1', owner_id: 'owner-1', name: 'Phở Hội An' }],
      memberships: {
        'shop-1': makeMembership({
          shop_id: 'shop-1',
          user_id: 'owner-2',
          role: 'cashier',
          permissions: ['orders.view'],
        }),
      },
    });
    assert.equal(emailOwnerMember.kind, 'existing_shops');
    if (emailOwnerMember.kind === 'existing_shops') {
      assert.equal(emailOwnerMember.owned, 0);
      assert.equal(emailOwnerMember.member, 1);
      assert.equal(emailOwnerMember.workspaceHref, '/dashboard/orders');
    }
  });

  it('preserves POST /api/shops server guard FORBIDDEN_STAFF_SHOP_CREATE for staff sessions', async () => {
    const staffToken = issueSessionToken({
      id: 'staff-acct-999',
      email: '',
      username: 'nhanvien999',
      shop_id: 'shop-fnb-001',
      account_type: 'staff',
      sv: 1,
      role: 'staff',
      is_admin: false,
    });

    const res = await shopsPost(
      new Request('http://localhost:3000/api/shops', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${staffToken}`,
        },
        body: JSON.stringify({
          name: 'Cửa hàng trái phép',
          slug: 'cua-hang-trai-phep',
          vertical: 'fnb',
        }),
      })
    );
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.code, 'FORBIDDEN_STAFF_SHOP_CREATE');

    const onboardingSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/app/(auth)/onboarding/page.tsx'),
      'utf8'
    );
    assert.match(onboardingSource, /data-testid="onboarding-staff-blocked"/);
    assert.match(onboardingSource, /data-testid="onboarding-staff-go-workspace"/);
    assert.match(onboardingSource, /res\.status === 401 \|\| res\.status === 403/);
  });
});

describe('Vikunja #20: Header badge & catalog plan display consistent with authoritative active shop plan', () => {
  it('GET /api/shops returns authoritative shopPlans per shop for staff, expired owners, multi-shop users, and Super Admin', async () => {
    const futureIso = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const pastIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    const shopPremium = makeShop({ id: 'shop-prem', owner_id: 'owner-prem', slug: 'shop-prem' });
    const shopExpired = makeShop({ id: 'shop-exp', owner_id: 'owner-exp', slug: 'shop-exp' });
    const shopFree = makeShop({ id: 'shop-free', owner_id: 'owner-free', slug: 'shop-free' });

    const staffMem = makeMembership({
      id: 'mem-staff-prem',
      shop_id: 'shop-prem',
      user_id: 'staff-acct-prem',
      username: 'cashier_prem',
      role: 'cashier',
      permissions: ['orders.view', 'catalog.manage'],
      is_active: true,
    });
    const multiShopMem = makeMembership({
      id: 'mem-ownerfree-in-prem',
      shop_id: 'shop-prem',
      user_id: 'owner-free',
      account_type: 'email',
      username: undefined,
      role: 'cashier',
      permissions: ['orders.view', 'catalog.manage'],
      is_active: true,
    });

    const mockSb = createMockSupabaseForShops({
      shops: [shopPremium, shopExpired, shopFree],
      profiles: [
        { id: 'owner-prem', email: 'prem@qlaok.test', full_name: 'Owner Prem', plan: 'premium', plan_expires_at: futureIso, role: 'owner' },
        { id: 'owner-exp', email: 'exp@qlaok.test', full_name: 'Owner Exp', plan: 'premium', plan_expires_at: pastIso, role: 'owner' },
        { id: 'owner-free', email: 'free@qlaok.test', full_name: 'Owner Free', plan: 'free', plan_expires_at: null, role: 'owner' },
      ],
      memberships: [
        staffMem as unknown as Record<string, unknown>,
        multiShopMem as unknown as Record<string, unknown>,
      ],
      credentials: [
        {
          user_id: 'staff-acct-prem',
          shop_id: 'shop-prem',
          username: 'cashier_prem',
          role: 'cashier',
          is_active: true,
          session_version: 1,
          password_hash: 'unused',
        },
      ],
    });

    setSupabaseDbClientForTests(mockSb);
    setShopMembershipDbClientForTest(mockSb);

    try {
      // 1. Staff at Premium shop: profile.plan stays 'free', but authoritative shopPlans[shop-prem] is 'premium' (and strictly scoped)
      const staffToken = issueSessionToken({
        id: 'staff-acct-prem',
        email: '',
        username: 'cashier_prem',
        shop_id: 'shop-prem',
        account_type: 'staff',
        sv: 1,
        role: 'cashier',
        is_admin: false,
      });
      const staffRes = await shopsGet(
        new Request('http://localhost:3000/api/shops?ownerId=staff-acct-prem', {
          headers: { Authorization: `Bearer ${staffToken}` },
        })
      );
      assert.equal(staffRes.status, 200);
      const staffBody = await staffRes.json();
      assert.equal(staffBody.profile.plan, 'free');
      assert.deepEqual(staffBody.shopPlans, { 'shop-prem': 'premium' });

      // 2. Owner whose Premium plan expired -> effective shopPlan is 'free'
      const expOwnerToken = issueSessionToken({
        id: 'owner-exp',
        email: 'exp@qlaok.test',
        role: 'owner',
      });
      const expRes = await shopsGet(
        new Request('http://localhost:3000/api/shops?ownerId=owner-exp', {
          headers: { Authorization: `Bearer ${expOwnerToken}` },
        })
      );
      assert.equal(expRes.status, 200);
      const expBody = await expRes.json();
      assert.deepEqual(expBody.shopPlans, { 'shop-exp': 'free' });

      // 3. Multi-shop user (Free owner + member at Premium shop) -> distinct per-shop authoritative plans
      const multiToken = issueSessionToken({
        id: 'owner-free',
        email: 'free@qlaok.test',
        role: 'owner',
      });
      const multiRes = await shopsGet(
        new Request('http://localhost:3000/api/shops?ownerId=owner-free', {
          headers: { Authorization: `Bearer ${multiToken}` },
        })
      );
      assert.equal(multiRes.status, 200);
      const multiBody = await multiRes.json();
      assert.deepEqual(multiBody.shopPlans, {
        'shop-free': 'free',
        'shop-prem': 'premium',
      });

      // 4. Super Admin listing all shops -> sees each shop's real owner plan (not forced to admin's 'premium')
      const adminToken = issueSessionToken({
        id: 'admin-hoangvu96z',
        email: 'hoangvu96z@gmail.com',
        role: 'admin',
        is_admin: true,
      });
      const adminRes = await shopsGet(
        new Request('http://localhost:3000/api/shops', {
          headers: { Authorization: `Bearer ${adminToken}` },
        })
      );
      assert.equal(adminRes.status, 200);
      const adminBody = await adminRes.json();
      assert.deepEqual(adminBody.shopPlans, {
        'shop-prem': 'premium',
        'shop-exp': 'free',
        'shop-free': 'free',
      });

      // 5. DB error on owner plan lookup -> fails closed (omits unresolved shop rather than fabricating 'free')
      const failingSb = createMockSupabaseForShops({
        shops: [shopPremium],
        profiles: [],
        memberships: [staffMem as unknown as Record<string, unknown>],
        credentials: [
          {
            user_id: 'staff-acct-prem',
            shop_id: 'shop-prem',
            username: 'cashier_prem',
            role: 'cashier',
            is_active: true,
            session_version: 1,
            password_hash: 'unused',
          },
        ],
        failProfileInLookup: true,
      });
      setSupabaseDbClientForTests(failingSb);
      setShopMembershipDbClientForTest(failingSb);
      const failRes = await shopsGet(
        new Request('http://localhost:3000/api/shops?ownerId=staff-acct-prem', {
          headers: { Authorization: `Bearer ${staffToken}` },
        })
      );
      assert.equal(failRes.status, 200);
      const failBody = await failRes.json();
      assert.deepEqual(failBody.shopPlans, {});
    } finally {
      setSupabaseDbClientForTests(null);
      setShopMembershipDbClientForTest(null);
    }
  });

  it('catalog & header plan display helpers stay consistent across shop switches, loading, and failures without fake free fallback', () => {
    assert.equal(parseAuthoritativePlanTier('premium'), 'premium');
    assert.equal(parseAuthoritativePlanTier('basic'), 'basic');
    assert.equal(parseAuthoritativePlanTier('free'), 'free');
    assert.equal(parseAuthoritativePlanTier(undefined), null);
    assert.equal(parseAuthoritativePlanTier('enterprise'), null);

    assert.deepEqual(
      parseShopPlansRecord(
        { 'shop-1': 'premium', 'shop-2': 'invalid', 'shop-other': 'basic' },
        ['shop-1', 'shop-2']
      ),
      { 'shop-1': 'premium' }
    );

    // Prefers catalog response for matching shop, ignores stale shop plan from prior shop
    assert.equal(
      resolveCatalogDisplayPlan({
        activeShopId: 'shop-2',
        resolvedCatalogPlan: { shopId: 'shop-1', plan: 'free' },
        activeShopPlan: 'premium',
      }),
      'premium'
    );
    assert.equal(
      resolveCatalogDisplayPlan({
        activeShopId: 'shop-2',
        resolvedCatalogPlan: { shopId: 'shop-2', plan: 'basic' },
        activeShopPlan: 'premium',
      }),
      'basic'
    );
    // Unresolved plan returns null (never silently defaults to 'free')
    assert.equal(
      resolveCatalogDisplayPlan({
        activeShopId: 'shop-2',
        resolvedCatalogPlan: null,
        activeShopPlan: null,
      }),
      null
    );

    // Initial failure or unresolved plan never renders fake Free 0/5 quota notice or limit reached
    assert.equal(
      shouldShowCatalogPlanQuotaNotice({
        hasLoaded: false,
        loadError: true,
        planTier: 'premium',
        dismissed: false,
      }),
      false
    );
    assert.equal(
      shouldShowCatalogPlanQuotaNotice({
        hasLoaded: false,
        loadError: false,
        planTier: 'premium',
        dismissed: false,
      }),
      true
    );
    assert.equal(
      shouldShowCatalogPlanQuotaNotice({
        hasLoaded: true,
        loadError: false,
        planTier: null,
        dismissed: false,
      }),
      false
    );
    assert.equal(
      shouldShowCatalogPlanQuotaNotice({
        hasLoaded: true,
        loadError: false,
        planTier: 'premium',
        dismissed: false,
      }),
      true
    );
    assert.equal(
      isCatalogItemLimitReached({
        hasLoaded: false,
        planTier: 'free',
        itemCount: 5,
        maxItems: 5,
      }),
      false
    );
    assert.equal(
      isCatalogItemLimitReached({
        hasLoaded: true,
        planTier: null,
        itemCount: 5,
        maxItems: null,
      }),
      false
    );
    assert.equal(
      isCatalogItemLimitReached({
        hasLoaded: true,
        planTier: 'free',
        itemCount: 5,
        maxItems: 5,
      }),
      true
    );

    // Layout uses activeShopPlan (not profile?.plan || 'free') and preserves preexisting MobileBottomNav/ImpersonationExitHeader
    const layoutSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/app/(dashboard)/dashboard/layout.tsx'),
      'utf8'
    );
    assert.match(layoutSource, /data-testid="dashboard-header-plan-badge"/);
    assert.match(layoutSource, /data-testid="dashboard-sidebar-plan-badge"/);
    assert.match(layoutSource, /activeShopPlan === 'premium'/);
    assert.doesNotMatch(layoutSource, /profile\?\.plan \|\| 'free'/);
    assert.match(layoutSource, /MobileBottomNav/);
    assert.match(layoutSource, /ImpersonationExitHeader/);
  });
});
