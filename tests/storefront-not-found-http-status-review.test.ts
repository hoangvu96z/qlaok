import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import hooksClientContextMod from 'next/dist/shared/lib/hooks-client-context.shared-runtime.js';
import {
  dbFindStorefrontShopBySlug,
  dbGetStorefrontBundle,
  setSupabaseDbClientForTests,
} from '../src/lib/db';
import {
  resolveStorefrontRouteAccess,
  StorefrontUnavailableError,
} from '../src/lib/storefront-server';
import { GET as getShopsRoute } from '../src/app/api/shops/route';
import StorefrontNotFound from '../src/app/not-found';
import StorefrontError from '../src/app/(storefront)/error';
import {
  SESSION_COOKIE_NAME,
  type VerifiedSessionUser,
} from '../src/lib/server-auth';
import { UI_LABELS } from '../src/lib/i18n-helper';
import type { Shop, ShopMembership } from '../src/types/qlaok';

const { PathnameContext } = hooksClientContextMod as {
  PathnameContext: React.Context<string>;
};

const PUBLISHED_SHOP: Shop = {
  id: 'shop-published-23',
  owner_id: '11111111-1111-4111-8111-111111111111',
  slug: 'pho-hoi-an',
  name: 'Phở Hội An',
  vertical: 'fnb',
  tagline_i18n: { vi: 'Phở ngon', en: 'Good Pho' },
  description_i18n: { vi: 'Mô tả', en: 'Desc' },
  logo_url: '',
  cover_urls: [],
  google_maps_url: '',
  google_review_url: '',
  phone_contact: '0905111222',
  zalo_phone: '0905111222',
  opening_hours: {
    mon: { open: '08:00', close: '22:00', closed: false },
    tue: { open: '08:00', close: '22:00', closed: false },
    wed: { open: '08:00', close: '22:00', closed: false },
    thu: { open: '08:00', close: '22:00', closed: false },
    fri: { open: '08:00', close: '22:00', closed: false },
    sat: { open: '08:00', close: '22:00', closed: false },
    sun: { open: '08:00', close: '22:00', closed: false },
  },
  wifi_info: { ssid: '', password: '' },
  theme_config: { primaryColor: '#10b981', layout: 'grid' },
  supported_langs: ['vi', 'en'],
  currency: 'VND',
  city: 'Hội An',
  address: '12 Trần Phú',
  is_published: true,
};

const UNPUBLISHED_SHOP: Shop = {
  ...PUBLISHED_SHOP,
  id: 'shop-unpublished-23',
  owner_id: '22222222-2222-4222-8222-222222222222',
  slug: 'secret-draft-bistro',
  name: 'Secret Draft Bistro',
  is_published: false,
};

function makeCookieRequest(token: string): Request {
  return new Request('http://localhost/s/secret-draft-bistro/menu', {
    headers: {
      cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    },
  });
}

test('Task 23: resolveStorefrontRouteAccess returns found for published canonical and aliased shops without requiring auth', async () => {
  let getRequestCalled = false;
  const result = await resolveStorefrontRouteAccess('old-pho-alias', {
    findShopBySlug: async (slug) =>
      slug === 'old-pho-alias' ? PUBLISHED_SHOP : null,
    getRequest: () => {
      getRequestCalled = true;
      return null;
    },
  });

  assert.equal(result.status, 'found');
  if (result.status === 'found') {
    assert.equal(result.shop.id, PUBLISHED_SHOP.id);
    assert.equal(result.shop.slug, 'pho-hoi-an');
  }
  assert.equal(
    getRequestCalled,
    false,
    'published shops must not incur auth/session verification overhead'
  );
});

test('Task 23: resolveStorefrontRouteAccess returns not_found for proven missing shop and unauthorized unpublished shop identically', async () => {
  const missing = await resolveStorefrontRouteAccess('nonexistent-slug', {
    findShopBySlug: async () => null,
  });
  assert.deepEqual(missing, { status: 'not_found' });

  const unpublishedAnonymous = await resolveStorefrontRouteAccess(
    UNPUBLISHED_SHOP.slug,
    {
      findShopBySlug: async () => UNPUBLISHED_SHOP,
      getRequest: () => null,
    }
  );
  assert.deepEqual(unpublishedAnonymous, { status: 'not_found' });

  const otherUser: VerifiedSessionUser = {
    sub: '33333333-3333-4333-8333-333333333333',
    email: 'stranger@example.com',
    role: 'owner',
    iat: 1,
    exp: 9999999999,
  };
  const unpublishedOtherUser = await resolveStorefrontRouteAccess(
    UNPUBLISHED_SHOP.slug,
    {
      findShopBySlug: async () => UNPUBLISHED_SHOP,
      getRequest: () => makeCookieRequest('signed-token'),
      verifyUser: async () => otherUser,
      getShopMembershipForUser: async () => null,
    }
  );
  assert.deepEqual(unpublishedOtherUser, { status: 'not_found' });

  const inactiveMembership: ShopMembership = {
    id: 'mem-inactive',
    shop_id: UNPUBLISHED_SHOP.id,
    user_id: otherUser.sub,
    email: otherUser.email,
    role: 'staff',
    permissions: ['orders.view'],
    is_active: false,
    created_at: '2026-10-01T00:00:00.000Z',
    updated_at: '2026-10-01T00:00:00.000Z',
  };
  const unpublishedRevokedMember = await resolveStorefrontRouteAccess(
    UNPUBLISHED_SHOP.slug,
    {
      findShopBySlug: async () => UNPUBLISHED_SHOP,
      getRequest: () => makeCookieRequest('signed-token'),
      verifyUser: async () => otherUser,
      getShopMembershipForUser: async () => inactiveMembership,
    }
  );
  assert.deepEqual(unpublishedRevokedMember, { status: 'not_found' });
});

