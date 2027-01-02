'use client';

import { appLanguageName } from '@/lib/app-i18n';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Megaphone,
  Plus,
  Pin,
  Trash2,
  Sparkles,
  Loader2,
  Check,
  Flame,
  Zap,
  Gift,
  Eye,
  Save,
  Percent,
  Banknote,
  ShoppingBag,
  Smartphone,
} from 'lucide-react';
import { useDashboard } from '@/lib/dashboard-context';
import { getAuthHeaders } from '@/lib/auth-session';
import {
  CatalogItem,
  I18nText,
  Post,
  ShopFlashSaleConfig,
  ShopPopupConfig,
  ShopPromoBannerConfig,
  ShopThemeConfig,
  SupportedLocale,
} from '@/types/qlaok';
import { ALL_LOCALES, LOCALE_META, formatCurrency } from '@/lib/i18n-helper';
import { FlagIcon } from '@/components/ui/FlagIcon';
import {
  FeedbackToast,
  type FeedbackToastMessage,
} from '@/components/ui/FeedbackToast';
import { StorefrontWelcomePopup } from '@/components/storefront/StorefrontCustomDecor';
import { RightPreviewSidebar } from '@/components/dashboard/RightPreviewSidebar';
import { FlashSaleSchedulePicker } from '@/components/ui/TimeSchedulePicker';
import { useAppI18n } from '@/components/ui/AppI18nProvider';
import { useConfirmDialog } from '@/components/ui/ConfirmDialog';
import {
  applyCatalogItemsToFlashSaleDraft,
  hydrateShopPromotionsState,
  normalizeShopFlashSaleConfig,
  normalizeShopPromoBannerConfig,
  normalizeShopWelcomePopupConfig,
  resolveWelcomePopupPreviewConfig,
} from '@/lib/shop-promotions';

type StudioTab = 'discount_banner' | 'flash_sale' | 'posts';

const BANNER_GRADIENT_SWATCHES: Array<{
  id: NonNullable<ShopPromoBannerConfig['bgGradient']>;
  css: string;
}> = [
  {
    id: 'amber_rose',
    css: 'bg-gradient-to-br from-amber-500 via-orange-500 to-rose-600',
  },
  {
    id: 'emerald_teal',
    css: 'bg-gradient-to-br from-emerald-500 via-teal-600 to-cyan-700',
  },
  {
    id: 'violet_fuchsia',
    css: 'bg-gradient-to-br from-violet-600 via-purple-600 to-fuchsia-600',
  },
  {
    id: 'royal_gold',
    css: 'bg-gradient-to-br from-slate-900 via-amber-900 to-amber-600',
  },
];

