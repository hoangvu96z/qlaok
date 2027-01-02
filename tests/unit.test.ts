import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { VIETNAM_PROVINCES_34 } from '@/lib/vietnam-provinces';
import {
  ALL_LOCALES,
  LOCALE_META,
  UI_LABELS,
  QUICK_TAGS_BY_VERTICAL,
  detectVisitorLocale,
  tField,
  formatCurrency,
  checkShopOpenStatus,
  localizeStorefrontTableError,
  localizeGuestOrderError,
  getGuestOrderLabels,
  GUEST_ORDER_LABELS,
  normalizeShopSupportedLangs,
  isValidOpeningHoursTime,
} from '@/lib/i18n-helper';
import {
  PLAN_CONFIGS,
  canAddMoreItems,
  getEffectivePlanTier,
  isNonExpiringPaidPlan,
  getAllowedLocalesForPlan,
  normalizePlanTier,
} from '@/lib/plan-limits';
import {
  call9RouterJson,
  getAiConfig,
  getGeminiClient,
  isAiConfigured,
  smartFallbackTranslate,
  parseRawOcrTextFallback,
  getDemoOcrResult,
} from '@/lib/gemini';
import {
  isR2Configured,
  getR2Client,
  getR2PresignerClient,
  createR2PresignedUploadUrl,
} from '@/lib/r2';
import {
  isGarageConfigured,
  getGarageClient,
  getGaragePresignerClient,
  createGaragePresignedUploadUrl,
} from '@/lib/garage-storage';
import {
  SEED_SHOPS,
  SEED_CATEGORIES,
  SEED_ITEMS,
  SEED_POSTS,
  SEED_PROFILE,
} from '@/lib/seed-data';
import {
  enrichItemsWithInventory,
  setItemStockMetadata,
  setMposDbClientForTests,
  dbCreateOrder,
  dbUpdateOrderStatus,
  dbGetOrderById,
  dbGetTableBill,
  dbSettleTableBill,
  dbRecordOrderPrint,
  computeShopRevenueAndInventoryStats,
  setOpeningHoursEnforcementForTests,
} from '@/lib/mpos-store';
import {
  DEFAULT_ROLE_PERMISSIONS,
  dbUpsertShopMembership,
  dbDeleteShopMembership,
} from '@/lib/shop-permissions';
import { computeSharedOrderQuote } from '@/lib/order-pricing';
import { getShopPaymentQrInfo } from '@/lib/payment-qr';
import {
  issueSessionToken,
  setOrderAuditLogFileForTests,
  verifySessionToken,
} from '@/lib/server-auth';
import {
  hashPassword,
  verifyPassword,
} from '@/lib/auth-credentials';
import { GET as adminGet, POST as adminPost } from '@/app/api/admin/route';
import { POST as authPost } from '@/app/api/auth/route';
import { POST as paymentPost } from '@/app/api/webhooks/payment/route';
import {
  GET as ordersGet,
  POST as ordersPost,
  PATCH as ordersPatch,
} from '@/app/api/orders/route';
import {
  GET as shopsGet,
  POST as shopsPost,
  PATCH as shopsPatch,
} from '@/app/api/shops/route';
import {
  shouldRefreshStorefrontCatalog,
  STOREFRONT_MENU_POLL_INTERVAL_MS,
  STOREFRONT_MENU_STALE_REFRESH_MS,
} from '@/lib/table-helpers';
import {
  applyOpeningHoursConfirmationToggle,
  applyOpeningHoursScheduleChange,
  buildOpeningHoursSettingsPatch,
  createInitialOpeningHoursSettingsState,
  evaluateShopSetupChecklist,
  hasConfirmedOpeningHours,
  hasConfiguredStoreInfo,
  normalizeShopSlugInput,
  requiresSlugChangeConfirmation,
  validateOpeningHoursInput,
} from '@/lib/shop-setup-checklist';
import {
  buildPasswordRecoveryRedirectUrl as buildWebPasswordRecoveryRedirectUrl,
  completePasswordRecoverySession as completeWebPasswordRecoverySession,
  formatGenericPasswordRecoveryNotice as formatWebGenericPasswordRecoveryNotice,
  parseRecoveryUrlSignals as parseWebRecoveryUrlSignals,
  resolveLoginAuthMode as resolveWebLoginAuthMode,
} from '@/lib/auth-recovery';
import {
  buildOnboardingFirstCategoryId,
  buildOnboardingFirstItemId,
  executeOnboardingCompletion,
  formatOnboardingBulkImportError,
} from '@/lib/onboarding-flow';
import {
  dbBulkImportCatalog,
  dbCompletePaymentWebhook,
  dbGetShopCatalog,
  dbSetProfilePlan,
  dbUpsertItem,
  setSupabaseDbClientForTests,
} from '@/lib/db';
import { GET as catalogGet } from '@/app/api/catalog/route';
import { execFileSync } from 'node:child_process';
import { canAccessDashboardHref } from '@/lib/dashboard-nav';
import {
  DEFAULT_KDS_OVERDUE_THRESHOLD_MINUTES,
  DEFAULT_KDS_OVERDUE_THRESHOLD_MS,
  buildKitchenFulfillPatchPayload,
  buildKitchenOrdersUrl,
  canPerformKitchenFulfill,
  createInitialKitchenOrdersState,
  createKitchenShopScopeTracker,
  formatKitchenLineOptionLabel,
  formatKitchenOrderAge,
  getKitchenOrderAgeMinutes,
  getNextKitchenOrderStatus,
  isActiveKitchenOrder,
  isKitchenOrderOverdue,
  isKitchenShopScopeCurrent,
  reconcileKitchenOrdersFetch,
  selectAndSortKitchenOrders,
  shouldShowKitchenConfirmedEmptyState,
  summarizeKitchenQueue,
} from '@/lib/kitchen-display';
import {
  applyCatalogItemsToFlashSaleDraft,
  hydrateShopPromotionsState,
  normalizeShopFlashSaleConfig,
  resolveWelcomePopupPreviewConfig,
  WELCOME_POPUP_PREVIEW_FALLBACK_TITLES,
} from '@/lib/shop-promotions';
import type {
  CatalogItem,
  Category,
  OpeningHours,
  PlanTier,
  Shop,
  ShopOrder,
} from '@/types/qlaok';

const getDefaultFnbSizeChoice = () => [
  {
    id: 'size-m',
    label_i18n: { vi: 'Tô Vừa (Tiêu chuẩn)' },
    extra_price: 0,
  },
];

// ============================================================================
// SUITE 1: VIETNAM 34 PROVINCES & CITIES
// ============================================================================
describe('Suite 1: Vietnam 34 Provinces & Cities (vietnam-provinces.ts)', () => {
  test('1.1 Contains exactly 34 provinces and centrally governed cities', () => {
    assert.equal(VIETNAM_PROVINCES_34.length, 34);
  });

  test('1.2 Includes all 6 centrally governed cities (Hà Nội, TP.HCM, Đà Nẵng, Hải Phòng, Cần Thơ, Huế)', () => {
    const codes = VIETNAM_PROVINCES_34.map((p) => p.code);
    const expectedCities = [
      'ha-noi',
      'tp-ho-chi-minh',
      'da-nang',
      'hai-phong',
      'can-tho',
      'hue',
    ];
    for (const c of expectedCities) {
      assert.ok(codes.includes(c), `Missing centrally governed city: ${c}`);
    }
  });

  test('1.3 All 34 province codes are unique kebab-case strings', () => {
    const codes = VIETNAM_PROVINCES_34.map((p) => p.code);
    const uniqueCodes = new Set(codes);
    assert.equal(uniqueCodes.size, 34, 'Province codes must be unique');
    for (const code of codes) {
      assert.match(code, /^[a-z0-9-]+$/, `Invalid code format: ${code}`);
    }
  });

  test('1.4 Every province belongs to one of the 3 official regions', () => {
    const validRegions = new Set([
      'Bắc Bộ',
      'Trung Bộ & Tây Nguyên',
      'Nam Bộ',
    ]);
    for (const p of VIETNAM_PROVINCES_34) {
      assert.ok(
        validRegions.has(p.region),
        `Invalid region for ${p.name}: ${p.region}`
      );
      assert.ok(p.name.trim().length > 0);
    }
  });

  test('1.5 Region distribution covers Bắc Bộ, Trung Bộ & Tây Nguyên, and Nam Bộ', () => {
    const north = VIETNAM_PROVINCES_34.filter((p) => p.region === 'Bắc Bộ');
    const central = VIETNAM_PROVINCES_34.filter(
      (p) => p.region === 'Trung Bộ & Tây Nguyên'
    );
    const south = VIETNAM_PROVINCES_34.filter((p) => p.region === 'Nam Bộ');
    assert.ok(north.length >= 10);
    assert.ok(central.length >= 8);
    assert.ok(south.length >= 6);
    assert.equal(north.length + central.length + south.length, 34);
  });

  test('1.6 Merged provinces contain accurate mergedNote metadata', () => {
    const daNang = VIETNAM_PROVINCES_34.find((p) => p.code === 'da-nang');
    const hcm = VIETNAM_PROVINCES_34.find((p) => p.code === 'tp-ho-chi-minh');
    assert.ok(daNang?.mergedNote?.includes('Quảng Nam'));
    assert.ok(hcm?.mergedNote?.includes('Bình Dương'));
    assert.ok(hcm?.mergedNote?.includes('Bà Rịa - Vũng Tàu'));
  });
});

// ============================================================================
// SUITE 2: MULTILINGUAL I18N, CURRENCY, OPENING HOURS & QUICK TAGS
// ============================================================================
describe('Suite 2: Multilingual i18n & Storefront Helpers (i18n-helper.ts)', () => {
  test('2.1 ALL_LOCALES & LOCALE_META support all 8 languages (vi, en, ko, ja, zh, es, it, ru)', () => {
    assert.deepEqual(ALL_LOCALES, [
      'vi',
      'en',
      'ko',
      'ja',
      'zh',
      'es',
      'it',
      'ru',
    ]);
    for (const loc of ALL_LOCALES) {
      const meta = LOCALE_META[loc];
      assert.ok(meta, `Missing LOCALE_META for ${loc}`);
      assert.ok(meta.label.length > 0);
      assert.ok(meta.nativeName.length > 0);
      assert.ok(meta.flagSrc.endsWith('.svg'));
      assert.equal(meta.short, loc.toUpperCase());
    }
  });

  test('2.2 tField resolves requested locale with fallback to en then vi', () => {
    const fullText = {
      vi: 'Phở Bò',
      en: 'Beef Pho',
      ko: '소고기 쌀국수',
      ja: '牛肉フォー',
      zh: '牛肉河粉',
      es: 'Pho de ternera',
      it: 'Pho di manzo',
      ru: 'Фо с говядиной',
    };
    assert.equal(tField(fullText, 'ko'), '소고기 쌀국수');
    assert.equal(tField(fullText, 'ja'), '牛肉フォー');
    assert.equal(tField(fullText, 'es'), 'Pho de ternera');
    assert.equal(tField(fullText, 'it'), 'Pho di manzo');
    assert.equal(tField(fullText, 'ru'), 'Фо с говядиной');

    const onlyViEn = { vi: 'Bánh Mì', en: 'Baguette' };
    assert.equal(
      tField(onlyViEn, 'zh'),
      'Baguette',
      'Should fallback to English when zh is missing'
    );

    const onlyVi = { vi: 'Cao Lầu Hội An' };
    assert.equal(
      tField(onlyVi, 'ko'),
      'Cao Lầu Hội An',
      'Should fallback to Vietnamese when en and ko are missing'
    );
  });

  test('2.3 tField handles null, undefined, and empty objects safely', () => {
    assert.equal(tField(null, 'vi'), '');
    assert.equal(tField(undefined, 'en'), '');
    assert.equal(tField({ vi: '' }, 'ko'), '');
  });

  test('2.4 detectVisitorLocale prioritizes valid queryLang if allowed by shop', () => {
    const all8 = ALL_LOCALES;
    assert.equal(detectVisitorLocale(all8, 'ko'), 'ko');
    assert.equal(detectVisitorLocale(all8, 'ja'), 'ja');
    assert.equal(detectVisitorLocale(all8, 'zh'), 'zh');
    assert.equal(detectVisitorLocale(all8, 'es'), 'es');
    assert.equal(detectVisitorLocale(all8, 'it'), 'it');
    assert.equal(detectVisitorLocale(all8, 'ru'), 'ru');
  });

  test('2.5 detectVisitorLocale rejects queryLang not in shop supportedLangs', () => {
    const freePlanLangs = ['vi'] as const;
    assert.equal(
      detectVisitorLocale([...freePlanLangs], 'ko'),
      'vi',
      'Should fallback to vi if shop only supports vi'
    );
  });

  test('2.6 detectVisitorLocale falls back to vi on server-side (window undefined)', () => {
    assert.equal(detectVisitorLocale(ALL_LOCALES, null), 'vi');
    assert.equal(detectVisitorLocale(ALL_LOCALES, 'invalid_lang'), 'vi');
  });

  test('2.7 formatCurrency formats VND with dot separators and đ suffix in Vietnamese and supports locale-aware English and non-finite guards', () => {
    const formatted65k = formatCurrency(65000, 'VND');
    assert.ok(formatted65k.endsWith('đ'));
    assert.ok(formatted65k.includes('65'));
    assert.equal(formatCurrency(65000, 'VND', 'vi'), '65.000đ');

    const formattedZero = formatCurrency(0, 'VND');
    assert.equal(formattedZero, '0đ');

    // English locale uses locale-aware comma separator for VND
    const formattedEn = formatCurrency(65000, 'VND', 'en');
    assert.notEqual(formattedEn, '65.000đ');
    assert.ok(formattedEn.includes('65,000'));

    // Non-finite values return the existing em dash
    assert.equal(formatCurrency(NaN, 'VND', 'vi'), '—');
    assert.equal(formatCurrency(Infinity, 'VND', 'en'), '—');
    assert.equal(formatCurrency(-Infinity, 'VND'), '—');
  });

  test('2.8 formatCurrency formats non-VND currencies with currency code', () => {
    const usd = formatCurrency(25, 'USD');
    assert.ok(usd.includes('25'));
    assert.ok(usd.includes('USD'));
  });

  test('2.9 checkShopOpenStatus evaluates closed days and 24-hour open schedules', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 9, 18, 12).getTime() });
    const alwaysClosed: OpeningHours = {
      mon: { open: '08:00', close: '22:00', closed: true },
      tue: { open: '08:00', close: '22:00', closed: true },
      wed: { open: '08:00', close: '22:00', closed: true },
      thu: { open: '08:00', close: '22:00', closed: true },
      fri: { open: '08:00', close: '22:00', closed: true },
      sat: { open: '08:00', close: '22:00', closed: true },
      sun: { open: '08:00', close: '22:00', closed: true },
    };
    const closedResult = checkShopOpenStatus(alwaysClosed);
    assert.equal(closedResult.isOpen, false);
    assert.equal(closedResult.todaySchedule.closed, true);

    const alwaysOpen: OpeningHours = {
      mon: { open: '00:00', close: '23:59', closed: false },
      tue: { open: '00:00', close: '23:59', closed: false },
      wed: { open: '00:00', close: '23:59', closed: false },
      thu: { open: '00:00', close: '23:59', closed: false },
      fri: { open: '00:00', close: '23:59', closed: false },
      sat: { open: '00:00', close: '23:59', closed: false },
      sun: { open: '00:00', close: '23:59', closed: false },
    };
    for (const [hour, minute] of [[0, 0], [7, 30], [12, 0], [23, 59]]) {
      t.mock.timers.setTime(new Date(2026, 9, 18, hour, minute).getTime());
      assert.equal(checkShopOpenStatus(alwaysOpen).isOpen, true, `open at ${hour}:${minute}`);
    }
  });

  test('2.10 UI_LABELS & QUICK_TAGS_BY_VERTICAL have complete 8-locale translations', () => {
    for (const loc of ALL_LOCALES) {
      assert.ok(UI_LABELS[loc].openNow.length > 0);
      assert.ok(UI_LABELS[loc].soldOut.length > 0);
      assert.ok(UI_LABELS[loc].bottomCtaFnb.length > 0);
      assert.ok(UI_LABELS[loc].cashPayment.length > 0);
      assert.ok(UI_LABELS[loc].qrPayment.length > 0);
      assert.ok(UI_LABELS[loc].tablePrefix.length > 0);
      assert.ok(UI_LABELS[loc].tableSelectorLabel.length > 0);
      assert.ok(UI_LABELS[loc].noTableSelected.length > 0);
      assert.ok(UI_LABELS[loc].selectTableBeforeSendError.length > 0);
      assert.ok(UI_LABELS[loc].tableConfirmationRequiredTitle.length > 0);
      assert.ok(UI_LABELS[loc].tableQrUnavailableTitle.length > 0);
      assert.ok(UI_LABELS[loc].tableQrInvalidError.length > 0);
      assert.ok(UI_LABELS[loc].tableInactiveError('Bàn 01').includes('Bàn 01'));
      assert.ok(UI_LABELS[loc].tableNotFoundError('T99').includes('T99'));
      assert.ok(UI_LABELS[loc].tablesLoadError.length > 0);
      assert.ok(UI_LABELS[loc].noActiveTablesTakeawayHint.length > 0);
      assert.ok(UI_LABELS[loc].qrNotConfiguredNotice.length > 0);
      assert.ok(UI_LABELS[loc].editingOrderHint.length > 0);
      assert.ok(UI_LABELS[loc].addMoreItemsBtn.length > 0);
      assert.ok(UI_LABELS[loc].keepingExistingTablePrefix('QL-101').includes('QL-101'));
      assert.ok(UI_LABELS[loc].retryBtn.length > 0);
      assert.ok(UI_LABELS[loc].submitOrderError.length > 0);
      assert.ok(UI_LABELS[loc].closeOrderModalAria.length > 0);
      assert.ok(UI_LABELS[loc].paymentMethodGroupAria.length > 0);
      assert.ok(UI_LABELS[loc].decreaseQtyAria('Phở').includes('Phở'));
      assert.ok(UI_LABELS[loc].increaseQtyAria('Phở').includes('Phở'));
      assert.ok(UI_LABELS[loc].clearSearchAria.length > 0);
      assert.ok(UI_LABELS[loc].noSearchResults.length > 0);
      assert.ok(UI_LABELS[loc].selectLanguageAria.length > 0);

      if (loc !== 'en') {
        assert.notEqual(
          UI_LABELS[loc].qrNotConfiguredNotice,
          UI_LABELS.en.qrNotConfiguredNotice,
          `Locale ${loc} must not leak English QR unconfigured message`
        );
        assert.notEqual(
          UI_LABELS[loc].noTableSelected,
          UI_LABELS.en.noTableSelected,
          `Locale ${loc} must not leak English noTableSelected`
        );
      }

      assert.equal(
        localizeStorefrontTableError(UI_LABELS.vi.tableQrInvalidError, loc),
        UI_LABELS[loc].tableQrInvalidError
      );
      assert.equal(
        localizeStorefrontTableError(UI_LABELS.vi.tableInactiveError('VIP 2'), loc),
        UI_LABELS[loc].tableInactiveError('VIP 2')
      );
      assert.equal(
        localizeStorefrontTableError(UI_LABELS.vi.tableNotFoundError('A09'), loc),
        UI_LABELS[loc].tableNotFoundError('A09')
      );
      assert.equal(
        localizeStorefrontTableError(UI_LABELS.vi.tablesLoadError, loc),
        UI_LABELS[loc].tablesLoadError
      );
    }

    for (const vertical of ['fnb', 'service', 'retail'] as const) {
      const tags = QUICK_TAGS_BY_VERTICAL[vertical];
      assert.ok(tags.length >= 2);
      for (const tag of tags) {
        for (const loc of ALL_LOCALES) {
          assert.ok(
            tag.i18n[loc] && tag.i18n[loc]!.length > 0,
            `Quick tag ${tag.id} missing ${loc}`
          );
        }
      }
    }
  });
});

// ============================================================================
// SUITE 3: SAAS PLAN QUOTAS & LANGUAGE GATING
// ============================================================================
describe('Suite 3: SaaS Plan Limits & Feature Gating (plan-limits.ts)', () => {
  test('3.1 Free plan config enforces 5 items, 1 language, 0đ monthly', () => {
    const free = PLAN_CONFIGS.free;
    assert.equal(free.priceMonthly, 0);
    assert.equal(free.maxItems, 5);
    assert.equal(free.maxLangs, 1);
    assert.equal(free.allowAiOcr, false);
    assert.equal(free.allowCustomTheme, false);
  });

  test('3.2 Basic plan config enforces 25 items, 3 languages, 39,000đ monthly', () => {
    const basic = PLAN_CONFIGS.basic;
    assert.equal(basic.priceMonthly, 39000);
    assert.equal(basic.maxItems, 25);
    assert.equal(basic.maxLangs, 3);
    assert.equal(basic.allowCustomTheme, true);
  });

  test('3.3 Premium plan config unlocks unlimited items, 8 languages, AI OCR, 69,000đ monthly', () => {
    const premium = PLAN_CONFIGS.premium;
    assert.equal(premium.priceMonthly, 69000);
    assert.ok(premium.maxItems >= 999999);
    assert.equal(premium.maxLangs, 8);
    assert.equal(premium.allowAiOcr, true);
    assert.equal(premium.allowCustomTheme, true);
  });

  test('3.4 canAddMoreItems boundary checks for Free tier (0, 4, 5, 10 items)', () => {
    assert.equal(canAddMoreItems('free', 0).allowed, true);
    assert.equal(canAddMoreItems('free', 4).allowed, true);

    const atLimit = canAddMoreItems('free', 5);
    assert.equal(atLimit.allowed, false);
    assert.equal(atLimit.limit, 5);
    assert.ok(atLimit.reason?.includes('PLAN_LIMIT_REACHED'));

    assert.equal(canAddMoreItems('free', 10).allowed, false);
  });

  test('3.5 canAddMoreItems boundary checks for Basic tier (24, 25, 26 items)', () => {
    assert.equal(canAddMoreItems('basic', 24).allowed, true);
    const atLimit = canAddMoreItems('basic', 25);
    assert.equal(atLimit.allowed, false);
    assert.equal(atLimit.limit, 25);
    assert.ok(atLimit.reason?.includes('Premium'));
  });

  test('3.6 canAddMoreItems allows hundreds of items on Premium tier', () => {
    assert.equal(canAddMoreItems('premium', 0).allowed, true);
    assert.equal(canAddMoreItems('premium', 500).allowed, true);
  });

  test('3.7 getAllowedLocalesForPlan slices languages according to plan tier', () => {
    const all8 = ALL_LOCALES;
    assert.deepEqual(getAllowedLocalesForPlan('free', all8), ['vi']);
    assert.deepEqual(getAllowedLocalesForPlan('basic', all8), [
      'vi',
      'en',
      'ko',
    ]);
    assert.deepEqual(getAllowedLocalesForPlan('premium', all8), [
      'vi',
      'en',
      'ko',
      'ja',
      'zh',
      'es',
      'it',
      'ru',
    ]);
  });

  test('3.8 getAllowedLocalesForPlan defaults to ["vi"] when shopLocales is empty', () => {
    assert.deepEqual(getAllowedLocalesForPlan('free', []), ['vi']);
    assert.deepEqual(getAllowedLocalesForPlan('premium', []), ['vi']);
  });

  test('3.9 normalizePlanTier and getAllowedLocalesForPlan fail closed to free for absent or invalid plans', () => {
    const all8 = ALL_LOCALES;
    assert.equal(normalizePlanTier(undefined), 'free');
    assert.equal(normalizePlanTier(null), 'free');
    assert.equal(normalizePlanTier(''), 'free');
    assert.equal(normalizePlanTier('invalid_plan'), 'free');
    assert.equal(normalizePlanTier('enterprise'), 'free');
    assert.equal(normalizePlanTier('free'), 'free');
    assert.equal(normalizePlanTier('basic'), 'basic');
    assert.equal(normalizePlanTier('premium'), 'premium');

    // Absent or invalid plan tiers must never unlock premium locales
    assert.deepEqual(getAllowedLocalesForPlan(undefined, all8), ['vi']);
    assert.deepEqual(getAllowedLocalesForPlan(null as unknown as PlanTier, all8), ['vi']);
    assert.deepEqual(getAllowedLocalesForPlan('' as unknown as PlanTier, all8), ['vi']);
    assert.deepEqual(getAllowedLocalesForPlan('invalid' as unknown as PlanTier, all8), ['vi']);
    assert.deepEqual(getAllowedLocalesForPlan('enterprise' as unknown as PlanTier, all8), ['vi']);

    // Explicit plans preserve their tier limits
    assert.deepEqual(getAllowedLocalesForPlan('free', all8), ['vi']);
    assert.deepEqual(getAllowedLocalesForPlan('basic', all8), ['vi', 'en', 'ko']);
    assert.deepEqual(getAllowedLocalesForPlan('premium', all8), [
      'vi', 'en', 'ko', 'ja', 'zh', 'es', 'it', 'ru',
    ]);
  });

  test('3.10 getEffectivePlanTier expires paid plans at the deadline and keeps null expiries', () => {
    const now = Date.parse('2030-01-01T00:00:00.000Z');

    assert.equal(
      getEffectivePlanTier('premium', '2030-01-01T00:00:00.001Z', now),
      'premium'
    );
    assert.equal(
      getEffectivePlanTier('premium', '2030-01-01T00:00:00.000Z', now),
      'free'
    );
    assert.equal(
      getEffectivePlanTier('basic', '2029-12-31T23:59:59.999Z', now),
      'free'
    );
    assert.equal(getEffectivePlanTier('premium', null, now), 'premium');
    assert.equal(getEffectivePlanTier('basic', undefined, now), 'basic');
    assert.equal(getEffectivePlanTier('premium', 'invalid-date', now), 'free');
    assert.equal(getEffectivePlanTier('invalid-plan', null, now), 'free');
  });

  test('3.11 identifies non-expiring paid plans without blocking free or finite plans', () => {
    assert.equal(isNonExpiringPaidPlan('basic', null), true);
    assert.equal(isNonExpiringPaidPlan('premium', undefined), true);
    assert.equal(isNonExpiringPaidPlan('free', null), false);
    assert.equal(
      isNonExpiringPaidPlan('basic', '2029-01-01T00:00:00.000Z'),
      false
    );
    assert.equal(
      isNonExpiringPaidPlan('premium', '2031-01-01T00:00:00.000Z'),
      false
    );
  });

  test('3.12 Super Admin direct plan changes clear an inherited expiry', async () => {
    const capturedUpdate: { value: Record<string, unknown> | null } = {
      value: null,
    };
    const mockDb = {
      from(table: string) {
        if (table === 'shops') {
          return {
            select: () => ({
              limit: async () => ({ data: [{ id: 'ready-shop' }], error: null }),
            }),
          };
        }
        if (table === 'profiles') {
          return {
            update: (payload: Record<string, unknown>) => {
              capturedUpdate.value = payload;
              return {
                eq: () => ({
                  select: () => ({
                    single: async () => ({
                      data: {
                        id: 'owner-expired',
                        plan: payload.plan,
                        plan_expires_at: payload.plan_expires_at,
                      },
                      error: null,
                    }),
                  }),
                }),
              };
            },
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    };

    setSupabaseDbClientForTests(mockDb);
    try {
      const profile = await dbSetProfilePlan('premium', 'owner-expired');
      assert.equal(capturedUpdate.value?.plan, 'premium');
      assert.equal(capturedUpdate.value?.plan_expires_at, null);
      assert.equal(profile.plan_expires_at, null);
    } finally {
      setSupabaseDbClientForTests(null);
    }
  });

  test('3.13 blocks payment orders for admin-managed non-expiring paid plans', async () => {
    const adminToken = issueSessionToken({
      id: 'super-admin-test',
      email: 'hoangvu96z@gmail.com',
      role: 'admin',
    });

    for (const plan of ['basic', 'premium'] as const) {
      let paymentOrderTouched = false;
      const mockDb = {
        from(table: string) {
          if (table === 'shops') {
            return {
              select: () => ({
                limit: async () => ({ data: [{ id: 'ready-shop' }], error: null }),
              }),
            };
          }
          if (table === 'profiles') {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: 'owner-lifetime',
                      plan,
                      plan_expires_at: null,
                    },
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === 'payment_transactions') {
            paymentOrderTouched = true;
          }
          throw new Error(`Unexpected table: ${table}`);
        },
      };

      setSupabaseDbClientForTests(mockDb);
      try {
        const response = await paymentPost(
          new Request('http://localhost:3000/api/webhooks/payment', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({
              action: 'create_order',
              ownerId: 'owner-lifetime',
              targetPlan: plan === 'basic' ? 'premium' : 'basic',
            }),
          })
        );
        const body = await response.json();
        assert.equal(response.status, 409);
        assert.equal(body.code, 'NON_EXPIRING_PLAN_REQUIRES_ADMIN');
        assert.equal(paymentOrderTouched, false);
      } finally {
        setSupabaseDbClientForTests(null);
      }
    }

    const lookupFailureDb = {
      from(table: string) {
        if (table === 'shops') {
          return {
            select: () => ({
              limit: async () => ({ data: [{ id: 'ready-shop' }], error: null }),
            }),
          };
        }
        if (table === 'profiles') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: null,
                  error: { message: 'database unavailable' },
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    };
    setSupabaseDbClientForTests(lookupFailureDb);
    try {
      const response = await paymentPost(
        new Request('http://localhost:3000/api/webhooks/payment', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            action: 'create_order',
            ownerId: 'owner-lifetime',
            targetPlan: 'premium',
          }),
        })
      );
      const body = await response.json();
      assert.equal(response.status, 503);
      assert.equal(body.code, 'BILLING_PLAN_LOOKUP_FAILED');
    } finally {
      setSupabaseDbClientForTests(null);
    }
  });

  test('3.14 returns manual-reconciliation status from a guarded payment webhook', async () => {
    let capturedPaymentLookupPattern = '';
    const capturedPaymentRpcArgs: Record<string, unknown>[] = [];
    const mockDb = {
      from(table: string) {
        if (table === 'shops') {
          return {
            select: () => ({
              limit: async () => ({ data: [{ id: 'ready-shop' }], error: null }),
            }),
          };
        }
        if (table === 'payment_transactions') {
          return {
            select: () => ({
              ilike: (column: string, pattern: string) => {
                assert.equal(column, 'order_code');
                capturedPaymentLookupPattern = pattern;
                return {
                maybeSingle: async () => ({
                  data: {
                    id: 'tx-manual-review',
                    user_id: 'owner-lifetime',
                    order_code: 'QLAOKP_MANUAL_%',
                    status: 'pending',
                  },
                  error: null,
                }),
              };
              },
              eq: () => ({
                order: async () => ({ data: [], error: null }),
              }),
            }),
          };
        }
        if (table === 'profiles') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: 'owner-lifetime',
                    email: 'owner@example.test',
                    full_name: 'Lifetime Owner',
                    plan: 'basic',
                    plan_expires_at: null,
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
      rpc: async (_name: string, args: Record<string, unknown>) => {
        capturedPaymentRpcArgs.push(args);
        return {
          data: {
            status: 'manual_review',
            owner_id: 'owner-lifetime',
            resolution_required: true,
            resolution_code: 'NON_EXPIRING_ADMIN_PLAN',
          },
          error: null,
        };
      },
    };

    setSupabaseDbClientForTests(mockDb);
    try {
      const result = await dbCompletePaymentWebhook(
        'QLAOKP_MANUAL_%',
        'FT-MANUAL-REVIEW',
        { verifiedTransferAmount: 69000 }
      );
      assert.equal(capturedPaymentLookupPattern, 'QLAOKP\\_MANUAL\\_\\%');
      assert.equal(capturedPaymentRpcArgs[0]?.p_order_code, 'QLAOKP_MANUAL_%');
      assert.equal(result.paymentResolutionRequired, true);
      assert.equal(
        result.paymentResolutionCode,
        'NON_EXPIRING_ADMIN_PLAN'
      );
      assert.equal(result.profile.plan, 'basic');
    } finally {
      setSupabaseDbClientForTests(null);
    }
  });
});

// ============================================================================
// SUITE 4: AI CONFIG, DICTIONARY & TESSERACT OCR PARSER
// ============================================================================
describe('Suite 4: AI Configuration, Dictionary & OCR Parser (gemini.ts)', () => {
  test('4.1 getAiConfig reads configured AI_API_KEY, AI_MODEL and AI_VISION_MODEL and fails closed when AI_API_KEY is absent or blank', async () => {
    const prevUrl = process.env.AI_BASE_URL;
    const prevKey = process.env.AI_API_KEY;
    const prevModel = process.env.AI_MODEL;
    const prevVision = process.env.AI_VISION_MODEL;

    try {
      process.env.AI_BASE_URL = 'https://vunph.click/v1///';
      process.env.AI_API_KEY = '  configured-test-ai-key  ';
      process.env.AI_MODEL = 'combo1';
      process.env.AI_VISION_MODEL = 'combo2';

      const cfg = getAiConfig();
      assert.ok(cfg);
      assert.equal(cfg.baseUrl, 'https://vunph.click/v1');
      assert.equal(cfg.apiKey, 'configured-test-ai-key');
      assert.equal(cfg.model, 'combo1');
      assert.equal(cfg.visionModel, 'combo2');
      assert.equal(isAiConfigured(), true);
      assert.deepEqual(getGeminiClient(), cfg);

      // Absent AI_API_KEY must fail closed (null / false)
      delete process.env.AI_API_KEY;
      assert.equal(getAiConfig(), null);
      assert.equal(isAiConfigured(), false);
      assert.equal(getGeminiClient(), null);
      await assert.rejects(
        () => call9RouterJson([{ role: 'user', content: 'ping' }]),
        (err: unknown) =>
          err instanceof Error && err.message === 'AI_NOT_CONFIGURED'
      );

      // Empty or whitespace-only AI_API_KEY must fail closed (null / false)
      for (const blankKey of ['', '   ', '\t\n ']) {
        process.env.AI_API_KEY = blankKey;
        assert.equal(getAiConfig(), null);
        assert.equal(isAiConfigured(), false);
        assert.equal(getGeminiClient(), null);
      }
    } finally {
      if (prevUrl === undefined) delete process.env.AI_BASE_URL;
      else process.env.AI_BASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.AI_API_KEY;
      else process.env.AI_API_KEY = prevKey;
      if (prevModel === undefined) delete process.env.AI_MODEL;
      else process.env.AI_MODEL = prevModel;
      if (prevVision === undefined) delete process.env.AI_VISION_MODEL;
      else process.env.AI_VISION_MODEL = prevVision;
    }
  });

  test('4.2 smartFallbackTranslate accurately translates Vietnamese signature dishes (Phở, Bạc xỉu, Bánh mì)', () => {
    const pho = smartFallbackTranslate({
      vertical: 'fnb',
      categoryNameVi: 'Món Nước',
      itemNameVi: 'Phở bò tái nạm',
    });
    assert.ok(pho.name_i18n.en?.includes('Pho Bo'));
    assert.ok(pho.name_i18n.ko?.includes('쌀국수'));
    assert.ok(pho.name_i18n.ja?.includes('フォー'));
    assert.ok(pho.name_i18n.zh?.includes('河粉'));

    const bacXiu = smartFallbackTranslate({
      vertical: 'fnb',
      itemNameVi: 'Bạc xỉu đá',
    });
    assert.ok(bacXiu.name_i18n.en?.includes('Bac Xiu'));
  });

  test('4.3 smartFallbackTranslate accurately translates Spa & Nail services (Gội đầu dưỡng sinh, Massage, Nail)', () => {
    const headSpa = smartFallbackTranslate({
      vertical: 'service',
      itemNameVi: 'Gội đầu dưỡng sinh thảo dược',
    });
    assert.ok(headSpa.name_i18n.en?.includes('Head Spa'));
    assert.ok(headSpa.name_i18n.ko?.includes('두피'));

    const nail = smartFallbackTranslate({
      vertical: 'service',
      itemNameVi: 'Làm móng sơn gel Hàn Quốc',
    });
    assert.ok(nail.name_i18n.en?.includes('Gel Nail'));
  });

  test('4.4 smartFallbackTranslate generates vertical-appropriate 5-language text for custom items', () => {
    const customRetail = smartFallbackTranslate({
      vertical: 'retail',
      itemNameVi: 'Mực Rim Me Đà Nẵng',
      itemDescVi: 'Cay ngọt đậm đà',
    });
    for (const loc of ALL_LOCALES) {
      assert.ok(customRetail.name_i18n[loc]!.length > 0);
      assert.ok(customRetail.desc_i18n[loc]!.length > 0);
    }
    assert.ok(customRetail.name_i18n.en?.includes('Local Specialty'));
    assert.equal(customRetail.desc_i18n.vi, 'Cay ngọt đậm đà');
  });

  test('4.5 parseRawOcrTextFallback parses "k" shorthand prices (35k, 65K)', () => {
    const rawText = `
      Phở bò tái nạm - 65k
      Cà phê muối 35K
    `;
    const parsed = parseRawOcrTextFallback(rawText, 'fnb');
    assert.equal(parsed.categories.length, 1);
    const items = parsed.categories[0].items;
    assert.equal(items.length, 2);
    assert.equal(items[0].name_i18n.vi, 'Phở bò tái nạm');
    assert.equal(items[0].price, 65000);
    assert.equal(items[1].name_i18n.vi, 'Cà phê muối');
    assert.equal(items[1].price, 35000);
    assert.equal(items[0].duration_mins, null);
  });

  test('4.6 parseRawOcrTextFallback parses dot and comma thousand separators (150.000đ, 95,000 VND)', () => {
    const rawText = `
      1. Gội đầu dưỡng sinh .... 150.000đ
      2) Massage cổ vai gáy: 250,000 VND
    `;
    const parsed = parseRawOcrTextFallback(rawText, 'service');
    const items = parsed.categories[0].items;
    assert.equal(items.length, 2);
    assert.equal(items[0].name_i18n.vi, 'Gội đầu dưỡng sinh');
    assert.equal(items[0].price, 150000);
    assert.equal(
      items[0].duration_mins,
      60,
      'Service vertical items should default to 60 mins'
    );
    assert.equal(items[1].name_i18n.vi, 'Massage cổ vai gáy');
    assert.equal(items[1].price, 250000);
  });

  test('4.7 parseRawOcrTextFallback parses 2-3 digit shorthand prices (e.g. "Bánh mì 45")', () => {
    const rawText = `Bánh mì thịt nướng 45`;
    const parsed = parseRawOcrTextFallback(rawText, 'fnb');
    assert.equal(parsed.categories[0].items.length, 1);
    assert.equal(parsed.categories[0].items[0].price, 45000);
  });

  test('4.8 parseRawOcrTextFallback ignores non-item header lines and noisy symbols', () => {
    const rawText = `
      === MENU QUÁN PHỞ HỘI AN ===
      MÓN CHÍNH (MAIN DISHES)
      • Phở bò đặc biệt | 75.000đ
      Chúc quý khách ngon miệng!
    `;
    const parsed = parseRawOcrTextFallback(rawText, 'fnb');
    assert.equal(parsed.categories[0].items.length, 1);
    assert.equal(parsed.categories[0].items[0].name_i18n.vi, 'Phở bò đặc biệt');
    assert.equal(parsed.categories[0].items[0].price, 75000);
  });

  test('4.9 getDemoOcrResult returns valid 5-language items for fnb, service, and retail', () => {
    for (const v of ['fnb', 'service', 'retail'] as const) {
      const demo = getDemoOcrResult(v);
      assert.ok(demo.categories.length >= 1);
      assert.ok(demo.categories[0].items.length >= 2);
      for (const loc of ALL_LOCALES) {
        assert.ok(demo.categories[0].name_i18n[loc]);
        assert.ok(demo.categories[0].items[0].name_i18n[loc]);
      }
    }
  });
});

// ============================================================================
// SUITE 5: CLOUDFLARE R2 STORAGE HELPER
// ============================================================================
describe('Suite 5: Cloudflare R2 Storage Helper (r2.ts)', () => {
  test('5.1 isR2Configured returns false and getR2Client returns null when env vars are missing', () => {
    const savedAccount = process.env.R2_ACCOUNT_ID;
    delete process.env.R2_ACCOUNT_ID;

    assert.equal(isR2Configured(), false);
    assert.equal(getR2Client(), null);
    assert.equal(getR2PresignerClient(), null);

    if (savedAccount !== undefined) process.env.R2_ACCOUNT_ID = savedAccount;
  });

  test('5.2 createR2PresignedUploadUrl returns null when R2 is not configured', async () => {
    const savedAccount = process.env.R2_ACCOUNT_ID;
    try {
      delete process.env.R2_ACCOUNT_ID;

      const res = await createR2PresignedUploadUrl({
        key: 'shops/test.webp',
        contentType: 'image/webp',
        contentLength: 1024,
      });
      assert.equal(res, null);
    } finally {
      if (savedAccount !== undefined) process.env.R2_ACCOUNT_ID = savedAccount;
      else delete process.env.R2_ACCOUNT_ID;
    }
  });

  test('5.3 createR2PresignedUploadUrl generates valid signed URL when R2 credentials are set', async () => {
    const saved = {
      R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID,
      R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
      R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
      R2_BUCKET_NAME: process.env.R2_BUCKET_NAME,
      R2_PUBLIC_URL: process.env.R2_PUBLIC_URL,
    };
    try {
      process.env.R2_ACCOUNT_ID = 'demo-account-123';
      process.env.R2_ACCESS_KEY_ID = 'demo-access-key';
      process.env.R2_SECRET_ACCESS_KEY = 'demo-secret-key';
      process.env.R2_BUCKET_NAME = 'qlaok-assets';
      process.env.R2_PUBLIC_URL = 'https://cdn.qlaok.vn/';

      assert.equal(isR2Configured(), true);
      const directClient = getR2Client();
      const presignerClient = getR2PresignerClient();
      assert.ok(directClient);
      assert.ok(presignerClient);
      assert.equal(
        await directClient.config.requestChecksumCalculation(),
        'WHEN_SUPPORTED'
      );
      assert.equal(
        await presignerClient.config.requestChecksumCalculation(),
        'WHEN_REQUIRED'
      );

      const res = await createR2PresignedUploadUrl({
        key: 'items/pho-bo.webp',
        contentType: 'image/webp',
        contentLength: 2048,
      });
      assert.ok(res);
      assert.ok(res.uploadUrl.includes('demo-account-123.r2.cloudflarestorage.com'));
      const parsedUrl = new URL(res.uploadUrl);
      const signedHeaders = (
        parsedUrl.searchParams.get('X-Amz-SignedHeaders') || ''
      ).split(';');
      assert.ok(signedHeaders.includes('content-type'));
      assert.ok(signedHeaders.includes('content-length'));
      assert.equal(parsedUrl.searchParams.get('X-Amz-Expires'), '300');
      assert.equal(parsedUrl.searchParams.has('x-amz-checksum-crc32'), false);
      assert.equal(
        parsedUrl.searchParams.has('x-amz-sdk-checksum-algorithm'),
        false
      );
      assert.equal(
        [...parsedUrl.searchParams.keys()].some((k) => /checksum/i.test(k)),
        false
      );
      assert.equal(res.uploadUrl.includes('AAAAAA=='), false);
      assert.equal(res.publicUrl, 'https://cdn.qlaok.vn/items/pho-bo.webp');
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v !== undefined) process.env[k] = v;
        else delete process.env[k];
      }
    }
  });
});

// ============================================================================
// SUITE 5.B: GARAGE OBJECT STORAGE HELPER (garage-storage.ts)
// ============================================================================
describe('Suite 5.B: Garage Object Storage Helper (garage-storage.ts)', () => {
  test('5.B.1 isGarageConfigured returns false and getGarageClient returns null when env vars are missing', () => {
    const savedEndpoint = process.env.S3_ENDPOINT;
    try {
      delete process.env.S3_ENDPOINT;

      assert.equal(isGarageConfigured(), false);
      assert.equal(getGarageClient(), null);
      assert.equal(getGaragePresignerClient(), null);
    } finally {
      if (savedEndpoint !== undefined) process.env.S3_ENDPOINT = savedEndpoint;
      else delete process.env.S3_ENDPOINT;
    }
  });

  test('5.B.2 createGaragePresignedUploadUrl returns null when Garage is not configured', async () => {
    const savedEndpoint = process.env.S3_ENDPOINT;
    try {
      delete process.env.S3_ENDPOINT;

      const res = await createGaragePresignedUploadUrl({
        key: 'items/pho-bo.webp',
        contentType: 'image/webp',
        contentLength: 1024,
      });
      assert.equal(res, null);
    } finally {
      if (savedEndpoint !== undefined) process.env.S3_ENDPOINT = savedEndpoint;
      else delete process.env.S3_ENDPOINT;
    }
  });

  test('5.B.3 Garage storage generates valid signed URL and path-style client when credentials are set', async () => {
    const saved = {
      S3_ENDPOINT: process.env.S3_ENDPOINT,
      S3_REGION: process.env.S3_REGION,
      S3_BUCKET_NAME: process.env.S3_BUCKET_NAME,
      S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID,
      S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY,
      S3_PUBLIC_URL: process.env.S3_PUBLIC_URL,
    };
    try {
      process.env.S3_ENDPOINT = 'https://s3.vunph.click';
      process.env.S3_REGION = 'garage';
      process.env.S3_BUCKET_NAME = 'qlaok-media';
      process.env.S3_ACCESS_KEY_ID = 'demo-garage-key';
      process.env.S3_SECRET_ACCESS_KEY = 'demo-garage-secret';
      process.env.S3_PUBLIC_URL = 'https://s3.vunph.click/media';

      assert.equal(isGarageConfigured(), true);
      const client = getGarageClient();
      const presignerClient = getGaragePresignerClient();
      assert.ok(client);
      assert.ok(presignerClient);
      assert.equal(client.config.forcePathStyle, true);
      assert.equal(presignerClient.config.forcePathStyle, true);
      assert.equal(
        await client.config.requestChecksumCalculation(),
        'WHEN_SUPPORTED'
      );
      assert.equal(
        await presignerClient.config.requestChecksumCalculation(),
        'WHEN_REQUIRED'
      );

      const res = await createGaragePresignedUploadUrl({
        key: 'items/pho-bo.webp',
        contentType: 'image/webp',
        contentLength: 2048,
      });
      assert.ok(res);
      assert.ok(
        res.uploadUrl.startsWith(
          'https://s3.vunph.click/qlaok-media/items/pho-bo.webp'
        )
      );
      const parsedUrl = new URL(res.uploadUrl);
      const signedHeaders = (
        parsedUrl.searchParams.get('X-Amz-SignedHeaders') || ''
      ).split(';');
      assert.ok(signedHeaders.includes('content-type'));
      assert.ok(signedHeaders.includes('content-length'));
      assert.equal(parsedUrl.searchParams.get('X-Amz-Expires'), '300');
      assert.equal(parsedUrl.searchParams.has('x-amz-checksum-crc32'), false);
      assert.equal(
        parsedUrl.searchParams.has('x-amz-sdk-checksum-algorithm'),
        false
      );
      assert.equal(
        [...parsedUrl.searchParams.keys()].some((k) => /checksum/i.test(k)),
        false
      );
      assert.equal(res.uploadUrl.includes('AAAAAA=='), false);
      assert.equal(res.publicUrl, 'https://s3.vunph.click/media/items/pho-bo.webp');
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v !== undefined) process.env[k] = v;
        else delete process.env[k];
      }
    }
  });
});

// ============================================================================
// SUITE 6: SEED DATA INTEGRITY ACROSS 3 VERTICALS & 5 LOCALES
// ============================================================================
describe('Suite 6: Seed Data Integrity (seed-data.ts)', () => {
  test('6.1 SEED_SHOPS covers all 3 verticals (fnb, service, retail)', () => {
    assert.equal(SEED_SHOPS.length, 3);
    const verticals = new Set(SEED_SHOPS.map((s) => s.vertical));
    assert.deepEqual(verticals, new Set(['fnb', 'service', 'retail']));
  });

  test('6.2 Every SEED_ITEM has positive price and complete 5-language name & description', () => {
    assert.ok(SEED_ITEMS.length >= 10);
    for (const item of SEED_ITEMS) {
      assert.ok(item.price > 0, `Item ${item.id} must have positive price`);
      for (const loc of ALL_LOCALES) {
        assert.ok(
          item.name_i18n[loc] && item.name_i18n[loc]!.length > 0,
          `Seed item ${item.id} missing name_i18n.${loc}`
        );
        assert.ok(
          item.desc_i18n[loc] && item.desc_i18n[loc]!.length > 0,
          `Seed item ${item.id} missing desc_i18n.${loc}`
        );
      }
    }
  });

  test('6.3 Every SEED_CATEGORY belongs to a valid SEED_SHOP and has 5-language names', () => {
    const shopIds = new Set(SEED_SHOPS.map((s) => s.id));
    for (const cat of SEED_CATEGORIES) {
      assert.ok(shopIds.has(cat.shop_id));
      for (const loc of ALL_LOCALES) {
        assert.ok(cat.name_i18n[loc]);
      }
    }
  });

  test('6.4 Every SEED_POST has 5-language title and content', () => {
    assert.ok(SEED_POSTS.length >= 3);
    for (const post of SEED_POSTS) {
      for (const loc of ALL_LOCALES) {
        assert.ok(post.title_i18n[loc]);
        assert.ok(post.content_i18n[loc]);
      }
    }
  });

  test('6.5 SEED_PROFILE has valid owner email and plan tier', () => {
    assert.ok(SEED_PROFILE.email.includes('@'));
    assert.ok(['free', 'basic', 'premium'].includes(SEED_PROFILE.plan));
  });
});

// ============================================================================
// SUITE 7: mPOS ORDER ENGINE, INVENTORY STOCK DEDUCTION & REVENUE ANALYTICS
// ============================================================================
describe('Suite 7: mPOS Order, Inventory & Revenue Engine (mpos-store.ts)', () => {
  const testItemId = 'unit-test-item-999';

  test('7.1 setItemStockMetadata & enrichItemsWithInventory set and enrich stock_quantity and sold_count', async () => {
    await setItemStockMetadata(testItemId, 12, 5);

    const mockItems: CatalogItem[] = [
      {
        id: testItemId,
        shop_id: 'shop-fnb-001',
        category_id: 'cat-fnb-1',
        sort_order: 1,
        price: 50000,
        is_available: true,
        is_featured: false,
        name_i18n: { vi: 'Món Unit Test' },
        desc_i18n: { vi: 'Mô tả' },
        options_json: [],
        view_count: 0,
      },
    ];

    const enriched = enrichItemsWithInventory(mockItems);
    assert.equal(enriched[0].stock_quantity, 12);
    assert.equal(enriched[0].sold_count, 5);
    assert.equal(enriched[0].is_available, true);
  });

  test('7.2 enrichItemsWithInventory automatically forces is_available = false when stock_quantity === 0', async () => {
    await setItemStockMetadata(testItemId, 0, 17);

    const mockItems: CatalogItem[] = [
      {
        id: testItemId,
        shop_id: 'shop-fnb-001',
        category_id: 'cat-fnb-1',
        sort_order: 1,
        price: 50000,
        is_available: true,
        is_featured: false,
        name_i18n: { vi: 'Món Hết Tồn Kho' },
        desc_i18n: { vi: '' },
        options_json: [],
        view_count: 0,
      },
    ];

    const enriched = enrichItemsWithInventory(mockItems);
    assert.equal(enriched[0].stock_quantity, 0);
    assert.equal(
      enriched[0].is_available,
      false,
      'Item with 0 stock must be marked unavailable'
    );
  });

  test('7.3 setItemStockMetadata supports unlimited stock (null) and clamps negative values to 0', async () => {
    await setItemStockMetadata(testItemId, -10, 3);
    let enriched = enrichItemsWithInventory([
      {
        id: testItemId,
        shop_id: 'shop-fnb-001',
        category_id: 'cat-fnb-1',
        sort_order: 1,
        price: 50000,
        is_available: true,
        is_featured: false,
        name_i18n: { vi: 'Món Test' },
        desc_i18n: { vi: '' },
        options_json: [],
        view_count: 0,
      },
    ]);
    assert.equal(enriched[0].stock_quantity, 0);

    await setItemStockMetadata(testItemId, null, 3);
    enriched = enrichItemsWithInventory(enriched);
    assert.equal(enriched[0].stock_quantity, null);
  });

  test('7.4 dbCreateOrder calculates total_amount with extra_price and deducts stock_quantity', async () => {
    await setItemStockMetadata(testItemId, 5, 10);

    const order = await dbCreateOrder({
      shop_id: 'shop-fnb-001',
      table_label: 'Bàn Unit-01',
      visitor_lang: 'en',
      payment_method: 'cash',
      source: 'qr_table',
      items: [
        {
          item_id: testItemId,
          name_vi: 'Phở Unit Test',
          quantity: 2,
          unit_price: 50000,
          extra_price: 15000, // (50k + 15k) * 2 = 130,000
          selected_choices: [],
        },
      ],
    });

    assert.equal(order.total_amount, 130000);
    assert.equal(order.status, 'new');
    assert.equal(order.payment_status, 'unpaid');

    const enriched = enrichItemsWithInventory([
      {
        id: testItemId,
        shop_id: 'shop-fnb-001',
        category_id: 'cat-fnb-1',
        sort_order: 1,
        price: 50000,
        is_available: true,
        is_featured: false,
        name_i18n: { vi: 'Phở Unit Test' },
        desc_i18n: { vi: '' },
        options_json: [],
        view_count: 0,
      },
    ]);
    assert.equal(enriched[0].stock_quantity, 3); // 5 - 2 = 3
    assert.equal(enriched[0].sold_count, 12); // 10 + 2 = 12

    // Clean up by cancelling order
    await dbUpdateOrderStatus(order.id, { status: 'cancelled' });
  });

  test('7.5 dbCreateOrder throws an error when ordering more than remaining stock_quantity', async () => {
    await setItemStockMetadata(testItemId, 2, 0);

    await assert.rejects(
      async () => {
        await dbCreateOrder({
          shop_id: 'shop-fnb-001',
          table_label: 'Bàn Quá Tồn',
          items: [
            {
              item_id: testItemId,
              name_vi: 'Món Chỉ Còn 2',
              quantity: 5,
              unit_price: 40000,
              extra_price: 0,
              selected_choices: [],
            },
          ],
        });
      },
      (err: Error) => {
        assert.ok(err.message.includes('chỉ còn 2'));
        return true;
      }
    );
  });

  test('7.6 dbCreateOrder throws an error when items array is empty', async () => {
    await assert.rejects(async () => {
      await dbCreateOrder({
        shop_id: 'shop-fnb-001',
        table_label: 'Bàn Trống',
        items: [],
      });
    });
  });

  test('7.7 dbUpdateOrderStatus transitions new -> preparing -> completed -> cancelled and restores stock', async () => {
    await setItemStockMetadata(testItemId, 10, 0);

    const created = await dbCreateOrder({
      shop_id: 'shop-fnb-001',
      table_label: 'Bàn Unit-02',
      items: [
        {
          item_id: testItemId,
          name_vi: 'Món Test Trạng Thái',
          quantity: 4,
          unit_price: 30000,
          extra_price: 0,
          selected_choices: [],
        },
      ],
    });

    const prep = await dbUpdateOrderStatus(created.id, { status: 'preparing' });
    assert.equal(prep.status, 'preparing');

    // Fulfillment and payment are independent: completing service never marks paid
    const comp = await dbUpdateOrderStatus(created.id, { status: 'completed' });
    assert.equal(comp.status, 'completed');
    assert.equal(
      comp.payment_status,
      'unpaid',
      'Completing service must not implicitly collect payment'
    );
    await assert.rejects(
      () =>
        dbUpdateOrderStatus(created.id, {
          status: 'completed',
          payment_status: 'paid',
        }),
      /FULFILLMENT_CANNOT_COLLECT_PAYMENT/
    );

    const paid = await dbUpdateOrderStatus(created.id, {
      payment_status: 'paid',
      payment_method: 'cash',
    });
    assert.equal(paid.payment_status, 'paid');

    // A paid order can only be cancelled with an explicit refund plus reasons
    await assert.rejects(
      () => dbUpdateOrderStatus(created.id, { status: 'cancelled' }),
      /PAID_ORDER_REQUIRES_EXPLICIT_REFUND/
    );
    const cancelled = await dbUpdateOrderStatus(created.id, {
      status: 'cancelled',
      payment_status: 'refunded',
      refund_reason: 'Khách đổi ý',
      cancelled_reason: 'Khách đổi ý',
    });
    assert.equal(cancelled.status, 'cancelled');

    const fetched = await dbGetOrderById(created.id);
    assert.equal(fetched?.status, 'cancelled');

    const enriched = enrichItemsWithInventory([
      {
        id: testItemId,
        shop_id: 'shop-fnb-001',
        category_id: 'cat-fnb-1',
        sort_order: 1,
        price: 30000,
        is_available: true,
        is_featured: false,
        name_i18n: { vi: 'Món Test Trạng Thái' },
        desc_i18n: { vi: '' },
        options_json: [],
        view_count: 0,
      },
    ]);
    assert.equal(
      enriched[0].stock_quantity,
      10,
      'Stock must be restored back to 10 after cancellation'
    );
  });

  test('7.8 computeShopRevenueAndInventoryStats computes 7-day revenue, low-stock count, and top sellers', () => {
    const sampleItems = enrichItemsWithInventory(
      SEED_ITEMS.filter((i) => i.shop_id === 'shop-fnb-001')
    );
    const stats = computeShopRevenueAndInventoryStats(
      'shop-fnb-001',
      sampleItems
    );

    assert.equal(typeof stats.todayRevenue, 'number');
    assert.equal(typeof stats.totalRevenue, 'number');
    assert.ok(stats.totalRevenue >= stats.todayRevenue);
    assert.equal(stats.dailyRevenue7d.length, 7);
    assert.equal(stats.dailyRevenue7d[6].label, 'Hôm nay');
    assert.ok(Array.isArray(stats.topSellingItems));
    assert.ok(stats.topSellingItems.length <= 5);
    if (stats.topSellingItems.length >= 2) {
      assert.ok(
        stats.topSellingItems[0].sold_count >=
          stats.topSellingItems[1].sold_count,
        'Top selling items must be sorted descending by sold_count'
      );
    }
  });
});

// ============================================================================
// SUITE 8: SECURITY, AUTHORIZATION, WEBHOOK IDEMPOTENCY & MPOS CONCURRENCY
// ============================================================================
describe('Suite 8: Security, Authorization, Webhook & Concurrency Hardening', () => {
  const secItemId = 'item-unit-test-sec-888';

  test('8.1 (P0 #1) Admin API rejects spoofed x-admin-email header without valid signed token (401/403)', async () => {
    const spoofedGetReq = new Request(
      'http://localhost:3000/api/admin?adminEmail=hoangvu96z@gmail.com',
      {
        method: 'GET',
        headers: {
          'x-admin-email': 'hoangvu96z@gmail.com',
        },
      }
    );
    const getRes = await adminGet(spoofedGetReq);
    assert.equal(getRes.status, 401);

    // Owner A token trying to access /api/admin -> 403 Forbidden
    const ownerToken = issueSessionToken({
      id: 'owner-other-999',
      email: 'ownerA@example.com',
      role: 'owner',
    });
    const ownerAdminReq = new Request('http://localhost:3000/api/admin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
        'x-admin-email': 'hoangvu96z@gmail.com',
      },
      body: JSON.stringify({
        action: 'update_owner_plan',
        adminEmail: 'hoangvu96z@gmail.com',
        ownerId: 'owner-other-999',
        plan: 'premium',
      }),
    });
    const postRes = await adminPost(ownerAdminReq);
    assert.equal(postRes.status, 403);
  });

  test('8.2 (P0 #2) Session token verification rejects expired or tampered tokens, and salted scrypt verifies passwords safely', () => {
    const validToken = issueSessionToken(
      { id: 'owner-1', email: 'test@qlaok.vn', role: 'owner' },
      3600
    );
    const verified = verifySessionToken(validToken);
    assert.ok(verified);
    assert.equal(verified?.sub, 'owner-1');
    assert.equal(verified?.role, 'owner');

    // Tampered signature must return null
    const tampered = `${validToken.split('.')[0]}.forgedsignature123`;
    assert.equal(verifySessionToken(tampered), null);

    // Expired token must return null
    const expiredToken = issueSessionToken(
      { id: 'owner-1', email: 'test@qlaok.vn', role: 'owner' },
      -10
    );
    assert.equal(verifySessionToken(expiredToken), null);

    // Salted scrypt password hashing
    const h1 = hashPassword('MySecretPass!123');
    const h2 = hashPassword('MySecretPass!123');
    assert.ok(h1.startsWith('scrypt$'));
    assert.notEqual(h1, h2, 'Each scrypt hash must use a unique random salt');
    assert.equal(verifyPassword('MySecretPass!123', h1), true);
    assert.equal(verifyPassword('WrongPassword', h1), false);
  });

  test('8.3 (P0 #2) Auth API blocks registering Super Admin email and blocks unauthenticated sync_user', async () => {
    const hijackRegisterReq = new Request('http://localhost:3000/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'register',
        email: 'hoangvu96z@gmail.com',
        password: 'attackerPassword123',
        fullName: 'Attacker',
      }),
    });
    const regRes = await authPost(hijackRegisterReq);
    assert.equal(
      regRes.status,
      403,
      'Must block public registration overwrite of Super Admin email'
    );

    const hijackSyncReq = new Request('http://localhost:3000/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'sync_user',
        email: 'hoangvu96z@gmail.com',
      }),
    });
    const syncRes = await authPost(hijackSyncReq);
    assert.equal(
      syncRes.status,
      401,
      'Unauthenticated sync_user without verified token must return 401'
    );
  });

  test('8.4 (P0 #4) Business APIs reject anonymous and cross-owner access (401/403)', async () => {
    // Anonymous GET /api/orders?shopId=shop-fnb-001 must return 401
    const anonOrdersReq = new Request(
      'http://localhost:3000/api/orders?shopId=shop-fnb-001',
      { method: 'GET' }
    );
    const anonOrdersRes = await ordersGet(anonOrdersReq);
    assert.equal(anonOrdersRes.status, 401);

    // Anonymous PATCH /api/orders must return 401
    const anonPatchOrderReq = new Request('http://localhost:3000/api/orders', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderId: 'ord-seed-101',
        status: 'cancelled',
      }),
    });
    const anonPatchRes = await ordersPatch(anonPatchOrderReq);
    assert.equal(anonPatchRes.status, 401);

    // Owner B trying to PATCH Owner A's shop (shop-fnb-001 belongs to owner-demo-001) -> 403
    const otherOwnerToken = issueSessionToken({
      id: 'owner-intruder-777',
      email: 'intruder@example.com',
      role: 'owner',
    });
    const crossShopPatchReq = new Request('http://localhost:3000/api/shops', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${otherOwnerToken}`,
      },
      body: JSON.stringify({
        id: 'shop-fnb-001',
        name: 'Hacked Shop Name',
      }),
    });
    const crossShopRes = await shopsPatch(crossShopPatchReq);
    assert.ok(
      crossShopRes.status === 403 || crossShopRes.status === 404,
      `Expected 403 or 404 for cross-owner shop PATCH, got ${crossShopRes.status}`
    );
  });

  test('8.5 (P0 #5) Payment API blocks public switch_plan_direct, enforces owner/admin authority on create_order, and rejects unsigned or unknown webhooks', async () => {
    // Public switch_plan_direct without Super Admin token -> 403
    const switchReq = new Request(
      'http://localhost:3000/api/webhooks/payment',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'switch_plan_direct',
          plan: 'premium',
        }),
      }
    );
    const switchRes = await paymentPost(switchReq);
    assert.equal(switchRes.status, 403);

    // Anonymous create_order -> 401
    const anonCreateOrderRes = await paymentPost(
      new Request('http://localhost:3000/api/webhooks/payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_order',
          targetPlan: 'premium',
        }),
      })
    );
    assert.equal(anonCreateOrderRes.status, 401);

    // Seeded cashier/staff create_order -> 403
    const seededCashierToken = issueSessionToken({
      id: 'cashier-demo-001',
      email: 'thungan@qlaok.vn',
      role: 'owner',
    });
    const cashierCreateOrderRes = await paymentPost(
      new Request('http://localhost:3000/api/webhooks/payment', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${seededCashierToken}`,
        },
        body: JSON.stringify({
          action: 'create_order',
          targetPlan: 'basic',
        }),
      })
    );
    assert.equal(cashierCreateOrderRes.status, 403);

    // Non-admin owner attempting to spoof another ownerId on create_order -> 403
    const demoOwnerToken = issueSessionToken({
      id: SEED_PROFILE.id,
      email: SEED_PROFILE.email,
      role: 'owner',
    });
    const spoofOwnerCreateRes = await paymentPost(
      new Request('http://localhost:3000/api/webhooks/payment', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${demoOwnerToken}`,
        },
        body: JSON.stringify({
          action: 'create_order',
          targetPlan: 'premium',
          ownerId: 'owner-other-victim',
        }),
      })
    );
    assert.equal(spoofOwnerCreateRes.status, 403);

    // No hardcoded fallback secret exists any more: configure one explicitly for this test.
    // (<16 chars so it never becomes the session signing secret fallback.)
    const previousWebhookSecret = process.env.PAYMENT_WEBHOOK_SECRET;
    const previousSaasBankAccount = process.env.SAAS_BANK_ACCOUNT;
    const secret = 'unit-test-whsec';
    const saasAccount = '0123456789';
    process.env.PAYMENT_WEBHOOK_SECRET = secret;
    process.env.SAAS_BANK_ACCOUNT = saasAccount;
    const mockPaymentDb = {
      from: () => ({
        select: () => ({
          ilike: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
      }),
    };
    setSupabaseDbClientForTests(mockPaymentDb);
    try {
    // Unsigned webhook without secret -> 401
    const unsignedWebhookReq = new Request(
      'http://localhost:3000/api/webhooks/payment',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderCode: 'QLAOKP99999',
          transferAmount: 69000,
        }),
      }
    );
    const unsignedRes = await paymentPost(unsignedWebhookReq);
    assert.equal(unsignedRes.status, 401);

    // Signed webhook with missing amount -> 400 PAYMENT_AMOUNT_REQUIRED
    const missingAmountReq = new Request(
      'http://localhost:3000/api/webhooks/payment',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-webhook-secret': secret,
        },
        body: JSON.stringify({
          orderCode: 'QLAOKP_NON_EXISTENT_99999',
        }),
      }
    );
    const missingAmountRes = await paymentPost(missingAmountReq);
    assert.equal(missingAmountRes.status, 400);
    const missingAmountBody = await missingAmountRes.json();
    assert.equal(missingAmountBody.code, 'PAYMENT_AMOUNT_REQUIRED');

    // Signed webhook with zero amount -> 400 INVALID_PAYMENT_AMOUNT
    const zeroAmountReq = new Request(
      'http://localhost:3000/api/webhooks/payment',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-webhook-secret': secret,
        },
        body: JSON.stringify({
          orderCode: 'QLAOKP_NON_EXISTENT_99999',
          transferAmount: 0,
        }),
      }
    );
    const zeroAmountRes = await paymentPost(zeroAmountReq);
    assert.equal(zeroAmountRes.status, 400);
    const zeroAmountBody = await zeroAmountRes.json();
    assert.equal(zeroAmountBody.code, 'INVALID_PAYMENT_AMOUNT');

    // Signed webhook with negative amount -> 400 INVALID_PAYMENT_AMOUNT
    const negAmountReq = new Request(
      'http://localhost:3000/api/webhooks/payment',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-webhook-secret': secret,
        },
        body: JSON.stringify({
          orderCode: 'QLAOKP_NON_EXISTENT_99999',
          amount: -50000,
        }),
      }
    );
    const negAmountRes = await paymentPost(negAmountReq);
    assert.equal(negAmountRes.status, 400);
    const negAmountBody = await negAmountRes.json();
    assert.equal(negAmountBody.code, 'INVALID_PAYMENT_AMOUNT');

    // Signed webhook with outbound transferType -> 400 INVALID_TRANSFER_TYPE
    const outboundReq = new Request(
      'http://localhost:3000/api/webhooks/payment',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-webhook-secret': secret,
        },
        body: JSON.stringify({
          orderCode: 'QLAOKP_NON_EXISTENT_99999',
          transferAmount: 69000,
          transferType: 'out',
        }),
      }
    );
    const outboundRes = await paymentPost(outboundReq);
    assert.equal(outboundRes.status, 400);
    const outboundBody = await outboundRes.json();
    assert.equal(outboundBody.code, 'INVALID_TRANSFER_TYPE');

    // Signed webhook with unknown orderCode -> 404 (must NOT auto-create completed transaction)
    const unknownOrderReq = new Request(
      'http://localhost:3000/api/webhooks/payment',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-webhook-secret': secret,
        },
        body: JSON.stringify({
          orderCode: 'QLAOKP_NON_EXISTENT_99999',
          transferAmount: 69000,
          accountNumber: saasAccount,
        }),
      }
    );
    const unknownRes = await paymentPost(unknownOrderReq);
    assert.equal(unknownRes.status, 404);

    // Wrong secret -> 401
    const wrongSecretRes = await paymentPost(
      new Request('http://localhost:3000/api/webhooks/payment', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-webhook-secret': 'qlaok-webhook-secret-v1',
        },
        body: JSON.stringify({ orderCode: 'QLAOKP99999' }),
      })
    );
    assert.equal(wrongSecretRes.status, 401);
    } finally {
      setSupabaseDbClientForTests(null);
      if (previousWebhookSecret === undefined) {
        delete process.env.PAYMENT_WEBHOOK_SECRET;
      } else {
        process.env.PAYMENT_WEBHOOK_SECRET = previousWebhookSecret;
      }
      if (previousSaasBankAccount === undefined) {
        delete process.env.SAAS_BANK_ACCOUNT;
      } else {
        process.env.SAAS_BANK_ACCOUNT = previousSaasBankAccount;
      }
    }

    // Secret not configured -> every provider webhook is rejected (503), even with the old default secret
    delete process.env.PAYMENT_WEBHOOK_SECRET;
    try {
      const unconfiguredRes = await paymentPost(
        new Request('http://localhost:3000/api/webhooks/payment', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-webhook-secret': 'qlaok-webhook-secret-v1',
          },
          body: JSON.stringify({ orderCode: 'QLAOKP99999' }),
        })
      );
      assert.equal(unconfiguredRes.status, 503);
    } finally {
      if (previousWebhookSecret !== undefined) {
        process.env.PAYMENT_WEBHOOK_SECRET = previousWebhookSecret;
      }
    }
  });

  test('8.6 (P1 #6) dbCreateOrder enforces server catalog pricing and blocks customer paid/discount flags', async () => {
    // item-fnb-1 in SEED_ITEMS has price 65,000đ. Customer sends forged unit_price=1, payment_status='paid', markCompletedImmediately=true, discount_amount=50000
    await setItemStockMetadata('item-fnb-1', 20, 0);

    const customerOrder = await dbCreateOrder({
      shop_id: 'shop-fnb-001',
      table_label: 'Bàn Hack Giá',
      payment_status: 'paid',
      markCompletedImmediately: true,
      discount_amount: 50000,
      isStaffAuthorized: false,
      items: [
        {
          item_id: 'item-fnb-1',
          name_vi: 'Phở Bò Tái Nạm Đặc Biệt',
          quantity: 1,
          unit_price: 1, // Forged client price!
          extra_price: 0,
          selected_choices: getDefaultFnbSizeChoice(),
        },
      ],
    });

    assert.equal(
      customerOrder.status,
      'new',
      'Customer cannot mark order completed immediately'
    );
    assert.equal(
      customerOrder.payment_status,
      'unpaid',
      'Customer cannot mark order paid'
    );
    assert.equal(
      customerOrder.discount_amount,
      0,
      'Customer cannot apply staff discount'
    );

    await dbUpdateOrderStatus(customerOrder.id, { status: 'cancelled' });
  });

  test('8.7 (P1 #7) dbCreateOrder rejects negative/zero/fractional quantities and duplicate line stock overflow', async () => {
    await setItemStockMetadata(secItemId, 5, 0);

    // Negative quantity (-2) must be rejected and must NOT increase stock from 5 to 7!
    await assert.rejects(
      async () => {
        await dbCreateOrder({
          shop_id: 'shop-fnb-001',
          table_label: 'Bàn Số Âm',
          items: [
            {
              item_id: secItemId,
              name_vi: 'Món Test Âm',
              quantity: -2,
              unit_price: 50000,
              extra_price: 0,
              selected_choices: [],
            },
          ],
        });
      },
      (err: Error) => {
        assert.ok(err.message.includes('INVALID_QUANTITY'));
        return true;
      }
    );

    // Fractional quantity (1.5) must be rejected
    await assert.rejects(async () => {
      await dbCreateOrder({
        shop_id: 'shop-fnb-001',
        table_label: 'Bàn Số Lẻ',
        items: [
          {
            item_id: secItemId,
            name_vi: 'Món Test Lẻ',
            quantity: 1.5,
            unit_price: 50000,
            extra_price: 0,
            selected_choices: [],
          },
        ],
      });
    });

    // Two duplicate lines of the same item (4 + 4 = 8) when stock is 5 -> must be rejected!
    await assert.rejects(
      async () => {
        await dbCreateOrder({
          shop_id: 'shop-fnb-001',
          table_label: 'Bàn Dòng Trùng',
          items: [
            {
              item_id: secItemId,
              name_vi: 'Món Test Dòng 1',
              quantity: 4,
              unit_price: 50000,
              extra_price: 0,
              selected_choices: [],
            },
            {
              item_id: secItemId,
              name_vi: 'Món Test Dòng 2',
              quantity: 4,
              unit_price: 50000,
              extra_price: 0,
              selected_choices: [],
            },
          ],
        });
      },
      (err: Error) => {
        assert.ok(err.message.includes('chỉ còn 5'));
        return true;
      }
    );
  });

  test('8.8 (P1 #8) Concurrent orders serialize via mutex so two simultaneous orders of 4 against stock 5 reject the second, and idempotency_key deduplicates retries', async () => {
    await setItemStockMetadata(secItemId, 5, 0);

    const results = await Promise.allSettled([
      dbCreateOrder({
        shop_id: 'shop-fnb-001',
        table_label: 'Bàn Đồng Thời A',
        items: [
          {
            item_id: secItemId,
            name_vi: 'Món Tranh Chấp',
            quantity: 4,
            unit_price: 40000,
            extra_price: 0,
            selected_choices: [],
          },
        ],
      }),
      dbCreateOrder({
        shop_id: 'shop-fnb-001',
        table_label: 'Bàn Đồng Thời B',
        items: [
          {
            item_id: secItemId,
            name_vi: 'Món Tranh Chấp',
            quantity: 4,
            unit_price: 40000,
            extra_price: 0,
            selected_choices: [],
          },
        ],
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    assert.equal(
      fulfilled.length,
      1,
      'Exactly one of the two concurrent orders of 4 (stock 5) must succeed'
    );
    assert.equal(
      rejected.length,
      1,
      'The second concurrent order of 4 must be rejected because remaining stock is 1'
    );

    const enrichedAfterRace = enrichItemsWithInventory([
      {
        id: secItemId,
        shop_id: 'shop-fnb-001',
        category_id: 'cat-fnb-1',
        sort_order: 1,
        price: 40000,
        is_available: true,
        is_featured: false,
        name_i18n: { vi: 'Món Tranh Chấp' },
        desc_i18n: { vi: '' },
        options_json: [],
        view_count: 0,
      },
    ]);
    assert.equal(enrichedAfterRace[0].stock_quantity, 1);

    // Idempotency key retry test: sending the same idempotency_key returns existing order without deducting the remaining 1 stock
    const idempKey = `idemp-test-${Date.now()}`;
    const firstRetryOrder = await dbCreateOrder({
      shop_id: 'shop-fnb-001',
      table_label: 'Bàn Idemp',
      idempotency_key: idempKey,
      items: [
        {
          item_id: secItemId,
          name_vi: 'Món Tranh Chấp',
          quantity: 1,
          unit_price: 40000,
          extra_price: 0,
          selected_choices: [],
        },
      ],
    });
    const duplicateRetryOrder = await dbCreateOrder({
      shop_id: 'shop-fnb-001',
      table_label: 'Bàn Idemp',
      idempotency_key: idempKey,
      items: [
        {
          item_id: secItemId,
          name_vi: 'Món Tranh Chấp',
          quantity: 1,
          unit_price: 40000,
          extra_price: 0,
          selected_choices: [],
        },
      ],
    });
    assert.equal(firstRetryOrder.id, duplicateRetryOrder.id);

    // Clean up
    if (fulfilled[0]?.status === 'fulfilled') {
      await dbUpdateOrderStatus(fulfilled[0].value.id, { status: 'cancelled' });
    }
    await dbUpdateOrderStatus(firstRetryOrder.id, { status: 'cancelled' });
  });

  test('8.9 (P1 #9) Re-opening a cancelled order re-reserves stock so stock 5 -> buy 2 -> cancel -> reopen -> cancel ends at stock 5 (not 7)', async () => {
    await setItemStockMetadata(secItemId, 5, 0);

    const ord = await dbCreateOrder({
      shop_id: 'shop-fnb-001',
      table_label: 'Bàn State Machine',
      items: [
        {
          item_id: secItemId,
          name_vi: 'Món State Machine',
          quantity: 2,
          unit_price: 50000,
          extra_price: 0,
          selected_choices: [],
        },
      ],
    });

    // Cancel #1 -> stock restored to 5
    await dbUpdateOrderStatus(ord.id, { status: 'cancelled' });

    // Reopen (cancelled -> new) -> stock must be re-deducted to 3
    await dbUpdateOrderStatus(ord.id, { status: 'new' });
    const stockDuringReopen = enrichItemsWithInventory([
      {
        id: secItemId,
        shop_id: 'shop-fnb-001',
        category_id: 'cat-fnb-1',
        sort_order: 1,
        price: 50000,
        is_available: true,
        is_featured: false,
        name_i18n: { vi: 'Món State Machine' },
        desc_i18n: { vi: '' },
        options_json: [],
        view_count: 0,
      },
    ])[0].stock_quantity;
    assert.equal(
      stockDuringReopen,
      3,
      'Re-opening cancelled order must re-deduct 2 units from stock (5 -> 3)'
    );

    // Cancel #2 -> stock restored to 5 (never 7!)
    await dbUpdateOrderStatus(ord.id, { status: 'cancelled' });
    // Cancel #3 (redundant cancel on already-cancelled order) -> stock stays 5
    await dbUpdateOrderStatus(ord.id, { status: 'cancelled' });

    const finalStock = enrichItemsWithInventory([
      {
        id: secItemId,
        shop_id: 'shop-fnb-001',
        category_id: 'cat-fnb-1',
        sort_order: 1,
        price: 50000,
        is_available: true,
        is_featured: false,
        name_i18n: { vi: 'Món State Machine' },
        desc_i18n: { vi: '' },
        options_json: [],
        view_count: 0,
      },
    ])[0].stock_quantity;

    assert.equal(
      finalStock,
      5,
      'Final stock after buy 2 -> cancel -> reopen -> cancel must be 5, never 7'
    );
  });
});

// ============================================================================
// SUITE 9: MEMBERSHIPS, PERMISSIONS, QUOTE/DISCOUNT, PAYMENT/REFUND & TABLE BILL
// ============================================================================
describe('Suite 9: Shop Memberships, Shared Quote/Discount, Payment Lifecycle & Table Billing', () => {
  test('9.1 Default role permissions enforce owner vs cashier vs staff boundaries', () => {
    const staffPerms = DEFAULT_ROLE_PERMISSIONS.staff;
    const cashierPerms = DEFAULT_ROLE_PERMISSIONS.cashier;
    const ownerPerms = DEFAULT_ROLE_PERMISSIONS.owner;

    // Staff can view/create/fulfill orders and print kitchen tickets
    assert.ok(staffPerms.includes('orders.view'));
    assert.ok(staffPerms.includes('orders.create'));
    assert.ok(staffPerms.includes('orders.fulfill'));
    assert.ok(staffPerms.includes('orders.print_kitchen'));

    // Staff CANNOT collect payment, apply discounts, refund, edit bank, or view revenue by default
    assert.ok(!staffPerms.includes('payment.collect'));
    assert.ok(!staffPerms.includes('discount.apply'));
    assert.ok(!staffPerms.includes('payment.refund'));
    assert.ok(!staffPerms.includes('settings.bank'));
    assert.ok(!staffPerms.includes('reports.view'));

    // Cashier can collect payment, apply discounts, and print provisional bills, but cannot edit bank or manage members by default
    assert.ok(cashierPerms.includes('orders.print_provisional'));
    assert.ok(cashierPerms.includes('payment.collect'));
    assert.ok(cashierPerms.includes('discount.apply'));
    assert.ok(!cashierPerms.includes('settings.bank'));
    assert.ok(!cashierPerms.includes('members.manage'));

    // Owner has all permissions
    assert.ok(ownerPerms.includes('payment.collect'));
    assert.ok(ownerPerms.includes('payment.refund'));
    assert.ok(ownerPerms.includes('settings.bank'));
    assert.ok(ownerPerms.includes('reports.view'));
    assert.ok(ownerPerms.includes('members.manage'));
  });

  test('9.2 Server API enforces staff vs cashier permissions and redacts revenue stats for staff', async () => {
    const shopId = 'shop-fnb-001';
    const staffUserId = 'staff-member-test-001';
    const cashierUserId = 'cashier-member-test-001';

    await dbUpsertShopMembership({
      shop_id: shopId,
      user_id: staffUserId,
      email: 'staff01@qlaok.vn',
      full_name: 'Nhân viên Phục vụ',
      role: 'staff',
    });

    await dbUpsertShopMembership({
      shop_id: shopId,
      user_id: cashierUserId,
      email: 'cashier01@qlaok.vn',
      full_name: 'Thu ngân Ca Sáng',
      role: 'cashier',
    });

    const staffToken = issueSessionToken({
      id: staffUserId,
      email: 'staff01@qlaok.vn',
      role: 'owner',
    });
    const cashierToken = issueSessionToken({
      id: cashierUserId,
      email: 'cashier01@qlaok.vn',
      role: 'owner',
    });

    // Staff GET /api/orders succeeds (orders.view), but revenue numbers in stats are redacted (null) because staff lacks reports.view
    const staffGetRes = await ordersGet(
      new Request(`http://localhost:3000/api/orders?shopId=${shopId}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${staffToken}` },
      })
    );
    assert.equal(staffGetRes.status, 200);
    const staffGetData = await staffGetRes.json();
    assert.equal(
      staffGetData.stats?.todayRevenue,
      null,
      'Staff must not see todayRevenue'
    );
    assert.equal(
      staffGetData.stats?.totalRevenue,
      null,
      'Staff must not see totalRevenue'
    );
    assert.deepEqual(
      staffGetData.stats?.dailyRevenue7d,
      [],
      'Staff must not see 7-day revenue chart'
    );
    assert.equal(staffGetData.membership?.role, 'staff');

    // Create a new unpaid order
    const testOrder = await dbCreateOrder({
      shop_id: shopId,
      table_label: 'Bàn Phân Quyền',
      items: [
        {
          item_id: 'item-fnb-1',
          name_vi: 'Phở Bò Tái Nạm',
          quantity: 1,
          unit_price: 55000,
          extra_price: 0,
          selected_choices: getDefaultFnbSizeChoice(),
        },
      ],
    });

    // Staff can mark order as preparing/completed (orders.fulfill)
    const staffFulfillRes = await ordersPatch(
      new Request('http://localhost:3000/api/orders', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${staffToken}`,
        },
        body: JSON.stringify({
          orderId: testOrder.id,
          status: 'completed',
        }),
      })
    );
    assert.equal(staffFulfillRes.status, 200);
    const fulfilledData = await staffFulfillRes.json();
    assert.equal(fulfilledData.order.status, 'completed');
    assert.equal(
      fulfilledData.order.payment_status,
      'unpaid',
      'Serving an order must NOT implicitly mark it paid'
    );

    // Staff CANNOT collect payment (payment_status: 'paid') -> 403
    const staffCollectRes = await ordersPatch(
      new Request('http://localhost:3000/api/orders', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${staffToken}`,
        },
        body: JSON.stringify({
          orderId: testOrder.id,
          payment_status: 'paid',
        }),
      })
    );
    assert.equal(staffCollectRes.status, 403);

    // Staff CANNOT apply manual discount -> 403
    const staffDiscountRes = await ordersPatch(
      new Request('http://localhost:3000/api/orders', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${staffToken}`,
        },
        body: JSON.stringify({
          orderId: testOrder.id,
          discount_amount: 10000,
        }),
      })
    );
    assert.equal(staffDiscountRes.status, 403);

    // Staff CANNOT update bank QR settings on /api/shops -> 403
    const staffBankPatchRes = await shopsPatch(
      new Request('http://localhost:3000/api/shops', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${staffToken}`,
        },
        body: JSON.stringify({
          id: shopId,
          theme_config: {
            primaryColor: '#10b981',
            layout: 'list',
            paymentQr: {
              bankId: 'VCB',
              accountNo: '9999999999',
              accountName: 'HACKED BANK',
            },
          },
        }),
      })
    );
    assert.equal(staffBankPatchRes.status, 403);

    // Cashier CAN collect payment -> 200
    const cashierCollectRes = await ordersPatch(
      new Request('http://localhost:3000/api/orders', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cashierToken}`,
        },
        body: JSON.stringify({
          orderId: testOrder.id,
          payment_status: 'paid',
          payment_method: 'cash',
          payment_idempotency_key: 'pay-idemp-cashier-1',
        }),
      })
    );
    assert.equal(cashierCollectRes.status, 200);
    const paidData = await cashierCollectRes.json();
    assert.equal(paidData.order.payment_status, 'paid');

    // Clean up membership & order (the paid order needs an explicit refund to cancel)
    await dbDeleteShopMembership(shopId, staffUserId);
    await dbDeleteShopMembership(shopId, cashierUserId);
    await dbUpdateOrderStatus(testOrder.id, {
      status: 'cancelled',
      payment_status: 'refunded',
      refund_reason: 'Dọn dẹp dữ liệu kiểm thử',
      cancelled_reason: 'Dọn dẹp dữ liệu kiểm thử',
    });
  });

  test('9.3 Shared quote engine calculates Flash Sale, Promo Banner voucher, and manual POS discounts accurately', () => {
    const quote = computeSharedOrderQuote({
      lines: [
        {
          item_id: 'item-quote-1',
          name_vi: 'Combo Lẩu Bò',
          quantity: 2,
          unit_price: 100000,
          original_unit_price: 100000,
          extra_price: 10000,
          selected_choices: [],
        },
      ],
      themeConfig: {
        primaryColor: '#10b981',
        layout: 'list',
        flashSale: {
          enabled: true,
          title: 'Flash Sale 20%',
          discountType: 'percent',
          discountValue: 20,
          itemIds: ['item-quote-1'],
        },
        promoBanner: {
          enabled: true,
          title: 'Giảm 15k cho đơn từ 100k',
          discountType: 'fixed_amount',
          discountValue: 15000,
          minOrderAmount: 100000,
          voucherCode: 'QLAOK15K',
        },
      },
      applyShopPromotions: true,
      discountCode: 'QLAOK15K',
      canApplyManualDiscount: false,
    });

    // Subtotal (100,000 + 10,000) * 2 = 220,000; Flash sale 20% off 100,000 * 2 = 40,000; Promo voucher = 15,000 -> total discount 55,000 -> total 165,000
    assert.equal(quote.subtotal_amount, 220000);
    assert.equal(quote.flash_discount_amount, 40000);
    assert.equal(quote.promo_banner_discount_amount, 15000);
    assert.equal(quote.promo_discount_amount, 55000);
    assert.equal(quote.discount_amount, 55000);
    assert.equal(quote.total_amount, 165000);
  });

  test('9.4 Editing items atomically updates subtotal/discount/bill_version, and paid orders reject item edits (ORDER_ALREADY_PAID)', async () => {
    const order = await dbCreateOrder({
      shop_id: 'shop-fnb-001',
      table_label: 'Bàn Atomic Bill',
      source: 'counter_pos',
      isStaffAuthorized: true,
      canApplyDiscount: true,
      discount_amount: 10000,
      items: [
        {
          item_id: 'item-fnb-1',
          name_vi: 'Phở Bò',
          quantity: 1,
          unit_price: 55000,
          extra_price: 0,
          selected_choices: getDefaultFnbSizeChoice(),
        },
      ],
    });

    assert.equal(order.subtotal_amount, 65000);
    assert.equal(order.discount_amount, 10000);
    assert.equal(order.total_amount, 55000);
    assert.equal(order.bill_version, 1);

    // Edit items to 2 bowls (130,000) while keeping 10,000 discount -> total 120,000 and bill_version 2
    const edited = await dbUpdateOrderStatus(order.id, {
      items: [
        {
          item_id: 'item-fnb-1',
          name_vi: 'Phở Bò',
          quantity: 2,
          unit_price: 55000,
          extra_price: 0,
          selected_choices: getDefaultFnbSizeChoice(),
        },
      ],
    });
    assert.ok(edited);
    assert.equal(edited.subtotal_amount, 130000);
    assert.equal(edited.discount_amount, 10000);
    assert.equal(edited.total_amount, 120000);
    assert.equal(edited.bill_version, 2);

    // Mark order as paid
    const paid = await dbUpdateOrderStatus(order.id, {
      payment_status: 'paid',
      payment_idempotency_key: 'pay-lock-test-1',
    });
    assert.equal(paid?.payment_status, 'paid');

    // Repeating same payment_idempotency_key is idempotent
    const paidIdemp = await dbUpdateOrderStatus(order.id, {
      payment_status: 'paid',
      payment_idempotency_key: 'pay-lock-test-1',
    });
    assert.equal(paidIdemp?.id, order.id);

    // Editing items on a paid order must throw ORDER_ALREADY_PAID
    await assert.rejects(
      async () => {
        await dbUpdateOrderStatus(order.id, {
          items: [
            {
              item_id: 'item-fnb-1',
              name_vi: 'Phở Bò',
              quantity: 3,
              unit_price: 55000,
              extra_price: 0,
              selected_choices: [],
            },
          ],
        });
      },
      (err: Error) => err.message.includes('ORDER_ALREADY_PAID')
    );

    // Refund transition paid -> refunded
    const refunded = await dbUpdateOrderStatus(order.id, {
      payment_status: 'refunded',
      refund_reason: 'Khách đổi món sau khi thanh toán',
      refunded_by: 'owner-demo-001',
    });
    assert.equal(refunded?.payment_status, 'refunded');
    assert.equal(refunded?.refund_reason, 'Khách đổi món sau khi thanh toán');

    await dbUpdateOrderStatus(order.id, { status: 'cancelled' });
  });

  test('9.5 Kitchen waste policy (restock_items: false) records waste without restoring stock, and revenue counts only paid orders', async () => {
    const wasteItemId = 'unit-test-item-waste-905';
    await setItemStockMetadata(wasteItemId, 10, 0);

    const order = await dbCreateOrder({
      shop_id: 'shop-fnb-001',
      table_label: 'Bàn Hủy Bếp',
      items: [
        {
          item_id: wasteItemId,
          name_vi: 'Món Đã Nấu Hủy',
          quantity: 3,
          unit_price: 50000,
          extra_price: 0,
          selected_choices: [],
        },
      ],
    });

    // Move to preparing (kitchen started cooking)
    await dbUpdateOrderStatus(order.id, { status: 'preparing' });

    // Cancel with restock_items: false (kitchen waste)
    const cancelledWaste = await dbUpdateOrderStatus(order.id, {
      status: 'cancelled',
      restock_items: false,
      cancelled_reason: 'Khách bỏ về khi bếp đã chế biến',
    });
    assert.equal(cancelledWaste?.status, 'cancelled');
    assert.equal(cancelledWaste?.waste_recorded, true);

    // Stock must remain 7 (not restored to 10) because kitchen already cooked the items
    const enrichedAfterWaste = enrichItemsWithInventory([
      {
        id: wasteItemId,
        shop_id: 'shop-fnb-001',
        category_id: 'cat-fnb-1',
        sort_order: 1,
        price: 50000,
        is_available: true,
        is_featured: false,
        name_i18n: { vi: 'Món Đã Nấu Hủy' },
        desc_i18n: { vi: '' },
        options_json: [],
        view_count: 0,
      },
    ]);
    assert.equal(enrichedAfterWaste[0].stock_quantity, 7);

    // Verify completed-but-unpaid order does NOT inflate revenue stats
    const sampleItems = enrichItemsWithInventory(
      SEED_ITEMS.filter((i) => i.shop_id === 'shop-fnb-001')
    );
    const baselineRevenue = computeShopRevenueAndInventoryStats(
      'shop-fnb-001',
      sampleItems
    ).totalRevenue;

    const servedUnpaid = await dbCreateOrder({
      shop_id: 'shop-fnb-001',
      table_label: 'Bàn Phục Vụ Chưa Thu',
      items: [
        {
          item_id: 'item-fnb-1',
          name_vi: 'Phở Bò',
          quantity: 1,
          unit_price: 55000,
          extra_price: 0,
          selected_choices: getDefaultFnbSizeChoice(),
        },
      ],
    });
    await dbUpdateOrderStatus(servedUnpaid.id, { status: 'completed' });

    const afterServedUnpaidRevenue = computeShopRevenueAndInventoryStats(
      'shop-fnb-001',
      sampleItems
    ).totalRevenue;
    assert.equal(
      afterServedUnpaidRevenue,
      baselineRevenue,
      'Completed but unpaid order must not be added to collected revenue'
    );

    await dbUpdateOrderStatus(servedUnpaid.id, { payment_status: 'paid' });
    const afterPaidRevenue = computeShopRevenueAndInventoryStats(
      'shop-fnb-001',
      sampleItems
    ).totalRevenue;
    assert.equal(
      afterPaidRevenue,
      baselineRevenue + servedUnpaid.total_amount,
      'Once paid, order total must be added to collected revenue'
    );

    await dbUpdateOrderStatus(servedUnpaid.id, {
      status: 'cancelled',
      payment_status: 'refunded',
      refund_reason: 'Dọn dẹp dữ liệu kiểm thử',
      cancelled_reason: 'Dọn dẹp dữ liệu kiểm thử',
    });
  });

  test('9.6 Table bill combines multiple unpaid rounds for the same table session and settles them together', async () => {
    const sessionId = `sess-table-09-${Date.now()}`;
    const round1 = await dbCreateOrder({
      shop_id: 'shop-fnb-001',
      table_label: 'Bàn 09 Gộp Bill',
      session_id: sessionId,
      items: [
        {
          item_id: 'item-fnb-1',
          name_vi: 'Phở Bò',
          quantity: 1,
          unit_price: 55000,
          extra_price: 0,
          selected_choices: getDefaultFnbSizeChoice(),
        },
      ],
    });
    const round2 = await dbCreateOrder({
      shop_id: 'shop-fnb-001',
      table_label: 'Bàn 09 Gộp Bill',
      session_id: sessionId,
      items: [
        {
          item_id: 'item-fnb-1',
          name_vi: 'Phở Bò',
          quantity: 2,
          unit_price: 55000,
          extra_price: 0,
          selected_choices: getDefaultFnbSizeChoice(),
        },
      ],
    });

    const billBefore = await dbGetTableBill({
      shop_id: 'shop-fnb-001',
      session_id: sessionId,
    });
    assert.equal(billBefore.order_ids.length, 2);
    assert.equal(
      billBefore.total_amount,
      round1.total_amount + round2.total_amount
    );
    assert.equal(billBefore.payment_status, 'unpaid');

    const settledBill = await dbSettleTableBill({
      shop_id: 'shop-fnb-001',
      session_id: sessionId,
      payment_method: 'vietqr',
      paid_by: 'owner-demo-001',
    });
    assert.equal(settledBill.payment_status, 'paid');

    const r1After = await dbGetOrderById(round1.id);
    const r2After = await dbGetOrderById(round2.id);
    assert.equal(r1After?.payment_status, 'paid');
    assert.equal(r2After?.payment_status, 'paid');

    // Settled rounds are paid, so cancelling them needs an explicit refund
    const refundPatch = {
      status: 'cancelled' as const,
      payment_status: 'refunded' as const,
      refund_reason: 'Dọn dẹp dữ liệu kiểm thử',
      cancelled_reason: 'Dọn dẹp dữ liệu kiểm thử',
    };
    await dbUpdateOrderStatus(round1.id, refundPatch);
    await dbUpdateOrderStatus(round2.id, refundPatch);
  });

  test('9.7 Customer tracking_token allows pre-acceptance order edit while new+unpaid and blocks edit once preparing', async () => {
    const created = await dbCreateOrder({
      shop_id: 'shop-fnb-001',
      table_label: 'Bàn QR Khách',
      items: [
        {
          item_id: 'item-fnb-1',
          name_vi: 'Phở Bò',
          quantity: 1,
          unit_price: 55000,
          extra_price: 0,
          selected_choices: getDefaultFnbSizeChoice(),
        },
      ],
    });
    assert.ok(created.tracking_token);

    // Customer edit WITH valid trackingToken while status === 'new' -> 200
    const validCustomerEditRes = await ordersPatch(
      new Request('http://localhost:3000/api/orders', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: created.id,
          trackingToken: created.tracking_token,
          customer_note: 'Ít hành, thêm ớt',
          // Server catalog price is 65,000 VND, so the edited 2-item quote is 130,000 VND.
          expected_total: 130000,
          items: [
            {
              item_id: 'item-fnb-1',
              name_vi: 'Phở Bò',
              quantity: 2,
              unit_price: 55000,
              extra_price: 0,
              selected_choices: getDefaultFnbSizeChoice(),
            },
          ],
        }),
      })
    );
    assert.equal(
      validCustomerEditRes.status,
      200,
      JSON.stringify(await validCustomerEditRes.clone().json())
    );
    const editedPayload = await validCustomerEditRes.json();
    assert.equal(editedPayload.order.items[0].quantity, 2);

    // Move order to 'preparing'
    await dbUpdateOrderStatus(created.id, { status: 'preparing' });

    // Customer edit after kitchen accepted ('preparing') -> 409 conflict
    const lateCustomerEditRes = await ordersPatch(
      new Request('http://localhost:3000/api/orders', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: created.id,
          trackingToken: created.tracking_token,
          customer_note: 'Đổi ý sau khi bếp đã nấu',
        }),
      })
    );
    assert.equal(lateCustomerEditRes.status, 409);

    await dbUpdateOrderStatus(created.id, { status: 'cancelled' });
  });

  test('9.7b Customer tracking_token allows guest self-cancellation while new+unpaid, restores stock exactly once, logs customer_cancel_order, and rejects invalid token and post-cancellation edits', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const os = await import('node:os');

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'order-audit-test-'));
    const tempAuditLogFile = path.join(tempDir, 'order-audit.log.jsonl');
    setOrderAuditLogFileForTests(tempAuditLogFile);

    const testItemId = 'item-fnb-1';
    const initialStockEnriched = enrichItemsWithInventory(
      SEED_ITEMS.filter((i) => i.id === testItemId)
    )[0];
    const originalStockQuantity = initialStockEnriched?.stock_quantity;
    const originalSoldCount = initialStockEnriched?.sold_count;

    let created: Awaited<ReturnType<typeof dbCreateOrder>> | null = null;
    let preparingOrder: Awaited<ReturnType<typeof dbCreateOrder>> | null = null;
    let paidOrder: Awaited<ReturnType<typeof dbCreateOrder>> | null = null;

    try {
      await setItemStockMetadata(testItemId, 10, 0);

      created = await dbCreateOrder({
        shop_id: 'shop-fnb-001',
        table_label: 'Bàn Test Guest Cancel',
        items: [
          {
            item_id: testItemId,
            name_vi: 'Phở Bò Tái Nạm',
            quantity: 2,
            unit_price: 55000,
            extra_price: 0,
            selected_choices: getDefaultFnbSizeChoice(),
          },
        ],
      });

      assert.ok(created.tracking_token, 'Guest order must generate a tracking token');
      assert.equal(created.status, 'new');
      assert.equal(created.payment_status, 'unpaid');

      // 1. Stock deducted on creation: 10 - 2 = 8
      let enriched = enrichItemsWithInventory(
        SEED_ITEMS.filter((i) => i.id === testItemId)
      );
      assert.equal(enriched[0].stock_quantity, 8, 'Stock must deduct 2 on creation');

      // 2. Reject cancellation with wrong/invalid tracking token (403 INVALID_TRACKING_TOKEN)
      const wrongTokenRes = await ordersPatch(
        new Request('http://localhost:3000/api/orders', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderId: created.id,
            trackingToken: 'forged-invalid-token-999',
            status: 'cancelled',
          }),
        })
      );
      assert.equal(wrongTokenRes.status, 403);
      const wrongTokenJson = await wrongTokenRes.json();
      assert.equal(wrongTokenJson.code, 'INVALID_TRACKING_TOKEN');

      // 3. Reject cancellation when missing tracking token entirely as anonymous guest (401)
      const noTokenRes = await ordersPatch(
        new Request('http://localhost:3000/api/orders', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderId: created.id,
            status: 'cancelled',
          }),
        })
      );
      assert.equal(noTokenRes.status, 401);

      // Verify state and stock are unchanged after rejected attempts
      let currentOrder = await dbGetOrderById(created.id);
      assert.equal(currentOrder?.status, 'new');
      enriched = enrichItemsWithInventory(
        SEED_ITEMS.filter((i) => i.id === testItemId)
      );
      assert.equal(enriched[0].stock_quantity, 8);

      // 4. Valid guest cancellation with correct tracking token succeeds while new + unpaid (200)
      const cancelRes = await ordersPatch(
        new Request('http://localhost:3000/api/orders', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderId: created.id,
            trackingToken: created.tracking_token,
            status: 'cancelled',
          }),
        })
      );
      assert.equal(cancelRes.status, 200);
      const cancelJson = await cancelRes.json();
      assert.equal(cancelJson.order.status, 'cancelled');

      // 5. Final order status in database is cancelled
      currentOrder = await dbGetOrderById(created.id);
      assert.equal(currentOrder?.status, 'cancelled');

      // 6. Stock is restored exactly once (8 -> 10)
      enriched = enrichItemsWithInventory(
        SEED_ITEMS.filter((i) => i.id === testItemId)
      );
      assert.equal(
        enriched[0].stock_quantity,
        10,
        'Stock must be restored to 10 after cancellation'
      );

      // 7. customer_cancel_order audit entry is recorded
      assert.ok(fs.existsSync(tempAuditLogFile), 'Audit log file must exist in temp directory');
      const auditAfter = fs.readFileSync(tempAuditLogFile, 'utf8');
      const newAuditLines = auditAfter
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
      const cancelAudit = newAuditLines.find(
        (entry) =>
          entry.orderId === created!.id && entry.action === 'customer_cancel_order'
      );
      assert.ok(cancelAudit, 'Must record customer_cancel_order audit entry');
      assert.equal(cancelAudit.actorId, 'customer_tracking');
      assert.equal(cancelAudit.actorRole, 'customer');

      // 8. Edit after cancellation is rejected (409 ORDER_ALREADY_ACCEPTED)
      const postCancelEditRes = await ordersPatch(
        new Request('http://localhost:3000/api/orders', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderId: created.id,
            trackingToken: created.tracking_token,
            customer_note: 'Muốn đổi món sau khi đã hủy',
          }),
        })
      );
      assert.equal(postCancelEditRes.status, 409);
      const postCancelEditJson = await postCancelEditRes.json();
      assert.equal(postCancelEditJson.code, 'ORDER_ALREADY_ACCEPTED');

      // 9. Repeated identical cancel on already-cancelled order is idempotent (200), does NOT restock again, and does NOT duplicate audit log
      const repeatCancelRes = await ordersPatch(
        new Request('http://localhost:3000/api/orders', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderId: created.id,
            trackingToken: created.tracking_token,
            status: 'cancelled',
          }),
        })
      );
      assert.equal(repeatCancelRes.status, 200);
      const repeatCancelJson = await repeatCancelRes.json();
      assert.equal(repeatCancelJson.order.status, 'cancelled');
      enriched = enrichItemsWithInventory(
        SEED_ITEMS.filter((i) => i.id === testItemId)
      );
      assert.equal(
        enriched[0].stock_quantity,
        10,
        'Stock must remain 10 (not restored more than once)'
      );
      const auditAfterReplay = fs.readFileSync(tempAuditLogFile, 'utf8');
      const replayAuditLines = auditAfterReplay
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
      const cancelAuditsAfterReplay = replayAuditLines.filter(
        (entry) =>
          entry.orderId === created!.id && entry.action === 'customer_cancel_order'
      );
      assert.equal(
        cancelAuditsAfterReplay.length,
        1,
        'Audit log must contain exactly one customer_cancel_order record after replay'
      );

      // 10. Also assert that if an order were already preparing or paid, guest cancellation would be rejected (409)
      preparingOrder = await dbCreateOrder({
        shop_id: 'shop-fnb-001',
        table_label: 'Bàn Bếp Đang Làm',
        items: [
          {
            item_id: testItemId,
            name_vi: 'Phở Bò Tái Nạm',
            quantity: 1,
            unit_price: 55000,
            extra_price: 0,
            selected_choices: getDefaultFnbSizeChoice(),
          },
        ],
      });
      await dbUpdateOrderStatus(preparingOrder.id, { status: 'preparing' });
      const cancelPreparingRes = await ordersPatch(
        new Request('http://localhost:3000/api/orders', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderId: preparingOrder.id,
            trackingToken: preparingOrder.tracking_token,
            status: 'cancelled',
          }),
        })
      );
      assert.equal(cancelPreparingRes.status, 409);
      const cancelPreparingJson = await cancelPreparingRes.json();
      assert.equal(cancelPreparingJson.code, 'ORDER_ALREADY_ACCEPTED');
      await dbUpdateOrderStatus(preparingOrder.id, { status: 'cancelled' });

      paidOrder = await dbCreateOrder({
        shop_id: 'shop-fnb-001',
        table_label: 'Bàn Đã Thu Tiền',
        items: [
          {
            item_id: testItemId,
            name_vi: 'Phở Bò Tái Nạm',
            quantity: 1,
            unit_price: 55000,
            extra_price: 0,
            selected_choices: getDefaultFnbSizeChoice(),
          },
        ],
      });
      await dbUpdateOrderStatus(paidOrder.id, { payment_status: 'paid' });
      const cancelPaidRes = await ordersPatch(
        new Request('http://localhost:3000/api/orders', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderId: paidOrder.id,
            trackingToken: paidOrder.tracking_token,
            status: 'cancelled',
          }),
        })
      );
      assert.equal(cancelPaidRes.status, 409);
      const cancelPaidJson = await cancelPaidRes.json();
      assert.equal(cancelPaidJson.code, 'ORDER_ALREADY_ACCEPTED');
      await dbUpdateOrderStatus(paidOrder.id, {
        status: 'cancelled',
        payment_status: 'refunded',
        refund_reason: 'Dọn dẹp dữ liệu kiểm thử',
        cancelled_reason: 'Dọn dẹp dữ liệu kiểm thử',
      });
    } finally {
      try {
        try {
          if (created?.id) {
            await dbUpdateOrderStatus(created.id, { status: 'cancelled' }).catch(() => {});
          }
          if (preparingOrder?.id) {
            await dbUpdateOrderStatus(preparingOrder.id, { status: 'cancelled' }).catch(() => {});
          }
          if (paidOrder?.id) {
            await dbUpdateOrderStatus(paidOrder.id, {
              status: 'cancelled',
              payment_status: 'refunded',
              refund_reason: 'Dọn dẹp dữ liệu kiểm thử',
              cancelled_reason: 'Dọn dẹp dữ liệu kiểm thử',
            }).catch(() => {});
          }
        } finally {
          await setItemStockMetadata(testItemId, originalStockQuantity, originalSoldCount);
        }
      } finally {
        try {
          setOrderAuditLogFileForTests(null);
        } finally {
          try {
            fs.rmSync(tempDir, { recursive: true, force: true });
          } catch {
            // ignore fs cleanup error
          }
        }
      }
    }
  });

  test('9.8 Unconfigured bank QR returns isConfigured=false and empty qrImageUrl (no fake demo account 0905123456), and print counters increment per ticket type', async () => {
    const unconfiguredShop = {
      ...SEED_SHOPS[0],
      theme_config: {
        primaryColor: '#10b981',
        layout: 'list' as const,
      },
    };
    const qrInfo = getShopPaymentQrInfo(unconfiguredShop, 120000, 'ORD-123');
    assert.equal(qrInfo.isConfigured, false);
    assert.equal(qrInfo.qrImageUrl, '');
    assert.ok(!qrInfo.accountNumber.includes('0905123456'));

    // Configured mobile paymentQr works seamlessly with getShopPaymentQrInfo
    const configuredShop = {
      ...SEED_SHOPS[0],
      theme_config: {
        primaryColor: '#10b981',
        layout: 'list' as const,
        paymentQr: {
          bankId: 'VCB',
          accountNo: '0123456789',
          accountName: 'NGUYEN VAN A',
        },
      },
    };
    const validQr = getShopPaymentQrInfo(configuredShop, 120000, 'ORD-123');
    assert.equal(validQr.isConfigured, true);
    assert.ok(validQr.qrImageUrl.includes('img.vietqr.io/image/VCB-0123456789'));

    // Ticket print counters track kitchen, provisional, and receipt separately
    const order = await dbCreateOrder({
      shop_id: 'shop-fnb-001',
      table_label: 'Bàn Test In Phiếu',
      items: [
        {
          item_id: 'item-fnb-1',
          name_vi: 'Phở Bò',
          quantity: 1,
          unit_price: 55000,
          extra_price: 0,
          selected_choices: getDefaultFnbSizeChoice(),
        },
      ],
    });
    const afterKitchen1 = await dbRecordOrderPrint(order.id, 'kitchen');
    assert.equal(afterKitchen1?.order.kitchen_printed_count, 1);
    assert.equal(afterKitchen1?.order.provisional_printed_count || 0, 0);
    assert.equal(afterKitchen1?.isReprint, false);

    const afterProvisional1 = await dbRecordOrderPrint(order.id, 'provisional');
    assert.equal(afterProvisional1?.order.kitchen_printed_count, 1);
    assert.equal(afterProvisional1?.order.provisional_printed_count, 1);

    const afterReceipt1 = await dbRecordOrderPrint(order.id, 'receipt');
    assert.equal(afterReceipt1?.order.receipt_printed_count, 1);
    assert.equal(afterReceipt1?.order.print_count, 3);

    const afterReceipt2 = await dbRecordOrderPrint(order.id, 'receipt');
    assert.equal(afterReceipt2?.order.receipt_printed_count, 2);
    assert.equal(afterReceipt2?.isReprint, true);

    await dbUpdateOrderStatus(order.id, { status: 'cancelled' });
  });
});

// ============================================================================
// SUITE 9B: STAFF LOGIN ROUTING, ROLE NAV, INVENTORY.ADJUST & MEMBER MGMT
// (dynamic imports keep the shared import header merge-safe)
// ============================================================================
describe('Suite 9B: Staff login routing, role-based nav, inventory.adjust & member management', () => {
  test('9B.1 inventory.adjust is a known permission granted to owner, cashier and staff by default', async () => {
    const { ALL_SHOP_PERMISSIONS } = await import('@/lib/shop-permissions');
    const { CLIENT_ALL_SHOP_PERMISSIONS } = await import('@/lib/dashboard-nav');
    assert.ok(ALL_SHOP_PERMISSIONS.includes('inventory.adjust'));
    assert.deepEqual(
      [...CLIENT_ALL_SHOP_PERMISSIONS].sort(),
      [...ALL_SHOP_PERMISSIONS].sort(),
      'Client permission list must stay in sync with server ALL_SHOP_PERMISSIONS'
    );
    for (const role of ['owner', 'cashier', 'staff'] as const) {
      assert.ok(
        DEFAULT_ROLE_PERMISSIONS[role].includes('inventory.adjust'),
        `${role} must be able to toggle availability / stock`
      );
    }
    assert.ok(!DEFAULT_ROLE_PERMISSIONS.staff.includes('catalog.manage'));
    assert.ok(!DEFAULT_ROLE_PERMISSIONS.cashier.includes('catalog.manage'));
  });

  test('9B.2 catalog item diff: only stock/availability changes accept inventory.adjust', async () => {
    const { getCatalogItemUpdatePermissionOptions, buildInventoryOnlyItemPatch } =
      await import('@/lib/shop-permissions');
    const existing = {
      id: 'item-x',
      shop_id: 'shop-x',
      category_id: 'cat-x',
      price: '35000',
      is_available: true,
      stock_quantity: 5,
      name_i18n: { vi: 'Cà phê', en: 'Coffee' },
      updated_at: '2026-01-01T00:00:00Z',
    };
    // availability + stock only (with echoed unchanged fields, numeric price, reordered i18n keys)
    assert.deepEqual(
      getCatalogItemUpdatePermissionOptions(
        {
          ...existing,
          price: 35000,
          name_i18n: { en: 'Coffee', vi: 'Cà phê' },
          is_available: false,
          stock_quantity: 0,
          updated_at: '2026-02-02T00:00:00Z',
          sold_count: 99,
        },
        existing
      ),
      ['catalog.manage', 'inventory.adjust']
    );
    // price change requires catalog.manage
    assert.deepEqual(
      getCatalogItemUpdatePermissionOptions({ ...existing, price: 40000 }, existing),
      ['catalog.manage']
    );
    // renaming requires catalog.manage
    assert.deepEqual(
      getCatalogItemUpdatePermissionOptions(
        { ...existing, name_i18n: { vi: 'Trà' } },
        existing
      ),
      ['catalog.manage']
    );
    // moving shops or creating new items requires catalog.manage
    assert.deepEqual(
      getCatalogItemUpdatePermissionOptions({ ...existing, shop_id: 'other' }, existing),
      ['catalog.manage']
    );
    assert.deepEqual(
      getCatalogItemUpdatePermissionOptions({ ...existing }, null),
      ['catalog.manage']
    );

    const patch = buildInventoryOnlyItemPatch(
      { ...existing, price: 1, is_available: false, stock_quantity: '3' },
      existing
    );
    assert.deepEqual(patch, {
      id: 'item-x',
      shop_id: 'shop-x',
      category_id: 'cat-x',
      is_available: false,
      stock_quantity: 3,
    });
    assert.throws(() =>
      buildInventoryOnlyItemPatch({ stock_quantity: -1 }, existing)
    );
  });

  test('9B.3 post-login routing: admin, owner, member, next param and onboarding only with zero shops', async () => {
    const { resolvePostLoginRoute, sanitizeNextPath } = await import(
      '@/lib/post-login-route'
    );
    assert.equal(resolvePostLoginRoute({ isAdmin: true, shops: [{ id: 'a' }] }).path, '/admin');
    assert.equal(resolvePostLoginRoute({ shops: [], memberShops: [] }).path, '/onboarding');
    const member = resolvePostLoginRoute({ shops: [], memberShops: [{ id: 'm1' }] });
    assert.equal(
      member.path,
      '/dashboard/orders',
      'Staff with a membership must route directly to /dashboard/orders and NOT onboarding'
    );
    assert.equal(member.activeShopId, 'm1');
    assert.equal(
      resolvePostLoginRoute({ shops: [{ id: 'o1' }] }, '/dashboard/orders?tab=new').path,
      '/dashboard/orders?tab=new'
    );
    for (const bad of [
      'https://evil.com',
      '//evil.com/x',
      '/\\evil.com',
      'javascript:alert(1)',
      'dashboard',
      '/login?next=/x',
      '/onboarding',
    ]) {
      assert.equal(sanitizeNextPath(bad), null, `must reject ${bad}`);
      assert.equal(
        resolvePostLoginRoute({ shops: [{ id: 'o1' }] }, bad).path,
        '/dashboard'
      );
      assert.equal(
        resolvePostLoginRoute({ shops: [], memberShops: [{ id: 'm1' }] }, bad).path,
        '/dashboard/orders'
      );
    }
  });

  test('9B.4 role-based dashboard nav hides sensitive items and redirects staff away from overview', async () => {
    const {
      canAccessDashboardHref,
      getFallbackDashboardHref,
      getNavRequirementForPath,
    } = await import('@/lib/dashboard-nav');
    const mk = (role: 'owner' | 'cashier' | 'staff') => ({
      role,
      permissions: DEFAULT_ROLE_PERMISSIONS[role],
      is_active: true,
    });
    const staff = mk('staff');
    const cashier = mk('cashier');
    const owner = mk('owner');

    // Loading / missing membership is never treated as allowed
    assert.equal(canAccessDashboardHref('/dashboard/orders', null), false);
    assert.equal(canAccessDashboardHref('/dashboard/settings', undefined), false);

    assert.equal(canAccessDashboardHref('/dashboard', staff), false);
    assert.equal(canAccessDashboardHref('/dashboard/reports', staff), false);
    assert.equal(canAccessDashboardHref('/dashboard/orders', staff), true);
    assert.equal(canAccessDashboardHref('/dashboard/catalog', staff), true, 'inventory.adjust opens catalog');
    assert.equal(canAccessDashboardHref('/dashboard/ai-scanner', staff), false);
    assert.equal(canAccessDashboardHref('/dashboard/posts', cashier), false);
    assert.equal(canAccessDashboardHref('/dashboard/settings', cashier), false);
    assert.equal(canAccessDashboardHref('/dashboard/billing', cashier), false);
    assert.equal(
      canAccessDashboardHref('/dashboard/billing', { ...cashier, permissions: [...DEFAULT_ROLE_PERMISSIONS.owner] }),
      false,
      'billing is owner-only even with every permission'
    );
    assert.equal(canAccessDashboardHref('/dashboard/billing', owner), true);
    assert.equal(canAccessDashboardHref('/dashboard/orders', { ...staff, is_active: false }), false);

    assert.equal(getFallbackDashboardHref(staff), '/dashboard/orders');
    assert.deepEqual(getNavRequirementForPath('/dashboard/settings/anything'), {
      anyOf: ['settings.manage', 'settings.bank'],
    });
    // either permission alone opens the settings page
    assert.equal(
      canAccessDashboardHref('/dashboard/settings', {
        role: 'staff',
        permissions: ['settings.bank'],
        is_active: true,
      }),
      true,
      'a bank-settings-only member can reach /dashboard/settings'
    );
    assert.equal(
      canAccessDashboardHref('/dashboard/settings', {
        role: 'staff',
        permissions: ['settings.manage'],
        is_active: true,
      }),
      true
    );
  });

  test('9B.5 catalog API upsert_item still rejects unauthenticated callers and non-members before any write', async () => {
    // DB-backed allow paths (staff toggle OK / staff price edit 403) depend on
    // Supabase and are covered at the decision level by 9B.2.
    const { POST: catalogPost } = await import('@/app/api/catalog/route');
    const shopId = 'shop-fnb-001';
    const item = { id: 'item-fnb-1', shop_id: shopId, category_id: 'cat-fnb-1', is_available: false };
    const call = (headers: Record<string, string>) =>
      catalogPost(
        new Request('http://localhost:3000/api/catalog', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ action: 'upsert_item', item }),
        })
      );
    const anon = await call({});
    assert.equal(anon.status, 401);
    const stranger = issueSessionToken({ id: 'stranger-9b', email: 's9b@qlaok.vn', role: 'owner' });
    const strangerRes = await call({ Authorization: `Bearer ${stranger}` });
    assert.equal(strangerRes.status, 403, 'non-members are rejected even for availability-only updates');
  });

  test('9B.6 member management API is owner-only and validates invite role/email', async () => {
    const shopId = 'shop-fnb-001';
    const ownerToken = issueSessionToken({ id: SEED_PROFILE.id, email: SEED_PROFILE.email, role: 'owner' });
    const cashierUserId = 'cashier-members-test-9b';
    await dbUpsertShopMembership({ shop_id: shopId, user_id: cashierUserId, role: 'cashier', email: 'c9b@qlaok.vn' });
    const cashierToken = issueSessionToken({ id: cashierUserId, email: 'c9b@qlaok.vn', role: 'owner' });
    const post = (token: string, body: Record<string, unknown>) =>
      shopsPost(
        new Request('http://localhost:3000/api/shops', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ shop_id: shopId, ...body }),
        })
      );

    try {
      const forbidden = await post(cashierToken, { action: 'invite_member', email: 'x@qlaok.vn', role: 'staff' });
      assert.equal(forbidden.status, 403, 'non-owners cannot invite');

      const badRole = await post(ownerToken, { action: 'invite_member', email: 'x@qlaok.vn', role: 'owner' });
      assert.equal(badRole.status, 400, 'owner role is never invitable');

      const badEmail = await post(ownerToken, { action: 'invite_member', email: 'nope', role: 'staff' });
      assert.equal(badEmail.status, 400);

      const ownerSelf = await post(ownerToken, { action: 'upsert_member', user_id: SEED_PROFILE.id, role: 'staff' });
      assert.equal(ownerSelf.status, 400, 'shop owner membership cannot be downgraded');

      // Role change keeps the stored email when the caller omits it
      const changed = await post(ownerToken, { action: 'upsert_member', user_id: cashierUserId, role: 'staff' });
      assert.equal(changed.status, 200);
      const changedData = await changed.json();
      assert.equal(changedData.membership.role, 'staff');
      assert.equal(changedData.membership.email, 'c9b@qlaok.vn');

      const deactivated = await post(ownerToken, { action: 'upsert_member', user_id: cashierUserId, role: 'staff', is_active: false });
      assert.equal((await deactivated.json()).membership.is_active, false);

      const removed = await post(ownerToken, { action: 'delete_member', user_id: cashierUserId });
      assert.equal(removed.status, 200);
      assert.equal((await removed.json()).deleted, true);
    } finally {
      await dbDeleteShopMembership(shopId, cashierUserId);
    }
  });
});

describe('Guest flow: opening hours (timezone + overnight), SHOP_CLOSED, error localization', () => {
  const week = (open: string, close: string, closed = false): OpeningHours => ({
    mon: { open, close, closed },
    tue: { open, close, closed },
    wed: { open, close, closed },
    thu: { open, close, closed },
    fri: { open, close, closed },
    sat: { open, close, closed },
    sun: { open, close, closed },
  });
  // Asia/Ho_Chi_Minh is UTC+7 (no DST): VN local = UTC + 7h
  const vn = (isoLocal: string) => new Date(`${isoLocal}+07:00`);

  test('G.1 checkShopOpenStatus evaluates in the shop timezone, not the runtime clock', () => {
    const hours = week('08:00', '22:00');
    // 2026-10-19 (Mon) 07:30 VN = 00:30 UTC → closed in VN regardless of host TZ
    assert.equal(checkShopOpenStatus(hours, { now: vn('2026-10-19T07:30:00') }).isOpen, false);
    assert.equal(checkShopOpenStatus(hours, { now: vn('2026-10-19T08:00:00') }).isOpen, true);
    assert.equal(checkShopOpenStatus(hours, { now: vn('2026-10-19T21:59:00') }).isOpen, true);
    assert.equal(checkShopOpenStatus(hours, { now: vn('2026-10-19T22:01:00') }).isOpen, false);
    // Same instant evaluated in another zone gives a different answer
    const instant = vn('2026-10-19T23:00:00'); // 16:00 UTC
    assert.equal(checkShopOpenStatus(hours, { now: instant }).isOpen, false);
    assert.equal(checkShopOpenStatus(hours, { now: instant, timeZone: 'UTC' }).isOpen, true);
  });

  test('G.2 checkShopOpenStatus supports overnight ranges (close < open) incl. previous-day tail', () => {
    const hours = week('18:00', '02:00');
    assert.equal(checkShopOpenStatus(hours, { now: vn('2026-10-19T17:59:00') }).isOpen, false);
    assert.equal(checkShopOpenStatus(hours, { now: vn('2026-10-19T18:00:00') }).isOpen, true);
    assert.equal(checkShopOpenStatus(hours, { now: vn('2026-10-19T23:45:00') }).isOpen, true);
    assert.equal(checkShopOpenStatus(hours, { now: vn('2026-10-20T01:30:00') }).isOpen, true);
    assert.equal(checkShopOpenStatus(hours, { now: vn('2026-10-20T02:30:00') }).isOpen, false);

    // Previous day closed → no early-morning tail today
    const mondayOff: OpeningHours = { ...hours, mon: { open: '18:00', close: '02:00', closed: true } };
    assert.equal(checkShopOpenStatus(mondayOff, { now: vn('2026-10-20T01:00:00') }).isOpen, false);
    // ...but Tuesday evening opens normally
    assert.equal(checkShopOpenStatus(mondayOff, { now: vn('2026-10-20T19:00:00') }).isOpen, true);
  });

  test('G.3 missing / unparseable opening hours are treated as open; closed days stay closed', () => {
    const now = vn('2026-10-19T03:00:00');
    const missingSchedule = checkShopOpenStatus(null, { now });
    assert.equal(missingSchedule.isOpen, true);
    assert.equal(missingSchedule.todayScheduleValid, true);
    assert.equal(checkShopOpenStatus(undefined, { now }).isOpen, true);
    assert.equal(checkShopOpenStatus({} as OpeningHours, { now }).isOpen, true);

    const malformedSchedule = checkShopOpenStatus(week('abc', '??'), { now });
    assert.equal(malformedSchedule.isOpen, true);
    assert.equal(malformedSchedule.todayScheduleValid, false);

    assert.equal(checkShopOpenStatus(week('08:00', '08:00'), { now }).isOpen, true, 'open==close → 24h');
    const closedDay = checkShopOpenStatus(week('08:00', '22:00', true), {
      now: vn('2026-10-19T12:00:00'),
    });
    assert.equal(closedDay.isOpen, false);
    assert.equal(closedDay.todayScheduleValid, true);
  });

  test('G.4 dbCreateOrder rejects guest orders with SHOP_CLOSED outside opening hours (staff POS exempt)', async () => {
    await setItemStockMetadata('item-fnb-1', 50, 0);
    setOpeningHoursEnforcementForTests(true);
    try {
      // Seed shop-fnb-001 hours: Mon 07:00–22:30 (VN)
      const closedNow = vn('2026-10-19T23:30:00');
      const guestOrder = {
        shop_id: 'shop-fnb-001',
        table_label: 'Mang về',
        source: 'qr_table' as const,
        items: [{ item_id: 'item-fnb-1', name_vi: 'Phở', quantity: 1, unit_price: 65000, extra_price: 0, selected_choices: getDefaultFnbSizeChoice() }],
      };
      await assert.rejects(
        dbCreateOrder({ ...guestOrder, now: closedNow }),
        (err: Error) => err.message.startsWith('SHOP_CLOSED:')
      );

      const staffOrder = await dbCreateOrder({
        ...guestOrder,
        source: 'counter_pos',
        isStaffAuthorized: true,
        now: closedNow,
      });
      assert.equal(staffOrder.status, 'new');
      await dbUpdateOrderStatus(staffOrder.id, { status: 'cancelled' });

      const openOrder = await dbCreateOrder({ ...guestOrder, now: vn('2026-10-19T12:00:00') });
      assert.equal(openOrder.status, 'new');
      await dbUpdateOrderStatus(openOrder.id, { status: 'cancelled' });
    } finally {
      setOpeningHoursEnforcementForTests(null);
    }
  });

  test('G.5 POST /api/orders returns 409 + code SHOP_CLOSED for guest orders while closed', async (t) => {
    setOpeningHoursEnforcementForTests(true);
    t.mock.timers.enable({ apis: ['Date'], now: vn('2026-10-19T23:45:00').getTime() });
    try {
      const res = await ordersPost(
        new Request('http://localhost:3000/api/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            shop_id: 'shop-fnb-001',
            table_label: 'Mang về',
            source: 'qr_table',
            items: [{ item_id: 'item-fnb-1', name_vi: 'Phở', quantity: 1, unit_price: 65000, extra_price: 0, selected_choices: getDefaultFnbSizeChoice() }],
          }),
        })
      );
      assert.equal(res.status, 409);
      const data = await res.json();
      assert.equal(data.code, 'SHOP_CLOSED');
      assert.equal(localizeGuestOrderError({ code: data.code, error: data.error, status: res.status }, 'en'), getGuestOrderLabels('en').errorShopClosed);
    } finally {
      t.mock.timers.reset();
      setOpeningHoursEnforcementForTests(null);
    }
  });

  test('G.6 localizeGuestOrderError maps server codes to localized text and never leaks raw CODE strings', () => {
    assert.match(localizeGuestOrderError({ code: 'INVALID_OPTION' }, 'vi'), /Tùy chọn.*xóa món.*chọn lại/);
    assert.match(localizeGuestOrderError({ code: 'REQUIRED_OPTION' }, 'en'), /option.*Remove.*again/i);
    const ko = getGuestOrderLabels('ko');
    assert.equal(localizeGuestOrderError({ code: 'ITEM_UNAVAILABLE' }, 'ko'), ko.errorItemUnavailable);
    assert.equal(localizeGuestOrderError({ error: 'ITEM_UNAVAILABLE: Món "Phở" hiện đã tạm hết hàng.' }, 'vi'), getGuestOrderLabels('vi').errorItemUnavailable);
    assert.equal(localizeGuestOrderError({ error: 'INSUFFICIENT_STOCK: Món "Phở" chỉ còn 2 phần trong kho.' }, 'en'), getGuestOrderLabels('en').errorInsufficientStock);
    assert.equal(localizeGuestOrderError({ error: 'INACTIVE_SHOP_TABLE: Bàn "B1" hiện đang tạm ngưng.' }, 'ja'), getGuestOrderLabels('ja').errorTableInactive);
    assert.equal(localizeGuestOrderError({ error: 'INVALID_TABLE_SHOP: x' }, 'zh'), getGuestOrderLabels('zh').errorTableInvalid);
    assert.equal(localizeGuestOrderError({ code: 'PRICE_CHANGED', status: 409 }, 'es'), getGuestOrderLabels('es').errorPriceChanged);
    assert.equal(localizeGuestOrderError({ code: 'ORDER_ALREADY_ACCEPTED', status: 409 }, 'it'), getGuestOrderLabels('it').errorOrderAccepted);
    // Legacy 409 without code → already accepted
    assert.equal(localizeGuestOrderError({ error: 'Đơn hàng đã được bếp tiếp nhận', status: 409 }, 'ru'), getGuestOrderLabels('ru').errorOrderAccepted);
    // Unknown / raw Vietnamese → generic, never the raw text
    const generic = localizeGuestOrderError({ error: 'SOMETHING_WEIRD: Lỗi lạ' }, 'en');
    assert.equal(generic, getGuestOrderLabels('en').errorGeneric);
    assert.ok(!generic.includes('SOMETHING_WEIRD'));

    // Every locale resolves every key (English fallback for partial locales)
    for (const loc of ALL_LOCALES) {
      const labels = getGuestOrderLabels(loc);
      assert.ok(GUEST_ORDER_LABELS[loc], `labels for ${loc}`);
      assert.ok(labels.errorShopClosed.length > 0 && labels.statusCancelledTitle.length > 0, loc);
      assert.ok(labels.shopClosedSub('08:00', '22:00').includes('08:00'), loc);
    }
  });

  test('G.7 normalizeShopSupportedLangs respects configured langs and defaults to vi+en', () => {
    assert.deepEqual(normalizeShopSupportedLangs(['vi']), ['vi']);
    assert.deepEqual(normalizeShopSupportedLangs(['en', 'ko', 'ko', 'xx']), ['en', 'ko']);
    assert.deepEqual(normalizeShopSupportedLangs([]), ['vi', 'en']);
    assert.deepEqual(normalizeShopSupportedLangs(undefined), ['vi', 'en']);
    assert.deepEqual(getAllowedLocalesForPlan('premium', normalizeShopSupportedLangs(['vi'])), ['vi']);
  });

  test('G.8 LanguageSwitcher shows only the configured locale for one-language stores while omitted supportedLangs retains ALL_LOCALES', async () => {
    await import('./tsx-review-loader.mjs');
    const React = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { LanguageSwitcher } = await import(
      '@/components/storefront/LanguageSwitcher'
    );

    const oneLangVi = getAllowedLocalesForPlan(
      'premium',
      normalizeShopSupportedLangs(['vi'])
    );
    assert.deepEqual(oneLangVi, ['vi']);

    const singleViHtml = renderToStaticMarkup(
      React.createElement(LanguageSwitcher, {
        currentLocale: 'vi',
        supportedLangs: oneLangVi,
        onChange: () => {},
      })
    );
    assert.ok(singleViHtml.includes(LOCALE_META.vi.nativeName));
    for (const loc of ALL_LOCALES) {
      if (loc === 'vi') continue;
      assert.equal(
        singleViHtml.includes(LOCALE_META[loc].nativeName),
        false,
        `One-language store (vi) must not show ${loc}`
      );
    }

    const freePlanSingleHtml = renderToStaticMarkup(
      React.createElement(LanguageSwitcher, {
        currentLocale: 'ko',
        supportedLangs: getAllowedLocalesForPlan(
          'free',
          normalizeShopSupportedLangs(['ko', 'en'])
        ),
        onChange: () => {},
      })
    );
    assert.ok(freePlanSingleHtml.includes(LOCALE_META.ko.nativeName));
    for (const loc of ALL_LOCALES) {
      if (loc === 'ko') continue;
      assert.equal(
        freePlanSingleHtml.includes(LOCALE_META[loc].nativeName),
        false,
        `Free-plan one-language store (ko) must not show ${loc}`
      );
    }

    const omittedPropHtml = renderToStaticMarkup(
      React.createElement(LanguageSwitcher, {
        currentLocale: 'vi',
        onChange: () => {},
      })
    );
    for (const loc of ALL_LOCALES) {
      assert.ok(
        omittedPropHtml.includes(LOCALE_META[loc].nativeName),
        `Omitted supportedLangs prop must retain default ALL_LOCALES (${loc})`
      );
    }
  });

  test('G.9 GUEST_ORDER_LABELS defines localized errorTrackingToken for all locales without English fallback', () => {
    const enFallback = GUEST_ORDER_LABELS.en.errorTrackingToken;
    assert.ok(typeof enFallback === 'string' && enFallback.length > 0);

    for (const loc of ALL_LOCALES) {
      const direct = GUEST_ORDER_LABELS[loc]?.errorTrackingToken;
      assert.ok(
        typeof direct === 'string' && direct.length > 0,
        `GUEST_ORDER_LABELS[${loc}].errorTrackingToken must be non-empty`
      );

      if (loc !== 'en') {
        assert.notEqual(
          direct,
          enFallback,
          `GUEST_ORDER_LABELS[${loc}].errorTrackingToken must not equal English fallback`
        );
      }

      const getterResolved = getGuestOrderLabels(loc);
      assert.equal(
        getterResolved.errorTrackingToken,
        direct,
        `getGuestOrderLabels(${loc}).errorTrackingToken must return direct localized value`
      );
    }
  });
});

describe('Screen flow audit residuals: menu polling, mobile password recovery, setup checklist, slug confirmation', () => {
  test('R.1 storefront menu polling uses 120s visible interval, pauses when hidden/offline/in-flight, and view=menu omits posts payload', async () => {
    assert.equal(STOREFRONT_MENU_POLL_INTERVAL_MS, 120_000);
    assert.equal(STOREFRONT_MENU_STALE_REFRESH_MS, 10_000);

    // Pauses when tab is hidden
    assert.equal(
      shouldRefreshStorefrontCatalog({
        visibilityState: 'hidden',
        isOnline: true,
        isFetchInFlight: false,
        lastFetchedAtMs: 1_000,
        nowMs: 200_000,
      }),
      false
    );

    // Pauses when offline
    assert.equal(
      shouldRefreshStorefrontCatalog({
        visibilityState: 'visible',
        isOnline: false,
        isFetchInFlight: false,
        lastFetchedAtMs: 1_000,
        nowMs: 200_000,
      }),
      false
    );

    // Pauses when a request is already in flight
    assert.equal(
      shouldRefreshStorefrontCatalog({
        visibilityState: 'visible',
        isOnline: true,
        isFetchInFlight: true,
        lastFetchedAtMs: 1_000,
        nowMs: 200_000,
      }),
      false
    );

    // Default age gate uses STOREFRONT_MENU_POLL_INTERVAL_MS (120s) when minAgeMs is omitted
    assert.equal(
      shouldRefreshStorefrontCatalog({
        visibilityState: 'visible',
        isOnline: true,
        isFetchInFlight: false,
        lastFetchedAtMs: 10_000,
        nowMs: 10_000 + 119_000,
      }),
      false
    );

    assert.equal(
      shouldRefreshStorefrontCatalog({
        visibilityState: 'visible',
        isOnline: true,
        isFetchInFlight: false,
        lastFetchedAtMs: 10_000,
        nowMs: 10_000 + 120_001,
      }),
      true
    );

    // Skips when fetched recently within minAgeMs
    assert.equal(
      shouldRefreshStorefrontCatalog({
        visibilityState: 'visible',
        isOnline: true,
        isFetchInFlight: false,
        lastFetchedAtMs: 10_000,
        nowMs: 10_000 + 119_000,
        minAgeMs: STOREFRONT_MENU_POLL_INTERVAL_MS,
      }),
      false
    );

    // Allows refresh when visible, online, idle, and older than minAgeMs
    assert.equal(
      shouldRefreshStorefrontCatalog({
        visibilityState: 'visible',
        isOnline: true,
        isFetchInFlight: false,
        lastFetchedAtMs: 10_000,
        nowMs: 10_000 + 120_001,
        minAgeMs: STOREFRONT_MENU_POLL_INTERVAL_MS,
      }),
      true
    );

    // Stale threshold (STOREFRONT_MENU_STALE_REFRESH_MS = 10s) used by modal-open/visibility paths
    assert.equal(
      shouldRefreshStorefrontCatalog({
        visibilityState: 'visible',
        isOnline: true,
        isFetchInFlight: false,
        lastFetchedAtMs: 10_000,
        nowMs: 10_000 + 9_000,
        minAgeMs: STOREFRONT_MENU_STALE_REFRESH_MS,
      }),
      false
    );

    assert.equal(
      shouldRefreshStorefrontCatalog({
        visibilityState: 'visible',
        isOnline: true,
        isFetchInFlight: false,
        lastFetchedAtMs: 10_000,
        nowMs: 10_000 + 11_000,
        minAgeMs: STOREFRONT_MENU_STALE_REFRESH_MS,
      }),
      true
    );

    // GET /api/shops?slug=pho-hoi-an&view=menu omits posts while keeping menu catalog & tables
    const menuRes = await shopsGet(
      new Request('http://localhost:3000/api/shops?slug=pho-hoi-an&view=menu')
    );
    assert.equal(menuRes.status, 200);
    const menuPayload = await menuRes.json();
    assert.equal(menuPayload.shop?.slug, 'pho-hoi-an');
    assert.ok(Array.isArray(menuPayload.categories) && menuPayload.categories.length > 0);
    assert.ok(Array.isArray(menuPayload.items) && menuPayload.items.length > 0);
    assert.ok(Array.isArray(menuPayload.tables));
    assert.deepEqual(menuPayload.posts, []);
  });

  test('R.2 password recovery routes to /login?mode=reset, handles Supabase recovery sessions + updateUser, and rejects demo/admin/custom-credential accounts', async () => {
    // 0. Redirect URL and URL mode/session signal resolution
    assert.equal(
      buildWebPasswordRecoveryRedirectUrl('https://qlaok.com'),
      'https://qlaok.com/login?mode=reset'
    );

    assert.equal(
      resolveWebLoginAuthMode({
        searchParams: new URLSearchParams('mode=reset'),
      }),
      'reset'
    );
    assert.equal(
      resolveWebLoginAuthMode({
        searchParams: new URLSearchParams('mode=otp'),
      }),
      'otp'
    );
    assert.equal(
      resolveWebLoginAuthMode({
        searchParams: new URLSearchParams('mode=register'),
      }),
      'register'
    );
    assert.equal(
      resolveWebLoginAuthMode({
        searchParams: new URLSearchParams('mode=login'),
      }),
      'password_login'
    );

    const hashRecoverySignals = parseWebRecoveryUrlSignals({
      searchParams: new URLSearchParams('mode=reset'),
      hash: '#access_token=sb-rec-tok&refresh_token=sb-ref&type=recovery',
    });
    assert.equal(hashRecoverySignals.isResetMode, true);
    assert.equal(hashRecoverySignals.hasRecoveryCallbackSignal, true);
    assert.equal(hashRecoverySignals.accessToken, 'sb-rec-tok');

    const tokenHashSignals = parseWebRecoveryUrlSignals({
      searchParams: new URLSearchParams('token_hash=th_abc123&type=recovery'),
    });
    assert.equal(tokenHashSignals.isResetMode, true);
    assert.equal(tokenHashSignals.hasRecoveryCallbackSignal, true);
    assert.equal(tokenHashSignals.tokenHash, 'th_abc123');

    const pkceSignals = parseWebRecoveryUrlSignals({
      searchParams: new URLSearchParams('mode=reset&code=pkce_code_99'),
    });
    assert.equal(pkceSignals.isResetMode, true);
    assert.equal(pkceSignals.hasRecoveryCallbackSignal, true);
    assert.equal(pkceSignals.code, 'pkce_code_99');

    const expiredHashSignals = parseWebRecoveryUrlSignals({
      searchParams: new URLSearchParams(''),
      hash: '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired',
    });
    assert.equal(expiredHashSignals.isResetMode, true);
    assert.equal(
      expiredHashSignals.hashErrorDescription,
      'Email link is invalid or has expired'
    );

    // 1. Public /api/auth check_recovery rejects demo/admin accounts and preserves privacy
    const customEmail = 'custom-cred-owner@example.com';
    const unknownEmail = 'unknown-nonexistent-owner@example.com';
    const demoCheckRes = await authPost(
      new Request('http://localhost/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'check_recovery',
          email: 'chuquan@qlaok.vn',
        }),
      })
    );
    assert.equal(demoCheckRes.status, 409);
    const demoCheckBody = await demoCheckRes.json();
    assert.equal(demoCheckBody.supported, false);
    assert.equal(demoCheckBody.reason, 'unsupported_account');

    const adminCheckRes = await authPost(
      new Request('http://localhost/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'check_recovery',
          email: 'hoangvu96z@gmail.com',
        }),
      })
    );
    assert.equal(adminCheckRes.status, 409);

    const genericRecoveryCheck = async (email: string) => {
      const response = await authPost(
        new Request('http://localhost/api/auth', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'check_recovery', email }),
        })
      );
      return { status: response.status, body: await response.json() };
    };
    const customCheck = await genericRecoveryCheck(customEmail);
    const unknownCheck = await genericRecoveryCheck(unknownEmail);
    assert.deepEqual(customCheck, unknownCheck);
    assert.equal(customCheck.status, 200);
    assert.equal(customCheck.body.accepted, true);
    assert.equal(customCheck.body.supported, true);
    assert.match(customCheck.body.notice, /^Nếu email thuộc tài khoản/);
    assert.doesNotMatch(customCheck.body.notice, /^Đã gửi/i);

    // Client helper also returns generic guidance without claiming delivery.
    const viGeneric = formatWebGenericPasswordRecoveryNotice(null, 'vi');
    const enGeneric = formatWebGenericPasswordRecoveryNotice(null, 'en');
    assert.match(viGeneric, /^Nếu email thuộc tài khoản/);
    assert.doesNotMatch(viGeneric, /^Đã gửi/i);
    assert.match(enGeneric, /^If the email belongs to an account/);
    assert.doesNotMatch(enGeneric, /^Reset instructions sent/i);

    // 2. Completing recovery from an active Supabase PASSWORD_RECOVERY session validates inputs and calls updateUser
    const mismatchSessionRes = await completeWebPasswordRecoverySession({
      email: 'owner.cafe@example.com',
      newPassword: 'newpassword123',
      confirmPassword: 'differentPassword123',
      authClient: {
        updateUser: async () => ({ data: {}, error: null }),
      },
    });
    assert.equal(mismatchSessionRes.ok, false);
    if (!mismatchSessionRes.ok) {
      assert.equal(mismatchSessionRes.reason, 'password_mismatch');
    }

    let sessionUpdatedPassword = '';
    const sessionCompletedRes = await completeWebPasswordRecoverySession({
      newPassword: 'updatedViaSessionLink!',
      confirmPassword: 'updatedViaSessionLink!',
      authClient: {
        updateUser: async ({ password }) => {
          sessionUpdatedPassword = password;
          return {
            data: { user: { email: 'Owner.Cafe@Example.com' } },
            error: null,
          };
        },
      },
    });
    assert.equal(sessionCompletedRes.ok, true);
    if (sessionCompletedRes.ok) {
      assert.equal(sessionCompletedRes.email, 'owner.cafe@example.com');
    }
    assert.equal(sessionUpdatedPassword, 'updatedViaSessionLink!');
  });

  test('R.3 evaluateShopSetupChecklist derives 6/6 completion purely from persisted store, opening_hours_confirmed, payment, catalog, table, and publish state', () => {
    const draftShop: Shop = {
      ...SEED_SHOPS[0],
      id: 'shop-draft-setup-test',
      name: 'Quán Mới Khởi Tạo',
      slug: 'quan-moi-khoi-tao',
      address: 'Đà Nẵng',
      city: 'Đà Nẵng',
      phone_contact: '',
      zalo_phone: '',
      wifi_info: { ssid: '', password: '' },
      theme_config: { primaryColor: '#10b981', layout: 'list' },
      is_published: false,
    };
    delete (draftShop as { opening_hours_confirmed?: boolean })
      .opening_hours_confirmed;

    assert.equal(hasConfiguredStoreInfo(draftShop), false);
    assert.equal(
      hasConfirmedOpeningHours(draftShop),
      false,
      'Generic onboarding default opening_hours without explicit owner confirmation must be false'
    );
    assert.equal(
      hasConfirmedOpeningHours({ ...draftShop, opening_hours_confirmed: false }),
      false
    );
    assert.equal(
      hasConfirmedOpeningHours({ ...draftShop, opening_hours_confirmed: true }),
      true
    );

    const initialChecklist = evaluateShopSetupChecklist({
      shop: draftShop,
      totalCatalogItems: 0,
      availableCatalogItems: 0,
      activeTablesCount: 0,
    });
    assert.equal(initialChecklist.completedCount, 0);
    assert.equal(initialChecklist.totalCount, 6);
    assert.equal(initialChecklist.isAllCompleted, false);

    const openingHoursStep = initialChecklist.steps.find(
      (s) => s.id === 'opening_hours'
    );
    assert.ok(openingHoursStep, 'Checklist must include opening_hours step');
    assert.equal(openingHoursStep.completed, false);
    assert.equal(
      openingHoursStep.href,
      '/dashboard/settings#opening-hours-settings'
    );
    assert.ok(openingHoursStep.titleVi.length > 0);
    assert.ok(openingHoursStep.titleEn.length > 0);
    assert.ok(openingHoursStep.descVi.length > 0);
    assert.ok(openingHoursStep.descEn.length > 0);
    assert.ok(openingHoursStep.ctaVi.length > 0);
    assert.ok(openingHoursStep.ctaEn.length > 0);

    const readyWithoutConfirmedHours: Shop = {
      ...draftShop,
      address: '88 Trần Phú, Hải Châu',
      phone_contact: '0912345678',
      wifi_info: { ssid: 'QuanMoi_5G', password: 'mypassword' },
      opening_hours_confirmed: false,
      theme_config: {
        primaryColor: '#10b981',
        layout: 'list',
        paymentConfig: {
          mode: 'vietqr_auto',
          bankId: 'MB',
          bankName: 'MB Bank',
          accountNumber: '0912345678',
          accountName: 'NGUYEN VAN B',
        },
      },
      is_published: true,
    };

    const unconfirmedHoursChecklist = evaluateShopSetupChecklist({
      shop: readyWithoutConfirmedHours,
      totalCatalogItems: 5,
      availableCatalogItems: 5,
      activeTablesCount: 6,
    });
    assert.equal(unconfirmedHoursChecklist.completedCount, 5);
    assert.equal(unconfirmedHoursChecklist.totalCount, 6);
    assert.equal(unconfirmedHoursChecklist.progressPercent, 83);
    assert.equal(unconfirmedHoursChecklist.isAllCompleted, false);
    assert.equal(
      unconfirmedHoursChecklist.steps.find((s) => s.id === 'opening_hours')
        ?.completed,
      false
    );

    const readyShop: Shop = {
      ...readyWithoutConfirmedHours,
      opening_hours_confirmed: true,
    };

    const fullChecklist = evaluateShopSetupChecklist({
      shop: readyShop,
      totalCatalogItems: 5,
      availableCatalogItems: 5,
      activeTablesCount: 6,
    });
    assert.equal(fullChecklist.completedCount, 6);
    assert.equal(fullChecklist.totalCount, 6);
    assert.equal(fullChecklist.progressPercent, 100);
    assert.equal(fullChecklist.isAllCompleted, true);
    assert.equal(
      fullChecklist.steps.find((s) => s.id === 'opening_hours')?.completed,
      true
    );
  });

  test('R.3b opening hours settings state loads from persisted flag, clears confirmation on any day/time/closed edit, and persists explicit checkbox value on save', () => {
    const baseShop: Shop = {
      ...SEED_SHOPS[0],
      id: 'shop-hours-state-test',
      opening_hours_confirmed: false,
    };

    // 1. Merely loading settings and saving unrelated fields without checking box keeps opening_hours_confirmed=false
    const loadedUnconfirmed = createInitialOpeningHoursSettingsState(baseShop);
    assert.equal(loadedUnconfirmed.openingHoursConfirmed, false);
    assert.ok(loadedUnconfirmed.openingHours);
    const saveWithoutCheck = buildOpeningHoursSettingsPatch({
      openingHours: loadedUnconfirmed.openingHours!,
      openingHoursConfirmed: loadedUnconfirmed.openingHoursConfirmed,
    });
    assert.equal(saveWithoutCheck.opening_hours_confirmed, false);

    // 2. Owner checks confirmation checkbox and saves -> persists opening_hours_confirmed=true
    const afterCheck = applyOpeningHoursConfirmationToggle(
      loadedUnconfirmed,
      true
    );
    assert.equal(afterCheck.openingHoursConfirmed, true);
    const saveAfterCheck = buildOpeningHoursSettingsPatch({
      openingHours: afterCheck.openingHours!,
      openingHoursConfirmed: afterCheck.openingHoursConfirmed,
    });
    assert.equal(saveAfterCheck.opening_hours_confirmed, true);

    // 3. Loading a previously confirmed shop starts with openingHoursConfirmed=true,
    //    but changing any day/time/closed state clears confirmation immediately
    const loadedConfirmed = createInitialOpeningHoursSettingsState({
      ...baseShop,
      opening_hours_confirmed: true,
    });
    assert.equal(loadedConfirmed.openingHoursConfirmed, true);

    const editedTimeState = applyOpeningHoursScheduleChange(loadedConfirmed, {
      ...loadedConfirmed.openingHours!,
      mon: {
        ...loadedConfirmed.openingHours!.mon,
        open: '07:30',
      },
    });
    assert.equal(
      editedTimeState.openingHoursConfirmed,
      false,
      'Changing opening/closing time must immediately clear confirmation'
    );
    assert.equal(editedTimeState.openingHours.mon.open, '07:30');

    // Re-check, then toggle Sunday closed state -> must also clear confirmation immediately
    const rechecked = applyOpeningHoursConfirmationToggle(
      editedTimeState,
      true
    );
    assert.equal(rechecked.openingHoursConfirmed, true);
    const editedClosedState = applyOpeningHoursScheduleChange(rechecked, {
      ...rechecked.openingHours!,
      sun: {
        ...rechecked.openingHours!.sun,
        closed: true,
      },
    });
    assert.equal(
      editedClosedState.openingHoursConfirmed,
      false,
      'Toggling a day open/closed must immediately clear confirmation'
    );

    const saveUnconfirmedAfterEdit = buildOpeningHoursSettingsPatch(
      editedClosedState
    );
    assert.equal(saveUnconfirmedAfterEdit.opening_hours_confirmed, false);
    assert.equal(saveUnconfirmedAfterEdit.opening_hours.sun.closed, true);

    const confirmedAfterEdit = applyOpeningHoursConfirmationToggle(
      editedClosedState,
      true
    );
    const saveConfirmedAfterEdit = buildOpeningHoursSettingsPatch({
      openingHours: confirmedAfterEdit.openingHours!,
      openingHoursConfirmed: confirmedAfterEdit.openingHoursConfirmed,
    });
    assert.equal(saveConfirmedAfterEdit.opening_hours_confirmed, true);
    assert.equal(saveConfirmedAfterEdit.opening_hours.mon.open, '07:30');
    assert.equal(saveConfirmedAfterEdit.opening_hours.sun.closed, true);
  });

  test('R.3c PATCH /api/shops enforces settings.manage permission for opening_hours_confirmed and preserves narrow-patch state', async () => {
    const shopId = 'shop-fnb-001';
    const ownerToken = issueSessionToken({
      id: SEED_PROFILE.id,
      email: SEED_PROFILE.email,
      role: 'owner',
    });
    const staffUserId = 'staff-hours-patch-test';
    const settingsOnlyUserId = 'staff-settings-only-patch-test';
    const bankOnlyUserId = 'staff-bank-only-patch-test';
    const strangerToken = issueSessionToken({
      id: 'stranger-hours-patch-test',
      email: 'stranger@qlaok.vn',
      role: 'owner',
    });

    await dbUpsertShopMembership({
      shop_id: shopId,
      user_id: staffUserId,
      email: 'staff.hours@qlaok.vn',
      full_name: 'Nhân viên Order',
      role: 'staff',
    });
    await dbUpsertShopMembership({
      shop_id: shopId,
      user_id: settingsOnlyUserId,
      email: 'settings.only@qlaok.vn',
      role: 'staff',
      permissions: ['settings.manage'],
    });
    await dbUpsertShopMembership({
      shop_id: shopId,
      user_id: bankOnlyUserId,
      email: 'bank.only@qlaok.vn',
      role: 'staff',
      permissions: ['settings.bank'],
    });
    const staffToken = issueSessionToken({
      id: staffUserId,
      email: 'staff.hours@qlaok.vn',
      role: 'owner',
    });
    const settingsOnlyToken = issueSessionToken({
      id: settingsOnlyUserId,
      email: 'settings.only@qlaok.vn',
      role: 'owner',
    });
    const bankOnlyToken = issueSessionToken({
      id: bankOnlyUserId,
      email: 'bank.only@qlaok.vn',
      role: 'owner',
    });

    let storedShop: Shop = {
      ...SEED_SHOPS[0],
      id: shopId,
      opening_hours_confirmed: false,
      is_published: false,
      theme_config: {
        ...SEED_SHOPS[0].theme_config,
        fontStyle: 'sans',
        paymentConfig: {
          mode: 'vietqr_auto',
          bankId: 'MB',
          bankName: 'MB Bank',
          accountNumber: '123456789',
          accountName: 'TEST ACCOUNT',
          transferPrefix: 'QLAOK',
        },
      },
    };
    const recordedUpdates: Array<Record<string, unknown>> = [];

    const mockSupabase = {
      from(table: string) {
        if (table === 'shops') {
          return {
            select(_cols?: string) {
              return {
                limit() {
                  return Promise.resolve({
                    data: [{ id: storedShop.id }],
                    error: null,
                  });
                },
                eq(col: string, val: unknown) {
                  return {
                    single: async () => {
                      if (col === 'id' && val === storedShop.id) {
                        return { data: { ...storedShop }, error: null };
                      }
                      return { data: null, error: { message: 'Not found' } };
                    },
                    maybeSingle: async () => {
                      if (col === 'id' && val === storedShop.id) {
                        return { data: { ...storedShop }, error: null };
                      }
                      return { data: null, error: null };
                    },
                    neq() {
                      return {
                        maybeSingle: async () => ({ data: null, error: null }),
                      };
                    },
                  };
                },
              };
            },
            update(patchPayload: Record<string, unknown>) {
              recordedUpdates.push(patchPayload);
              return {
                eq(col: string, val: unknown) {
                  return {
                    select() {
                      return {
                        single: async () => {
                          if (col !== 'id' || val !== storedShop.id) {
                            return {
                              data: null,
                              error: { message: 'Shop not found' },
                            };
                          }
                          storedShop = {
                            ...storedShop,
                            ...(patchPayload as Partial<Shop>),
                          };
                          return { data: { ...storedShop }, error: null };
                        },
                      };
                    },
                  };
                },
              };
            },
          };
        }
        throw new Error(`Unexpected table in R.3c mock: ${table}`);
      },
    };

    const { setSupabaseDbClientForTests } = await import('@/lib/db');
    setSupabaseDbClientForTests(mockSupabase);

    try {
      // 1. Unauthenticated request is rejected with 401
      const unauthRes = await shopsPatch(
        new Request('http://localhost:3000/api/shops', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: shopId,
            opening_hours_confirmed: true,
          }),
        })
      );
      assert.equal(unauthRes.status, 401);
      assert.equal(recordedUpdates.length, 0);

      // 2. Non-member / other tenant owner is rejected with 403
      const strangerRes = await shopsPatch(
        new Request('http://localhost:3000/api/shops', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${strangerToken}`,
          },
          body: JSON.stringify({
            id: shopId,
            opening_hours_confirmed: true,
          }),
        })
      );
      assert.equal(strangerRes.status, 403);
      assert.equal(recordedUpdates.length, 0);

      // 3. Staff without settings.manage cannot confirm opening hours -> 403
      const staffRes = await shopsPatch(
        new Request('http://localhost:3000/api/shops', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${staffToken}`,
          },
          body: JSON.stringify({
            id: shopId,
            opening_hours_confirmed: true,
          }),
        })
      );
      assert.equal(staffRes.status, 403);
      assert.equal(recordedUpdates.length, 0);
      assert.equal(storedShop.opening_hours_confirmed, false);

      // 4. Non-boolean opening_hours_confirmed is rejected with 400
      const invalidTypeRes = await shopsPatch(
        new Request('http://localhost:3000/api/shops', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerToken}`,
          },
          body: JSON.stringify({
            id: shopId,
            opening_hours_confirmed: 'yes',
          }),
        })
      );
      assert.equal(invalidTypeRes.status, 400);
      assert.equal(recordedUpdates.length, 0);

      // 5. Narrow patch of unrelated field (e.g. address) while unconfirmed does NOT set opening_hours_confirmed=true
      const narrowUnconfirmedRes = await shopsPatch(
        new Request('http://localhost:3000/api/shops', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerToken}`,
          },
          body: JSON.stringify({
            id: shopId,
            address: '100 Bạch Đằng, Hải Châu',
          }),
        })
      );
      assert.equal(narrowUnconfirmedRes.status, 200);
      const narrowUnconfirmedBody = await narrowUnconfirmedRes.json();
      assert.equal(narrowUnconfirmedBody.shop.opening_hours_confirmed, false);
      assert.equal(
        'opening_hours_confirmed' in recordedUpdates[0],
        false,
        'Narrow patch omitting opening_hours_confirmed must not write opening_hours_confirmed'
      );

      // 6. Owner saves opening_hours together with opening_hours_confirmed: true -> 200 and persists true
      const updatedSchedule = {
        ...storedShop.opening_hours,
        mon: { open: '07:00', close: '21:30', closed: false },
      };
      const confirmRes = await shopsPatch(
        new Request('http://localhost:3000/api/shops', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerToken}`,
          },
          body: JSON.stringify({
            id: shopId,
            opening_hours: updatedSchedule,
            opening_hours_confirmed: true,
          }),
        })
      );
      assert.equal(confirmRes.status, 200);
      const confirmBody = await confirmRes.json();
      assert.equal(confirmBody.shop.opening_hours_confirmed, true);
      assert.equal(confirmBody.shop.opening_hours.mon.open, '07:00');
      assert.equal(storedShop.opening_hours_confirmed, true);

      // 7. Subsequent narrow patch (e.g. toggling is_published in header) preserves opening_hours_confirmed=true
      const narrowPublishRes = await shopsPatch(
        new Request('http://localhost:3000/api/shops', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerToken}`,
          },
          body: JSON.stringify({
            id: shopId,
            is_published: true,
          }),
        })
      );
      assert.equal(narrowPublishRes.status, 200);
      const narrowPublishBody = await narrowPublishRes.json();
      assert.equal(narrowPublishBody.shop.is_published, true);
      assert.equal(
        narrowPublishBody.shop.opening_hours_confirmed,
        true,
        'Narrow patch must preserve previously confirmed opening_hours_confirmed=true'
      );
      assert.equal(
        'opening_hours_confirmed' in recordedUpdates[2],
        false,
        'Narrow publish patch must not overwrite opening_hours_confirmed'
      );

      // 8. A settings-only member can save general settings while resending an
      // unchanged bank block; the bank permission is only required if it changes.
      const unchangedPaymentConfig = {
        ...storedShop.theme_config?.paymentConfig,
      };
      const settingsOnlyRes = await shopsPatch(
        new Request('http://localhost:3000/api/shops', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${settingsOnlyToken}`,
          },
          body: JSON.stringify({
            id: shopId,
            name: 'Tên quán đã cập nhật',
            theme_config: { paymentConfig: unchangedPaymentConfig },
          }),
        })
      );
      assert.equal(settingsOnlyRes.status, 200);
      assert.equal(storedShop.name, 'Tên quán đã cập nhật');
      assert.deepEqual(
        storedShop.theme_config?.paymentConfig,
        unchangedPaymentConfig,
        'Saving general settings must preserve the existing bank configuration'
      );

      // 8b. A settings-only member can re-save only theme_config when both
      // the general theme and bank blocks are unchanged.
      const unchangedThemeOnlyRes = await shopsPatch(
        new Request('http://localhost:3000/api/shops', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${settingsOnlyToken}`,
          },
          body: JSON.stringify({
            id: shopId,
            theme_config: {
              fontStyle: 'sans',
              paymentConfig: unchangedPaymentConfig,
            },
          }),
        })
      );
      assert.equal(unchangedThemeOnlyRes.status, 200);

      // 9. A settings-only member cannot change bank details.
      const updatesBeforeDeniedBankChange = recordedUpdates.length;
      const deniedBankChangeRes = await shopsPatch(
        new Request('http://localhost:3000/api/shops', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${settingsOnlyToken}`,
          },
          body: JSON.stringify({
            id: shopId,
            theme_config: {
              paymentConfig: {
                ...unchangedPaymentConfig,
                accountNumber: '987654321',
              },
            },
          }),
        })
      );
      assert.equal(deniedBankChangeRes.status, 403);
      assert.equal(recordedUpdates.length, updatesBeforeDeniedBankChange);
      assert.equal(
        storedShop.theme_config?.paymentConfig?.accountNumber,
        '123456789'
      );

      // 10. A bank-only member can update bank details without settings.manage.
      const bankOnlyRes = await shopsPatch(
        new Request('http://localhost:3000/api/shops', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${bankOnlyToken}`,
          },
          body: JSON.stringify({
            id: shopId,
            theme_config: {
              paymentConfig: {
                ...unchangedPaymentConfig,
                accountNumber: '987654321',
              },
            },
          }),
        })
      );
      assert.equal(bankOnlyRes.status, 200);
      assert.equal(
        storedShop.theme_config?.paymentConfig?.accountNumber,
        '987654321'
      );

      // 11. Bank-only members cannot update general shop settings.
      const updatesBeforeDeniedGeneralChange = recordedUpdates.length;
      const deniedGeneralChangeRes = await shopsPatch(
        new Request('http://localhost:3000/api/shops', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${bankOnlyToken}`,
          },
          body: JSON.stringify({
            id: shopId,
            name: 'Không được phép đổi tên',
            theme_config: {
              paymentConfig: { ...storedShop.theme_config?.paymentConfig },
            },
          }),
        })
      );
      assert.equal(deniedGeneralChangeRes.status, 403);
      assert.equal(recordedUpdates.length, updatesBeforeDeniedGeneralChange);
      assert.equal(storedShop.name, 'Tên quán đã cập nhật');
    } finally {
      setSupabaseDbClientForTests(null);
      await dbDeleteShopMembership(shopId, staffUserId);
      await dbDeleteShopMembership(shopId, settingsOnlyUserId);
      await dbDeleteShopMembership(shopId, bankOnlyUserId);
    }
  });

  test('R.3d PATCH /api/shops validates opening_hours schedules and rejects malformed payloads without calling dbUpdateShop', async () => {
    assert.equal(isValidOpeningHoursTime('00:00'), true);
    assert.equal(isValidOpeningHoursTime('08:30'), true);
    assert.equal(isValidOpeningHoursTime('23:59'), true);
    assert.equal(isValidOpeningHoursTime('24:00'), false);
    assert.equal(isValidOpeningHoursTime('25:00'), false);
    assert.equal(isValidOpeningHoursTime('12:60'), false);
    assert.equal(isValidOpeningHoursTime('8:00'), false);
    assert.equal(isValidOpeningHoursTime('08:5'), false);
    assert.equal(isValidOpeningHoursTime('08:00:00'), false);
    assert.equal(isValidOpeningHoursTime(' 08:00'), false);
    assert.equal(isValidOpeningHoursTime(''), false);
    assert.equal(isValidOpeningHoursTime(null), false);

    assert.equal(validateOpeningHoursInput(null).valid, true);
    assert.equal(validateOpeningHoursInput({}).valid, true);

    const shopId = 'shop-pho-hoi-an';
    const ownerId = 'user-demo-owner';
    const ownerToken = issueSessionToken({
      id: ownerId,
      email: 'owner@qlaok.test',
      role: 'owner',
    });

    let storedShop: Shop = {
      ...SEED_SHOPS[0],
      id: shopId,
      owner_id: ownerId,
      name: 'Phở Hội An',
      slug: 'pho-hoi-an',
      theme_config: {
        ...SEED_SHOPS[0].theme_config,
        primaryColor: '#D4A855',
      },
    };
    const recordedUpdates: Array<Record<string, unknown>> = [];

    const mockSupabase = {
      from(table: string) {
        assert.equal(table, 'shops');
        return {
          select() {
            return {
              limit() {
                return Promise.resolve({
                  data: [{ id: storedShop.id }],
                  error: null,
                });
              },
              eq(col: string, val: unknown) {
                return {
                  async single() {
                    if (col === 'id' && val === shopId) {
                      return { data: { ...storedShop }, error: null };
                    }
                    return { data: null, error: { message: 'Not found' } };
                  },
                  async maybeSingle() {
                    if (col === 'id' && val === shopId) {
                      return { data: { ...storedShop }, error: null };
                    }
                    return { data: null, error: null };
                  },
                };
              },
            };
          },
          update(patch: Record<string, unknown>) {
            recordedUpdates.push(patch);
            return {
              eq(col: string, val: unknown) {
                return {
                  select() {
                    return {
                      async single() {
                        assert.equal(col, 'id');
                        assert.equal(val, shopId);
                        storedShop = {
                          ...storedShop,
                          ...(patch as Partial<Shop>),
                        };
                        return { data: { ...storedShop }, error: null };
                      },
                    };
                  },
                };
              },
            };
          },
        };
      },
    };

    setSupabaseDbClientForTests(mockSupabase);

    try {
      const sendPatch = (body: Record<string, unknown>) =>
        shopsPatch(
          new Request('http://localhost:3000/api/shops', {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${ownerToken}`,
            },
            body: JSON.stringify({ id: shopId, ...body }),
          })
        );

      // 1. Valid full 7-day schedule (standard, 24/7 preset 00:00-23:59, overnight, equal boundary, and closed day).
      const validFullHours = {
        mon: { open: '08:00', close: '22:00', closed: false },
        tue: { open: '00:00', close: '23:59', closed: false },
        wed: { open: '18:00', close: '02:00', closed: false },
        thu: { open: '00:00', close: '00:00', closed: false },
        fri: { open: '09:30', close: '21:15', closed: false },
        sat: { open: '10:00', close: '23:00', closed: false },
        sun: { open: '08:00', close: '22:00', closed: true },
      };
      const fullRes = await sendPatch({ opening_hours: validFullHours });
      assert.equal(fullRes.status, 200);
      assert.equal(recordedUpdates.length, 1);
      assert.deepEqual(storedShop.opening_hours, validFullHours);

      // 2. Valid partial day schedule (missing day keys remain compatible).
      const validPartialHours = {
        mon: { open: '07:00', close: '20:00', closed: false },
        sun: { open: '07:00', close: '20:00', closed: true },
      };
      const partialRes = await sendPatch({ opening_hours: validPartialHours });
      assert.equal(partialRes.status, 200);
      assert.equal(recordedUpdates.length, 2);
      assert.deepEqual(storedShop.opening_hours, validPartialHours);

      // 3. Closed days may omit times; the API normalizes them to empty strings.
      const closedWithoutTimes = {
        mon: { closed: true },
        tue: { open: '', close: '', closed: true },
        wed: { open: 'bad', close: 'also-bad', closed: true },
      };
      const closedWithoutTimesRes = await sendPatch({
        opening_hours: closedWithoutTimes,
      });
      assert.equal(closedWithoutTimesRes.status, 200);
      assert.equal(recordedUpdates.length, 3);
      assert.deepEqual(storedShop.opening_hours, {
        mon: { open: '', close: '', closed: true },
        tue: { open: '', close: '', closed: true },
        wed: { open: '', close: '', closed: true },
      });

      // 4. Valid nullable schedule (`opening_hours: null`).
      const nullRes = await sendPatch({ opening_hours: null });
      assert.equal(nullRes.status, 200);
      assert.equal(recordedUpdates.length, 4);
      assert.equal(storedShop.opening_hours, null);

      // 5. Narrow patch without `opening_hours` is unaffected.
      const narrowRes = await sendPatch({ name: 'Phở Hội An Mới' });
      assert.equal(narrowRes.status, 200);
      assert.equal(recordedUpdates.length, 5);
      assert.equal(storedShop.name, 'Phở Hội An Mới');

      // Confirming hours requires a non-null schedule in the same request.
      const updatesBeforeInvalidConfirmation = recordedUpdates.length;
      const confirmOnlyRes = await sendPatch({ opening_hours_confirmed: true });
      assert.equal(confirmOnlyRes.status, 400);
      assert.equal(recordedUpdates.length, updatesBeforeInvalidConfirmation);
      const confirmNullRes = await sendPatch({
        opening_hours: null,
        opening_hours_confirmed: true,
      });
      assert.equal(confirmNullRes.status, 400);
      assert.equal(recordedUpdates.length, updatesBeforeInvalidConfirmation);
      const confirmValidRes = await sendPatch({
        opening_hours: validPartialHours,
        opening_hours_confirmed: true,
      });
      assert.equal(confirmValidRes.status, 200);
      assert.equal(recordedUpdates.length, updatesBeforeInvalidConfirmation + 1);
      assert.deepEqual(storedShop.opening_hours, validPartialHours);
      assert.equal(storedShop.opening_hours_confirmed, true);

      // 6. Reject malformed time strings, non-boolean `closed`, bad types, and unexpected keys without calling dbUpdateShop.
      const invalidPayloads: unknown[] = [
        '08:00-22:00',
        123,
        [],
        { monday: { open: '08:00', close: '22:00', closed: false } },
        { mon: null },
        { mon: [] },
        { mon: '08:00-22:00' },
        { mon: { open: '25:00', close: '22:00', closed: false } },
        { mon: { open: '24:00', close: '22:00', closed: false } },
        { mon: { open: '08:00', close: '12:60', closed: false } },
        { mon: { open: '8:00', close: '22:00', closed: false } },
        { mon: { open: '08:00', close: '22:5', closed: false } },
        { mon: { open: '08:00:00', close: '22:00', closed: false } },
        { mon: { open: ' 08:00', close: '22:00', closed: false } },
        { mon: { open: '', close: '22:00', closed: false } },
        { mon: { open: 'invalid', close: '22:00', closed: false } },
        { mon: { open: 800, close: '22:00', closed: false } },
        { mon: { open: '08:00', close: null, closed: false } },
        { mon: { open: '08:00', close: '22:00', closed: 'false' } },
        { mon: { open: '08:00', close: '22:00', closed: 0 } },
        { mon: { open: '08:00', close: '22:00', closed: null } },
        { mon: { open: '08:00', close: '22:00' } },
        { mon: { open: '08:00', close: '22:00', closed: false, extra: true } },
      ];

      const updatesBeforeInvalid = recordedUpdates.length;
      for (const invalidOpeningHours of invalidPayloads) {
        const res = await sendPatch({ opening_hours: invalidOpeningHours });
        assert.equal(
          res.status,
          400,
          `Expected 400 for payload: ${JSON.stringify(invalidOpeningHours)}`
        );
        const body = (await res.json()) as { error?: string; code?: string };
        assert.equal(body.code, 'INVALID_OPENING_HOURS');
        assert.equal(typeof body.error, 'string');
        assert.equal(recordedUpdates.length, updatesBeforeInvalid);
      }
    } finally {
      setSupabaseDbClientForTests(null);
    }
  });

  test('R.4 requiresSlugChangeConfirmation requires confirmation only when normalized slug actually changes', () => {
    assert.equal(normalizeShopSlugInput('  Phở Hội An #1  '), 'pho-hoi-an-1');

    const unchanged = requiresSlugChangeConfirmation(
      'pho-hoi-an',
      '  PHO-HOI-AN '
    );
    assert.equal(unchanged.required, false);
    assert.equal(unchanged.currentNormalized, 'pho-hoi-an');
    assert.equal(unchanged.nextNormalized, 'pho-hoi-an');

    const changed = requiresSlugChangeConfirmation(
      'pho-hoi-an',
      'pho-hoi-an-branch-2'
    );
    assert.equal(changed.required, true);
    assert.equal(changed.currentNormalized, 'pho-hoi-an');
    assert.equal(changed.nextNormalized, 'pho-hoi-an-branch-2');
  });

  test('R.5 executeOnboardingCompletion checks bulk_import !res.ok, preserves draft shop without redirecting, and retries catalog import without creating duplicate shops', async () => {
    let translateCalls = 0;
    let shopCreateCalls = 0;
    let catalogImportCalls = 0;
    let shouldFailCatalog = true;
    const savedDraftIds: string[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/ai/translate') {
        translateCalls += 1;
        const body = JSON.parse(String(init?.body || '{}')) as {
          shopId?: string;
          purpose?: string;
        };
        assert.equal(
          body.shopId,
          'shop-onboard-draft-1',
          'Onboarding must create or reuse the draft shop before requesting an authorized translation'
        );
        assert.equal(body.purpose, 'catalog');
        return new Response(
          JSON.stringify({
            category_i18n: { vi: 'Món Đặc Trưng', en: 'Signature' },
            name_i18n: { vi: 'Bạc xỉu đá', en: 'Iced White Coffee' },
            desc_i18n: { vi: 'Thơm béo', en: 'Creamy' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/shops') {
        shopCreateCalls += 1;
        const body = JSON.parse(String(init?.body || '{}')) as {
          name?: string;
          slug?: string;
          is_published?: boolean;
        };
        assert.equal(
          body.is_published,
          false,
          'Onboarding must create store as an unpublished draft'
        );
        return new Response(
          JSON.stringify({
            shop: {
              id: `shop-onboard-draft-${shopCreateCalls}`,
              name: body.name || 'Cà Phê Phố Cổ',
              slug: body.slug || 'ca-phe-pho-co',
              is_published: false,
            },
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/catalog') {
        catalogImportCalls += 1;
        const body = JSON.parse(String(init?.body || '{}')) as {
          action?: string;
          shopId?: string;
        };
        assert.equal(body.action, 'bulk_import');
        assert.equal(body.shopId, 'shop-onboard-draft-1');
        if (shouldFailCatalog) {
          return new Response(
            JSON.stringify({
              error: 'Không thể ghi dữ liệu danh mục vào cơ sở dữ liệu.',
            }),
            { status: 500, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            createdCategories: [{ id: 'cat-1' }],
            createdItems: [{ id: 'item-1' }],
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    // 1. First attempt: shop creation succeeds, bulk_import returns 500 (!res.ok)
    const firstAttemptVi = await executeOnboardingCompletion({
      locale: 'vi',
      ownerId: 'owner-onboard-01',
      vertical: 'fnb',
      shopName: 'Cà Phê Phố Cổ',
      taglineVi: 'Hương vị Hội An',
      city: 'Đà Nẵng',
      address: '12 Trần Phú',
      phone: '0905123456',
      wifiSsid: 'PhoCo_5G',
      wifiPassword: '88888888',
      categoryVi: 'Món Đặc Trưng',
      firstItemNameVi: 'Bạc xỉu đá',
      firstItemPrice: '35000',
      fetchImpl: mockFetch,
      onDraftShopSaved: (draft) => savedDraftIds.push(draft.id),
    });

    assert.equal(firstAttemptVi.ok, false);
    assert.equal(firstAttemptVi.stage, 'catalog_import');
    assert.equal(firstAttemptVi.catalogImported, false);
    assert.equal(
      firstAttemptVi.redirectHref,
      null,
      'Must NOT redirect to /dashboard/qr-studio when bulk_import fails'
    );
    assert.equal(firstAttemptVi.retryAvailable, true);
    assert.equal(firstAttemptVi.draftShop?.id, 'shop-onboard-draft-1');
    assert.equal(firstAttemptVi.draftShop?.is_published, false);
    assert.deepEqual(savedDraftIds, ['shop-onboard-draft-1']);
    assert.equal(shopCreateCalls, 1);
    assert.equal(catalogImportCalls, 1);
    assert.match(firstAttemptVi.errorMessage, /Quán nháp "Cà Phê Phố Cổ" đã được lưu/);
    assert.match(firstAttemptVi.errorMessage, /Thử nhập lại món đầu tiên/);
    assert.doesNotMatch(firstAttemptVi.errorMessage, /Đã thêm .* món mới/);

    // Verify EN localization of the actionable error
    const enError = formatOnboardingBulkImportError({
      locale: 'en',
      shopName: 'Cà Phê Phố Cổ',
      serverError: firstAttemptVi.serverError,
    });
    assert.match(enError, /Draft store "Cà Phê Phố Cổ" was saved/);
    assert.match(enError, /Retry importing first item/);

    // 2. Retry with preserved draftShop: skips POST /api/shops and succeeds when bulk_import returns 201
    shouldFailCatalog = false;
    const retryAttemptEn = await executeOnboardingCompletion({
      locale: 'en',
      ownerId: 'owner-onboard-01',
      vertical: 'fnb',
      shopName: 'Cà Phê Phố Cổ',
      taglineVi: 'Hương vị Hội An',
      city: 'Đà Nẵng',
      address: '12 Trần Phú',
      phone: '0905123456',
      wifiSsid: 'PhoCo_5G',
      wifiPassword: '88888888',
      categoryVi: 'Món Đặc Trưng',
      firstItemNameVi: 'Bạc xỉu đá',
      firstItemPrice: '35000',
      existingDraftShop: firstAttemptVi.draftShop,
      fetchImpl: mockFetch,
      onDraftShopSaved: (draft) => savedDraftIds.push(draft.id),
    });

    assert.equal(retryAttemptEn.ok, true);
    assert.equal(retryAttemptEn.stage, 'completed');
    assert.equal(retryAttemptEn.catalogImported, true);
    assert.equal(retryAttemptEn.redirectHref, '/dashboard/qr-studio');
    assert.equal(retryAttemptEn.draftShop?.id, 'shop-onboard-draft-1');
    assert.equal(
      shopCreateCalls,
      1,
      'Retry must reuse the existing draft shop instead of creating a duplicate store'
    );
    assert.equal(catalogImportCalls, 2);
    assert.equal(translateCalls, 2);
  });

  test('R.6 onboarding retry idempotency: first import persists category then fails on item, retry succeeds with one category, one first item, and one shop POST; normal imports without IDs remain unchanged', async () => {
    const categoriesStore: Category[] = [];
    const itemsStore: CatalogItem[] = [];
    let failItemWrite = true;
    let shopPostCalls = 0;

    const shopsStore: Record<string, { owner_id: string }> = {
      'shop-onboard-idempotent-1': { owner_id: 'owner-onboard-01' },
    };
    const profilesStore: Record<string, { plan: string }> = {
      'owner-onboard-01': { plan: 'premium' },
    };

    const mockSupabaseClient = {
      from(table: string) {
        if (table === 'shops') {
          return {
            select(_cols?: string) {
              return {
                limit: async () => ({
                  data: [{ id: 'shop-onboard-idempotent-1' }],
                  error: null,
                }),
                eq(col: string, val: string) {
                  return {
                    maybeSingle: async () => {
                      if (col === 'id' && shopsStore[val]) {
                        return {
                          data: { owner_id: shopsStore[val].owner_id },
                          error: null,
                        };
                      }
                      return { data: null, error: null };
                    },
                  };
                },
              };
            },
          };
        }
        if (table === 'profiles') {
          return {
            select(_cols?: string) {
              return {
                limit: async () => ({
                  data: [{ plan: 'premium' }],
                  error: null,
                }),
                eq(col: string, val: string) {
                  return {
                    maybeSingle: async () => {
                      if (col === 'id' && profilesStore[val]) {
                        return {
                          data: { plan: profilesStore[val].plan },
                          error: null,
                        };
                      }
                      return { data: null, error: null };
                    },
                  };
                },
              };
            },
          };
        }
        if (table === 'categories') {
          return {
            select(_cols?: string, opts?: { count?: string; head?: boolean }) {
              return {
                eq(col: string, val: string) {
                  if (opts?.head) {
                    const count = categoriesStore.filter(
                      (c) => c[col as keyof Category] === val
                    ).length;
                    return Promise.resolve({ count, data: null, error: null });
                  }
                  return {
                    maybeSingle: async () => {
                      const found =
                        categoriesStore.find(
                          (c) => c[col as keyof Category] === val
                        ) ?? null;
                      return { data: found, error: null };
                    },
                  };
                },
              };
            },
            update(patch: Partial<Category>) {
              return {
                eq(_col: string, val: string) {
                  return {
                    select() {
                      return {
                        single: async () => {
                          const idx = categoriesStore.findIndex(
                            (c) => c.id === val
                          );
                          if (idx === -1) {
                            return {
                              data: null,
                              error: { message: 'Category not found' },
                            };
                          }
                          categoriesStore[idx] = {
                            ...categoriesStore[idx],
                            ...patch,
                          };
                          return { data: categoriesStore[idx], error: null };
                        },
                      };
                    },
                  };
                },
              };
            },
            upsert(payload: Category) {
              return {
                select() {
                  return {
                    single: async () => {
                      const idx = categoriesStore.findIndex(
                        (c) => c.id === payload.id
                      );
                      if (idx >= 0) {
                        categoriesStore[idx] = {
                          ...categoriesStore[idx],
                          ...payload,
                        };
                        return { data: categoriesStore[idx], error: null };
                      }
                      categoriesStore.push({ ...payload });
                      return {
                        data: categoriesStore[categoriesStore.length - 1],
                        error: null,
                      };
                    },
                  };
                },
              };
            },
          };
        }
        if (table === 'items') {
          return {
            select(_cols?: string, opts?: { count?: string; head?: boolean }) {
              return {
                eq(col: string, val: string) {
                  if (opts?.head) {
                    const count = itemsStore.filter(
                      (i) => i[col as keyof CatalogItem] === val
                    ).length;
                    return Promise.resolve({ count, data: null, error: null });
                  }
                  return {
                    maybeSingle: async () => {
                      const found =
                        itemsStore.find(
                          (i) => i[col as keyof CatalogItem] === val
                        ) ?? null;
                      return { data: found, error: null };
                    },
                  };
                },
              };
            },
            update(patch: Partial<CatalogItem>) {
              return {
                eq(_col: string, val: string) {
                  return {
                    select() {
                      return {
                        single: async () => {
                          if (failItemWrite) {
                            return {
                              data: null,
                              error: { message: 'ITEM_WRITE_FAILED' },
                            };
                          }
                          const idx = itemsStore.findIndex((i) => i.id === val);
                          if (idx === -1) {
                            return {
                              data: null,
                              error: { message: 'Item not found' },
                            };
                          }
                          itemsStore[idx] = {
                            ...itemsStore[idx],
                            ...patch,
                          } as CatalogItem;
                          return { data: itemsStore[idx], error: null };
                        },
                      };
                    },
                  };
                },
              };
            },
            insert(payload: CatalogItem) {
              return {
                select() {
                  return {
                    single: async () => {
                      if (failItemWrite) {
                        return {
                          data: null,
                          error: { message: 'ITEM_WRITE_FAILED' },
                        };
                      }
                      itemsStore.push({ ...payload });
                      return {
                        data: itemsStore[itemsStore.length - 1],
                        error: null,
                      };
                    },
                  };
                },
              };
            },
          };
        }
        throw new Error(`Unexpected table in test mock: ${table}`);
      },
    };

    setSupabaseDbClientForTests(mockSupabaseClient);
    try {
      const mockFetch: typeof fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === '/api/ai/translate') {
          return new Response(
            JSON.stringify({
              category_i18n: { vi: 'Món Đặc Trưng', en: 'Signature' },
              name_i18n: { vi: 'Phở Tái Nạm', en: 'Beef Pho' },
              desc_i18n: { vi: 'Nước dùng đậm đà', en: 'Rich broth' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url === '/api/shops') {
          shopPostCalls += 1;
          const body = JSON.parse(String(init?.body || '{}')) as {
            name?: string;
            slug?: string;
          };
          return new Response(
            JSON.stringify({
              shop: {
                id: 'shop-onboard-idempotent-1',
                name: body.name || 'Phở Phố Cổ',
                slug: body.slug || 'pho-pho-co',
                is_published: false,
              },
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url === '/api/catalog') {
          const body = JSON.parse(String(init?.body || '{}')) as {
            action?: string;
            shopId: string;
            categories: Parameters<typeof dbBulkImportCatalog>[1];
          };
          assert.equal(body.action, 'bulk_import');
          assert.equal(
            body.categories[0]?.id,
            buildOnboardingFirstCategoryId(body.shopId)
          );
          assert.equal(
            body.categories[0]?.items[0]?.id,
            buildOnboardingFirstItemId(body.shopId)
          );
          try {
            const result = await dbBulkImportCatalog(
              body.shopId,
              body.categories
            );
            return new Response(JSON.stringify(result), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          } catch (err) {
            return new Response(
              JSON.stringify({
                error: err instanceof Error ? err.message : 'Import failed',
              }),
              { status: 400, headers: { 'Content-Type': 'application/json' } }
            );
          }
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      };

      // 1. First import persists the category then fails on item
      const firstAttempt = await executeOnboardingCompletion({
        locale: 'vi',
        ownerId: 'owner-onboard-01',
        vertical: 'fnb',
        shopName: 'Phở Phố Cổ',
        taglineVi: 'Hương vị truyền thống',
        city: 'Đà Nẵng',
        address: '12 Trần Phú',
        phone: '0905123456',
        wifiSsid: 'PhoPhoCo',
        wifiPassword: '88888888',
        categoryVi: 'Món Đặc Trưng',
        firstItemNameVi: 'Phở Tái Nạm',
        firstItemPrice: '55000',
        fetchImpl: mockFetch,
      });

      assert.equal(firstAttempt.ok, false);
      assert.equal(firstAttempt.stage, 'catalog_import');
      assert.equal(firstAttempt.draftShop?.id, 'shop-onboard-idempotent-1');
      assert.equal(shopPostCalls, 1);
      assert.equal(
        categoriesStore.length,
        1,
        'First import must persist the first category before item failure'
      );
      assert.equal(
        categoriesStore[0].id,
        'onboarding:shop-onboard-idempotent-1:first-category'
      );
      assert.equal(itemsStore.length, 0);

      // 2. Retry with the saved draft succeeds; assert one category, one first item, and only one shop POST overall
      failItemWrite = false;
      const retryAttempt = await executeOnboardingCompletion({
        locale: 'vi',
        ownerId: 'owner-onboard-01',
        vertical: 'fnb',
        shopName: 'Phở Phố Cổ',
        taglineVi: 'Hương vị truyền thống',
        city: 'Đà Nẵng',
        address: '12 Trần Phú',
        phone: '0905123456',
        wifiSsid: 'PhoPhoCo',
        wifiPassword: '88888888',
        categoryVi: 'Món Đặc Trưng',
        firstItemNameVi: 'Phở Tái Nạm',
        firstItemPrice: '55000',
        existingDraftShop: firstAttempt.draftShop,
        fetchImpl: mockFetch,
      });

      assert.equal(retryAttempt.ok, true);
      assert.equal(retryAttempt.stage, 'completed');
      assert.equal(shopPostCalls, 1, 'Must only make one shop POST overall');
      assert.equal(
        categoriesStore.length,
        1,
        'Retry must reuse the deterministic onboarding category instead of duplicating it'
      );
      assert.equal(
        categoriesStore[0].id,
        'onboarding:shop-onboard-idempotent-1:first-category'
      );
      assert.equal(
        itemsStore.length,
        1,
        'Retry must persist exactly one first item'
      );
      assert.equal(
        itemsStore[0].id,
        'onboarding:shop-onboard-idempotent-1:first-item'
      );
      assert.equal(
        itemsStore[0].category_id,
        'onboarding:shop-onboard-idempotent-1:first-category'
      );

      // 3. Normal imports without IDs remain unchanged (generate distinct new categories/items)
      const normalFirst = await dbBulkImportCatalog(
        'shop-onboard-idempotent-1',
        [
          {
            name_i18n: { vi: 'Đồ Uống', en: 'Drinks' },
            items: [
              {
                price: 25000,
                name_i18n: { vi: 'Trà đá', en: 'Iced Tea' },
                desc_i18n: { vi: '' },
              },
            ],
          },
        ]
      );
      const normalSecond = await dbBulkImportCatalog(
        'shop-onboard-idempotent-1',
        [
          {
            name_i18n: { vi: 'Đồ Uống', en: 'Drinks' },
            items: [
              {
                price: 25000,
                name_i18n: { vi: 'Trà đá', en: 'Iced Tea' },
                desc_i18n: { vi: '' },
              },
            ],
          },
        ]
      );

      assert.equal(normalFirst.createdCategories.length, 1);
      assert.equal(normalSecond.createdCategories.length, 1);
      assert.match(normalFirst.createdCategories[0].id, /^cat-/);
      assert.match(normalSecond.createdCategories[0].id, /^cat-/);
      assert.notEqual(
        normalFirst.createdCategories[0].id,
        normalSecond.createdCategories[0].id
      );
      assert.match(normalFirst.createdItems[0].id, /^item-/);
      assert.match(normalSecond.createdItems[0].id, /^item-/);
      assert.notEqual(
        normalFirst.createdItems[0].id,
        normalSecond.createdItems[0].id
      );
      assert.equal(categoriesStore.length, 3);
      assert.equal(itemsStore.length, 3);
    } finally {
      setSupabaseDbClientForTests(null);
    }
  });

  test('R.7 executeOnboardingCompletion preserves empty city without fabricating location (e.g. Đà Nẵng)', async () => {
    interface OnboardingTestShopPayload {
      name?: string;
      city?: string;
      address?: string;
      google_maps_url?: string;
      google_review_url?: string;
    }
    let capturedShopPayload: OnboardingTestShopPayload | null = null;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/ai/translate') {
        return new Response(
          JSON.stringify({
            category_i18n: { vi: 'Món Đặc Trưng', en: 'Signature' },
            name_i18n: { vi: 'Trà Sen Vàng', en: 'Golden Lotus Tea' },
            desc_i18n: { vi: 'Thanh mát', en: 'Refreshing' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/shops') {
        capturedShopPayload = JSON.parse(String(init?.body || '{}'));
        return new Response(
          JSON.stringify({
            shop: {
              id: 'shop-onboard-empty-city-1',
              name: capturedShopPayload?.name || 'Tiệm Trà Mới',
              slug: 'tiem-tra-moi',
              is_published: false,
              city: capturedShopPayload?.city ?? '',
            },
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/catalog') {
        return new Response(
          JSON.stringify({
            createdCategories: [{ id: 'cat-1' }],
            createdItems: [{ id: 'item-1' }],
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const result = await executeOnboardingCompletion({
      locale: 'vi',
      ownerId: 'owner-onboard-empty-city',
      vertical: 'fnb',
      shopName: 'Tiệm Trà Mới',
      taglineVi: 'Trà thảo mộc',
      city: '',
      address: '',
      phone: '0905123456',
      wifiSsid: 'TiemTra_5G',
      wifiPassword: '88888888',
      categoryVi: 'Món Đặc Trưng',
      firstItemNameVi: 'Trà Sen Vàng',
      firstItemPrice: '45000',
      fetchImpl: mockFetch,
    });

    assert.equal(result.ok, true, 'Onboarding must succeed when city is empty');
    assert.ok(capturedShopPayload !== null, 'Shop payload must be sent to /api/shops');
    const payload = capturedShopPayload as unknown as OnboardingTestShopPayload;
    assert.equal(
      payload.city,
      '',
      'Empty city must remain empty and not be prefilled or fabricated'
    );
    assert.notEqual(
      payload.city,
      'Đà Nẵng',
      'Empty city must never be fabricated as Đà Nẵng'
    );
    assert.notEqual(
      payload.city,
      'TP. Hồ Chí Minh',
      'Empty city must never be fabricated as TP. Hồ Chí Minh'
    );
    assert.equal(
      payload.address,
      '',
      'Empty address must not be replaced with a fabricated location'
    );
    assert.equal(
      payload.google_maps_url,
      `https://maps.google.com/?q=${encodeURIComponent('Tiệm Trà Mới')}`,
      'Maps URL must not append trailing space or fabricated location'
    );
  });
});

// ============================================================================
// SUITE 14: KITCHEN DISPLAY SYSTEM (KDS)
// ============================================================================
describe('Suite 14: Kitchen Display System (kitchen-display.ts, KitchenTicketCard, /api/orders)', () => {
  const baseOrder = (overrides: Partial<ShopOrder>): ShopOrder => ({
    id: 'ord-kds-default',
    shop_id: 'shop-fnb-001',
    order_code: '#KDS01',
    table_label: 'Bàn 01',
    visitor_lang: 'vi',
    source: 'qr_table',
    customer_note: '',
    status: 'new',
    payment_status: 'unpaid',
    payment_method: 'cash',
    subtotal_amount: 45000,
    total_amount: 45000,
    items: [
      {
        item_id: 'item-fnb-01',
        name_vi: 'Phở bò tái nạm',
        name_i18n: { vi: 'Phở bò tái nạm', en: 'Rare & Flank Beef Pho' },
        quantity: 2,
        unit_price: 45000,
        extra_price: 5000,
        selected_choices: [
          {
            id: 'opt-1',
            label_vi: 'Thêm hành',
            label_i18n: { vi: 'Thêm hành', en: 'Extra scallions' },
            extra_price: 0,
          },
        ],
        quick_tags: ['Ít cay'],
        custom_note: 'Nước béo riêng',
      },
    ],
    created_at: '2026-10-22T09:00:00.000Z',
    updated_at: '2026-10-22T09:00:00.000Z',
    ...overrides,
  });

  test('14.1 Active-order selection and oldest-first sorting exclude completed/cancelled and cross-shop orders', () => {
    const orders: ShopOrder[] = [
      baseOrder({
        id: 'ord-completed',
        order_code: '#1001',
        status: 'completed',
        created_at: '2026-10-22T08:00:00.000Z',
      }),
      baseOrder({
        id: 'ord-cancelled',
        order_code: '#1002',
        status: 'cancelled',
        created_at: '2026-10-22T08:05:00.000Z',
      }),
      baseOrder({
        id: 'ord-other-shop',
        shop_id: 'shop-other-999',
        order_code: '#1003',
        status: 'new',
        created_at: '2026-10-22T08:10:00.000Z',
      }),
      baseOrder({
        id: 'ord-newer-new',
        order_code: '#1006',
        status: 'new',
        created_at: '2026-10-22T09:10:00.000Z',
      }),
      baseOrder({
        id: 'ord-oldest-prep',
        order_code: '#1004',
        status: 'preparing',
        created_at: '2026-10-22T08:45:00.000Z',
      }),
      baseOrder({
        id: 'ord-middle-new',
        order_code: '#1005',
        status: 'new',
        created_at: '2026-10-22T08:55:00.000Z',
      }),
      // Duplicate ID must be deduplicated
      baseOrder({
        id: 'ord-middle-new',
        order_code: '#1005',
        status: 'new',
        created_at: '2026-10-22T08:55:00.000Z',
      }),
    ];

    assert.equal(isActiveKitchenOrder(orders[0], 'shop-fnb-001'), false);
    assert.equal(isActiveKitchenOrder(orders[1], 'shop-fnb-001'), false);
    assert.equal(isActiveKitchenOrder(orders[2], 'shop-fnb-001'), false);
    assert.equal(isActiveKitchenOrder(orders[4], 'shop-fnb-001'), true);

    const activeAll = selectAndSortKitchenOrders(orders, {
      shopId: 'shop-fnb-001',
      statusFilter: 'all',
    });
    assert.deepEqual(
      activeAll.map((o) => o.id),
      ['ord-oldest-prep', 'ord-middle-new', 'ord-newer-new'],
      'KDS must include only active orders for the shop and sort oldest created_at first'
    );

    const onlyNew = selectAndSortKitchenOrders(orders, {
      shopId: 'shop-fnb-001',
      statusFilter: 'new',
    });
    assert.deepEqual(
      onlyNew.map((o) => o.id),
      ['ord-middle-new', 'ord-newer-new']
    );

    const onlyPreparing = selectAndSortKitchenOrders(orders, {
      shopId: 'shop-fnb-001',
      statusFilter: 'preparing',
    });
    assert.deepEqual(
      onlyPreparing.map((o) => o.id),
      ['ord-oldest-prep']
    );
  });

  test('14.2 Overdue threshold defaults to 15 minutes and queue summary counts active/overdue tickets accurately', () => {
    assert.equal(DEFAULT_KDS_OVERDUE_THRESHOLD_MINUTES, 15);
    assert.equal(DEFAULT_KDS_OVERDUE_THRESHOLD_MS, 15 * 60 * 1000);

    const createdAt = '2026-10-22T09:00:00.000Z';
    const createdMs = Date.parse(createdAt);

    // 14m 59s -> 14 whole minutes -> NOT overdue
    const before15m = createdMs + 14 * 60 * 1000 + 59 * 1000;
    assert.equal(getKitchenOrderAgeMinutes(createdAt, before15m), 14);
    assert.equal(isKitchenOrderOverdue(createdAt, before15m), false);
    assert.equal(formatKitchenOrderAge(createdAt, 'vi', before15m), '14 phút');
    assert.equal(formatKitchenOrderAge(createdAt, 'en', before15m), '14m');

    // Exactly 15m 00s -> overdue
    const exact15m = createdMs + 15 * 60 * 1000;
    assert.equal(getKitchenOrderAgeMinutes(createdAt, exact15m), 15);
    assert.equal(isKitchenOrderOverdue(createdAt, exact15m), true);

    // < 1 minute -> 'Vừa xong' / 'Just now'
    assert.equal(
      formatKitchenOrderAge(createdAt, 'vi', createdMs + 20_000),
      'Vừa xong'
    );
    assert.equal(
      formatKitchenOrderAge(createdAt, 'en', createdMs + 20_000),
      'Just now'
    );

    // >= 60 minutes -> natural hours + minutes formatting
    const exact60m = createdMs + 60 * 60 * 1000;
    assert.equal(formatKitchenOrderAge(createdAt, 'vi', exact60m), '1 giờ');
    assert.equal(formatKitchenOrderAge(createdAt, 'en', exact60m), '1h');

    const after75m = createdMs + 75 * 60 * 1000;
    assert.equal(
      formatKitchenOrderAge(createdAt, 'vi', after75m),
      '1 giờ 15 phút'
    );
    assert.equal(formatKitchenOrderAge(createdAt, 'en', after75m), '1h 15m');

    const summary = summarizeKitchenQueue(
      [
        baseOrder({
          id: 'o-1',
          status: 'new',
          created_at: '2026-10-22T08:40:00.000Z', // 20m old -> overdue
        }),
        baseOrder({
          id: 'o-2',
          status: 'preparing',
          created_at: '2026-10-22T08:45:00.000Z', // 15m old -> overdue
        }),
        baseOrder({
          id: 'o-3',
          status: 'new',
          created_at: '2026-10-22T08:52:00.000Z', // 8m old -> not overdue
        }),
        baseOrder({
          id: 'o-4',
          status: 'completed',
          created_at: '2026-10-22T08:00:00.000Z', // completed -> ignored
        }),
      ],
      {
        shopId: 'shop-fnb-001',
        nowMs: Date.parse('2026-10-22T09:00:00.000Z'),
      }
    );

    assert.deepEqual(summary, {
      totalActive: 3,
      newCount: 2,
      preparingCount: 1,
      overdueCount: 2,
    });
  });

  test('14.3 Navigation and action helpers enforce orders.view for viewing and orders.fulfill for KDS transitions without payment fields', () => {
    const ownerMember = {
      role: 'owner' as const,
      permissions: DEFAULT_ROLE_PERMISSIONS.owner,
      is_active: true,
    };
    const staffMember = {
      role: 'staff' as const,
      permissions: DEFAULT_ROLE_PERMISSIONS.staff,
      is_active: true,
    };
    const cashierMember = {
      role: 'cashier' as const,
      permissions: DEFAULT_ROLE_PERMISSIONS.cashier,
      is_active: true,
    };
    const viewAndPayOnlyMember = {
      role: 'cashier' as const,
      permissions: ['orders.view' as const, 'payment.collect' as const],
      is_active: true,
    };
    const catalogOnlyMember = {
      role: 'staff' as const,
      permissions: ['catalog.manage' as const],
      is_active: true,
    };
    const inactiveStaffMember = {
      role: 'staff' as const,
      permissions: DEFAULT_ROLE_PERMISSIONS.staff,
      is_active: false,
    };

    // Navigation access to /dashboard/kitchen requires orders.view
    assert.equal(
      canAccessDashboardHref('/dashboard/kitchen', ownerMember),
      true
    );
    assert.equal(
      canAccessDashboardHref('/dashboard/kitchen', staffMember),
      true
    );
    assert.equal(
      canAccessDashboardHref('/dashboard/kitchen', cashierMember),
      true
    );
    assert.equal(
      canAccessDashboardHref('/dashboard/kitchen', viewAndPayOnlyMember),
      true,
      'Member with orders.view can view KDS status'
    );
    assert.equal(
      canAccessDashboardHref('/dashboard/kitchen', catalogOnlyMember),
      false,
      'Member without orders.view cannot access /dashboard/kitchen'
    );
    assert.equal(
      canAccessDashboardHref('/dashboard/kitchen', inactiveStaffMember),
      false
    );

    // KDS fulfillment actions require orders.fulfill
    assert.equal(canPerformKitchenFulfill(ownerMember), true);
    assert.equal(canPerformKitchenFulfill(staffMember), true);
    assert.equal(canPerformKitchenFulfill(cashierMember), true);
    assert.equal(
      canPerformKitchenFulfill(viewAndPayOnlyMember),
      false,
      'Member without orders.fulfill must not have KDS fulfill actions enabled'
    );
    assert.equal(canPerformKitchenFulfill(inactiveStaffMember), false);
    assert.equal(canPerformKitchenFulfill(null), false);

    // Status transitions: new -> preparing -> completed
    assert.equal(getNextKitchenOrderStatus('new'), 'preparing');
    assert.equal(getNextKitchenOrderStatus('preparing'), 'completed');
    assert.equal(getNextKitchenOrderStatus('completed'), null);
    assert.equal(getNextKitchenOrderStatus('cancelled'), null);

    const startCookingPayload = buildKitchenFulfillPatchPayload({
      shopId: 'shop-fnb-001',
      orderId: 'ord-kds-100',
      currentStatus: 'new',
    });
    assert.deepEqual(startCookingPayload, {
      shop_id: 'shop-fnb-001',
      order_id: 'ord-kds-100',
      status: 'preparing',
    });
    assert.equal(
      'payment_status' in
        (startCookingPayload as unknown as Record<string, unknown>),
      false,
      'KDS payload must never include payment_status'
    );
    assert.equal(
      'payment_method' in
        (startCookingPayload as unknown as Record<string, unknown>),
      false,
      'KDS payload must never include payment_method'
    );

    const markDonePayload = buildKitchenFulfillPatchPayload({
      shopId: 'shop-fnb-001',
      orderId: 'ord-kds-100',
      currentStatus: 'preparing',
    });
    assert.deepEqual(markDonePayload, {
      shop_id: 'shop-fnb-001',
      order_id: 'ord-kds-100',
      status: 'completed',
    });

    assert.equal(
      buildKitchenFulfillPatchPayload({
        shopId: 'shop-fnb-001',
        orderId: 'ord-kds-100',
        currentStatus: 'completed',
      }),
      null
    );
  });

  test('14.4 reconcileKitchenOrdersFetch avoids false confirmed-empty state on initial error, preserves tickets on transient errors, and isolates stale-shop callbacks/results', () => {
    const sampleTicket = baseOrder({ id: 'ord-keep-1', order_code: '#KEEP1' });

    // 1. Initial state before any fetch has succeeded: hasLoaded is false
    const unloadedState = createInitialKitchenOrdersState('shop-fnb-001');
    assert.equal(unloadedState.hasLoaded, false);
    assert.equal(
      shouldShowKitchenConfirmedEmptyState({
        state: unloadedState,
        activeShopId: 'shop-fnb-001',
        visibleTicketsCount: 0,
        loading: false,
      }),
      false,
      'Must not show confirmed-empty state before any successful fetch'
    );

    // 2. Initial-load failure must keep hasLoaded=false and never show confirmed-empty state
    const afterInitialError = reconcileKitchenOrdersFetch(unloadedState, {
      shopId: 'shop-fnb-001',
      activeShopId: 'shop-fnb-001',
      ok: false,
      status: 500,
      error: 'Initial load failed',
    });
    assert.equal(afterInitialError.hasLoaded, false);
    assert.equal(afterInitialError.orders.length, 0);
    assert.equal(afterInitialError.fetchError, 'Initial load failed');
    assert.equal(
      shouldShowKitchenConfirmedEmptyState({
        state: afterInitialError,
        activeShopId: 'shop-fnb-001',
        visibleTicketsCount: 0,
        loading: false,
      }),
      false,
      'Initial-load error must not show a false "all active tickets cleared" empty state'
    );

    // 3. Confirmed empty after a successful fetch with zero active tickets
    const confirmedEmptyState = reconcileKitchenOrdersFetch(afterInitialError, {
      shopId: 'shop-fnb-001',
      activeShopId: 'shop-fnb-001',
      ok: true,
      orders: [],
    });
    assert.equal(confirmedEmptyState.hasLoaded, true);
    assert.equal(confirmedEmptyState.fetchError, null);
    assert.equal(
      shouldShowKitchenConfirmedEmptyState({
        state: confirmedEmptyState,
        activeShopId: 'shop-fnb-001',
        visibleTicketsCount: 0,
        loading: false,
      }),
      true,
      'Confirmed-empty state renders only after a successful fetch with no active tickets'
    );

    // 4. Successful fetch with active ticket
    const loadedWithTicket = reconcileKitchenOrdersFetch(confirmedEmptyState, {
      shopId: 'shop-fnb-001',
      activeShopId: 'shop-fnb-001',
      ok: true,
      orders: [sampleTicket],
    });
    assert.equal(loadedWithTicket.shopId, 'shop-fnb-001');
    assert.equal(loadedWithTicket.hasLoaded, true);
    assert.equal(loadedWithTicket.orders.length, 1);
    assert.equal(loadedWithTicket.fetchError, null);

    // 5. Transient network/503 failure on the same shop must keep tickets visible and hasLoaded=true
    const afterTransientError = reconcileKitchenOrdersFetch(loadedWithTicket, {
      shopId: 'shop-fnb-001',
      activeShopId: 'shop-fnb-001',
      ok: false,
      status: 503,
      error: 'Service temporarily unavailable',
    });
    assert.equal(
      afterTransientError.orders.length,
      1,
      'Transient fetch failure must not clear active KDS tickets for the same shop'
    );
    assert.equal(afterTransientError.orders[0].id, 'ord-keep-1');
    assert.equal(afterTransientError.hasLoaded, true);
    assert.equal(
      afterTransientError.fetchError,
      'Service temporarily unavailable'
    );
    assert.equal(afterTransientError.sessionExpired, false);

    // 6. 401 on the same shop marks sessionExpired while preserving current view
    const after401 = reconcileKitchenOrdersFetch(afterTransientError, {
      shopId: 'shop-fnb-001',
      activeShopId: 'shop-fnb-001',
      ok: false,
      status: 401,
      error: 'Unauthorized',
    });
    assert.equal(after401.orders.length, 1);
    assert.equal(after401.sessionExpired, true);

    // 7. Switching to another shop that errors must NOT leak previous shop tickets or hasLoaded
    const switchedShopError = reconcileKitchenOrdersFetch(after401, {
      shopId: 'shop-fnb-002',
      activeShopId: 'shop-fnb-002',
      ok: false,
      status: 500,
      error: 'Failed to load new shop',
    });
    assert.equal(switchedShopError.shopId, 'shop-fnb-002');
    assert.equal(switchedShopError.hasLoaded, false);
    assert.equal(
      switchedShopError.orders.length,
      0,
      'Switching shops must not retain another shop tickets'
    );

    // 8. Regression: Stale-shop PATCH / fetch callback isolation after switching shops
    const tracker = createKitchenShopScopeTracker('shop-fnb-001');
    const shopAPatchScope = tracker.canStartForShop('shop-fnb-001');
    assert.ok(shopAPatchScope, 'Operation for active shop-fnb-001 can start');
    assert.equal(
      tracker.isCurrent(shopAPatchScope, 'shop-fnb-001'),
      true
    );

    // User switches active shop to shop-fnb-002 while shop-fnb-001 PATCH/fetch is in flight
    const shopBScope = tracker.setActiveShop('shop-fnb-002');
    assert.equal(shopBScope.shopId, 'shop-fnb-002');
    const shopBState = createInitialKitchenOrdersState('shop-fnb-002');

    // Old PATCH callback from shop-fnb-001 resolves after switch:
    // - isCurrent is false (blocks membership update, PATCH follow-up refresh, and broadcast)
    assert.equal(
      tracker.isCurrent(shopAPatchScope, 'shop-fnb-001'),
      false,
      'In-flight operation token from shop-fnb-001 must be invalidated after switching to shop-fnb-002'
    );
    assert.equal(
      isKitchenShopScopeCurrent({
        operationShopId: 'shop-fnb-001',
        currentShopId: tracker.getCurrentScope().shopId,
      }),
      false
    );

    // - If an old fetchKitchenOrders closure that captured shop-fnb-001 is invoked, canStartForShop rejects it
    assert.equal(
      tracker.canStartForShop('shop-fnb-001'),
      null,
      'Stale fetch closure for shop-fnb-001 must not start against shop-fnb-002 scope'
    );

    // - If a stale fetch result for shop-fnb-001 arrives late, reconcileKitchenOrdersFetch ignores it
    const afterStaleShopAResult = reconcileKitchenOrdersFetch(shopBState, {
      shopId: 'shop-fnb-001',
      activeShopId: tracker.getCurrentScope().shopId,
      ok: true,
      orders: [sampleTicket],
    });
    assert.equal(
      afterStaleShopAResult,
      shopBState,
      'Stale fetch result from shop-fnb-001 must not overwrite shop-fnb-002 state'
    );
    assert.equal(afterStaleShopAResult.shopId, 'shop-fnb-002');
    assert.equal(afterStaleShopAResult.orders.length, 0);

    // Disposing the tracker invalidates even the current shop scope
    tracker.dispose();
    assert.equal(tracker.isDisposed(), true);
    assert.equal(tracker.isCurrent(shopBScope, 'shop-fnb-002'), false);
    assert.equal(tracker.canStartForShop('shop-fnb-002'), null);
  });

  test('14.5 KitchenTicketCard renders order code, table/takeaway, age, overdue alert, item options/notes, and gates touch actions by canFulfill', () => {
    const createdAt = '2026-10-22T08:30:00.000Z';
    const ticket = baseOrder({
      id: 'ord-card-1',
      order_code: '#KDS88',
      table_label: 'Bàn 12',
      customer_note: 'Khách dị ứng đậu phộng',
      status: 'new',
      created_at: createdAt,
    });

    assert.equal(
      formatKitchenLineOptionLabel(ticket.items[0].selected_choices[0], 'vi'),
      'Thêm hành'
    );
    assert.equal(
      formatKitchenLineOptionLabel(ticket.items[0].selected_choices[0], 'en'),
      'Extra scallions'
    );

    const ssrScript = `
      import React from 'react';
      import { renderToStaticMarkup } from 'react-dom/server';
      import { KitchenTicketCard } from './src/components/dashboard/KitchenTicketCard.tsx';
      const ticket = ${JSON.stringify(ticket)};
      const nowMs = Date.parse('2026-10-22T08:50:00.000Z');
      const htmlWithFulfill = renderToStaticMarkup(
        React.createElement(KitchenTicketCard, {
          order: ticket,
          locale: 'vi',
          nowMs,
          canFulfill: true,
          isUpdating: false,
          onAdvanceStatus: () => {},
        })
      );
      const htmlReadOnlyEn = renderToStaticMarkup(
        React.createElement(KitchenTicketCard, {
          order: { ...ticket, table_label: 'Mang đi', status: 'preparing' },
          locale: 'en',
          nowMs,
          canFulfill: false,
          isUpdating: false,
          onAdvanceStatus: () => {},
        })
      );
      console.log(JSON.stringify({ htmlWithFulfill, htmlReadOnlyEn }));
    `;

    const rawOut = execFileSync(
      process.execPath,
      [
        '--experimental-strip-types',
        '--import',
        './tests/register-ts.mjs',
        '--import',
        './tests/tsx-review-loader.mjs',
        '--input-type=module',
        '-e',
        ssrScript,
      ],
      { cwd: process.cwd(), encoding: 'utf8', timeout: 30000 }
    );
    const { htmlWithFulfill, htmlReadOnlyEn } = JSON.parse(rawOut.trim()) as {
      htmlWithFulfill: string;
      htmlReadOnlyEn: string;
    };

    assert.ok(htmlWithFulfill.includes('#KDS88'), 'Must render order code');
    assert.ok(htmlWithFulfill.includes('Bàn 12'), 'Must render table label');
    assert.ok(htmlWithFulfill.includes('20 phút'), 'Must render elapsed age');
    assert.ok(
      htmlWithFulfill.includes('Từ 15 phút (≥ 15p)'),
      'Must render inclusive >= 15m overdue indicator'
    );
    assert.ok(
      htmlWithFulfill.includes('Phở bò tái nạm') &&
        htmlWithFulfill.includes('x2'),
      'Must render item name and quantity'
    );
    assert.ok(
      htmlWithFulfill.includes('Thêm hành') &&
        htmlWithFulfill.includes('Ít cay'),
      'Must render selected options and quick tags'
    );
    assert.ok(
      htmlWithFulfill.includes('Nước béo riêng'),
      'Must render line custom_note'
    );
    assert.ok(
      htmlWithFulfill.includes('Khách dị ứng đậu phộng'),
      'Must render order customer_note'
    );
    assert.ok(
      htmlWithFulfill.includes('Bắt đầu làm'),
      'Must render start-cooking action when canFulfill is true'
    );
    assert.ok(
      !htmlWithFulfill.includes('Đã thanh toán'),
      'Must not conflate KDS fulfillment card with payment actions'
    );

    assert.ok(
      htmlReadOnlyEn.includes('Takeaway'),
      'Must localize takeaway label in English'
    );
    assert.ok(
      htmlReadOnlyEn.includes('≥ 15m threshold'),
      'Must render inclusive >= 15m threshold label in English'
    );
    assert.ok(
      htmlReadOnlyEn.includes('Rare &amp; Flank Beef Pho'),
      'Must render localized English item name when available'
    );
    assert.ok(
      htmlReadOnlyEn.includes('Extra scallions'),
      'Must render localized English option label'
    );
    assert.ok(
      htmlReadOnlyEn.includes(
        'View only — requires orders.fulfill permission to mark done'
      ),
      'Must show view-only notice and hide action button when canFulfill is false'
    );
    assert.ok(
      !htmlReadOnlyEn.includes('Done (Complete)'),
      'Must not render fulfillment action button when canFulfill is false'
    );
  });

  test('14.6 Server PATCH /api/orders enforces orders.fulfill on KDS transitions and preserves unpaid payment_status', async () => {
    const viewOnlyCashierId = 'user-kds-cashier-no-fulfill';
    const kitchenStaffId = 'user-kds-staff-fulfill';

    try {
      // Upsert a cashier without orders.fulfill and a kitchen staff with orders.fulfill
      await dbUpsertShopMembership({
        shop_id: 'shop-fnb-001',
        user_id: viewOnlyCashierId,
        role: 'cashier',
        permissions: ['orders.view', 'payment.collect'],
        is_active: true,
      });
      await dbUpsertShopMembership({
        shop_id: 'shop-fnb-001',
        user_id: kitchenStaffId,
        role: 'staff',
        permissions: ['orders.view', 'orders.fulfill'],
        is_active: true,
      });

      const created = await dbCreateOrder({
        shop_id: 'shop-fnb-001',
        table_label: 'Bàn KDS 05',
        customer_note: 'Làm nhanh giúp khách',
        items: [
          {
            item_id: SEED_ITEMS[0].id,
            name_vi: SEED_ITEMS[0].name_i18n.vi || 'Món thử KDS',
            quantity: 1,
            unit_price: SEED_ITEMS[0].price,
            extra_price: 0,
            selected_choices: getDefaultFnbSizeChoice(),
          },
        ],
      });
      assert.equal(created.status, 'new');
      assert.equal(created.payment_status, 'unpaid');

      const cashierToken = issueSessionToken({
        id: viewOnlyCashierId,
        email: 'cashier-kds@example.com',
        role: 'owner',
      });
      const staffToken = issueSessionToken({
        id: kitchenStaffId,
        email: 'kitchen-staff@example.com',
        role: 'owner',
      });

      const startPayload = buildKitchenFulfillPatchPayload({
        shopId: 'shop-fnb-001',
        orderId: created.id,
        currentStatus: created.status,
      });
      assert.ok(startPayload);

      // 1. Cashier without orders.fulfill is rejected by PATCH /api/orders with 403
      const forbiddenRes = await ordersPatch(
        new Request('http://localhost:3000/api/orders', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cashierToken}`,
          },
          body: JSON.stringify(startPayload),
        })
      );
      assert.equal(
        forbiddenRes.status,
        403,
        'Member without orders.fulfill must be rejected with 403 on KDS status transition'
      );
      const forbiddenBody = await forbiddenRes.json();
      assert.equal(forbiddenBody.code, 'INSUFFICIENT_SHOP_PERMISSION');

      // 2. Staff with orders.fulfill transitions new -> preparing; payment_status stays unpaid
      const prepRes = await ordersPatch(
        new Request('http://localhost:3000/api/orders', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${staffToken}`,
          },
          body: JSON.stringify(startPayload),
        })
      );
      assert.equal(prepRes.status, 200);
      const prepBody = await prepRes.json();
      assert.equal(prepBody.order.status, 'preparing');
      assert.equal(prepBody.order.payment_status, 'unpaid');
      assert.equal(prepBody.order.paid_at, undefined);

      // 3. Staff with orders.fulfill transitions preparing -> completed; payment_status STILL stays unpaid
      const completePayload = buildKitchenFulfillPatchPayload({
        shopId: 'shop-fnb-001',
        orderId: created.id,
        currentStatus: prepBody.order.status,
      });
      assert.ok(completePayload);

      const doneRes = await ordersPatch(
        new Request('http://localhost:3000/api/orders', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${staffToken}`,
          },
          body: JSON.stringify(completePayload),
        })
      );
      assert.equal(doneRes.status, 200);
      const doneBody = await doneRes.json();
      assert.equal(doneBody.order.status, 'completed');
      assert.equal(
        doneBody.order.payment_status,
        'unpaid',
        'Completing service in KDS must never mark an order paid'
      );
      assert.equal(doneBody.order.paid_at, undefined);

      // 4. Completed order is excluded from KDS active queue but remains in shop order history
      const persistedOrder = await dbGetOrderById(created.id);
      assert.ok(
        persistedOrder,
        'Completed order must remain preserved in order history outside KDS'
      );
      assert.equal(persistedOrder?.status, 'completed');
      assert.equal(
        isActiveKitchenOrder(persistedOrder, 'shop-fnb-001'),
        false,
        'Completed order must no longer appear in KDS active queue'
      );

      // 5. Scoped GET /api/orders?shopId=shop-fnb-001&view=kds excludes the completed order and omits stats/catalog
      assert.equal(
        buildKitchenOrdersUrl('shop-fnb-001'),
        '/api/orders?shopId=shop-fnb-001&view=kds'
      );
      const kdsGetRes = await ordersGet(
        new Request(
          `http://localhost:3000${buildKitchenOrdersUrl('shop-fnb-001')}`,
          {
            method: 'GET',
            headers: { Authorization: `Bearer ${staffToken}` },
          }
        )
      );
      assert.equal(kdsGetRes.status, 200);
      const kdsGetBody = await kdsGetRes.json();
      assert.equal(
        kdsGetBody.orders.some((o: { id: string }) => o.id === created.id),
        false,
        'GET /api/orders?view=kds must exclude completed orders'
      );
      assert.equal(
        kdsGetBody.orders.every(
          (o: { shop_id: string; status: string }) =>
            o.shop_id === 'shop-fnb-001' &&
            (o.status === 'new' || o.status === 'preparing')
        ),
        true,
        'GET /api/orders?view=kds must return only active orders for the requested shop'
      );
      assert.equal('stats' in kdsGetBody, false);
      assert.equal('serviceRequests' in kdsGetBody, false);
    } finally {
      await dbDeleteShopMembership('shop-fnb-001', viewOnlyCashierId);
      await dbDeleteShopMembership('shop-fnb-001', kitchenStaffId);
    }
  });
});

// ============================================================================
// SUITE 24: SEPAY VIETQR ORDER RECONCILIATION HELPERS
// ============================================================================
describe('Suite 24: SePay VietQR order reconciliation helpers', () => {
  test('24.1 verifySePayWebhookSignature verifies HMAC-SHA256 over exact {timestamp}.{raw_body} bytes', async () => {
    const { signSePayWebhookPayload, verifySePayWebhookSignature } =
      await import('@/lib/sepay-reconciliation');

    const rawBody =
      '{"id":92704,"accountNumber":"0123499999","content":"QLAOK ORD-7788","transferType":"in","transferAmount":120000}';
    const timestamp = '1761123456';
    const secret = 'sepay_unit_test_hmac_secret_2026';
    // Replay protection checks the timestamp against the wall clock, so pin it.
    const nowMs = Number(timestamp) * 1000;

    const validSig = signSePayWebhookPayload(rawBody, timestamp, secret);
    assert.match(validSig, /^sha256=[0-9a-f]{64}$/);

    const okResult = verifySePayWebhookSignature({
      rawBody: Buffer.from(rawBody, 'utf8'),
      signatureHeader: validSig,
      timestampHeader: timestamp,
      secret,
      nowMs,
    });
    assert.equal(okResult.valid, true);

    // 1-byte difference in raw body fails signature check even if JSON is semantically identical
    const whitespaceChanged =
      '{"id": 92704,"accountNumber":"0123499999","content":"QLAOK ORD-7788","transferType":"in","transferAmount":120000}';
    const tamperedResult = verifySePayWebhookSignature({
      rawBody: Buffer.from(whitespaceChanged, 'utf8'),
      signatureHeader: validSig,
      timestampHeader: timestamp,
      secret,
      nowMs,
    });
    assert.equal(tamperedResult.valid, false);
    if (!tamperedResult.valid) {
      assert.equal(tamperedResult.code, 'INVALID_WEBHOOK_SIGNATURE');
    }

    // Replay window: a correctly signed payload older than the tolerance is rejected
    const replayedResult = verifySePayWebhookSignature({
      rawBody: Buffer.from(rawBody, 'utf8'),
      signatureHeader: validSig,
      timestampHeader: timestamp,
      secret,
      nowMs: nowMs + 6 * 60 * 1000,
    });
    assert.equal(replayedResult.valid, false);
    if (!replayedResult.valid) {
      assert.equal(replayedResult.code, 'WEBHOOK_TIMESTAMP_OUT_OF_WINDOW');
    }

    // Millisecond timestamps are accepted and hashed as-is
    const msTimestamp = `${nowMs}`;
    const msSignature = signSePayWebhookPayload(rawBody, msTimestamp, secret);
    const msResult = verifySePayWebhookSignature({
      rawBody: Buffer.from(rawBody, 'utf8'),
      signatureHeader: msSignature,
      timestampHeader: msTimestamp,
      secret,
      nowMs,
    });
    assert.equal(msResult.valid, true);
  });

  test('24.2 correlateSePayOrderFromTransfer requires configured transfer prefix and exact single order_code match', async () => {
    const { correlateSePayOrderFromTransfer } = await import(
      '@/lib/sepay-reconciliation'
    );

    const mockOrderA = {
      id: 'ord-unit-a',
      shop_id: 'shop-fnb-001',
      order_code: 'ORD-5050',
      table_label: 'Bàn 1',
      status: 'new' as const,
      payment_status: 'unpaid' as const,
      payment_method: 'vietqr' as const,
      source: 'qr_table' as const,
      visitor_lang: 'vi' as const,
      items: [],
      subtotal_amount: 95000,
      discount_amount: 0,
      total_amount: 95000,
      created_at: '2026-10-22T10:00:00Z',
      updated_at: '2026-10-22T10:00:00Z',
    };

    // Compact bank content where space between prefix and order_code is stripped by bank
    const compactMatch = correlateSePayOrderFromTransfer({
      transferPrefix: 'QLAOK',
      content: 'MBVCB.12345.QLAOKORD5050.CT tu KHACH',
      code: null,
      shopOrders: [mockOrderA],
    });
    assert.equal(compactMatch.status, 'matched');
    if (compactMatch.status === 'matched') {
      assert.equal(compactMatch.order.id, 'ord-unit-a');
      assert.equal(compactMatch.extractedOrderCode, 'ORD-5050');
    }

    // Missing prefix is rejected even if ORD-5050 appears
    const missingPrefix = correlateSePayOrderFromTransfer({
      transferPrefix: 'QLAOK',
      content: 'THANH TOAN ORD-5050',
      code: null,
      shopOrders: [mockOrderA],
    });
    assert.equal(missingPrefix.status, 'rejected');
    if (missingPrefix.status === 'rejected') {
      assert.equal(missingPrefix.reasonCode, 'ORDER_CODE_MISSING');
    }

    // Mentioning two distinct order codes is rejected as ambiguous
    const ambiguous = correlateSePayOrderFromTransfer({
      transferPrefix: 'QLAOK',
      content: 'QLAOK ORD-5050 ORD-6060',
      code: null,
      shopOrders: [mockOrderA],
    });
    assert.equal(ambiguous.status, 'rejected');
    if (ambiguous.status === 'rejected') {
      assert.equal(ambiguous.reasonCode, 'AMBIGUOUS_ORDER_CODE');
    }
  });
});

// ============================================================================
// SUITE 25: CATALOG OWNER QUOTA & DBUPSERTITEM PLAN LIMITS
// ============================================================================
describe('Suite 25: Catalog owner quota and dbUpsertItem plan limits', () => {
  interface MockDbUpsertItemOptions {
    shops?: Record<string, { id?: string; owner_id?: string | null } | null>;
    profiles?: Record<string, { id?: string; plan?: string } | null>;
    categories?: Record<string, { id?: string; shop_id: string } | null>;
    items?: Record<
      string,
      Partial<CatalogItem> & { id: string; shop_id: string; category_id?: string }
    >;
    itemCounts?: Record<string, number>;
    recordedItemUpdates?: Array<{ id: string; patch: Record<string, unknown> }>;
    errors?: {
      shop?: { message: string };
      profile?: { message: string };
      category?: { message: string };
      itemLookup?: { message: string };
      itemCount?: { message: string };
      itemInsert?: { message: string };
      itemUpdate?: { message: string };
    };
  }

  function createMockSupabaseForUpsertItem(opts: MockDbUpsertItemOptions) {
    const itemsStore: Record<
      string,
      Partial<CatalogItem> & { id: string; shop_id: string }
    > = {
      ...(opts.items || {}),
    };

    return {
      from(table: string) {
        if (table === 'shops') {
          return {
            select(_cols?: string) {
              return {
                limit: async () => ({
                  data: [{ id: 'shop-init' }],
                  error: null,
                }),
                eq(col: string, val: string) {
                  return {
                    maybeSingle: async () => {
                      if (opts.errors?.shop) {
                        return { data: null, error: opts.errors.shop };
                      }
                      if (col === 'id') {
                        const shop = opts.shops?.[val];
                        if (shop === undefined || shop === null) {
                          return { data: null, error: null };
                        }
                        return { data: shop, error: null };
                      }
                      return { data: null, error: null };
                    },
                  };
                },
              };
            },
          };
        }
        if (table === 'profiles') {
          return {
            select(_cols?: string) {
              return {
                limit: async () => ({
                  data: [{ id: 'unrelated-first-profile', plan: 'premium' }],
                  error: null,
                }),
                eq(col: string, val: string) {
                  return {
                    maybeSingle: async () => {
                      if (opts.errors?.profile) {
                        return { data: null, error: opts.errors.profile };
                      }
                      if (col === 'id') {
                        const profile = opts.profiles?.[val];
                        if (profile === undefined || profile === null) {
                          return { data: null, error: null };
                        }
                        return { data: profile, error: null };
                      }
                      return { data: null, error: null };
                    },
                  };
                },
              };
            },
          };
        }
        if (table === 'categories') {
          return {
            select(_cols?: string) {
              return {
                eq(col: string, val: string) {
                  return {
                    maybeSingle: async () => {
                      if (opts.errors?.category) {
                        return { data: null, error: opts.errors.category };
                      }
                      if (col === 'id') {
                        const cat = opts.categories?.[val];
                        if (cat === undefined || cat === null) {
                          return { data: null, error: null };
                        }
                        return { data: cat, error: null };
                      }
                      return { data: null, error: null };
                    },
                  };
                },
              };
            },
          };
        }
        if (table === 'items') {
          return {
            select(
              cols?: string,
              selectOpts?: { count?: string; head?: boolean }
            ) {
              return {
                eq(col: string, val: string) {
                  if (selectOpts?.head) {
                    if (opts.errors?.itemCount) {
                      return Promise.resolve({
                        count: null,
                        data: null,
                        error: opts.errors.itemCount,
                      });
                    }
                    const count =
                      col === 'shop_id' && opts.itemCounts?.[val] !== undefined
                        ? opts.itemCounts[val]
                        : Object.values(itemsStore).filter(
                            (i) => i.shop_id === val
                          ).length;
                    return Promise.resolve({ count, data: null, error: null });
                  }
                  return {
                    maybeSingle: async () => {
                      if (opts.errors?.itemLookup) {
                        return { data: null, error: opts.errors.itemLookup };
                      }
                      if (col === 'id') {
                        const item = itemsStore[val];
                        if (!item) return { data: null, error: null };
                        const selectedCols = cols
                          ? cols
                              .split(',')
                              .map((c) => c.trim())
                              .filter(Boolean)
                          : ['*'];
                        if (
                          selectedCols.length > 0 &&
                          !selectedCols.includes('*')
                        ) {
                          const projected: Record<string, unknown> = {};
                          for (const key of selectedCols) {
                            if (key in item) {
                              projected[key] = item[key as keyof typeof item];
                            }
                          }
                          return { data: projected, error: null };
                        }
                        return { data: { ...item }, error: null };
                      }
                      return { data: null, error: null };
                    },
                  };
                },
              };
            },
            update(patch: Partial<CatalogItem>) {
              return {
                eq(col: string, val: string) {
                  let appliedResult: Promise<{
                    data:
                      | (Partial<CatalogItem> & { id: string; shop_id: string })
                      | null;
                    error: { message: string } | null;
                  }> | null = null;
                  const runUpdate = async () => {
                    if (opts.errors?.itemUpdate) {
                      return { data: null, error: opts.errors.itemUpdate };
                    }
                    if (col === 'id') {
                      const existing = itemsStore[val];
                      if (!existing) {
                        return {
                          data: null,
                          error: { message: 'Item not found' },
                        };
                      }
                      opts.recordedItemUpdates?.push({
                        id: val,
                        patch: { ...(patch as Record<string, unknown>) },
                      });
                      const definedPatch = Object.fromEntries(
                        Object.entries(patch).filter(([, v]) => v !== undefined)
                      );
                      const updated = { ...existing, ...definedPatch };
                      itemsStore[val] = updated;
                      return { data: updated, error: null };
                    }
                    return {
                      data: null,
                      error: { message: 'Item not found' },
                    };
                  };
                  const ensureUpdate = () => {
                    if (!appliedResult) {
                      appliedResult = runUpdate();
                    }
                    return appliedResult;
                  };
                  return {
                    then<TResult1 = unknown, TResult2 = never>(
                      onfulfilled?:
                        | ((value: {
                            data:
                              | (Partial<CatalogItem> & {
                                  id: string;
                                  shop_id: string;
                                })
                              | null;
                            error: { message: string } | null;
                          }) => TResult1 | PromiseLike<TResult1>)
                        | null,
                      onrejected?:
                        | ((
                            reason: unknown
                          ) => TResult2 | PromiseLike<TResult2>)
                        | null
                    ) {
                      return ensureUpdate().then(onfulfilled, onrejected);
                    },
                    select() {
                      return {
                        single: () => ensureUpdate(),
                      };
                    },
                  };
                },
              };
            },
            insert(payload: CatalogItem) {
              return {
                select() {
                  return {
                    single: async () => {
                      if (opts.errors?.itemInsert) {
                        return { data: null, error: opts.errors.itemInsert };
                      }
                      itemsStore[payload.id] = payload;
                      return { data: payload, error: null };
                    },
                  };
                },
              };
            },
          };
        }
        throw new Error(`Unexpected table in test mock: ${table}`);
      },
    };
  }

  test('25.1 an owner on Free or Basic at cap is rejected even when an unrelated profile is Premium', async () => {
    // 1. Free plan at cap
    const freeCap = PLAN_CONFIGS.free.maxItems;
    const mockFreeDb = createMockSupabaseForUpsertItem({
      shops: {
        'shop-free-1': { id: 'shop-free-1', owner_id: 'owner-free-1' },
      },
      profiles: {
        'owner-free-1': { id: 'owner-free-1', plan: 'free' },
        'unrelated-premium-user': { id: 'unrelated-premium-user', plan: 'premium' },
      },
      categories: {
        'cat-free-1': { id: 'cat-free-1', shop_id: 'shop-free-1' },
      },
      itemCounts: {
        'shop-free-1': freeCap,
      },
    });

    try {
      setSupabaseDbClientForTests(mockFreeDb);
      await assert.rejects(
        async () => {
          await dbUpsertItem({
            shop_id: 'shop-free-1',
            category_id: 'cat-free-1',
            name_i18n: { vi: 'Món thứ 6' },
            price: 25000,
          });
        },
        (err: Error) => {
          assert.match(err.message, /PLAN_LIMIT_REACHED/);
          assert.match(err.message, new RegExp(String(freeCap)));
          return true;
        }
      );
    } finally {
      setSupabaseDbClientForTests(null);
    }

    // 2. Basic plan at cap
    const basicCap = PLAN_CONFIGS.basic.maxItems;
    const mockBasicDb = createMockSupabaseForUpsertItem({
      shops: {
        'shop-basic-1': { id: 'shop-basic-1', owner_id: 'owner-basic-1' },
      },
      profiles: {
        'owner-basic-1': { id: 'owner-basic-1', plan: 'basic' },
        'unrelated-premium-user': { id: 'unrelated-premium-user', plan: 'premium' },
      },
      categories: {
        'cat-basic-1': { id: 'cat-basic-1', shop_id: 'shop-basic-1' },
      },
      itemCounts: {
        'shop-basic-1': basicCap,
      },
    });

    try {
      setSupabaseDbClientForTests(mockBasicDb);
      await assert.rejects(
        async () => {
          await dbUpsertItem({
            shop_id: 'shop-basic-1',
            category_id: 'cat-basic-1',
            name_i18n: { vi: 'Món thứ 26' },
            price: 35000,
          });
        },
        (err: Error) => {
          assert.match(err.message, /PLAN_LIMIT_REACHED/);
          assert.match(err.message, new RegExp(String(basicCap)));
          return true;
        }
      );
    } finally {
      setSupabaseDbClientForTests(null);
    }
  });

  test('25.2 a Premium owner can create items above the Basic cap', async () => {
    const basicCap = PLAN_CONFIGS.basic.maxItems;
    const mockPremiumDb = createMockSupabaseForUpsertItem({
      shops: {
        'shop-prem-1': { id: 'shop-prem-1', owner_id: 'owner-prem-1' },
      },
      profiles: {
        'owner-prem-1': { id: 'owner-prem-1', plan: 'premium' },
        'unrelated-free-user': { id: 'unrelated-free-user', plan: 'free' },
      },
      categories: {
        'cat-prem-1': { id: 'cat-prem-1', shop_id: 'shop-prem-1' },
      },
      itemCounts: {
        'shop-prem-1': basicCap + 5,
      },
    });

    try {
      setSupabaseDbClientForTests(mockPremiumDb);
      const created = await dbUpsertItem({
        shop_id: 'shop-prem-1',
        category_id: 'cat-prem-1',
        name_i18n: { vi: 'Món Premium trên mức Basic' },
        price: 89000,
      });

      assert.ok(created.id);
      assert.equal(created.shop_id, 'shop-prem-1');
      assert.equal(created.category_id, 'cat-prem-1');
      assert.equal(created.name_i18n.vi, 'Món Premium trên mức Basic');
      assert.equal(created.price, 89000);
    } finally {
      setSupabaseDbClientForTests(null);
    }
  });

  test('25.3 updating an existing item at cap stays allowed', async () => {
    const freeCap = PLAN_CONFIGS.free.maxItems;
    const mockCappedDb = createMockSupabaseForUpsertItem({
      shops: {
        'shop-cap-1': { id: 'shop-cap-1', owner_id: 'owner-cap-1' },
      },
      profiles: {
        'owner-cap-1': { id: 'owner-cap-1', plan: 'free' },
      },
      categories: {
        'cat-cap-1': { id: 'cat-cap-1', shop_id: 'shop-cap-1' },
      },
      items: {
        'item-existing-cap': {
          id: 'item-existing-cap',
          shop_id: 'shop-cap-1',
          category_id: 'cat-cap-1',
          name_i18n: { vi: 'Tên món cũ' },
          price: 20000,
        },
      },
      itemCounts: {
        'shop-cap-1': freeCap,
      },
    });

    try {
      setSupabaseDbClientForTests(mockCappedDb);
      const updated = await dbUpsertItem({
        id: 'item-existing-cap',
        shop_id: 'shop-cap-1',
        category_id: 'cat-cap-1',
        name_i18n: { vi: 'Tên món đã cập nhật' },
        price: 32000,
      });

      assert.equal(updated.id, 'item-existing-cap');
      assert.equal(updated.name_i18n.vi, 'Tên món đã cập nhật');
      assert.equal(updated.price, 32000);
    } finally {
      setSupabaseDbClientForTests(null);
    }
  });

  test('25.4 missing shop and missing owner profile fail closed', async () => {
    // 1. Missing shop entirely
    const mockMissingShopDb = createMockSupabaseForUpsertItem({
      shops: {},
      categories: {
        'cat-orphan': { id: 'cat-orphan', shop_id: 'shop-missing' },
      },
    });

    try {
      setSupabaseDbClientForTests(mockMissingShopDb);
      await assert.rejects(
        async () => {
          await dbUpsertItem({
            shop_id: 'shop-missing',
            category_id: 'cat-orphan',
            name_i18n: { vi: 'Món mới' },
          });
        },
        /SHOP_NOT_FOUND/
      );
    } finally {
      setSupabaseDbClientForTests(null);
    }

    // 2. Shop exists but has null/empty owner_id
    const mockShopWithoutOwnerDb = createMockSupabaseForUpsertItem({
      shops: {
        'shop-no-owner': { id: 'shop-no-owner', owner_id: null },
      },
      categories: {
        'cat-1': { id: 'cat-1', shop_id: 'shop-no-owner' },
      },
    });

    try {
      setSupabaseDbClientForTests(mockShopWithoutOwnerDb);
      await assert.rejects(
        async () => {
          await dbUpsertItem({
            shop_id: 'shop-no-owner',
            category_id: 'cat-1',
            name_i18n: { vi: 'Món mới' },
          });
        },
        /OWNER_PROFILE_NOT_FOUND/
      );
    } finally {
      setSupabaseDbClientForTests(null);
    }

    // 3. Shop has owner_id but profile does not exist
    const mockMissingProfileDb = createMockSupabaseForUpsertItem({
      shops: {
        'shop-with-ghost-owner': {
          id: 'shop-with-ghost-owner',
          owner_id: 'owner-ghost',
        },
      },
      profiles: {},
      categories: {
        'cat-1': { id: 'cat-1', shop_id: 'shop-with-ghost-owner' },
      },
    });

    try {
      setSupabaseDbClientForTests(mockMissingProfileDb);
      await assert.rejects(
        async () => {
          await dbUpsertItem({
            shop_id: 'shop-with-ghost-owner',
            category_id: 'cat-1',
            name_i18n: { vi: 'Món mới' },
          });
        },
        /OWNER_PROFILE_NOT_FOUND/
      );
    } finally {
      setSupabaseDbClientForTests(null);
    }
  });

  test('25.5 database lookup errors fail closed (shop, profile, item count, category, item lookup)', async () => {
    // 1. Shop lookup error fails closed
    const mockShopErrorDb = createMockSupabaseForUpsertItem({
      categories: {
        'cat-1': { id: 'cat-1', shop_id: 'shop-err' },
      },
      errors: {
        shop: { message: 'SHOPS_QUERY_FAILED' },
      },
    });

    try {
      setSupabaseDbClientForTests(mockShopErrorDb);
      await assert.rejects(
        async () => {
          await dbUpsertItem({
            shop_id: 'shop-err',
            category_id: 'cat-1',
            name_i18n: { vi: 'Món mới' },
          });
        },
        /SHOPS_QUERY_FAILED/
      );
    } finally {
      setSupabaseDbClientForTests(null);
    }

    // 2. Profile lookup error fails closed
    const mockProfileErrorDb = createMockSupabaseForUpsertItem({
      shops: {
        'shop-err': { id: 'shop-err', owner_id: 'owner-err' },
      },
      categories: {
        'cat-1': { id: 'cat-1', shop_id: 'shop-err' },
      },
      errors: {
        profile: { message: 'PROFILES_QUERY_FAILED' },
      },
    });

    try {
      setSupabaseDbClientForTests(mockProfileErrorDb);
      await assert.rejects(
        async () => {
          await dbUpsertItem({
            shop_id: 'shop-err',
            category_id: 'cat-1',
            name_i18n: { vi: 'Món mới' },
          });
        },
        /PROFILES_QUERY_FAILED/
      );
    } finally {
      setSupabaseDbClientForTests(null);
    }

    // 3. Item count query error fails closed
    const mockCountErrorDb = createMockSupabaseForUpsertItem({
      shops: {
        'shop-err': { id: 'shop-err', owner_id: 'owner-err' },
      },
      profiles: {
        'owner-err': { id: 'owner-err', plan: 'premium' },
      },
      categories: {
        'cat-1': { id: 'cat-1', shop_id: 'shop-err' },
      },
      errors: {
        itemCount: { message: 'ITEMS_COUNT_FAILED' },
      },
    });

    try {
      setSupabaseDbClientForTests(mockCountErrorDb);
      await assert.rejects(
        async () => {
          await dbUpsertItem({
            shop_id: 'shop-err',
            category_id: 'cat-1',
            name_i18n: { vi: 'Món mới' },
          });
        },
        /ITEMS_COUNT_FAILED/
      );
    } finally {
      setSupabaseDbClientForTests(null);
    }

    // 4. Category lookup error fails closed
    const mockCatErrorDb = createMockSupabaseForUpsertItem({
      errors: {
        category: { message: 'CATEGORY_QUERY_FAILED' },
      },
    });

    try {
      setSupabaseDbClientForTests(mockCatErrorDb);
      await assert.rejects(
        async () => {
          await dbUpsertItem({
            shop_id: 'shop-err',
            category_id: 'cat-1',
            name_i18n: { vi: 'Món mới' },
          });
        },
        /CATEGORY_QUERY_FAILED/
      );
    } finally {
      setSupabaseDbClientForTests(null);
    }

    // 5. Existing item lookup error fails closed
    const mockItemLookupErrorDb = createMockSupabaseForUpsertItem({
      categories: {
        'cat-1': { id: 'cat-1', shop_id: 'shop-err' },
      },
      errors: {
        itemLookup: { message: 'ITEM_LOOKUP_FAILED' },
      },
    });

    try {
      setSupabaseDbClientForTests(mockItemLookupErrorDb);
      await assert.rejects(
        async () => {
          await dbUpsertItem({
            id: 'item-existing-test',
            shop_id: 'shop-err',
            category_id: 'cat-1',
            name_i18n: { vi: 'Món cập nhật' },
          });
        },
        /ITEM_LOOKUP_FAILED/
      );
    } finally {
      setSupabaseDbClientForTests(null);
    }
  });

  test('25.6 owner profile with missing or invalid plan falls back to free cap and rejects creation at cap', async () => {
    const freeCap = PLAN_CONFIGS.free.maxItems;

    // 1. Invalid plan string falls back to Free cap even though legacy limit profile is Premium
    const mockInvalidPlanDb = createMockSupabaseForUpsertItem({
      shops: {
        'shop-invalid-plan': { id: 'shop-invalid-plan', owner_id: 'owner-invalid-plan' },
      },
      profiles: {
        'owner-invalid-plan': { id: 'owner-invalid-plan', plan: 'enterprise_invalid' },
      },
      categories: {
        'cat-invalid': { id: 'cat-invalid', shop_id: 'shop-invalid-plan' },
      },
      itemCounts: {
        'shop-invalid-plan': freeCap,
      },
    });

    try {
      setSupabaseDbClientForTests(mockInvalidPlanDb);
      await assert.rejects(
        async () => {
          await dbUpsertItem({
            shop_id: 'shop-invalid-plan',
            category_id: 'cat-invalid',
            name_i18n: { vi: 'Món thứ 6 với plan không hợp lệ' },
            price: 25000,
          });
        },
        (err: Error) => {
          assert.match(err.message, /PLAN_LIMIT_REACHED/);
          assert.match(err.message, new RegExp(String(freeCap)));
          return true;
        }
      );
    } finally {
      setSupabaseDbClientForTests(null);
    }

    // 2. Missing/undefined plan falls back to Free cap even though legacy limit profile is Premium
    const mockMissingPlanDb = createMockSupabaseForUpsertItem({
      shops: {
        'shop-missing-plan': { id: 'shop-missing-plan', owner_id: 'owner-missing-plan' },
      },
      profiles: {
        'owner-missing-plan': { id: 'owner-missing-plan' },
      },
      categories: {
        'cat-missing': { id: 'cat-missing', shop_id: 'shop-missing-plan' },
      },
      itemCounts: {
        'shop-missing-plan': freeCap,
      },
    });

    try {
      setSupabaseDbClientForTests(mockMissingPlanDb);
      await assert.rejects(
        async () => {
          await dbUpsertItem({
            shop_id: 'shop-missing-plan',
            category_id: 'cat-missing',
            name_i18n: { vi: 'Món thứ 6 khi thiếu plan' },
            price: 25000,
          });
        },
        (err: Error) => {
          assert.match(err.message, /PLAN_LIMIT_REACHED/);
          assert.match(err.message, new RegExp(String(freeCap)));
          return true;
        }
      );
    } finally {
      setSupabaseDbClientForTests(null);
    }
  });

  test('25.7 dbUpsertItem enforces integer VND price boundaries [0, 1_000_000_000] and preserves omitted update prices', async () => {
    const mockDb = createMockSupabaseForUpsertItem({
      shops: {
        'shop-price-1': { id: 'shop-price-1', owner_id: 'owner-price-1' },
      },
      profiles: {
        'owner-price-1': { id: 'owner-price-1', plan: 'premium' },
      },
      categories: {
        'cat-price-1': { id: 'cat-price-1', shop_id: 'shop-price-1' },
      },
      items: {
        'item-existing-price': {
          id: 'item-existing-price',
          shop_id: 'shop-price-1',
          category_id: 'cat-price-1',
          name_i18n: { vi: 'Món hiện có' },
          price: 45000,
          is_available: true,
        },
      },
      itemCounts: {
        'shop-price-1': 1,
      },
    });

    try {
      setSupabaseDbClientForTests(mockDb);

      for (const badPrice of [-1, -500, 0.5, 1.5, 1_000_000_001, NaN, Infinity, -Infinity]) {
        await assert.rejects(
          async () => {
            await dbUpsertItem({
              id: 'item-existing-price',
              shop_id: 'shop-price-1',
              category_id: 'cat-price-1',
              price: badPrice,
            });
          },
          /INVALID_ITEM_PRICE/
        );
        await assert.rejects(
          async () => {
            await dbUpsertItem({
              shop_id: 'shop-price-1',
              category_id: 'cat-price-1',
              name_i18n: { vi: 'Món mới giá lỗi' },
              price: badPrice,
            });
          },
          /INVALID_ITEM_PRICE/
        );
      }

      // Omitted price on update preserves existing price (45000)
      const updatedNoPrice = await dbUpsertItem({
        id: 'item-existing-price',
        shop_id: 'shop-price-1',
        category_id: 'cat-price-1',
        is_available: false,
      });
      assert.equal(updatedNoPrice.price, 45000);
      assert.equal(updatedNoPrice.is_available, false);

      // Boundary 0 and 1,000,000,000 succeed
      const createdZero = await dbUpsertItem({
        id: 'item-created-0',
        shop_id: 'shop-price-1',
        category_id: 'cat-price-1',
        name_i18n: { vi: 'Món 0đ' },
        price: 0,
      });
      assert.equal(createdZero.price, 0);

      const createdMax = await dbUpsertItem({
        id: 'item-created-max',
        shop_id: 'shop-price-1',
        category_id: 'cat-price-1',
        name_i18n: { vi: 'Món 1 tỷ' },
        price: 1_000_000_000,
      });
      assert.equal(createdMax.price, 1_000_000_000);
    } finally {
      setSupabaseDbClientForTests(null);
    }
  });

  test('25.10 dbUpsertItem preserves zero-stock unavailable invariant when stock_quantity is omitted while allowing availability updates for positive and unlimited stock', async () => {
    const recordedItemUpdates: Array<{
      id: string;
      patch: Record<string, unknown>;
    }> = [];
    const mockDb = createMockSupabaseForUpsertItem({
      shops: {
        'shop-stock-1': { id: 'shop-stock-1', owner_id: 'owner-stock-1' },
      },
      profiles: {
        'owner-stock-1': { id: 'owner-stock-1', plan: 'premium' },
      },
      categories: {
        'cat-stock-1': { id: 'cat-stock-1', shop_id: 'shop-stock-1' },
      },
      items: {
        'item-zero-stock': {
          id: 'item-zero-stock',
          shop_id: 'shop-stock-1',
          category_id: 'cat-stock-1',
          name_i18n: { vi: 'Món hết hàng' },
          price: 40000,
          stock_quantity: 0,
          is_available: false,
        },
        'item-positive-stock': {
          id: 'item-positive-stock',
          shop_id: 'shop-stock-1',
          category_id: 'cat-stock-1',
          name_i18n: { vi: 'Món còn hàng' },
          price: 50000,
          stock_quantity: 7,
          is_available: false,
        },
        'item-unlimited-stock': {
          id: 'item-unlimited-stock',
          shop_id: 'shop-stock-1',
          category_id: 'cat-stock-1',
          name_i18n: { vi: 'Món không giới hạn' },
          price: 30000,
          stock_quantity: null,
          is_available: false,
        },
      },
      recordedItemUpdates,
    });

    try {
      setSupabaseDbClientForTests(mockDb);
      setMposDbClientForTests(mockDb, true);

      // 1. Reproduced zero-stock case: omitting stock_quantity with is_available: true must stay unavailable and not write stock metadata
      const zeroAttempt = await dbUpsertItem({
        id: 'item-zero-stock',
        shop_id: 'shop-stock-1',
        category_id: 'cat-stock-1',
        name_i18n: { vi: 'Món hết hàng (đổi tên)' },
        is_available: true,
      });
      assert.equal(zeroAttempt.stock_quantity, 0);
      assert.equal(
        zeroAttempt.is_available,
        false,
        'Existing item with stock_quantity === 0 must not become available when stock_quantity is omitted'
      );
      assert.equal(zeroAttempt.name_i18n.vi, 'Món hết hàng (đổi tên)');
      assert.equal(
        recordedItemUpdates.length,
        1,
        'Omitting stock_quantity must not trigger a separate setItemStockMetadata write'
      );
      assert.equal(recordedItemUpdates[0].id, 'item-zero-stock');
      assert.equal(recordedItemUpdates[0].patch.is_available, false);
      assert.equal(
        'stock_quantity' in recordedItemUpdates[0].patch,
        false,
        'Update patch must not write stock_quantity when omitted'
      );

      // 2. Positive stock case: omitting stock_quantity with is_available: true marks item available without writing stock metadata
      recordedItemUpdates.length = 0;
      const positiveAvailable = await dbUpsertItem({
        id: 'item-positive-stock',
        shop_id: 'shop-stock-1',
        category_id: 'cat-stock-1',
        is_available: true,
      });
      assert.equal(positiveAvailable.stock_quantity, 7);
      assert.equal(positiveAvailable.is_available, true);
      assert.equal(recordedItemUpdates.length, 1);
      assert.equal(recordedItemUpdates[0].patch.is_available, true);
      assert.equal('stock_quantity' in recordedItemUpdates[0].patch, false);

      // 3. Unlimited (null) stock case: omitting stock_quantity with is_available: true marks item available without writing stock metadata
      recordedItemUpdates.length = 0;
      const unlimitedAvailable = await dbUpsertItem({
        id: 'item-unlimited-stock',
        shop_id: 'shop-stock-1',
        category_id: 'cat-stock-1',
        is_available: true,
      });
      assert.equal(unlimitedAvailable.stock_quantity, null);
      assert.equal(unlimitedAvailable.is_available, true);
      assert.equal(recordedItemUpdates.length, 1);
      assert.equal(recordedItemUpdates[0].patch.is_available, true);
      assert.equal('stock_quantity' in recordedItemUpdates[0].patch, false);

      // 4. Explicit stock update behavior preserved: restocking zero-stock item to positive stock requires expected_stock_quantity CAS and allows availability
      recordedItemUpdates.length = 0;
      await assert.rejects(
        async () => {
          await dbUpsertItem({
            id: 'item-zero-stock',
            shop_id: 'shop-stock-1',
            category_id: 'cat-stock-1',
            stock_quantity: 5,
            is_available: true,
          });
        },
        /STOCK_CONFLICT/
      );
      assert.equal(
        recordedItemUpdates.length,
        0,
        'Missing expected_stock_quantity must reject before any item update'
      );

      const restocked = await dbUpsertItem({
        id: 'item-zero-stock',
        shop_id: 'shop-stock-1',
        category_id: 'cat-stock-1',
        stock_quantity: 5,
        expected_stock_quantity: 0,
        is_available: true,
      });
      assert.equal(restocked.stock_quantity, 5);
      assert.equal(restocked.is_available, true);
      assert.equal(
        recordedItemUpdates.length,
        1,
        'Explicit stock_quantity must update stock_quantity and availability in a single atomic item update'
      );
      assert.equal(recordedItemUpdates[0].patch.stock_quantity, 5);
      assert.equal(recordedItemUpdates[0].patch.is_available, true);
    } finally {
      setMposDbClientForTests(null);
      setSupabaseDbClientForTests(null);
    }
  });

  interface MockDbGetShopCatalogOptions {
    shops?: Record<
      string,
      {
        id: string;
        owner_id?: string | null;
        name?: string;
        is_published?: boolean;
      }
    >;
    profiles?: Record<string, { id?: string; plan?: unknown } | null>;
    firstProfile?: {
      id?: string;
      plan?: unknown;
      email?: string;
      phone?: string;
      full_name?: string;
    };
    categories?: Record<string, Category[]>;
    items?: Record<string, Partial<CatalogItem>[]>;
    recordedColumns?: { profiles?: string[] };
    errors?: {
      shop?: { message: string };
      ownerProfile?: { message: string };
      categories?: { message: string };
      items?: { message: string };
    };
  }

  function createMockSupabaseForGetShopCatalog(opts: MockDbGetShopCatalogOptions) {
    return {
      from(table: string) {
        if (table === 'shops') {
          let selectedCols: string | undefined;
          let filterShopId: string | undefined;
          const chain = {
            order(_col?: string, _opts?: { ascending: boolean }) {
              return chain;
            },
            eq(col: string, val: string) {
              if (col === 'id') filterShopId = val;
              return chain;
            },
            limit: async (count: number) => {
              if (opts.errors?.shop) {
                return { data: null, error: opts.errors.shop };
              }
              if (filterShopId) {
                const found = opts.shops?.[filterShopId];
                return { data: found ? [found] : [], error: null };
              }
              if (selectedCols?.trim() === 'id') {
                const all = Object.values(opts.shops || {});
                const probeRow = all[0] ? { id: all[0].id } : { id: 'disposable-seed-probe-shop' };
                return { data: [probeRow].slice(0, count), error: null };
              }
              const all = Object.values(opts.shops || {});
              return { data: all.slice(0, count), error: null };
            },
          };
          return {
            select(cols?: string) {
              selectedCols = cols;
              return chain;
            },
          };
        }

        if (table === 'categories') {
          let filterShopId: string | undefined;
          return {
            select(_cols?: string) {
              const chain = {
                eq(col: string, val: string) {
                  if (col === 'shop_id') filterShopId = val;
                  return chain;
                },
                order: async (_col?: string, _opts?: { ascending: boolean }) => {
                  if (opts.errors?.categories) {
                    return { data: null, error: opts.errors.categories };
                  }
                  const list = filterShopId ? (opts.categories?.[filterShopId] || []) : [];
                  return { data: list, error: null };
                },
              };
              return chain;
            },
          };
        }

        if (table === 'items') {
          let filterShopId: string | undefined;
          return {
            select(_cols?: string) {
              const chain = {
                eq(col: string, val: string) {
                  if (col === 'shop_id') filterShopId = val;
                  return chain;
                },
                order: async (_col?: string, _opts?: { ascending: boolean }) => {
                  if (opts.errors?.items) {
                    return { data: null, error: opts.errors.items };
                  }
                  const list = filterShopId ? (opts.items?.[filterShopId] || []) : [];
                  return { data: list, error: null };
                },
              };
              return chain;
            },
          };
        }

        if (table === 'profiles') {
          return {
            select(cols?: string) {
              if (opts.recordedColumns?.profiles && cols) {
                opts.recordedColumns.profiles.push(cols);
              }
              return {
                limit: async () => ({
                  data: [
                    opts.firstProfile || {
                      id: 'unrelated-first-profile',
                      plan: 'premium',
                    },
                  ],
                  error: null,
                }),
                eq(col: string, val: string) {
                  return {
                    maybeSingle: async () => {
                      if (opts.errors?.ownerProfile) {
                        return { data: null, error: opts.errors.ownerProfile };
                      }
                      if (col === 'id') {
                        const prof = opts.profiles?.[val];
                        if (prof === undefined || prof === null) {
                          return { data: null, error: null };
                        }
                        return { data: prof, error: null };
                      }
                      return { data: null, error: null };
                    },
                  };
                },
              };
            },
          };
        }

        throw new Error(`Unexpected table in mock: ${table}`);
      },
    };
  }

  test('25.7 dbGetShopCatalog returns ownerPlan derived from shop owner_id even when unrelated profile has different plan', async () => {
    const recordedColumns: { profiles: string[] } = { profiles: [] };
    const mockDb = createMockSupabaseForGetShopCatalog({
      shops: {
        'shop-owner-basic': {
          id: 'shop-owner-basic',
          owner_id: 'owner-basic-01',
          name: 'Quán Basic',
        },
        'shop-owner-free': {
          id: 'shop-owner-free',
          owner_id: 'owner-free-01',
          name: 'Quán Free',
        },
        'shop-owner-premium': {
          id: 'shop-owner-premium',
          owner_id: 'owner-prem-01',
          name: 'Quán Premium',
        },
      },
      profiles: {
        'owner-basic-01': { id: 'owner-basic-01', plan: 'basic' },
        'owner-free-01': { id: 'owner-free-01', plan: 'free' },
        'owner-prem-01': { id: 'owner-prem-01', plan: 'premium' },
      },
      // The unrelated profile returned by profiles.select('*').limit(1) has plan 'premium' and sentinel PII
      firstProfile: {
        id: 'unrelated-first-profile',
        plan: 'premium',
        email: 'sentinel-leak@example.com',
        phone: '+84909999888',
        full_name: 'Sentinel Private Owner',
      },
      recordedColumns,
    });

    try {
      setSupabaseDbClientForTests(mockDb);

      // 1. Basic owner returns ownerPlan: 'basic' even though unrelated first profile is 'premium'
      const catalogBasic = await dbGetShopCatalog('shop-owner-basic');
      assert.equal(catalogBasic.ownerPlan, 'basic');
      assert.equal(catalogBasic.profile.plan, 'premium', 'Preserves existing legacy profile field');
      assert.equal(catalogBasic.profile.email, 'sentinel-leak@example.com');
      assert.equal(catalogBasic.profile.phone, '+84909999888');
      assert.equal(catalogBasic.shop.id, 'shop-owner-basic');
      assert.ok(Array.isArray(catalogBasic.categories));
      assert.ok(Array.isArray(catalogBasic.items));

      // 2. Free owner returns ownerPlan: 'free' even though unrelated first profile is 'premium'
      const catalogFree = await dbGetShopCatalog('shop-owner-free');
      assert.equal(catalogFree.ownerPlan, 'free');

      // 3. Premium owner returns ownerPlan: 'premium'
      const catalogPrem = await dbGetShopCatalog('shop-owner-premium');
      assert.equal(catalogPrem.ownerPlan, 'premium');

      // 4. Exact column selection check: read only entitlement fields from profiles.
      assert.ok(
        recordedColumns.profiles.includes('plan, plan_expires_at'),
        'Must select only plan and expiry columns for ownerPlan lookup'
      );
      // Ensure ownerPlan is a scalar string and never serialized the full owner profile
      assert.equal(typeof catalogBasic.ownerPlan, 'string');
      assert.equal(typeof catalogFree.ownerPlan, 'string');
      assert.equal(typeof catalogPrem.ownerPlan, 'string');

      // 5. GET /api/catalog passes through public catalog fields and redacts profile (no sentinel email/phone leak)
      const apiRes = await catalogGet(
        new Request('http://localhost:3000/api/catalog?shopId=shop-owner-basic')
      );
      assert.equal(apiRes.status, 200);
      const rawApiText = await apiRes.clone().text();
      const apiBody = await apiRes.json();
      assert.equal(apiBody.ownerPlan, 'basic');
      assert.equal(apiBody.shop.id, 'shop-owner-basic');
      assert.ok(Array.isArray(apiBody.categories));
      assert.ok(Array.isArray(apiBody.items));
      assert.equal('profile' in apiBody, false, 'Public GET /api/catalog must not include profile');
      assert.equal(apiBody.profile, undefined);
      assert.equal(
        rawApiText.includes('sentinel-leak@example.com'),
        false,
        'Public GET /api/catalog must not serialize sentinel email'
      );
      assert.equal(
        rawApiText.includes('+84909999888'),
        false,
        'Public GET /api/catalog must not serialize sentinel phone'
      );
    } finally {
      setSupabaseDbClientForTests(null);
    }
  });

  test('25.8 dbGetShopCatalog normalizes ownerPlan safely and falls back to free on missing, invalid, or query error', async () => {
    // 1. Missing owner profile falls back to free
    const mockMissingProfileDb = createMockSupabaseForGetShopCatalog({
      shops: {
        'shop-missing-owner': {
          id: 'shop-missing-owner',
          owner_id: 'non-existent-owner',
        },
      },
      profiles: {},
    });

    try {
      setSupabaseDbClientForTests(mockMissingProfileDb);
      const catalog = await dbGetShopCatalog('shop-missing-owner');
      assert.equal(catalog.ownerPlan, 'free');
    } finally {
      setSupabaseDbClientForTests(null);
    }

    // 2. Shop without owner_id falls back to free
    const mockNullOwnerDb = createMockSupabaseForGetShopCatalog({
      shops: {
        'shop-null-owner': {
          id: 'shop-null-owner',
          owner_id: null,
        },
      },
      profiles: {},
    });

    try {
      setSupabaseDbClientForTests(mockNullOwnerDb);
      const catalog = await dbGetShopCatalog('shop-null-owner');
      assert.equal(catalog.ownerPlan, 'free');
    } finally {
      setSupabaseDbClientForTests(null);
    }

    // 3. Invalid plan string (e.g. 'enterprise', 'vip', '') falls back to free and never grants Premium
    const mockInvalidPlanDb = createMockSupabaseForGetShopCatalog({
      shops: {
        'shop-invalid-plan': {
          id: 'shop-invalid-plan',
          owner_id: 'owner-invalid',
        },
      },
      profiles: {
        'owner-invalid': { id: 'owner-invalid', plan: 'enterprise_custom' },
      },
    });

    try {
      setSupabaseDbClientForTests(mockInvalidPlanDb);
      const catalog = await dbGetShopCatalog('shop-invalid-plan');
      assert.equal(catalog.ownerPlan, 'free');
    } finally {
      setSupabaseDbClientForTests(null);
    }

    // 4. Query failure on owner profile lookup falls back to free and never grants Premium
    const mockProfileErrorDb = createMockSupabaseForGetShopCatalog({
      shops: {
        'shop-err': { id: 'shop-err', owner_id: 'owner-err' },
      },
      errors: {
        ownerProfile: { message: 'PROFILES_QUERY_FAILED' },
      },
    });

    try {
      setSupabaseDbClientForTests(mockProfileErrorDb);
      const catalog = await dbGetShopCatalog('shop-err');
      assert.equal(catalog.ownerPlan, 'free');
    } finally {
      setSupabaseDbClientForTests(null);
    }

    // 5. Missing shop: the helper still returns the seed fallback, but HTTP GET must
    // not serve another shop's catalog under the requested id (404 SHOP_NOT_FOUND)
    const mockEmptyShopDb = createMockSupabaseForGetShopCatalog({
      shops: {},
    });

    try {
      setSupabaseDbClientForTests(mockEmptyShopDb);
      const catalog = await dbGetShopCatalog('shop-nonexistent');
      assert.equal(catalog.ownerPlan, 'free');
      assert.equal(catalog.profile.email, SEED_PROFILE.email, 'Helper preserves fallback SEED_PROFILE');

      const missingApiRes = await catalogGet(
        new Request('http://localhost:3000/api/catalog?shopId=shop-nonexistent')
      );
      assert.equal(missingApiRes.status, 404);
      const rawMissingText = await missingApiRes.clone().text();
      const missingApiBody = await missingApiRes.json();
      assert.equal(missingApiBody.code, 'SHOP_NOT_FOUND');
      assert.equal('shop' in missingApiBody, false, '404 must not return a different shop');
      assert.equal('categories' in missingApiBody, false);
      assert.equal('items' in missingApiBody, false);
      assert.equal(
        rawMissingText.includes(SEED_PROFILE.email),
        false,
        '404 response must not serialize SEED_PROFILE email'
      );

      // A blank shopId is rejected before any DB work
      const blankApiRes = await catalogGet(
        new Request('http://localhost:3000/api/catalog')
      );
      assert.equal(blankApiRes.status, 400);
      assert.equal((await blankApiRes.json()).code, 'SHOP_ID_REQUIRED');
    } finally {
      setSupabaseDbClientForTests(null);
    }
  });

  test('25.8b public GET /api/catalog hides unpublished shops without leaking catalog or owner data', async () => {
    const shopId = 'shop-unpublished-review';
    const ownerId = 'owner-unpublished-review';
    const privateValues = {
      shopName: 'PRIVATE_DRAFT_SHOP_SENTINEL',
      categoryName: 'PRIVATE_DRAFT_CATEGORY_SENTINEL',
      itemName: 'PRIVATE_DRAFT_ITEM_SENTINEL',
      ownerEmail: 'private-draft-owner@example.test',
      ownerPhone: '+84909999123',
    };
    const mockDb = createMockSupabaseForGetShopCatalog({
      shops: {
        [shopId]: {
          id: shopId,
          owner_id: ownerId,
          name: privateValues.shopName,
          is_published: false,
        },
      },
      profiles: {
        [ownerId]: { id: ownerId, plan: 'premium' },
      },
      firstProfile: {
        id: ownerId,
        plan: 'premium',
        email: privateValues.ownerEmail,
        phone: privateValues.ownerPhone,
      },
      categories: {
        [shopId]: [
          {
            id: 'category-unpublished-review',
            shop_id: shopId,
            name_i18n: { vi: privateValues.categoryName },
          } as unknown as Category,
        ],
      },
      items: {
        [shopId]: [
          {
            id: 'item-unpublished-review',
            shop_id: shopId,
            name_i18n: { vi: privateValues.itemName },
            price: 990_000,
          },
        ],
      },
    });

    try {
      setSupabaseDbClientForTests(mockDb);

      const response = await catalogGet(
        new Request(
          `http://localhost:3000/api/catalog?shopId=${encodeURIComponent(shopId)}`
        )
      );
      assert.equal(response.status, 404);
      const responseText = await response.clone().text();
      assert.deepEqual(await response.json(), {
        error: 'Không tìm thấy cửa hàng.',
        code: 'SHOP_NOT_FOUND',
      });
      for (const value of Object.values(privateValues)) {
        assert.equal(responseText.includes(value), false);
      }
    } finally {
      setSupabaseDbClientForTests(null);
    }
  });

  test('25.9 DashboardCatalogPage UI quota display uses authoritative activeShopPlan and ignores useDashboard profile.plan', () => {
    const runSsrCase = (dashboardSource: string) => {
      const ssrScript = `
        import { registerHooks } from "node:module";
        import React from "react";
        import { renderToStaticMarkup } from "react-dom/server";

        registerHooks({
          load(url, context, next) {
            if (url.includes("dashboard-context")) {
              return {
                format: "module",
                shortCircuit: true,
                source: ${JSON.stringify(dashboardSource)},
              };
            }
            return next(url, context);
          }
        });

        const { default: CatalogPage } = await import("./src/app/(dashboard)/dashboard/catalog/page.tsx");
        const html = renderToStaticMarkup(React.createElement(CatalogPage));
        console.log(JSON.stringify({
          hasQuotaNotice: html.includes("catalog-plan-quota-notice"),
          hasPremium: html.includes("Gói Cao Cấp (Premium)"),
          hasFree: html.includes("Gói Khởi Đầu (Free)"),
          hasUnlimited: html.includes("Không giới hạn"),
          hasFreeCap: html.includes("5 món"),
        }));
      `;

      const rawOut = execFileSync(
        process.execPath,
        [
          '--experimental-strip-types',
          '--import',
          './tests/register-ts.mjs',
          '--import',
          './tests/tsx-review-loader.mjs',
          '--input-type=module',
          '-e',
          ssrScript,
        ],
        { cwd: process.cwd(), encoding: 'utf8', timeout: 30000 }
      );

      return JSON.parse(rawOut.trim()) as {
        hasQuotaNotice: boolean;
        hasPremium: boolean;
        hasFree: boolean;
        hasUnlimited: boolean;
        hasFreeCap: boolean;
      };
    };

    // Case A: Unresolved activeShopPlan + Premium unrelated profile -> never shows Premium OR fake Free fallback
    const unresolved = runSsrCase(
      "export function useDashboard() { return { activeShop: { id: 'shop-test-ui', name: 'UI Shop', vertical: 'fnb' }, activeShopPlan: null, profile: { id: 'owner-unrelated', plan: 'premium' } }; }"
    );
    assert.equal(unresolved.hasQuotaNotice, false);
    assert.equal(unresolved.hasPremium, false);
    assert.equal(unresolved.hasFree, false);

    // Case B: Authoritative activeShopPlan='free' + Premium profile -> displays Free 5-item cap and ignores profile.plan
    const freeShop = runSsrCase(
      "export function useDashboard() { return { activeShop: { id: 'shop-test-ui', name: 'UI Shop', vertical: 'fnb' }, activeShopPlan: 'free', profile: { id: 'owner-unrelated', plan: 'premium' } }; }"
    );
    assert.equal(
      freeShop.hasPremium,
      false,
      'DashboardCatalogPage must never show Premium from useDashboard().profile.plan'
    );
    assert.equal(
      freeShop.hasUnlimited,
      false,
      'DashboardCatalogPage must not show unlimited items when activeShopPlan is free'
    );
    assert.equal(
      freeShop.hasFree,
      true,
      'DashboardCatalogPage must display Free activeShopPlan quota label'
    );
    assert.equal(
      freeShop.hasFreeCap,
      true,
      'DashboardCatalogPage must display Free 5-item quota limit'
    );

    // Case C: Staff with profile.plan='free' at authoritative activeShopPlan='premium' shop -> displays Premium unlimited
    const staffAtPremiumShop = runSsrCase(
      "export function useDashboard() { return { activeShop: { id: 'shop-test-ui', name: 'UI Shop', vertical: 'fnb' }, activeShopPlan: 'premium', profile: { id: 'staff-acct-1', account_type: 'staff', plan: 'free' } }; }"
    );
    assert.equal(staffAtPremiumShop.hasPremium, true);
    assert.equal(staffAtPremiumShop.hasUnlimited, true);
    assert.equal(staffAtPremiumShop.hasFree, false);
  });
});

// ============================================================================
// SUITE 18: STOREFRONT SLUG ALIASES & CANONICAL REDIRECTS
// ============================================================================
describe('Suite 18: Storefront Slug Aliases & Canonical URL Preservation', () => {
  test('settings PATCH /api/shops and admin POST /api/admin record durable aliases, handle repeated/no-op/revert updates, block cross-shop collisions, and enforce publish visibility', async () => {
    const {
      dbCreateShop,
      dbGetShopSlugAliases,
      dbClearShopSlugAliasesForTests,
      setSupabaseDbClientForTests,
    } = await import('@/lib/db');
    const { setShopTablesDbClientForTests } = await import('@/lib/shop-tables');
    const { GET: shopsGet, PATCH: shopsPatch } = await import(
      '@/app/api/shops/route'
    );
    const { POST: adminPost } = await import('@/app/api/admin/route');
    const { issueSessionToken } = await import('@/lib/server-auth');
    const { SUPER_ADMIN_EMAIL, SUPER_ADMIN_ID } = await import(
      '@/lib/auth-session'
    );

    const shopAId = 'shop-alias-a';
    const ownerAId = 'owner-alias-a';
    const shopBId = 'shop-alias-b';
    const ownerBId = 'owner-alias-b';

    const shopsStore = new Map<string, Record<string, unknown>>([
      [
        shopAId,
        {
          id: shopAId,
          owner_id: ownerAId,
          slug: 'pho-co-hoi-an',
          name: 'Phở Cổ Hội An',
          vertical: 'fnb',
          is_published: true,
          opening_hours_confirmed: true,
          supported_langs: ['vi', 'en'],
          currency: 'VND',
          theme_config: { primaryColor: '#10b981', layout: 'list' },
        },
      ],
      [
        shopBId,
        {
          id: shopBId,
          owner_id: ownerBId,
          slug: 'tiem-tra-chanh',
          name: 'Tiệm Trà Chanh',
          vertical: 'fnb',
          is_published: true,
          opening_hours_confirmed: true,
          supported_langs: ['vi', 'en'],
          currency: 'VND',
          theme_config: { primaryColor: '#f59e0b', layout: 'grid' },
        },
      ],
    ]);

    const aliasesStore = new Map<string, { slug: string; shop_id: string }>();
    let failAliasUpsert = false;

    const mockSupabase = {
      from(table: string) {
        if (table === 'shops') {
          return {
            select() {
              const filters: Array<{
                op: 'eq' | 'neq' | 'in';
                col: string;
                val: unknown;
              }> = [];
              const matchesRow = (row: Record<string, unknown>) =>
                filters.every((f) => {
                  if (f.op === 'eq') return row[f.col] === f.val;
                  if (f.op === 'neq') return row[f.col] !== f.val;
                  if (f.op === 'in' && Array.isArray(f.val)) {
                    return f.val.includes(row[f.col]);
                  }
                  return true;
                });

              const chain = {
                limit: async () => ({
                  data: Array.from(shopsStore.values()).filter(matchesRow).slice(0, 1),
                  error: null,
                }),
                order: async () => ({
                  data: Array.from(shopsStore.values()).filter(matchesRow),
                  error: null,
                }),
                eq(col: string, val: unknown) {
                  filters.push({ op: 'eq', col, val });
                  return chain;
                },
                neq(col: string, val: unknown) {
                  filters.push({ op: 'neq', col, val });
                  return chain;
                },
                in(col: string, vals: unknown[]) {
                  filters.push({ op: 'in', col, val: vals });
                  return chain;
                },
                maybeSingle: async () => {
                  const found = Array.from(shopsStore.values()).find(matchesRow);
                  return { data: found ? { ...found } : null, error: null };
                },
                single: async () => {
                  const found = Array.from(shopsStore.values()).find(matchesRow);
                  return {
                    data: found ? { ...found } : null,
                    error: found ? null : { message: 'Shop not found' },
                  };
                },
                then(resolve: (v: unknown) => unknown) {
                  const rows = Array.from(shopsStore.values()).filter(matchesRow);
                  return Promise.resolve({ data: rows, error: null }).then(resolve);
                },
              };
              return chain;
            },
            update(patch: Record<string, unknown>) {
              return {
                eq(_col: string, idVal: string) {
                  return {
                    select() {
                      return {
                        single: async () => {
                          const existing = shopsStore.get(idVal);
                          if (!existing) {
                            return {
                              data: null,
                              error: { message: 'Shop not found' },
                            };
                          }
                          const oldSlug =
                            typeof existing.slug === 'string'
                              ? existing.slug.trim().toLowerCase()
                              : '';
                          const newSlug =
                            typeof patch.slug === 'string'
                              ? patch.slug.trim().toLowerCase()
                              : oldSlug;
                          const updated = { ...existing, ...patch };
                          shopsStore.set(idVal, updated);

                          // Model migration 014 AFTER UPDATE trigger:
                          // On a successful canonical slug change, remove the next slug from that shop's aliases
                          // and insert the previous canonical slug into shop_slug_aliases.
                          if (newSlug && oldSlug && newSlug !== oldSlug) {
                            for (const [k, row] of aliasesStore.entries()) {
                              if (row.slug === newSlug && row.shop_id === idVal) {
                                aliasesStore.delete(k);
                              }
                            }
                            aliasesStore.set(oldSlug, {
                              slug: oldSlug,
                              shop_id: idVal,
                            });
                          }

                          return { data: { ...updated }, error: null };
                        },
                      };
                    },
                  };
                },
              };
            },
            insert(payload: Record<string, unknown>) {
              const id = String(payload.id);
              shopsStore.set(id, { ...payload });
              return {
                select: () => ({
                  single: async () => ({ data: { ...payload }, error: null }),
                }),
              };
            },
          };
        }

        if (table === 'shop_slug_aliases') {
          return {
            select() {
              const filters: Array<{ col: string; val: string }> = [];
              const matchesAlias = (row: { slug: string; shop_id: string }) =>
                filters.every((f) =>
                  f.col === 'slug' ? row.slug === f.val : row.shop_id === f.val
                );
              const chain = {
                eq(col: string, val: string) {
                  filters.push({ col, val });
                  return chain;
                },
                maybeSingle: async () => {
                  const found = Array.from(aliasesStore.values()).find(
                    matchesAlias
                  );
                  return { data: found ? { ...found } : null, error: null };
                },
                then(resolve: (v: unknown) => unknown) {
                  const rows = Array.from(aliasesStore.values()).filter(
                    matchesAlias
                  );
                  return Promise.resolve({ data: rows, error: null }).then(
                    resolve
                  );
                },
              };
              return chain;
            },
            upsert: async (payload: { slug: string; shop_id: string }) => {
              if (failAliasUpsert) {
                return {
                  data: null,
                  error: {
                    message:
                      'FORBIDDEN_SHOP_SLUG_ALIAS_MUTATION: Không được phép chỉnh sửa trực tiếp bảng bí danh đường dẫn (shop_slug_aliases) từ phía client.',
                  },
                };
              }
              aliasesStore.set(payload.slug, {
                slug: payload.slug,
                shop_id: payload.shop_id,
              });
              return { data: payload, error: null };
            },
            delete() {
              const filters: Array<{ col: string; val: string }> = [];
              const delChain = {
                eq(col: string, val: string) {
                  filters.push({ col, val });
                  for (const [k, row] of aliasesStore.entries()) {
                    const match = filters.every((f) =>
                      f.col === 'slug'
                        ? row.slug === f.val
                        : row.shop_id === f.val
                    );
                    if (match) aliasesStore.delete(k);
                  }
                  return delChain;
                },
                then(resolve: (v: unknown) => unknown) {
                  return Promise.resolve({ error: null }).then(resolve);
                },
              };
              return delChain;
            },
          };
        }

        if (table === 'profiles') {
          return {
            select() {
              const chain = {
                eq: () => chain,
                limit: () => chain,
                maybeSingle: async () => ({
                  data: { id: ownerAId, plan: 'premium' },
                  error: null,
                }),
                single: async () => ({
                  data: { id: ownerAId, plan: 'premium' },
                  error: null,
                }),
              };
              return chain;
            },
            upsert: async () => ({ data: null, error: null }),
          };
        }

        return {
          select() {
            const chain = {
              eq: () => chain,
              order: async () => ({ data: [], error: null }),
              maybeSingle: async () => ({ data: null, error: null }),
              single: async () => ({ data: null, error: null }),
              then: (resolve: (v: unknown) => unknown) =>
                Promise.resolve({ data: [], error: null }).then(resolve),
            };
            return chain;
          },
        };
      },
    };

    setSupabaseDbClientForTests(mockSupabase);
    setShopTablesDbClientForTests(mockSupabase, true);

    try {
      const ownerAToken = issueSessionToken({
        id: ownerAId,
        email: 'owner-a@qlaok.vn',
        role: 'owner',
      });
      const ownerBToken = issueSessionToken({
        id: ownerBId,
        email: 'owner-b@qlaok.vn',
        role: 'owner',
      });
      const adminToken = issueSessionToken({
        id: SUPER_ADMIN_ID,
        email: SUPER_ADMIN_EMAIL,
        role: 'admin',
        is_admin: true,
      });

      // 1. Owner A renames slug: pho-co-hoi-an -> pho-co-hoi-an-2
      const rename1 = await shopsPatch(
        new Request('http://localhost:3000/api/shops', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerAToken}`,
          },
          body: JSON.stringify({ id: shopAId, slug: 'pho-co-hoi-an-2' }),
        })
      );
      assert.equal(rename1.status, 200);

      // 2. No-op update (pho-co-hoi-an-2 -> PHO-CO-HOI-AN-2) does not add active slug to aliases
      const noopRes = await shopsPatch(
        new Request('http://localhost:3000/api/shops', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerAToken}`,
          },
          body: JSON.stringify({ id: shopAId, slug: '  PHO-CO-HOI-AN-2  ' }),
        })
      );
      assert.equal(noopRes.status, 200);
      assert.deepEqual(
        (await dbGetShopSlugAliases(shopAId)).map((a) => a.slug),
        ['pho-co-hoi-an']
      );

      // 3. Super Admin renames Shop A slug again via POST /api/admin: pho-co-hoi-an-2 -> pho-co-hoi-an-3
      const adminRename = await adminPost(
        new Request('http://localhost:3000/api/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            action: 'update_shop',
            shopId: shopAId,
            patch: { slug: 'pho-co-hoi-an-3' },
          }),
        })
      );
      assert.equal(adminRename.status, 200);
      assert.deepEqual(
        (await dbGetShopSlugAliases(shopAId)).map((a) => a.slug).sort(),
        ['pho-co-hoi-an', 'pho-co-hoi-an-2']
      );

      // Both old slugs resolve to Shop A with canonical slug 'pho-co-hoi-an-3'
      for (const oldSlug of ['pho-co-hoi-an', 'pho-co-hoi-an-2']) {
        const res = await shopsGet(
          new Request(`http://localhost:3000/api/shops?slug=${oldSlug}`)
        );
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.shop.id, shopAId);
        assert.equal(body.shop.slug, 'pho-co-hoi-an-3');
      }

      // 4. Cross-shop collision check: Shop B cannot take Shop A's canonical slug OR any of Shop A's aliases
      for (const forbiddenSlug of [
        'pho-co-hoi-an-3',
        'pho-co-hoi-an',
        'pho-co-hoi-an-2',
      ]) {
        const collisionPatch = await shopsPatch(
          new Request('http://localhost:3000/api/shops', {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${ownerBToken}`,
            },
            body: JSON.stringify({ id: shopBId, slug: forbiddenSlug }),
          })
        );
        assert.equal(collisionPatch.status, 400);
        const collisionBody = await collisionPatch.json();
        assert.match(collisionBody.error, /SLUG_ALREADY_EXISTS/);

        const adminCollision = await adminPost(
          new Request('http://localhost:3000/api/admin', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({
              action: 'update_shop',
              shopId: shopBId,
              patch: { slug: forbiddenSlug },
            }),
          })
        );
        assert.equal(adminCollision.status, 400);
      }

      // 5. Creating a new shop with a slug that matches an existing alias auto-suffixes so it never shadows the alias
      const createdShop = await dbCreateShop(
        {
          slug: 'pho-co-hoi-an',
          name: 'Quán Mới Trùng Tên',
          vertical: 'fnb',
          tagline_i18n: { vi: '' },
          description_i18n: { vi: '' },
          logo_url: null,
          cover_urls: [],
          address: '',
          city: 'Đà Nẵng',
          google_maps_url: null,
          google_review_url: null,
          phone_contact: null,
          zalo_phone: null,
          wifi_info: { ssid: '', password: '' },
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
        },
        ownerBId
      );
      assert.notEqual(createdShop.slug, 'pho-co-hoi-an');
      assert.match(createdShop.slug, /^pho-co-hoi-an-\d{3}$/);

      // 6. Shop A can revert to its own former slug (pho-co-hoi-an-3 -> pho-co-hoi-an)
      const revertRes = await shopsPatch(
        new Request('http://localhost:3000/api/shops', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerAToken}`,
          },
          body: JSON.stringify({ id: shopAId, slug: 'pho-co-hoi-an' }),
        })
      );
      assert.equal(revertRes.status, 200);
      assert.deepEqual(
        (await dbGetShopSlugAliases(shopAId)).map((a) => a.slug).sort(),
        ['pho-co-hoi-an-2', 'pho-co-hoi-an-3']
      );

      // 7. Publish visibility: when Shop A is unpublished, anonymous and Owner B get 404 on aliases, while Owner A and Admin get 200
      await shopsPatch(
        new Request('http://localhost:3000/api/shops', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerAToken}`,
          },
          body: JSON.stringify({ id: shopAId, is_published: false }),
        })
      );

      const anonAliasRes = await shopsGet(
        new Request('http://localhost:3000/api/shops?slug=pho-co-hoi-an-2')
      );
      assert.equal(
        anonAliasRes.status,
        404,
        'Anonymous caller must not access unpublished shop via alias'
      );

      const crossOwnerAliasRes = await shopsGet(
        new Request('http://localhost:3000/api/shops?slug=pho-co-hoi-an-2', {
          headers: { Authorization: `Bearer ${ownerBToken}` },
        })
      );
      assert.equal(
        crossOwnerAliasRes.status,
        404,
        'Another shop owner must not access unpublished shop via alias'
      );

      const ownOwnerAliasRes = await shopsGet(
        new Request('http://localhost:3000/api/shops?slug=pho-co-hoi-an-2', {
          headers: { Authorization: `Bearer ${ownerAToken}` },
        })
      );
      assert.equal(
        ownOwnerAliasRes.status,
        200,
        'Shop owner must still resolve their own unpublished shop via alias'
      );

      const adminAliasRes = await shopsGet(
        new Request('http://localhost:3000/api/shops?slug=pho-co-hoi-an-2', {
          headers: { Authorization: `Bearer ${adminToken}` },
        })
      );
      assert.equal(
        adminAliasRes.status,
        200,
        'Super Admin must resolve unpublished shop via alias'
      );

      // 8. Regression scenario: application-level alias upsert would fail if called,
      // proving rename still returns 200 while canonical slug and prior alias are present due to trigger behavior.
      failAliasUpsert = true;
      const regressionRenameRes = await shopsPatch(
        new Request('http://localhost:3000/api/shops', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerAToken}`,
          },
          body: JSON.stringify({
            id: shopAId,
            slug: 'pho-co-hoi-an-v4',
            is_published: true,
          }),
        })
      );
      assert.equal(
        regressionRenameRes.status,
        200,
        'Rename must return 200 even if application-level alias upsert would fail'
      );
      const regressionBody = await regressionRenameRes.json();
      assert.equal(regressionBody.shop.slug, 'pho-co-hoi-an-v4');
      assert.equal(shopsStore.get(shopAId)?.slug, 'pho-co-hoi-an-v4');

      // Canonical slug and prior alias are present due to trigger behavior
      assert.ok(
        aliasesStore.has('pho-co-hoi-an'),
        'Prior canonical slug must be recorded as alias by trigger'
      );
      assert.equal(aliasesStore.get('pho-co-hoi-an')?.shop_id, shopAId);

      const aliasesAfterRegress = await dbGetShopSlugAliases(shopAId);
      assert.ok(
        aliasesAfterRegress.some((a) => a.slug === 'pho-co-hoi-an'),
        'Prior canonical slug must be in aliases list'
      );

      // Verify storefront lookup resolves both new canonical slug and prior alias
      const canonicalGet = await shopsGet(
        new Request('http://localhost:3000/api/shops?slug=pho-co-hoi-an-v4')
      );
      assert.equal(canonicalGet.status, 200);
      assert.equal((await canonicalGet.json()).shop.id, shopAId);

      const aliasGet = await shopsGet(
        new Request('http://localhost:3000/api/shops?slug=pho-co-hoi-an')
      );
      assert.equal(aliasGet.status, 200);
      const aliasData = await aliasGet.json();
      assert.equal(aliasData.shop.id, shopAId);
      assert.equal(aliasData.shop.slug, 'pho-co-hoi-an-v4');

      // Also verify admin POST update_shop succeeds under failAliasUpsert = true
      const adminRegressionRes = await adminPost(
        new Request('http://localhost:3000/api/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            action: 'update_shop',
            shopId: shopAId,
            patch: { slug: 'pho-co-hoi-an-v5' },
          }),
        })
      );
      assert.equal(
        adminRegressionRes.status,
        200,
        'Admin rename must return 200 even if application-level alias upsert would fail'
      );
      assert.equal(shopsStore.get(shopAId)?.slug, 'pho-co-hoi-an-v5');
      assert.ok(
        aliasesStore.has('pho-co-hoi-an-v4'),
        'Prior canonical slug before admin rename must be recorded as alias by trigger'
      );
      assert.equal(aliasesStore.get('pho-co-hoi-an-v4')?.shop_id, shopAId);
    } finally {
      setSupabaseDbClientForTests(null);
      setShopTablesDbClientForTests(null);
      dbClearShopSlugAliasesForTests();
    }
  });

  test('admin POST /api/admin delete_shop preserves durable aliases on failure and cleans up in-memory cache on confirmed success', async () => {
    const {
      dbGetShopSlugAliases,
      dbClearShopSlugAliasesForTests,
      setSupabaseDbClientForTests,
    } = await import('@/lib/db');
    const { POST: adminPost } = await import('@/app/api/admin/route');
    const { issueSessionToken } = await import('@/lib/server-auth');
    const { SUPER_ADMIN_EMAIL, SUPER_ADMIN_ID } = await import(
      '@/lib/auth-session'
    );

    dbClearShopSlugAliasesForTests();

    const targetShopId = 'shop-del-regress-test';
    const targetOwnerId = 'owner-del-regress-test';

    const shopsStore = new Map<string, Record<string, unknown>>([
      [
        targetShopId,
        {
          id: targetShopId,
          owner_id: targetOwnerId,
          slug: 'initial-del-slug',
          name: 'Delete Target Shop',
          vertical: 'fnb',
          is_published: true,
          supported_langs: ['vi', 'en'],
          currency: 'VND',
        },
      ],
    ]);

    const secondShopId = 'shop-del-owner-cascade-test';
    const aliasesStore = new Map<string, { slug: string; shop_id: string }>();
    const failAliasUpsert = false;
    let failShopDelete = false;
    let failOwnerDelete = false;
    const childDeleteTables: string[] = [];
    const directTableDeletes: string[] = [];
    const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    const recordedAdminAuditRows: Array<Record<string, unknown>> = [];
    let existingHistoryTable: string | null = null;
    let historyQueryFailureTable: string | null = null;
    let profileExists = true;
    let ownerProfileEmail = 'owner-delete-review@example.test';

    const mockSupabase = {
      async rpc(fnName: string, args: Record<string, unknown>) {
        rpcCalls.push({ fn: fnName, args });

        if (fnName === 'admin_delete_owner_atomic') {
          const requestedOwnerId =
            typeof args.p_owner_id === 'string' ? args.p_owner_id.trim() : '';
          if (failOwnerDelete || historyQueryFailureTable) {
            return {
              data: null,
              error: {
                message: `Simulated atomic RPC failure for ${
                  historyQueryFailureTable || 'admin_delete_owner_atomic'
                }`,
              },
            };
          }
          if (!profileExists || requestedOwnerId !== targetOwnerId) {
            return {
              data: {
                ok: false,
                deleted: false,
                code: 'OWNER_NOT_FOUND',
                error: 'Không tìm thấy tài khoản.',
              },
              error: null,
            };
          }
          if (
            ownerProfileEmail.trim().toLowerCase() ===
            SUPER_ADMIN_EMAIL.toLowerCase()
          ) {
            return {
              data: {
                ok: false,
                deleted: false,
                code: 'SUPER_ADMIN_PROTECTED',
                email: ownerProfileEmail,
                error: 'Không thể xóa tài khoản Super Admin tối cao!',
              },
              error: null,
            };
          }

          const ownedShopIds = Array.from(shopsStore.values())
            .filter((s) => s.owner_id === requestedOwnerId)
            .map((s) => String(s.id))
            .sort((a, b) => a.localeCompare(b));

          if (existingHistoryTable === 'payment_transactions') {
            return {
              data: {
                ok: false,
                deleted: false,
                code: 'OWNER_HAS_PAYMENT_HISTORY',
                email: ownerProfileEmail,
                shop_ids: ownedShopIds,
                error:
                  'Không thể xóa tài khoản vì còn lịch sử thanh toán gắn với tài khoản này.',
              },
              error: null,
            };
          }

          if (
            ownedShopIds.length > 0 &&
            (existingHistoryTable === 'orders' ||
              existingHistoryTable === 'order_audit_logs' ||
              existingHistoryTable === 'sepay_webhook_events' ||
              existingHistoryTable === 'table_service_requests')
          ) {
            return {
              data: {
                ok: false,
                deleted: false,
                code: 'OWNER_HAS_BUSINESS_HISTORY',
                email: ownerProfileEmail,
                shop_ids: ownedShopIds,
                error:
                  'Không thể xóa tài khoản vì cửa hàng còn đơn hàng hoặc dữ liệu lịch sử.',
              },
              error: null,
            };
          }

          profileExists = false;
          for (const sid of ownedShopIds) {
            shopsStore.delete(sid);
            for (const [slug, alias] of aliasesStore.entries()) {
              if (alias.shop_id === sid) aliasesStore.delete(slug);
            }
          }

          return {
            data: {
              ok: true,
              deleted: true,
              owner_id: requestedOwnerId,
              email: ownerProfileEmail,
              shop_ids: ownedShopIds,
            },
            error: null,
          };
        }

        if (fnName === 'admin_delete_shop_atomic') {
          const requestedShopId =
            typeof args.p_shop_id === 'string' ? args.p_shop_id.trim() : '';
          if (failShopDelete || historyQueryFailureTable) {
            return {
              data: null,
              error: {
                message: `Simulated atomic RPC failure for ${
                  historyQueryFailureTable || 'admin_delete_shop_atomic'
                }`,
              },
            };
          }
          if (!shopsStore.has(requestedShopId)) {
            return {
              data: {
                ok: false,
                deleted: false,
                code: 'SHOP_NOT_FOUND',
                error: 'Không tìm thấy cửa hàng.',
              },
              error: null,
            };
          }
          if (
            existingHistoryTable === 'orders' ||
            existingHistoryTable === 'order_audit_logs' ||
            existingHistoryTable === 'sepay_webhook_events' ||
            existingHistoryTable === 'table_service_requests'
          ) {
            return {
              data: {
                ok: false,
                deleted: false,
                code: 'SHOP_HAS_HISTORY',
                shop_id: requestedShopId,
                error:
                  'Không thể xóa cửa hàng vì còn đơn hàng hoặc dữ liệu lịch sử.',
              },
              error: null,
            };
          }

          shopsStore.delete(requestedShopId);
          for (const [slug, alias] of aliasesStore.entries()) {
            if (alias.shop_id === requestedShopId) aliasesStore.delete(slug);
          }

          return {
            data: {
              ok: true,
              deleted: true,
              shop_id: requestedShopId,
            },
            error: null,
          };
        }

        return {
          data: null,
          error: { message: `Unexpected RPC: ${fnName}` },
        };
      },
      from(table: string) {
        if (table === 'admin_audit_logs') {
          return {
            insert(payload: Record<string, unknown>) {
              recordedAdminAuditRows.push({ ...payload });
              return Promise.resolve({ data: payload, error: null });
            },
          };
        }
        if (table === 'shops') {
          return {
            select() {
              const filters: Array<{
                op: 'eq' | 'neq' | 'in';
                col: string;
                val: unknown;
              }> = [];
              const matchesRow = (row: Record<string, unknown>) =>
                filters.every((f) => {
                  if (f.op === 'eq') return row[f.col] === f.val;
                  if (f.op === 'neq') return row[f.col] !== f.val;
                  if (f.op === 'in' && Array.isArray(f.val)) {
                    return f.val.includes(row[f.col]);
                  }
                  return true;
                });

              const chain = {
                limit: async () => ({
                  data: Array.from(shopsStore.values()).filter(matchesRow).slice(0, 1),
                  error: null,
                }),
                order: async () => ({
                  data: Array.from(shopsStore.values()).filter(matchesRow),
                  error: null,
                }),
                eq(col: string, val: unknown) {
                  filters.push({ op: 'eq', col, val });
                  return chain;
                },
                neq(col: string, val: unknown) {
                  filters.push({ op: 'neq', col, val });
                  return chain;
                },
                in(col: string, vals: unknown[]) {
                  filters.push({ op: 'in', col, val: vals });
                  return chain;
                },
                maybeSingle: async () => {
                  const found = Array.from(shopsStore.values()).find(matchesRow);
                  return { data: found ? { ...found } : null, error: null };
                },
                single: async () => {
                  const found = Array.from(shopsStore.values()).find(matchesRow);
                  return {
                    data: found ? { ...found } : null,
                    error: found ? null : { message: 'Shop not found' },
                  };
                },
                then(resolve: (v: unknown) => unknown) {
                  const rows = Array.from(shopsStore.values()).filter(matchesRow);
                  return Promise.resolve({ data: rows, error: null }).then(resolve);
                },
              };
              return chain;
            },
            update(patch: Record<string, unknown>) {
              return {
                eq(_col: string, idVal: string) {
                  return {
                    select() {
                      return {
                        single: async () => {
                          const existing = shopsStore.get(idVal);
                          if (!existing) {
                            return {
                              data: null,
                              error: { message: 'Shop not found' },
                            };
                          }
                          const oldSlug =
                            typeof existing.slug === 'string'
                              ? existing.slug.trim().toLowerCase()
                              : '';
                          const newSlug =
                            typeof patch.slug === 'string'
                              ? patch.slug.trim().toLowerCase()
                              : oldSlug;
                          const updated = { ...existing, ...patch };
                          shopsStore.set(idVal, updated);

                          // Model migration 014 AFTER UPDATE trigger:
                          if (newSlug && oldSlug && newSlug !== oldSlug) {
                            for (const [k, row] of aliasesStore.entries()) {
                              if (row.slug === newSlug && row.shop_id === idVal) {
                                aliasesStore.delete(k);
                              }
                            }
                            aliasesStore.set(oldSlug, {
                              slug: oldSlug,
                              shop_id: idVal,
                            });
                          }

                          return { data: { ...updated }, error: null };
                        },
                      };
                    },
                  };
                },
              };
            },
            delete() {
              directTableDeletes.push('shops');
              const chain = {
                eq: () => chain,
                select: () => chain,
                then(resolve: (value: unknown) => unknown) {
                  return Promise.resolve({
                    data: null,
                    error: { message: 'Direct shops.delete() should not be called' },
                  }).then(resolve);
                },
              };
              return chain;
            },
          };
        }

        if (table === 'shop_slug_aliases') {
          return {
            select() {
              const filters: Array<{ col: string; val: string }> = [];
              const matchesAlias = (row: { slug: string; shop_id: string }) =>
                filters.every((f) =>
                  f.col === 'slug' ? row.slug === f.val : row.shop_id === f.val
                );
              const chain = {
                eq(col: string, val: string) {
                  filters.push({ col, val });
                  return chain;
                },
                maybeSingle: async () => {
                  const found = Array.from(aliasesStore.values()).find(
                    matchesAlias
                  );
                  return { data: found ? { ...found } : null, error: null };
                },
                then(resolve: (v: unknown) => unknown) {
                  const rows = Array.from(aliasesStore.values()).filter(
                    matchesAlias
                  );
                  return Promise.resolve({ data: rows, error: null }).then(
                    resolve
                  );
                },
              };
              return chain;
            },
            upsert: async (payload: { slug: string; shop_id: string }) => {
              if (failAliasUpsert) {
                return {
                  data: null,
                  error: {
                    message:
                      'FORBIDDEN_SHOP_SLUG_ALIAS_MUTATION: Không được phép chỉnh sửa trực tiếp bảng bí danh đường dẫn (shop_slug_aliases) từ phía client.',
                  },
                };
              }
              aliasesStore.set(payload.slug, {
                slug: payload.slug,
                shop_id: payload.shop_id,
              });
              return { data: payload, error: null };
            },
            delete() {
              const filters: Array<{ col: string; val: string }> = [];
              const delChain = {
                eq(col: string, val: string) {
                  filters.push({ col, val });
                  for (const [k, row] of aliasesStore.entries()) {
                    const match = filters.every((f) =>
                      f.col === 'slug'
                        ? row.slug === f.val
                        : row.shop_id === f.val
                    );
                    if (match) aliasesStore.delete(k);
                  }
                  return delChain;
                },
                then(resolve: (v: unknown) => unknown) {
                  return Promise.resolve({ error: null }).then(resolve);
                },
              };
              return delChain;
            },
          };
        }

        if (table === 'profiles') {
          return {
            select() {
              const chain = {
                eq: () => chain,
                limit: () => chain,
                maybeSingle: async () => ({
                  data: { id: targetOwnerId, email: ownerProfileEmail, plan: 'premium' },
                  error: null,
                }),
                single: async () => ({
                  data: { id: targetOwnerId, email: ownerProfileEmail, plan: 'premium' },
                  error: null,
                }),
              };
              return chain;
            },
            delete() {
              directTableDeletes.push('profiles');
              const chain = {
                eq: () => chain,
                select: () => chain,
                then(resolve: (value: unknown) => unknown) {
                  return Promise.resolve({
                    data: null,
                    error: { message: 'Direct profiles.delete() should not be called' },
                  }).then(resolve);
                },
              };
              return chain;
            },
          };
        }

        return {
          select() {
            const chain = {
              eq: () => chain,
              limit: () => chain,
              order: async () => ({ data: [], error: null }),
              maybeSingle: async () => ({ data: null, error: null }),
              single: async () => ({ data: null, error: null }),
              then: (resolve: (v: unknown) => unknown) =>
                Promise.resolve({ data: [], error: null }).then(resolve),
            };
            return chain;
          },
          delete() {
            const chain = {
              eq: () => chain,
              then: (resolve: (v: unknown) => unknown) => {
                childDeleteTables.push(table);
                directTableDeletes.push(table);
                return Promise.resolve({ error: null }).then(resolve);
              },
            };
            return chain;
          },
        };
      },
    };

    setSupabaseDbClientForTests(mockSupabase);

    try {
      const adminToken = issueSessionToken({
        id: SUPER_ADMIN_ID,
        email: SUPER_ADMIN_EMAIL,
        role: 'admin',
        is_admin: true,
      });

      // 1. Rename shop via admin API to generate an alias: initial-del-slug -> renamed-del-slug
      const renameRes = await adminPost(
        new Request('http://localhost:3000/api/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            action: 'update_shop',
            shopId: targetShopId,
            patch: { slug: 'renamed-del-slug' },
          }),
        })
      );
      assert.equal(renameRes.status, 200);

      // Verify alias was recorded in durable storage and in-memory cache
      const initialAliases = await dbGetShopSlugAliases(targetShopId);
      assert.deepEqual(
        initialAliases.map((a) => a.slug),
        ['initial-del-slug']
      );
      assert.ok(aliasesStore.has('initial-del-slug'));

      // Missing parent checks return 404 without clearing aliases or cascading.
      const missingOwnerDeleteRes = await adminPost(
        new Request('http://localhost:3000/api/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            action: 'delete_owner',
            ownerId: 'missing-owner-id',
          }),
        })
      );
      assert.equal(missingOwnerDeleteRes.status, 404);
      assert.ok(profileExists);
      assert.ok(shopsStore.has(targetShopId));
      assert.ok(aliasesStore.has('initial-del-slug'));

      const missingShopDeleteRes = await adminPost(
        new Request('http://localhost:3000/api/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            action: 'delete_shop',
            shopId: 'missing-shop-id',
          }),
        })
      );
      assert.equal(missingShopDeleteRes.status, 404);
      assert.ok(shopsStore.has(targetShopId));
      assert.ok(aliasesStore.has('initial-del-slug'));

      // The Super Admin guard uses the server profile email from the locked row, not a spoofed body email.
      ownerProfileEmail = SUPER_ADMIN_EMAIL;
      const protectedOwnerDeleteRes = await adminPost(
        new Request('http://localhost:3000/api/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            action: 'delete_owner',
            ownerId: targetOwnerId,
            email: 'ordinary-owner@example.test',
          }),
        })
      );
      assert.equal(protectedOwnerDeleteRes.status, 400);
      assert.ok(shopsStore.has(targetShopId));
      assert.ok(aliasesStore.has('initial-del-slug'));
      ownerProfileEmail = 'owner-delete-review@example.test';

      // Direct SUPER_ADMIN_ID is also blocked with 400.
      const protectedAdminIdDeleteRes = await adminPost(
        new Request('http://localhost:3000/api/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            action: 'delete_owner',
            ownerId: SUPER_ADMIN_ID,
          }),
        })
      );
      assert.equal(protectedAdminIdDeleteRes.status, 400);

      // Owner deletion must retain profile-level billing history and every
      // shop-level order, audit, service-request, and SePay ledger row.
      const ownerHistoryCases = [
        ['payment_transactions', 'OWNER_HAS_PAYMENT_HISTORY'],
        ['orders', 'OWNER_HAS_BUSINESS_HISTORY'],
        ['order_audit_logs', 'OWNER_HAS_BUSINESS_HISTORY'],
        ['sepay_webhook_events', 'OWNER_HAS_BUSINESS_HISTORY'],
        ['table_service_requests', 'OWNER_HAS_BUSINESS_HISTORY'],
      ] as const;
      for (const [table, expectedCode] of ownerHistoryCases) {
        existingHistoryTable = table;
        const blockedOwnerDeleteRes = await adminPost(
          new Request('http://localhost:3000/api/admin', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({
              action: 'delete_owner',
              ownerId: targetOwnerId,
              email: 'spoofed@example.test',
            }),
          })
        );
        assert.equal(blockedOwnerDeleteRes.status, 409);
        assert.equal((await blockedOwnerDeleteRes.json()).code, expectedCode);
        assert.ok(profileExists);
        assert.ok(shopsStore.has(targetShopId));
        assert.ok(aliasesStore.has('initial-del-slug'));
        assert.deepEqual(childDeleteTables, []);
        assert.deepEqual(directTableDeletes, []);
      }
      existingHistoryTable = null;

      historyQueryFailureTable = 'order_audit_logs';
      const ownerRpcFailureRes = await adminPost(
        new Request('http://localhost:3000/api/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            action: 'delete_owner',
            ownerId: targetOwnerId,
          }),
        })
      );
      assert.equal(ownerRpcFailureRes.status, 500);
      assert.equal(
        (await ownerRpcFailureRes.json()).code,
        'OWNER_DELETE_FAILED'
      );
      assert.ok(profileExists);
      assert.ok(shopsStore.has(targetShopId));
      assert.ok(aliasesStore.has('initial-del-slug'));
      historyQueryFailureTable = null;

      // 2. Failure case: shop deletion RPC fails
      failShopDelete = true;
      const failDeleteRes = await adminPost(
        new Request('http://localhost:3000/api/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            action: 'delete_shop',
            shopId: targetShopId,
          }),
        })
      );
      assert.equal(failDeleteRes.status, 500);
      const failDeleteBody = await failDeleteRes.json();
      assert.equal(failDeleteBody.code, 'SHOP_DELETE_FAILED');

      // Verify that after failed shop deletion, aliases remain INTACT in both storage and memory
      const aliasesAfterFailure = await dbGetShopSlugAliases(targetShopId);
      assert.deepEqual(
        aliasesAfterFailure.map((a) => a.slug),
        ['initial-del-slug'],
        'Durable aliases must remain intact when shop deletion fails'
      );
      assert.ok(
        aliasesStore.has('initial-del-slug'),
        'Mock DB durable alias row must not be deleted on failed shop deletion'
      );
      assert.ok(shopsStore.has(targetShopId), 'Shop must still exist after failed deletion');
      assert.deepEqual(childDeleteTables, [], 'Failed parent delete must not pre-delete child rows');
      assert.deepEqual(directTableDeletes, [], 'Route must use atomic RPC rather than direct table delete');

      // Every shop history table (orders, order_audit_logs, sepay_webhook_events, table_service_requests)
      // blocks shop deletion with 409 SHOP_HAS_HISTORY before any mutation.
      failShopDelete = false;
      const shopHistoryTables = [
        'orders',
        'order_audit_logs',
        'sepay_webhook_events',
        'table_service_requests',
      ] as const;
      for (const table of shopHistoryTables) {
        existingHistoryTable = table;
        const blockedDeleteRes = await adminPost(
          new Request('http://localhost:3000/api/admin', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({
              action: 'delete_shop',
              shopId: targetShopId,
            }),
          })
        );
        assert.equal(blockedDeleteRes.status, 409);
        assert.equal((await blockedDeleteRes.json()).code, 'SHOP_HAS_HISTORY');
        assert.ok(shopsStore.has(targetShopId));
        assert.ok(aliasesStore.has('initial-del-slug'));
        assert.deepEqual(childDeleteTables, []);
        assert.deepEqual(directTableDeletes, []);
      }
      existingHistoryTable = null;

      historyQueryFailureTable = 'table_service_requests';
      const shopRpcFailureRes = await adminPost(
        new Request('http://localhost:3000/api/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            action: 'delete_shop',
            shopId: targetShopId,
          }),
        })
      );
      assert.equal(shopRpcFailureRes.status, 500);
      assert.equal(
        (await shopRpcFailureRes.json()).code,
        'SHOP_DELETE_FAILED'
      );
      assert.ok(shopsStore.has(targetShopId));
      assert.ok(aliasesStore.has('initial-del-slug'));
      historyQueryFailureTable = null;

      // 3. Success case: shop deletion succeeds
      const successDeleteRes = await adminPost(
        new Request('http://localhost:3000/api/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            action: 'delete_shop',
            shopId: `  ${targetShopId}  `,
            ownerId: 'spoofed-owner-id',
            orderId: 'spoofed-order-id',
            orderCode: 'SPOOFED-ORDER-CODE',
            email: 'spoofed-shop-delete@example.test',
          }),
        })
      );
      assert.equal(successDeleteRes.status, 200);
      const successDeleteBody = await successDeleteRes.json();
      assert.equal(successDeleteBody.ok, true);

      const shopDeleteAudit = recordedAdminAuditRows.find(
        (row) => row.action === 'delete_shop'
      );
      assert.ok(
        shopDeleteAudit,
        'Confirmed shop delete must record admin audit log'
      );
      assert.equal(
        shopDeleteAudit?.target_id,
        targetShopId,
        'Admin audit log for delete_shop must record the canonical deleted shop ID'
      );
      assert.equal(
        (shopDeleteAudit?.details as { email?: string } | undefined)?.email,
        undefined,
        'Admin audit log for delete_shop must omit caller-supplied email'
      );
      assert.equal(
        'email' in ((shopDeleteAudit?.details as Record<string, unknown>) || {}),
        false,
        'Admin audit log details for delete_shop must not include an email property'
      );

      // Verify shop was removed
      assert.equal(shopsStore.has(targetShopId), false);

      // Verify aliases were cleaned up (both in-memory cache and durable storage)
      const aliasesAfterSuccess = await dbGetShopSlugAliases(targetShopId);
      assert.deepEqual(
        aliasesAfterSuccess,
        [],
        'Aliases in memory and DB must be cleaned up on confirmed deletion success'
      );
      assert.equal(aliasesStore.has('initial-del-slug'), false);

      // Add a second shop with an alias for this owner to verify delete_owner
      // cleans up in-memory alias caches for all owned shops on confirmed success
      // and records the authoritative profile email in the admin audit log.
      shopsStore.set(secondShopId, {
        id: secondShopId,
        owner_id: targetOwnerId,
        slug: 'owner-second-shop-v1',
        name: 'Owner Second Shop',
        vertical: 'fnb',
        is_published: true,
        supported_langs: ['vi', 'en'],
        currency: 'VND',
      });
      const renameSecondRes = await adminPost(
        new Request('http://localhost:3000/api/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            action: 'update_shop',
            shopId: secondShopId,
            patch: { slug: 'owner-second-shop-v2' },
          }),
        })
      );
      assert.equal(renameSecondRes.status, 200);
      assert.deepEqual(
        (await dbGetShopSlugAliases(secondShopId)).map((a) => a.slug),
        ['owner-second-shop-v1']
      );

      failOwnerDelete = false;
      const successOwnerDeleteRes = await adminPost(
        new Request('http://localhost:3000/api/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            action: 'delete_owner',
            ownerId: targetOwnerId,
            email: 'spoofed-audit-email@example.test',
          }),
        })
      );
      assert.equal(successOwnerDeleteRes.status, 200);
      assert.equal(profileExists, false);
      assert.equal(shopsStore.has(secondShopId), false);
      assert.deepEqual(await dbGetShopSlugAliases(secondShopId), []);
      assert.deepEqual(directTableDeletes, []);
      assert.ok(
        rpcCalls.some((c) => c.fn === 'admin_delete_shop_atomic') &&
          rpcCalls.some((c) => c.fn === 'admin_delete_owner_atomic'),
        'Both delete_shop and delete_owner must execute via atomic PostgreSQL RPCs'
      );
      const ownerDeleteAudit = recordedAdminAuditRows.find(
        (row) => row.action === 'delete_owner'
      );
      assert.ok(ownerDeleteAudit, 'Confirmed owner delete must record admin audit log');
      assert.equal(
        (ownerDeleteAudit?.details as { email?: string } | undefined)?.email,
        ownerProfileEmail,
        'Admin audit log must record the authoritative profile email from the locked row'
      );
    } finally {
      setSupabaseDbClientForTests(null);
      dbClearShopSlugAliasesForTests();
    }
  });

  test('storefront door (/s/[slug]) and menu (/s/[slug]/menu) pages canonicalize alias URLs via router.replace while preserving all query parameters', async () => {
    const fsMod = await import('node:fs');
    const pathMod = await import('node:path');
    const doorSource = fsMod.readFileSync(
      pathMod.join(process.cwd(), 'src/app/(storefront)/s/[slug]/page.tsx'),
      'utf8'
    );
    const menuSource = fsMod.readFileSync(
      pathMod.join(process.cwd(), 'src/app/(storefront)/s/[slug]/menu/page.tsx'),
      'utf8'
    );
    const navStateSource = fsMod.readFileSync(
      pathMod.join(process.cwd(), 'src/lib/storefront-navigation-state.ts'),
      'utf8'
    );

    assert.match(doorSource, /createStorefrontDoorCoordinator\(/);
    assert.match(doorSource, /searchParams\.toString\(\)/);
    assert.match(doorSource, /routerRef\.current\.replace\(url\)/);

    assert.match(menuSource, /createStorefrontMenuCoordinator\(/);
    assert.match(menuSource, /searchParams\.toString\(\)/);
    assert.match(menuSource, /routerRef\.current\.replace\(url\)/);

    assert.match(navStateSource, /resolveStorefrontCanonicalRedirect\(/);
    assert.match(navStateSource, /view:\s*'door'/);
    assert.match(navStateSource, /view:\s*'menu'/);

    const {
      createStorefrontDoorCoordinator,
      createStorefrontMenuCoordinator,
    } = await import('../src/lib/storefront-navigation-state');

    const replacedDoorUrls: string[] = [];
    const doorCoordinator = createStorefrontDoorCoordinator({
      initialSlug: 'old-door-alias',
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            shop: { id: 'shop-canon-1', slug: 'canonical-shop', supported_langs: ['vi', 'en'] },
            items: [],
            posts: [],
            ownerPlan: 'basic',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch,
      onReplaceUrl: (url) => replacedDoorUrls.push(url),
      trackDoorScan: () => {},
    });
    await doorCoordinator.navigate({
      slug: 'old-door-alias',
      searchParams: 'src=door&lang=en&utm_campaign=qr',
      langParam: 'en',
    });
    assert.deepEqual(replacedDoorUrls, [
      '/s/canonical-shop?src=door&lang=en&utm_campaign=qr',
    ]);

    const replacedMenuUrls: string[] = [];
    const menuCoordinator = createStorefrontMenuCoordinator({
      initialSlug: 'old-menu-alias',
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            shop: { id: 'shop-canon-1', slug: 'canonical-shop', supported_langs: ['vi', 'en'] },
            categories: [],
            items: [],
            tables: [],
            ownerPlan: 'basic',
            tableQrVerified: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch,
      onReplaceUrl: (url) => replacedMenuUrls.push(url),
      trackTableScan: () => {},
    });
    await menuCoordinator.navigate({
      slug: 'old-menu-alias',
      searchParams: 'src=table&tableId=t1&sig=abc&lang=en',
      tableId: 't1',
      sig: 'abc',
      langParam: 'en',
      srcParam: 'table',
    });
    assert.deepEqual(replacedMenuUrls, [
      '/s/canonical-shop/menu?src=table&tableId=t1&sig=abc&lang=en',
    ]);
  });
});

describe('Suite 32: Web Promotions hydration, shop-switch reset & flash-sale catalog race guard (shop-promotions.ts)', () => {
  test('32.1 Missing theme_config keys hydrate to disabled, neutral/empty copy and voucher, and safe defaults', () => {
    const todayIso = '2026-10-25';
    const hydrated = hydrateShopPromotionsState(undefined, todayIso);

    assert.deepEqual(hydrated.promoBanner, {
      enabled: false,
      badgeText: '🔥 ƯU ĐÃI ĐẶC BIỆT',
      title: '',
      subtitle: '',
      bgGradient: 'amber_rose',
      ctaText: 'Xem chi tiết',
      discountType: 'percent',
      discountValue: 15,
      minOrderAmount: 0,
      applyScope: 'all',
      selectedItemIds: [],
      voucherCode: '',
    });

    assert.deepEqual(hydrated.welcomePopup, {
      enabled: false,
      badgeText: '🎁 VOUCHER CHÀO MỪNG',
      title: '',
      content: '',
      imageUrl: '',
      voucherCode: '',
      ctaText: 'Nhận Ưu Đãi & Xem Menu',
    });

    assert.deepEqual(hydrated.flashSale, {
      enabled: false,
      badgeText: '⚡ FLASH SALE GIỜ VÀNG',
      title: 'Giờ Vàng Giá Sốc - Số Lượng Có Hạn',
      discountType: 'percent',
      discountValue: 25,
      startDate: todayIso,
      endDate: todayIso,
      startTime: '11:00',
      endTime: '22:00',
      itemIds: [],
    });
  });

  test('32.2 Switching from a configured shop to a shop without promoBanner, welcomePopup, or flashSale resets all promotion drafts', () => {
    const todayIso = '2026-10-25';
    const shopAState = hydrateShopPromotionsState(
      {
        primaryColor: '#10b981',
        layout: 'list',
        promoBanner: {
          enabled: true,
          badgeText: '🔥 HOT',
          title: 'Giảm 20% đơn từ 150k',
          subtitle: 'Áp dụng tại bàn',
          bgGradient: 'violet_fuchsia',
          ctaText: 'Đặt ngay',
          discountType: 'percent',
          discountValue: 20,
          minOrderAmount: 150000,
          applyScope: 'selected_items',
          selectedItemIds: ['item-a1', 'item-a2'],
          voucherCode: 'SHOPA20',
        },
        welcomePopup: {
          enabled: true,
          badgeText: '🎁 QUÀ TẶNG',
          title: 'Chào mừng đến Shop A',
          content: 'Nhập mã SHOPA20',
          imageUrl: 'https://example.com/a.jpg',
          voucherCode: 'SHOPA20',
          ctaText: 'Mở menu',
        },
        flashSale: {
          enabled: true,
          badgeText: '⚡ FLASH',
          title: 'Flash Sale Shop A',
          discountType: 'fixed_amount',
          discountValue: 30000,
          startDate: '2026-10-20',
          endDate: '2026-10-30',
          startTime: '14:00',
          endTime: '17:00',
          itemIds: ['item-a1', 'item-a2'],
        },
      },
      todayIso
    );

    assert.equal(shopAState.promoBanner.enabled, true);
    assert.equal(shopAState.promoBanner.voucherCode, 'SHOPA20');
    assert.equal(shopAState.welcomePopup.enabled, true);
    assert.equal(shopAState.flashSale.enabled, true);
    assert.deepEqual(shopAState.flashSale.itemIds, ['item-a1', 'item-a2']);

    // Switch to Shop B whose theme_config has no promoBanner, welcomePopup, or flashSale
    const shopBState = hydrateShopPromotionsState(
      {
        primaryColor: '#0ea5e9',
        layout: 'grid',
      },
      todayIso
    );

    assert.equal(shopBState.promoBanner.enabled, false);
    assert.equal(shopBState.promoBanner.title, '');
    assert.equal(shopBState.promoBanner.subtitle, '');
    assert.equal(shopBState.promoBanner.voucherCode, '');
    assert.equal(shopBState.promoBanner.minOrderAmount, 0);
    assert.deepEqual(shopBState.promoBanner.selectedItemIds, []);

    assert.equal(shopBState.welcomePopup.enabled, false);
    assert.equal(shopBState.welcomePopup.title, '');
    assert.equal(shopBState.welcomePopup.content, '');
    assert.equal(shopBState.welcomePopup.voucherCode, '');

    assert.equal(shopBState.flashSale.enabled, false);
    assert.equal(shopBState.flashSale.discountType, 'percent');
    assert.equal(shopBState.flashSale.discountValue, 25);
    assert.equal(shopBState.flashSale.startDate, todayIso);
    assert.equal(shopBState.flashSale.endDate, todayIso);
    assert.equal(shopBState.flashSale.startTime, '11:00');
    assert.equal(shopBState.flashSale.endTime, '22:00');
    assert.deepEqual(shopBState.flashSale.itemIds, []);
  });

  test('32.3 Flash-sale catalog prepopulation selects first 3 items of current shop while keeping flashSale disabled, and ignores delayed responses from previous shop', () => {
    const todayIso = '2026-10-25';
    const initialShopBFlash = normalizeShopFlashSaleConfig(undefined, todayIso);

    // Delayed catalog response from previous shop-a arrives while shop-b is active -> ignored
    const afterStaleShopAResponse = applyCatalogItemsToFlashSaleDraft({
      currentFlashSale: initialShopBFlash,
      savedFlashSale: undefined,
      fetchedItems: [
        { id: 'shop-a-item-1', shop_id: 'shop-a' },
        { id: 'shop-a-item-2', shop_id: 'shop-a' },
        { id: 'shop-a-item-3', shop_id: 'shop-a' },
      ],
      requestShopId: 'shop-a',
      activeShopId: 'shop-b',
      cancelled: false,
    });
    assert.deepEqual(afterStaleShopAResponse.itemIds, []);
    assert.equal(afterStaleShopAResponse.enabled, false);

    // Cancelled effect response -> ignored even if shop IDs match
    const afterCancelledResponse = applyCatalogItemsToFlashSaleDraft({
      currentFlashSale: initialShopBFlash,
      savedFlashSale: undefined,
      fetchedItems: [{ id: 'shop-b-item-1', shop_id: 'shop-b' }],
      requestShopId: 'shop-b',
      activeShopId: 'shop-b',
      cancelled: true,
    });
    assert.deepEqual(afterCancelledResponse.itemIds, []);

    // Current shop-b catalog response prepopulates first 3 items while keeping enabled: false
    const afterShopBResponse = applyCatalogItemsToFlashSaleDraft({
      currentFlashSale: initialShopBFlash,
      savedFlashSale: undefined,
      fetchedItems: [
        { id: 'shop-b-item-1', shop_id: 'shop-b' },
        { id: 'shop-b-item-2', shop_id: 'shop-b' },
        { id: 'shop-b-item-3', shop_id: 'shop-b' },
        { id: 'shop-b-item-4', shop_id: 'shop-b' },
      ],
      requestShopId: 'shop-b',
      activeShopId: 'shop-b',
      cancelled: false,
    });
    assert.deepEqual(afterShopBResponse.itemIds, [
      'shop-b-item-1',
      'shop-b-item-2',
      'shop-b-item-3',
    ]);
    assert.equal(afterShopBResponse.enabled, false);

    // When shop already has saved flashSale.itemIds, catalog prepopulation does not overwrite them
    const savedFlash = normalizeShopFlashSaleConfig(
      {
        enabled: true,
        title: 'Saved Flash',
        discountType: 'percent',
        discountValue: 30,
        itemIds: ['shop-b-item-4'],
      },
      todayIso
    );
    const afterSavedShopResponse = applyCatalogItemsToFlashSaleDraft({
      currentFlashSale: savedFlash,
      savedFlashSale: savedFlash,
      fetchedItems: [
        { id: 'shop-b-item-1', shop_id: 'shop-b' },
        { id: 'shop-b-item-2', shop_id: 'shop-b' },
      ],
      requestShopId: 'shop-b',
      activeShopId: 'shop-b',
      cancelled: false,
    });
    assert.deepEqual(afterSavedShopResponse.itemIds, ['shop-b-item-4']);
    assert.equal(afterSavedShopResponse.enabled, true);
  });

  test('32.4 DashboardPostsPage wires hydrateShopPromotionsState and applyCatalogItemsToFlashSaleDraft on activeShop changes', async () => {
    const fsMod = await import('node:fs');
    const pathMod = await import('node:path');
    const pageSource = fsMod.readFileSync(
      pathMod.join(
        process.cwd(),
        'src/app/(dashboard)/dashboard/posts/page.tsx'
      ),
      'utf8'
    );

    assert.match(pageSource, /hydrateShopPromotionsState\(activeShop\?\.theme_config\)/);
    assert.match(pageSource, /applyCatalogItemsToFlashSaleDraft\(/);
    assert.match(pageSource, /normalizeShopPromoBannerConfig\(/);
    assert.match(pageSource, /normalizeShopWelcomePopupConfig\(/);
    assert.match(pageSource, /normalizeShopFlashSaleConfig\(/);
    assert.match(pageSource, /resolveWelcomePopupPreviewConfig\(/);
  });

  test('32.5 resolveWelcomePopupPreviewConfig supplies localized preview fallback for empty/whitespace titles while preserving non-empty merchant title and draft fields without mutating draft', () => {
    // Empty or whitespace titles get preview fallback (localized VI/EN)
    const emptyVi = resolveWelcomePopupPreviewConfig({ title: '' }, 'vi');
    assert.equal(emptyVi.title, WELCOME_POPUP_PREVIEW_FALLBACK_TITLES.vi);
    assert.equal(emptyVi.enabled, true);

    const whitespaceVi = resolveWelcomePopupPreviewConfig({ title: '   \t  ' }, 'vi');
    assert.equal(whitespaceVi.title, WELCOME_POPUP_PREVIEW_FALLBACK_TITLES.vi);
    assert.equal(whitespaceVi.enabled, true);

    const emptyEn = resolveWelcomePopupPreviewConfig({ title: '' }, 'en');
    assert.equal(emptyEn.title, WELCOME_POPUP_PREVIEW_FALLBACK_TITLES.en);
    assert.equal(emptyEn.enabled, true);

    const whitespaceEn = resolveWelcomePopupPreviewConfig({ title: '   ' }, 'en');
    assert.equal(whitespaceEn.title, WELCOME_POPUP_PREVIEW_FALLBACK_TITLES.en);
    assert.equal(whitespaceEn.enabled, true);

    const undefinedConfig = resolveWelcomePopupPreviewConfig(undefined, 'vi');
    assert.equal(undefinedConfig.title, WELCOME_POPUP_PREVIEW_FALLBACK_TITLES.vi);
    assert.equal(undefinedConfig.enabled, true);

    // Non-empty titles remain intact
    const customVi = resolveWelcomePopupPreviewConfig(
      { title: 'Quán Giảm 30% Hôm Nay' },
      'vi'
    );
    assert.equal(customVi.title, 'Quán Giảm 30% Hôm Nay');

    const customEn = resolveWelcomePopupPreviewConfig(
      { title: 'Grand Opening Special' },
      'en'
    );
    assert.equal(customEn.title, 'Grand Opening Special');

    // Existing fields are preserved and source draft is not mutated
    const originalDraft = Object.freeze({
      enabled: false,
      badgeText: '🎁 ƯU ĐÃI TẾT',
      title: '   ',
      content: 'Nhận lì xì 50k khi gọi món',
      imageUrl: 'https://images.unsplash.com/promo-banner.jpg',
      voucherCode: 'LIXI50K',
      ctaText: 'Xem thực đơn ngay',
    });

    const resolved = resolveWelcomePopupPreviewConfig(originalDraft, 'vi');
    assert.equal(resolved.enabled, true);
    assert.equal(resolved.title, WELCOME_POPUP_PREVIEW_FALLBACK_TITLES.vi);
    assert.equal(resolved.badgeText, '🎁 ƯU ĐÃI TẾT');
    assert.equal(resolved.content, 'Nhận lì xì 50k khi gọi món');
    assert.equal(resolved.imageUrl, 'https://images.unsplash.com/promo-banner.jpg');
    assert.equal(resolved.voucherCode, 'LIXI50K');
    assert.equal(resolved.ctaText, 'Xem thực đơn ngay');

    // Verify draft was not mutated
    assert.equal(originalDraft.enabled, false);
    assert.equal(originalDraft.title, '   ');
    assert.equal(originalDraft.voucherCode, 'LIXI50K');
  });
});

// ============================================================================
// SUITE 33: EMPTY & ZERO ANALYTICS STATS REGRESSION
// ============================================================================
describe('Suite 33: computeShopRevenueAndInventoryStats zero/empty regression', () => {
  test('33.1 computeShopRevenueAndInventoryStats(..., []) returns zero counts, amounts, and percentages for an empty shop', () => {
    const stats = computeShopRevenueAndInventoryStats('shop-empty-test', [], []);

    assert.equal(stats.todayRevenue, 0);
    assert.equal(stats.totalRevenue, 0);
    assert.equal(stats.todayOrdersCount, 0);
    assert.equal(stats.totalOrdersCount, 0);
    assert.equal(stats.newOrdersCount, 0);
    assert.equal(stats.preparingOrdersCount, 0);
    assert.equal(stats.completedOrdersCount, 0);
    assert.equal(stats.avgOrderValue, 0);
    assert.equal(stats.lowStockCount, 0);
    assert.equal(stats.outOfStockCount, 0);

    assert.deepEqual(stats.paymentBreakdown, {
      vietqr: { count: 0, revenue: 0, percentage: 0 },
      cash: { count: 0, revenue: 0, percentage: 0 },
    });
    assert.deepEqual(stats.sourceBreakdown, {
      qr_table: { count: 0, revenue: 0, percentage: 0 },
      counter_pos: { count: 0, revenue: 0, percentage: 0 },
    });

    assert.equal(stats.hourlyBreakdown.length, 6);
    for (const slot of stats.hourlyBreakdown) {
      assert.equal(slot.orders, 0, `Expected 0 orders for slot ${slot.slot}`);
      assert.equal(slot.revenue, 0, `Expected 0 revenue for slot ${slot.slot}`);
      assert.equal(
        slot.percentage,
        0,
        `Expected 0% for empty slot ${slot.slot}`
      );
    }
  });

  test('33.2 computeShopRevenueAndInventoryStats returns zero payment/source percentages when orders are unpaid and preserves percentages for paid orders', () => {
    const unpaidOrder: ShopOrder = {
      id: 'ord-unpaid-1',
      shop_id: 'shop-stats-test',
      order_code: 'ORD-001',
      table_label: 'Bàn 1',
      customer_note: '',
      visitor_lang: 'vi',
      source: 'qr_table',
      status: 'new',
      payment_method: 'vietqr',
      payment_status: 'unpaid',
      subtotal_amount: 120000,
      discount_amount: 0,
      total_amount: 120000,
      items: [],
      created_at: '2026-10-25T03:00:00.000Z',
      updated_at: '2026-10-25T03:00:00.000Z',
    };

    const unpaidStats = computeShopRevenueAndInventoryStats(
      'shop-stats-test',
      [],
      [unpaidOrder]
    );
    assert.equal(unpaidStats.totalOrdersCount, 1);
    assert.equal(unpaidStats.totalRevenue, 0);
    assert.equal(unpaidStats.paymentBreakdown.vietqr.percentage, 0);
    assert.equal(unpaidStats.paymentBreakdown.cash.percentage, 0);
    assert.equal(unpaidStats.sourceBreakdown.qr_table.percentage, 0);
    assert.equal(unpaidStats.sourceBreakdown.counter_pos.percentage, 0);

    const paidOrders: ShopOrder[] = [
      {
        ...unpaidOrder,
        id: 'ord-paid-vq',
        status: 'completed',
        payment_status: 'paid',
        payment_method: 'vietqr',
        source: 'qr_table',
        total_amount: 150000,
        subtotal_amount: 150000,
        created_at: '2026-10-25T03:30:00.000Z', // 10:30 ICT -> 09h-12h
      },
      {
        ...unpaidOrder,
        id: 'ord-paid-cash',
        status: 'completed',
        payment_status: 'paid',
        payment_method: 'cash',
        source: 'counter_pos',
        total_amount: 50000,
        subtotal_amount: 50000,
        created_at: '2026-10-25T11:30:00.000Z', // 18:30 ICT -> 18h-21h
      },
    ];

    const paidStats = computeShopRevenueAndInventoryStats(
      'shop-stats-test',
      [],
      paidOrders
    );
    assert.equal(paidStats.totalRevenue, 200000);
    assert.equal(paidStats.paymentBreakdown.vietqr.percentage, 75);
    assert.equal(paidStats.paymentBreakdown.cash.percentage, 25);
    assert.equal(paidStats.sourceBreakdown.qr_table.percentage, 50);
    assert.equal(paidStats.sourceBreakdown.counter_pos.percentage, 50);

    const middaySlot = paidStats.hourlyBreakdown.find(
      (s) => s.slot === '09h-12h'
    );
    const eveningSlot = paidStats.hourlyBreakdown.find(
      (s) => s.slot === '18h-21h'
    );
    const morningSlot = paidStats.hourlyBreakdown.find(
      (s) => s.slot === '06h-09h'
    );
    assert.equal(middaySlot?.percentage, 100);
    assert.equal(eveningSlot?.percentage, 33);
    assert.equal(morningSlot?.percentage, 0);
  });
});
