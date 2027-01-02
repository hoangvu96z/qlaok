import { SUPER_ADMIN_EMAIL } from '@/lib/auth-session';
import { getEffectivePlanTier, normalizePlanTier } from '@/lib/plan-limits';
import type { PlanTier } from '@/types/qlaok';

export type AdminQuickPlanPresetId =
  | 'free'
  | 'basic'
  | 'premium'
  | 'premium_vip_1y';

export type AdminQuickPlanLocale = 'vi' | 'en';

export type AdminPlanExpiryStatus =
  | 'none'
  | 'active'
  | 'expired'
  | 'manual_no_expiry';

export interface AdminQuickPlanOwnerTarget {
  id: string;
  email: string;
  full_name?: string | null;
  phone?: string | null;
  plan: PlanTier | string;
  plan_expires_at?: string | null;
  shopsCount?: number;
}

export interface AdminQuickPlanPayload extends Record<string, unknown> {
  action: 'update_owner_plan';
  ownerId: string;
  plan: PlanTier;
  durationDays: number;
}

export interface AdminQuickPlanPresetConfig {
  id: AdminQuickPlanPresetId;
  targetPlan: PlanTier;
  durationDays: number;
  isVipOneYear: boolean;
}

export const ADMIN_QUICK_PLAN_PRESETS: Record<
  AdminQuickPlanPresetId,
  AdminQuickPlanPresetConfig
> = {
  free: {
    id: 'free',
    targetPlan: 'free',
    durationDays: 0,
    isVipOneYear: false,
  },
  basic: {
    id: 'basic',
    targetPlan: 'basic',
    durationDays: 30,
    isVipOneYear: false,
  },
  premium: {
    id: 'premium',
    targetPlan: 'premium',
    durationDays: 30,
    isVipOneYear: false,
  },
  premium_vip_1y: {
    id: 'premium_vip_1y',
    targetPlan: 'premium',
    durationDays: 365,
    isVipOneYear: true,
  },
};

const PLAN_TIER_RANK: Record<PlanTier, number> = {
  free: 0,
  basic: 1,
  premium: 2,
};

export interface AdminQuickPlanConfirmationModel {
  presetId: AdminQuickPlanPresetId;
  ownerId: string;
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string | null;
  shopsCount: number;
  isRootAdmin: boolean;
  currentPlan: PlanTier;
  currentExpiresAt: string | null;
  currentExpiryStatus: AdminPlanExpiryStatus;
  targetPlan: PlanTier;
  durationDays: number;
  isVipOneYear: boolean;
  expectedExpiresAt: string | null;
  isDowngrade: boolean;
  replacesNonExpiringGrant: boolean;
  shortensExistingExpiry: boolean;
  isDestructiveOrShortening: boolean;
  variant: 'default' | 'danger';
  payload: AdminQuickPlanPayload;
}

export interface AdminQuickPlanCopy {
  title: string;
  description: string;
  ownerFallbackName: string;
  currentPlanLabel: string;
  currentExpiryLabel: string;
  destinationPlanLabel: string;
  destinationExpiryLabel: string;
  durationSemantics: string;
  warningNote: string | null;
  rootAdminNote: string | null;
  confirmLabel: string;
  cancelLabel: string;
  successToast: string;
}

/**
 * Mirrors POST /api/admin action='update_owner_plan' expiry semantics:
 * - plan === 'free' or durationDays <= 0 => null (clears expiry)
 * - paid plan with durationDays > 0 => sets expiry to `now + durationDays` (does not stack)
 */
export function computeAdminPlanExpiresAt(
  plan: PlanTier,
  durationDays: number,
  now: Date = new Date()
): string | null {
  if (plan === 'free' || !Number.isSafeInteger(durationDays) || durationDays <= 0) {
    return null;
  }
  const exp = new Date(now.getTime());
  exp.setDate(exp.getDate() + durationDays);
  return exp.toISOString();
}

function parseTimestampMs(value?: string | null): number | null {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const ms = new Date(trimmed).getTime();
  return Number.isFinite(ms) ? ms : null;
}