test('Task 23: resolveStorefrontRouteAccess allows verified owner, active member, active shop staff, and admin to preview unpublished shop', async () => {
  const ownerUser: VerifiedSessionUser = {
    sub: UNPUBLISHED_SHOP.owner_id,
    email: 'owner@example.com',
    role: 'owner',
    iat: 1,
    exp: 9999999999,
  };
  const ownerRes = await resolveStorefrontRouteAccess(UNPUBLISHED_SHOP.slug, {
    findShopBySlug: async () => UNPUBLISHED_SHOP,
    getRequest: () => makeCookieRequest('owner-token'),
    verifyUser: async () => ownerUser,
  });
  assert.equal(ownerRes.status, 'found');

  const adminUser: VerifiedSessionUser = {
    sub: '99999999-9999-4999-8999-999999999999',
    email: 'admin@qlaok.vn',
    role: 'admin',
    iat: 1,
    exp: 9999999999,
  };
  const adminRes = await resolveStorefrontRouteAccess(UNPUBLISHED_SHOP.slug, {
    findShopBySlug: async () => UNPUBLISHED_SHOP,
    getRequest: () => makeCookieRequest('admin-token'),
    verifyUser: async () => adminUser,
  });
  assert.equal(adminRes.status, 'found');

  const activeMemberUser: VerifiedSessionUser = {
    sub: '44444444-4444-4444-8444-444444444444',
    email: 'cashier@example.com',
    role: 'owner',
    iat: 1,
    exp: 9999999999,
  };
  const memberRes = await resolveStorefrontRouteAccess(UNPUBLISHED_SHOP.slug, {
    findShopBySlug: async () => UNPUBLISHED_SHOP,
    getRequest: () => makeCookieRequest('member-token'),
    verifyUser: async () => activeMemberUser,
    getShopMembershipForUser: async () => ({
      id: 'mem-1',
      shop_id: UNPUBLISHED_SHOP.id,
      user_id: activeMemberUser.sub,
      email: activeMemberUser.email,
      role: 'cashier',
      permissions: ['orders.view'],
      is_active: true,
      created_at: '2026-10-01T00:00:00.000Z',
      updated_at: '2026-10-01T00:00:00.000Z',
    }),
  });
  assert.equal(memberRes.status, 'found');

  const staffUser: VerifiedSessionUser = {
    sub: 'staff-acct-1234',
    email: '',
    username: 'cashier1',
    shop_id: UNPUBLISHED_SHOP.id,
    account_type: 'staff',
    sv: 2,
    role: 'cashier',
    iat: 1,
    exp: 9999999999,
  };
  const staffRes = await resolveStorefrontRouteAccess(UNPUBLISHED_SHOP.slug, {
    findShopBySlug: async () => UNPUBLISHED_SHOP,
    getRequest: () => makeCookieRequest('staff-token'),
    verifyUser: async () => staffUser,
    verifyStaffSession: async ({ shopId, userId, sessionVersion }) => {
      assert.equal(shopId, UNPUBLISHED_SHOP.id);
      assert.equal(userId, staffUser.sub);
      assert.equal(sessionVersion, 2);
      return {
        active: true,
        membership: {
          id: 'mem-staff',
          shop_id: UNPUBLISHED_SHOP.id,
          user_id: staffUser.sub,
          email: '',
          role: 'cashier',
          permissions: ['orders.view'],
          is_active: true,
          created_at: '2026-10-01T00:00:00.000Z',
          updated_at: '2026-10-01T00:00:00.000Z',
        },
      };
    },
  });
  assert.equal(staffRes.status, 'found');

  const wrongShopStaffRes = await resolveStorefrontRouteAccess(
    UNPUBLISHED_SHOP.slug,
    {
      findShopBySlug: async () => UNPUBLISHED_SHOP,
      getRequest: () => makeCookieRequest('staff-token'),
      verifyUser: async () => ({
        ...staffUser,
        shop_id: 'other-shop-id',
      }),
    }
  );
  assert.deepEqual(wrongShopStaffRes, { status: 'not_found' });
});

