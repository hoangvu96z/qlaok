'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ShieldCheck,
  LayoutDashboard,
  Users,
  Store,
  Receipt,
  CreditCard,
  Cpu,
  RefreshCw,
  Search,
  ExternalLink,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Plus,
  LogOut,
  Sparkles,
  QrCode,
  Globe,
  TrendingUp,
  Eye,
  EyeOff,
  ArrowRight,
  Activity,
  PackageCheck,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import {
  clearStoredAuthOwner,
  getAdminBackupSession,
  getAuthHeaders,
  getStoredAuthOwner,
  isSuperAdmin,
  setStoredAuthOwner,
  startAdminImpersonation,
  stopAdminImpersonation,
  SUPER_ADMIN_EMAIL,
  revokeAndClearStoredAuthOwner,
} from '@/lib/auth-session';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import {
  AppLanguageSwitcher,
  useAppI18n,
} from '@/components/ui/AppI18nProvider';
import {
  AppDataTable,
  type TableColumn,
} from '@/components/ui/AppDataTable';
import { formatCurrency } from '@/lib/i18n-helper';
import { buildAdminOrderCancellationPayload } from '@/lib/admin-order-actions';
import { resolveAdminOverviewTodayOrderCount } from '@/lib/admin-overview-metrics';
import {
  computeHorizontalOverflowState,
  computeNextHorizontalScrollLeft,
  EMPTY_HORIZONTAL_OVERFLOW_STATE,
  type HorizontalOverflowState,
} from '@/lib/mobile-nav-scroll';
import { AdminQuickPlanConfirmDialog } from '@/components/admin/AdminQuickPlanConfirmDialog';
import { AdminLoginGate } from '@/components/admin/AdminLoginGate';
import { AdminSystemHealthSection } from '@/components/admin/AdminSystemHealthSection';
import type { AdminSystemHealthData } from '@/lib/admin-system-health';
import {
  createAdminQuickPlanFlow,
  type AdminQuickPlanFlowSnapshot,
  type AdminQuickPlanPresetId,
} from '@/lib/admin-plan-actions';
import {
  classifyAdminApiFailure,
  classifyAdminNetworkFailure,
  clearObsoleteFetchErrorToast,
  createAdminToastState,
  formatAdminFeedbackMessage,
  validateAdminGateEmail,
  type AdminFeedbackMessage,
  type AdminToastSource,
  type AdminToastState,
} from '@/lib/admin-ui-feedback';
import type {
  AnalyticsEvent,
  CatalogItem,
  OrderStatus,
  PaymentTransaction,
  PlanTier,
  Profile,
  Shop,
  ShopOrder,
  SupportedLocale,
} from '@/types/qlaok';

type AdminTab =
  | 'overview'
  | 'owners'
  | 'shops'
  | 'orders'
  | 'billing'
  | 'system';

interface EnrichedOwner extends Profile {
  shopsCount: number;
  shops: Array<{ id: string; name: string; slug: string; vertical: string }>;
  totalSpentSaas: number;
}

interface EnrichedShop extends Shop {
  ownerEmail: string;
  ownerName: string;
  ownerPlan: PlanTier;
  categoriesCount: number;
  itemsCount: number;
  ordersCount: number;
  shopGmv: number;
  qrScansCount: number;
}

interface EnrichedOrder extends ShopOrder {
  shopName: string;
  shopSlug: string;
  shopVertical: string;
}

interface EnrichedTransaction extends PaymentTransaction {
  ownerEmail: string;
  ownerName: string;
}

interface AdminDashboardData {
  adminProfile: Profile;
  kpis: {
    totalOwners: number;
    planBreakdown: { free: number; basic: number; premium: number };
    estimatedMrr: number;
    totalSaasRevenue: number;
    pendingTransactionsCount: number;
    totalShops: number;
    publishedShopsCount: number;
    hiddenShopsCount: number;
    verticalBreakdown: { fnb: number; service: number; retail: number };
    totalCategories: number;
    totalItems: number;
    totalPosts: number;
    totalOrders: number;
    todayOrdersCount?: number;
    todayPaidOrdersCount?: number;
    newOrdersCount: number;
    preparingOrdersCount: number;
    completedOrdersCount: number;
    cancelledOrdersCount: number;
    globalMposGmv: number;
    todayMposGmv: number;
    todayPaidMposGmv?: number;
    todayOrdersDateKey?: string;
    todayOrdersStatusSemantics?: string;
    totalQrScans: number;
    scanDoorCount: number;
    scanTableCount: number;
    showToStaffCount: number;
    wifiCopyCount: number;
    itemViewCount: number;
    langBreakdown: Array<{
      lang: SupportedLocale;
      count: number;
      percentage: number;
    }>;
  };
  owners: EnrichedOwner[];
  shops: EnrichedShop[];
  orders: EnrichedOrder[];
  transactions: EnrichedTransaction[];
  lowStockItems: Array<CatalogItem & { shopName: string }>;
  recentEvents: Array<AnalyticsEvent & { shopName: string }>;
  systemHealth: AdminSystemHealthData;
}

const LANG_LABELS: Record<SupportedLocale, string> = {
  vi: '🇻🇳 Tiếng Việt',
  en: '🇬🇧 English',
  ko: '🇰🇷 한국어',
  ja: '🇯🇵 日本語',
  zh: '🇨🇳 中文',
  es: '🇪🇸 Español',
  it: '🇮🇹 Italiano',
  ru: '🇷🇺 Русский',
};