export function formatAdminPlanDate(
  isoDate: string,
  locale: AdminQuickPlanLocale
): string {
  const date = new Date(isoDate);
  if (!Number.isFinite(date.getTime())) {
    return isoDate;
  }
  return date.toLocaleDateString(locale === 'en' ? 'en-US' : 'vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: locale === 'en' ? 'short' : '2-digit',
    day: '2-digit',
  });
}

export function buildAdminQuickPlanConfirmation(
  owner: AdminQuickPlanOwnerTarget,
  presetId: AdminQuickPlanPresetId,
  now: Date = new Date()
): AdminQuickPlanConfirmationModel {
  const preset = ADMIN_QUICK_PLAN_PRESETS[presetId];
  const nowMs = now.getTime();
  const normalizedEmail = (owner.email || '').trim();
  const isRootAdmin = normalizedEmail.toLowerCase() === SUPER_ADMIN_EMAIL;
  const currentPlan: PlanTier = isRootAdmin
    ? 'premium'
    : getEffectivePlanTier(owner.plan, owner.plan_expires_at, nowMs);

  const currentExpiresMs = parseTimestampMs(owner.plan_expires_at);
  const currentExpiresAt =
    currentExpiresMs !== null && typeof owner.plan_expires_at === 'string'
      ? owner.plan_expires_at.trim()
      : null;

  let currentExpiryStatus: AdminPlanExpiryStatus;
  if (currentPlan === 'free') {
    if (currentExpiresMs !== null) {
      currentExpiryStatus = currentExpiresMs <= nowMs ? 'expired' : 'active';
    } else {
      currentExpiryStatus = 'none';
    }
  } else if (currentExpiresMs === null) {
    currentExpiryStatus = 'manual_no_expiry';
  } else {
    currentExpiryStatus = currentExpiresMs > nowMs ? 'active' : 'expired';
  }

  const expectedExpiresAt = computeAdminPlanExpiresAt(
    preset.targetPlan,
    preset.durationDays,
    now
  );
  const expectedExpiresMs = parseTimestampMs(expectedExpiresAt);

  const isDowngrade =
    PLAN_TIER_RANK[preset.targetPlan] < PLAN_TIER_RANK[currentPlan];
  const replacesNonExpiringGrant =
    !isRootAdmin &&
    currentPlan !== 'free' &&
    currentExpiryStatus === 'manual_no_expiry' &&
    expectedExpiresAt !== null;
  const shortensExistingExpiry =
    currentPlan !== 'free' &&
    currentExpiryStatus === 'active' &&
    currentExpiresMs !== null &&
    expectedExpiresMs !== null &&
    expectedExpiresMs < currentExpiresMs;

  const isDestructiveOrShortening =
    isDowngrade || replacesNonExpiringGrant || shortensExistingExpiry;

  const trimmedName = (owner.full_name || '').trim();
  const trimmedPhone = (owner.phone || '').trim();

  return {
    presetId,
    ownerId: owner.id.trim(),
    ownerName: trimmedName,
    ownerEmail: normalizedEmail,
    ownerPhone: trimmedPhone || null,
    shopsCount: Number.isFinite(owner.shopsCount)
      ? Math.max(0, Math.floor(owner.shopsCount as number))
      : 0,
    isRootAdmin,
    currentPlan: normalizePlanTier(currentPlan),
    currentExpiresAt,
    currentExpiryStatus,
    targetPlan: preset.targetPlan,
    durationDays: preset.durationDays,
    isVipOneYear: preset.isVipOneYear,
    expectedExpiresAt,
    isDowngrade,
    replacesNonExpiringGrant,
    shortensExistingExpiry,
    isDestructiveOrShortening,
    variant: isDestructiveOrShortening ? 'danger' : 'default',
    payload: {
      action: 'update_owner_plan',
      ownerId: owner.id.trim(),
      plan: preset.targetPlan,
      durationDays: preset.durationDays,
    },
  };
}