export default function DashboardPostsPage() {
  const { activeShop, refreshDashboard } = useDashboard();
  const { locale, t, tx } = useAppI18n();
  const formatVnd = (amount: number) => formatCurrency(amount, 'VND', locale);

  const [studioTab, setStudioTab] = useState<StudioTab>('discount_banner');
  const [shopItems, setShopItems] = useState<CatalogItem[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [savingPromo, setSavingPromo] = useState(false);
  const [promoSaveFeedback, setPromoSaveFeedback] =
    useState<FeedbackToastMessage | null>(null);
  const dismissPromoSaveFeedback = useCallback(
    () => setPromoSaveFeedback(null),
    []
  );
  const [previewPopupOpen, setPreviewPopupOpen] = useState(false);
  const [isPreviewSidebarOpen, setIsPreviewSidebarOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncPreviewSidebarForViewport = () => {
      if (window.innerWidth < 1280) {
        setIsPreviewSidebarOpen(false);
        return;
      }
      try {
        const saved = window.localStorage.getItem('qlaok_right_preview_open');
        setIsPreviewSidebarOpen(saved !== '0');
      } catch {
        setIsPreviewSidebarOpen(true);
      }
    };

    syncPreviewSidebarForViewport();

    if (typeof window.matchMedia !== 'function') return;
    const xlQuery = window.matchMedia('(min-width: 1280px)');
    const handleViewportChange = () => syncPreviewSidebarForViewport();
    xlQuery.addEventListener('change', handleViewportChange);
    return () => xlQuery.removeEventListener('change', handleViewportChange);
  }, []);

  const togglePreviewSidebar = () => {
    setIsPreviewSidebarOpen((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined' && window.innerWidth >= 1280) {
        try {
          window.localStorage.setItem(
            'qlaok_right_preview_open',
            next ? '1' : '0'
          );
        } catch {
          // ignore
        }
      }
      return next;
    });
  };

  // 1. Discount & Banner Config
  const [promoBanner, setPromoBanner] = useState<ShopPromoBannerConfig>(() =>
    normalizeShopPromoBannerConfig(activeShop?.theme_config?.promoBanner)
  );

  // 2. Welcome Popup Config
  const [welcomePopup, setWelcomePopup] = useState<ShopPopupConfig>(() =>
    normalizeShopWelcomePopupConfig(activeShop?.theme_config?.welcomePopup)
  );

  // 3. Flash Sale Config
  const [flashSale, setFlashSale] = useState<ShopFlashSaleConfig>(() =>
    normalizeShopFlashSaleConfig(activeShop?.theme_config?.flashSale)
  );

  // 4. Multilingual Posts State
  const [posts, setPosts] = useState<Post[]>([]);
  const [titleI18n, setTitleI18n] = useState<I18nText>({
    vi: '',
    en: '',
    ko: '',
    ja: '',
    zh: '',
  });
  const [contentI18n, setContentI18n] = useState<I18nText>({
    vi: '',
    en: '',
    ko: '',
    ja: '',
    zh: '',
  });
  const [isPinned, setIsPinned] = useState(true);
  const [activeLangTab, setActiveLangTab] = useState<SupportedLocale>('vi');
  const [translating, setTranslating] = useState(false);
  const [savingPost, setSavingPost] = useState(false);
  const [postsError, setPostsError] = useState('');
  const [deletingPostId, setDeletingPostId] = useState<string | null>(null);
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const activeShopIdRef = useRef<string | null>(activeShop?.id ?? null);
  activeShopIdRef.current = activeShop?.id ?? null;

  /** Reads the server error message from a failed response, falling back to a generic text. */
  const readResponseError = async (res: Response, fallback: string) => {
    const payload = await res.json().catch(() => null);
    return typeof payload?.error === 'string' && payload.error.trim()
      ? payload.error
      : fallback;
  };

  const loadPosts = useCallback(
    async (targetShopId?: string) => {
      const shopId = targetShopId ?? activeShop?.id;
      if (!shopId) return;
      const res = await fetch(`/api/posts?shopId=${shopId}`, {
        headers: getAuthHeaders(),
        cache: 'no-store',
      });
      const data = await res.json();
      if (activeShopIdRef.current !== shopId) return;
      setPosts(data.posts || []);
    },
    [activeShop]
  );

  useEffect(() => {
    const hydrated = hydrateShopPromotionsState(activeShop?.theme_config);
    setPromoBanner(hydrated.promoBanner);
    setWelcomePopup(hydrated.welcomePopup);
    setFlashSale(hydrated.flashSale);

    if (!activeShop) {
      setShopItems([]);
      setPosts([]);
      setLoadingData(false);
      return;
    }

    const requestShopId = activeShop.id;
    const savedFlashSale = activeShop.theme_config?.flashSale;
    let cancelled = false;

    setLoadingData(true);
    setShopItems([]);
    setPosts([]);

    Promise.all([
      loadPosts(requestShopId).catch(() => {}),
      fetch(`/api/catalog?shopId=${requestShopId}`, {
        headers: getAuthHeaders(),
        cache: 'no-store',
      })
        .then((r) => r.json())
        .then((data) => {
          if (cancelled || activeShopIdRef.current !== requestShopId) {
            return;
          }
          const fetchedItems: CatalogItem[] = Array.isArray(data.items)
            ? data.items
            : [];
          const scopedItems = fetchedItems.filter(
            (item) => !item.shop_id || item.shop_id === requestShopId
          );
          setShopItems(scopedItems);

          // Pre-populate Flash Sale items with first 3 items if empty
          setFlashSale((prev) =>
            applyCatalogItemsToFlashSaleDraft({
              currentFlashSale: prev,
              savedFlashSale,
              fetchedItems: scopedItems,
              requestShopId,
              activeShopId: activeShopIdRef.current,
              cancelled,
            })
          );
        })
        .catch(() => {}),
    ]).finally(() => {
      if (!cancelled && activeShopIdRef.current === requestShopId) {
        setLoadingData(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [activeShop, loadPosts]);

  if (!activeShop) {
    return (
      <div
        role="status"
        data-testid="posts-shop-loading"
        className="flex min-h-[50vh] flex-col items-center justify-center gap-3 rounded-3xl border border-slate-200 bg-white p-10 text-center"
      >
        <Loader2 className="h-8 w-8 animate-spin text-emerald-600" />
        <p className="text-sm font-bold text-slate-700">
          {tx('Đang tải dữ liệu cửa hàng...', 'Loading store data...')}
        </p>
      </div>
    );
  }

  // Auto-generate friendly banner text whenever discount rules change
  const syncBannerCopyFromRule = (next: ShopPromoBannerConfig) => {
    const valStr =
      next.discountType === 'percent'
        ? `${next.discountValue || 0}%`
        : formatVnd(next.discountValue || 0);
    const minStr =
      (next.minOrderAmount || 0) > 0
        ? ` cho đơn từ ${formatVnd(next.minOrderAmount || 0)}`
        : '';
    const scopeStr =
      next.applyScope === 'selected_items'
        ? ` (${(next.selectedItemIds || []).length} món ưu đãi)`
        : ' toàn thực đơn';

    const autoTitle = `Giảm ngay ${valStr}${minStr}`;
    const autoSub = `Áp dụng${scopeStr} khi đặt món qua QR`;

    setPromoBanner({
      ...next,
      title: autoTitle,
      subtitle: autoSub,
    });

    // Also keep welcome popup synced if enabled
    setWelcomePopup((prev) => ({
      ...prev,
      title: autoTitle,
      voucherCode: next.voucherCode || prev.voucherCode,
    }));
  };

  const toggleBannerItem = (itemId: string) => {
    const current = promoBanner.selectedItemIds || [];
    const exists = current.includes(itemId);
    const nextIds = exists
      ? current.filter((id) => id !== itemId)
      : [...current, itemId];
    syncBannerCopyFromRule({
      ...promoBanner,
      selectedItemIds: nextIds,
    });
  };

  const toggleFlashSaleItem = (itemId: string) => {
    const current = flashSale.itemIds || [];
    const exists = current.includes(itemId);
    const nextIds = exists
      ? current.filter((id) => id !== itemId)
      : [...current, itemId];
    setFlashSale((prev) => ({
      ...prev,
      itemIds: nextIds,
    }));
  };

  const handleSavePromotions = async () => {
    setSavingPromo(true);
    setPromoSaveFeedback(null);
    try {
      const nextThemeConfig: ShopThemeConfig = {
        ...activeShop.theme_config,
        promoBanner,
        welcomePopup: {
          ...welcomePopup,
          voucherCode: promoBanner.voucherCode || welcomePopup.voucherCode,
        },
        flashSale,
      };

      const res = await fetch('/api/shops', {
        method: 'PATCH',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          id: activeShop.id,
          theme_config: nextThemeConfig,
        }),
      });

      if (!res.ok) {
        setPromoSaveFeedback({
          kind: 'error',
          message: await readResponseError(
            res,
            tx(
              'Không thể lưu khuyến mãi. Vui lòng thử lại.',
              'Could not save promotions. Please try again.'
            )
          ),
        });
        return;
      }

      if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
        try {
          const bc = new BroadcastChannel('qlaok_realtime_sync');
          bc.postMessage({ type: 'shop_updated', shopId: activeShop.id });
          bc.close();
        } catch {
          // The server has already saved the promotion configuration.
        }
      }
      try {
        await refreshDashboard();
      } catch {
        // The API already confirmed the save; a refresh failure does not undo it.
      }
      setPromoSaveFeedback({
        kind: 'success',
        message: tx(
          'Đã lưu và áp dụng khuyến mãi.',
          'Promotions saved and applied.'
        ),
      });
    } catch {
      setPromoSaveFeedback({
        kind: 'error',
        message: tx(
          'Không thể lưu khuyến mãi. Vui lòng thử lại.',
          'Could not save promotions. Please try again.'
        ),
      });
    } finally {
      setSavingPromo(false);
    }
  };

  const handleTranslatePost = async () => {
    if (!activeShop?.id || !titleI18n.vi.trim()) return;
    setTranslating(true);
    try {
      const res = await fetch('/api/ai/translate', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          shopId: activeShop.id,
          purpose: 'promotion',
          vertical: activeShop.vertical,
          categoryNameVi: 'Khuyến mãi',
          itemNameVi: titleI18n.vi,
          itemDescVi: contentI18n.vi,
        }),
      });
      const data = await res.json();
      if (data.name_i18n) setTitleI18n(data.name_i18n);
      if (data.desc_i18n) setContentI18n(data.desc_i18n);
      setActiveLangTab('en');
    } finally {
      setTranslating(false);
    }
  };

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!titleI18n.vi.trim()) return;
    setSavingPost(true);
    setPostsError('');
    try {
      const res = await fetch('/api/posts', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          shop_id: activeShop.id,
          title_i18n: titleI18n,
          content_i18n: contentI18n,
          is_pinned: isPinned,
          is_active: true,
        }),
      });
      if (!res.ok) {
        // Keep the draft so the user can retry.
        setPostsError(
          await readResponseError(
            res,
            tx('Không thể đăng thông báo', 'Could not publish announcement')
          )
        );
        return;
      }
      setTitleI18n({ vi: '', en: '', ko: '', ja: '', zh: '' });
      setContentI18n({ vi: '', en: '', ko: '', ja: '', zh: '' });
      await loadPosts();
    } catch (err) {
      setPostsError(
        err instanceof Error && err.message
          ? err.message
          : tx('Không thể đăng thông báo', 'Could not publish announcement')
      );
    } finally {
      setSavingPost(false);
    }
  };

  const handleTogglePin = async (post: Post) => {
    setPostsError('');
    try {
      const res = await fetch('/api/posts', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          ...post,
          is_pinned: !post.is_pinned,
        }),
      });
      if (!res.ok) {
        setPostsError(
          await readResponseError(
            res,
            tx('Không thể cập nhật ghim', 'Could not update pin')
          )
        );
        return;
      }
      await loadPosts();
    } catch (err) {
      setPostsError(
        err instanceof Error && err.message
          ? err.message
          : tx('Không thể cập nhật ghim', 'Could not update pin')
      );
    }
  };

  const handleDeletePost = async (post: Post) => {
    const confirmed = await confirm({
      variant: 'danger',
      title: tx('Xóa thông báo này?', 'Delete this announcement?'),
      description: tx(
        'Thông báo "{title}" sẽ bị gỡ khỏi trang cửa hàng. Thao tác này không thể hoàn tác.',
        '"{title}" will be removed from your store page. This cannot be undone.',
        { title: post.title_i18n.vi }
      ),
      confirmLabel: t('common.delete'),
    });
    if (!confirmed) return;
    setPostsError('');
    setDeletingPostId(post.id);
    try {
      const res = await fetch(`/api/posts?postId=${encodeURIComponent(post.id)}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      const payload = await res.json().catch(() => null);
      if (
        !res.ok ||
        !payload ||
        typeof payload !== 'object' ||
        (payload as { deleted?: unknown }).deleted !== true
      ) {
        setPostsError(
          payload && typeof payload === 'object' && typeof (payload as { error?: unknown }).error === 'string'
            ? (payload as { error: string }).error
            : tx('Không thể xóa thông báo', 'Could not delete announcement')
        );
        return;
      }
      await loadPosts();
    } catch (err) {
      setPostsError(
        err instanceof Error && err.message
          ? err.message
          : tx('Không thể xóa thông báo', 'Could not delete announcement')
      );
    } finally {
      setDeletingPostId(null);
    }
  };

  // Live preview shop object for the right-hand smartphone viewer
  const previewShop = {
    ...activeShop,
    theme_config: {
      ...activeShop.theme_config,
      promoBanner,
      welcomePopup: {
        ...welcomePopup,
        enabled: true,
        voucherCode: promoBanner.voucherCode || welcomePopup.voucherCode,
      },
      flashSale,
    },
  };

  const fullScreenPreviewShop = {
    ...previewShop,
    theme_config: {
      ...previewShop.theme_config,
      welcomePopup: resolveWelcomePopupPreviewConfig(
        previewShop.theme_config.welcomePopup,
        locale
      ),
    },
  };

  return (
    <div
      className={`space-y-5 pb-12 transition-all duration-300 ${
        isPreviewSidebarOpen ? 'xl:pr-[385px]' : ''
      }`}
    >
      <FeedbackToast
        feedback={promoSaveFeedback}
        dismissLabel={tx('Đóng thông báo', 'Dismiss notification')}
        onDismiss={dismissPromoSaveFeedback}
      />

      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black text-slate-900">
            {tx('Khuyến mãi', 'Promotions')}
          </h1>
          <p className="text-xs text-slate-500">
            {tx(
              'Thiết lập giảm giá theo % hoặc số tiền, chọn món ưu đãi, bật giờ vàng và xem trước ở khung bên phải.',
              'Set % or fixed discounts, pick promo items, schedule flash sales, and preview in the right panel.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-expanded={isPreviewSidebarOpen}
            onClick={togglePreviewSidebar}
            className={`inline-flex items-center gap-1.5 rounded-2xl border px-3.5 py-2.5 text-xs font-bold transition ${
              isPreviewSidebarOpen
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Smartphone className="h-3.5 w-3.5 text-emerald-600" />
            <span>
              {isPreviewSidebarOpen
                ? tx('Ẩn khung xem trước', 'Hide preview')
                : tx('Mở khung xem trước', 'Show preview')}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setPreviewPopupOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            <Eye className="h-3.5 w-3.5 text-amber-500" />
            <span>{tx('Xem thử Popup', 'Preview Popup')}</span>
          </button>

          <button
            type="button"
            onClick={handleSavePromotions}
            disabled={savingPromo}
            className="inline-flex items-center gap-2 rounded-2xl bg-emerald-700 px-5 py-2.5 text-xs font-black text-white shadow-md hover:bg-emerald-600 disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            <span>
              {savingPromo
                ? t('common.saving')
                : tx('Lưu & áp dụng', 'Save & Apply')}
            </span>
          </button>
        </div>
      </div>

      {/* Mode Switcher Tabs */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-1.5 w-fit shadow-2xs">
        <button
          type="button"
          onClick={() => setStudioTab('discount_banner')}
          className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-black transition ${
            studioTab === 'discount_banner'
              ? 'bg-slate-900 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Flame className="h-4 w-4 text-amber-400" />
          <span>{tx('1. Giảm giá & Banner', '1. Discounts & Banner')}</span>
          {promoBanner.enabled && (
            <span className="rounded-full bg-emerald-700 px-1.5 py-0.5 text-[9px] text-white">
              {tx('BẬT', 'ON')}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setStudioTab('flash_sale')}
          className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-black transition ${
            studioTab === 'flash_sale'
              ? 'bg-rose-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Zap className="h-4 w-4 text-amber-300" />
          <span>{tx('2. Flash Sale Giờ Vàng', '2. Flash Sale')}</span>
          {flashSale.enabled && (
            <span className="rounded-full bg-amber-300 px-1.5 py-0.5 text-[9px] text-slate-950">
              {tx('BẬT', 'ON')}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setStudioTab('posts')}
          className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-black transition ${
            studioTab === 'posts'
              ? 'bg-emerald-700 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Megaphone className="h-4 w-4" />
          <span>
            {tx('3. Bản tin đa ngôn ngữ ({count})', '3. Announcements ({count})', {
              count: posts.length,
            })}
          </span>
        </button>
      </div>

      {/* Main Controls Area */}
      <div className="space-y-5">
        {loadingData && (
          <div
            role="status"
            data-testid="posts-loading-state"
            className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs font-bold text-emerald-900"
          >
            <Loader2 className="h-4 w-4 animate-spin text-emerald-600 shrink-0" />
            <span>
              {tx(
                'Đang tải dữ liệu khuyến mãi, thực đơn & bản tin...',
                'Loading promotions, menu & announcements data...'
              )}
            </span>
          </div>
        )}

        <div className="space-y-5">
          {/* TAB 1: DISCOUNT & BANNER / POPUP */}
          {studioTab === 'discount_banner' && (
            <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-2xs space-y-5">
              {/* Enable toggle */}
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <Flame className="h-5 w-5 text-orange-500" />
                  <div>
                    <h2 className="text-sm font-black text-slate-900">
                      {tx(
                        'Chương trình giảm giá & Banner đầu thực đơn',
                        'Discount Program & Top Menu Banner'
                      )}
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      {tx(
                        'Tự động trừ tiền giảm trên giỏ hàng của khách và hiển thị banner nổi bật',
                        'Automatically applies discounts to guest carts and displays a top banner'
                      )}
                    </p>
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 cursor-pointer rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5">
                  <input
                    type="checkbox"
                    checked={promoBanner.enabled}
                    onChange={(e) =>
                      setPromoBanner((prev) => ({
                        ...prev,
                        enabled: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                  />
                  <span className="text-xs font-extrabold text-slate-900">
                    {promoBanner.enabled
                      ? t('common.enabled')
                      : t('common.disabled')}
                  </span>
                </label>
              </div>

              {/* Step A: Discount Type (% vs Fixed Amount) & Value */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-2">
                    {tx('Hình thức giảm giá', 'Discount type')}
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        syncBannerCopyFromRule({
                          ...promoBanner,
                          discountType: 'percent',
                          discountValue: 15,
                        })
                      }
                      className={`flex items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-extrabold transition ${
                        promoBanner.discountType !== 'fixed_amount'
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                          : 'border-slate-200 bg-slate-50 text-slate-600'
                      }`}
                    >
                      <Percent className="h-3.5 w-3.5" />
                      <span>{tx('Theo %', 'Percentage (%)')}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        syncBannerCopyFromRule({
                          ...promoBanner,
                          discountType: 'fixed_amount',
                          discountValue: 20000,
                        })
                      }
                      className={`flex items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-extrabold transition ${
                        promoBanner.discountType === 'fixed_amount'
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                          : 'border-slate-200 bg-slate-50 text-slate-600'
                      }`}
                    >
                      <Banknote className="h-3.5 w-3.5" />
                      <span>{tx('Số tiền (đ)', 'Fixed amount (VND)')}</span>
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="promo-discount-value" className="block text-xs font-bold text-slate-700 mb-2">
                    {tx('Mức giảm ({unit})', 'Discount value ({unit})', {
                      unit:
                        promoBanner.discountType === 'fixed_amount'
                          ? 'VND'
                          : '%',
                    })}
                  </label>
                  <div className="space-y-2">
                    <input
                      id="promo-discount-value"
                      type="number"
                      min={0}
                      value={promoBanner.discountValue || 0}
                      onChange={(e) =>
                        syncBannerCopyFromRule({
                          ...promoBanner,
                          discountValue: Math.max(0, Number(e.target.value)),
                        })
                      }
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-black text-emerald-700"
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {(promoBanner.discountType === 'fixed_amount'
                        ? [10000, 20000, 30000, 50000]
                        : [10, 15, 20, 30]
                      ).map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() =>
                            syncBannerCopyFromRule({
                              ...promoBanner,
                              discountValue: preset,
                            })
                          }
                          className={`min-h-9 min-w-9 rounded-lg border px-2 py-0.5 text-[11px] font-bold ${
                            promoBanner.discountValue === preset
                              ? 'border-emerald-700 bg-emerald-700 text-white'
                              : 'border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          {promoBanner.discountType === 'fixed_amount'
                            ? `-${preset / 1000}k`
                            : `-${preset}%`}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Step B: Minimum Order Value */}
              <div>
                <label htmlFor="promo-minimum-order" className="block text-xs font-bold text-slate-700 mb-2">
                  {tx('Đơn hàng tối thiểu', 'Minimum order amount')}
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  {[
                    {
                      label: tx('Không giới hạn (0đ)', 'No minimum (0đ)'),
                      val: 0,
                    },
                    { label: tx('Từ 50.000đ', 'From 50,000đ'), val: 50000 },
                    { label: tx('Từ 100.000đ', 'From 100,000đ'), val: 100000 },
                    { label: tx('Từ 200.000đ', 'From 200,000đ'), val: 200000 },
                    { label: tx('Từ 300.000đ', 'From 300,000đ'), val: 300000 },
                  ].map((chip) => (
                    <button
                      key={chip.val}
                      type="button"
                      onClick={() =>
                        syncBannerCopyFromRule({
                          ...promoBanner,
                          minOrderAmount: chip.val,
                        })
                      }
                      className={`min-h-9 rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                        (promoBanner.minOrderAmount || 0) === chip.val
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {chip.label}
                    </button>
                  ))}

                  <input
                    id="promo-minimum-order"
                    type="number"
                    min={0}
                    step={10000}
                    value={promoBanner.minOrderAmount || 0}
                    onChange={(e) =>
                      syncBannerCopyFromRule({
                        ...promoBanner,
                        minOrderAmount: Math.max(0, Number(e.target.value)),
                      })
                    }
                    placeholder={tx('Tự nhập số tiền...', 'Custom amount...')}
                    className="w-36 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-900"
                  />
                </div>
              </div>

              {/* Step C: Scope — All Menu vs Selected Products */}
              <div className="space-y-3">
                <label className="block text-xs font-bold text-slate-700">
                  {tx('Phạm vi áp dụng', 'Applicable items')}
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      syncBannerCopyFromRule({
                        ...promoBanner,
                        applyScope: 'all',
                      })
                    }
                    className={`flex items-center gap-2.5 rounded-2xl border p-3 text-left transition ${
                      promoBanner.applyScope !== 'selected_items'
                        ? 'border-emerald-600 bg-emerald-50/70 text-emerald-950 font-bold'
                        : 'border-slate-200 bg-slate-50 text-slate-600'
                    }`}
                  >
                    <ShoppingBag className="h-4 w-4 text-emerald-600 shrink-0" />
                    <div>
                      <span className="block text-xs font-extrabold">
                        {tx('Toàn bộ thực đơn', 'Entire menu')}
                      </span>
                      <span className="block text-[10px] text-slate-500">
                        {tx(
                          'Giảm trên tổng hóa đơn',
                          'Discount applies to order total'
                        )}
                      </span>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      syncBannerCopyFromRule({
                        ...promoBanner,
                        applyScope: 'selected_items',
                      })
                    }
                    className={`flex items-center gap-2.5 rounded-2xl border p-3 text-left transition ${
                      promoBanner.applyScope === 'selected_items'
                        ? 'border-emerald-600 bg-emerald-50/70 text-emerald-950 font-bold'
                        : 'border-slate-200 bg-slate-50 text-slate-600'
                    }`}
                  >
                    <Check className="h-4 w-4 text-emerald-600 shrink-0" />
                    <div>
                      <span className="block text-xs font-extrabold">
                        {tx(
                          'Chọn món cụ thể ({count})',
                          'Selected items ({count})',
                          { count: (promoBanner.selectedItemIds || []).length }
                        )}
                      </span>
                      <span className="block text-[10px] text-slate-500">
                        {tx(
                          'Chỉ giảm giá các món được chọn',
                          'Discount applies only to checked items'
                        )}
                      </span>
                    </div>
                  </button>
                </div>

                {/* Product Picker when selected_items is active */}
                {promoBanner.applyScope === 'selected_items' && (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-700">
                        {tx(
                          'Chọn món giảm giá ({selected}/{total}):',
                          'Select discounted items ({selected}/{total}):',
                          {
                            selected: (promoBanner.selectedItemIds || []).length,
                            total: shopItems.length,
                          }
                        )}
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            syncBannerCopyFromRule({
                              ...promoBanner,
                              selectedItemIds: shopItems.map((i) => i.id),
                            })
                          }
                          className="text-[11px] font-bold text-emerald-700 hover:underline"
                        >
                          {tx('Chọn tất cả', 'Select all')}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            syncBannerCopyFromRule({
                              ...promoBanner,
                              selectedItemIds: [],
                            })
                          }
                          className="text-[11px] font-bold text-slate-500 hover:underline"
                        >
                          {tx('Bỏ chọn', 'Clear')}
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-1">
                      {shopItems.map((item) => {
                        const checked = (
                          promoBanner.selectedItemIds || []
                        ).includes(item.id);
                        const newPrice =
                          promoBanner.discountType === 'fixed_amount'
                            ? Math.max(
                                0,
                                item.price -
                                  (promoBanner.discountValue || 0)
                              )
                            : Math.max(
                                0,
                                Math.round(
                                  (item.price *
                                    (100 - (promoBanner.discountValue || 0))) /
                                    100
                                )
                              );
                        return (
                          <label
                            key={item.id}
                            className={`flex items-center gap-2.5 rounded-xl border p-2 cursor-pointer transition ${
                              checked
                                ? 'border-emerald-500 bg-emerald-50/80'
                                : 'border-slate-200 bg-white hover:bg-slate-50'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleBannerItem(item.id)}
                              className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                            />
                            {item.image_url && (
                              <img
                                src={item.image_url}
                                alt={item.name_i18n.vi}
                                className="h-9 w-9 rounded-lg object-cover shrink-0"
                              />
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold text-slate-900 truncate">
                                {item.name_i18n.vi}
                              </p>
                              <div className="flex items-center gap-1.5 text-[11px]">
                                <span className="font-extrabold text-emerald-700">
                                  {formatVnd(newPrice)}
                                </span>
                                <span className="line-through text-slate-400 text-[10px]">
                                  {formatVnd(item.price)}
                                </span>
                              </div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Step D: Banner Color Swatches (No text labels) & Text */}
              <div className="space-y-3 pt-2 border-t border-slate-100">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      {tx('Màu Banner', 'Banner color')}
                    </label>
                    <div className="flex items-center gap-2.5">
                      {BANNER_GRADIENT_SWATCHES.map((sw) => {
                        const active =
                          (promoBanner.bgGradient || 'amber_rose') === sw.id;
                        return (
                          <button
                            key={sw.id}
                            type="button"
                            onClick={() =>
                              setPromoBanner((prev) => ({
                                ...prev,
                                bgGradient: sw.id,
                              }))
                            }
                            aria-label={sw.id}
                            className={`h-8 w-8 rounded-full transition-transform ${sw.css} ${
                              active
                                ? 'scale-110 ring-2 ring-offset-2 ring-slate-900 shadow-sm'
                                : 'opacity-80 hover:opacity-100'
                            }`}
                          />
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex-1 min-w-[180px]">
                    <label htmlFor="promo-voucher-code" className="block text-xs font-bold text-slate-700 mb-1">
                      {tx('Mã ưu đãi (tùy chọn)', 'Voucher code (optional)')}
                    </label>
                    <input
                      id="promo-voucher-code"
                      type="text"
                      value={promoBanner.voucherCode || ''}
                      onChange={(e) => {
                        const code = e.target.value.toUpperCase();
                        setPromoBanner((prev) => ({
                          ...prev,
                          voucherCode: code,
                        }));
                        setWelcomePopup((prev) => ({
                          ...prev,
                          voucherCode: code,
                        }));
                      }}
                      placeholder={tx('VD: QLAOK15', 'e.g. QLAOK15')}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-mono font-bold text-emerald-700"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="promo-banner-title" className="block text-xs font-bold text-slate-700 mb-1">
                      {tx('Tiêu đề Banner', 'Banner title')}
                    </label>
                    <input
                      id="promo-banner-title"
                      type="text"
                      value={promoBanner.title}
                      onChange={(e) =>
                        setPromoBanner((prev) => ({
                          ...prev,
                          title: e.target.value,
                        }))
                      }
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-900"
                    />
                  </div>

                  <div>
                    <label htmlFor="promo-banner-subtitle" className="block text-xs font-bold text-slate-700 mb-1">
                      {tx('Mô tả phụ', 'Subtitle')}
                    </label>
                    <input
                      id="promo-banner-subtitle"
                      type="text"
                      value={promoBanner.subtitle || ''}
                      onChange={(e) =>
                        setPromoBanner((prev) => ({
                          ...prev,
                          subtitle: e.target.value,
                        }))
                      }
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800"
                    />
                  </div>
                </div>

                {/* Also Show as Welcome Popup Toggle */}
                <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <Gift className="h-5 w-5 text-rose-500 shrink-0" />
                    <div>
                      <p className="text-xs font-extrabold text-slate-900">
                        {tx(
                          'Hiển thị thêm Popup chào mừng khi khách vừa quét QR',
                          'Also show a Welcome Popup when guests scan QR'
                        )}
                      </p>
                      <p className="text-[11px] text-slate-600">
                        {tx(
                          'Popup hiển thị mã ưu đãi và chương trình giảm giá ngay khi mở trang',
                          'Popup displays this voucher code and offer right when the menu opens'
                        )}
                      </p>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    aria-label={tx('Hiển thị Popup chào mừng', 'Show welcome popup')}
                    checked={welcomePopup.enabled}
                    onChange={(e) =>
                      setWelcomePopup((prev) => ({
                        ...prev,
                        enabled: e.target.checked,
                        title: promoBanner.title || prev.title,
                        content: promoBanner.subtitle || prev.content,
                        voucherCode:
                          promoBanner.voucherCode || prev.voucherCode,
                      }))
                    }
                    className="h-5 w-5 rounded border-slate-300 text-emerald-600 cursor-pointer"
                  />
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: FLASH SALE STUDIO */}
          {studioTab === 'flash_sale' && (
            <div className="rounded-3xl border-2 border-rose-500/30 bg-white p-5 shadow-2xs space-y-5">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-600 text-amber-300">
                    <Zap className="h-5 w-5 fill-amber-300" />
                  </div>
                  <div>
                    <h2 className="text-sm font-black text-slate-900">
                      {tx(
                        'Flash Sale Giờ Vàng (Đếm ngược)',
                        'Flash Sale (Countdown)'
                      )}
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      {tx(
                        'Tạo kệ hàng giờ vàng có đồng hồ đếm ngược và gạch giá gốc trên thực đơn',
                        'Create a countdown shelf with automatic strike-through prices on the menu'
                      )}
                    </p>
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 cursor-pointer rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5">
                  <input
                    type="checkbox"
                    checked={flashSale.enabled}
                    onChange={(e) =>
                      setFlashSale((prev) => ({
                        ...prev,
                        enabled: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 rounded border-rose-300 text-rose-600"
                  />
                  <span className="text-xs font-extrabold text-rose-900">
                    {flashSale.enabled
                      ? t('common.enabled')
                      : t('common.disabled')}
                  </span>
                </label>
              </div>

              {/* Flash Sale Discount Type & Value */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    {tx('Kiểu giảm Flash Sale', 'Flash Sale discount type')}
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setFlashSale((prev) => ({
                          ...prev,
                          discountType: 'percent',
                          discountValue: 25,
                        }))
                      }
                      className={`rounded-xl border py-2 text-xs font-extrabold ${
                        flashSale.discountType === 'percent'
                          ? 'border-rose-600 bg-rose-50 text-rose-900'
                          : 'border-slate-200 bg-slate-50 text-slate-600'
                      }`}
                    >
                      {tx('Theo %', 'Percentage (%)')}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setFlashSale((prev) => ({
                          ...prev,
                          discountType: 'fixed_amount',
                          discountValue: 15000,
                        }))
                      }
                      className={`rounded-xl border py-2 text-xs font-extrabold ${
                        flashSale.discountType === 'fixed_amount'
                          ? 'border-rose-600 bg-rose-50 text-rose-900'
                          : 'border-slate-200 bg-slate-50 text-slate-600'
                      }`}
                    >
                      {tx('Số tiền (đ)', 'Fixed amount (VND)')}
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="flash-sale-discount-value" className="block text-xs font-bold text-slate-700 mb-1.5">
                    {tx('Mức giảm ({unit})', 'Discount value ({unit})', {
                      unit: flashSale.discountType === 'percent' ? '%' : 'VND',
                    })}
                  </label>
                  <input
                    id="flash-sale-discount-value"
                    type="number"
                    min={1}
                    value={flashSale.discountValue}
                    onChange={(e) =>
                      setFlashSale((prev) => ({
                        ...prev,
                        discountValue: Math.max(1, Number(e.target.value)),
                      }))
                    }
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-black text-rose-600"
                  />
                </div>
              </div>

              {/* Multi-Day + Time Slot Shared Schedule Picker */}
              <FlashSaleSchedulePicker
                flashSale={flashSale}
                onChange={(nextFs) => setFlashSale(nextFs)}
              />

              <div>
                <label htmlFor="flash-sale-title" className="block text-xs font-bold text-slate-700 mb-1">
                  {tx('Tiêu đề chương trình Flash Sale', 'Flash Sale title')}
                </label>
                <input
                  id="flash-sale-title"
                  type="text"
                  value={flashSale.title}
                  onChange={(e) =>
                    setFlashSale((prev) => ({ ...prev, title: e.target.value }))
                  }
                  placeholder={tx(
                    'VD: Giờ Vàng Giá Sốc - Giảm 25% Món Bán Chạy',
                    'e.g. Happy Hour Flash Sale - 25% Off Best Sellers'
                  )}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-900"
                />
              </div>

              {/* Flash Sale Item Selector */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700">
                    {tx(
                      'Chọn món đưa lên kệ Flash Sale ({count} món):',
                      'Select Flash Sale items ({count}):',
                      { count: flashSale.itemIds.length }
                    )}
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setFlashSale((prev) => ({
                          ...prev,
                          itemIds: shopItems.slice(0, 4).map((i) => i.id),
                        }))
                      }
                      className="text-[11px] font-bold text-rose-600 hover:underline"
                    >
                      {tx('Chọn 4 món đầu', 'Pick first 4')}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setFlashSale((prev) => ({
                          ...prev,
                          itemIds: shopItems.map((i) => i.id),
                        }))
                      }
                      className="text-[11px] font-bold text-emerald-700 hover:underline"
                    >
                      {tx('Chọn tất cả', 'Select all')}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-64 overflow-y-auto pr-1">
                  {shopItems.map((item) => {
                    const checked = flashSale.itemIds.includes(item.id);
                    const salePrice =
                      flashSale.discountType === 'fixed_amount'
                        ? Math.max(0, item.price - flashSale.discountValue)
                        : Math.max(
                            0,
                            Math.round(
                              (item.price *
                                (100 - flashSale.discountValue)) /
                                100
                            )
                          );

                    return (
                      <label
                        key={item.id}
                        className={`flex items-center gap-2.5 rounded-2xl border p-2.5 cursor-pointer transition ${
                          checked
                            ? 'border-rose-500 bg-rose-50/70 shadow-2xs'
                            : 'border-slate-200 bg-slate-50 hover:bg-white'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleFlashSaleItem(item.id)}
                          className="h-4 w-4 rounded border-slate-300 text-rose-600"
                        />
                        {item.image_url && (
                          <img
                            src={item.image_url}
                            alt={item.name_i18n.vi}
                            className="h-10 w-10 rounded-xl object-cover shrink-0"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-extrabold text-slate-900 truncate">
                            {item.name_i18n.vi}
                          </p>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <span className="text-xs font-black text-rose-600">
                              ⚡ {formatVnd(salePrice)}
                            </span>
                            <span className="text-[10px] line-through text-slate-400">
                              {formatVnd(item.price)}
                            </span>
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: MULTILINGUAL POSTS */}
          {studioTab === 'posts' && (
            <div className="space-y-4">
              <form
                onSubmit={handleCreatePost}
                className="rounded-3xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                    <Megaphone className="h-4 w-4 text-emerald-600" />
                    <span>
                      {tx(
                        'Đăng bản tin / thông báo đa ngôn ngữ',
                        'Publish Multilingual Announcement'
                      )}
                    </span>
                  </h2>

                  <button
                    type="button"
                    onClick={handleTranslatePost}
                    disabled={translating || !titleI18n.vi.trim()}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white shadow-2xs hover:bg-emerald-600 disabled:opacity-50"
                  >
                    {translating ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>
                          {tx(
                            'Đang dịch 8 ngôn ngữ...',
                            'Translating 8 languages...'
                          )}
                        </span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>
                          {tx(
                            '✨ Dịch tự động 8 ngôn ngữ',
                            '✨ Auto-translate 8 languages'
                          )}
                        </span>
                      </>
                    )}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1 w-fit">
                  {ALL_LOCALES.map((loc) => (
                    <button
                      key={loc}
                      type="button"
                      onClick={() => setActiveLangTab(loc)}
                      className={`flex min-h-8 items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold ${
                        activeLangTab === loc
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600'
                      }`}
                    >
                      <FlagIcon locale={loc} title={appLanguageName(loc, locale)} className="h-3.5 w-5" />
                      <span>{LOCALE_META[loc].short}</span>
                    </button>
                  ))}
                </div>

                <div className="space-y-3">
                  <div>
                    <label htmlFor="post-title" className="block text-xs font-bold text-slate-700 mb-1">
                      {tx('Tiêu đề ({lang}) *', 'Title ({lang}) *', {
                        lang: appLanguageName(activeLangTab, locale),
                      })}
                    </label>
                    <input
                      id="post-title"
                      type="text"
                      value={titleI18n[activeLangTab] || ''}
                      onChange={(e) =>
                        setTitleI18n((prev) => ({
                          ...prev,
                          [activeLangTab]: e.target.value,
                        }))
                      }
                      placeholder={tx(
                        'VD: Khuyến mãi mua 2 tặng 1 cuối tuần...',
                        'e.g. Weekend Buy 2 Get 1 Free promo...'
                      )}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-900"
                    />
                  </div>

                  <div>
                    <label htmlFor="post-content" className="block text-xs font-bold text-slate-700 mb-1">
                      {tx('Nội dung chi tiết ({lang})', 'Details ({lang})', {
                        lang: appLanguageName(activeLangTab, locale),
                      })}
                    </label>
                    <textarea
                      id="post-content"
                      rows={2}
                      value={contentI18n[activeLangTab] || ''}
                      onChange={(e) =>
                        setContentI18n((prev) => ({
                          ...prev,
                          [activeLangTab]: e.target.value,
                        }))
                      }
                      placeholder={tx('Mô tả chi tiết...', 'Details...')}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-800"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2">
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isPinned}
                      onChange={(e) => setIsPinned(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                    />
                    <span>
                      {tx(
                        '📌 Ghim đầu trang cửa hàng',
                        '📌 Pin to top of store page'
                      )}
                    </span>
                  </label>

                  <button
                    type="submit"
                    disabled={savingPost || !titleI18n.vi.trim()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    <Plus className="h-4 w-4" />
                    <span>
                      {savingPost
                        ? tx('Đang đăng...', 'Publishing...')
                        : tx('Đăng thông báo', 'Publish')}
                    </span>
                  </button>
                </div>
              </form>

              <div className="space-y-2.5">
                {postsError && (
                  <p
                    role="alert"
                    data-testid="posts-mutation-error"
                    className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-700"
                  >
                    {postsError}
                  </p>
                )}
                {loadingData ? (
                  <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center space-y-2">
                    <Loader2 className="mx-auto h-7 w-7 animate-spin text-emerald-600" />
                    <p className="text-xs font-bold text-slate-700">
                      {tx(
                        'Đang tải dữ liệu bản tin thông báo...',
                        'Loading announcements data...'
                      )}
                    </p>
                  </div>
                ) : posts.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-xs font-semibold text-slate-500">
                    {tx(
                      'Chưa có bản tin thông báo nào. Hãy tạo thông báo mới ở trên.',
                      'No announcements published yet. Create one using the form above.'
                    )}
                  </div>
                ) : (
                  posts.map((post) => (
                    <div
                      key={post.id}
                      className={`rounded-2xl border p-4 shadow-2xs flex items-start justify-between gap-3 ${
                        post.is_pinned
                          ? 'border-amber-300 bg-amber-50/50'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          {post.is_pinned && (
                            <span className="rounded-full bg-amber-400/30 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                              {tx('📌 Đang ghim', '📌 Pinned')}
                            </span>
                          )}
                          <h3 className="text-sm font-bold text-slate-900">
                            {post.title_i18n.vi}
                          </h3>
                        </div>
                        <p className="text-xs text-slate-600">
                          {post.content_i18n.vi}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleTogglePin(post)}
                          title={tx('Ghim / Bỏ ghim', 'Pin / Unpin')}
                          aria-label={tx('Ghim / Bỏ ghim', 'Pin / Unpin')}
                          className="rounded-xl border border-slate-200 bg-white p-2 text-slate-500"
                        >
                          <Pin className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeletePost(post)}
                          disabled={deletingPostId === post.id}
                          aria-busy={deletingPostId === post.id || undefined}
                          title={t('common.delete')}
                          aria-label={t('common.delete')}
                          className="rounded-xl border border-slate-200 bg-white p-2 text-slate-400 hover:text-rose-600 disabled:opacity-50"
                        >
                          {deletingPostId === post.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right Preview Sidebar Interactive Smartphone Viewer */}
        <RightPreviewSidebar
          shop={previewShop}
          savedSlug={activeShop.slug}
          savedShopName={activeShop.name}
          items={shopItems}
          isOpen={isPreviewSidebarOpen}
          onToggle={togglePreviewSidebar}
          onOpenPopupPreview={() => setPreviewPopupOpen(true)}
          subtitle={tx(
            'Xem trực tiếp Banner, Giảm giá & Flash Sale trên màn hình khách',
            'Live preview of Banner, Discounts & Flash Sale on guest screen'
          )}
        >
          <button
            type="button"
            onClick={() => setPreviewPopupOpen(true)}
            className="w-full rounded-2xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-extrabold text-amber-900 hover:bg-amber-100 flex items-center justify-center gap-1.5 transition"
          >
            <Eye className="h-3.5 w-3.5 text-amber-600" />
            <span>
              {tx(
                'Mở thử Popup chào mừng toàn màn hình',
                'Preview full-screen Welcome Popup'
              )}
            </span>
          </button>
        </RightPreviewSidebar>
      </div>

      {/* Welcome Popup Preview Modal */}
      <StorefrontWelcomePopup
        shop={fullScreenPreviewShop}
        locale={locale}
        isOpen={previewPopupOpen}
        onClose={() => setPreviewPopupOpen(false)}
      />

      {confirmDialog}
    </div>
  );
}