export default function SuperAdminPortalPage() {
  const router = useRouter();
  const { locale, t, tx } = useAppI18n();
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [auditLogs, setAuditLogs] = useState<Array<{ id: string; action: string; actor_email: string; target_id: string | null; details: Record<string, unknown> | null; created_at: string }>>([]);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditAction, setAuditAction] = useState('all');
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<AdminFeedbackMessage | null>(null);
  const [auditReload, setAuditReload] = useState(0);
  const [adminUser, setAdminUser] = useState<Profile | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  // Admin Login Form state (when visiting /admin while not logged in as hoangvu96z@gmail.com)
  const [loginEmail, setLoginEmail] = useState(SUPER_ADMIN_EMAIL);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<AdminFeedbackMessage | null>(null);

  // Dashboard Data state
  const [data, setData] = useState<AdminDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<AdminFeedbackMessage | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const actionBusyRef = useRef(false);
  const quickPlanFlowRef = useRef(createAdminQuickPlanFlow());
  const [quickPlanState, setQuickPlanState] =
    useState<AdminQuickPlanFlowSnapshot>(() =>
      quickPlanFlowRef.current.getSnapshot()
    );
  const [toast, setToast] = useState<AdminToastState | null>(null);
  const toastIdRef = useRef(0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fetchRequestIdRef = useRef(0);

  // Filters & Modals
  const [ownerSearch, setOwnerSearch] = useState('');
  const [ownerPlanFilter, setOwnerPlanFilter] = useState<'all' | PlanTier>(
    'all'
  );
  const [showCreateOwner, setShowCreateOwner] = useState(false);
  const [newOwnerEmail, setNewOwnerEmail] = useState('');
  const [newOwnerName, setNewOwnerName] = useState('');
  const [newOwnerPhone, setNewOwnerPhone] = useState('');
  const [newOwnerPlan, setNewOwnerPlan] = useState<PlanTier>('free');

  const [shopSearch, setShopSearch] = useState('');
  const [shopVerticalFilter, setShopVerticalFilter] = useState<
    'all' | 'fnb' | 'service' | 'retail'
  >('all');

  const [orderStatusFilter, setOrderStatusFilter] = useState<
    'all' | OrderStatus
  >('all');
  const [orderShopFilter, setOrderShopFilter] = useState<string>('all');
  const [transactionSearch, setTransactionSearch] = useState('');
  const [transactionStatus, setTransactionStatus] = useState<'all' | 'pending' | 'completed'>('all');

  // AI Test state in System tab
  const [aiTestInput, setAiTestInput] = useState(
    'Phở bò tái nạm nước dùng ninh xương 12 giờ'
  );
  const [aiTestLoading, setAiTestLoading] = useState(false);
  const [aiTestOutput, setAiTestOutput] = useState<Record<
    string,
    string
  > | null>(null);

  // Mobile horizontal admin tab overflow affordance (#44)
  const adminNavRowRef = useRef<HTMLDivElement | null>(null);
  const adminNavScrollerRef = useRef<HTMLElement | null>(null);
  const adminNavContentRef = useRef<HTMLDivElement | null>(null);
  const adminNavRafRef = useRef<number | null>(null);
  const adminNavTabRefs = useRef<Partial<Record<AdminTab, HTMLButtonElement | null>>>({});
  const [adminNavOverflow, setAdminNavOverflow] = useState<HorizontalOverflowState>(
    EMPTY_HORIZONTAL_OVERFLOW_STATE
  );

  const measureAdminNavOverflow = useCallback(() => {
    const scroller = adminNavScrollerRef.current;
    if (!scroller) return;
    const outerWidth = adminNavRowRef.current?.clientWidth;
    const contentWidth = adminNavContentRef.current?.scrollWidth;
    const horizontalPadding = (() => {
      if (typeof window === 'undefined') return 0;
      const style = window.getComputedStyle(scroller);
      const pl = Number.parseFloat(style.paddingLeft) || 0;
      const pr = Number.parseFloat(style.paddingRight) || 0;
      return pl + pr;
    })();
    const next = computeHorizontalOverflowState({
      scrollLeft: scroller.scrollLeft,
      clientWidth: scroller.clientWidth,
      scrollWidth: scroller.scrollWidth,
      outerWidth,
      intrinsicContentWidth:
        typeof contentWidth === 'number' && contentWidth > 0
          ? contentWidth + horizontalPadding
          : undefined,
    });
    setAdminNavOverflow((prev) => {
      if (
        prev.hasOverflow === next.hasOverflow &&
        prev.canScrollStart === next.canScrollStart &&
        prev.canScrollEnd === next.canScrollEnd &&
        Math.abs(prev.progress - next.progress) < 0.002 &&
        Math.abs(prev.thumbRatio - next.thumbRatio) < 0.002 &&
        Math.abs(prev.thumbOffsetRatio - next.thumbOffsetRatio) < 0.002
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  const scheduleMeasureAdminNavOverflow = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (adminNavRafRef.current !== null) return;
    adminNavRafRef.current = window.requestAnimationFrame(() => {
      adminNavRafRef.current = null;
      measureAdminNavOverflow();
    });
  }, [measureAdminNavOverflow]);

  useEffect(() => {
    measureAdminNavOverflow();
    scheduleMeasureAdminNavOverflow();
    const scroller = adminNavScrollerRef.current;
    const content = adminNavContentRef.current;
    const row = adminNavRowRef.current;
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => scheduleMeasureAdminNavOverflow());
      if (row) ro.observe(row);
      if (scroller) ro.observe(scroller);
      if (content) ro.observe(content);
    }
    const onResize = () => scheduleMeasureAdminNavOverflow();
    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', onResize);
      if (adminNavRafRef.current !== null) {
        window.cancelAnimationFrame(adminNavRafRef.current);
        adminNavRafRef.current = null;
      }
    };
  }, [locale, data, measureAdminNavOverflow, scheduleMeasureAdminNavOverflow]);

  useEffect(() => {
    const activeEl = adminNavTabRefs.current[activeTab];
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({
        behavior: 'auto',
        inline: 'nearest',
        block: 'nearest',
      });
      scheduleMeasureAdminNavOverflow();
    }
  }, [activeTab, scheduleMeasureAdminNavOverflow]);

  const handleAdminNavStepScroll = (direction: 'start' | 'end') => {
    const scroller = adminNavScrollerRef.current;
    if (!scroller) return;
    if (direction === 'start' && !adminNavOverflow.canScrollStart) return;
    if (direction === 'end' && !adminNavOverflow.canScrollEnd) return;
    const targetLeft = computeNextHorizontalScrollLeft(
      {
        scrollLeft: scroller.scrollLeft,
        clientWidth: scroller.clientWidth,
        scrollWidth: scroller.scrollWidth,
      },
      direction
    );
    if (typeof scroller.scrollTo === 'function') {
      scroller.scrollTo({ left: targetLeft, behavior: 'smooth' });
    } else {
      scroller.scrollLeft = targetLeft;
    }
    scheduleMeasureAdminNavOverflow();
  };

  const clearToastTimer = useCallback(() => {
    if (toastTimerRef.current !== null) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
  }, []);

  const clearToast = useCallback(() => {
    clearToastTimer();
    setToast(null);
  }, [clearToastTimer]);

  const clearFetchErrorToast = useCallback(() => {
    setToast((prev) => {
      const next = clearObsoleteFetchErrorToast(prev);
      if (next !== prev && next === null) {
        clearToastTimer();
      }
      return next;
    });
  }, [clearToastTimer]);

  const showToastMessage = useCallback(
    (
      type: 'success' | 'error',
      message: string | AdminFeedbackMessage,
      source: AdminToastSource = 'admin_action'
    ) => {
      clearToastTimer();
      const id = ++toastIdRef.current;
      setToast(createAdminToastState({ id, type, source, message }));
      toastTimerRef.current = setTimeout(() => {
        setToast((prev) => (prev?.id === id ? null : prev));
        toastTimerRef.current = null;
      }, 6000);
    },
    [clearToastTimer]
  );

  useEffect(() => {
    return () => {
      clearToastTimer();
    };
  }, [clearToastTimer]);

  const handleAdminAuthFailure = useCallback(
    (message: AdminFeedbackMessage) => {
      clearStoredAuthOwner();
      setData(null);
      setLoadError(null);
      setAuditError(null);
      setAdminUser(null);
      clearToast();
      setLoginError(message);
    },
    [clearToast]
  );

  const parseApiJson = useCallback(
    async (
      res: Response
    ): Promise<{ data: Record<string, unknown>; invalidJson: boolean }> => {
      try {
        const parsed = await res.json();
        if (parsed && typeof parsed === 'object') {
          return { data: parsed as Record<string, unknown>, invalidJson: false };
        }
        return { data: {}, invalidJson: true };
      } catch {
        return { data: {}, invalidJson: true };
      }
    },
    []
  );

  useEffect(() => {
    if (auditAction !== 'all' && !auditLogs.some((row) => row.action === auditAction)) {
      setAuditAction('all');
    }
  }, [auditAction, auditLogs]);

  useEffect(() => {
    if (activeTab !== 'system' || !adminUser) return;
    const controller = new AbortController();
    setAuditLoading(true);
    setAuditError(null);
    fetch('/api/admin/audit?limit=100', {
      headers: getAuthHeaders(),
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (res) => {
        const { data: body, invalidJson } = await parseApiJson(res);
        if (controller.signal.aborted) return;
        if (!res.ok || invalidJson) {
          const failure = classifyAdminApiFailure({
            status: res.status,
            code: body.code,
            error: body.error,
            invalidJson,
            scope: 'audit',
          });
          if (failure.authAction === 'clear_session') {
            handleAdminAuthFailure(failure.message);
            return;
          }
          setAuditError(failure.message);
          return;
        }
        if (!Array.isArray(body.auditLogs)) {
          setAuditError({ kind: 'invalid_response' });
          return;
        }
        setAuditLogs(body.auditLogs);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setAuditError(classifyAdminNetworkFailure().message);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setAuditLoading(false);
      });
    return () => controller.abort();
  }, [
    activeTab,
    adminUser,
    auditReload,
    parseApiJson,
    handleAdminAuthFailure,
  ]);

  useEffect(() => {
    // If Super Admin was impersonating a shop owner and returned to /admin, restore Super Admin session
    const backup = getAdminBackupSession();
    if (backup && isSuperAdmin(backup)) {
      stopAdminImpersonation();
      setAdminUser(backup);
      setAuthChecked(true);
      return;
    }

    const stored = getStoredAuthOwner();
    if (stored && isSuperAdmin(stored)) {
      setAdminUser(stored);
      setAuthChecked(true);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const syncRes = await fetch('/api/auth', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ action: 'sync_user' }),
        });
        if (syncRes.ok) {
          const syncData = await syncRes.json();
          if (syncData.user && isSuperAdmin(syncData.user as Profile)) {
            const adminProfile = syncData.user as Profile;
            setStoredAuthOwner(adminProfile, syncData.accessToken);
            if (!cancelled) {
              setAdminUser(adminProfile);
            }
          }
        }
      } catch {
        // Ignore network failure during initial session hydration
      } finally {
        if (!cancelled) {
          setAuthChecked(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const fetchAdminData = useCallback(async () => {
    if (!adminUser) return;
    const requestId = ++fetchRequestIdRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/admin', {
        headers: getAuthHeaders(),
        cache: 'no-store',
      });
      const { data: json, invalidJson } = await parseApiJson(res);
      if (requestId !== fetchRequestIdRef.current) return;

      if (!res.ok || invalidJson) {
        const failure = classifyAdminApiFailure({
          status: res.status,
          code: json.code,
          error: json.error,
          invalidJson,
          scope: 'fetch',
        });
        if (failure.authAction === 'clear_session') {
          handleAdminAuthFailure(failure.message);
          return;
        }
        setLoadError(failure.message);
        showToastMessage('error', failure.message, 'admin_fetch');
        return;
      }

      setData(json as unknown as AdminDashboardData);
      setLoadError(null);
      clearFetchErrorToast();
    } catch {
      if (requestId !== fetchRequestIdRef.current) return;
      const networkFailure = classifyAdminNetworkFailure();
      setLoadError(networkFailure.message);
      showToastMessage('error', networkFailure.message, 'admin_fetch');
    } finally {
      if (requestId === fetchRequestIdRef.current) {
        setLoading(false);
      }
    }
  }, [
    adminUser,
    parseApiJson,
    handleAdminAuthFailure,
    showToastMessage,
    clearFetchErrorToast,
  ]);

  useEffect(() => {
    if (adminUser) {
      fetchAdminData();
    }
  }, [adminUser, fetchAdminData]);

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setLoadError(null);
    clearToast();
    setLoginLoading(true);
    try {
      const validation = validateAdminGateEmail(loginEmail);
      if (!validation.ok) {
        setLoginError(validation.message);
        setLoginLoading(false);
        return;
      }

      const oidcUrl = `/api/auth?action=oidc_start&mode=login&next=${encodeURIComponent('/admin')}&login_hint=${encodeURIComponent(validation.normalizedEmail)}`;
      if (typeof window !== 'undefined') {
        window.location.assign(oidcUrl);
      } else {
        router.push(oidcUrl);
      }
    } catch {
      setLoginError({ kind: 'login_failed' });
      setLoginLoading(false);
    }
  };

  const canReseedDemoData =
    process.env.NODE_ENV !== 'production' &&
    data?.systemHealth?.demoReseedAllowed !== false;

  const syncQuickPlanState = useCallback(() => {
    setQuickPlanState({ ...quickPlanFlowRef.current.getSnapshot() });
  }, []);

  const runAdminAction = async (
    payload: Record<string, unknown>,
    successMsg: string,
    options?: {
      onError?: (
        message: string,
        meta?: { sessionExpired?: boolean }
      ) => void;
    }
  ) => {
    if (!adminUser || actionBusyRef.current) return false;
    if (payload.action === 'reseed_demo_data' && !canReseedDemoData) {
      const blockedDescriptor: AdminFeedbackMessage = {
        kind: 'demo_reseed_forbidden',
      };
      showToastMessage('error', blockedDescriptor, 'admin_action');
      options?.onError?.(
        formatAdminFeedbackMessage(blockedDescriptor, localeRef.current)
      );
      return false;
    }
    actionBusyRef.current = true;
    setActionBusy(true);
    try {
      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: getAuthHeaders({
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify(payload),
      });
      const { data: json, invalidJson } = await parseApiJson(res);
      if (
        !res.ok ||
        invalidJson ||
        json.ok === false ||
        json.paymentResolutionRequired === true
      ) {
        const failure = classifyAdminApiFailure({
          status: res.status,
          code: json.code,
          error: json.error,
          paymentResolutionCode: json.paymentResolutionCode,
          invalidJson,
          scope: 'action',
        });
        const formattedError = formatAdminFeedbackMessage(
          failure.message,
          localeRef.current
        );
        if (failure.authAction === 'clear_session') {
          handleAdminAuthFailure(failure.message);
          options?.onError?.(formattedError, { sessionExpired: true });
          return false;
        }
        if (res.status === 409 || json.paymentResolutionRequired === true) {
          await fetchAdminData();
        }
        showToastMessage('error', failure.message, 'admin_action');
        options?.onError?.(formattedError, { sessionExpired: false });
        return false;
      }
      showToastMessage('success', successMsg, 'admin_action');
      await fetchAdminData();
      return true;
    } catch {
      const networkFailure = classifyAdminNetworkFailure();
      const formattedError = formatAdminFeedbackMessage(
        networkFailure.message,
        localeRef.current
      );
      showToastMessage('error', networkFailure.message, 'admin_action');
      options?.onError?.(formattedError, { sessionExpired: false });
      return false;
    } finally {
      actionBusyRef.current = false;
      setActionBusy(false);
    }
  };

  const requestQuickPlanChange = (
    owner: EnrichedOwner,
    presetId: AdminQuickPlanPresetId
  ) => {
    if (
      actionBusy ||
      actionBusyRef.current ||
      quickPlanFlowRef.current.isSubmitting()
    ) {
      return;
    }
    const opened = quickPlanFlowRef.current.requestChange(owner, presetId);
    if (opened) {
      syncQuickPlanState();
    }
  };

  const handleCancelQuickPlanChange = () => {
    if (quickPlanFlowRef.current.cancel()) {
      syncQuickPlanState();
    }
  };

  const handleConfirmQuickPlanChange = async () => {
    if (actionBusyRef.current || quickPlanFlowRef.current.isSubmitting()) {
      return;
    }
    await quickPlanFlowRef.current.confirm(
      locale,
      async (payload, successToast) => {
        syncQuickPlanState();
        let errorMessage: string | null = null;
        let sessionExpired = false;
        const ok = await runAdminAction(payload, successToast, {
          onError: (message, meta) => {
            errorMessage = message;
            sessionExpired = Boolean(meta?.sessionExpired);
          },
        });
        return { ok, error: errorMessage, sessionExpired };
      }
    );
    syncQuickPlanState();
  };

  const handleImpersonateShop = (shop: EnrichedShop) => {
    if (!adminUser || !data) return;
    const ownerProfile = data.owners.find((o) => o.id === shop.owner_id) || {
      id: shop.owner_id,
      email: shop.ownerEmail,
      full_name: shop.ownerName,
      plan: shop.ownerPlan || 'premium',
    };
    startAdminImpersonation(adminUser, ownerProfile, shop.id);
    router.push('/dashboard');
  };

  const handleCreateOwner = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await runAdminAction(
      {
        action: 'create_owner',
        email: newOwnerEmail,
        fullName: newOwnerName,
        phone: newOwnerPhone,
        plan: newOwnerPlan,
      },
      tx(
        'Đã tạo lời mời cho {email} (gói {plan}). Chủ quán cần đăng ký và xác thực đúng email này để nhận hồ sơ.',
        'Created an invitation for {email} ({plan} plan). The owner must register and verify this exact email to claim the profile.',
        { email: newOwnerEmail, plan: newOwnerPlan.toUpperCase() }
      )
    );
    if (ok) {
      setNewOwnerEmail('');
      setNewOwnerName('');
      setNewOwnerPhone('');
      setNewOwnerPlan('free');
      setShowCreateOwner(false);
    }
  };

  const handleTestAiTranslate = async () => {
    if (!aiTestInput.trim()) return;
    const shopId = data?.shops[0]?.id;
    if (!shopId) {
      showToastMessage(
        'error',
        tx('Cần có ít nhất một cửa hàng để kiểm tra dịch thuật.', 'Add at least one shop before testing translation.'),
        'ai_test'
      );
      return;
    }
    setAiTestLoading(true);
    setAiTestOutput(null);
    try {
      const res = await fetch('/api/ai/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shopId,
          purpose: 'catalog',
          itemNameVi: aiTestInput.trim(),
          vertical: 'fnb',
        }),
      });
      const { data: json, invalidJson } = await parseApiJson(res);
      if (!res.ok || invalidJson) {
        if (res.status === 401 || res.status === 403) {
          const failure = classifyAdminApiFailure({
            status: res.status,
            code: json.code,
            error: json.error,
            invalidJson,
            scope: 'action',
          });
          if (failure.authAction === 'clear_session') {
            handleAdminAuthFailure(failure.message);
            return;
          }
        }
        if (res.status >= 500) {
          const failure = classifyAdminApiFailure({
            status: res.status,
            code: json.code,
            error: json.error,
            invalidJson,
            scope: 'action',
          });
          showToastMessage(
            'error',
            failure.message.kind === 'owner_session_version_unavailable'
              ? failure.message
              : { kind: 'ai_translate_failed' },
            'ai_test'
          );
          return;
        }
        const safeApiError =
          typeof json.error === 'string' && json.error.trim()
            ? json.error.trim()
            : null;
        showToastMessage(
          'error',
          safeApiError || { kind: 'ai_translate_failed' },
          'ai_test'
        );
        return;
      }
      setAiTestOutput(
        (json.name_i18n || json.translations || json) as Record<string, string>
      );
      showToastMessage(
        'success',
        tx('Dịch tự động thành công!', 'Auto-translation succeeded!'),
        'ai_test'
      );
    } catch {
      showToastMessage('error', { kind: 'ai_translate_failed' }, 'ai_test');
    } finally {
      setAiTestLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      await revokeAndClearStoredAuthOwner();
      setData(null);
      setLoadError(null);
      clearToast();
      setAdminUser(null);
      router.replace('/login');
    } catch {
      showToastMessage(
        'error',
        tx(
          'Không thể thu hồi phiên đăng nhập. Kiểm tra kết nối rồi thử lại.',
          'Could not revoke your session. Check your connection and try again.'
        ),
        'logout'
      );
    }
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-slate-950 text-white theme-surface-page flex items-center justify-center">
        <div
          role="status"
          aria-label={tx(
            'Đang kiểm tra phiên đăng nhập Super Admin',
            'Checking Super Admin session'
          )}
          className="flex flex-col items-center gap-3"
        >
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-amber-400 border-t-transparent" />
          <p className="text-xs font-bold text-slate-300">
            {tx(
              'Đang kiểm tra quyền truy cập Super Admin...',
              'Checking Super Admin access...'
            )}
          </p>
        </div>
      </div>
    );
  }

  // If not logged in as Super Admin hoangvu96z@gmail.com, show dedicated Super Admin Gate
  if (!adminUser) {
    return (
      <AdminLoginGate
        loginEmail={loginEmail}
        loginLoading={loginLoading}
        loginError={loginError}
        toast={toast}
        onLoginEmailChange={setLoginEmail}
        onSubmit={handleAdminLogin}
      />
    );
  }

  const kpis = data?.kpis;
  const isApiHealthy = Boolean(
    data && !loadError && data.systemHealth?.supabaseConnected
  );
  const filteredOwners = (data?.owners || []).filter((o) => {
    const matchPlan =
      ownerPlanFilter === 'all' ? true : o.plan === ownerPlanFilter;
    const q = ownerSearch.trim().toLowerCase();
    const matchSearch =
      !q ||
      o.email.toLowerCase().includes(q) ||
      (o.full_name || '').toLowerCase().includes(q) ||
      (o.phone || '').toLowerCase().includes(q);
    return matchPlan && matchSearch;
  });

  const filteredShops = (data?.shops || []).filter((s) => {
    const matchVert =
      shopVerticalFilter === 'all' ? true : s.vertical === shopVerticalFilter;
    const q = shopSearch.trim().toLowerCase();
    const matchSearch =
      !q ||
      s.name.toLowerCase().includes(q) ||
      s.slug.toLowerCase().includes(q) ||
      s.ownerEmail.toLowerCase().includes(q) ||
      (s.city || '').toLowerCase().includes(q);
    return matchVert && matchSearch;
  });

  const filteredOrders = (data?.orders || []).filter((o) => {
    const matchStatus =
      orderStatusFilter === 'all' ? true : o.status === orderStatusFilter;
    const matchShop =
      orderShopFilter === 'all' ? true : o.shop_id === orderShopFilter;
    return matchStatus && matchShop;
  });

  const overviewShopColumns: TableColumn<EnrichedShop>[] = [
    {
      id: 'shop',
      name: tx('Cửa hàng', 'Shop'),
      sortable: true,
      selector: (shop) => shop.name,
      minWidth: '180px',
      wrap: true,
      cell: (shop) => (
        <div className="py-1">
          <p className="font-bold text-slate-900 dark:text-white">{shop.name}</p>
          <p className="text-[11px] text-slate-600 dark:text-slate-400">
            /s/{shop.slug} • {shop.city}
          </p>
        </div>
      ),
    },
    {
      id: 'owner',
      name: tx('Chủ quán', 'Owner'),
      sortable: true,
      selector: (shop) => shop.ownerEmail,
      minWidth: '180px',
      wrap: true,
      cell: (shop) => (
        <div className="py-1">
          <p className="font-semibold text-slate-800 dark:text-slate-200">{shop.ownerEmail}</p>
          <span className="inline-block rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-black uppercase text-amber-700 dark:text-amber-300">
            {shop.ownerPlan}
          </span>
        </div>
      ),
    },
    {
      id: 'items_orders',
      name: tx('Món / Đơn', 'Items / Orders'),
      sortable: true,
      right: true,
      selector: (shop) => shop.ordersCount,
      sortFunction: (a, b) =>
        Number(a.ordersCount || 0) - Number(b.ordersCount || 0) ||
        Number(a.itemsCount || 0) - Number(b.itemsCount || 0),
      minWidth: '140px',
      cell: (shop) => (
        <span className="font-semibold text-slate-700 dark:text-slate-300">
          {tx(
            '{items} món • {orders} đơn',
            '{items} items • {orders} orders',
            {
              items: shop.itemsCount,
              orders: shop.ordersCount,
            }
          )}
        </span>
      ),
    },
    {
      id: 'revenue',
      name: tx('Doanh thu', 'Revenue'),
      sortable: true,
      right: true,
      selector: (shop) => shop.shopGmv,
      sortFunction: (a, b) => Number(a.shopGmv || 0) - Number(b.shopGmv || 0),
      minWidth: '130px',
      cell: (shop) => (
        <span className="font-black text-emerald-700 dark:text-emerald-400">
          {formatCurrency(shop.shopGmv, shop.currency || 'VND')}
        </span>
      ),
    },
    {
      id: 'action',
      name: tx('Thao tác', 'Action'),
      right: true,
      ignoreRowClick: true,
      allowOverflow: true,
      minWidth: '150px',
      cell: (shop) => (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handleImpersonateShop(shop);
          }}
          className="inline-flex items-center gap-1 rounded-xl bg-amber-400 px-2.5 py-1.5 text-[11px] font-black text-slate-950 hover:bg-amber-300"
        >
          <span>{tx('Quản lý Quán', 'Manage Shop')}</span>
          <ArrowRight className="h-3 w-3" />
        </button>
      ),
    },
  ];

  const ownerColumns: TableColumn<EnrichedOwner>[] = [
    {
      id: 'owner',
      name: tx('Chủ quán / Email', 'Owner / Email'),
      sortable: true,
      selector: (owner) => owner.email,
      minWidth: '220px',
      wrap: true,
      cell: (owner) => {
        const isRootAdmin = owner.email.toLowerCase() === SUPER_ADMIN_EMAIL;
        return (
          <div className="py-1">
            <div className="flex items-center gap-2">
              <span className="font-black text-slate-900 dark:text-white">
                {owner.full_name || tx('Chủ quán', 'Shop Owner')}
              </span>
              {isRootAdmin && (
                <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-black text-slate-950">
                  👑 SUPER ADMIN
                </span>
              )}
            </div>
            <p className="text-slate-700 dark:text-slate-300 font-semibold mt-0.5">{owner.email}</p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              ID: {owner.id} {owner.phone ? `• 📞 ${owner.phone}` : ''}
            </p>
          </div>
        );
      },
    },
    {
      id: 'plan',
      name: tx('Gói hiện tại', 'Current Plan'),
      sortable: true,
      selector: (owner) => owner.plan,
      sortFunction: (a, b) =>
        a.plan.localeCompare(b.plan) ||
        (a.plan_expires_at ? new Date(a.plan_expires_at).getTime() : 0) -
          (b.plan_expires_at ? new Date(b.plan_expires_at).getTime() : 0),
      minWidth: '140px',
      wrap: true,
      cell: (owner) => (
        <div className="py-1">
          <span
            className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase ${
              owner.plan === 'premium'
                ? 'bg-amber-400 text-slate-950'
                : owner.plan === 'basic'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            {owner.plan}
          </span>
          {owner.plan_expires_at && (
            <p className="text-[10px] text-slate-600 dark:text-slate-400 mt-1">
              {tx('Hết hạn:', 'Expires:')}{' '}
              {new Date(owner.plan_expires_at).toLocaleDateString(
                locale === 'en' ? 'en-US' : 'vi-VN'
              )}
            </p>
          )}
        </div>
      ),
    },
    {
      id: 'shops',
      name: tx('Cửa hàng sở hữu', 'Owned Shops'),
      sortable: true,
      selector: (owner) => owner.shopsCount,
      sortFunction: (a, b) =>
        Number(a.shopsCount || 0) - Number(b.shopsCount || 0),
      minWidth: '190px',
      wrap: true,
      cell: (owner) =>
        owner.shops.length === 0 ? (
          <span className="text-slate-500 dark:text-slate-400 italic">
            {tx('Chưa tạo quán (0)', 'No shops (0)')}
          </span>
        ) : (
          <div className="space-y-1 py-1">
            {owner.shops.map((s) => (
              <div key={s.id} className="flex min-w-0 flex-col items-start gap-0.5">
                <span className="max-w-full break-words font-bold text-emerald-700 dark:text-emerald-300">{s.name}</span>
                <span className="max-w-full break-all text-[10px] text-slate-500 dark:text-slate-400">
                  (/s/{s.slug})
                </span>
              </div>
            ))}
          </div>
        ),
    },
    {
      id: 'quick_plan',
      name: tx('Đổi Gói Nhanh', 'Quick Plan Switch'),
      ignoreRowClick: true,
      allowOverflow: true,
      minWidth: '250px',
      wrap: true,
      cell: (owner) => {
        const isRootAdmin = owner.email.toLowerCase() === SUPER_ADMIN_EMAIL;
        return (
          <div className="flex flex-wrap items-center gap-1.5 py-1">
            {(['free', 'basic', 'premium'] as PlanTier[]).map((tier) => (
              <button
                key={tier}
                type="button"
                data-testid={`quick-plan-${owner.id}-${tier}`}
                disabled={
                  actionBusy ||
                  quickPlanState.submitting ||
                  (isRootAdmin && tier !== 'premium')
                }
                onClick={(e) => {
                  e.stopPropagation();
                  requestQuickPlanChange(owner, tier);
                }}
                className={`rounded-lg px-2.5 py-1 text-[10px] font-black uppercase border transition-all ${
                  owner.plan === tier
                    ? 'border-amber-400 bg-amber-400/20 text-amber-800 dark:text-amber-300'
                    : 'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 hover:border-slate-500'
                } disabled:opacity-40`}
              >
                {tier}
              </button>
            ))}
            <button
              type="button"
              data-testid={`quick-plan-${owner.id}-vip-1y`}
              disabled={actionBusy || quickPlanState.submitting}
              title={tx(
                'Đặt gói PREMIUM 365 ngày từ hôm nay (ghi đè hạn cũ)',
                'Set PREMIUM for 365 days from today (replaces existing expiry)'
              )}
              onClick={(e) => {
                e.stopPropagation();
                requestQuickPlanChange(owner, 'premium_vip_1y');
              }}
              className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[10px] font-bold text-amber-800 dark:text-amber-300 hover:bg-amber-500/20 disabled:opacity-40"
            >
              {tx('+1 Năm VIP', '+1 Year VIP')}
            </button>
          </div>
        );
      },
    },
    {
      id: 'security',
      name: tx('Bảo mật / Xóa', 'Security / Delete'),
      right: true,
      ignoreRowClick: true,
      allowOverflow: true,
      minWidth: '160px',
      cell: (owner) => {
        const isRootAdmin = owner.email.toLowerCase() === SUPER_ADMIN_EMAIL;
        return (
          <div className="inline-flex items-center gap-1.5">
            {!isRootAdmin && (
              <button
                type="button"
                disabled={actionBusy}
                onClick={(e) => {
                  e.stopPropagation();
                  if (
                    window.confirm(
                      tx(
                        'Bạn có chắc muốn xóa tài khoản {email} và toàn bộ {count} cửa hàng của họ?',
                        'Are you sure you want to delete account {email} and all {count} of their shops?',
                        {
                          email: owner.email,
                          count: owner.shopsCount,
                        }
                      )
                    )
                  ) {
                    runAdminAction(
                      {
                        action: 'delete_owner',
                        ownerId: owner.id,
                        email: owner.email,
                      },
                      tx(
                        'Đã xóa tài khoản {email}',
                        'Deleted account {email}',
                        { email: owner.email }
                      )
                    );
                  }
                }}
                className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-1.5 text-rose-700 dark:text-rose-400 hover:bg-rose-500/20"
                title={tx('Xóa tài khoản', 'Delete account')}
                aria-label={tx('Xóa tài khoản', 'Delete account')}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        );
      },
    },
  ];

  const submitAdminOrderCancellation = (
    order: EnrichedOrder,
    cancelledReason: string,
    refundReason?: string
  ) => {
    const result = buildAdminOrderCancellationPayload({
      orderId: order.id,
      paymentStatus: order.payment_status,
      cancelledReason,
      refundReason,
    });
    if (!result.ok) {
      const message =
        result.code === 'REFUND_REASON_REQUIRED'
            ? tx('Vui lòng nhập lý do hoàn tiền.', 'Enter a refund reason.')
            : result.code === 'REASON_TOO_LONG'
              ? tx(
                  'Mỗi lý do không được vượt quá 500 ký tự.',
                  'Each reason must be 500 characters or fewer.'
                )
              : tx('Không tìm thấy mã đơn.', 'Order ID is missing.');
      showToastMessage('error', message);
      return;
    }

    const successMessage =
      order.payment_status === 'paid'
        ? tx(
            'Đã ghi nhận hoàn tiền và hủy đơn #{code}',
            'Refund recorded and order #{code} cancelled',
            { code: order.order_code }
          )
        : tx(
            'Đã hủy đơn #{code} và hoàn tồn kho',
            'Cancelled order #{code} and restored stock',
            { code: order.order_code }
          );
    runAdminAction(result.payload, successMessage);
  };

  const orderColumns: TableColumn<EnrichedOrder>[] = [
    {
      id: 'order_code',
      name: tx('Mã đơn / Bàn', 'Order / Table'),
      sortable: true,
      selector: (order) => new Date(order.created_at).getTime() || 0,
      sortFunction: (a, b) =>
        (new Date(a.created_at).getTime() || 0) -
        (new Date(b.created_at).getTime() || 0),
      minWidth: '165px',
      wrap: true,
      cell: (order) => (
        <div className="py-1">
          <span className="font-black text-amber-700 dark:text-amber-300">#{order.order_code}</span>
          <p className="font-bold text-slate-900 dark:text-white">{order.table_label}</p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400">
            {new Date(order.created_at).toLocaleString(
              locale === 'en' ? 'en-US' : 'vi-VN'
            )}
          </p>
        </div>
      ),
    },
    {
      id: 'shop',
      name: tx('Cửa hàng', 'Shop'),
      sortable: true,
      selector: (order) => order.shopName,
      minWidth: '165px',
      wrap: true,
      cell: (order) => (
        <div className="py-1">
          <span className="font-bold text-emerald-700 dark:text-emerald-300">{order.shopName}</span>
          <p className="text-[10px] uppercase text-slate-600 dark:text-slate-400">
            {tx('Khách:', 'Guest:')} {order.visitor_lang} •{' '}
            {order.payment_method}
          </p>
        </div>
      ),
    },
    {
      id: 'items',
      name: tx('Chi tiết món', 'Items'),
      sortable: true,
      selector: (order) => order.items.length,
      sortFunction: (a, b) => Number(a.items.length) - Number(b.items.length),
      minWidth: '220px',
      wrap: true,
      cell: (order) => (
        <div className="space-y-0.5 py-1">
          {order.items.map((line, idx) => (
            <p key={idx} className="text-slate-800 dark:text-slate-200">
              <strong>{line.quantity}x</strong> {line.name_vi}
            </p>
          ))}
          {order.customer_note && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300 italic">
              {tx('Ghi chú:', 'Note:')} &ldquo;{order.customer_note}&rdquo;
            </p>
          )}
          {order.cancelled_reason && (
            <p className="text-[11px] text-slate-600 dark:text-slate-400">{tx('Lý do hủy:', 'Cancellation reason:')} {order.cancelled_reason}</p>
          )}
          {order.refund_reason && (
            <p className="text-[11px] text-slate-600 dark:text-slate-400">{tx('Lý do hoàn tiền:', 'Refund reason:')} {order.refund_reason}</p>
          )}
        </div>
      ),
    },
    {
      id: 'total_amount',
      name: tx('Tổng tiền', 'Total'),
      sortable: true,
      right: true,
      selector: (order) => order.total_amount,
      sortFunction: (a, b) =>
        Number(a.total_amount || 0) - Number(b.total_amount || 0),
      minWidth: '140px',
      wrap: true,
      cell: (order) => (
        <div className="py-1 text-right font-black text-emerald-700 dark:text-emerald-400">
          {formatCurrency(order.total_amount, 'VND')}
          <span className="block text-[10px] font-bold text-slate-600 dark:text-slate-400 uppercase">
            {order.payment_status === 'paid'
              ? tx('Đã thanh toán', 'Paid')
              : order.payment_status === 'refunded'
                ? tx('Đã hoàn tiền', 'Refunded')
              : tx('Chưa thu tiền', 'Unpaid')}
          </span>
        </div>
      ),
    },
    {
      id: 'status',
      name: tx('Trạng thái', 'Status'),
      sortable: true,
      selector: (order) => order.status,
      minWidth: '125px',
      cell: (order) => (
        <span
          className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase ${
            order.status === 'new'
              ? 'bg-amber-400 text-slate-950'
              : order.status === 'preparing'
                ? 'bg-sky-400 text-slate-950'
                : order.status === 'completed'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'bg-rose-500/20 text-rose-700 dark:text-rose-300'
          }`}
        >
          {order.status === 'new'
            ? tx('Mới', 'New')
            : order.status === 'preparing'
              ? tx('Đang làm', 'Preparing')
              : order.status === 'completed'
                ? tx('Hoàn tất', 'Completed')
                : tx('Đã hủy', 'Cancelled')}
        </span>
      ),
    },
    {
      id: 'actions',
      name: tx('Xử lý nhanh', 'Quick Action'),
      right: true,
      ignoreRowClick: true,
      allowOverflow: true,
      minWidth: '165px',
      cell: (order) => (
        <div className="inline-flex items-center gap-1.5">
          {(order.status === 'new' || order.status === 'preparing') && (
            <button
              type="button"
              disabled={actionBusy}
              onClick={(e) => {
                e.stopPropagation();
                runAdminAction(
                  {
                    action: 'update_order_status',
                    orderId: order.id,
                    status: 'completed',
                  },
                  tx('Đã hoàn tất đơn #{code}', 'Completed order #{code}', {
                    code: order.order_code,
                  })
                );
              }}
              className="rounded-lg bg-emerald-500 px-2.5 py-1 text-[10px] font-black text-slate-950 hover:bg-emerald-400"
            >
              {tx('Hoàn tất', 'Complete')}
            </button>
          )}
          {order.status !== 'cancelled' && order.payment_status !== 'paid' && (
            <button
              type="button"
              disabled={actionBusy}
              onClick={(e) => {
                e.stopPropagation();
                const cancelledReason = window.prompt(
                  tx('Nhập lý do hủy đơn (không bắt buộc)', 'Enter a cancellation reason (optional)')
                );
                if (cancelledReason === null) return;
                submitAdminOrderCancellation(order, cancelledReason.trim());
              }}
              className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[10px] font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-500/20"
            >
              {t('common.cancel')}
            </button>
          )}
          {order.status !== 'cancelled' && order.payment_status === 'paid' && (
            <button
              type="button"
              disabled={actionBusy}
              onClick={(e) => {
                e.stopPropagation();
                const refundReason = window.prompt(
                  tx(
                    'Nhập lý do hoàn tiền đã thực hiện cho khách',
                    'Enter the reason for the refund already issued to the customer'
                  )
                )?.trim();
                if (!refundReason) return;

                const cancelledReason = window.prompt(
                  tx(
                    'Nhập lý do hủy đơn (không bắt buộc)',
                    'Enter a cancellation reason (optional)'
                  )
                );
                if (cancelledReason === null) return;

                const amount = formatCurrency(
                  order.total_amount,
                  'VND',
                  locale
                );
                const confirmed = window.confirm(
                  tx(
                    'Xác nhận đã hoàn {amount} cho đơn #{code} và hủy đơn? Thao tác này chỉ ghi nhận trong Qlaok, không chuyển tiền. Chỉ tiếp tục sau khi bạn đã hoàn tiền cho khách.',
                    'Confirm that {amount} has already been refunded for order #{code} and cancel it? This only records the refund in Qlaok and does not transfer money. Continue only after the customer has been refunded.',
                    { amount, code: order.order_code }
                  )
                );
                if (!confirmed) return;

                submitAdminOrderCancellation(
                  order,
                  cancelledReason.trim(),
                  refundReason
                );
              }}
              className="rounded-lg border border-rose-600/40 bg-rose-600 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-rose-700"
            >
              {tx('Ghi nhận hoàn & hủy', 'Record refund & cancel')}
            </button>
          )}
        </div>
      ),
    },
  ];

  const transactionColumns: TableColumn<EnrichedTransaction>[] = [
    {
      id: 'order_code',
      name: tx('Mã giao dịch', 'Transaction Code'),
      sortable: true,
      selector: (trx) => new Date(trx.created_at).getTime() || 0,
      sortFunction: (a, b) =>
        (new Date(a.created_at).getTime() || 0) -
        (new Date(b.created_at).getTime() || 0),
      minWidth: '165px',
      wrap: true,
      cell: (trx) => (
        <div className="py-1">
          <span className="font-mono font-black text-amber-700 dark:text-amber-300">
            {trx.order_code}
          </span>
          <p className="text-[10px] text-slate-500 dark:text-slate-400">
            {new Date(trx.created_at).toLocaleString(
              locale === 'en' ? 'en-US' : 'vi-VN'
            )}
          </p>
        </div>
      ),
    },
    {
      id: 'owner',
      name: tx('Chủ quán', 'Owner'),
      sortable: true,
      selector: (trx) => trx.ownerEmail,
      minWidth: '190px',
      wrap: true,
      cell: (trx) => (
        <div className="py-1">
          <p className="font-bold text-slate-900 dark:text-white">{trx.ownerName}</p>
          <p className="text-[11px] text-slate-600 dark:text-slate-400">{trx.ownerEmail}</p>
        </div>
      ),
    },
    {
      id: 'target_plan',
      name: tx('Gói nâng cấp', 'Target Plan'),
      sortable: true,
      selector: (trx) => trx.target_plan,
      minWidth: '130px',
      cell: (trx) => (
        <span className="rounded-full bg-amber-400/20 px-2.5 py-0.5 text-[10px] font-black uppercase text-amber-800 dark:text-amber-300">
          {trx.target_plan}
        </span>
      ),
    },
    {
      id: 'amount',
      name: tx('Số tiền', 'Amount'),
      sortable: true,
      right: true,
      selector: (trx) => trx.amount,
      sortFunction: (a, b) => Number(a.amount || 0) - Number(b.amount || 0),
      minWidth: '130px',
      cell: (trx) => (
        <span className="font-black text-emerald-700 dark:text-emerald-400">
          {formatCurrency(trx.amount, 'VND')}
        </span>
      ),
    },
    {
      id: 'status',
      name: tx('Trạng thái', 'Status'),
      sortable: true,
      selector: (trx) => trx.status,
      minWidth: '150px',
      wrap: true,
      cell: (trx) => (
        <div className="py-1">
          <span
            className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase ${
              trx.status === 'completed'
                ? 'bg-emerald-500 text-slate-950'
                : trx.status === 'pending'
                  ? 'bg-amber-400 text-slate-950 animate-pulse'
                  : 'bg-rose-500/20 text-rose-700 dark:text-rose-300'
            }`}
          >
            {trx.status === 'completed'
              ? tx('Hoàn tất', 'Completed')
              : trx.status === 'pending'
                ? tx('Chờ duyệt', 'Pending')
                : trx.status}
          </span>
          {trx.bank_ref_id && (
            <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
              Ref: {trx.bank_ref_id}
            </p>
          )}
        </div>
      ),
    },
    {
      id: 'action',
      name: tx('Thao tác', 'Action'),
      right: true,
      ignoreRowClick: true,
      allowOverflow: true,
      minWidth: '175px',
      cell: (trx) =>
        trx.status === 'pending' ? (
          <button
            type="button"
            disabled={actionBusy}
            onClick={(e) => {
              e.stopPropagation();
              const rawAmount = window.prompt(
                tx('Giao dịch dự kiến {amount}. Nhập số tiền thực nhận từ ngân hàng (VND) sau khi đối chiếu:', 'Expected transaction amount: {amount}. Enter the amount actually received from the bank (VND) after verification:', { amount: formatCurrency(trx.amount, 'VND') })
              );
              if (rawAmount === null) return;
              const transferAmount = Number(rawAmount.trim());
              if (!Number.isSafeInteger(transferAmount) || transferAmount <= 0) {
                showToastMessage('error', tx('Số tiền phải là số nguyên dương.', 'Amount must be a positive whole number.'));
                return;
              }
              const bankReference = window.prompt(
                tx('Mã tham chiếu ngân hàng (không bắt buộc):', 'Bank reference (optional):')
              );
              if (bankReference === null) return;
              runAdminAction(
                {
                  action: 'approve_transaction',
                  orderCode: trx.order_code,
                  ownerId: trx.user_id,
                  transferAmount,
                  ...(bankReference.trim() ? { bankRefId: bankReference.trim() } : {}),
                },
                tx(
                  'Đã duyệt giao dịch {code} & nâng cấp gói {plan} cho {email}!',
                  'Approved transaction {code} & upgraded {email} to {plan}!',
                  {
                    code: trx.order_code,
                    plan: trx.target_plan.toUpperCase(),
                    email: trx.ownerEmail,
                  }
                )
              );
            }}
            className="inline-flex items-center gap-1 rounded-xl bg-emerald-500 px-3 py-1.5 text-[11px] font-black text-slate-950 hover:bg-emerald-400"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>{tx('Duyệt & Kích hoạt', 'Approve & Activate')}</span>
          </button>
        ) : (
          <span className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">
            {tx('Đã hoàn tất', 'Completed')}
          </span>
        ),
    },
  ];

  const NAV_TABS: Array<{
    id: AdminTab;
    label: string;
    icon: React.ElementType;
    badge?: string | number;
  }> = [
    {
      id: 'overview',
      label: t('admin.tabOverview'),
      icon: LayoutDashboard,
    },
    {
      id: 'owners',
      label: t('admin.tabAccounts'),
      icon: Users,
      badge: kpis?.totalOwners,
    },
    {
      id: 'shops',
      label: t('admin.tabShops'),
      icon: Store,
      badge: kpis?.totalShops,
    },
    {
      id: 'orders',
      label: t('admin.tabOrders'),
      icon: Receipt,
      badge: kpis?.newOrdersCount
        ? tx('{count} mới', '{count} new', { count: kpis.newOrdersCount })
        : kpis?.totalOrders,
    },
    {
      id: 'billing',
      label: t('admin.tabBilling'),
      icon: CreditCard,
      badge: kpis?.pendingTransactionsCount
        ? tx('{count} chờ', '{count} pending', {
            count: kpis.pendingTransactionsCount,
          })
        : undefined,
    },
    {
      id: 'system',
      label: t('admin.tabSystem'),
      icon: Cpu,
    },
  ];

  const resolvedToastText = toast
    ? formatAdminFeedbackMessage(toast.message, locale)
    : '';
  const resolvedLoadError = loadError
    ? formatAdminFeedbackMessage(loadError, locale)
    : null;
  const resolvedAuditError = auditError
    ? formatAdminFeedbackMessage(auditError, locale)
    : null;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 theme-surface-page flex flex-col md:flex-row">
      {/* High-Contrast Semantic Toast Notification */}
      {toast && resolvedToastText && (
        <div
          role={toast.type === 'error' ? 'alert' : 'status'}
          data-testid="admin-toast"
          data-toast-source={toast.source}
          className={`fixed top-4 right-4 z-50 max-w-md rounded-2xl border px-4 py-3 text-xs font-bold shadow-2xl flex items-start gap-2.5 ${
            toast.type === 'success'
              ? 'border-emerald-500/60 bg-emerald-950/95 text-emerald-200'
              : 'border-rose-500/60 bg-rose-950/95 text-rose-200'
          }`}
        >
          <div
            className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-lg ${
              toast.type === 'success'
                ? 'bg-emerald-500/20 text-emerald-400'
                : 'bg-rose-500/20 text-rose-400'
            }`}
          >
            {toast.type === 'success' ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : (
              <AlertTriangle className="h-3.5 w-3.5" />
            )}
          </div>
          <span className="flex-1 leading-relaxed">{resolvedToastText}</span>
        </div>
      )}

      {/* Left Sidebar */}
      <aside className="w-full md:w-64 md:shrink-0 md:fixed md:inset-y-0 md:left-0 bg-slate-900 border-b md:border-b-0 md:border-r border-slate-800 flex flex-col z-30">
        <div className="p-4 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-amber-400 text-slate-950 font-black shadow-md">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <span className="block text-xs font-black text-white tracking-tight whitespace-normal break-words">
                {t('admin.title')}
              </span>
              <span className="block text-[10px] font-bold text-amber-400 truncate">
                {SUPER_ADMIN_EMAIL}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={fetchAdminData}
            disabled={loading || actionBusy}
            title={t('admin.refreshData')}
            aria-label={t('admin.refreshData')}
            className="shrink-0 rounded-xl border border-slate-700 bg-slate-800 p-2 text-slate-300 hover:text-white hover:border-amber-400"
          >
            <RefreshCw
              className={`h-4 w-4 ${loading ? 'animate-spin text-amber-400' : ''}`}
            />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div
          ref={adminNavRowRef}
          data-testid="admin-nav-container"
          data-has-overflow={adminNavOverflow.hasOverflow ? 'true' : 'false'}
          className="relative flex items-center md:block md:flex-1 md:overflow-y-auto"
        >
          {adminNavOverflow.hasOverflow && (
            <button
              type="button"
              onClick={() => handleAdminNavStepScroll('start')}
              aria-label={tx('Cuộn thanh tab sang trái', 'Scroll admin tabs left')}
              title={tx('Cuộn thanh tab sang trái', 'Scroll admin tabs left')}
              aria-disabled={!adminNavOverflow.canScrollStart}
              data-testid="admin-nav-scroll-start"
              className={`md:hidden shrink-0 flex min-h-[44px] min-w-[36px] items-center justify-center border-r border-slate-800 transition-colors ${
                adminNavOverflow.canScrollStart
                  ? 'bg-slate-800/90 text-amber-300 hover:bg-slate-800'
                  : 'bg-slate-900/60 text-slate-600 cursor-default'
              }`}
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
          )}

          <div className="relative flex-1 min-w-0">
            <div
              aria-hidden="true"
              data-testid="admin-nav-fade-start"
              className={`md:hidden pointer-events-none absolute inset-y-0 left-0 z-10 w-6 bg-gradient-to-r from-slate-900 via-slate-900/80 to-transparent transition-opacity ${
                adminNavOverflow.hasOverflow && adminNavOverflow.canScrollStart
                  ? 'opacity-100'
                  : 'opacity-0'
              }`}
            />
            <div
              aria-hidden="true"
              data-testid="admin-nav-fade-end"
              className={`md:hidden pointer-events-none absolute inset-y-0 right-0 z-10 w-6 bg-gradient-to-l from-slate-900 via-slate-900/80 to-transparent transition-opacity ${
                adminNavOverflow.hasOverflow && adminNavOverflow.canScrollEnd
                  ? 'opacity-100'
                  : 'opacity-0'
              }`}
            />

            <nav
              ref={adminNavScrollerRef}
              aria-label={tx('Điều hướng quản trị', 'Admin navigation')}
              onScroll={scheduleMeasureAdminNavOverflow}
              className="flex md:flex-col p-2.5 overflow-x-auto md:overflow-x-hidden md:overflow-y-auto no-scrollbar flex-1"
            >
              <div
                ref={adminNavContentRef}
                className="flex md:flex-col gap-1 min-w-max md:min-w-0 md:w-full"
              >
                {NAV_TABS.map((tab) => {
                  const Icon = tab.icon;
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      ref={(el) => {
                        adminNavTabRefs.current[tab.id] = el;
                      }}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      aria-current={active ? 'page' : undefined}
                      className={`shrink-0 flex min-h-[40px] items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-bold whitespace-nowrap transition-all ${
                        active
                          ? 'bg-amber-400 text-slate-950 shadow-md font-black'
                          : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span className="whitespace-nowrap md:truncate">{tab.label}</span>
                      </div>
                      {tab.badge !== undefined && (
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-black ${
                            active
                              ? 'bg-slate-950 text-amber-400 keep-dark-surface'
                              : 'bg-slate-800 text-slate-300'
                          }`}
                        >
                          {tab.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </nav>
          </div>

          {adminNavOverflow.hasOverflow && (
            <button
              type="button"
              onClick={() => handleAdminNavStepScroll('end')}
              aria-label={tx('Cuộn thanh tab sang phải', 'Scroll admin tabs right')}
              title={tx('Cuộn thanh tab sang phải', 'Scroll admin tabs right')}
              aria-disabled={!adminNavOverflow.canScrollEnd}
              data-testid="admin-nav-scroll-end"
              className={`md:hidden shrink-0 flex min-h-[44px] min-w-[36px] items-center justify-center border-l border-slate-800 transition-colors ${
                adminNavOverflow.canScrollEnd
                  ? 'bg-slate-800/90 text-amber-300 hover:bg-slate-800'
                  : 'bg-slate-900/60 text-slate-600 cursor-default'
              }`}
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
        {adminNavOverflow.hasOverflow && (
          <div
            aria-hidden="true"
            data-testid="admin-nav-scroll-track"
            className="md:hidden relative h-1 w-full bg-slate-800 overflow-hidden"
          >
            <div
              className="absolute inset-y-0 rounded-full bg-amber-400 transition-[left,width] duration-150 ease-out"
              style={{
                width: `${(adminNavOverflow.thumbRatio * 100).toFixed(1)}%`,
                left: `${(adminNavOverflow.thumbOffsetRatio * 100).toFixed(1)}%`,
              }}
            />
          </div>
        )}

        {/* Quick Links & Logout */}
        <div className="hidden md:block p-3 border-t border-slate-800 space-y-2">
          <Link
            href="/dashboard"
            className="flex items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-300 hover:bg-emerald-500/20"
          >
            <Store className="h-4 w-4" />
            <span>{t('admin.backToCms')}</span>
          </Link>
          <div className="flex items-center justify-between rounded-xl bg-slate-950 px-3 py-2 border border-slate-800">
            <div className="min-w-0">
              <p className="truncate text-[11px] font-black text-amber-300">
                👑 Super Admin
              </p>
              <p className="truncate text-[10px] text-slate-400">
                {adminUser.email}
              </p>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              title={t('admin.logout')}
              aria-label={t('admin.logout')}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Wrapper (md:pl-64 isolates sidebar offset from inner responsive padding) */}
      <div className="flex-1 md:pl-64 flex flex-col min-h-screen min-w-0">
        <main className="flex-1 w-full p-4 sm:p-6 space-y-6">
          <div className="flex flex-wrap items-center gap-2 md:hidden">
            <Link href="/dashboard" className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/40 px-3 py-2 text-xs font-bold text-emerald-300">
              <Store className="h-4 w-4" /> {t('admin.backToCms')}
            </Link>
            <button type="button" onClick={handleLogout} className="inline-flex items-center gap-2 rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-200">
              <LogOut className="h-4 w-4" /> {t('admin.logout')}
            </button>
          </div>
          {/* Top Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-3xl border border-slate-800 bg-slate-900/90 p-5">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/15 border border-amber-400/30 px-2.5 py-0.5 text-[10px] font-black uppercase text-amber-300">
                  👑 {t('admin.title')}
                </span>
                {loading && !data ? (
                  <span
                    data-testid="admin-api-status"
                    className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 border border-sky-500/30 px-2.5 py-0.5 text-[10px] font-bold text-sky-300"
                  >
                    ● {tx('Đang đồng bộ...', 'Syncing...')}
                  </span>
                ) : loadError ? (
                  <span
                    data-testid="admin-api-status"
                    className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 border border-rose-500/40 px-2.5 py-0.5 text-[10px] font-bold text-rose-300"
                  >
                    ● {tx('Lỗi kết nối API', 'API connection error')}
                  </span>
                ) : isApiHealthy ? (
                  <span
                    data-testid="admin-api-status"
                    className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300"
                  >
                    ● {tx('Trực tuyến', 'Online')}
                  </span>
                ) : (
                  <span
                    data-testid="admin-api-status"
                    className="inline-flex items-center gap-1 rounded-full bg-amber-400/15 border border-amber-400/30 px-2.5 py-0.5 text-[10px] font-bold text-amber-300"
                  >
                    ● {tx('Chưa đồng bộ', 'Not synced')}
                  </span>
                )}
              </div>
              <h1 className="mt-1.5 text-xl sm:text-2xl font-black text-white">
                {NAV_TABS.find((tab) => tab.id === activeTab)?.label}
              </h1>
              <p className="text-xs text-slate-400">{t('admin.subtitle')}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <AppLanguageSwitcher variant="dark" />
              <ThemeToggle />
              <Link
                href="/explore"
                target="_blank"
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-bold text-slate-200 hover:border-slate-600"
              >
                <Globe className="h-3.5 w-3.5 text-emerald-400" />
                <span>{tx('Danh bạ Quán (/explore)', 'Directory (/explore)')}</span>
              </Link>
              <button
                type="button"
                onClick={fetchAdminData}
                disabled={loading || actionBusy}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 py-2 text-xs font-black text-slate-950 hover:bg-amber-300 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                />
                <span>{t('admin.refreshData')}</span>
              </button>
            </div>
          </div>

          {/* Persistent Error State Card (when /api/admin fails) */}
          {resolvedLoadError && (
            <div
              role="alert"
              data-testid="admin-error-state"
              className="rounded-3xl border border-rose-500/50 bg-rose-950/90 p-6 space-y-4 shadow-lg"
            >
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                <div className="flex items-start gap-3.5">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-rose-500/40 bg-rose-500/20 text-rose-400">
                    <AlertTriangle className="h-6 w-6" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="text-base font-black text-rose-200">
                      {tx(
                        'Không thể tải dữ liệu Quản trị',
                        'Could not load admin data'
                      )}
                    </h2>
                    <p className="text-xs font-bold text-rose-300 leading-relaxed">
                      {resolvedLoadError}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {tx(
                        'Kiểm tra kết nối và thử tải lại.',
                        'Check your connection and try reloading.'
                      )}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={fetchAdminData}
                    disabled={loading || actionBusy}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2.5 text-xs font-black text-slate-950 hover:bg-amber-300 disabled:opacity-50 shadow-sm"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                    />
                    <span>{tx('Thử tải lại', 'Retry')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-xs font-bold text-slate-200 hover:border-rose-400"
                  >
                    <LogOut className="h-3.5 w-3.5 text-rose-400" />
                    <span>{tx('Đăng nhập lại', 'Sign in again')}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Persistent Loading State Card (while initial /api/admin request is in-flight) */}
          {loading && !data && !loadError && (
            <div
              role="status"
              data-testid="admin-loading-state"
              className="rounded-3xl border border-slate-800 bg-slate-900 p-6 space-y-5"
            >
              <div className="flex items-center gap-3.5">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-amber-400/30 bg-amber-400/15 text-amber-400">
                  <RefreshCw className="h-5 w-5 animate-spin" />
                </div>
                <div>
                  <h2 className="text-sm font-black text-white">
                    {tx(
                      'Đang tải dữ liệu quản trị...',
                      'Loading administration data...'
                    )}
                  </h2>
                  <p className="text-xs text-slate-400">
                    {tx(
                      'Đang đồng bộ danh sách Chủ quán, Cửa hàng, Đơn hàng và trạng thái hệ thống.',
                      'Syncing shop owners, stores, orders, and system status.'
                    )}
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((skeletonId) => (
                  <div
                    key={skeletonId}
                    className="rounded-2xl border border-slate-800 bg-slate-950 p-4 space-y-2.5 animate-pulse"
                  >
                    <div className="h-3 w-28 rounded bg-slate-800" />
                    <div className="h-6 w-36 rounded bg-slate-800" />
                    <div className="h-2.5 w-24 rounded bg-slate-800" />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ==================== TAB 1: EXECUTIVE OVERVIEW ==================== */}
          {activeTab === 'overview' && kpis && (
            <div className="space-y-6">
              {/* 4 Primary Executive KPI Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-3xl border border-amber-500/30 bg-slate-900 p-5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-400">
                      {tx('Doanh thu Gói cước & MRR', 'Plan Revenue & MRR')}
                    </span>
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-400/30 bg-amber-400/15 text-amber-400">
                      <CreditCard className="h-4 w-4" />
                    </span>
                  </div>
                  <p className="text-2xl font-black text-amber-400">
                    {formatCurrency(kpis.totalSaasRevenue, 'VND')}
                  </p>
                  <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1 border-t border-slate-800">
                    <span>{tx('MRR ước tính:', 'Estimated MRR:')}</span>
                    <strong className="text-white">
                      {formatCurrency(kpis.estimatedMrr, 'VND')}
                      {tx('/tháng', '/mo')}
                    </strong>
                  </div>
                </div>

                <div className="rounded-3xl border border-emerald-500/30 bg-slate-900 p-5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-400">
                      {tx('Tổng GMV Đơn hàng Toàn sàn', 'Total Platform GMV')}
                    </span>
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-400">
                      <TrendingUp className="h-4 w-4" />
                    </span>
                  </div>
                  <p className="text-2xl font-black text-emerald-400">
                    {formatCurrency(kpis.globalMposGmv, 'VND')}
                  </p>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400 pt-1 border-t border-slate-800">
                    {(() => {
                      const todayOrdersCount =
                        resolveAdminOverviewTodayOrderCount(kpis);
                      return (
                        <span
                          data-testid="admin-overview-today-orders"
                          title={tx(
                            'Đơn không hủy trong ngày hôm nay theo giờ Việt Nam (Asia/Ho_Chi_Minh); GMV hôm nay tính trên cùng tập đơn này',
                            'Non-cancelled orders created today (Asia/Ho_Chi_Minh); Today GMV sums these same orders'
                          )}
                        >
                          {todayOrdersCount !== null
                            ? tx(
                                'Hôm nay ({count} đơn không hủy):',
                                'Today ({count} non-cancelled):',
                                { count: todayOrdersCount }
                              )
                            : tx('GMV hôm nay:', 'Today GMV:')}
                        </span>
                      );
                    })()}
                    <strong
                      data-testid="admin-overview-today-gmv"
                      className="text-emerald-300 whitespace-nowrap"
                    >
                      +{formatCurrency(kpis.todayMposGmv, 'VND')}
                    </strong>
                  </div>
                </div>

                <div className="rounded-3xl border border-slate-800 bg-slate-900 p-5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-400">
                      {tx('Chủ Quán & Cửa Hàng', 'Shop Owners & Stores')}
                    </span>
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-500/30 bg-sky-500/15 text-sky-400">
                      <Store className="h-4 w-4" />
                    </span>
                  </div>
                  <p className="text-2xl font-black text-white">
                    {tx('{shops} Quán', '{shops} Shops', {
                      shops: kpis.totalShops,
                    })}{' '}
                    <span className="text-sm font-bold text-slate-400">
                      / {tx('{owners} Chủ quán', '{owners} Owners', {
                        owners: kpis.totalOwners,
                      })}
                    </span>
                  </p>
                  <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1 border-t border-slate-800">
                    <span>
                      🍜 {kpis.verticalBreakdown.fnb} • 💆‍♀️{' '}
                      {kpis.verticalBreakdown.service} • 🛍️{' '}
                      {kpis.verticalBreakdown.retail}
                    </span>
                    <strong className="text-sky-300">
                      {tx('{count} món/dịch vụ', '{count} items', {
                        count: kpis.totalItems,
                      })}
                    </strong>
                  </div>
                </div>

                <div className="rounded-3xl border border-slate-800 bg-slate-900 p-5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-400">
                      {tx('Lượt Quét QR Toàn Sàn', 'Total QR Scans')}
                    </span>
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-purple-500/30 bg-purple-500/15 text-purple-400">
                      <QrCode className="h-4 w-4" />
                    </span>
                  </div>
                  <p className="text-2xl font-black text-white">
                    {kpis.totalQrScans.toLocaleString(
                      locale === 'en' ? 'en-US' : 'vi-VN'
                    )}{' '}
                    {tx('lượt', 'scans')}
                  </p>
                  <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1 border-t border-slate-800">
                    <span>
                      {tx(
                        'Cửa: {door} • Bàn: {table}',
                        'Door: {door} • Table: {table}',
                        {
                          door: kpis.scanDoorCount,
                          table: kpis.scanTableCount,
                        }
                      )}
                    </span>
                    <strong className="text-purple-300">
                      Wi-Fi: {kpis.wifiCopyCount}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Second Row: Plan Breakdown & Language Distribution */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Plan Distribution */}
                <div className="rounded-3xl border border-slate-800 bg-slate-900 p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm font-black text-white">
                        {tx('Phân Bổ Gói Cước Chủ Quán', 'Owner Plan Distribution')}
                      </h3>
                      <p className="text-xs text-slate-400">
                        {tx(
                          'Tỷ lệ tài khoản Free vs Basic (39k) vs Premium (69k)',
                          'Free vs Basic (39k) vs Premium (69k) accounts'
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      data-testid="overview-manage-owners-cta"
                      onClick={() => setActiveTab('owners')}
                      className="inline-flex min-h-[36px] shrink-0 items-center whitespace-nowrap text-xs font-bold text-amber-400 hover:underline"
                    >
                      {tx('Quản lý Chủ quán →', 'Manage Owners →')}
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-3">
                    <div className="rounded-2xl border border-slate-800 bg-slate-950 p-3.5 text-center">
                      <span className="text-[10px] font-black uppercase text-slate-400">
                        {tx('Gói FREE', 'FREE Plan')}
                      </span>
                      <p className="mt-1 text-2xl font-black text-white">
                        {kpis.planBreakdown.free}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {tx('0đ / tháng', '0đ / mo')}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-center">
                      <span className="text-[10px] font-black uppercase text-emerald-300">
                        {tx('Gói BASIC', 'BASIC Plan')}
                      </span>
                      <p className="mt-1 text-2xl font-black text-emerald-400">
                        {kpis.planBreakdown.basic}
                      </p>
                      <p className="text-[11px] text-emerald-300">
                        {tx('39.000đ / tháng', '39,000đ / mo')}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-center">
                      <span className="text-[10px] font-black uppercase text-amber-300">
                        {tx('Gói PREMIUM', 'PREMIUM Plan')}
                      </span>
                      <p className="mt-1 text-2xl font-black text-amber-400">
                        {kpis.planBreakdown.premium}
                      </p>
                      <p className="text-[11px] text-amber-300">
                        {tx('69.000đ / tháng', '69,000đ / mo')}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Visitor Language Breakdown */}
                <div className="rounded-3xl border border-slate-800 bg-slate-900 p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-black text-white">
                        {tx(
                          'Ngôn Ngữ Khách Quét QR Toàn Sàn',
                          'Visitor Languages Across All Shops'
                        )}
                      </h3>
                      <p className="text-xs text-slate-400">
                        {tx(
                          'Thống kê ngôn ngữ khách du lịch & nội địa sử dụng',
                          'Languages used by international & local guests'
                        )}
                      </p>
                    </div>
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-400">
                      <Globe className="h-4 w-4" />
                    </span>
                  </div>

                  {kpis.langBreakdown.length === 0 ? (
                    <div className="rounded-2xl border border-slate-800 bg-slate-950 p-4 text-xs text-slate-400 flex items-center justify-between gap-3">
                      <span>
                        {tx(
                          'Chưa có dữ liệu ngôn ngữ khách quét QR.',
                          'No visitor language data yet.'
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={fetchAdminData}
                        disabled={loading || actionBusy}
                        className="shrink-0 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:border-amber-400"
                      >
                        {t('common.refresh')}
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {kpis.langBreakdown.map((item) => (
                        <div key={item.lang} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-bold text-slate-200">
                              {LANG_LABELS[item.lang]}
                            </span>
                            <span className="font-bold text-slate-400">
                              {tx(
                                '{count} sự kiện ({pct}%)',
                                '{count} events ({pct}%)',
                                { count: item.count, pct: item.percentage }
                              )}
                            </span>
                          </div>
                          <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-emerald-500"
                              style={{ width: `${Math.max(4, item.percentage)}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Third Row: Top Performing Shops & Live Activity Stream */}
              <div className="grid grid-cols-1 2xl:grid-cols-3 gap-6">
                {/* Top Shops Table */}
                <div className="min-w-0 2xl:col-span-2 rounded-3xl border border-slate-800 bg-slate-900 p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-black text-white">
                        {tx(
                          'Bảng Xếp Hạng Cửa Hàng',
                          'Top Performing Shops'
                        )}
                      </h3>
                      <p className="text-xs text-slate-400">
                        {tx(
                          'Bấm "Quản lý Quán" để hỗ trợ chủ quán ngay lập tức',
                          'Click "Manage Shop" to assist the shop owner'
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('shops')}
                      className="text-xs font-bold text-amber-400 hover:underline"
                    >
                      {tx('Xem tất cả ({count}) →', 'View all ({count}) →', {
                        count: data?.shops.length || 0,
                      })}
                    </button>
                  </div>

                  {(data?.shops || []).length === 0 ? (
                    <div className="rounded-2xl border border-slate-800 bg-slate-950 p-6 text-center space-y-3">
                      <p className="text-xs font-bold text-slate-300">
                        {tx(
                          'Chưa có cửa hàng nào trong danh sách.',
                          'No shops found.'
                        )}
                      </p>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={fetchAdminData}
                          disabled={loading || actionBusy}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3 py-1.5 text-xs font-black text-slate-950 hover:bg-amber-300"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          <span>{t('admin.refreshData')}</span>
                        </button>
                        <Link
                          href="/onboarding"
                          className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-bold text-emerald-300 hover:bg-emerald-500/20"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>{tx('Tạo Cửa Hàng Mới', 'New Shop')}</span>
                        </Link>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-2xl border border-slate-800 bg-slate-900 overflow-hidden">
                      <AppDataTable<EnrichedShop>
                        keyField="id"
                        ariaLabel={tx(
                          'Bảng Xếp Hạng Cửa Hàng',
                          'Top Performing Shops'
                        )}
                        columns={overviewShopColumns}
                        data={(data?.shops || []).slice(0, 6)}
                        dense
                      />
                    </div>
                  )}
                </div>

                {/* Live Event Stream */}
                <div className="min-w-0 rounded-3xl border border-slate-800 bg-slate-900 p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-black text-white">
                        {tx('Hoạt Động Gần Đây', 'Recent Activity')}
                      </h3>
                      <p className="text-xs text-slate-400">
                        {tx(
                          'Khách quét QR & tương tác mới nhất',
                          'Latest QR scans & guest interactions'
                        )}
                      </p>
                    </div>
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-400">
                      <Activity className="h-4 w-4" />
                    </span>
                  </div>

                  {(data?.recentEvents || []).length === 0 ? (
                    <div className="rounded-2xl border border-slate-800 bg-slate-950 p-5 text-center space-y-2.5">
                      <p className="text-xs font-bold text-slate-300">
                        {tx(
                          'Chưa ghi nhận sự kiện quét QR nào.',
                          'No QR scan events recorded yet.'
                        )}
                      </p>
                      <button
                        type="button"
                        onClick={fetchAdminData}
                        disabled={loading || actionBusy}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-[11px] font-bold text-slate-200 hover:border-amber-400"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>{t('common.refresh')}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                      {(data?.recentEvents || []).slice(0, 10).map((ev) => (
                        <div
                          key={ev.id}
                          className="rounded-2xl border border-slate-800 bg-slate-950 p-3 text-xs flex items-start justify-between gap-2"
                        >
                          <div>
                            <span className="font-bold text-white">
                              {ev.shopName}
                            </span>
                            <p className="text-[11px] text-slate-400 mt-0.5">
                              {tx('Sự kiện:', 'Event:')}{' '}
                              <strong className="text-emerald-300">
                                {ev.event_type}
                              </strong>{' '}
                              • {tx('Ngôn ngữ:', 'Lang:')}{' '}
                              <strong className="uppercase text-amber-300">
                                {ev.visitor_lang}
                              </strong>
                            </p>
                          </div>
                          <span className="text-[10px] text-slate-500 whitespace-nowrap">
                            {new Date(ev.created_at).toLocaleTimeString(
                              locale === 'en' ? 'en-US' : 'vi-VN',
                              {
                                hour: '2-digit',
                                minute: '2-digit',
                              }
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ==================== TAB 2: OWNERS & PLANS ==================== */}
          {activeTab === 'owners' && data && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-3xl border border-slate-800 bg-slate-900 p-5">
                <div className="flex min-w-0 flex-1 flex-col items-stretch gap-3 sm:flex-row sm:items-center">
                  <div className="relative w-full min-w-0 flex-1 sm:max-w-md">
                    <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
                    <input
                      type="text"
                      aria-label={tx('Tìm Chủ quán theo email, tên, SĐT', 'Search owners by email, name, phone')}
                      value={ownerSearch}
                      onChange={(e) => setOwnerSearch(e.target.value)}
                      placeholder={tx(
                        'Tìm Chủ quán theo email, tên, SĐT...',
                        'Search owners by email, name, phone...'
                      )}
                      className="w-full rounded-xl border border-slate-800 bg-slate-950 pl-10 pr-4 py-2 text-xs font-semibold text-white focus:border-amber-400 focus:outline-none"
                    />
                  </div>
                  <select
                    aria-label={tx('Lọc theo gói chủ quán', 'Filter owners by plan')}
                    value={ownerPlanFilter}
                    onChange={(e) =>
                      setOwnerPlanFilter(e.target.value as 'all' | PlanTier)
                    }
                    className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs font-bold text-white focus:border-amber-400 focus:outline-none"
                  >
                    <option value="all">
                      {tx('Tất cả gói ({count})', 'All plans ({count})', {
                        count: data.owners.length || 0,
                      })}
                    </option>
                    <option value="free">{tx('Gói Free', 'Free Plan')}</option>
                    <option value="basic">
                      {tx('Gói Basic (39k)', 'Basic Plan (39k)')}
                    </option>
                    <option value="premium">
                      {tx('Gói Premium (69k)', 'Premium Plan (69k)')}
                    </option>
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (!showCreateOwner) setNewOwnerPlan('free');
                    setShowCreateOwner((v) => !v);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-black text-slate-950 hover:bg-emerald-400"
                >
                  <Plus className="h-4 w-4" />
                  <span>{tx('Tạo Chủ Quán Mới', 'New Owner Account')}</span>
                </button>
              </div>

              {/* Create Owner Drawer/Form */}
              {showCreateOwner && (
                <form
                  onSubmit={handleCreateOwner}
                  className="rounded-3xl border border-emerald-500/40 bg-slate-900 p-5 space-y-4"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-black text-emerald-300">
                      ➕ {tx('Cấp Tài Khoản Chủ Quán Mới', 'Create Owner Account')}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowCreateOwner(false)}
                      className="text-xs text-slate-400 hover:text-white"
                    >
                      {t('common.close')}
                    </button>
                  </div>
                  <p className="text-xs text-slate-400">
                    {tx(
                      'Sau khi tạo lời mời, chủ quán đăng ký bằng đúng email này và xác thực email qua Zitadel. Hồ sơ và gói đã chọn sẽ được liên kết ở lần đăng nhập đầu tiên.',
                      'After you create the invitation, the owner registers with this exact email and verifies it through Zitadel. Their profile and selected plan are linked on first sign-in.'
                    )}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <input
                      type="email"
                      required
                      aria-label={tx('Email chủ quán', 'Owner email')}
                      value={newOwnerEmail}
                      onChange={(e) => setNewOwnerEmail(e.target.value)}
                      placeholder={tx('Email chủ quán *', 'Owner email *')}
                      className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs font-semibold text-white"
                    />
                    <input
                      type="text"
                      required
                      aria-label={tx('Họ và tên chủ quán', 'Owner full name')}
                      value={newOwnerName}
                      onChange={(e) => setNewOwnerName(e.target.value)}
                      placeholder={tx('Họ và tên *', 'Full name *')}
                      className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs font-semibold text-white"
                    />
                    <input
                      type="text"
                      aria-label={tx('Số điện thoại hoặc Zalo', 'Phone or Zalo')}
                      value={newOwnerPhone}
                      onChange={(e) => setNewOwnerPhone(e.target.value)}
                      placeholder={tx('Số điện thoại / Zalo', 'Phone / Zalo')}
                      className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs font-semibold text-white"
                    />
                    <div className="flex gap-2">
                      <select
                        aria-label={tx('Gói chủ quán', 'Owner plan')}
                        value={newOwnerPlan}
                        onChange={(e) =>
                          setNewOwnerPlan(e.target.value as PlanTier)
                        }
                        className="flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs font-bold text-amber-300"
                      >
                        <option value="free">FREE</option>
                        <option value="basic">BASIC (39k)</option>
                        <option value="premium">PREMIUM (69k)</option>
                      </select>
                      <button
                        type="submit"
                        disabled={actionBusy}
                        className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-black text-slate-950 hover:bg-emerald-400"
                      >
                        {t('common.create')}
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-slate-300" role="status">
                    {newOwnerPlan === 'free'
                      ? tx('Gói Free không có ngày hết hạn.', 'The Free plan has no expiry date.')
                      : tx('Gói trả phí có hiệu lực 30 ngày kể từ khi tạo lời mời, không phải từ khi chủ quán đăng nhập.', 'The paid plan expires 30 days after the invitation is created, not after the owner signs in.')}
                  </p>
                </form>
              )}

              {/* Owners Table */}
              <div className="rounded-3xl border border-slate-800 bg-slate-900 overflow-hidden">
                <AppDataTable<EnrichedOwner>
                  keyField="id"
                  ariaLabel={tx('Danh sách Chủ quán', 'Shop Owners List')}
                  columns={ownerColumns}
                  data={filteredOwners}
                  pagination
                  paginationPerPage={10}
                  paginationRowsPerPageOptions={[10, 20, 50]}
                  noDataComponent={
                    <div
                      data-testid="admin-owners-empty-state"
                      className="py-6 text-center"
                    >
                      <div className="max-w-md mx-auto space-y-2.5">
                        <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                          {ownerSearch || ownerPlanFilter !== 'all'
                            ? tx(
                                'Không tìm thấy tài khoản Chủ quán nào khớp với bộ lọc.',
                                'No shop owner accounts match the filters.'
                              )
                            : tx(
                                'Chưa có tài khoản Chủ quán nào.',
                                'No shop owner accounts yet.'
                              )}
                        </p>
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          {(ownerSearch || ownerPlanFilter !== 'all') && (
                            <button
                              type="button"
                              data-testid="admin-owners-clear-filters"
                              onClick={() => {
                                setOwnerSearch('');
                                setOwnerPlanFilter('all');
                              }}
                              className="rounded-xl border border-slate-300 bg-slate-100 dark:border-slate-700 dark:bg-slate-800 px-3 py-2 text-xs font-bold text-slate-800 dark:text-slate-200 hover:border-amber-400"
                            >
                              {t('common.clearFilters')}
                            </button>
                          )}
                          <button
                            type="button"
                            data-testid="admin-owners-refresh"
                            onClick={fetchAdminData}
                            disabled={loading || actionBusy}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3 py-2 text-xs font-black text-slate-950 hover:bg-amber-300"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            <span>{t('admin.refreshData')}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  }
                />
              </div>
            </div>
          )}

          {/* ==================== TAB 3: ALL SHOPS & IMPERSONATION ==================== */}
          {activeTab === 'shops' && data && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-3xl border border-slate-800 bg-slate-900 p-5">
                <div className="flex min-w-0 flex-1 flex-col items-stretch gap-3 sm:flex-row sm:items-center">
                  <div className="relative w-full min-w-0 flex-1 sm:max-w-md">
                    <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
                    <input
                      type="text"
                      aria-label={tx('Tìm theo tên quán, slug, email chủ quán, tỉnh thành', 'Search shops by name, slug, owner email, city')}
                      value={shopSearch}
                      onChange={(e) => setShopSearch(e.target.value)}
                      placeholder={tx(
                        'Tìm theo tên quán, slug, email chủ quán, tỉnh thành...',
                        'Search by shop name, slug, owner email, city...'
                      )}
                      className="w-full rounded-xl border border-slate-800 bg-slate-950 pl-10 pr-4 py-2 text-xs font-semibold text-white focus:border-amber-400 focus:outline-none"
                    />
                  </div>
                  <select
                    aria-label={tx('Lọc theo ngành hàng', 'Filter shops by vertical')}
                    value={shopVerticalFilter}
                    onChange={(e) =>
                      setShopVerticalFilter(
                        e.target.value as 'all' | 'fnb' | 'service' | 'retail'
                      )
                    }
                    className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs font-bold text-white"
                  >
                    <option value="all">
                      {tx('Tất cả ngành ({count})', 'All categories ({count})', {
                        count: data.shops.length || 0,
                      })}
                    </option>
                    <option value="fnb">
                      {tx('🍜 Ẩm thực / Cafe', '🍜 Food & Cafe')}
                    </option>
                    <option value="service">
                      {tx('💆‍♀️ Spa / Dịch vụ', '💆‍♀️ Spa & Services')}
                    </option>
                    <option value="retail">
                      {tx('🛍️ Bán lẻ / Đặc sản', '🛍️ Retail & Souvenirs')}
                    </option>
                  </select>
                </div>

                <Link
                  href="/onboarding"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-black text-slate-950 hover:bg-emerald-400"
                >
                  <Plus className="h-4 w-4" />
                  <span>{tx('Tạo Cửa Hàng Mới', 'New Shop')}</span>
                </Link>
              </div>

              {filteredShops.length === 0 ? (
                <div className="rounded-3xl border border-slate-800 bg-slate-900 p-8 text-center space-y-3">
                  <p className="text-xs font-bold text-slate-300">
                    {shopSearch || shopVerticalFilter !== 'all'
                      ? tx(
                          'Không tìm thấy cửa hàng nào khớp với bộ lọc.',
                          'No shops match the filters.'
                        )
                      : tx(
                          'Chưa có cửa hàng nào được khởi tạo.',
                          'No shops created yet.'
                        )}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {(shopSearch || shopVerticalFilter !== 'all') && (
                      <button
                        type="button"
                        onClick={() => {
                          setShopSearch('');
                          setShopVerticalFilter('all');
                        }}
                        className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-200 hover:border-amber-400"
                      >
                        {t('common.clearFilters')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={fetchAdminData}
                      disabled={loading || actionBusy}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 py-1.5 text-xs font-black text-slate-950 hover:bg-amber-300"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>{t('admin.refreshData')}</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {filteredShops.map((shop) => (
                    <div
                      key={shop.id}
                      className="rounded-3xl border border-slate-800 bg-slate-900 p-5 flex flex-col justify-between gap-4 hover:border-slate-700 transition-all"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="rounded-lg bg-slate-800 px-2 py-0.5 text-[10px] font-black uppercase text-emerald-400">
                                {shop.vertical}
                              </span>
                              <span className="text-xs font-semibold text-slate-400">
                                📍 {shop.city}
                              </span>
                              {shop.is_published === false ? (
                                <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-300">
                                  {tx('Đang ẩn', 'Hidden')}
                                </span>
                              ) : (
                                <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                                  {tx('Đang hiển thị', 'Published')}
                                </span>
                              )}
                            </div>
                            <h3 className="mt-1 text-base font-black text-white">
                              {shop.name}
                            </h3>
                            <p className="text-xs text-slate-400">
                              Slug:{' '}
                              <code className="text-amber-300">
                                /s/{shop.slug}
                              </code>{' '}
                              • {tx('Chủ quán:', 'Owner:')}{' '}
                              <strong className="text-slate-200">
                                {shop.ownerEmail}
                              </strong>
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-4 gap-2 rounded-2xl bg-slate-950 p-3 border border-slate-800 text-center">
                          <div>
                            <span className="block text-[10px] text-slate-500">
                              {tx('Danh mục', 'Categories')}
                            </span>
                            <span className="text-xs font-black text-white">
                              {shop.categoriesCount}
                            </span>
                          </div>
                          <div>
                            <span className="block text-[10px] text-slate-500">
                              {tx('Món/DV', 'Items')}
                            </span>
                            <span className="text-xs font-black text-white">
                              {shop.itemsCount}
                            </span>
                          </div>
                          <div>
                            <span className="block text-[10px] text-slate-500">
                              {tx('Đơn hàng', 'Orders')}
                            </span>
                            <span className="text-xs font-black text-amber-300">
                              {shop.ordersCount}
                            </span>
                          </div>
                          <div>
                            <span className="block text-[10px] text-slate-500">
                              {tx('Doanh thu', 'GMV')}
                            </span>
                            <span className="text-xs font-black text-emerald-400">
                              {formatCurrency(
                                shop.shopGmv,
                                shop.currency || 'VND'
                              )}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div
                        data-testid={`admin-shop-card-actions-${shop.id}`}
                        className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pt-3 border-t border-slate-800"
                      >
                        <button
                          type="button"
                          onClick={() => handleImpersonateShop(shop)}
                          className="inline-flex min-h-[36px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl bg-amber-400 px-3 py-2 text-xs font-black text-slate-950 hover:bg-amber-300 shadow-sm whitespace-nowrap"
                        >
                          <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>
                            {tx('Quản trị thay Chủ quán', 'Manage Shop')}
                          </span>
                        </button>

                        <div className="grid grid-cols-[1fr_auto_auto] sm:flex sm:items-center gap-1.5 w-full sm:w-auto">
                          <a
                            href={`/s/${shop.slug}/menu?src=table`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-2.5 py-2 text-xs font-bold text-slate-200 hover:border-emerald-400 whitespace-nowrap"
                          >
                            <ExternalLink className="h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
                            <span>{tx('QR Bàn', 'Table QR')}</span>
                          </a>

                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() =>
                              runAdminAction(
                                {
                                  action: 'update_shop',
                                  shopId: shop.id,
                                  patch: {
                                    is_published: shop.is_published === false,
                                  },
                                },
                                tx(
                                  'Đã cập nhật hiển thị quán {name}',
                                  'Updated visibility for {name}',
                                  { name: shop.name }
                                )
                              )
                            }
                            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl border border-slate-700 bg-slate-800 p-2 text-slate-300 hover:text-white"
                            title={
                              shop.is_published === false
                                ? tx('Bật hiển thị công khai', 'Publish shop')
                                : tx('Tạm ẩn cửa hàng', 'Hide shop')
                            }
                            aria-label={
                              shop.is_published === false
                                ? tx('Bật hiển thị công khai', 'Publish shop')
                                : tx('Tạm ẩn cửa hàng', 'Hide shop')
                            }
                          >
                            {shop.is_published === false ? (
                              <Eye className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                            ) : (
                              <EyeOff className="h-4 w-4 text-amber-400" aria-hidden="true" />
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => {
                              if (
                                window.confirm(
                                  tx(
                                    'Xóa vĩnh viễn cửa hàng "{name}" và toàn bộ menu của quán này?',
                                    'Permanently delete shop "{name}" and all its menu items?',
                                    { name: shop.name }
                                  )
                                )
                              ) {
                                runAdminAction(
                                  {
                                    action: 'delete_shop',
                                    shopId: shop.id,
                                  },
                                  tx(
                                    'Đã xóa cửa hàng {name}',
                                    'Deleted shop {name}',
                                    { name: shop.name }
                                  )
                                );
                              }
                            }}
                            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10 p-2 text-rose-400 hover:bg-rose-500/20"
                            title={tx('Xóa cửa hàng', 'Delete shop')}
                            aria-label={tx('Xóa cửa hàng', 'Delete shop')}
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ==================== TAB 4: GLOBAL ORDERS & INVENTORY ==================== */}
          {activeTab === 'orders' && data && (
            <div className="space-y-6">
              {/* Filter Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-slate-800 bg-slate-900 p-5">
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      'all',
                      'new',
                      'preparing',
                      'completed',
                      'cancelled',
                    ] as const
                  ).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setOrderStatusFilter(st)}
                      className={`rounded-xl px-3 py-1.5 text-xs font-bold transition-all ${
                        orderStatusFilter === st
                          ? 'bg-amber-400 text-slate-950 font-black'
                          : 'bg-slate-800 text-slate-300 hover:text-white'
                      }`}
                    >
                      {st === 'all'
                        ? tx('Tất cả đơn', 'All orders')
                        : st === 'new'
                          ? tx('🔔 Đơn mới', '🔔 New')
                          : st === 'preparing'
                            ? tx('🍳 Đang chế biến', '🍳 Preparing')
                            : st === 'completed'
                              ? tx('✅ Hoàn tất', '✅ Completed')
                              : tx('❌ Đã hủy', '❌ Cancelled')}
                    </button>
                  ))}
                </div>

                <select
                  aria-label={tx('Lọc đơn hàng theo cửa hàng', 'Filter orders by shop')}
                  value={orderShopFilter}
                  onChange={(e) => setOrderShopFilter(e.target.value)}
                  className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs font-bold text-white"
                >
                  <option value="all">
                    {tx('Tất cả cửa hàng', 'All shops')}
                  </option>
                  {(data.shops || []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Low Stock Alert Banner across all shops */}
              {(data.lowStockItems.length || 0) > 0 && (
                <div className="rounded-3xl border border-amber-500/30 bg-amber-500/10 p-4 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-black text-amber-300">
                    <PackageCheck className="h-4 w-4" />
                    <span>
                      {tx(
                        'Cảnh báo tồn kho toàn sàn ({count} món sắp hết / hết hàng)',
                        'Low stock alert across shops ({count} items low or sold out)',
                        { count: data.lowStockItems.length }
                      )}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {(data.lowStockItems || []).map((item) => (
                      <span
                        key={item.id}
                        className="rounded-xl border border-amber-500/30 bg-slate-950 px-3 py-1 text-[11px] font-semibold text-slate-200"
                      >
                        <strong>{item.shopName}:</strong> {item.name_i18n.vi}{' '}
                        ({tx('Còn', 'Left')}{' '}
                        <strong className="text-amber-400">
                          {item.stock_quantity}
                        </strong>
                        )
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Global Orders List */}
              <div className="rounded-3xl border border-slate-800 bg-slate-900 overflow-hidden">
                <AppDataTable<EnrichedOrder>
                  keyField="id"
                  ariaLabel={tx('Danh sách đơn hàng toàn sàn', 'Global Orders List')}
                  columns={orderColumns}
                  data={filteredOrders}
                  pagination
                  paginationPerPage={10}
                  paginationRowsPerPageOptions={[10, 20, 50]}
                  noDataComponent={
                    <div
                      data-testid="admin-orders-empty-state"
                      className="py-6 text-center"
                    >
                      <div className="max-w-md mx-auto space-y-2.5">
                        <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                          {orderStatusFilter !== 'all' ||
                          orderShopFilter !== 'all'
                            ? tx(
                                'Không có đơn hàng nào khớp với bộ lọc.',
                                'No orders match the filters.'
                              )
                            : tx(
                                'Chưa có đơn hàng nào trên hệ thống.',
                                'No orders recorded yet.'
                              )}
                        </p>
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          {(orderStatusFilter !== 'all' ||
                            orderShopFilter !== 'all') && (
                            <button
                              type="button"
                              data-testid="admin-orders-clear-filters"
                              onClick={() => {
                                setOrderStatusFilter('all');
                                setOrderShopFilter('all');
                              }}
                              className="rounded-xl border border-slate-300 bg-slate-100 dark:border-slate-700 dark:bg-slate-800 px-3 py-2 text-xs font-bold text-slate-800 dark:text-slate-200 hover:border-amber-400"
                            >
                              {t('common.clearFilters')}
                            </button>
                          )}
                          <button
                            type="button"
                            data-testid="admin-orders-refresh"
                            onClick={fetchAdminData}
                            disabled={loading || actionBusy}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3 py-2 text-xs font-black text-slate-950 hover:bg-amber-300"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            <span>{t('admin.refreshData')}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  }
                />
              </div>
            </div>
          )}

          {/* ==================== TAB 5: PLAN BILLING & VIETQR TRANSACTIONS ==================== */}
          {activeTab === 'billing' && data && (
            <div className="space-y-5">
              <div className="rounded-3xl border border-slate-800 bg-slate-900 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h3 className="text-base font-black text-white">
                    {tx(
                      'Giao Dịch Nâng Cấp Gói (VietQR)',
                      'Plan Upgrade Transactions (VietQR)'
                    )}
                  </h3>
                  <p className="text-xs text-slate-400">
                    {tx(
                      'Duyệt nhanh giao dịch chuyển khoản nâng cấp gói Basic (39.000đ) và Premium (69.000đ)',
                      'Approve bank transfer transactions for Basic (39,000đ) and Premium (69,000đ) plans'
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-4">
                  <div className="text-right">
                    <span className="block text-[10px] font-bold uppercase text-slate-400">
                      {tx('Tổng thu gói cước', 'Total plan revenue')}
                    </span>
                    <span className="text-lg font-black text-amber-400">
                      {formatCurrency(kpis?.totalSaasRevenue || 0, 'VND')}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-3 sm:flex-row">
                <input
                  type="search"
                  value={transactionSearch}
                  onChange={(event) => setTransactionSearch(event.target.value)}
                  aria-label={tx('Tìm giao dịch', 'Search transactions')}
                  placeholder={tx('Tìm mã giao dịch, chủ quán hoặc mã ngân hàng', 'Search transaction, owner or bank reference')}
                  className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
                <select
                  value={transactionStatus}
                  onChange={(event) => setTransactionStatus(event.target.value as 'all' | 'pending' | 'completed')}
                  aria-label={tx('Lọc trạng thái giao dịch', 'Filter transaction status')}
                  className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                >
                  <option value="all">{tx('Tất cả trạng thái', 'All statuses')}</option>
                  <option value="pending">{tx('Chờ duyệt', 'Pending')}</option>
                  <option value="completed">{tx('Hoàn tất', 'Completed')}</option>
                </select>
              </div>

              <div className="rounded-3xl border border-slate-800 bg-slate-900 overflow-hidden">
                <AppDataTable<EnrichedTransaction>
                  keyField="id"
                  ariaLabel={tx(
                    'Giao Dịch Nâng Cấp Gói (VietQR)',
                    'Plan Upgrade Transactions (VietQR)'
                  )}
                  columns={transactionColumns}
                  data={(data.transactions || []).filter((trx) => {
                    const query = transactionSearch.trim().toLocaleLowerCase();
                    return (transactionStatus === 'all' || trx.status === transactionStatus) &&
                      (!query || [trx.order_code, trx.ownerName, trx.ownerEmail, trx.bank_ref_id]
                        .some((value) => value?.toLocaleLowerCase().includes(query)));
                  })}
                  pagination
                  paginationPerPage={10}
                  paginationRowsPerPageOptions={[10, 20, 50]}
                  noDataComponent={
                    <div
                      data-testid="admin-billing-empty-state"
                      className="py-6 text-center"
                    >
                      <div className="max-w-md mx-auto space-y-2.5">
                        <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                          {transactionSearch.trim() || transactionStatus !== 'all'
                            ? tx('Không có giao dịch phù hợp.', 'No matching transactions.')
                            : tx('Chưa có giao dịch nâng cấp gói cước nào.', 'No plan upgrade transactions recorded yet.')}
                        </p>
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          {(transactionSearch.trim() ||
                            transactionStatus !== 'all') && (
                            <button
                              type="button"
                              data-testid="admin-billing-clear-filters"
                              onClick={() => {
                                setTransactionSearch('');
                                setTransactionStatus('all');
                              }}
                              className="rounded-xl border border-slate-300 bg-slate-100 dark:border-slate-700 dark:bg-slate-800 px-3 py-2 text-xs font-bold text-slate-800 dark:text-slate-200 hover:border-amber-400"
                            >
                              {t('common.clearFilters')}
                            </button>
                          )}
                          <button
                            type="button"
                            data-testid="admin-billing-refresh"
                            onClick={fetchAdminData}
                            disabled={loading || actionBusy}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3 py-2 text-xs font-black text-slate-950 hover:bg-amber-300"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            <span>{t('admin.refreshData')}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  }
                />
              </div>
            </div>
          )}

          {/* ==================== TAB 6: SYSTEM HEALTH ==================== */}
          {activeTab === 'system' && data?.systemHealth && (
            <div className="space-y-6">
              <section className="rounded-3xl border border-slate-800 bg-slate-900 p-5 space-y-3">
                <h3 className="text-sm font-black text-white">{tx('Nhật ký kiểm toán', 'Audit log')}</h3>
                <p className="text-xs text-slate-400">{tx('Hiển thị tối đa 100 bản ghi mới nhất; tìm kiếm và bộ lọc chỉ áp dụng cho các bản ghi này.', 'Showing up to the latest 100 records; search and filters apply to these records only.')}</p>
                <input value={auditSearch} onChange={(event) => setAuditSearch(event.target.value)} placeholder={tx('Tìm hành động, người thực hiện hoặc đối tượng', 'Search action, actor or target')} aria-label={tx('Tìm trong nhật ký', 'Search audit log')} className="w-full rounded-xl border border-slate-700 bg-slate-950 p-2 text-sm text-white" />
                <select value={auditAction} onChange={(event) => setAuditAction(event.target.value)} aria-label={tx('Lọc theo hành động', 'Filter by action')} className="w-full rounded-xl border border-slate-700 bg-slate-950 p-2 text-sm text-white">
                  <option value="all">{tx('Tất cả hành động', 'All actions')}</option>
                  {[...new Set(auditLogs.map((row) => row.action))].sort().map((action) => <option key={action} value={action}>{action}</option>)}
                </select>
                {auditLoading ? <p role="status">{tx('Đang tải...', 'Loading...')}</p> : resolvedAuditError ? <div role="alert" data-testid="admin-audit-error"><p>{resolvedAuditError}</p><button type="button" onClick={() => setAuditReload((value) => value + 1)}>{tx('Thử lại', 'Retry')}</button></div> : (() => {
                  const query = auditSearch.trim().toLowerCase();
                  const rows = auditLogs.filter((row) => (auditAction === 'all' || row.action === auditAction) && [row.action, row.actor_email, row.target_id, JSON.stringify(row.details || {})].some((value) => value?.toLowerCase().includes(query)));
                  return rows.length ? <ul className="space-y-2">{rows.map((row) => <li key={row.id} className="break-words rounded-xl bg-slate-950 p-3 text-xs text-slate-200"><strong>{row.action}</strong> · {row.actor_email} · {row.target_id || '—'} · {new Date(row.created_at).toLocaleString()}{row.details && Object.keys(row.details).length > 0 && <pre className="mt-2 whitespace-pre-wrap break-all">{JSON.stringify(row.details, null, 2)}</pre>}</li>)}</ul> : <p>{tx('Không có nhật ký phù hợp.', 'No matching audit records.')}</p>;
                })()}
              </section>
              <AdminSystemHealthSection
                systemHealth={data.systemHealth}
                locale={locale}
                refreshLabel={t('common.refresh')}
                loading={loading}
                actionBusy={actionBusy}
                canReseedDemoData={canReseedDemoData}
                aiTestInput={aiTestInput}
                aiTestLoading={aiTestLoading}
                aiTestOutput={aiTestOutput}
                onRefresh={fetchAdminData}
                onReseedDemoData={() => {
                  if (!canReseedDemoData) return;
                  runAdminAction(
                    { action: 'reseed_demo_data' },
                    tx(
                      'Đã đồng bộ lại dữ liệu 3 cửa hàng Demo mẫu!',
                      'Restored 3 default demo shops!'
                    )
                  );
                }}
                onAiTestInputChange={setAiTestInput}
                onTestAiTranslate={handleTestAiTranslate}
              />
            </div>
          )}
        </main>
      </div>

      <AdminQuickPlanConfirmDialog
        open={Boolean(quickPlanState.pendingSelection)}
        owner={quickPlanState.pendingSelection?.owner ?? null}
        presetId={quickPlanState.pendingSelection?.presetId ?? null}
        openedAtIso={quickPlanState.pendingSelection?.openedAtIso ?? null}
        pending={quickPlanState.submitting}
        error={quickPlanState.error}
        onConfirm={handleConfirmQuickPlanChange}
        onCancel={handleCancelQuickPlanChange}
      />
    </div>
  );
}
