import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import hooksClientContextMod from 'next/dist/shared/lib/hooks-client-context.shared-runtime.js';
import appRouterContextMod from 'next/dist/shared/lib/app-router-context.shared-runtime.js';
import StorefrontDoorPage from '../src/app/(storefront)/s/[slug]/page';
import StorefrontMenuPage from '../src/app/(storefront)/s/[slug]/menu/page';
import { ShowToStaffModal } from '../src/components/storefront/ShowToStaffModal';
import { RightPreviewSidebar } from '../src/components/dashboard/RightPreviewSidebar';
import { AppI18nProvider } from '../src/components/ui/AppI18nProvider';
import {
  appendStorefrontReadOnlyPreviewParam,
  buildPublicStorefrontMenuUrl,
  buildSavedStorefrontPreviewUrl,
  getStorefrontReadOnlyCopy,
  installStorefrontReadOnlyWindowGuard,
  isAllowedSavedPreviewPath,
  isSafeHttpReadMethod,
  isStorefrontReadOnlyPreview,
  normalizeSafePreviewSlug,
  STOREFRONT_PREVIEW_VIEWPORTS,
} from '../src/lib/storefront-preview';
import {
  createStorefrontDoorCoordinator,
  createStorefrontMenuCoordinator,
  StorefrontDoorCoordinatorContext,
  StorefrontMenuCoordinatorContext,
  type StorefrontDoorCoordinator,
  type StorefrontMenuCoordinator,
} from '../src/lib/storefront-navigation-state';
import {
  buildStorefrontTakeawayUrl,
  resolveStorefrontCanonicalRedirect,
} from '../src/lib/table-helpers';
import { ALL_LOCALES } from '../src/lib/i18n-helper';
import type {
  CartSelection,
  CatalogItem,
  Category,
  Shop,
  ShopOrder,
  ShopTable,
} from '../src/types/qlaok';

const { PathParamsContext, PathnameContext, SearchParamsContext } =
  hooksClientContextMod as {
    PathParamsContext: React.Context<Record<string, string>>;
    PathnameContext: React.Context<string>;
    SearchParamsContext: React.Context<URLSearchParams>;
  };

