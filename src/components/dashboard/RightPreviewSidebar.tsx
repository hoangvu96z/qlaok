'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronRight,
  ExternalLink,
  Eye,
  Loader2,
  Monitor,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import { CatalogItem, Shop } from '@/types/qlaok';
import { StorefrontPhonePreview } from '@/components/storefront/StorefrontCustomDecor';
import { useAppI18n } from '@/components/ui/AppI18nProvider';
import {
  buildPublicStorefrontMenuUrl,
  buildSavedStorefrontPreviewUrl,
  isAllowedSavedPreviewPath,
  isStorefrontReadOnlyPreview,
  normalizeSafePreviewSlug,
  STOREFRONT_PREVIEW_VIEWPORTS,
  type StorefrontPreviewMode,
  type StorefrontPreviewViewport,
} from '@/lib/storefront-preview';

const SAVED_PREVIEW_LOAD_TIMEOUT_MS = 15_000;

export interface RightPreviewSidebarProps {
  shop: Shop;
  /** Persisted shop slug from saved shop data (never unsaved draft form state). */
  savedSlug?: string;
  /** Persisted shop name from saved shop data (never unsaved draft form state). */
  savedShopName?: string;
  items?: CatalogItem[];
  isOpen: boolean;
  onToggle: () => void;
  onOpenPopupPreview?: () => void;
  subtitle?: string;
  children?: React.ReactNode;
}

