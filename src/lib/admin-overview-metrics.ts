/**
 * Pure Super Admin overview order-metric helpers.
 *
 * Explicit semantics for Super Admin "Today" order metrics:
 * - Timezone: Asia/Ho_Chi_Minh (fixed UTC+07:00, no DST).
 * - Included statuses: all non-cancelled orders (`status !== 'cancelled'`, i.e.
 *   `new`, `preparing`, `completed`), independent of `payment_status`.
 * - `todayOrdersCount` and `todayMposGmv` ALWAYS evaluate over the exact same
 *   non-cancelled Asia/Ho_Chi_Minh day order set.
 * - Paid-only subsets (`todayPaidOrdersCount`, `todayPaidMposGmv`) are tracked
 *   separately so paid GMV is never confused with order count or fulfillment.
 */

export const ADMIN_OVERVIEW_TIMEZONE = 'Asia/Ho_Chi_Minh' as const;
export const ADMIN_TODAY_ORDER_COUNT_SEMANTICS =
  'non_cancelled_asia_ho_chi_minh_day' as const;

const VN_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface VietnamDayBounds {
  dateKey: string;
  startIso: string;
  endExclusiveIso: string;
  startMs: number;
  endExclusiveMs: number;
}

export interface AdminTodayOrderMetricsInput {
  id?: string | null;
  status?: string | null;
  payment_status?: string | null;
  total_amount?: number | string | null;
  created_at?: string | null;
}

export interface AdminTodayOrderMetrics {
  dateKey: string;
  statusSemantics: typeof ADMIN_TODAY_ORDER_COUNT_SEMANTICS;
  todayOrdersCount: number;
  todayMposGmv: number;
  todayPaidOrdersCount: number;
  todayPaidMposGmv: number;
}

function parseTimestampMs(
  dateInput: Date | string | number | null | undefined
): number | null {
  if (dateInput === null || dateInput === undefined) return null;
  if (dateInput instanceof Date) {
    const ms = dateInput.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof dateInput === 'number') {
    return Number.isFinite(dateInput) ? dateInput : null;
  }
  const trimmed = String(dateInput).trim();
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Returns the strict YYYY-MM-DD calendar date key in Asia/Ho_Chi_Minh (UTC+7),
 * or `null` when the input is missing or invalid (never silently falls back to today).
 */
export function getAsiaHoChiMinhDateKey(
  dateInput: Date | string | number | null | undefined
): string | null {
  const ts = parseTimestampMs(dateInput);
  if (ts === null) return null;
  return new Date(ts + VN_UTC_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Computes exact UTC bounds `[startIso, endExclusiveIso)` for the
 * Asia/Ho_Chi_Minh calendar day containing `now`.
 */
export function getAsiaHoChiMinhDayBounds(
  now: Date | string | number = new Date()
): VietnamDayBounds {
  const effectiveMs = parseTimestampMs(now) ?? Date.now();
  const dateKey = new Date(effectiveMs + VN_UTC_OFFSET_MS)
    .toISOString()
    .slice(0, 10);
  const startMs = Date.parse(`${dateKey}T00:00:00.000+07:00`);
  const endExclusiveMs = startMs + DAY_MS;

  return {
    dateKey,
    startIso: new Date(startMs).toISOString(),
    endExclusiveIso: new Date(endExclusiveMs).toISOString(),
    startMs,
    endExclusiveMs,
  };
}

/**
 * Computes Super Admin today order count and GMV over non-cancelled orders
 * created within the Asia/Ho_Chi_Minh calendar day of `now`.
 */
export function computeAdminTodayOrderMetrics(
  orders: readonly AdminTodayOrderMetricsInput[],
  now: Date | string | number = new Date()
): AdminTodayOrderMetrics {
  const bounds = getAsiaHoChiMinhDayBounds(now);
  const seenIds = new Set<string>();

  let todayOrdersCount = 0;
  let todayMposGmv = 0;
  let todayPaidOrdersCount = 0;
  let todayPaidMposGmv = 0;

  for (const order of orders) {
    if (!order || typeof order !== 'object') continue;

    const rawId = typeof order.id === 'string' ? order.id.trim() : '';
    if (rawId) {
      if (seenIds.has(rawId)) continue;
      seenIds.add(rawId);
    }

    const normalizedStatus =
      typeof order.status === 'string' ? order.status.trim().toLowerCase() : '';
    if (normalizedStatus === 'cancelled') continue;

    const createdMs = parseTimestampMs(order.created_at);
    if (
      createdMs === null ||
      createdMs < bounds.startMs ||
      createdMs >= bounds.endExclusiveMs
    ) {
      continue;
    }

    const rawAmount = Number(order.total_amount ?? 0);
    const amount = Number.isFinite(rawAmount) && rawAmount > 0 ? rawAmount : 0;

    todayOrdersCount += 1;
    todayMposGmv += amount;

    const normalizedPaymentStatus =
      typeof order.payment_status === 'string'
        ? order.payment_status.trim().toLowerCase()
        : '';
    if (normalizedPaymentStatus === 'paid') {
      todayPaidOrdersCount += 1;
      todayPaidMposGmv += amount;
    }
  }

  return {
    dateKey: bounds.dateKey,
    statusSemantics: ADMIN_TODAY_ORDER_COUNT_SEMANTICS,
    todayOrdersCount,
    todayMposGmv,
    todayPaidOrdersCount,
    todayPaidMposGmv,
  };
}

export interface AdminOverviewTodayKpiSlice {
  todayOrdersCount?: number | null;
  todayMposGmv?: number | null;
  totalOrders?: number | null;
}

/**
 * Resolves the Super Admin overview "Today" order count for UI display.
 * Never falls back to all-time `totalOrders`; returns `null` when the
 * server-computed today count is unavailable so the UI can relabel cleanly.
 */
export function resolveAdminOverviewTodayOrderCount(
  kpis: AdminOverviewTodayKpiSlice | null | undefined
): number | null {
  const value = kpis?.todayOrdersCount;
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) {
    return value;
  }
  return null;
}