const { AppRouterContext } = appRouterContextMod as {
  AppRouterContext: React.Context<{
    back(): void;
    forward(): void;
    refresh(): void;
    push(href: string): void;
    replace(href: string, options?: { scroll?: boolean }): void;
    prefetch(href: string): void;
  }>;
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function withSsrWindowStub<T>(fn: () => T): T {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
  if (!descriptor) {
    Object.defineProperty(globalThis, 'window', {
      value: {
        addEventListener() {},
        removeEventListener() {},
      },
      configurable: true,
      writable: true,
    });
  }
  try {
    return fn();
  } finally {
    if (!descriptor) {
      Reflect.deleteProperty(globalThis, 'window');
    }
  }
}

function makeFixtureShop(overrides: Partial<Shop> = {}): Shop {
  return {
    id: 'shop-preview-1',
    owner_id: 'owner-preview-1',
    slug: 'pho-saved-demo',
    name: 'Phở Saved Demo',
    vertical: 'fnb',
    logo_url: null,
    cover_urls: [],
    currency: 'VND',
    tagline_i18n: { vi: 'Hương vị đã lưu', en: 'Saved flavor' },
    description_i18n: { vi: 'Mô tả đã lưu', en: 'Saved description' },
    address: '123 Đường Demo, Hội An',
    city: 'Hội An',
    phone_contact: '0901234567',
    zalo_phone: null,
    google_maps_url: 'https://maps.example.test/pho-saved-demo',
    google_review_url: 'https://reviews.example.test/pho-saved-demo',
    wifi_info: { ssid: 'PhoDemoWiFi', password: 'saved-wifi-pass' },
    supported_langs: ['vi', 'en'],
    theme_config: {
      primaryColor: '#10b981',
      layout: 'list',
      backgroundStyle: 'clean',
      welcomePopup: {
        enabled: true,
        title: 'Ưu đãi đã lưu',
        content: 'Giảm 10%',
        ctaText: 'Xem thực đơn',
      },
    },
    opening_hours: {
      mon: { open: '00:00', close: '23:59', closed: false },
      tue: { open: '00:00', close: '23:59', closed: false },
      wed: { open: '00:00', close: '23:59', closed: false },
      thu: { open: '00:00', close: '23:59', closed: false },
      fri: { open: '00:00', close: '23:59', closed: false },
      sat: { open: '00:00', close: '23:59', closed: false },
      sun: { open: '00:00', close: '23:59', closed: false },
    },
    is_published: true,
    created_at: '2026-11-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeFixtureCategory(): Category {
  return {
    id: 'cat-preview-1',
    shop_id: 'shop-preview-1',
    name_i18n: { vi: 'Món chính', en: 'Main dishes' },
    sort_order: 1,
    is_active: true,
  };
}

function makeFixtureItem(): CatalogItem {
  return {
    id: 'item-preview-1',
    shop_id: 'shop-preview-1',
    category_id: 'cat-preview-1',
    name_i18n: { vi: 'Phở bò tái', en: 'Rare beef pho' },
    desc_i18n: { vi: 'Nước dùng ninh xương', en: 'Slow-simmered broth' },
    price: 55000,
    options_json: [],
    is_available: true,
    is_featured: true,
    view_count: 10,
    sort_order: 1,
  };
}

function makeFixtureTable(): ShopTable {
  return {
    id: 'tbl-preview-1',
    shop_id: 'shop-preview-1',
    name: 'Bàn 01',
    table_code: 'B01',
    section: 'Tầng 1',
    capacity: 4,
    is_active: true,
    is_archived: false,
    sort_order: 1,
    created_at: '2026-11-01T00:00:00.000Z',
  };
}

function renderMenuRouteHtml(input: {
  slug: string;
  search?: string;
  coordinator: StorefrontMenuCoordinator;
}): string {
  const router = {
    back() {},
    forward() {},
    refresh() {},
    push() {},
    replace() {},
    prefetch() {},
  };
  const searchParams = new URLSearchParams(input.search ?? '');
  return withSsrWindowStub(() =>
    renderToStaticMarkup(
      React.createElement(
        AppI18nProvider,
        null,
        React.createElement(
          AppRouterContext.Provider,
          { value: router },
          React.createElement(
            PathnameContext.Provider,
            { value: `/s/${input.slug}/menu` },
            React.createElement(
              PathParamsContext.Provider,
              { value: { slug: input.slug } },
              React.createElement(
                SearchParamsContext.Provider,
                { value: searchParams },
                React.createElement(
                  StorefrontMenuCoordinatorContext.Provider,
                  { value: input.coordinator },
                  React.createElement(StorefrontMenuPage)
                )
              )
            )
          )
        )
      )
    )
  );
}

function renderDoorRouteHtml(input: {
  slug: string;
  search?: string;
  coordinator: StorefrontDoorCoordinator;
}): string {
  const router = {
    back() {},
    forward() {},
    refresh() {},
    push() {},
    replace() {},
    prefetch() {},
  };
  const searchParams = new URLSearchParams(input.search ?? '');
  return withSsrWindowStub(() =>
    renderToStaticMarkup(
      React.createElement(
        AppI18nProvider,
        null,
        React.createElement(
          AppRouterContext.Provider,
          { value: router },
          React.createElement(
            PathnameContext.Provider,
            { value: `/s/${input.slug}` },
            React.createElement(
              PathParamsContext.Provider,
              { value: { slug: input.slug } },
              React.createElement(
                SearchParamsContext.Provider,
                { value: searchParams },
                React.createElement(
                  StorefrontDoorCoordinatorContext.Provider,
                  { value: input.coordinator },
                  React.createElement(StorefrontDoorPage)
                )
              )
            )
          )
        )
      )
    )
  );
}

test('saved storefront preview URL builders, same-shop path validator, and query preservation', () => {
  assert.equal(
    buildSavedStorefrontPreviewUrl('pho-saved-demo'),
    '/s/pho-saved-demo/menu?src=table&preview=readonly'
  );
  assert.equal(
    buildPublicStorefrontMenuUrl('pho-saved-demo'),
    '/s/pho-saved-demo/menu?src=table'
  );
  assert.equal(normalizeSafePreviewSlug('../other-shop'), null);
  assert.equal(normalizeSafePreviewSlug('shop/menu?x=1'), null);
  assert.equal(normalizeSafePreviewSlug('   '), null);
  assert.equal(buildSavedStorefrontPreviewUrl('../evil'), null);

  assert.equal(isStorefrontReadOnlyPreview('src=table&preview=readonly'), true);
  assert.equal(isStorefrontReadOnlyPreview('preview=READONLY'), true);
  assert.equal(isStorefrontReadOnlyPreview('src=table'), false);
  assert.equal(isStorefrontReadOnlyPreview('preview=draft'), false);

  assert.equal(
    appendStorefrontReadOnlyPreviewParam('/s/pho-saved-demo?lang=en', true),
    '/s/pho-saved-demo?lang=en&preview=readonly'
  );
  assert.equal(
    appendStorefrontReadOnlyPreviewParam('/s/pho-saved-demo?lang=en', false),
    '/s/pho-saved-demo?lang=en'
  );

  // Same-shop path checks block escaping to another shop or app routes
  assert.equal(isAllowedSavedPreviewPath('/s/pho-saved-demo', 'pho-saved-demo'), true);
  assert.equal(isAllowedSavedPreviewPath('/s/pho-saved-demo/menu', 'pho-saved-demo'), true);
  assert.equal(isAllowedSavedPreviewPath('/s/other-shop/menu', 'pho-saved-demo'), false);
  assert.equal(isAllowedSavedPreviewPath('/explore', 'pho-saved-demo'), false);
  assert.equal(isAllowedSavedPreviewPath('/', 'pho-saved-demo'), false);
  assert.equal(isAllowedSavedPreviewPath('/dashboard/settings', 'pho-saved-demo'), false);

  // Takeaway and canonical slug redirects preserve preview=readonly
  const takeawayUrl = buildStorefrontTakeawayUrl({
    shopSlug: 'pho-saved-demo',
    searchParams: 'src=table&tableId=tbl-1&sig=bad&preview=readonly&lang=en',
    locale: 'en',
  });
  assert.equal(isStorefrontReadOnlyPreview(takeawayUrl.split('?')[1]), true);
  assert.match(takeawayUrl, /table=takeaway/);

  const canonical = resolveStorefrontCanonicalRedirect({
    requestedSlug: 'old-slug',
    canonicalSlug: 'pho-saved-demo',
    view: 'menu',
    searchParams: 'src=table&preview=readonly',
  });
  assert.equal(canonical?.isAlias, true);
  assert.equal(
    canonical?.canonicalUrl,
    '/s/pho-saved-demo/menu?src=table&preview=readonly'
  );

  assert.equal(STOREFRONT_PREVIEW_VIEWPORTS.mobile.width, 390);
  assert.equal(STOREFRONT_PREVIEW_VIEWPORTS.desktop.width, 1280);

  for (const locale of ALL_LOCALES) {
    const copy = getStorefrontReadOnlyCopy(locale);
    assert.ok(copy.bannerBadge.length > 0, `bannerBadge missing for ${locale}`);
    assert.ok(copy.bannerText.length > 0, `bannerText missing for ${locale}`);
    assert.ok(copy.orderDisabledNotice.length > 0, `orderDisabledNotice missing for ${locale}`);
    assert.ok(copy.orderDisabledButton.length > 0, `orderDisabledButton missing for ${locale}`);
    assert.ok(
      copy.serviceRequestDisabledNotice.length > 0,
      `serviceRequestDisabledNotice missing for ${locale}`
    );
  }
});

test('installStorefrontReadOnlyWindowGuard blocks all non-GET/HEAD requests, sendBeacon, XHR, and form submits', async () => {
  assert.equal(isSafeHttpReadMethod('GET'), true);
  assert.equal(isSafeHttpReadMethod('HEAD'), true);
  assert.equal(isSafeHttpReadMethod('get'), true);
  assert.equal(isSafeHttpReadMethod('POST'), false);
  assert.equal(isSafeHttpReadMethod('PUT'), false);
  assert.equal(isSafeHttpReadMethod('PATCH'), false);
  assert.equal(isSafeHttpReadMethod('DELETE'), false);

  const networkLedger: Array<{ method: string; url: string }> = [];
  const originalFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const method =
      init?.method ??
      (input instanceof Request ? input.method : 'GET');
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    networkLedger.push({ method: method.toUpperCase(), url });
    return jsonResponse({ ok: true });
  };

  let beaconCalled = 0;
  const originalSendBeacon = () => {
    beaconCalled += 1;
    return true;
  };

  const xhrSent: Array<{ method: string; url: string }> = [];
  class FakeXhr {
    private m = 'GET';
    private u = '';
    public errorEvents = 0;
    open(method: string, url: string | URL) {
      this.m = method;
      this.u = String(url);
    }
    send() {
      xhrSent.push({ method: this.m, url: this.u });
    }
    dispatchEvent(ev: Event) {
      if (ev.type === 'error') this.errorEvents += 1;
      return true;
    }
  }

  const submitListeners: Array<(e: Event) => void> = [];
  const fakeWindow = {
    fetch: originalFetch,
    navigator: { sendBeacon: originalSendBeacon },
    XMLHttpRequest: FakeXhr,
    document: {
      addEventListener(type: string, cb: (e: Event) => void) {
        if (type === 'submit') submitListeners.push(cb);
      },
      removeEventListener(type: string, cb: (e: Event) => void) {
        if (type === 'submit') {
          const idx = submitListeners.indexOf(cb);
          if (idx >= 0) submitListeners.splice(idx, 1);
        }
      },
    },
  } as unknown as Window & typeof globalThis;

  const uninstallA = installStorefrontReadOnlyWindowGuard(fakeWindow);
  const uninstallB = installStorefrontReadOnlyWindowGuard(fakeWindow);

  // GET and HEAD still reach underlying fetch
  const getRes = await fakeWindow.fetch('/api/shops?slug=pho-saved-demo');
  assert.equal(getRes.status, 200);
  const headRes = await fakeWindow.fetch('/api/shops?slug=pho-saved-demo', {
    method: 'HEAD',
  });
  assert.equal(headRes.status, 200);

  // All mutating HTTP verbs are blocked before reaching original fetch
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const blocked = await fakeWindow.fetch('/api/orders', { method });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.headers.get('X-Qlaok-Preview-Blocked'), '1');
    const body = (await blocked.json()) as { code?: string };
    assert.equal(body.code, 'PREVIEW_READ_ONLY');

    const reqBlocked = await fakeWindow.fetch(
      new Request('http://localhost/api/analytics/track', { method })
    );
    assert.equal(reqBlocked.status, 403);
  }

  // sendBeacon is blocked
  assert.equal(fakeWindow.navigator.sendBeacon('/api/analytics/track', '{}'), false);
  assert.equal(beaconCalled, 0);

  // XHR POST/PATCH/DELETE blocked; GET allowed
  const xhrPost = new FakeXhr();
  xhrPost.open('POST', '/api/service-requests');
  xhrPost.send();
  assert.equal(xhrPost.errorEvents, 1);

  const xhrGet = new FakeXhr();
  xhrGet.open('GET', '/api/tables?shopId=shop-preview-1');
  xhrGet.send();

  // Direct form submit event is prevented & stopped
  let defaultPrevented = false;
  let stoppedImmediate = false;
  const fakeSubmitEvent = {
    preventDefault() {
      defaultPrevented = true;
    },
    stopImmediatePropagation() {
      stoppedImmediate = true;
    },
  } as unknown as Event;
  assert.equal(submitListeners.length, 1);
  submitListeners[0](fakeSubmitEvent);
  assert.equal(defaultPrevented, true);
  assert.equal(stoppedImmediate, true);

  // Request ledger contains ZERO non-GET/HEAD requests
  assert.deepEqual(
    networkLedger.filter((r) => !isSafeHttpReadMethod(r.method)),
    []
  );
  assert.equal(networkLedger.length, 2);
  assert.deepEqual(xhrSent, [
    { method: 'GET', url: '/api/tables?shopId=shop-preview-1' },
  ]);

  // First uninstall keeps guard active due to ref-count; second uninstall cleanly restores everything
  uninstallA();
  const stillBlocked = await fakeWindow.fetch('/api/orders', { method: 'POST' });
  assert.equal(stillBlocked.status, 403);

  uninstallB();
  assert.equal(submitListeners.length, 0);
  const restoredPost = await fakeWindow.fetch('/api/orders', { method: 'POST' });
  assert.equal(restoredPost.status, 200);
  assert.equal(fakeWindow.navigator.sendBeacon('/api/analytics/track', '{}'), true);
  assert.equal(beaconCalled, 1);
});

