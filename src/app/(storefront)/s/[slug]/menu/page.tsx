'use client';

import React, {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  Search,
  X,
  Gift,
  ShoppingBag,
  AlertTriangle,
  RefreshCw,
  Lock,
  Clock,
} from 'lucide-react';
import {
  CartSelection,
  CatalogItem,
  ServiceRequestType,
  ShopOrder,
  SupportedLocale,
} from '@/types/qlaok';
import {
  checkShopOpenStatus,
  formatCurrency,
  formatTableLabel,
  getGuestOrderLabels,
  getTableServiceRequestLabels,
  localizeStorefrontTableError,
  tField,
  UI_LABELS,
} from '@/lib/i18n-helper';
import {
  buildStorefrontMenuUrl,
  buildStorefrontTableQueryKey,
  buildStorefrontTakeawayUrl,
  canUseStorefrontTableServiceActions,
  filterSelectableTables,
  resolveStorefrontMenuTableState,
  shouldRefreshStorefrontCatalog,
  STOREFRONT_MENU_POLL_INTERVAL_MS,
  STOREFRONT_MENU_STALE_REFRESH_MS,
  type StorefrontTableChoice,
} from '@/lib/table-helpers';
import {
  createStorefrontMenuCoordinator,
  isCanonicalizingLoadedShop,
  normalizeStorefrontSlug,
  resolveStorefrontMenuRenderState,
  StorefrontMenuCoordinatorContext,
  type StorefrontMenuCoordinator,
} from '@/lib/storefront-navigation-state';
import { isLightColor } from '@/lib/theme-contrast';
import { isFlashSaleActiveNow } from '@/lib/order-pricing';
import { refreshCartCatalog } from '@/lib/storefront-cart-refresh';
import { LanguageSwitcher } from '@/components/storefront/LanguageSwitcher';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { VerticalRenderer } from '@/components/storefront/VerticalRenderer';
import { ItemDetailDrawer } from '@/components/storefront/ItemDetailDrawer';
import { ShowToStaffModal } from '@/components/storefront/ShowToStaffModal';
import {
  calculateOrderPromoDiscount,
  getItemEffectivePrice,
  getStorefrontBackgroundProps,
  PROMO_LOCALE_TEXT,
  StorefrontFlashSaleSection,
  StorefrontPromoBanner,
  StorefrontWelcomePopup,
} from '@/components/storefront/StorefrontCustomDecor';
import {
  appendStorefrontReadOnlyPreviewParam,
  getStorefrontReadOnlyCopy,
  isStorefrontReadOnlyPreview,
} from '@/lib/storefront-preview';
import {
  StorefrontReadOnlyBar,
  useStorefrontReadOnlyGuard,
} from '@/components/storefront/StorefrontReadOnlyBar';

/** Persisted guest active order (per shop) so tracker / edit / VietQR survive reloads. */
interface StoredGuestOrder {
  orderId: string;
  trackingToken: string;
  orderCode: string;
  savedAt: number;
}

const GUEST_ORDER_STORAGE_PREFIX = 'qlaok_guest_order_';
const GUEST_ORDER_MAX_AGE_MS = 12 * 60 * 60 * 1000;

function guestOrderStorageKey(shopId: string) {
  return `${GUEST_ORDER_STORAGE_PREFIX}${shopId}`;
}