export function buildAdminQuickPlanCopy(
  model: AdminQuickPlanConfirmationModel,
  locale: AdminQuickPlanLocale
): AdminQuickPlanCopy {
  const isEn = locale === 'en';
  const currentTierUpper = model.currentPlan.toUpperCase();
  const targetTierUpper = model.targetPlan.toUpperCase();
  const currentFormattedDate = model.currentExpiresAt
    ? formatAdminPlanDate(model.currentExpiresAt, locale)
    : null;
  const expectedFormattedDate = model.expectedExpiresAt
    ? formatAdminPlanDate(model.expectedExpiresAt, locale)
    : null;

  const currentExpiryLabel =
    model.currentExpiryStatus === 'manual_no_expiry'
      ? isEn
        ? 'No expiry (manual grant)'
        : 'Không thời hạn (cấp thủ công)'
      : model.currentExpiryStatus === 'active' && currentFormattedDate
        ? isEn
          ? `Expires ${currentFormattedDate}`
          : `Hết hạn ${currentFormattedDate}`
        : model.currentExpiryStatus === 'expired' && currentFormattedDate
          ? isEn
            ? `Expired on ${currentFormattedDate}`
            : `Đã hết hạn ngày ${currentFormattedDate}`
          : isEn
            ? 'No expiry'
            : 'Không có thời hạn';

  const destinationPlanLabel = model.isVipOneYear
    ? isEn
      ? 'PREMIUM (1-Year VIP — 365 days)'
      : 'PREMIUM (1 Năm VIP — 365 ngày)'
    : targetTierUpper;

  const destinationExpiryLabel =
    model.targetPlan === 'free' || !expectedFormattedDate
      ? isEn
        ? 'No expiry (clears any paid expiry)'
        : 'Không thời hạn (xóa ngày hết hạn gói trả phí)'
      : isEn
        ? `${model.durationDays} days from today (expected: ${expectedFormattedDate})`
        : `${model.durationDays} ngày tính từ hôm nay (dự kiến: ${expectedFormattedDate})`;

  let title: string;
  let description: string;
  let durationSemantics: string;
  let confirmLabel: string;
  let successToast: string;

  if (model.presetId === 'free') {
    title = isEn
      ? 'Confirm switch to FREE plan'
      : 'Xác nhận chuyển về gói FREE';
    description = isEn
      ? `Apply the FREE plan immediately to ${model.ownerEmail}?`
      : `Áp dụng ngay gói FREE cho tài khoản ${model.ownerEmail}?`;
    durationSemantics = isEn
      ? 'Clears plan_expires_at (no expiry date). FREE plan limits apply immediately (up to 5 items, 1 language, no custom theme or AI OCR).'
      : 'Xóa ngày hết hạn gói (không thời hạn). Tài khoản áp dụng ngay giới hạn gói FREE (tối đa 5 món, 1 ngôn ngữ, tắt giao diện tùy chỉnh và AI OCR).';
    confirmLabel = isEn ? 'Confirm switch to FREE' : 'Xác nhận chuyển FREE';
    successToast = isEn
      ? `Switched ${model.ownerEmail} to FREE (expiry cleared).`
      : `Đã chuyển gói của ${model.ownerEmail} sang FREE (đã xóa ngày hết hạn).`;
  } else if (model.presetId === 'premium_vip_1y') {
    title = isEn
      ? 'Confirm 365-day PREMIUM grant (+1 Year VIP)'
      : 'Xác nhận cấp gói PREMIUM 365 ngày (+1 Năm VIP)';
    description = isEn
      ? `Set PREMIUM for 365 days starting today for ${model.ownerEmail}?`
      : `Đặt gói PREMIUM hiệu lực 365 ngày tính từ hôm nay cho ${model.ownerEmail}?`;
    durationSemantics = isEn
      ? `Sets plan to PREMIUM with a new expiry 365 days from confirmation (expected: ${expectedFormattedDate}). This replaces the existing expiry date instead of adding +365 days onto it.`
      : `Đặt gói PREMIUM với hạn mới 365 ngày tính từ thời điểm xác nhận (dự kiến hết hạn: ${expectedFormattedDate}). Thao tác này ghi đè ngày hết hạn hiện tại, không cộng dồn thêm 365 ngày vào hạn cũ.`;
    confirmLabel = isEn
      ? 'Confirm PREMIUM (365 days)'
      : 'Xác nhận PREMIUM (365 ngày)';
    successToast = isEn
      ? `Set PREMIUM (365 days from today) for ${model.ownerEmail}!`
      : `Đã đặt gói PREMIUM (365 ngày tính từ hôm nay) cho ${model.ownerEmail}!`;
  } else {
    title = isEn
      ? `Confirm switch to ${targetTierUpper} (${model.durationDays} days)`
      : `Xác nhận đổi sang gói ${targetTierUpper} (${model.durationDays} ngày)`;
    description = isEn
      ? `Set ${targetTierUpper} for ${model.durationDays} days starting today for ${model.ownerEmail}?`
      : `Đặt gói ${targetTierUpper} hiệu lực ${model.durationDays} ngày tính từ hôm nay cho ${model.ownerEmail}?`;
    durationSemantics = isEn
      ? `Sets plan to ${targetTierUpper} with a new expiry ${model.durationDays} days from confirmation (expected: ${expectedFormattedDate}). This replaces any existing expiry date rather than extending it.`
      : `Đặt gói ${targetTierUpper} với hạn mới ${model.durationDays} ngày tính từ thời điểm xác nhận (dự kiến hết hạn: ${expectedFormattedDate}). Thao tác này ghi đè ngày hết hạn hiện tại, không cộng dồn thêm ngày.`;
    confirmLabel = isEn
      ? `Confirm ${targetTierUpper} (${model.durationDays} days)`
      : `Xác nhận ${targetTierUpper} (${model.durationDays} ngày)`;
    successToast = isEn
      ? `Set ${model.ownerEmail} to ${targetTierUpper} (${model.durationDays} days from today).`
      : `Đã đặt gói của ${model.ownerEmail} sang ${targetTierUpper} (${model.durationDays} ngày tính từ hôm nay).`;
  }

  let warningNote: string | null = null;
  if (model.replacesNonExpiringGrant) {
    warningNote = isEn
      ? `Warning: This account currently has a non-expiring ${currentTierUpper} grant. Confirming will replace it with a ${model.durationDays}-day term from today.`
      : `Cảnh báo: Tài khoản hiện có gói ${currentTierUpper} không thời hạn. Xác nhận sẽ thay bằng thời hạn ${model.durationDays} ngày tính từ hôm nay.`;
  } else if (
    model.shortensExistingExpiry &&
    currentFormattedDate &&
    expectedFormattedDate
  ) {
    warningNote = isEn
      ? `Warning: Current expiry (${currentFormattedDate}) is later than the new expected date (${expectedFormattedDate}) and will be shortened.`
      : `Cảnh báo: Ngày hết hạn hiện tại (${currentFormattedDate}) dài hơn mốc dự kiến mới (${expectedFormattedDate}) và sẽ bị rút ngắn.`;
  } else if (model.isDowngrade && model.targetPlan === 'free') {
    warningNote = isEn
      ? `Warning: Downgrading from ${currentTierUpper} to FREE immediately removes paid plan entitlements and clears the current expiry date.`
      : `Cảnh báo: Hạ từ ${currentTierUpper} xuống FREE sẽ tắt ngay quyền lợi gói trả phí và xóa ngày hết hạn hiện tại.`;
  } else if (model.isDowngrade) {
    warningNote = isEn
      ? `Warning: Downgrading from ${currentTierUpper} to ${targetTierUpper} immediately applies lower plan limits to this owner’s shops.`
      : `Cảnh báo: Hạ từ ${currentTierUpper} xuống ${targetTierUpper} sẽ áp dụng ngay giới hạn gói thấp hơn cho cửa hàng của chủ quán.`;
  }

  const rootAdminNote = model.isRootAdmin
    ? isEn
      ? 'Super Admin account: this updates the stored profile expiry while Super Admin access remains on PREMIUM.'
      : 'Tài khoản Super Admin: thao tác cập nhật ngày hết hạn trên hồ sơ trong khi quyền Super Admin luôn ở gói PREMIUM.'
    : null;

  return {
    title,
    description,
    ownerFallbackName: isEn ? 'Shop Owner' : 'Chủ quán',
    currentPlanLabel: currentTierUpper,
    currentExpiryLabel,
    destinationPlanLabel,
    destinationExpiryLabel,
    durationSemantics,
    warningNote,
    rootAdminNote,
    confirmLabel,
    cancelLabel: isEn ? 'Cancel' : 'Hủy bỏ',
    successToast,
  };
}