test('menu and door coordinators emit zero analytics POSTs and zero sessionStorage writes in read-only preview mode', async () => {
  const shop = makeFixtureShop();
  const category = makeFixtureCategory();
  const item = makeFixtureItem();
  const table = makeFixtureTable();

  const previewRequests: Array<{ method: string; url: string }> = [];
  let previewPopupStorageWrites = 0;

  const previewMenuCoord = createStorefrontMenuCoordinator({
    initialSlug: shop.slug,
    readOnlyPreview: true,
    fetchImpl: async (input, init) => {
      const url = String(input);
      const method = (init?.method || 'GET').toUpperCase();
      previewRequests.push({ method, url });
      if (url.startsWith('/api/shops')) {
        return jsonResponse({
          shop,
          categories: [category],
          items: [item],
          tables: [table],
          ownerPlan: 'premium',
          tableQrVerified: true,
        });
      }
      throw new Error(`Unexpected request in preview menu coordinator: ${method} ${url}`);
    },
    markWelcomePopupSeen: () => {
      previewPopupStorageWrites += 1;
    },
  });

  await previewMenuCoord.navigate({
    slug: shop.slug,
    searchParams: 'src=table&preview=readonly',
    srcParam: 'table',
  });
  previewMenuCoord.closePromoPopup();

  assert.equal(
    previewRequests.filter((r) => r.method !== 'GET' && r.method !== 'HEAD').length,
    0
  );
  assert.equal(previewPopupStorageWrites, 0);
  assert.equal(previewMenuCoord.getSnapshot().shop?.slug, shop.slug);

  const previewDoorRequests: Array<{ method: string; url: string }> = [];
  let previewDoorPopupWrites = 0;
  const previewDoorCoord = createStorefrontDoorCoordinator({
    initialSlug: shop.slug,
    readOnlyPreview: true,
    fetchImpl: async (input, init) => {
      const url = String(input);
      const method = (init?.method || 'GET').toUpperCase();
      previewDoorRequests.push({ method, url });
      if (url.startsWith('/api/shops')) {
        return jsonResponse({
          shop,
          items: [item],
          posts: [],
          ownerPlan: 'premium',
        });
      }
      throw new Error(`Unexpected request in preview door coordinator: ${method} ${url}`);
    },
    markWelcomePopupSeen: () => {
      previewDoorPopupWrites += 1;
    },
  });

  await previewDoorCoord.navigate({
    slug: shop.slug,
    searchParams: 'preview=readonly',
  });
  previewDoorCoord.closePromoPopup();

  assert.equal(
    previewDoorRequests.filter((r) => r.method !== 'GET' && r.method !== 'HEAD').length,
    0
  );
  assert.equal(previewDoorPopupWrites, 0);

  // Verify normal public storefront WITHOUT preview=readonly still fires scan_table & scan_door analytics
  const publicAnalytics: string[] = [];
  const publicMenuCoord = createStorefrontMenuCoordinator({
    initialSlug: shop.slug,
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.startsWith('/api/shops')) {
        return jsonResponse({
          shop,
          categories: [category],
          items: [item],
          tables: [table],
          ownerPlan: 'premium',
        });
      }
      if (url === '/api/analytics/track' && init?.method === 'POST') {
        publicAnalytics.push(String(init.body));
        return jsonResponse({ ok: true });
      }
      return jsonResponse({});
    },
  });
  await publicMenuCoord.navigate({
    slug: shop.slug,
    searchParams: 'src=table',
    srcParam: 'table',
  });
  assert.equal(publicAnalytics.length, 1);
  assert.match(publicAnalytics[0], /"event_type":"scan_table"/);
});