export function RightPreviewSidebar({
  shop,
  savedSlug,
  savedShopName,
  items = [],
  isOpen,
  onToggle,
  onOpenPopupPreview,
  subtitle,
  children,
}: RightPreviewSidebarProps) {
  const { tx } = useAppI18n();
  const idPrefix = useId();
  const draftTabId = `${idPrefix}-draft-tab`;
  const savedTabId = `${idPrefix}-saved-tab`;

  // Preview mode and viewport stay purely in component state (never persisted in storage/cookies).
  const [previewMode, setPreviewMode] = useState<StorefrontPreviewMode>('draft');
  const [viewport, setViewport] = useState<StorefrontPreviewViewport>('mobile');
  const [reloadNonce, setReloadNonce] = useState(0);
  const [iframeStatus, setIframeStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [iframeErrorMessage, setIframeErrorMessage] = useState<string | null>(null);
  const [stageWidth, setStageWidth] = useState<number>(340);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const draftTabRef = useRef<HTMLButtonElement | null>(null);
  const savedTabRef = useRef<HTMLButtonElement | null>(null);

  const effectiveSavedSlug = normalizeSafePreviewSlug(savedSlug ?? shop.slug);
  const publicMenuUrl = buildPublicStorefrontMenuUrl(effectiveSavedSlug);
  const savedPreviewUrl = buildSavedStorefrontPreviewUrl(effectiveSavedSlug);
  const activeViewport = STOREFRONT_PREVIEW_VIEWPORTS[viewport];
  const shouldRenderIframe = isOpen && previewMode === 'saved' && Boolean(savedPreviewUrl);

  const displaySubtitle =
    previewMode === 'saved'
      ? tx(
          'Trang khách thực tế đã lưu (chỉ đọc)',
          'Saved customer storefront (read-only)'
        )
      : subtitle ||
        tx('Cập nhật trực tiếp theo cài đặt', 'Updates live as you edit');

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onToggle();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onToggle]);

  // Measure the available width inside the saved-preview stage so both 390px and 1280px viewports fit cleanly.
  useEffect(() => {
    if (!isOpen || previewMode !== 'saved') return;
    const el = stageRef.current;
    if (!el) return;

    const measure = () => {
      const nextWidth = Math.floor(el.getBoundingClientRect().width);
      if (nextWidth > 0) {
        setStageWidth(nextWidth);
      }
    };
    measure();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }

    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [isOpen, previewMode, viewport]);

  // Reset iframe loading state & guard against stalled loads when entering Saved mode or reloading.
  useEffect(() => {
    if (!isOpen || previewMode !== 'saved') return;
    if (!savedPreviewUrl) {
      setIframeStatus('error');
      setIframeErrorMessage(
        tx(
          'Cửa hàng chưa có đường dẫn hợp lệ để tải trang đã lưu.',
          'Storefront does not have a valid saved slug to preview.'
        )
      );
      return;
    }

    setIframeStatus('loading');
    setIframeErrorMessage(null);

    const timer = window.setTimeout(() => {
      setIframeStatus((prev) => {
        if (prev !== 'loading') return prev;
        setIframeErrorMessage(
          tx(
            'Tải trang đã lưu quá thời gian chờ. Vui lòng thử lại.',
            'Loading the saved storefront timed out. Please retry.'
          )
        );
        return 'error';
      });
    }, SAVED_PREVIEW_LOAD_TIMEOUT_MS);

    return () => window.clearTimeout(timer);
  }, [isOpen, previewMode, savedPreviewUrl, reloadNonce, tx]);

  const handleReloadSavedPreview = useCallback(() => {
    setIframeStatus('loading');
    setIframeErrorMessage(null);
    setReloadNonce((n) => n + 1);
  }, []);

  const handleIframeLoad = useCallback(() => {
    const frame = iframeRef.current;
    if (!frame || !effectiveSavedSlug) {
      setIframeStatus('ready');
      return;
    }

    try {
      const frameWindow = frame.contentWindow;
      const frameDoc = frame.contentDocument;
      if (frameWindow?.location) {
        const { pathname, search } = frameWindow.location;
        if (
          pathname &&
          pathname !== 'blank' &&
          !isAllowedSavedPreviewPath(pathname, effectiveSavedSlug)
        ) {
          setIframeStatus('error');
          setIframeErrorMessage(
            tx(
              'Khung xem trước chỉ được phép hiển thị đúng trang đã lưu của cửa hàng này.',
              'The preview is restricted to this store’s saved storefront pages.'
            )
          );
          return;
        }
        if (pathname && pathname !== 'blank' && !isStorefrontReadOnlyPreview(search)) {
          setIframeStatus('error');
          setIframeErrorMessage(
            tx(
              'Chế độ chỉ đọc không còn hiệu lực trên khung xem trước. Hãy tải lại để tiếp tục.',
              'Read-only preview mode was lost. Reload to safely inspect the saved page.'
            )
          );
          return;
        }
      }

      if (frameDoc) {
        const unavailableEl = frameDoc.querySelector(
          '[data-testid="storefront-unavailable-error"]'
        );
        if (unavailableEl) {
          setIframeStatus('error');
          setIframeErrorMessage(
            tx(
              'Trang cửa hàng đã lưu tạm thời không khả dụng. Vui lòng thử tải lại.',
              'The saved storefront is temporarily unavailable. Please try reloading.'
            )
          );
          return;
        }
        const docTitle = (frameDoc.title || '').toLowerCase();
        if (
          docTitle.includes('không tìm thấy cửa hàng') ||
          docTitle.includes('tạm thời không khả dụng') ||
          docTitle.includes('404')
        ) {
          setIframeStatus('error');
          setIframeErrorMessage(
            tx(
              'Không thể tải trang cửa hàng đã lưu. Hãy kiểm tra lại trạng thái cửa hàng rồi thử lại.',
              'Could not load the saved storefront page. Check store availability and retry.'
            )
          );
          return;
        }
      }
    } catch {
      // Cross-origin access error indicates navigation left this origin — block and show retryable error.
      setIframeStatus('error');
      setIframeErrorMessage(
        tx(
          'Không thể xác minh trạng thái chỉ đọc của trang xem trước. Vui lòng tải lại.',
          'Could not verify read-only status of the preview frame. Please reload.'
        )
      );
      return;
    }

    setIframeErrorMessage(null);
    setIframeStatus('ready');
  }, [effectiveSavedSlug, tx]);

  const handleIframeError = useCallback(() => {
    setIframeStatus('error');
    setIframeErrorMessage(
      tx(
        'Không thể tải trang cửa hàng đã lưu. Vui lòng kiểm tra kết nối và thử lại.',
        'Failed to load the saved storefront page. Check your connection and retry.'
      )
    );
  }, [tx]);

  // Selection by activation for tabs: arrow keys move focus between tabs; Enter/Space/click activates.
  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      if (e.key === 'Home') {
        draftTabRef.current?.focus();
        return;
      }
      if (e.key === 'End') {
        savedTabRef.current?.focus();
        return;
      }
      if (document.activeElement === draftTabRef.current) {
        savedTabRef.current?.focus();
      } else {
        draftTabRef.current?.focus();
      }
    }
  };

  const scale = Math.min(1, Math.max(0.2, stageWidth / activeViewport.width));
  const scaledWidth = Math.round(activeViewport.width * scale);
  const scaledHeight = Math.round(activeViewport.height * scale);
  const isWideSavedDesktop = previewMode === 'saved' && viewport === 'desktop';

  return (
    <>
      {/* Mobile / Tablet Backdrop when drawer is open on smaller viewports */}
      {isOpen && (
        <div
          onClick={onToggle}
          className="fixed inset-0 z-40 bg-slate-950/50 backdrop-blur-xs xl:hidden"
        />
      )}

      {/* Floating Right Edge Trigger Tab when Sidebar is collapsed */}
      {!isOpen && (
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={isOpen}
          aria-label={tx(
            'Mở khung xem trước màn hình khách',
            'Open customer screen preview'
          )}
          title={tx(
            'Mở khung xem trước màn hình khách',
            'Open customer screen preview'
          )}
          className="fixed right-0 top-24 z-40 flex items-center gap-2 rounded-l-2xl border border-r-0 border-emerald-500/40 bg-slate-950 px-3.5 py-3 text-xs font-black text-white shadow-2xl transition-all hover:bg-emerald-600 hover:pr-5"
        >
          <PanelRightOpen className="h-4 w-4 text-emerald-400" />
          <Smartphone className="h-4 w-4 text-emerald-400" />
          <span className="hidden sm:inline">
            {tx('Xem trước', 'Preview')}
          </span>
          <span className="sm:hidden">{tx('Xem', 'Preview')}</span>
        </button>
      )}

      {/* Docked Right Sidebar */}
      <aside
        aria-label={tx('Xem trước màn hình khách', 'Customer screen preview')}
        aria-hidden={!isOpen}
        data-testid="right-preview-sidebar"
        data-preview-mode={previewMode}
        className={`fixed inset-y-0 xl:top-14 right-0 z-40 w-full max-w-[min(380px,100vw)] max-xl:z-50 ${
          isWideSavedDesktop
            ? 'sm:max-w-[min(680px,100vw)] xl:max-w-[min(680px,55vw)]'
            : ''
        } bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col transition-[transform,max-width] duration-300 ease-in-out ${
          isOpen
            ? 'translate-x-0 visible'
            : 'translate-x-full pointer-events-none invisible'
        }`}
      >
        {/* Prominent Left-edge Handle Tab to Collapse Sidebar */}
        {isOpen && (
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={isOpen}
            aria-label={tx('Thu gọn khung xem trước (Esc)', 'Collapse preview (Esc)')}
            title={tx('Thu gọn khung xem trước (Esc)', 'Collapse preview (Esc)')}
            className="hidden sm:flex absolute -left-10 top-24 z-50 flex-col items-center justify-center gap-1 rounded-l-2xl border border-r-0 border-slate-700 bg-slate-900 px-2 py-3 text-white shadow-xl hover:bg-emerald-600 transition-colors cursor-pointer"
          >
            <ChevronRight className="h-4 w-4 text-emerald-400" />
            <span className="text-[9px] font-black uppercase tracking-tighter leading-none [writing-mode:vertical-rl]">
              {tx('Thu gọn', 'Hide')}
            </span>
          </button>
        )}

        {/* Right Sidebar Header */}
        <div className="px-3 sm:px-3.5 py-2.5 sm:py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/90 space-y-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="hidden sm:flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <h3 className="truncate text-xs font-black text-slate-900 dark:text-white">
                    {tx('Màn hình khách', 'Customer View')}
                  </h3>
                  {previewMode === 'saved' ? (
                    <span
                      data-testid="preview-mode-badge"
                      className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-black uppercase text-amber-800 dark:text-amber-300"
                    >
                      <ShieldCheck className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                      {tx('Chỉ đọc', 'Read-only')}
                    </span>
                  ) : (
                    <span
                      data-testid="preview-mode-badge"
                      className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-black uppercase text-emerald-600 dark:text-emerald-400"
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                      {tx('Trực tiếp', 'Live')}
                    </span>
                  )}
                </div>
                <p className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                  {displaySubtitle}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {publicMenuUrl && (
                <a
                  href={publicMenuUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="preview-open-external-link"
                  title={tx('Mở trang thực tế trên tab mới', 'Open live page in new tab')}
                  aria-label={tx('Mở trang thực tế trên tab mới', 'Open live page in new tab')}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:border-emerald-400 hover:text-emerald-600 transition"
                >
                  <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="hidden min-[360px]:inline">{tx('Mở', 'Open')}</span>
                </a>
              )}
              <button
                type="button"
                onClick={onToggle}
                aria-expanded={isOpen}
                aria-label={tx('Thu gọn khung xem trước (Esc)', 'Collapse preview (Esc)')}
                title={tx('Thu gọn khung xem trước (Esc)', 'Collapse preview (Esc)')}
                className="inline-flex items-center gap-1 rounded-xl bg-slate-900 dark:bg-slate-800 px-2 py-1.5 text-[11px] font-black text-white hover:bg-rose-600 transition cursor-pointer shadow-xs"
              >
                <PanelRightClose className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                <span className="hidden min-[360px]:inline">{tx('Ẩn', 'Hide')}</span>
                <X className="h-3 w-3 opacity-75 shrink-0" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Mode Switcher Tablist: Draft Preview vs Saved Storefront (Read-Only) */}
          <div
            role="tablist"
            aria-label={tx('Chế độ xem trước cửa hàng', 'Storefront preview mode')}
            className="grid grid-cols-2 gap-1 rounded-xl bg-slate-200/75 dark:bg-slate-800 p-1"
          >
            <button
              ref={draftTabRef}
              id={draftTabId}
              type="button"
              role="tab"
              aria-selected={previewMode === 'draft'}
              tabIndex={previewMode === 'draft' ? 0 : -1}
              data-testid="preview-mode-tab-draft"
              onClick={() => setPreviewMode('draft')}
              onKeyDown={handleTabKeyDown}
              className={`relative flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-extrabold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 ${
                previewMode === 'draft'
                  ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-xs border-b-2 border-emerald-600'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border-b-2 border-transparent'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{tx('Bản nháp', 'Draft preview')}</span>
            </button>

            <button
              ref={savedTabRef}
              id={savedTabId}
              type="button"
              role="tab"
              aria-selected={previewMode === 'saved'}
              tabIndex={previewMode === 'saved' ? 0 : -1}
              data-testid="preview-mode-tab-saved"
              onClick={() => setPreviewMode('saved')}
              onKeyDown={handleTabKeyDown}
              className={`relative flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-extrabold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 ${
                previewMode === 'saved'
                  ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-xs border-b-2 border-amber-500'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border-b-2 border-transparent'
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{tx('Trang đã lưu', 'Saved page')}</span>
            </button>
          </div>
        </div>

        {/* Scrollable Content Area with Separate Accessible Tabpanels */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden p-3 sm:p-4 no-scrollbar">
          {/* Panel 1: Draft Preview (Existing Live Mockup) */}
          <div
            role="tabpanel"
            aria-labelledby={draftTabId}
            hidden={previewMode !== 'draft'}
            data-testid="preview-panel-draft"
            className={previewMode === 'draft' ? 'space-y-3 flex flex-col items-center' : 'hidden'}
          >
            <div className="w-full max-w-full min-w-0">
              <StorefrontPhonePreview
                shop={shop}
                items={items}
                onOpenPopupPreview={onOpenPopupPreview}
              />
            </div>

            {children && <div className="w-full max-w-[330px] space-y-2.5">{children}</div>}
          </div>

          {/* Panel 2: Saved Customer Storefront (Strictly Read-Only Iframe) */}
          <div
            role="tabpanel"
            aria-labelledby={savedTabId}
            hidden={previewMode !== 'saved'}
            data-testid="preview-panel-saved"
            className={previewMode === 'saved' ? 'space-y-3' : 'hidden'}
          >
            {/* Explicit Saved-Data / Read-Only Notice */}
            <div
              role="note"
              data-testid="saved-preview-readonly-notice"
              className="rounded-2xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-[11px] text-amber-950 dark:border-amber-600/50 dark:bg-amber-950/60 dark:text-amber-100 space-y-1"
            >
              <div className="flex items-center gap-1.5 font-black">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                <span>
                  {tx(
                    'Dữ liệu đã lưu • Chế độ chỉ đọc',
                    'Saved data • Strictly read-only'
                  )}
                </span>
              </div>
              <p className="leading-relaxed text-amber-900 dark:text-amber-200/90">
                {tx(
                  'Đang nhúng trang khách thực tế đã lưu. Mọi thao tác gửi đơn, gọi phục vụ và ghi thống kê đều bị chặn; chỉnh sửa chưa lưu trên biểu mẫu sẽ chỉ hiển thị sau khi bạn bấm Lưu.',
                  'Embedding the persisted customer page. Order submission, table service calls, and analytics are blocked; unsaved form edits appear here only after saving.'
                )}
              </p>
              {publicMenuUrl && (
                <p className="truncate font-mono text-[10px] font-bold text-amber-800 dark:text-amber-300">
                  {publicMenuUrl}
                </p>
              )}
            </div>

            {/* Viewport Selector (Mobile 390px / Desktop 1280px) + Reload Action */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                role="group"
                aria-label={tx(
                  'Kích thước khung hình xem trước',
                  'Preview viewport width'
                )}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100/90 dark:bg-slate-800 p-0.5"
              >
                {(['mobile', 'desktop'] as const).map((presetKey) => {
                  const preset = STOREFRONT_PREVIEW_VIEWPORTS[presetKey];
                  const active = viewport === presetKey;
                  return (
                    <button
                      key={presetKey}
                      type="button"
                      aria-pressed={active}
                      data-testid={`preview-viewport-${presetKey}`}
                      onClick={() => setViewport(presetKey)}
                      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 ${
                        active
                          ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-xs ring-1 ring-slate-200 dark:ring-slate-700'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {presetKey === 'mobile' ? (
                        <Smartphone className="h-3 w-3 shrink-0" aria-hidden="true" />
                      ) : (
                        <Monitor className="h-3 w-3 shrink-0" aria-hidden="true" />
                      )}
                      <span>
                        {tx(preset.labelVi, preset.labelEn)}{' '}
                        <span className="font-mono text-[10px] opacity-75">
                          {preset.widthLabel}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={handleReloadSavedPreview}
                data-testid="saved-preview-reload"
                aria-label={tx('Tải lại trang đã lưu', 'Reload saved storefront')}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:border-emerald-400 hover:text-emerald-600 transition cursor-pointer"
              >
                <RefreshCw
                  className={`h-3 w-3 ${iframeStatus === 'loading' ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{tx('Tải lại', 'Reload')}</span>
              </button>
            </div>

            {/* Responsive Scaled Iframe Stage */}
            <div ref={stageRef} className="w-full min-w-0 flex flex-col items-center">
              <div
                data-testid="saved-preview-stage"
                data-viewport={viewport}
                data-viewport-width={activeViewport.width}
                style={{
                  width: `${scaledWidth}px`,
                  height: `${scaledHeight}px`,
                }}
                className="relative overflow-hidden rounded-2xl border-2 border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 shadow-lg"
              >
                {/* Accessible Loading Overlay */}
                {iframeStatus === 'loading' && (
                  <div
                    role="status"
                    aria-live="polite"
                    data-testid="saved-preview-loading"
                    className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2.5 bg-white/90 dark:bg-slate-950/90 p-6 text-center backdrop-blur-xs"
                  >
                    <Loader2
                      className="h-7 w-7 animate-spin text-emerald-600"
                      aria-hidden="true"
                    />
                    <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
                      {tx('Đang tải trang đã lưu...', 'Loading saved storefront...')}
                    </p>
                  </div>
                )}

                {/* Accessible Error Overlay with Retry Action */}
                {iframeStatus === 'error' && (
                  <div
                    role="alert"
                    data-testid="saved-preview-error"
                    className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-white dark:bg-slate-950 p-6 text-center"
                  >
                    <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300">
                      <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div className="space-y-1 max-w-xs">
                      <p className="text-xs font-black text-slate-900 dark:text-white">
                        {tx(
                          'Không thể hiển thị trang đã lưu',
                          'Unable to display saved page'
                        )}
                      </p>
                      <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                        {iframeErrorMessage ||
                          tx(
                            'Đã xảy ra lỗi khi tải trang cửa hàng đã lưu.',
                            'An error occurred while loading the saved storefront.'
                          )}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleReloadSavedPreview}
                      data-testid="saved-preview-retry"
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-black text-white hover:bg-emerald-500 transition cursor-pointer"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{tx('Thử lại', 'Retry')}</span>
                    </button>
                  </div>
                )}

                {shouldRenderIframe && savedPreviewUrl && (
                  <iframe
                    key={`${effectiveSavedSlug}:${reloadNonce}`}
                    ref={iframeRef}
                    src={savedPreviewUrl}
                    title={tx(
                      'Xem trước trang cửa hàng đã lưu của {name} (chỉ đọc)',
                      'Saved storefront preview for {name} (read-only)',
                      { name: savedShopName || effectiveSavedSlug || '' }
                    )}
                    data-testid="saved-storefront-iframe"
                    data-viewport={viewport}
                    data-preview-url={savedPreviewUrl}
                    referrerPolicy="same-origin"
                    onLoad={handleIframeLoad}
                    onError={handleIframeError}
                    style={{
                      width: `${activeViewport.width}px`,
                      height: `${activeViewport.height}px`,
                      transform: `scale(${scale})`,
                      transformOrigin: 'top left',
                    }}
                    className="block border-0 bg-white dark:bg-slate-950"
                  />
                )}
              </div>

              <p className="mt-1.5 text-[10px] font-medium text-slate-500 dark:text-slate-400 text-center">
                {tx(
                  'Khung hình {width}×{height}px (tỷ lệ {pct}%)',
                  'Viewport {width}×{height}px ({pct}% scale)',
                  {
                    width: String(activeViewport.width),
                    height: String(activeViewport.height),
                    pct: String(Math.round(scale * 100)),
                  }
                )}
              </p>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