export interface AdminQuickPlanPendingState {
  owner: AdminQuickPlanOwnerTarget;
  presetId: AdminQuickPlanPresetId;
  openedAtIso: string;
}

export interface AdminQuickPlanSubmitResult {
  ok: boolean;
  error?: string | null;
  sessionExpired?: boolean;
}

export type AdminQuickPlanSubmitHandler = (
  payload: AdminQuickPlanPayload,
  successToast: string
) => Promise<AdminQuickPlanSubmitResult>;

export interface AdminQuickPlanFlowSnapshot {
  pendingSelection: AdminQuickPlanPendingState | null;
  submitting: boolean;
  error: string | null;
}

/**
 * Single-flight state controller for Super Admin quick plan confirmation.
 * Guarantees:
 * - Opening/cancelling never issues a mutation request.
 * - Rapid clicks on confirm or quick buttons while a request is in flight
 *   cannot issue duplicate or overlapping requests.
 */
export function createAdminQuickPlanFlow(
  nowProvider: () => Date = () => new Date()
) {
  let pendingSelection: AdminQuickPlanPendingState | null = null;
  let submitting = false;
  let error: string | null = null;

  const getSnapshot = (): AdminQuickPlanFlowSnapshot => ({
    pendingSelection,
    submitting,
    error,
  });

  const requestChange = (
    owner: AdminQuickPlanOwnerTarget,
    presetId: AdminQuickPlanPresetId
  ): AdminQuickPlanPendingState | null => {
    if (submitting) {
      return null;
    }
    error = null;
    pendingSelection = {
      owner,
      presetId,
      openedAtIso: nowProvider().toISOString(),
    };
    return pendingSelection;
  };

  const cancel = (): boolean => {
    if (submitting) {
      return false;
    }
    pendingSelection = null;
    error = null;
    return true;
  };

  const confirm = async (
    locale: AdminQuickPlanLocale,
    submit: AdminQuickPlanSubmitHandler
  ): Promise<{
    executed: boolean;
    ok: boolean;
    error: string | null;
    payload?: AdminQuickPlanPayload;
  }> => {
    if (submitting || !pendingSelection) {
      return { executed: false, ok: false, error };
    }

    const activeSelection = pendingSelection;
    const model = buildAdminQuickPlanConfirmation(
      activeSelection.owner,
      activeSelection.presetId,
      nowProvider()
    );
    const copy = buildAdminQuickPlanCopy(model, locale);

    submitting = true;
    error = null;

    try {
      const result = await submit(model.payload, copy.successToast);
      if (result.ok) {
        pendingSelection = null;
        error = null;
        return {
          executed: true,
          ok: true,
          error: null,
          payload: model.payload,
        };
      }
      if (result.sessionExpired) {
        pendingSelection = null;
        error = null;
        return {
          executed: true,
          ok: false,
          error: result.error || null,
          payload: model.payload,
        };
      }
      error =
        result.error ||
        (locale === 'en' ? 'Plan update failed.' : 'Cập nhật gói thất bại.');
      return {
        executed: true,
        ok: false,
        error,
        payload: model.payload,
      };
    } catch (err) {
      error =
        err instanceof Error
          ? err.message
          : locale === 'en'
            ? 'An error occurred.'
            : 'Có lỗi xảy ra.';
      return {
        executed: true,
        ok: false,
        error,
        payload: model.payload,
      };
    } finally {
      submitting = false;
    }
  };

  return {
    getSnapshot,
    isSubmitting: () => submitting,
    requestChange,
    cancel,
    confirm,
  };
}