test('SSR storefront menu, door, and order modal enforce read-only UI affordances and preserve same-shop preview links', async () => {
  const shop = makeFixtureShop();
  const category = makeFixtureCategory();
  const item = makeFixtureItem();
  const table = makeFixtureTable();

  const menuCoord = createStorefrontMenuCoordinator({
    initialSlug: shop.slug,
    readOnlyPreview: true,
    fetchImpl: async () =>
      jsonResponse({
        shop,
        categories: [category],
        items: [item],
        tables: [table],
        ownerPlan: 'premium',
        tableQrVerified: true,
      }),
  });
  await menuCoord.navigate({
    slug: shop.slug,
    searchParams: `src=table&tableId=${table.id}&sig=signed-demo&preview=readonly`,
    tableId: table.id,
    sig: 'signed-demo',
    srcParam: 'table',
  });

  const menuPreviewHtml = renderMenuRouteHtml({
    slug: shop.slug,
    search: `src=table&tableId=${table.id}&sig=signed-demo&preview=readonly`,
    coordinator: menuCoord,
  });
  assert.match(menuPreviewHtml, /data-testid="storefront-readonly-banner"/);
  assert.match(
    menuPreviewHtml,
    new RegExp(`href="/s/${shop.slug}\\?lang=vi&amp;preview=readonly"`)
  );
  assert.match(
    menuPreviewHtml,
    /data-testid="menu-service-request-call-staff"[^>]*\sdisabled=""/
  );
  assert.match(
    menuPreviewHtml,
    /data-testid="menu-service-request-request-bill"[^>]*\sdisabled=""/
  );
  assert.match(menuPreviewHtml, /data-testid="menu-service-request-readonly-notice"/);

  // Normal public menu route (without preview=readonly) must NOT show read-only banner or disable service actions
  const menuPublicHtml = renderMenuRouteHtml({
    slug: shop.slug,
    search: `src=table&tableId=${table.id}&sig=signed-demo`,
    coordinator: menuCoord,
  });
  assert.doesNotMatch(menuPublicHtml, /data-testid="storefront-readonly-banner"/);
  assert.doesNotMatch(
    menuPublicHtml,
    /data-testid="menu-service-request-call-staff"[^>]*\sdisabled=""/
  );

  // Door page in read-only preview mode preserves preview=readonly on menu links and disables external/home escape links
  const doorCoord = createStorefrontDoorCoordinator({
    initialSlug: shop.slug,
    readOnlyPreview: true,
    fetchImpl: async () =>
      jsonResponse({
        shop,
        items: [item],
        posts: [],
        ownerPlan: 'premium',
      }),
  });
  await doorCoord.navigate({
    slug: shop.slug,
    searchParams: 'preview=readonly',
  });

  const doorPreviewHtml = renderDoorRouteHtml({
    slug: shop.slug,
    search: 'preview=readonly',
    coordinator: doorCoord,
  });
  assert.match(doorPreviewHtml, /data-testid="storefront-readonly-banner"/);
  assert.match(
    doorPreviewHtml,
    new RegExp(`href="/s/${shop.slug}/menu\\?src=door&amp;lang=vi&amp;preview=readonly"`)
  );
  assert.doesNotMatch(doorPreviewHtml, /href="\/"/);
  assert.doesNotMatch(doorPreviewHtml, /href="tel:/);
  assert.doesNotMatch(doorPreviewHtml, /href="https:\/\/maps\.example\.test/);

  // ShowToStaffModal in read-only preview disables submit and shows localized notice; hides edit/cancel in tracker
  const cart: CartSelection[] = [
    {
      item,
      quantity: 2,
      selectedChoices: [],
      customNote: '',
      quickTags: [],
    },
  ];
  const modalPreviewHtml = withSsrWindowStub(() =>
    renderToStaticMarkup(
      React.createElement(ShowToStaffModal, {
        isOpen: true,
        onClose() {},
        shop,
        locale: 'vi',
        cart,
        tables: [table],
        isTakeawaySelected: true,
        isReadOnlyPreview: true,
        onUpdateQuantity() {},
        onClearCart() {},
      })
    )
  );
  assert.match(modalPreviewHtml, /data-testid="modal-readonly-preview-notice"/);
  assert.match(modalPreviewHtml, /data-testid="modal-submit-order-btn"[^>]*\sdisabled=""/);
  assert.match(modalPreviewHtml, /Chỉ xem trước/);

  const activeOrder: ShopOrder = {
    id: 'order-1',
    shop_id: shop.id,
    order_code: 'ORD-100',
    table_label: 'Bàn 01',
    items: [],
    subtotal_amount: 55000,
    discount_amount: 0,
    total_amount: 55000,
    status: 'new',
    payment_method: 'cash',
    payment_status: 'unpaid',
    source: 'qr_table',
    visitor_lang: 'vi',
    tracking_token: 'tok-1',
    created_at: '2026-11-25T10:00:00.000Z',
    updated_at: '2026-11-25T10:00:00.000Z',
  };
  const trackerPreviewHtml = withSsrWindowStub(() =>
    renderToStaticMarkup(
      React.createElement(ShowToStaffModal, {
        isOpen: true,
        onClose() {},
        shop,
        locale: 'en',
        cart: [],
        activeOrderProp: activeOrder,
        isReadOnlyPreview: true,
        onEditOrder() {},
        onUpdateQuantity() {},
        onClearCart() {},
      })
    )
  );
  assert.doesNotMatch(trackerPreviewHtml, /data-testid="guest-order-cancel-btn"/);
  assert.doesNotMatch(trackerPreviewHtml, /Edit Order/);
});

test('RightPreviewSidebar uses persisted savedSlug (never draft slug), keeps external Open link, and has no storage persistence for preview mode', () => {
  const draftShop = makeFixtureShop({
    slug: 'unsaved-draft-slug-edit',
    name: 'Unsaved Draft Shop Name',
  });

  const sidebarHtml = withSsrWindowStub(() =>
    renderToStaticMarkup(
      React.createElement(
        AppI18nProvider,
        null,
        React.createElement(RightPreviewSidebar, {
          shop: draftShop,
          savedSlug: 'pho-saved-demo',
          savedShopName: 'Phở Saved Demo',
          items: [makeFixtureItem()],
          isOpen: true,
          onToggle() {},
        })
      )
    )
  );

  // Both tabs exist, Draft is default selected, Saved panel is hidden until switched
  assert.match(sidebarHtml, /role="tab"[^>]*aria-selected="true"[^>]*data-testid="preview-mode-tab-draft"/);
  assert.match(sidebarHtml, /role="tab"[^>]*aria-selected="false"[^>]*data-testid="preview-mode-tab-saved"/);
  assert.match(sidebarHtml, /data-testid="preview-panel-draft"/);
  assert.match(sidebarHtml, /<div[^>]*hidden=""[^>]*data-testid="preview-panel-saved"/);

  // External Open link keeps /s/{savedSlug}/menu?src=table and NEVER uses draft slug
  assert.match(
    sidebarHtml,
    /href="\/s\/pho-saved-demo\/menu\?src=table"[^>]*data-testid="preview-open-external-link"/
  );
  assert.doesNotMatch(sidebarHtml, /unsaved-draft-slug-edit/);

  // Saved panel includes explicit read-only notice, mobile/desktop viewport controls, and reload button
  assert.match(sidebarHtml, /data-testid="saved-preview-readonly-notice"/);
  assert.match(sidebarHtml, /data-testid="preview-viewport-mobile"/);
  assert.match(sidebarHtml, /data-testid="preview-viewport-desktop"/);
  assert.match(sidebarHtml, /data-testid="saved-preview-reload"/);

  // Verify settings and posts pages wire persisted activeShop.slug / activeShop.name and sidebar never persists previewMode
  const rootDir = process.cwd();
  const sidebarSource = fs.readFileSync(
    path.join(rootDir, 'src/components/dashboard/RightPreviewSidebar.tsx'),
    'utf8'
  );
  assert.doesNotMatch(sidebarSource, /localStorage|sessionStorage|document\.cookie/);

  const settingsSource = fs.readFileSync(
    path.join(rootDir, 'src/app/(dashboard)/dashboard/settings/page.tsx'),
    'utf8'
  );
  assert.match(settingsSource, /savedSlug=\{activeShop\.slug\}/);
  assert.match(settingsSource, /savedShopName=\{activeShop\.name\}/);

  const postsSource = fs.readFileSync(
    path.join(rootDir, 'src/app/(dashboard)/dashboard/posts/page.tsx'),
    'utf8'
  );
  assert.match(postsSource, /savedSlug=\{activeShop\.slug\}/);
  assert.match(postsSource, /savedShopName=\{activeShop\.name\}/);
});