test('Task 23: resolveStorefrontRouteAccess returns unavailable (never false 404) on DB or session-check outage', async () => {
  const dbDown = await resolveStorefrontRouteAccess('pho-hoi-an', {
    findShopBySlug: async () => {
      throw new Error('STOREFRONT_SHOP_LOOKUP_FAILED');
    },
  });
  assert.deepEqual(dbDown, { status: 'unavailable' });

  const sessionCheckDown = await resolveStorefrontRouteAccess(
    UNPUBLISHED_SHOP.slug,
    {
      findShopBySlug: async () => UNPUBLISHED_SHOP,
      getRequest: () => makeCookieRequest('owner-token'),
      verifyUser: async () => {
        throw new Error('OWNER_SESSION_VERSION_UNAVAILABLE');
      },
    }
  );
  assert.deepEqual(sessionCheckDown, { status: 'unavailable' });

  const membershipCheckDown = await resolveStorefrontRouteAccess(
    UNPUBLISHED_SHOP.slug,
    {
      findShopBySlug: async () => UNPUBLISHED_SHOP,
      getRequest: () => makeCookieRequest('member-token'),
      verifyUser: async () => ({
        sub: '44444444-4444-4444-8444-444444444444',
        email: 'member@example.com',
        role: 'owner',
        iat: 1,
        exp: 9999999999,
      }),
      getShopMembershipForUser: async () => {
        throw new Error('SHOP_MEMBERSHIP_QUERY_FAILED');
      },
    }
  );
  assert.deepEqual(membershipCheckDown, { status: 'unavailable' });
  assert.equal(new StorefrontUnavailableError().code, 'STOREFRONT_UNAVAILABLE');
});

test('Task 23: dbFindStorefrontShopBySlug and GET /api/shops?slug=... treat readiness/DB outages as 503 unavailable, never 404', async () => {
  setSupabaseDbClientForTests({
    from(table: string) {
      if (table === 'shops') {
        return {
          select() {
            return {
              limit: async () => ({
                data: null,
                error: { code: '57P01', message: 'database is shutting down' },
              }),
              eq: () => ({
                maybeSingle: async () => ({
                  data: null,
                  error: { code: '57P01', message: 'database is shutting down' },
                }),
              }),
            };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  });

  try {
    await assert.rejects(
      dbFindStorefrontShopBySlug('pho-hoi-an'),
      (err: unknown) =>
        err instanceof Error && err.message === 'STOREFRONT_SHOP_LOOKUP_FAILED'
    );
    await assert.rejects(
      dbGetStorefrontBundle('pho-hoi-an'),
      (err: unknown) =>
        err instanceof Error && err.message === 'STOREFRONT_SHOP_LOOKUP_FAILED'
    );

    const res = await getShopsRoute(
      new Request('http://localhost/api/shops?slug=pho-hoi-an&view=menu')
    );
    assert.equal(res.status, 503);
    const body = (await res.json()) as { code?: string; error?: string };
    assert.equal(body.code, 'STOREFRONT_UNAVAILABLE');
  } finally {
    setSupabaseDbClientForTests(null);
  }
});

test('Task 23: StorefrontNotFound and StorefrontError render privacy-preserving localized UI without leaking slugs or internal errors', () => {
  const menu404Html = renderToStaticMarkup(
    React.createElement(
      PathnameContext.Provider,
      { value: '/s/secret-draft-bistro/menu' },
      React.createElement(StorefrontNotFound)
    )
  );
  assert.ok(menu404Html.includes(UI_LABELS.vi.menuNotFoundTitle));
  assert.ok(menu404Html.includes(UI_LABELS.vi.backToExplore));
  assert.ok(menu404Html.includes('href="/explore"'));
  assert.equal(
    menu404Html.includes('secret-draft-bistro'),
    false,
    '404 page must not echo slug or reveal unpublished status'
  );

  const door404Html = renderToStaticMarkup(
    React.createElement(
      PathnameContext.Provider,
      { value: '/s/secret-draft-bistro' },
      React.createElement(StorefrontNotFound)
    )
  );
  assert.ok(door404Html.includes(UI_LABELS.vi.shopNotFoundTitle));
  assert.equal(door404Html.includes('secret-draft-bistro'), false);

  const other404Html = renderToStaticMarkup(
    React.createElement(
      PathnameContext.Provider,
      { value: '/missing-page' },
      React.createElement(StorefrontNotFound)
    )
  );
  assert.ok(other404Html.includes('Không tìm thấy trang'));
  assert.equal(other404Html.includes(UI_LABELS.vi.shopNotFoundTitle), false);

  const errorHtml = renderToStaticMarkup(
    React.createElement(StorefrontError, {
      error: new Error('SENSITIVE_DB_HOST_5432_REFUSED'),
      reset: () => {},
    })
  );
  assert.ok(errorHtml.includes('Tạm thời không thể tải dữ liệu cửa hàng'));
  assert.ok(errorHtml.includes('Thử lại'));
  assert.equal(errorHtml.includes('SENSITIVE_DB_HOST_5432_REFUSED'), false);
  assert.equal(errorHtml.includes(UI_LABELS.vi.menuNotFoundTitle), false);
});
