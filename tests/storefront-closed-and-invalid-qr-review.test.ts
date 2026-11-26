import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import hooksClientContextMod from 'next/dist/shared/lib/hooks-client-context.shared-runtime.js';
import appRouterContextMod from 'next/dist/shared/lib/app-router-context.shared-runtime.js';
import StorefrontMenuPage from '../src/app/(storefront)/s/[slug]/menu/page';
import { ShowToStaffModal } from '../src/components/storefront/ShowToStaffModal';
import { POST as postOrders } from '../src/app/api/orders/route';
import {
  ALL_LOCALES,
  getGuestOrderLabels,
  localizeGuestOrderError,
  localizeStorefrontTableError,
  UI_LABELS,
} from '../src/lib/i18n-helper';
import {
  buildStorefrontMenuUrl,
  buildStorefrontTakeawayUrl,
  canUseStorefrontTableServiceActions,
  createScopedTableQrVerification,
  resolveStorefrontMenuTableState,
  resolveTableSelection,
} from '../src/lib/table-helpers';
import {
  createStorefrontMenuCoordinator,
  StorefrontMenuCoordinatorContext,
  type StorefrontMenuBundleResponse,
  type StorefrontMenuCoordinator,
} from '../src/lib/storefront-navigation-state';
import {
  resetMposStoreForTests,
  setOpeningHoursEnforcementForTests,
} from '../src/lib/mpos-store';
import {
  setShopTablesDbClientForTests,
  setShopTablesFileForTests,
  signTableQr,
} from '../src/lib/shop-tables';
import { setSupabaseDbClientForTests } from '../src/lib/db';
import { getGuestOrderIdempotencyKey } from '../src/lib/guest-order-idempotency';
import { resetRequestRateLimitersForTests } from '../src/lib/request-rate-limit';
import type {
  CartSelection,
  CatalogItem,
  Category,
  OpeningHours,
  Shop,
  ShopTable,
  SupportedLocale,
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

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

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

function renderMenuRouteHtml(input: {
  slug: string;
  search?: string;
  coordinator: StorefrontMenuCoordinator;
  onReplace?: (href: string) => void;
}): string {
  const router = {
    back() {},
    forward() {},
    refresh() {},
    push() {},
    replace(href: string) {
      input.onReplace?.(href);
    },
    prefetch() {},
  };
  const searchParams = new URLSearchParams(input.search ?? '');
  return withSsrWindowStub(() =>
    renderToStaticMarkup(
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
  );
}

const ALWAYS_OPEN_HOURS: OpeningHours = {
  mon: { open: '00:00', close: '23:59', closed: false },
  tue: { open: '00:00', close: '23:59', closed: false },
  wed: { open: '00:00', close: '23:59', closed: false },
  thu: { open: '00:00', close: '23:59', closed: false },
  fri: { open: '00:00', close: '23:59', closed: false },
  sat: { open: '00:00', close: '23:59', closed: false },
  sun: { open: '00:00', close: '23:59', closed: false },
};

const ALWAYS_CLOSED_HOURS: OpeningHours = {
  mon: { open: '08:00', close: '22:00', closed: true },
  tue: { open: '08:00', close: '22:00', closed: true },
  wed: { open: '08:00', close: '22:00', closed: true },
  thu: { open: '08:00', close: '22:00', closed: true },
  fri: { open: '08:00', close: '22:00', closed: true },
  sat: { open: '08:00', close: '22:00', closed: true },
  sun: { open: '08:00', close: '22:00', closed: true },
};

const SAMPLE_SHOP: Shop = {
  id: 'shop-pho-closed-qr',
  owner_id: 'owner-1',
  slug: 'pho-hoi-an',
  name: 'Phở Hội An',
  vertical: 'fnb',
  tagline_i18n: { vi: 'Phở truyền thống', en: 'Traditional Pho' },
  description_i18n: { vi: 'Nước dùng đậm đà', en: 'Rich broth' },
  logo_url: '',
  cover_urls: [],
  google_maps_url: '',
  google_review_url: '',
  wifi_info: { ssid: '', password: '' },
  theme_config: {
    primaryColor: '#10b981',
    layout: 'grid',
    welcomePopup: {
      enabled: true,
      title: 'Chào mừng',
      content: 'Ưu đãi đặc biệt',
      ctaText: 'Xem ngay',
    },
  },
  supported_langs: ALL_LOCALES,
  currency: 'VND',
  city: 'Hội An',
  address: '12 Trần Phú',
  phone_contact: '0905111222',
  zalo_phone: '0905111222',
  opening_hours: ALWAYS_OPEN_HOURS,
  is_published: true,
};

const SAMPLE_CATEGORIES: Category[] = [
  {
    id: 'cat-1',
    shop_id: SAMPLE_SHOP.id,
    name_i18n: { vi: 'Phở', en: 'Pho', ko: '쌀국수' },
    sort_order: 1,
    is_active: true,
  },
];

const SAMPLE_ITEM: CatalogItem = {
  id: 'item-pho-1',
  shop_id: SAMPLE_SHOP.id,
  category_id: 'cat-1',
  name_i18n: { vi: 'Phở Bò Đặc Biệt', en: 'Special Beef Pho', ko: '스페셜 소고기 쌀국수' },
  desc_i18n: { vi: 'Tái nạm gầu' },
  price: 65000,
  options_json: [],
  is_available: true,
  is_featured: true,
  view_count: 10,
  sort_order: 1,
};

const SAMPLE_CART: CartSelection[] = [
  {
    item: SAMPLE_ITEM,
    quantity: 1,
    selectedChoices: [],
    customNote: '',
    quickTags: [],
  },
];

const SAMPLE_TABLES: ShopTable[] = [
  {
    id: 'tbl-pho-01',
    shop_id: SAMPLE_SHOP.id,
    table_code: 'T01',
    name: 'Bàn 01',
    section: 'Tầng 1',
    capacity: 4,
    sort_order: 1,
    is_active: true,
    is_archived: false,
  },
  {
    id: 'tbl-pho-inactive',
    shop_id: SAMPLE_SHOP.id,
    table_code: 'T02',
    name: 'Bàn 02',
    section: 'Tầng 1',
    capacity: 4,
    sort_order: 2,
    is_active: false,
    is_archived: false,
  },
];

// ============================================================================
// Vikunja Task 22: Closed shop cart must never promise takeaway can submit
// ============================================================================

test('Task 22: ShowToStaffModal on a closed shop never promises takeaway can submit across all 8 locales (even with 0 active tables)', () => {
  for (const locale of ALL_LOCALES) {
    const labels = UI_LABELS[locale];
    const guestLabels = getGuestOrderLabels(locale);

    for (const tables of [[], SAMPLE_TABLES]) {
      const closedHtml = renderToStaticMarkup(
        React.createElement(ShowToStaffModal, {
          isOpen: true,
          onClose() {},
          shop: { ...SAMPLE_SHOP, opening_hours: ALWAYS_CLOSED_HOURS },
          locale,
          cart: SAMPLE_CART,
          tables,
          isShopClosed: true,
          isTakeawaySelected: tables.length === 0,
          onUpdateQuantity() {},
          onClearCart() {},
        })
      );

      assert.ok(
        closedHtml.includes('data-testid="modal-shop-closed-notice"'),
        `${locale}: closed cart modal must show closed notice`
      );
      assert.ok(
        closedHtml.includes(escapeHtmlText(guestLabels.shopClosedSubmitDisabled)),
        `${locale}: closed cart modal must include closed submit disabled message`
      );
      assert.ok(
        closedHtml.includes(escapeHtmlText(guestLabels.errorShopClosed)),
        `${locale}: closed cart modal hint must state the shop is closed and cannot accept orders`
      );
      assert.equal(
        closedHtml.includes(escapeHtmlText(labels.noActiveTablesTakeawayHint)),
        false,
        `${locale}: closed cart modal must NEVER render noActiveTablesTakeawayHint promising takeaway can submit`
      );
      assert.equal(
        closedHtml.includes(escapeHtmlText(guestLabels.rescanTableQrHint)),
        false,
        `${locale}: closed cart modal must NEVER render rescanTableQrHint promising ordering while closed`
      );
      assert.equal(
        closedHtml.includes(escapeHtmlText(labels.showToStaffSub)),
        false,
        `${locale}: closed cart modal header must not invite sending order to counter`
      );
      assert.match(
        closedHtml,
        /<button[^>]*disabled=""[^>]*>[\s\S]*?<\/button>/,
        `${locale}: primary submit button must remain disabled while shop is closed`
      );
    }

    // Open shop with 0 active tables still shows the takeaway hint
    const openNoTablesHtml = renderToStaticMarkup(
      React.createElement(ShowToStaffModal, {
        isOpen: true,
        onClose() {},
        shop: SAMPLE_SHOP,
        locale,
        cart: SAMPLE_CART,
        tables: [],
        isShopClosed: false,
        onUpdateQuantity() {},
        onClearCart() {},
      })
    );
    assert.ok(
      openNoTablesHtml.includes(escapeHtmlText(labels.noActiveTablesTakeawayHint)),
      `${locale}: open shop with 0 active tables should continue showing takeaway hint`
    );
  }
});

test('Task 22: StorefrontMenuPage when shop is closed replaces ordering hints with closed-shop notice', async () => {
  const closedShop: Shop = {
    ...SAMPLE_SHOP,
    opening_hours: ALWAYS_CLOSED_HOURS,
  };
  const coordinator = createStorefrontMenuCoordinator({
    initialSlug: closedShop.slug,
    fetchImpl: (async () =>
      jsonResponse({
        shop: closedShop,
        categories: SAMPLE_CATEGORIES,
        items: [SAMPLE_ITEM],
        tables: SAMPLE_TABLES,
        ownerPlan: 'premium',
        tableQrVerified: false,
      } satisfies StorefrontMenuBundleResponse)) as typeof fetch,
    hasSeenWelcomePopup: () => true,
    trackTableScan: () => {},
    onError: () => {},
  });

  await coordinator.navigate({
    slug: closedShop.slug,
    searchParams: 'src=table&tableId=bad-table&sig=bad-sig&lang=en',
    tableId: 'bad-table',
    sig: 'bad-sig',
    langParam: 'en',
    srcParam: 'table',
  });

  const html = renderMenuRouteHtml({
    slug: closedShop.slug,
    search: 'src=table&tableId=bad-table&sig=bad-sig&lang=en',
    coordinator,
  });

  const guestEn = getGuestOrderLabels('en');
  assert.ok(html.includes('data-testid="menu-shop-closed-banner"'));
  assert.ok(html.includes(guestEn.shopClosedSubmitDisabled));
  assert.equal(
    html.includes(guestEn.rescanTableQrHint),
    false,
    'closed storefront menu must not promise dine-in or takeaway ordering via rescanTableQrHint'
  );
});

test('Task 22: Server POST /api/orders still blocks guest takeaway orders with SHOP_CLOSED when shop is closed', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qlaok-closed-order-'));
  resetRequestRateLimitersForTests();
  resetMposStoreForTests();
  setShopTablesDbClientForTests(null, false);
  setShopTablesFileForTests(path.join(tmpDir, 'shop-tables.json'));
  setOpeningHoursEnforcementForTests(true);

  const closedShopId = 'shop-closed-server-check';
  const closedShopRow = {
    ...SAMPLE_SHOP,
    id: closedShopId,
    opening_hours: ALWAYS_CLOSED_HOURS,
  };
  const mockDb = {
    from(table: string) {
      if (table === 'shops') {
        const makeSingle = () => async () => ({ data: closedShopRow, error: null });
        return {
          select: () => ({
            eq: () => ({
              single: makeSingle(),
              maybeSingle: makeSingle(),
            }),
            limit: async () => ({
              data: [{ id: closedShopId }],
              error: null,
            }),
          }),
        };
      }
      if (table === 'categories') {
        return {
          select: () => ({
            eq: () => ({
              order: async () => ({
                data: [{ ...SAMPLE_CATEGORIES[0], shop_id: closedShopId }],
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'items') {
        return {
          select: () => ({
            eq: () => ({
              order: async () => ({
                data: [{ ...SAMPLE_ITEM, shop_id: closedShopId }],
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'profiles') {
        const makeProfile = () => async () => ({
          data: { id: SAMPLE_SHOP.owner_id, plan: 'premium', plan_expires_at: null },
          error: null,
        });
        return {
          select: () => ({
            eq: () => ({
              single: makeProfile(),
              maybeSingle: makeProfile(),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
              limit: async () => ({ data: [], error: null }),
            }),
            single: async () => ({ data: null, error: null }),
            maybeSingle: async () => ({ data: null, error: null }),
            order: async () => ({ data: [], error: null }),
          }),
        }),
      };
    },
  };

  setSupabaseDbClientForTests(mockDb);
  try {
    const takeawayIntent = {
      shop_id: closedShopId,
      table_id: null,
      table_label: 'Mang về',
      source: 'qr_table',
      visitor_lang: 'vi',
      expected_total: 65000,
      items: [
        {
          item_id: SAMPLE_ITEM.id,
          name_vi: SAMPLE_ITEM.name_i18n.vi,
          quantity: 1,
          unit_price: 65000,
          extra_price: 0,
          selected_choices: [],
        },
      ],
    };

    const res = await postOrders(
      new Request('http://localhost/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...takeawayIntent,
          idempotency_key: await getGuestOrderIdempotencyKey(takeawayIntent),
        }),
      })
    );
    const body = (await res.json()) as { code?: string; error?: string };
    assert.ok(res.status >= 400 && res.status < 500, `Unexpected status ${res.status}: ${JSON.stringify(body)}`);
    assert.equal(body.code, 'SHOP_CLOSED', `Unexpected response body: ${JSON.stringify(body)}`);
    assert.equal(
      localizeGuestOrderError({ code: body.code, error: body.error, status: res.status }, 'en'),
      getGuestOrderLabels('en').errorShopClosed
    );
  } finally {
    setSupabaseDbClientForTests(null);
    setOpeningHoursEnforcementForTests(null);
    setShopTablesFileForTests(null);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// Vikunja Task 28: Invalid table QR warning copy & Takeaway URL/state cleanup
// ============================================================================

test('Task 28: Invalid table QR warnings across all 8 locales only offer available actions (rescan valid QR or takeaway) and localizeStorefrontTableError round-trips every locale', () => {
  const forbiddenUnavailableActionPattern =
    /chọn bàn đang hoạt động|chọn bàn khác|chọn lại bàn|select an active table|select another table|이용 가능한 테이블|다른 테이블|利用可能なテーブル|別のテーブル|选择可用桌号|选择其他桌号|selecciona una mesa activa|selecciona otra mesa|seleziona un tavolo attivo|seleziona un altro tavolo|выберите активный стол|выберите другой стол/i;

  for (const locale of ALL_LOCALES) {
    const labels = UI_LABELS[locale];
    const guestLabels = getGuestOrderLabels(locale);

    const messages = [
      labels.selectTableBeforeSendError,
      labels.tableQrUnavailableTitle,
      labels.tableQrInvalidError,
      labels.tableInactiveError('Bàn 02'),
      labels.tableNotFoundError('T99'),
      guestLabels.errorTableInvalid,
      guestLabels.errorTableInactive,
    ];

    for (const msg of messages) {
      assert.doesNotMatch(
        msg,
        forbiddenUnavailableActionPattern,
        `${locale}: table QR warning must not offer non-existent "select another/active table" action: ${msg}`
      );
    }

    // Round-trip localization from EVERY source locale to EVERY target locale
    for (const targetLocale of ALL_LOCALES) {
      assert.equal(
        localizeStorefrontTableError(labels.tableQrInvalidError, targetLocale),
        UI_LABELS[targetLocale].tableQrInvalidError
      );
      assert.equal(
        localizeStorefrontTableError(
          labels.tableInactiveError('VIP 2'),
          targetLocale
        ),
        UI_LABELS[targetLocale].tableInactiveError('VIP 2')
      );
      assert.equal(
        localizeStorefrontTableError(
          labels.tableNotFoundError('T99'),
          targetLocale
        ),
        UI_LABELS[targetLocale].tableNotFoundError('T99')
      );
      assert.equal(
        localizeStorefrontTableError(labels.tablesLoadError, targetLocale),
        UI_LABELS[targetLocale].tablesLoadError
      );
    }
  }

  // Legacy VI/EN strings still localize cleanly instead of falling back to tablesLoadError
  assert.equal(
    localizeStorefrontTableError(
      'This table QR is invalid or does not belong to this shop. Please select an active table or Takeaway.',
      'vi'
    ),
    UI_LABELS.vi.tableQrInvalidError
  );
  assert.equal(
    localizeStorefrontTableError(
      'Bàn "Bàn 02" hiện đang tạm ngưng phục vụ. Vui lòng chọn bàn khác hoặc Mang về.',
      'en'
    ),
    UI_LABELS.en.tableInactiveError('Bàn 02')
  );
});

test('Task 28: buildStorefrontTakeawayUrl clears stale invalid QR identity while preserving unrelated params, language, and shop scope', () => {
  const cleanedFromInvalidQr = buildStorefrontTakeawayUrl({
    shopSlug: 'pho-hoi-an',
    searchParams:
      'src=table&tableId=bad-table&sig=tampered-sig&table=T99&lang=en&utm_source=flyer&promo=vip',
  });
  const parsed = new URL(cleanedFromInvalidQr, 'https://qlaok.example');
  assert.equal(parsed.pathname, '/s/pho-hoi-an/menu');
  assert.equal(parsed.searchParams.get('tableId'), null);
  assert.equal(parsed.searchParams.get('sig'), null);
  assert.equal(parsed.searchParams.get('src'), null);
  assert.equal(parsed.searchParams.get('table'), 'takeaway');
  assert.equal(parsed.searchParams.get('lang'), 'en');
  assert.equal(parsed.searchParams.get('utm_source'), 'flyer');
  assert.equal(parsed.searchParams.get('promo'), 'vip');

  // Syncs existing lang param to active visitor-chosen locale without inventing lang when absent
  const syncedLocaleUrl = buildStorefrontTakeawayUrl({
    shopSlug: 'pho-hoi-an',
    searchParams: 'src=table&tableId=bad&sig=bad&lang=en&ref=campaign',
    locale: 'ko',
  });
  const parsedSynced = new URL(syncedLocaleUrl, 'https://qlaok.example');
  assert.equal(parsedSynced.searchParams.get('lang'), 'ko');
  assert.equal(parsedSynced.searchParams.get('ref'), 'campaign');
  assert.equal(parsedSynced.searchParams.get('table'), 'takeaway');
  assert.equal(parsedSynced.searchParams.get('tableId'), null);
  assert.equal(parsedSynced.searchParams.get('sig'), null);

  // Preserves non-table src (e.g. src=door) and omits lang if not previously in URL
  const fromDoorUrl = buildStorefrontTakeawayUrl({
    shopSlug: 'pho-hoi-an',
    searchParams: 'src=door&utm_medium=poster',
    locale: 'ko',
  });
  const parsedDoor = new URL(fromDoorUrl, 'https://qlaok.example');
  assert.equal(parsedDoor.searchParams.get('src'), 'door');
  assert.equal(parsedDoor.searchParams.get('utm_medium'), 'poster');
  assert.equal(parsedDoor.searchParams.get('lang'), null);
  assert.equal(parsedDoor.searchParams.get('table'), 'takeaway');

  // Calling again on the already-cleaned URL is idempotent
  const repeatUrl = buildStorefrontTakeawayUrl({
    shopSlug: 'pho-hoi-an',
    searchParams: parsed.search,
  });
  assert.equal(
    repeatUrl,
    buildStorefrontMenuUrl({ shopSlug: 'pho-hoi-an', searchParams: parsed.search })
  );
});

test('Task 28: Selecting takeaway clears stale invalid QR state/URL so reload stays takeaway without warning, preserves language/params/popup state, and never bypasses QR verification', async () => {
  const fetchUrls: string[] = [];
  const tableScans: Array<{ shop_id: string; visitor_lang: SupportedLocale }> = [];

  const coordinator = createStorefrontMenuCoordinator({
    initialSlug: SAMPLE_SHOP.slug,
    fetchImpl: (async (input: RequestInfo | URL) => {
      const url = String(input);
      fetchUrls.push(url);
      const parsed = new URL(url, 'https://qlaok.example');
      const tableId = parsed.searchParams.get('tableId');
      const sig = parsed.searchParams.get('sig');
      return jsonResponse({
        shop: SAMPLE_SHOP,
        categories: SAMPLE_CATEGORIES,
        items: [SAMPLE_ITEM],
        tables: SAMPLE_TABLES,
        ownerPlan: 'premium',
        ...(tableId
          ? { tableQrVerified: tableId === 'tbl-pho-01' && sig === 'valid-hmac' }
          : {}),
      } satisfies StorefrontMenuBundleResponse);
    }) as typeof fetch,
    hasSeenWelcomePopup: () => false,
    trackTableScan: (payload) => {
      tableScans.push({
        shop_id: payload.shop_id,
        visitor_lang: payload.visitor_lang,
      });
    },
    onError: () => {},
  });

  // 1. Arrive on invalid table QR URL with unrelated params & lang=en
  const invalidSearch =
    'src=table&tableId=tbl-pho-01&sig=bad-sig&lang=en&utm_source=table_tent';
  await coordinator.navigate({
    slug: SAMPLE_SHOP.slug,
    searchParams: invalidSearch,
    tableId: 'tbl-pho-01',
    sig: 'bad-sig',
    langParam: 'en',
    srcParam: 'table',
  });
  assert.equal(fetchUrls.length, 1);
  assert.equal(coordinator.getSnapshot().tableQrVerification?.verified, false);
  assert.equal(coordinator.getSnapshot().locale, 'en');

  // Dismiss welcome popup and switch language to Korean in-session
  coordinator.closePromoPopup();
  coordinator.setLocale('ko');
  assert.equal(coordinator.getSnapshot().isPromoPopupOpen, false);
  assert.equal(coordinator.getSnapshot().locale, 'ko');

  const htmlInvalidQr = renderMenuRouteHtml({
    slug: SAMPLE_SHOP.slug,
    search: invalidSearch,
    coordinator,
  });
  assert.ok(htmlInvalidQr.includes('data-testid="menu-table-resolution-warning"'));
  assert.ok(htmlInvalidQr.includes(UI_LABELS.ko.tableQrInvalidError));

  // 2. User clicks Takeaway -> URL is rewritten via buildStorefrontTakeawayUrl
  const nextTakeawayUrl = buildStorefrontTakeawayUrl({
    shopSlug: SAMPLE_SHOP.slug,
    searchParams: invalidSearch,
    locale: coordinator.getSnapshot().locale,
  });
  const parsedTakeaway = new URL(nextTakeawayUrl, 'https://qlaok.example');
  assert.equal(parsedTakeaway.pathname, '/s/pho-hoi-an/menu');
  assert.equal(parsedTakeaway.searchParams.get('tableId'), null);
  assert.equal(parsedTakeaway.searchParams.get('sig'), null);
  assert.equal(parsedTakeaway.searchParams.get('src'), null);
  assert.equal(parsedTakeaway.searchParams.get('table'), 'takeaway');
  assert.equal(parsedTakeaway.searchParams.get('lang'), 'ko');
  assert.equal(parsedTakeaway.searchParams.get('utm_source'), 'table_tent');

  // Coordinator navigates to the cleaned takeaway URL on the same slug:
  // must clear stale tableQrVerification WITHOUT refetching, WITHOUT resetting locale, WITHOUT reopening popup.
  const takeawaySearch = parsedTakeaway.search.replace(/^\?/, '');
  await coordinator.navigate({
    slug: SAMPLE_SHOP.slug,
    searchParams: takeawaySearch,
    tableId: null,
    sig: null,
    table: 'takeaway',
    langParam: 'ko',
    srcParam: null,
  });
  assert.equal(
    fetchUrls.length,
    1,
    'clearing stale QR to takeaway on settled same slug must not trigger a full refetch'
  );
  assert.equal(coordinator.getSnapshot().tableQrVerification, null);
  assert.equal(coordinator.getSnapshot().locale, 'ko');
  assert.equal(coordinator.getSnapshot().isPromoPopupOpen, false);

  const htmlAfterTakeaway = renderMenuRouteHtml({
    slug: SAMPLE_SHOP.slug,
    search: takeawaySearch,
    coordinator,
  });
  assert.equal(
    htmlAfterTakeaway.includes('data-testid="menu-table-resolution-warning"'),
    false
  );
  assert.match(
    htmlAfterTakeaway,
    /aria-pressed="true"[^>]*data-testid="menu-table-chip-takeaway"/
  );

  // 3. Full page reload on the cleaned takeaway URL (brand-new coordinator, zero in-memory state)
  const reloadFetchUrls: string[] = [];
  const reloadScans: Array<{ shop_id: string; visitor_lang: SupportedLocale }> = [];
  const reloadedCoordinator = createStorefrontMenuCoordinator({
    initialSlug: SAMPLE_SHOP.slug,
    fetchImpl: (async (input: RequestInfo | URL) => {
      reloadFetchUrls.push(String(input));
      return jsonResponse({
        shop: SAMPLE_SHOP,
        categories: SAMPLE_CATEGORIES,
        items: [SAMPLE_ITEM],
        tables: SAMPLE_TABLES,
        ownerPlan: 'premium',
      } satisfies StorefrontMenuBundleResponse);
    }) as typeof fetch,
    hasSeenWelcomePopup: () => true,
    trackTableScan: (payload) => {
      reloadScans.push({
        shop_id: payload.shop_id,
        visitor_lang: payload.visitor_lang,
      });
    },
    onError: () => {},
  });

  await reloadedCoordinator.navigate({
    slug: SAMPLE_SHOP.slug,
    searchParams: takeawaySearch,
    tableId: null,
    sig: null,
    table: 'takeaway',
    langParam: 'ko',
    srcParam: null,
  });

  assert.deepEqual(reloadFetchUrls, ['/api/shops?slug=pho-hoi-an&view=menu']);
  assert.deepEqual(
    reloadScans,
    [],
    'reloading a takeaway URL must not emit a bogus scan_table event'
  );
  assert.equal(reloadedCoordinator.getSnapshot().locale, 'ko');
  assert.equal(reloadedCoordinator.getSnapshot().tableQrVerification, null);

  const htmlAfterReload = renderMenuRouteHtml({
    slug: SAMPLE_SHOP.slug,
    search: takeawaySearch,
    coordinator: reloadedCoordinator,
  });
  assert.equal(
    htmlAfterReload.includes('data-testid="menu-table-resolution-warning"'),
    false,
    'reloaded takeaway URL must not show invalid QR warning'
  );
  assert.match(
    htmlAfterReload,
    /aria-pressed="true"[^>]*data-testid="menu-table-chip-takeaway"/,
    'reloaded takeaway URL must remain in takeaway mode'
  );

  // 4. QR verification is NEVER bypassed:
  // (a) Combining an unsigned tableId with table=takeaway still fails verification
  const bypassedAttempt = resolveStorefrontMenuTableState({
    shopSlug: SAMPLE_SHOP.slug,
    shopId: SAMPLE_SHOP.id,
    tables: SAMPLE_TABLES,
    qrTableIdParam: 'tbl-pho-01',
    qrTableSigParam: null,
    qrTableParam: 'takeaway',
    verification: null,
    locale: 'en',
  });
  assert.equal(bypassedAttempt.lockedTable, null);
  assert.equal(bypassedAttempt.isTakeawaySelected, false);
  assert.equal(bypassedAttempt.error, UI_LABELS.en.tableQrInvalidError);

  // (b) Service actions remain disabled in takeaway mode
  assert.equal(
    canUseStorefrontTableServiceActions({
      lockedTable: null,
      tableQrVerified: null,
      isTakeawaySelected: true,
      error: null,
      qrTableSigParam: null,
    }),
    false
  );

  // (c) Valid signed QR still locks table and wins over any manual takeaway state
  const validVerification = createScopedTableQrVerification({
    shopSlug: SAMPLE_SHOP.slug,
    shopId: SAMPLE_SHOP.id,
    tableId: 'tbl-pho-01',
    sig: 'valid-hmac',
    tableQrVerified: true,
  });
  const validLockedState = resolveStorefrontMenuTableState({
    shopSlug: SAMPLE_SHOP.slug,
    shopId: SAMPLE_SHOP.id,
    tables: SAMPLE_TABLES,
    qrTableIdParam: 'tbl-pho-01',
    qrTableSigParam: 'valid-hmac',
    verification: validVerification,
    userTableChoice: {
      shopSlug: SAMPLE_SHOP.slug,
      tableId: null,
      tableLabel: 'Mang về',
      isTakeaway: true,
    },
    locale: 'en',
  });
  assert.equal(validLockedState.lockedTable?.id, 'tbl-pho-01');
  assert.equal(validLockedState.isTakeawaySelected, false);
  assert.equal(validLockedState.error, null);

  // (d) Inactive table QR error offers only available actions
  const inactiveResult = resolveTableSelection(
    SAMPLE_TABLES,
    { tableId: 'tbl-pho-inactive', sig: signTableQr(SAMPLE_SHOP.id, 'tbl-pho-inactive'), requireSig: true, sigVerified: true },
    'en'
  );
  assert.equal(inactiveResult.table, null);
  assert.equal(inactiveResult.error, UI_LABELS.en.tableInactiveError('Bàn 02'));
});