function readStoredGuestOrder(shopId: string): StoredGuestOrder | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(guestOrderStorageKey(shopId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredGuestOrder>;
    if (
      typeof parsed?.orderId !== 'string' ||
      typeof parsed?.trackingToken !== 'string' ||
      !parsed.orderId ||
      !parsed.trackingToken
    ) {
      return null;
    }
    if (
      typeof parsed.savedAt === 'number' &&
      Date.now() - parsed.savedAt > GUEST_ORDER_MAX_AGE_MS
    ) {
      window.localStorage.removeItem(guestOrderStorageKey(shopId));
      return null;
    }
    return {
      orderId: parsed.orderId,
      trackingToken: parsed.trackingToken,
      orderCode: typeof parsed.orderCode === 'string' ? parsed.orderCode : '',
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

function writeStoredGuestOrder(shopId: string, order: ShopOrder) {
  if (typeof window === 'undefined' || !order.id || !order.tracking_token) return;
  try {
    const existing = readStoredGuestOrder(shopId);
    const payload: StoredGuestOrder = {
      orderId: order.id,
      trackingToken: order.tracking_token,
      orderCode: order.order_code || '',
      savedAt:
        existing && existing.orderId === order.id ? existing.savedAt : Date.now(),
    };
    window.localStorage.setItem(
      guestOrderStorageKey(shopId),
      JSON.stringify(payload)
    );
  } catch {
    // storage unavailable (private mode / quota) — tracker still works in-memory
  }
}

function clearStoredGuestOrder(shopId: string) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(guestOrderStorageKey(shopId));
  } catch {
    // ignore
  }
}

export default function StorefrontMenuPage() {
  const params = useParams<{ slug: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const slug = params?.slug || 'pho-hoi-an';
  const searchParamsString = searchParams.toString();

  const qrTableIdParam = searchParams.get('tableId');
  const qrTableSigParam = searchParams.get('sig');
  const qrTableParam = searchParams.get('table');
  const langParam = searchParams.get('lang');
  const srcParam = searchParams.get('src');
  const isReadOnlyPreview = isStorefrontReadOnlyPreview(searchParams);

  useStorefrontReadOnlyGuard(isReadOnlyPreview);

  const routerRef = useRef(router);
  routerRef.current = router;

  const injectedCoordinator = useContext(StorefrontMenuCoordinatorContext);
  const ownedCoordinatorRef = useRef<StorefrontMenuCoordinator | null>(null);
  if (!injectedCoordinator && !ownedCoordinatorRef.current) {
    ownedCoordinatorRef.current = createStorefrontMenuCoordinator({
      initialSlug: slug,
      readOnlyPreview: isReadOnlyPreview,
      onReplaceUrl: (url) => routerRef.current.replace(url),
    });
  }
  const coordinator = injectedCoordinator ?? ownedCoordinatorRef.current!;

  const snapshot = useSyncExternalStore(
    coordinator.subscribe,
    coordinator.getSnapshot,
    coordinator.getSnapshot
  );
  const {
    shop,
    categories,
    items,
    tables,
    tablesLoadError,
    tableQrVerification,
    allowedLangs,
    locale,
    isLoading: loading,
    isPromoPopupOpen,
  } = resolveStorefrontMenuRenderState(snapshot, {
    slug,
    tableId: qrTableIdParam,
    sig: qrTableSigParam,
  });

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
    }
  }, [locale]);

  const [selectedCategoryId, setSelectedCategoryId] = useState<string | 'all'>(
    'all'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [activeItem, setActiveItem] = useState<CatalogItem | null>(null);
  const [cart, setCart] = useState<CartSelection[]>([]);
  const [isStaffModalOpen, setIsStaffModalOpen] = useState(false);
  const [lastOrder, setLastOrder] = useState<ShopOrder | null>(null);
  const [editingOrder, setEditingOrder] = useState<ShopOrder | null>(null);
  const [userTableChoice, setUserTableChoice] =
    useState<StorefrontTableChoice | null>(null);
  const [submittingServiceRequest, setSubmittingServiceRequest] =
    useState<ServiceRequestType | null>(null);
  const [serviceRequestFeedback, setServiceRequestFeedback] = useState<{
    kind: 'sent' | 'deduplicated' | 'error';
    requestType: ServiceRequestType;
    tableLabel: string;
  } | null>(null);
  // Minute ticker so the opening-hours banner flips without a reload
  const [clockTick, setClockTick] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setClockTick(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const currentTableQueryKey = useMemo(
    () =>
      buildStorefrontTableQueryKey({
        shopSlug: slug,
        tableId: qrTableIdParam,
        sig: qrTableSigParam,
        table: qrTableParam,
      }),
    [slug, qrTableIdParam, qrTableSigParam, qrTableParam]
  );

  const activeSlugRef = useRef(slug);
  activeSlugRef.current = slug;

  const previousSlugRef = useRef(slug);
  const previousTableQueryKeyRef = useRef(currentTableQueryKey);
  const restoredOrderShopRef = useRef<string | null>(null);

  // Reset shop-scoped cart/order/modal/selection state when navigating to a different shop slug,
  // and clear stale manual table choice / feedback when table query params change on the same slug.
  useEffect(() => {
    const prevNormalized = normalizeStorefrontSlug(previousSlugRef.current);
    const nextNormalized = normalizeStorefrontSlug(slug);
    const slugChanged = prevNormalized !== nextNormalized;
    const tableQueryChanged =
      previousTableQueryKeyRef.current !== currentTableQueryKey;

    if (slugChanged) {
      const currentSnapshot = coordinator.getSnapshot();
      const isCanonicalizingSameShop =
        isCanonicalizingLoadedShop({
          shop: currentSnapshot.shop,
          resolvedRequestSlug: currentSnapshot.resolvedRequestSlug,
          previousSlug: prevNormalized,
          nextSlug: nextNormalized,
        }) ||
        normalizeStorefrontSlug(currentSnapshot.shop?.slug) === nextNormalized;

      previousSlugRef.current = slug;
      previousTableQueryKeyRef.current = currentTableQueryKey;

      if (isCanonicalizingSameShop) {
        return;
      }

      restoredOrderShopRef.current = null;
      setCart([]);
      setLastOrder(null);
      setEditingOrder(null);
      setUserTableChoice(null);
      setServiceRequestFeedback(null);
      setSubmittingServiceRequest(null);
      setSelectedCategoryId('all');
      setSearchQuery('');
      setActiveItem(null);
      setIsStaffModalOpen(false);
      return;
    }

    if (tableQueryChanged) {
      previousTableQueryKeyRef.current = currentTableQueryKey;
      setUserTableChoice(null);
      setServiceRequestFeedback(null);
    }
  }, [coordinator, slug, currentTableQueryKey]);

  useEffect(() => {
    void coordinator.navigate({
      slug,
      searchParams: searchParamsString,
      tableId: qrTableIdParam,
      sig: qrTableSigParam,
      table: qrTableParam,
      langParam,
      srcParam,
    });
  }, [
    coordinator,
    slug,
    searchParamsString,
    qrTableIdParam,
    qrTableSigParam,
    qrTableParam,
    langParam,
    srcParam,
  ]);

  useEffect(() => {
    return () => {
      coordinator.cancelInFlight();
    };
  }, [coordinator]);

  useEffect(() => {
    const refreshIfEligible = (minAgeMs: number) => {
      const visibilityState =
        typeof document !== 'undefined' ? document.visibilityState : 'visible';
      const isOnline =
        typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
          ? navigator.onLine
          : true;
      if (
        shouldRefreshStorefrontCatalog({
          visibilityState,
          isOnline,
          isFetchInFlight: coordinator.isFetchInFlight(),
          lastFetchedAtMs: coordinator.getLastFetchedAtMs(),
          nowMs: Date.now(),
          minAgeMs,
        })
      ) {
        void coordinator.refresh();
      }
    };

    let bc: BroadcastChannel | null = null;
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      bc = new BroadcastChannel('qlaok_realtime_sync');
      bc.onmessage = () => {
        void coordinator.refresh();
      };
    }

    const handleVisibilityOrFocus = () => {
      refreshIfEligible(STOREFRONT_MENU_STALE_REFRESH_MS);
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleVisibilityOrFocus);
      window.addEventListener('online', handleVisibilityOrFocus);
    }

    const interval = setInterval(() => {
      refreshIfEligible(STOREFRONT_MENU_POLL_INTERVAL_MS);
    }, STOREFRONT_MENU_POLL_INTERVAL_MS);

    return () => {
      if (bc) bc.close();
      if (typeof document !== 'undefined') {
        document.removeEventListener(
          'visibilitychange',
          handleVisibilityOrFocus
        );
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleVisibilityOrFocus);
        window.removeEventListener('online', handleVisibilityOrFocus);
      }
      clearInterval(interval);
    };
  }, [coordinator]);

  // Refresh catalog/table availability when opening the order modal if data is stale
  useEffect(() => {
    if (!isStaffModalOpen) return;
    const visibilityState =
      typeof document !== 'undefined' ? document.visibilityState : 'visible';
    const isOnline =
      typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
        ? navigator.onLine
        : true;
    if (
      shouldRefreshStorefrontCatalog({
        visibilityState,
        isOnline,
        isFetchInFlight: coordinator.isFetchInFlight(),
        lastFetchedAtMs: coordinator.getLastFetchedAtMs(),
        nowMs: Date.now(),
        minAgeMs: STOREFRONT_MENU_STALE_REFRESH_MS,
      })
    ) {
      void coordinator.refresh();
    }
  }, [isStaffModalOpen, coordinator]);

  const currentShopId = shop?.id ?? null;

  const refreshCatalog = useCallback(() => {
    void coordinator.refresh();
  }, [coordinator]);

  const setLocale = useCallback(
    (nextLocale: SupportedLocale) => {
      coordinator.setLocale(nextLocale);
    },
    [coordinator]
  );

  const setIsPromoPopupOpen = useCallback(
    (open: boolean) => {
      coordinator.setPromoPopupOpen(open);
    },
    [coordinator]
  );

  // Active tables sorted for display
  const activeTables = useMemo(() => {
    if (!currentShopId) return [];
    return filterSelectableTables(tables, currentShopId);
  }, [tables, currentShopId]);

  // Resolve QR table parameters (?tableId=...&sig=... or ?table=...) and table lock
  // scoped to the exact current shop/slug + tableId + sig so stale or in-flight responses never lock a table.
  const tableState = useMemo(
    () =>
      resolveStorefrontMenuTableState({
        shopSlug: slug,
        shopId: currentShopId,
        tables: activeTables,
        qrTableIdParam,
        qrTableSigParam,
        qrTableParam,
        verification: tableQrVerification,
        userTableChoice,
        locale,
      }),
    [
      slug,
      currentShopId,
      activeTables,
      qrTableIdParam,
      qrTableSigParam,
      qrTableParam,
      tableQrVerification,
      userTableChoice,
      locale,
    ]
  );

  const lockedTable = tableState.lockedTable;

  const localizedTablesLoadError = useMemo(
    () => localizeStorefrontTableError(tablesLoadError, locale),
    [tablesLoadError, locale]
  );

  const handleSelectTableChoice = useCallback(
    (selection: {
      tableId: string | null;
      tableLabel: string;
      isTakeaway: boolean;
    }) => {
      if (lockedTable) return;

      setUserTableChoice({
        shopSlug: slug,
        tableQueryKey: currentTableQueryKey,
        tableId: selection.tableId,
        tableLabel: selection.tableLabel,
        isTakeaway: selection.isTakeaway,
      });

      if (selection.isTakeaway) {
        const nextUrl = buildStorefrontTakeawayUrl({
          shopSlug: slug,
          searchParams: searchParamsString,
          locale: shop ? locale : undefined,
        });
        const currentUrl = buildStorefrontMenuUrl({
          shopSlug: slug,
          searchParams: searchParamsString,
        });
        if (nextUrl !== currentUrl) {
          routerRef.current.replace(nextUrl, { scroll: false });
        }
      }
    },
    [lockedTable, slug, currentTableQueryKey, searchParamsString, shop, locale]
  );

  // Restore a persisted guest order (per shop) after reload so tracker/edit/VietQR survive
  useEffect(() => {
    if (isReadOnlyPreview) return;
    if (!shop?.id || restoredOrderShopRef.current === shop.id) return;
    restoredOrderShopRef.current = shop.id;
    const stored = readStoredGuestOrder(shop.id);
    if (!stored) return;
    const shopId = shop.id;
    const requestSlug = normalizeStorefrontSlug(slug);
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch(
          `/api/orders?orderId=${encodeURIComponent(stored.orderId)}`,
          {
            headers: { 'x-tracking-token': stored.trackingToken },
            cache: 'no-store',
            signal: controller.signal,
          }
        );
        if (res.status === 403 || res.status === 404) {
          clearStoredGuestOrder(shopId);
          return;
        }
        if (!res.ok) return;
        const data = await res.json();
        if (!data?.order || data.order.shop_id !== shopId) {
          clearStoredGuestOrder(shopId);
          return;
        }
        if (normalizeStorefrontSlug(activeSlugRef.current) !== requestSlug) {
          return;
        }
        setLastOrder((prev) =>
          prev ? prev : { ...data.order, tracking_token: stored.trackingToken }
        );
      } catch {
        // offline / aborted — keep stored order for the next load
      }
    })();
    return () => controller.abort();
  }, [isReadOnlyPreview, shop?.id, slug]);

  // Persist the active guest order whenever it changes
  useEffect(() => {
    if (isReadOnlyPreview) return;
    if (!shop?.id || !lastOrder?.id || !lastOrder.tracking_token) return;
    if (lastOrder.shop_id && lastOrder.shop_id !== shop.id) return;
    writeStoredGuestOrder(shop.id, lastOrder);
  }, [isReadOnlyPreview, shop?.id, lastOrder]);

  const handleDismissGuestOrder = useCallback(() => {
    if (!isReadOnlyPreview && shop?.id) clearStoredGuestOrder(shop.id);
    setLastOrder(null);
    setEditingOrder(null);
  }, [isReadOnlyPreview, shop?.id]);

  const handleClosePopup = useCallback(() => {
    coordinator.closePromoPopup();
  }, [coordinator]);

  // Reprice an open menu/cart as the sale crosses a schedule boundary.
  const [flashSaleClock, setFlashSaleClock] = useState(() => Date.now());
  useEffect(() => {
    const sale = shop?.theme_config?.flashSale;
    let wasActive = isFlashSaleActiveNow(sale);
    setFlashSaleClock(Date.now());
    if (!sale?.enabled) return;
    const timer = setInterval(() => {
      const active = isFlashSaleActiveNow(sale);
      if (active !== wasActive) {
        wasActive = active;
        setFlashSaleClock(Date.now());
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [shop?.theme_config?.flashSale]);

  // Compute effective items with Flash Sale / Selected Item Discounts applied
  const effectiveItems: CatalogItem[] = useMemo(() => {
    if (!shop) return items;
    return items.map((rawItem) => {
      const eff = getItemEffectivePrice(rawItem, shop, new Date(flashSaleClock));
      if (eff.finalPrice !== rawItem.price) {
        return {
          ...rawItem,
          price: eff.finalPrice,
          compare_at_price: eff.originalPrice || rawItem.price,
        };
      }
      return rawItem;
    });
  }, [items, shop, flashSaleClock]);

  // Keep cart item prices/snapshots synced with latest effective catalog without resetting cart
  useEffect(() => {
    if (effectiveItems.length === 0) return;
    setCart((prev) => refreshCartCatalog(prev, effectiveItems));
  }, [effectiveItems]);

  const handleOpenItem = (item: CatalogItem) => {
    const effItem =
      effectiveItems.find((ei) => ei.id === item.id) || item;
    setActiveItem(effItem);
    if (shop && !isReadOnlyPreview) {
      fetch('/api/analytics/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shop_id: shop.id,
          event_type: 'item_view',
          item_id: item.id,
          visitor_lang: locale,
        }),
      }).catch(() => {});
    }
  };

  const handleQuickAdd = (item: CatalogItem, e: React.MouseEvent) => {
    e.stopPropagation();
    const effItem =
      effectiveItems.find((ei) => ei.id === item.id) || item;
    const hasOptions = Boolean(
      effItem.options_json && effItem.options_json.length > 0
    );
    if (hasOptions) {
      handleOpenItem(effItem);
      return;
    }

    setCart((prev) => {
      const existingIdx = prev.findIndex(
        (entry) =>
          entry.item.id === effItem.id &&
          entry.selectedChoices.length === 0 &&
          !entry.customNote &&
          (!entry.quickTags || entry.quickTags.length === 0)
      );
      if (existingIdx !== -1) {
        const updated = [...prev];
        updated[existingIdx] = {
          ...updated[existingIdx],
          item: effItem,
          quantity: updated[existingIdx].quantity + 1,
        };
        return updated;
      }
      return [
        ...prev,
        {
          item: effItem,
          quantity: 1,
          selectedChoices: [],
          customNote: '',
          quickTags: [],
        },
      ];
    });
  };

  const handleAddFromDrawer = (selection: CartSelection) => {
    setCart((prev) => [...prev, selection]);
  };

  const handleUpdateQuantity = (index: number, delta: number) => {
    setCart((prev) => {
      const updated = [...prev];
      const nextQty = updated[index].quantity + delta;
      if (nextQty <= 0) {
        updated.splice(index, 1);
      } else {
        updated[index] = { ...updated[index], quantity: nextQty };
      }
      return updated;
    });
  };

  const handleHydrateOrderIntoCart = (order: ShopOrder) => {
    setEditingOrder(order);
    const hydratedCart: CartSelection[] = (order.items || []).map((li, idx) => {
      const matchedItem =
        effectiveItems.find((it) => it.id === li.item_id) ||
        effectiveItems.find((it) => it.name_i18n.vi === li.name_vi);

      const fallbackItem: CatalogItem = matchedItem || {
        id: li.item_id || `custom-${idx}`,
        shop_id: order.shop_id,
        category_id: categories[0]?.id || 'default',
        name_i18n: li.name_i18n || { vi: li.name_vi },
        desc_i18n: { vi: '' },
        price: Number(li.unit_price) || 0,
        options_json: [],
        is_available: true,
        is_featured: false,
        view_count: 0,
        sort_order: 999,
      };

      const rawChoices = Array.isArray(li.selected_choices)
        ? li.selected_choices
        : [];
      const selectedChoices = rawChoices.map((raw, cIdx) => {
        if (typeof raw === 'string') {
          return {
            id: `choice-${cIdx}`,
            label_i18n: { vi: raw },
            extra_price: 0,
          };
        }
        const labelVi = raw?.label_vi || raw?.label_i18n?.vi || '';
        return {
          id: raw?.id || `choice-${cIdx}`,
          ...(raw?.group_id ? { group_id: raw.group_id } : {}),
          label_i18n: raw?.label_i18n || { vi: labelVi },
          extra_price: Number(raw?.extra_price) || 0,
        };
      });

      return {
        item: fallbackItem,
        quantity: Math.max(1, Number(li.quantity) || 1),
        selectedChoices,
        customNote: li.custom_note || '',
        quickTags: Array.isArray(li.quick_tags) ? li.quick_tags : [],
      };
    });

    setCart(hydratedCart);
    setIsStaffModalOpen(true);
  };

  const labels = UI_LABELS[locale] || UI_LABELS.vi;
  const readOnlyCopy = getStorefrontReadOnlyCopy(locale);

  if (loading) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-8 space-y-3">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-emerald-500 border-t-transparent" />
        <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
          {labels.loadingMenu}
        </p>
      </div>
    );
  }

  if (!shop) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-8 text-center space-y-3">
        <h1 className="text-base font-bold text-slate-900 dark:text-slate-100">
          {labels.menuNotFoundTitle}
        </h1>
        {isReadOnlyPreview ? (
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {readOnlyCopy.notFoundPreviewHint}
          </p>
        ) : (
          <Link
            href="/explore"
            className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white"
          >
            {labels.backToExplore}
          </Link>
        )}
      </div>
    );
  }

  const primaryColor = shop.theme_config?.primaryColor || '#10b981';
  const isLightPrimary = isLightColor(primaryColor);
  const bgProps = getStorefrontBackgroundProps(shop);
  const guestLabels = getGuestOrderLabels(locale);
  const serviceReqLabels = getTableServiceRequestLabels(locale);
  const openStatus = checkShopOpenStatus(shop.opening_hours, {
    now: new Date(clockTick),
  });
  const isShopClosed = !openStatus.isOpen;
  const canUseTableServiceActions = canUseStorefrontTableServiceActions({
    lockedTable,
    tableQrVerified: tableState.tableQrVerified,
    isTakeawaySelected: tableState.isTakeawaySelected,
    error: tableState.error,
    qrTableSigParam,
  });

  const handleSubmitServiceRequest = async (requestType: ServiceRequestType) => {
    if (
      isReadOnlyPreview ||
      !canUseTableServiceActions ||
      !lockedTable ||
      !shop?.id ||
      !qrTableSigParam ||
      submittingServiceRequest
    ) {
      return;
    }

    const requestSlug = normalizeStorefrontSlug(slug);
    setSubmittingServiceRequest(requestType);
    try {
      const res = await fetch('/api/service-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shop_id: shop.id,
          table_id: lockedTable.id,
          table_qr_sig: qrTableSigParam.trim(),
          request_type: requestType,
          visitor_lang: locale,
        }),
      });
      const data = await res.json().catch(() => null);
      if (normalizeStorefrontSlug(activeSlugRef.current) !== requestSlug) {
        return;
      }
      if (!res.ok || !data?.serviceRequest) {
        setServiceRequestFeedback({
          kind: 'error',
          requestType,
          tableLabel: lockedTable.name,
        });
        return;
      }

      setServiceRequestFeedback({
        kind: data.deduplicated ? 'deduplicated' : 'sent',
        requestType,
        tableLabel: data.serviceRequest.table_label || lockedTable.name,
      });

      if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
        try {
          const bc = new BroadcastChannel('qlaok_realtime_sync');
          bc.postMessage({
            type: 'service_request_created',
            shopId: shop.id,
            serviceRequestId: data.serviceRequest.id,
          });
          bc.close();
        } catch {
          // ignore
        }
      }
    } catch {
      if (normalizeStorefrontSlug(activeSlugRef.current) !== requestSlug) {
        return;
      }
      setServiceRequestFeedback({
        kind: 'error',
        requestType,
        tableLabel: lockedTable.name,
      });
    } finally {
      if (normalizeStorefrontSlug(activeSlugRef.current) === requestSlug) {
        setSubmittingServiceRequest(null);
      }
    }
  };
  const hasActivePopup = Boolean(
    shop.theme_config?.welcomePopup?.enabled &&
      shop.theme_config?.welcomePopup?.title?.trim()
  );

  const totalItemsCount = cart.reduce((sum, c) => sum + c.quantity, 0);
  const subtotalCartAmount = cart.reduce((sum, entry) => {
    const extra = entry.selectedChoices.reduce(
      (s, c) => s + (c.extra_price || 0),
      0
    );
    return sum + (entry.item.price + extra) * entry.quantity;
  }, 0);

  const promoCalc = calculateOrderPromoDiscount(
    cart.map((entry) => {
      const extra = entry.selectedChoices.reduce(
        (s, c) => s + (c.extra_price || 0),
        0
      );
      return {
        item: entry.item,
        quantity: entry.quantity,
        lineTotal: (entry.item.price + extra) * entry.quantity,
      };
    }),
    shop,
    locale
  );
  const totalCartAmount = Math.max(
    0,
    subtotalCartAmount - promoCalc.discountAmount
  );

  const bottomCtaText =
    shop.vertical === 'service'
      ? labels.bottomCtaService
      : shop.vertical === 'retail'
        ? labels.bottomCtaRetail
        : labels.bottomCtaFnb;

  return (
    <div
      className={`flex flex-1 flex-col min-h-screen ${bgProps.containerClass}`}
    >
      {bgProps.backgroundLayer}

      {isReadOnlyPreview && <StorefrontReadOnlyBar locale={locale} />}

      {/* Top Header with Back to Store Info, Theme Toggle & Compact Language Dropdown */}
      <header
        style={{ backgroundColor: primaryColor }}
        className={`sticky top-0 z-30 shadow-xs backdrop-blur-md border-b transition-colors ${
          isLightPrimary
            ? 'border-black/10 text-black'
            : 'border-white/15 text-white'
        }`}
      >
        <div className="flex items-center justify-between gap-2 px-3.5 pt-2.5 pb-2">
          <div className="flex items-center gap-2 min-w-0">
            <Link
              href={appendStorefrontReadOnlyPreviewParam(
                `/s/${shop.slug}?lang=${locale}`,
                isReadOnlyPreview
              )}
              className="flex items-center gap-2 min-w-0"
            >
              <div
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition ${
                  isLightPrimary
                    ? 'bg-black/10 text-slate-950 hover:bg-black/15'
                    : 'bg-black/25 text-white hover:bg-black/35'
                }`}
              >
                <ArrowLeft className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <h1
                  className={`truncate text-sm font-extrabold leading-tight ${
                    isLightPrimary ? 'text-black' : 'text-white'
                  }`}
                >
                  {shop.name}
                </h1>
                <p
                  className={`truncate text-[11px] font-medium ${
                    isLightPrimary ? 'text-black' : 'text-white'
                  }`}
                >
                  {labels.backToStore}
                  {shop.wifi_info?.ssid ? ` • 📶 ${shop.wifi_info.ssid}` : ''}
                </p>
              </div>
            </Link>

            {hasActivePopup && (
              <button
                type="button"
                onClick={() => setIsPromoPopupOpen(true)}
                className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-extrabold shadow-2xs transition ${
                  isLightPrimary
                    ? 'bg-white text-rose-700 hover:bg-slate-50 border border-black/10'
                    : 'bg-black/25 text-white hover:bg-black/35 border border-white/25'
                }`}
              >
                <Gift className={`h-3 w-3 ${isLightPrimary ? 'text-rose-600' : 'text-white'}`} />
                <span>{labels.promosShort}</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <ThemeToggle compact persistPreference={!isReadOnlyPreview} />
            <LanguageSwitcher
              currentLocale={locale}
              supportedLangs={allowedLangs}
              onChange={setLocale}
              compact
              persistPreference={!isReadOnlyPreview}
            />
          </div>
        </div>

        {/* Configured Table / Takeaway Selector Bar (locked when a valid QR tableId is present) */}
        {lockedTable ? (
          <div
            data-testid="menu-table-locked-bar"
            className="px-3.5 pb-2 space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className={`shrink-0 text-[11px] font-bold mr-0.5 ${
                    isLightPrimary ? 'text-black' : 'text-white'
                  }`}
                >
                  {labels.tableSelectorLabel}
                </span>
                <span
                  data-testid="menu-table-locked-chip"
                  className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-bold shadow-2xs ${
                    isLightPrimary
                      ? 'border border-slate-950 bg-slate-950 text-white'
                      : 'border border-white/30 bg-white text-slate-950'
                  }`}
                >
                  <Lock className="h-3 w-3" />
                  <span>{lockedTable.name}</span>
                </span>
                <span
                  className={`truncate text-[10px] font-medium ${
                    isLightPrimary ? 'text-black' : 'text-white'
                  }`}
                >
                  {guestLabels.tableLockedHint}
                </span>
              </div>

              {canUseTableServiceActions && (
                <div
                  data-testid="menu-table-service-actions"
                  className="flex items-center gap-1.5 shrink-0"
                >
                  <button
                    type="button"
                    data-testid="menu-service-request-call-staff"
                    disabled={isReadOnlyPreview || submittingServiceRequest !== null}
                    title={
                      isReadOnlyPreview
                        ? readOnlyCopy.serviceRequestDisabledNotice
                        : undefined
                    }
                    onClick={() => handleSubmitServiceRequest('call_staff')}
                    className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-extrabold text-amber-900 shadow-2xs transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-amber-500/40 dark:bg-amber-950/60 dark:text-amber-200 dark:hover:bg-amber-900/60"
                  >
                    <span>
                      {submittingServiceRequest === 'call_staff'
                        ? serviceReqLabels.sending
                        : serviceReqLabels.callStaffBtn}
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid="menu-service-request-request-bill"
                    disabled={isReadOnlyPreview || submittingServiceRequest !== null}
                    title={
                      isReadOnlyPreview
                        ? readOnlyCopy.serviceRequestDisabledNotice
                        : undefined
                    }
                    onClick={() => handleSubmitServiceRequest('request_bill')}
                    className="inline-flex items-center gap-1 rounded-xl border border-indigo-300 bg-indigo-50 px-2.5 py-1 text-[11px] font-extrabold text-indigo-900 shadow-2xs transition hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-indigo-500/40 dark:bg-indigo-950/60 dark:text-indigo-200 dark:hover:bg-indigo-900/60"
                  >
                    <span>
                      {submittingServiceRequest === 'request_bill'
                        ? serviceReqLabels.sending
                        : serviceReqLabels.requestBillBtn}
                    </span>
                  </button>
                </div>
              )}
            </div>

            {canUseTableServiceActions && isReadOnlyPreview && (
              <p
                role="status"
                data-testid="menu-service-request-readonly-notice"
                className={`text-[10px] font-semibold ${
                  isLightPrimary ? 'text-black/80' : 'text-white/90'
                }`}
              >
                {readOnlyCopy.serviceRequestDisabledNotice}
              </p>
            )}

            {canUseTableServiceActions && serviceRequestFeedback && (
              <div
                role="status"
                data-testid="menu-service-request-feedback"
                className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-[11px] font-bold ${
                  serviceRequestFeedback.kind === 'error'
                    ? 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-500/40 dark:bg-rose-950/60 dark:text-rose-200'
                    : 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-950/60 dark:text-emerald-200'
                }`}
              >
                <span>
                  {serviceRequestFeedback.kind === 'error'
                    ? serviceReqLabels.requestError
                    : serviceRequestFeedback.kind === 'deduplicated'
                      ? serviceReqLabels.alreadyRequestedNotice(
                          serviceRequestFeedback.tableLabel
                        )
                      : serviceRequestFeedback.requestType === 'request_bill'
                        ? serviceReqLabels.requestBillSentToast(
                            serviceRequestFeedback.tableLabel
                          )
                        : serviceReqLabels.callStaffSentToast(
                            serviceRequestFeedback.tableLabel
                          )}
                </span>
                <button
                  type="button"
                  onClick={() => setServiceRequestFeedback(null)}
                  className="shrink-0 rounded-lg p-0.5 text-current opacity-70 hover:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        ) : (
          <div
            data-testid="menu-table-selector-bar"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar px-3.5 pb-2"
          >
            <span
              className={`shrink-0 text-[11px] font-bold mr-0.5 ${
                isLightPrimary ? 'text-black' : 'text-white'
              }`}
            >
              {labels.tableSelectorLabel}
            </span>
            <button
              type="button"
              aria-pressed={tableState.isTakeawaySelected}
              data-testid="menu-table-chip-takeaway"
              onClick={() =>
                handleSelectTableChoice({
                  tableId: null,
                  tableLabel: 'Mang về',
                  isTakeaway: true,
                })
              }
              className={`shrink-0 inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] font-bold transition shadow-2xs ${
                tableState.isTakeawaySelected
                  ? isLightPrimary
                    ? 'border-slate-950 bg-slate-950 text-white'
                    : 'border-white/40 bg-white text-slate-950'
                  : isLightPrimary
                    ? 'border-black/15 bg-white/90 text-slate-950 hover:bg-white'
                    : 'border-white/20 bg-black/25 text-white hover:bg-black/35'
              }`}
            >
              <ShoppingBag className="h-3 w-3" />
              <span>{formatTableLabel('Mang về', locale)}</span>
            </button>
            <span
              data-testid="menu-rescan-table-qr-hint"
              className={`truncate text-[10px] font-medium ${
                isLightPrimary ? 'text-black' : 'text-white'
              }`}
            >
              {isShopClosed
                ? guestLabels.shopClosedSubmitDisabled
                : guestLabels.rescanTableQrHint}
            </span>
          </div>
        )}

        {/* Search Input */}
        <div className="px-3.5 pb-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
            <label htmlFor="storefront-menu-search" className="sr-only">
              {labels.searchPlaceholder}
            </label>
            <input
              id="storefront-menu-search"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={labels.searchPlaceholder}
              className={`w-full rounded-xl pl-9 pr-8 py-2 text-xs font-medium focus:outline-none transition shadow-2xs ${
                isLightPrimary
                  ? 'border border-black/15 bg-white/95 text-slate-900 placeholder:text-slate-500 focus:bg-white focus:ring-2 focus:ring-black/15'
                  : 'border border-white/20 bg-white/95 text-slate-900 placeholder:text-slate-500 focus:bg-white focus:ring-2 focus:ring-white/30 dark:border-white/20 dark:bg-slate-900/90 dark:text-slate-100 dark:placeholder:text-slate-400 dark:focus:bg-slate-900'
              }`}
            />
            {searchQuery && (
              <button
                type="button"
                aria-label={labels.clearSearchAria}
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Sticky Horizontal Category Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar px-3.5 pb-2.5">
          <button
            type="button"
            onClick={() => setSelectedCategoryId('all')}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold transition-all ${
              selectedCategoryId === 'all'
                ? isLightPrimary
                  ? 'bg-slate-950 text-white shadow-xs border border-slate-950 font-extrabold'
                  : 'bg-white text-slate-950 shadow-xs border border-white font-extrabold'
                : isLightPrimary
                  ? 'bg-white/90 text-slate-950 hover:bg-white border border-black/10'
                  : 'bg-black/25 text-white hover:bg-black/35 border border-white/20'
            }`}
          >
            {labels.allCategories}
          </button>

          {categories.map((cat) => {
            const active = selectedCategoryId === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategoryId(cat.id)}
                className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold transition-all ${
                  active
                    ? isLightPrimary
                      ? 'bg-slate-950 text-white shadow-xs border border-slate-950 font-extrabold'
                      : 'bg-white text-slate-950 shadow-xs border border-white font-extrabold'
                    : isLightPrimary
                      ? 'bg-white/90 text-slate-950 hover:bg-white border border-black/10'
                      : 'bg-black/25 text-white hover:bg-black/35 border border-white/20'
                }`}
              >
                {tField(cat.name_i18n, locale)}
              </button>
            );
          })}
        </div>
      </header>

      {/* Invalid / Inactive / Foreign QR Table Warning Banner */}
      {tableState.error && (
        <div
          role="alert"
          data-testid="menu-table-resolution-warning"
          className="relative z-10 mx-3.5 mt-3 rounded-2xl border-2 border-amber-400 bg-amber-50 p-3.5 text-amber-950 shadow-sm dark:border-amber-500/60 dark:bg-amber-950/80 dark:text-amber-100 space-y-2"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
            <div className="space-y-1">
              <p className="text-xs font-black text-amber-900 dark:text-amber-300">
                {labels.tableQrUnavailableTitle}
              </p>
              <p className="text-xs font-medium leading-relaxed">
                {tableState.error}
              </p>
              <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-200">
                {isShopClosed
                  ? guestLabels.shopClosedSubmitDisabled
                  : guestLabels.rescanTableQrHint}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5 pt-1">
            <button
              type="button"
              onClick={() =>
                handleSelectTableChoice({
                  tableId: null,
                  tableLabel: 'Mang về',
                  isTakeaway: true,
                })
              }
              className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-black text-white hover:bg-emerald-500"
            >
              <ShoppingBag className="h-3 w-3" />
              <span>{formatTableLabel('Mang về', locale)}</span>
            </button>
          </div>
        </div>
      )}

      {/* Shop Closed Banner (server also rejects guest orders with SHOP_CLOSED) */}
      {isShopClosed && (
        <div
          role="status"
          data-testid="menu-shop-closed-banner"
          className="relative z-10 mx-3.5 mt-3 flex items-start gap-2 rounded-2xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-rose-900 dark:border-rose-700/60 dark:bg-rose-950/70 dark:text-rose-100"
        >
          <Clock className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
          <div className="space-y-0.5">
            <p className="text-xs font-black">{guestLabels.shopClosedTitle}</p>
            <p className="text-[11px] font-medium leading-relaxed">
              {openStatus.todaySchedule.closed
                ? guestLabels.shopClosedDayOff
                : guestLabels.shopClosedSub(
                    openStatus.todaySchedule.open,
                    openStatus.todaySchedule.close
                  )}
            </p>
          </div>
        </div>
      )}

      {/* Tables Load Error Banner */}
      {localizedTablesLoadError && (
        <div
          role="alert"
          data-testid="menu-tables-load-error"
          className="relative z-10 mx-3.5 mt-3 flex items-center justify-between gap-2 rounded-2xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-800 dark:border-rose-700/60 dark:bg-rose-950/70 dark:text-rose-200"
        >
          <span>⚠️ {localizedTablesLoadError}</span>
          <button
            type="button"
            onClick={refreshCatalog}
            className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-rose-600 px-2.5 py-1 text-[11px] font-black text-white hover:bg-rose-500"
          >
            <RefreshCw className="h-3 w-3" />
            <span>{labels.retryBtn}</span>
          </button>
        </div>
      )}

      {/* Active Order Realtime Banner if Guest Just Sent an Order */}
      {lastOrder && (
        <div className="relative z-10 mx-3.5 mt-3">
          <button
            type="button"
            data-testid="menu-live-order-banner"
            onClick={() => setIsStaffModalOpen(true)}
            className={`flex w-full items-center justify-between gap-2 rounded-2xl border bg-white dark:bg-slate-900 px-3.5 py-2.5 text-left text-slate-900 dark:text-white shadow-md ${
              lastOrder.status === 'cancelled'
                ? 'border-rose-400/60'
                : 'border-emerald-500/40'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                className={`flex h-2.5 w-2.5 shrink-0 rounded-full ${
                  lastOrder.status === 'cancelled'
                    ? 'bg-rose-500'
                    : lastOrder.status === 'completed'
                      ? 'bg-emerald-500'
                      : 'bg-emerald-500 animate-ping'
                }`}
              />
              <div className="min-w-0">
                {lastOrder.status === 'cancelled' ? (
                  <p className="truncate text-xs font-extrabold text-rose-700 dark:text-rose-400">
                    #{lastOrder.order_code} • {guestLabels.statusCancelledTitle}
                  </p>
                ) : lastOrder.status === 'completed' ? (
                  <p className="truncate text-xs font-extrabold text-emerald-700 dark:text-emerald-400">
                    #{lastOrder.order_code} • {guestLabels.thankYouTitle}
                  </p>
                ) : (
                  <p className="truncate text-xs font-extrabold text-emerald-700 dark:text-emerald-400">
                    {labels.liveOrderSentPrefix}#{lastOrder.order_code} •{' '}
                    {formatTableLabel(lastOrder.table_label, locale)}
                    {labels.liveOrderSentSuffix}
                  </p>
                )}
                <p className="truncate text-[11px] text-slate-600 dark:text-slate-300">
                  {lastOrder.payment_status === 'paid'
                    ? `✓ ${guestLabels.paidBadge}`
                    : labels.liveOrderBannerSub}
                </p>
              </div>
            </div>
            <span
              className={`shrink-0 rounded-xl px-2.5 py-1 text-[11px] font-black ${
                lastOrder.status === 'cancelled'
                  ? 'bg-rose-500 text-white'
                  : 'bg-emerald-500 text-slate-950'
              }`}
            >
              {labels.viewOrderBtn}
            </span>
          </button>
        </div>
      )}

      {/* Owner Custom Promo Banner */}
      {shop.theme_config?.promoBanner?.enabled && (
        <div className="relative z-10 mx-3.5 mt-3">
          <StorefrontPromoBanner
            shop={shop}
            locale={locale}
            onOpenPopup={
              hasActivePopup ? () => setIsPromoPopupOpen(true) : undefined
            }
          />
        </div>
      )}

      {/* Live Flash Sale Countdown Section */}
      {shop.theme_config?.flashSale?.enabled && (
        <div className="relative z-10 mx-3.5 mt-3">
          <StorefrontFlashSaleSection
            shop={shop}
            items={items}
            locale={locale}
            onSelectItem={handleOpenItem}
            onQuickAdd={handleQuickAdd}
          />
        </div>
      )}

      {/* Main Catalog / Menu List by Vertical */}
      <main className="relative z-10 flex-1 p-3.5">
        <VerticalRenderer
          vertical={shop.vertical}
          categories={categories}
          items={effectiveItems}
          locale={locale}
          currency={shop.currency}
          primaryColor={primaryColor}
          layoutMode={shop.theme_config?.layout}
          isDarkTheme={bgProps.isDarkTheme}
          selectedCategoryId={selectedCategoryId}
          searchQuery={searchQuery}
          onSelectItem={handleOpenItem}
          onQuickAdd={handleQuickAdd}
        />
      </main>

      {/* Floating Bottom Action Bar (Review & Send Order to Kitchen) */}
      {totalItemsCount > 0 && (
        <div className="fixed bottom-0 left-0 right-0 z-40 flex justify-center p-3 pointer-events-none">
          <div className="w-full max-w-md pointer-events-auto">
            <button
              type="button"
              onClick={() => setIsStaffModalOpen(true)}
              style={{ backgroundColor: primaryColor }}
              className={`flex w-full items-center justify-between rounded-2xl px-4 py-3.5 shadow-2xl transition-transform active:scale-98 ${
                isLightPrimary
                  ? 'text-slate-950 ring-2 ring-black/15'
                  : 'text-white ring-2 ring-white'
              }`}
            >
              <div className="flex items-center gap-3">
                <div
                  className={`flex h-8 w-8 items-center justify-center rounded-xl text-sm font-black ${
                    isLightPrimary
                      ? 'bg-black/15 text-slate-950'
                      : 'bg-slate-950/25 text-white'
                  }`}
                >
                  {totalItemsCount}
                </div>
                <div className="text-left">
                  <span className="block text-xs sm:text-sm font-black leading-tight">
                    {bottomCtaText}
                  </span>
                  <span
                    className={`block text-[10px] font-medium ${
                      isLightPrimary ? 'text-slate-800/85' : 'text-white/85'
                    }`}
                  >
                    {isShopClosed && !editingOrder
                      ? guestLabels.shopClosedSubmitDisabled
                      : promoCalc.discountAmount > 0
                        ? (
                            PROMO_LOCALE_TEXT[locale] || PROMO_LOCALE_TEXT.vi
                          ).savedDiscount(
                            formatCurrency(
                              promoCalc.discountAmount,
                              shop.currency,
                              locale
                            )
                          )
                        : labels.bottomBarHint}
                  </span>
                </div>
              </div>

              <div className="text-right">
                {promoCalc.discountAmount > 0 && (
                  <span
                    className={`block text-[10px] line-through ${
                      isLightPrimary ? 'text-slate-700/75' : 'text-white/75'
                    }`}
                  >
                    {formatCurrency(subtotalCartAmount, shop.currency, locale)}
                  </span>
                )}
                <span className="text-sm sm:text-base font-black">
                  {formatCurrency(totalCartAmount, shop.currency, locale)}
                </span>
              </div>
            </button>
          </div>
        </div>
      )}

      {/* Item Detail Bottom Sheet Drawer */}
      <ItemDetailDrawer
        item={activeItem}
        vertical={shop.vertical}
        locale={locale}
        currency={shop.currency}
        primaryColor={primaryColor}
        onClose={() => setActiveItem(null)}
        onAddToCart={handleAddFromDrawer}
      />

      {/* Welcome / Promo Popup Modal */}
      <StorefrontWelcomePopup
        shop={shop}
        locale={locale}
        isOpen={isPromoPopupOpen}
        onClose={handleClosePopup}
      />

      {/* Order Confirmation & Live Order Tracker Modal */}
      <ShowToStaffModal
        isOpen={isStaffModalOpen}
        onClose={() => {
          setIsStaffModalOpen(false);
        }}
        shop={shop}
        locale={locale}
        cart={cart}
        tables={activeTables}
        lockedTable={lockedTable}
        tableQrSignature={
          tableState.tableQrVerified === true ? qrTableSigParam : null
        }
        isTableQrEntry={Boolean(lockedTable)}
        isShopClosed={isShopClosed}
        isReadOnlyPreview={isReadOnlyPreview}
        selectedTableId={tableState.selectedTableId}
        isTakeawaySelected={tableState.isTakeawaySelected}
        tableResolutionError={tableState.error}
        tablesLoadError={localizedTablesLoadError}
        onSelectTable={handleSelectTableChoice}
        onRetryLoadTables={refreshCatalog}
        onPriceChanged={refreshCatalog}
        initialTableLabel={
          tableState.selectedTable?.name ||
          (tableState.isTakeawaySelected ? 'Mang về' : '')
        }
        activeOrderProp={lastOrder}
        editingOrder={editingOrder}
        onEditOrder={handleHydrateOrderIntoCart}
        onCancelEditOrder={() => setEditingOrder(null)}
        onUpdateQuantity={handleUpdateQuantity}
        onClearCart={() => setCart([])}
        onOrderCreated={(createdOrder) => {
          setLastOrder(createdOrder);
          refreshCatalog();
        }}
        onDismissOrder={handleDismissGuestOrder}
      />
    </div>
  );
}
