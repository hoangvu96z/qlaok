import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import {
  buildScopedAssistedOrderIdempotencyKey,
  buildScopedPosWebIdempotencyKey,
  computeAssistedOrderIntentFingerprint,
  computePosOrderIntentFingerprint,
  dbComputeShopRevenueAndInventoryStats,
  dbCreateOrder,
  dbGetOrderById,
  dbGetOrderByShopIdempotencyKey,
  dbGetShopActiveKitchenOrders,
  dbGetShopOrders,
  dbGetShopOrdersForReportSnapshot,
  dbGetTableBill,
  dbRecordOrderPrint,
  dbSettleTableBill,
  dbUpdateOrderStatus,
  dbUpdateOrderStatusWithOutcome,
  isReservedAssistedOrderIdempotencyKey,
  isReservedPosWebIdempotencyKey,
  quoteOrderPricing,
  wasOrderNewlyCreated,
} from '@/lib/mpos-store';
import { getStoredManualDiscountAmount } from '@/lib/order-discounts';
import {
  dbGetShopCatalog,
  dbGetShopById,
  dbRecordAnalyticsEvent,
} from '@/lib/db';
import {
  parseGuestOrderIdempotencyKey,
  serializeGuestOrderIntent,
} from '@/lib/guest-order-idempotency';
import { sendNewGuestOrderPushNotifications } from '@/lib/push-notifications';
import { dbGetShopServiceRequests } from '@/lib/service-requests';
import { isSupabaseConfigured } from '@/lib/supabase/client';
import {
  getRequestShopMembership,
  recordOrderAuditLog,
  requireAuthenticatedUser,
  requireShopPermission,
} from '@/lib/server-auth';
import { hasShopPermission } from '@/lib/shop-permissions';
import { dbResolveOrderTableIdentity } from '@/lib/shop-tables';
import { isTakeawayTableLabel } from '@/lib/table-helpers';
import { readBoundedJsonRequestBody } from '@/lib/request-body';
import {
  createBoundedRateLimiter,
  createClientRateLimitKey,
} from '@/lib/request-rate-limit';
import type {
  OrderLineItem,
  OrderPaymentStatus,
  OrderStatus,
  PaymentMethod,
  ShopOrder,
  ShopPermission,
  SupportedLocale,
  TicketPrintType,
} from '@/types/qlaok';

const MAX_ORDER_REQUEST_BODY_BYTES = 1024 * 1024;
const publicQuoteRateLimiter = createBoundedRateLimiter({
  windowMs: 60_000,
  maxRequests: 60,
});
const guestOrderRateLimiter = createBoundedRateLimiter({
  windowMs: 60_000,
  maxRequests: 10,
});

function rateLimitedResponse(retryAfter: number) {
  return NextResponse.json(
    { error: 'Vui lòng thử lại sau ít phút.', code: 'RATE_LIMITED' },
    { status: 429, headers: { 'Retry-After': String(retryAfter) } }
  );
}

/** Extract a stable machine-readable code from "CODE: human message" errors. */
function extractOrderErrorCode(message: string): string | undefined {
  const match = /^([A-Z][A-Z0-9_]{2,})\s*:/.exec(message.trim());
  return match ? match[1] : undefined;
}

function isQueryFlagDisabled(value: string | null): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === '0' || normalized === 'false';
}

function buildTableBillAuditId(shopId: string, idempotencyKey?: string): string | undefined {
  const cleanKey = idempotencyKey?.trim();
  if (!cleanKey) return undefined;
  const digest = createHash('sha256')
    .update(`${shopId}\0${cleanKey}`)
    .digest('hex');
  return `settle-${digest}`;
}

function isValidTrackingTokenMatch(
  supplied: unknown,
  expected: unknown
): boolean {
  if (typeof supplied !== 'string' || typeof expected !== 'string') {
    return false;
  }
  if (supplied.length === 0 || expected.length === 0) {
    return false;
  }
  const suppliedBuffer = Buffer.from(supplied, 'utf8');
  const expectedBuffer = Buffer.from(expected, 'utf8');
  if (suppliedBuffer.length !== expectedBuffer.length) {
    return false;
  }
  return timingSafeEqual(suppliedBuffer, expectedBuffer);
}

function sanitizeCustomerOrderView(order: ShopOrder) {
  const {
    tracking_token: _t,
    idempotency_key: _i,
    payment_idempotency_key: _pi,
    paid_by: _pb,
    refunded_by: _rb,
    ...publicOrderView
  } = order;
  return publicOrderView;
}

function sanitizeGuestCreateOrderView(order: ShopOrder) {
  const {
    idempotency_key: _idempotencyKey,
    payment_idempotency_key: _paymentIdempotencyKey,
    paid_by: _paidBy,
    refunded_by: _refundedBy,
    ...publicOrderView
  } = order;
  return publicOrderView;
}

function matchesGuestOrderIdempotencyIntent(
  idempotencyKey: string,
  requestBody: unknown
): boolean {
  const parsed = parseGuestOrderIdempotencyKey(idempotencyKey);
  if (!parsed) return false;
  const expectedDigest = createHash('sha256')
    .update(serializeGuestOrderIntent(requestBody))
    .digest('hex');
  const suppliedBytes = Buffer.from(parsed.intentDigest, 'hex');
  const expectedBytes = Buffer.from(expectedDigest, 'hex');
  return (
    suppliedBytes.length === expectedBytes.length &&
    timingSafeEqual(suppliedBytes, expectedBytes)
  );
}

function serializeAssistedOrderLinesIntent(value: unknown): string | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const normalizedLines: Array<{
    item_id: string;
    quantity: number;
    selected_choice_ids: string[];
    custom_note: string;
  }> = [];

  for (const rawLine of value) {
    if (!rawLine || typeof rawLine !== 'object' || Array.isArray(rawLine)) {
      return null;
    }
    const line = rawLine as Record<string, unknown>;
    const itemId = typeof line.item_id === 'string' ? line.item_id.trim() : '';
    const quantity = Number(line.quantity);
    if (!itemId || !Number.isSafeInteger(quantity) || quantity < 1) return null;

    const selectedChoiceIds: string[] = [];
    if (line.selected_choices !== undefined && !Array.isArray(line.selected_choices)) {
      return null;
    }
    for (const rawChoice of (line.selected_choices as unknown[] | undefined) || []) {
      if (!rawChoice || typeof rawChoice !== 'object' || Array.isArray(rawChoice)) {
        return null;
      }
      const choiceId = (rawChoice as Record<string, unknown>).id;
      if (typeof choiceId !== 'string' || !choiceId.trim()) return null;
      selectedChoiceIds.push(choiceId.trim());
    }

    normalizedLines.push({
      item_id: itemId,
      quantity,
      selected_choice_ids: selectedChoiceIds.sort(),
      custom_note:
        typeof line.custom_note === 'string' ? line.custom_note.trim() : '',
    });
  }

  return JSON.stringify(normalizedLines);
}

function matchesLegacyAssistedOrderIntent(
  order: ShopOrder,
  requestBody: Record<string, unknown>
): boolean {
  const legacyMobilePayloadKeys = new Set([
    'shop_id',
    'source',
    'table_id',
    'table_label',
    'visitor_lang',
    'idempotency_key',
    'items',
  ]);
  if (
    Object.keys(requestBody).some((key) => !legacyMobilePayloadKeys.has(key)) ||
    order.source !== 'counter_pos' ||
    requestBody.source !== 'counter_pos' ||
    order.shop_id !== requestBody.shop_id
  ) {
    return false;
  }

  const rawTableId =
    requestBody.table_id !== undefined
      ? requestBody.table_id
      : requestBody.tableId;
  const requestTableId =
    typeof rawTableId === 'string' && rawTableId.trim()
      ? rawTableId.trim()
      : rawTableId === null || rawTableId === undefined
        ? null
        : String(rawTableId).trim() || null;
  if ((order.table_id ?? null) !== requestTableId) return false;

  if (requestTableId === null) {
    const requestTableLabel = String(
      requestBody.table_label ?? requestBody.tableLabel ?? 'Bàn khách'
    )
      .trim()
      .toLocaleLowerCase();
    if (order.table_label.trim().toLocaleLowerCase() !== requestTableLabel) {
      return false;
    }
  }

  return (
    serializeAssistedOrderLinesIntent(requestBody.items) !== null &&
    serializeAssistedOrderLinesIntent(requestBody.items) ===
      serializeAssistedOrderLinesIntent(order.items)
  );
}

async function canCreatePublicOrder(
  shopId: string,
  membership: Awaited<ReturnType<typeof getRequestShopMembership>>['membership']
): Promise<boolean> {
  if (hasShopPermission(membership, 'orders.create')) return true;
  const shop = await dbGetShopById(shopId);
  return shop?.is_published === true;
}

function unpublishedShopResponse() {
  return NextResponse.json(
    { error: 'Không tìm thấy cửa hàng.', code: 'SHOP_NOT_PUBLISHED' },
    { status: 404 }
  );
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const orderId = searchParams.get('orderId');
    const trackingToken = req.headers.get('x-tracking-token');
    const rawShopId = (searchParams.get('shopId') || '').trim();
    const shopId = rawShopId;
    const action = searchParams.get('action');
    const view = searchParams.get('view');

    if (orderId) {
      const order = await dbGetOrderById(orderId);
      if (!order) {
        return NextResponse.json(
          { error: 'Không tìm thấy đơn hàng' },
          { status: 404 }
        );
      }

      const auth = await getRequestShopMembership(
        req,
        order.shop_id
      );
      if (auth.errorResponse) return auth.errorResponse;
      const { membership } = auth;
      if (hasShopPermission(membership, 'orders.view')) {
        return NextResponse.json({ order, membership });
      }

      // Customer order status tracker: require matching x-tracking-token header when order has tracking_token
      if (!isValidTrackingTokenMatch(trackingToken, order.tracking_token)) {
        return NextResponse.json(
          {
            error:
              'Mã theo dõi đơn hàng (trackingToken) không hợp lệ hoặc bị thiếu.',
          },
          { status: 403 }
        );
      }

      return NextResponse.json({ order: sanitizeCustomerOrderView(order) });
    }

    if (!shopId) {
      return NextResponse.json(
        { error: 'Thiếu mã cửa hàng (shopId).', code: 'SHOP_ID_REQUIRED' },
        { status: 400 }
      );
    }

    if (action === 'table_bill' || searchParams.get('tableBill') === '1') {
      const auth = await requireShopPermission(req, shopId, 'orders.view');
      if (auth.errorResponse) return auth.errorResponse;

      const tableId =
        searchParams.get('tableId') || searchParams.get('table_id') || undefined;
      const tableLabel =
        searchParams.get('tableLabel') ||
        searchParams.get('table_label') ||
        undefined;
      const sessionId =
        searchParams.get('sessionId') ||
        searchParams.get('session_id') ||
        undefined;
      const tableBill = await dbGetTableBill({
        shop_id: shopId,
        table_id: tableId,
        table_label: tableLabel,
        session_id: sessionId,
      });
      return NextResponse.json({ tableBill, membership: auth.membership });
    }

    // Scoped Kitchen Display System (KDS) read path: requires explicit shopId and 'orders.view',
    // filters to active ('new', 'preparing') orders at the DB level before pagination/limits,
    // and avoids unrelated catalog/stats/service-request queries.
    if (
      view === 'kds' ||
      action === 'kds' ||
      searchParams.get('kds') === '1'
    ) {
      if (!rawShopId) {
        return NextResponse.json(
          {
            error: 'Thiếu mã cửa hàng (shopId).',
            code: 'SHOP_ID_REQUIRED',
          },
          { status: 400 }
        );
      }
      const auth = await requireShopPermission(req, rawShopId, 'orders.view');
      if (auth.errorResponse) return auth.errorResponse;

      const activeOrders = await dbGetShopActiveKitchenOrders(rawShopId);
      return NextResponse.json({
        orders: activeOrders,
        membership: auth.membership,
      });
    }

    // Lightweight dashboard header badge & live-notification read path: requires explicit shopId
    // and 'orders.view', reuses the scoped active-order helper filtered to 'new' orders plus
    // pending service requests, and avoids catalog and stats queries.
    if (view === 'badge') {
      if (!rawShopId) {
        return NextResponse.json(
          {
            error: 'Thiếu mã cửa hàng (shopId).',
            code: 'SHOP_ID_REQUIRED',
          },
          { status: 400 }
        );
      }
      const auth = await requireShopPermission(req, rawShopId, 'orders.view');
      if (auth.errorResponse) return auth.errorResponse;

      const [activeOrders, serviceRequests] = await Promise.all([
        dbGetShopActiveKitchenOrders(rawShopId),
        dbGetShopServiceRequests(rawShopId, {
          statuses: ['pending'],
        }).catch(() => []),
      ]);
      const newOrders = activeOrders.filter((order) => order.status === 'new');
      const pendingServiceRequests = serviceRequests.filter(
        (request) => request.status === 'pending'
      );

      return NextResponse.json({
        orders: newOrders,
        serviceRequests: pendingServiceRequests,
        membership: auth.membership,
      });
    }

    // Reports need complete history; never return a silently truncated dataset.
    if (view === 'reports') {
      const auth = await requireShopPermission(req, shopId, ['orders.view', 'reports.view']);
      if (auth.errorResponse) return auth.errorResponse;
      let orders: ShopOrder[];
      try {
        orders = await dbGetShopOrdersForReportSnapshot(shopId);
      } catch (error) {
        if (error instanceof Error && error.message === 'REPORT_ORDER_SNAPSHOT_CAP_EXCEEDED') {
          return NextResponse.json({
            error: 'Lịch sử vượt quá 100.000 đơn, không thể tải đầy đủ báo cáo. Vui lòng liên hệ hỗ trợ.',
            code: 'REPORT_ORDER_SNAPSHOT_CAP_EXCEEDED',
          }, { status: 422 });
        }
        throw error;
      }
      return NextResponse.json({ orders, membership: auth.membership });
    }

    // Listing orders for a shop requires 'orders.view' permission
    const auth = await requireShopPermission(req, shopId, 'orders.view');
    if (auth.errorResponse) return auth.errorResponse;

    const includeCatalog = !isQueryFlagDisabled(
      searchParams.get('includeCatalog')
    );
    const includeStats = !isQueryFlagDisabled(
      searchParams.get('includeStats')
    );

    const [orders, serviceRequests] = await Promise.all([
      dbGetShopOrders(shopId),
      dbGetShopServiceRequests(shopId).catch(() => []),
    ]);
    let catalogItems: Awaited<ReturnType<typeof dbGetShopCatalog>>['items'] = [];
    if (includeCatalog || includeStats) {
      try {
        const catalog = await dbGetShopCatalog(shopId);
        catalogItems = catalog.items;
      } catch (error) {
        if (isSupabaseConfigured()) throw error;
        const { SEED_ITEMS } = await import('@/lib/seed-data');
        catalogItems = SEED_ITEMS.filter((item) => item.shop_id === shopId);
      }
    }

    const canViewReports = hasShopPermission(auth.membership, 'reports.view');
    const visibleOrders = canViewReports ? orders : orders.filter((order) =>
      order.status !== 'cancelled' && (order.status !== 'completed' || order.payment_status === 'unpaid')
    );
    let stats: unknown;
    if (includeStats) {
      const fullStats = await dbComputeShopRevenueAndInventoryStats(
        shopId,
        catalogItems
      );
      stats = canViewReports
        ? fullStats
        : {
            todayRevenue: null,
            todayGrossOrderAmount: null,
            todayUnpaidAmount: null,
            todayRefundedAmount: null,
            totalRefundedAmount: null,
            totalRevenue: null,
            avgOrderValue: null,
            todayOrdersCount: fullStats.todayOrdersCount,
            todayPaidOrdersCount: fullStats.todayPaidOrdersCount,
            todayCompletedCount: fullStats.todayCompletedCount,
            completedOrdersCount: fullStats.completedOrdersCount,
            paidOrdersCount: fullStats.paidOrdersCount,
            totalOrdersCount: fullStats.totalOrdersCount,
            newOrdersCount: fullStats.newOrdersCount,
            preparingOrdersCount: fullStats.preparingOrdersCount,
            lowStockCount: fullStats.lowStockCount,
            outOfStockCount: fullStats.outOfStockCount,
            lowStockItems: fullStats.lowStockItems,
            dailyRevenue7d: [],
            dailyRevenue7Days: [],
            paymentBreakdown: null,
            sourceBreakdown: null,
            hourlyBreakdown: [],
            topSellingItems: [],
          };
    }

    return NextResponse.json({
      orders: visibleOrders,
      serviceRequests,
      ...(includeStats ? { stats } : {}),
      ...(includeCatalog ? { items: catalogItems } : {}),
      membership: auth.membership,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Lỗi khi tải danh sách đơn';
    const code = extractOrderErrorCode(message);
    return NextResponse.json(
      {
        error: message,
        ...(code ? { code } : {}),
      },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const parsedBody = await readBoundedJsonRequestBody(
      req,
      MAX_ORDER_REQUEST_BODY_BYTES
    );
    if (!parsedBody.ok) {
      return NextResponse.json(
        { error: parsedBody.error, code: parsedBody.code },
        { status: parsedBody.status }
      );
    }
    const body = parsedBody.body as Awaited<ReturnType<Request['json']>>;
    const { action } = body as { action?: string };

    if (action === 'quote') {
      const shopId = body.shop_id || body.shopId;
      if (!shopId) {
        return NextResponse.json(
          { error: 'Thiếu mã cửa hàng (shop_id)' },
          { status: 400 }
        );
      }
      const auth = await getRequestShopMembership(req, shopId);
      if (auth.errorResponse) return auth.errorResponse;
      const { membership } = auth;
      if (!hasShopPermission(membership, 'orders.create')) {
        const retryAfter = publicQuoteRateLimiter(
          createClientRateLimitKey(req, 'orders:quote')
        );
        if (retryAfter !== null) return rateLimitedResponse(retryAfter);
      }
      if (!(await canCreatePublicOrder(shopId, membership))) {
        return unpublishedShopResponse();
      }
      const canApplyManualDiscount = hasShopPermission(
        membership,
        'discount.apply'
      );
      const quote = await quoteOrderPricing({
        shop_id: shopId,
        items: body.items || [],
        discount_amount: body.discount_amount,
        discount_code: body.discount_code,
        apply_shop_promotions: body.apply_shop_promotions !== false,
        canApplyManualDiscount,
      });
      return NextResponse.json({ quote });
    }

    if (action === 'settle_table_bill') {
      const shopId = body.shop_id || body.shopId;
      if (!shopId) {
        return NextResponse.json(
          { error: 'Thiếu mã cửa hàng (shop_id)' },
          { status: 400 }
        );
      }
      const auth = await requireShopPermission(
        req,
        shopId,
        body.markCompleted ? ['payment.collect', 'orders.fulfill'] : 'payment.collect'
      );
      if (auth.errorResponse) return auth.errorResponse;

      const bodyPaymentIdempotencyKey =
        typeof body.payment_idempotency_key === 'string'
          ? body.payment_idempotency_key.trim()
          : '';
      const paymentIdempotencyKey =
        bodyPaymentIdempotencyKey ||
        req.headers.get('x-idempotency-key')?.trim() ||
        undefined;
      const rawExpectedTotal = body.expected_total ?? body.expectedTotal;
      let expectedTotal: number | undefined;
      if (rawExpectedTotal !== undefined && rawExpectedTotal !== null && rawExpectedTotal !== '') {
        const parsedExpectedTotal = Number(rawExpectedTotal);
        if (!Number.isFinite(parsedExpectedTotal) || parsedExpectedTotal < 0) {
          return NextResponse.json(
            {
              error: 'INVALID_EXPECTED_TOTAL: Tổng tiền kỳ vọng không hợp lệ.',
              code: 'INVALID_EXPECTED_TOTAL',
            },
            { status: 400 }
          );
        }
        expectedTotal = parsedExpectedTotal;
      }

      const rawExpectedBillVersion =
        body.expected_bill_version ?? body.expectedBillVersion;
      let expectedBillVersion: number | undefined;
      if (
        rawExpectedBillVersion !== undefined &&
        rawExpectedBillVersion !== null &&
        rawExpectedBillVersion !== ''
      ) {
        const parsedVersion = Number(rawExpectedBillVersion);
        if (!Number.isInteger(parsedVersion) || parsedVersion < 1) {
          return NextResponse.json(
            {
              error: 'INVALID_EXPECTED_BILL_VERSION: Phiên bản bill kỳ vọng không hợp lệ.',
              code: 'INVALID_EXPECTED_BILL_VERSION',
            },
            { status: 400 }
          );
        }
        expectedBillVersion = parsedVersion;
      }

      const tableBill = await dbSettleTableBill({
        shop_id: shopId,
        table_id: body.table_id ?? body.tableId,
        table_label: body.table_label || body.tableLabel,
        session_id: body.session_id || body.sessionId,
        payment_method: body.payment_method || 'cash',
        payment_idempotency_key: paymentIdempotencyKey,
        paid_by: auth.user.sub,
        markCompleted: Boolean(body.markCompleted),
        expected_total: expectedTotal,
        expected_bill_version: expectedBillVersion,
      });

      await recordOrderAuditLog({
        id: buildTableBillAuditId(shopId, paymentIdempotencyKey),
        shopId,
        orderId: [...tableBill.order_ids].sort(),
        subjectType: 'order',
        actorId: auth.user.sub,
        actorRole: auth.membership.role,
        action: 'settle_table_bill',
        before: {
          payment_status: 'unpaid',
        },
        after: {
          payment_status: tableBill.payment_status,
          total_amount: tableBill.total_amount,
          bill_version: tableBill.bill_version,
        },
        details: {
          table_id: tableBill.table_id ?? null,
          table_label: tableBill.table_label,
          session_id: tableBill.session_id,
          total_amount: tableBill.total_amount,
          payment_method: body.payment_method || 'cash',
          order_count: tableBill.order_ids.length,
          order_ids: tableBill.order_ids,
          order_codes: tableBill.order_codes,
        },
      });

      return NextResponse.json({ tableBill });
    }

    if (action === 'record_print') {
      const resolvedOrderId = body.orderId || body.order_id;
      const ticketType = (body.ticketType ||
        body.ticket_type ||
        body.printType ||
        body.print_type ||
        'receipt') as TicketPrintType;
      if (!['kitchen', 'provisional', 'receipt', 'label'].includes(ticketType)) {
        return NextResponse.json({ error: 'Loại phiếu không hợp lệ' }, { status: 400 });
      }
      if (!resolvedOrderId) {
        return NextResponse.json(
          { error: 'Thiếu mã đơn hàng (orderId)' },
          { status: 400 }
        );
      }
      const authentication = await requireAuthenticatedUser(req);
      if (authentication.errorResponse) return authentication.errorResponse;
      const existing = await dbGetOrderById(resolvedOrderId);
      if (!existing) {
        return NextResponse.json(
          { error: 'Không tìm thấy đơn hàng' },
          { status: 404 }
        );
      }

      const requiredPerm: ShopPermission =
        ticketType === 'kitchen' || ticketType === 'label'
          ? 'orders.print_kitchen'
          : ticketType === 'provisional'
            ? 'orders.print_provisional'
            : 'orders.view';

      const shopMembership = await requireShopPermission(
        req,
        existing.shop_id,
        []
      );
      if (shopMembership.errorResponse) {
        return shopMembership.errorResponse.status === 403
          ? NextResponse.json(
              { error: 'Không tìm thấy đơn hàng' },
              { status: 404 }
            )
          : shopMembership.errorResponse;
      }

      const auth = await requireShopPermission(
        req,
        existing.shop_id,
        requiredPerm
      );
      if (auth.errorResponse) return auth.errorResponse;

      if (ticketType === 'receipt' && existing.payment_status !== 'paid') {
        return NextResponse.json(
          {
            error:
              'Không thể in biên lai đã thu tiền cho đơn chưa thanh toán. Vui lòng chọn Phiếu tạm tính hoặc xác nhận thu tiền trước.',
          },
          { status: 409 }
        );
      }

      const printResult = await dbRecordOrderPrint(resolvedOrderId, ticketType);
      await recordOrderAuditLog({
        shopId: existing.shop_id,
        orderId: existing.id,
        subjectType: 'order',
        actorId: auth.user.sub,
        actorRole: auth.membership.role,
        action: `print_${ticketType}`,
        details: {
          printCount: printResult.printCount,
          isReprint: printResult.isReprint,
          bill_version: printResult.order.bill_version,
        },
      });

      return NextResponse.json(printResult);
    }

    const {
      shop_id,
      table_id,
      tableId,
      table_code,
      tableCode,
      table_label = 'Bàn khách',
      table_qr_sig,
      tableQrSig,
      sig,
      qr_table_mode,
      qrTableMode,
      session_id,
      visitor_lang = 'vi',
      customer_note = '',
      payment_method = 'cash',
      payment_status,
      source = 'qr_table',
      markCompletedImmediately = false,
      discount_amount = 0,
      discount_code,
      apply_shop_promotions,
      idempotency_key,
      payment_idempotency_key,
      items = [],
    } = body as {
      shop_id: string;
      table_id?: string | null;
      tableId?: string | null;
      table_code?: string | null;
      tableCode?: string | null;
      table_label?: string;
      table_qr_sig?: string | null;
      tableQrSig?: string | null;
      sig?: string | null;
      qr_table_mode?: boolean;
      qrTableMode?: boolean;
      session_id?: string;
      visitor_lang?: SupportedLocale;
      customer_note?: string;
      payment_method?: PaymentMethod;
      payment_status?: OrderPaymentStatus;
      source?: 'qr_table' | 'counter_pos';
      markCompletedImmediately?: boolean;
      discount_amount?: number;
      discount_code?: string;
      apply_shop_promotions?: boolean;
      idempotency_key?: string;
      payment_idempotency_key?: string;
      items: OrderLineItem[];
    };

    if (
      payment_method !== 'cash' &&
      payment_method !== 'vietqr'
    ) {
      return NextResponse.json(
        {
          error: 'Phương thức thanh toán không hợp lệ.',
          code: 'INVALID_PAYMENT_METHOD',
        },
        { status: 400 }
      );
    }

    if (!shop_id) {
      return NextResponse.json(
        { error: 'Thiếu mã cửa hàng (shop_id)' },
        { status: 400 }
      );
    }

    const auth = await getRequestShopMembership(
      req,
      shop_id
    );
    if (auth.errorResponse) return auth.errorResponse;
    const { user: sessionUser, membership } = auth;

    const hasCreatePerm = hasShopPermission(membership, 'orders.create');
    const canApplyDiscount = hasShopPermission(membership, 'discount.apply');
    const canCollectPayment = hasShopPermission(membership, 'payment.collect');
    const canFulfillOrders = hasShopPermission(membership, 'orders.fulfill');

    if (sessionUser && Boolean(markCompletedImmediately) && !canFulfillOrders) {
      return NextResponse.json(
        {
          error: `Tài khoản (${membership?.role || 'staff'}) không có quyền hoàn tất đơn hàng.`,
          code: 'INSUFFICIENT_SHOP_PERMISSION',
        },
        { status: 403 }
      );
    }

    if (source !== 'counter_pos' && !hasCreatePerm) {
      const retryAfter = guestOrderRateLimiter(
        createClientRateLimitKey(req, 'orders:create')
      );
      if (retryAfter !== null) return rateLimitedResponse(retryAfter);

      if (!(await canCreatePublicOrder(shop_id, membership))) {
        return unpublishedShopResponse();
      }
    }

    // Counter POS orders require an authenticated shop member with 'orders.create'
    if (source === 'counter_pos') {
      if (!sessionUser) {
        return NextResponse.json(
          { error: 'Vui lòng đăng nhập để tạo đơn tại quầy POS.' },
          { status: 401 }
        );
      }
      if (!hasCreatePerm) {
        return NextResponse.json(
          {
            error:
              'Bạn không có quyền tạo đơn hàng tại quầy cho cửa hàng này.',
          },
          { status: 403 }
        );
      }

      const hasLineDiscountRequest =
        Array.isArray(items) &&
        items.some(
          (l) =>
            (l.discount_percent !== undefined &&
              Number(l.discount_percent) > 0) ||
            (l.custom_unit_price !== undefined &&
              l.custom_unit_price !== null &&
              Number(l.custom_unit_price) < Number(l.unit_price || 0))
        );
      if (
        (Number(discount_amount || 0) > 0 || hasLineDiscountRequest) &&
        !canApplyDiscount
      ) {
        return NextResponse.json(
          {
            error: `Tài khoản (${membership?.role || 'staff'}) không có quyền áp dụng giảm giá.`,
            code: 'INSUFFICIENT_SHOP_PERMISSION',
          },
          { status: 403 }
        );
      }

      if (payment_status === 'paid' && !canCollectPayment) {
        return NextResponse.json(
          {
            error: `Tài khoản (${membership?.role || 'staff'}) không có quyền xác nhận thu tiền.`,
            code: 'INSUFFICIENT_SHOP_PERMISSION',
          },
          { status: 403 }
        );
      }
    } else if (hasCreatePerm && payment_status === 'paid' && !canCollectPayment) {
      return NextResponse.json(
        {
          error: `Tài khoản (${membership?.role || 'staff'}) không có quyền xác nhận thu tiền.`,
          code: 'INSUFFICIENT_SHOP_PERMISSION',
        },
        { status: 403 }
      );
    }

    const rawIdempotencyKey =
      (
        (typeof idempotency_key === 'string' ? idempotency_key : '') ||
        req.headers.get('x-idempotency-key') ||
        ''
      ).trim() || undefined;

    const rawTableId = table_id !== undefined ? table_id : tableId;
    const rawTableCode = table_code !== undefined ? table_code : tableCode;
    const rawTableLabel =
      typeof body.table_label === 'string'
        ? body.table_label
        : typeof body.tableLabel === 'string'
          ? body.tableLabel
          : undefined;
    const resolvedTableQrSig =
      table_qr_sig !== undefined
        ? table_qr_sig
        : tableQrSig !== undefined
          ? tableQrSig
          : sig !== undefined
            ? sig
            : req.headers.get('x-table-qr-sig') ?? undefined;
    const isAnonymousTakeaway =
      !hasCreatePerm &&
      !qr_table_mode &&
      !qrTableMode &&
      !(resolvedTableQrSig && String(resolvedTableQrSig).trim()) &&
      !(rawTableId && String(rawTableId).trim()) &&
      !(rawTableCode && String(rawTableCode).trim()) &&
      Boolean(rawTableLabel && isTakeawayTableLabel(rawTableLabel));
    const requireTableQrSig =
      Boolean(qr_table_mode || qrTableMode) ||
      (!hasCreatePerm && !isAnonymousTakeaway);

    const resolvedGuestTable =
      source !== 'counter_pos'
        ? await dbResolveOrderTableIdentity({
            shop_id,
            table_id: rawTableId,
            table_code: rawTableCode,
            table_label,
            table_qr_sig: resolvedTableQrSig,
            require_table_qr_sig: requireTableQrSig,
          })
        : undefined;

    const isGuestUsingReservedPosKey = Boolean(
      source !== 'counter_pos' &&
        rawIdempotencyKey &&
        isReservedPosWebIdempotencyKey(rawIdempotencyKey)
    );

    if (
      source !== 'counter_pos' &&
      rawIdempotencyKey &&
      !isGuestUsingReservedPosKey &&
      !matchesGuestOrderIdempotencyIntent(rawIdempotencyKey, body)
    ) {
      return NextResponse.json(
        {
          error: 'Khóa chống trùng không hợp lệ hoặc nội dung đơn đã thay đổi.',
          code: 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH',
        },
        { status: 409 }
      );
    }

    if (
      source !== 'counter_pos' &&
      rawIdempotencyKey &&
      !isGuestUsingReservedPosKey
    ) {
      const guestReplay = await dbGetOrderByShopIdempotencyKey(
        shop_id,
        rawIdempotencyKey
      );
      if (guestReplay.payloadMismatch) {
        return NextResponse.json(
          {
            error:
              'Khóa idempotency_key này đã gắn với một yêu cầu đơn hàng khác. Không thể gửi lại với nội dung hoặc số tiền thay đổi.',
            code: 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH',
          },
          { status: 409 }
        );
      }
      if (guestReplay.order) {
        const existingGuestOrder = guestReplay.order;
        if (
          existingGuestOrder.shop_id !== shop_id ||
          existingGuestOrder.source !== 'qr_table' ||
          !existingGuestOrder.tracking_token
        ) {
          return NextResponse.json(
            {
              error: 'Không thể phát lại yêu cầu đơn hàng này.',
              code: 'IDEMPOTENCY_KEY_SOURCE_MISMATCH',
            },
            { status: 409 }
          );
        }

        const replayTable = resolvedGuestTable!;
        const replayTableMatches =
          (replayTable.table_id ?? null) ===
            (existingGuestOrder.table_id ?? null) &&
          (replayTable.table_id !== null ||
            replayTable.table_label.trim().toLowerCase() ===
              existingGuestOrder.table_label.trim().toLowerCase());
        if (!replayTableMatches) {
          return NextResponse.json(
            {
              error:
                'Khóa idempotency_key này đã gắn với một yêu cầu đơn hàng khác.',
              code: 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH',
            },
            { status: 409 }
          );
        }

        if (Number(body.expected_total) !== Number(existingGuestOrder.total_amount)) {
          return NextResponse.json(
            {
              error:
                'Giá hoặc ưu đãi đã thay đổi. Vui lòng kiểm tra lại tổng tiền.',
              code: 'PRICE_CHANGED',
            },
            { status: 409 }
          );
        }

        return NextResponse.json(
          { order: sanitizeGuestCreateOrderView(existingGuestOrder) },
          { status: 201 }
        );
      }
    }

    let resolvedIdempotencyKey = rawIdempotencyKey;

    if (rawIdempotencyKey && isReservedAssistedOrderIdempotencyKey(rawIdempotencyKey)) {
      return NextResponse.json(
        {
          error:
            'Tiền tố assistv1: chỉ dành cho khóa gọi món do máy chủ tạo.',
          code: 'RESERVED_ASSISTED_ORDER_IDEMPOTENCY_KEY_FORBIDDEN',
        },
        { status: 403 }
      );
    }

    if (rawIdempotencyKey && isReservedPosWebIdempotencyKey(rawIdempotencyKey)) {
      if (source !== 'counter_pos' || !sessionUser || !hasCreatePerm) {
        return NextResponse.json(
          {
            error:
              'Khóa chống trùng tiền tố pos-web: chỉ dành cho đơn hàng tại quầy POS đã xác thực.',
            code: 'RESERVED_POS_IDEMPOTENCY_KEY_FORBIDDEN',
          },
          { status: 403 }
        );
      }

      const intentFingerprint = computePosOrderIntentFingerprint(body);

      const scopedPosKey = buildScopedPosWebIdempotencyKey({
        shopId: shop_id,
        actorUserId: sessionUser.sub,
        rawIdempotencyKey,
        intentFingerprint,
      });

      const replayLookup = await dbGetOrderByShopIdempotencyKey(
        shop_id,
        scopedPosKey.scopedKey,
        { keyLookupPrefix: scopedPosKey.keyLookupPrefix }
      );

      if (replayLookup.payloadMismatch) {
        return NextResponse.json(
          {
            error:
              'Khóa idempotency_key này đã gắn với một yêu cầu đơn hàng khác. Không thể gửi lại với nội dung hoặc số tiền thay đổi.',
            code: 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH',
          },
          { status: 409 }
        );
      }

      if (replayLookup.order && replayLookup.order.shop_id === shop_id) {
        if (replayLookup.order.source !== 'counter_pos') {
          return NextResponse.json(
            {
              error: 'Không thể phát lại yêu cầu đơn hàng này.',
              code: 'IDEMPOTENCY_KEY_SOURCE_MISMATCH',
            },
            { status: 409 }
          );
        }
        return NextResponse.json(
          { order: replayLookup.order },
          { status: 201 }
        );
      }

      resolvedIdempotencyKey = scopedPosKey.scopedKey;
    }

    if (
      rawIdempotencyKey?.toLowerCase().startsWith('assist-') &&
      source === 'counter_pos'
    ) {
      // Read legacy raw keys first so a request that started before this
      // protocol rollout can still recover its committed order safely.
      const legacyReplay = await dbGetOrderByShopIdempotencyKey(
        shop_id,
        rawIdempotencyKey
      );
      if (legacyReplay.order) {
        if (
          legacyReplay.order.shop_id !== shop_id ||
          legacyReplay.order.source !== 'counter_pos'
        ) {
          return NextResponse.json(
            {
              error: 'Không thể phát lại yêu cầu đơn hàng này.',
              code: 'IDEMPOTENCY_KEY_SOURCE_MISMATCH',
            },
            { status: 409 }
          );
        }
        if (!matchesLegacyAssistedOrderIntent(legacyReplay.order, body)) {
          return NextResponse.json(
            {
              error:
                'Khóa gọi món này đã gắn với một nội dung đơn khác. Hãy kiểm tra đơn cũ trước khi tạo lần thử mới.',
              code: 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH',
            },
            { status: 409 }
          );
        }
        return NextResponse.json({ order: legacyReplay.order }, { status: 201 });
      }

      const scopedAssistedKey = buildScopedAssistedOrderIdempotencyKey({
        shopId: shop_id,
        actorUserId: sessionUser!.sub,
        rawIdempotencyKey,
        intentFingerprint: computeAssistedOrderIntentFingerprint(body),
      });
      const assistedReplay = await dbGetOrderByShopIdempotencyKey(
        shop_id,
        scopedAssistedKey.scopedKey,
        { keyLookupPrefix: scopedAssistedKey.keyLookupPrefix }
      );
      if (assistedReplay.payloadMismatch) {
        return NextResponse.json(
          {
            error:
              'Khóa gọi món này đã gắn với một nội dung đơn khác. Hãy kiểm tra đơn cũ trước khi tạo lần thử mới.',
            code: 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH',
          },
          { status: 409 }
        );
      }
      if (assistedReplay.order) {
        if (
          assistedReplay.order.shop_id !== shop_id ||
          assistedReplay.order.source !== 'counter_pos'
        ) {
          return NextResponse.json(
            {
              error: 'Không thể phát lại yêu cầu đơn hàng này.',
              code: 'IDEMPOTENCY_KEY_SOURCE_MISMATCH',
            },
            { status: 409 }
          );
        }
        return NextResponse.json(
          { order: assistedReplay.order },
          { status: 201 }
        );
      }
      resolvedIdempotencyKey = scopedAssistedKey.scopedKey;
    }

    if (body.expected_total !== undefined) {
      const expectedQuote = await quoteOrderPricing({
        shop_id, items, discount_amount, discount_code,
        apply_shop_promotions: Boolean(apply_shop_promotions) || Boolean(discount_code),
        canApplyManualDiscount: canApplyDiscount,
      });
      if (!Number.isFinite(Number(body.expected_total)) || Number(body.expected_total) !== expectedQuote.total_amount) {
        return NextResponse.json({ error: 'Giá hoặc ưu đãi đã thay đổi. Vui lòng kiểm tra lại tổng tiền.', code: 'PRICE_CHANGED', quote: expectedQuote }, { status: 409 });
      }
    }

    const order = await dbCreateOrder({
      shop_id,
      table_id: rawTableId,
      table_code: rawTableCode,
      table_label,
      table_qr_sig: resolvedTableQrSig,
      require_table_qr_sig: requireTableQrSig,
      session_id:
        source === 'counter_pos' && hasCreatePerm ? session_id : undefined,
      visitor_lang,
      customer_note,
      payment_method,
      payment_status,
      source,
      markCompletedImmediately,
      discount_amount,
      discount_code,
      apply_shop_promotions,
      canApplyDiscount,
      canCollectPayment,
      paid_by: canCollectPayment ? sessionUser?.sub : undefined,
      idempotency_key: resolvedIdempotencyKey,
      resolved_table_identity: resolvedGuestTable,
      require_guest_checkout_confirmation: source !== 'counter_pos',
      expected_total:
        typeof body.expected_total === 'number'
          ? body.expected_total
          : undefined,
      payment_idempotency_key,
      isStaffAuthorized: hasCreatePerm,
      items,
    });

    const isOrderReplay = !wasOrderNewlyCreated(order);

    if (!isOrderReplay) {
      await recordOrderAuditLog({
        shopId: shop_id,
        orderId: order.id,
        subjectType: 'order',
        actorId: sessionUser?.sub || 'customer_qr',
        actorRole: membership?.role || 'customer',
        action: 'create_order',
        after: {
          status: order.status,
          payment_status: order.payment_status,
          subtotal_amount: order.subtotal_amount,
          discount_amount: order.discount_amount,
          total_amount: order.total_amount,
          source: order.source,
        },
      });

      // Record analytics event for table order submission
      dbRecordAnalyticsEvent({
        shop_id,
        event_type: 'show_to_staff',
        visitor_lang,
      }).catch(() => {});
    }

    // Dispatch localized mobile push notifications to shop owner and active members with orders.view
    // after guest QR order creation. Provider/network errors never fail the created order.
    const isGuestQrOrder =
      source !== 'counter_pos' && order.source === 'qr_table';
    if (isGuestQrOrder) {
      await sendNewGuestOrderPushNotifications({
        order,
        isGuestOrder: true,
        isReplay: isOrderReplay,
      }).catch(() => {});
    }

    return NextResponse.json(
      {
        order:
          source === 'counter_pos'
            ? order
            : sanitizeGuestCreateOrderView(order),
      },
      { status: 201 }
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Không thể tạo đơn hàng';
    const code = extractOrderErrorCode(message);
    const status =
      code === 'SHOP_CLOSED' ||
      code === 'PRICE_CHANGED' ||
      code === 'CONCURRENT_ORDER_UPDATE' ||
      code === 'DUPLICATE_PAYMENT_IDEMPOTENCY_KEY' ||
      code === 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH' ||
      code === 'IDEMPOTENCY_KEY_SOURCE_MISMATCH'
        ? 409
        : code === 'ORDER_IDEMPOTENCY_LOOKUP_FAILED'
          ? 503
          : 400;
    return NextResponse.json(
      { error: message, ...(code ? { code } : {}) },
      { status }
    );
  }
}

export async function PATCH(req: Request) {
  try {
    const body = await req.json();
    const {
      orderId,
      order_id,
      trackingToken,
      tracking_token,
      status,
      workflow_step_id,
      workflowStepId,
      payment_method,
      payment_status,
      payment_idempotency_key,
      refund_reason,
      cancelled_reason,
      restock_items,
      table_id,
      tableId,
      table_code,
      tableCode,
      table_label,
      table_qr_sig,
      tableQrSig,
      sig,
      customer_note,
      items,
      discount_amount,
      apply_shop_promotions,
      expected_bill_version,
    } = body as {
      orderId?: string;
      order_id?: string;
      trackingToken?: string;
      tracking_token?: string;
      status?: OrderStatus;
      workflow_step_id?: string | null;
      workflowStepId?: string | null;
      payment_method?: PaymentMethod;
      payment_status?: OrderPaymentStatus;
      payment_idempotency_key?: string;
      refund_reason?: string;
      cancelled_reason?: string;
      restock_items?: boolean;
      table_id?: string | null;
      tableId?: string | null;
      table_code?: string | null;
      tableCode?: string | null;
      table_label?: string;
      table_qr_sig?: string | null;
      tableQrSig?: string | null;
      sig?: string | null;
      customer_note?: string;
      items?: OrderLineItem[];
      discount_amount?: number;
      apply_shop_promotions?: boolean;
      expected_bill_version?: number;
    };

    const resolvedWorkflowStepId =
      workflow_step_id !== undefined ? workflow_step_id : workflowStepId;

    const resolvedTableId = table_id !== undefined ? table_id : tableId;
    const resolvedTableCode = table_code !== undefined ? table_code : tableCode;
    const resolvedTableQrSig =
      table_qr_sig !== undefined
        ? table_qr_sig
        : tableQrSig !== undefined
          ? tableQrSig
          : sig !== undefined
            ? sig
            : req.headers.get('x-table-qr-sig') ?? undefined;

    const resolvedOrderId = orderId || order_id;
    if (!resolvedOrderId) {
      return NextResponse.json(
        { error: 'Thiếu mã đơn hàng (orderId / order_id)' },
        { status: 400 }
      );
    }

    const existingOrder = await dbGetOrderById(resolvedOrderId);
    if (!existingOrder) {
      return NextResponse.json(
        { error: 'Không tìm thấy đơn hàng' },
        { status: 404 }
      );
    }

    if (
      apply_shop_promotions !== undefined &&
      typeof apply_shop_promotions !== 'boolean'
    ) {
      return NextResponse.json(
        {
          error: 'Cờ áp dụng khuyến mãi không hợp lệ.',
          code: 'INVALID_PROMOTION_OPTION',
        },
        { status: 400 }
      );
    }

    const membershipAuth = await getRequestShopMembership(
      req,
      existingOrder.shop_id
    );
    if (membershipAuth.errorResponse) return membershipAuth.errorResponse;
    const { membership } = membershipAuth;

    const resolvedTrackingToken =
      trackingToken ||
      tracking_token ||
      req.headers.get('x-tracking-token') ||
      undefined;

    // Customer pre-acceptance self-edit/cancel flow via trackingToken (when not an authenticated shop member)
    if ((!membership || !membership.is_active) && resolvedTrackingToken) {
      if (
        !isValidTrackingTokenMatch(
          resolvedTrackingToken,
          existingOrder.tracking_token
        )
      ) {
        return NextResponse.json(
          {
            error: 'Mã theo dõi đơn hàng (trackingToken) không hợp lệ.',
            code: 'INVALID_TRACKING_TOKEN',
          },
          { status: 403 }
        );
      }

      const isExactGuestCancelIntent =
        status === 'cancelled' &&
        resolvedWorkflowStepId === undefined &&
        payment_method === undefined &&
        payment_status === undefined &&
        payment_idempotency_key === undefined &&
        refund_reason === undefined &&
        (body as { refundReason?: unknown }).refundReason === undefined &&
        cancelled_reason === undefined &&
        restock_items === undefined &&
        resolvedTableId === undefined &&
        resolvedTableCode === undefined &&
        table_label === undefined &&
        table_qr_sig === undefined &&
        tableQrSig === undefined &&
        sig === undefined &&
        customer_note === undefined &&
        items === undefined &&
        discount_amount === undefined &&
        apply_shop_promotions === undefined &&
        expected_bill_version === undefined &&
        (body as { expected_total?: unknown }).expected_total === undefined;

      if (isExactGuestCancelIntent && existingOrder.status === 'cancelled' && existingOrder.payment_status === 'unpaid') {
        return NextResponse.json({
          order: sanitizeCustomerOrderView(existingOrder),
        });
      }

      if (
        existingOrder.status !== 'new' ||
        existingOrder.payment_status !== 'unpaid'
      ) {
        return NextResponse.json(
          {
            error:
              'Đơn hàng đã được bếp tiếp nhận hoặc đã thanh toán, không thể tự chỉnh sửa. Vui lòng báo nhân viên.',
            code: 'ORDER_ALREADY_ACCEPTED',
          },
          { status: 409 }
        );
      }

      if (
        (status && status !== 'new' && status !== 'cancelled') ||
        resolvedWorkflowStepId !== undefined ||
        (payment_status && payment_status !== 'unpaid') ||
        (discount_amount !== undefined && Number(discount_amount) > 0)
      ) {
        return NextResponse.json(
          {
            error:
              'Khách hàng chỉ được phép cập nhật món hoặc hủy đơn khi quán chưa tiếp nhận.',
            code: 'CUSTOMER_ACTION_FORBIDDEN',
          },
          { status: 403 }
        );
      }

      if (
        Array.isArray(items) &&
        (typeof body.expected_total !== 'number' ||
          !Number.isFinite(body.expected_total))
      ) {
        return NextResponse.json(
          {
            error:
              'Tổng tiền đã thay đổi hoặc chưa được xác nhận. Vui lòng kiểm tra lại đơn hàng.',
            code: 'PRICE_CHANGED',
          },
          { status: 409 }
        );
      }

      let updatedByCustomer: Awaited<ReturnType<typeof dbUpdateOrderStatus>>;
      try {
        updatedByCustomer = await dbUpdateOrderStatus(resolvedOrderId, {
        status: status === 'cancelled' ? 'cancelled' : undefined,
        table_id: resolvedTableId,
        table_code: resolvedTableCode,
        table_label,
        table_qr_sig: resolvedTableQrSig,
        require_table_qr_sig: true,
        customer_note,
        items,
        canApplyDiscount: false,
        require_new_unpaid: true,
        expected_total: Array.isArray(items) ? body.expected_total : undefined,
        });
      } catch (error) {
        // Another worker may have committed this same cancellation after the
        // initial read. Only replay after a recognized conflict and a fresh,
        // authorized read of the cancelled, unpaid order; never repeat audit or stock writes.
        if (isExactGuestCancelIntent && error instanceof Error && /ORDER_ALREADY_PAID/.test(error.message)) {
          const currentOrder = await dbGetOrderById(resolvedOrderId);
          if (currentOrder?.status === 'cancelled' && currentOrder.payment_status === 'unpaid' &&
              isValidTrackingTokenMatch(resolvedTrackingToken, currentOrder.tracking_token)) {
            return NextResponse.json({ order: sanitizeCustomerOrderView(currentOrder) });
          }
        }
        throw error;
      }

      await recordOrderAuditLog({
        shopId: existingOrder.shop_id,
        orderId: existingOrder.id,
        subjectType: 'order',
        actorId: 'customer_tracking',
        actorRole: 'customer',
        action:
          status === 'cancelled'
            ? 'customer_cancel_order'
            : 'customer_edit_order',
        before: {
          status: existingOrder.status,
          total_amount: existingOrder.total_amount,
          bill_version: existingOrder.bill_version,
        },
        after: {
          status: updatedByCustomer.status,
          total_amount: updatedByCustomer.total_amount,
          bill_version: updatedByCustomer.bill_version,
        },
        reason:
          status === 'cancelled'
            ? updatedByCustomer.cancelled_reason ||
              updatedByCustomer.cancel_reason ||
              'Khách tự huỷ đơn trên web'
            : null,
      });

      return NextResponse.json({
        order: sanitizeCustomerOrderView(updatedByCustomer),
      });
    }

    // Authenticated shop member flow: determine required permissions from requested patch fields
    const requiredPerms = new Set<ShopPermission>();
    const isSettingRefundReason =
      typeof refund_reason === 'string' ||
      typeof (body as { refundReason?: unknown }).refundReason === 'string';

    const isMarkingPaid =
      payment_status === 'paid' && existingOrder.payment_status !== 'paid';
    const isRefunding =
      payment_status === 'refunded' ||
      (existingOrder.payment_status === 'paid' && status === 'cancelled');
    const isChangingDiscount =
      discount_amount !== undefined &&
      Number(discount_amount) !== getStoredManualDiscountAmount(existingOrder);
    const canApplyManualDiscount =
      hasShopPermission(membership, 'discount.apply') || !isChangingDiscount;
    const isEditingItems = Array.isArray(items);
    const isCancellingUnpaid =
      status === 'cancelled' && existingOrder.payment_status !== 'paid';

    if (payment_status !== undefined || payment_method !== undefined || payment_idempotency_key !== undefined) {
      requiredPerms.add(payment_status === 'refunded' ? 'payment.refund' : 'payment.collect');
    }
    if (isRefunding) requiredPerms.add('payment.refund');
    if (isSettingRefundReason) requiredPerms.add('payment.refund');
    if (isChangingDiscount || (Array.isArray(items) && items.some((line) =>
      line.discount_percent !== undefined || line.custom_unit_price != null
    ))) requiredPerms.add('discount.apply');
    if (
      isEditingItems ||
      resolvedTableId !== undefined ||
      resolvedTableCode !== undefined ||
      table_label !== undefined ||
      customer_note !== undefined
    ) {
      requiredPerms.add('orders.edit_items');
    }
    if (isCancellingUnpaid) requiredPerms.add('orders.cancel_unpaid');
    if (
      (status !== undefined &&
        status !== existingOrder.status &&
        status !== 'cancelled') ||
      (resolvedWorkflowStepId !== undefined && status !== 'cancelled')
    ) {
      requiredPerms.add('orders.fulfill');
    }
    if (requiredPerms.size === 0) requiredPerms.add('orders.fulfill');

    const auth = await requireShopPermission(
      req,
      existingOrder.shop_id,
      Array.from(requiredPerms)
    );
    if (auth.errorResponse) return auth.errorResponse;

    if (isEditingItems) {
      if (
        typeof expected_bill_version !== 'number' ||
        !Number.isFinite(expected_bill_version)
      ) {
        return NextResponse.json(
          {
            error:
              'Thiếu phiên bản đơn hàng. Vui lòng tải lại đơn trước khi chỉnh sửa.',
            code: 'ORDER_SNAPSHOT_REQUIRED',
          },
          { status: 409 }
        );
      }
    }

    if (status === 'cancelled' && existingOrder.payment_status === 'paid' && payment_status !== 'refunded') {
      return NextResponse.json({ error: 'Đơn đã thu tiền: hãy xác nhận hoàn tiền trước khi hủy.' }, { status: 409 });
    }

    const rawRefundReason =
      typeof refund_reason === 'string'
        ? refund_reason
        : typeof (body as { refundReason?: unknown }).refundReason === 'string'
          ? (body as { refundReason: string }).refundReason
          : undefined;
    const rawCancelledReason =
      typeof cancelled_reason === 'string'
        ? cancelled_reason
        : typeof (body as { cancel_reason?: unknown }).cancel_reason === 'string'
          ? (body as { cancel_reason: string }).cancel_reason
          : typeof (body as { cancelledReason?: unknown }).cancelledReason ===
              'string'
            ? (body as { cancelledReason: string }).cancelledReason
            : undefined;

    if (
      payment_status === 'refunded' &&
      existingOrder.payment_status !== 'refunded'
    ) {
      const trimmedRefundReason = rawRefundReason ? rawRefundReason.trim() : '';
      if (!trimmedRefundReason) {
        return NextResponse.json(
          {
            error: 'Vui lòng nhập lý do hoàn tiền.',
            code: 'REFUND_REASON_REQUIRED',
          },
          { status: 400 }
        );
      }
      if (trimmedRefundReason.length > 500) {
        return NextResponse.json(
          {
            error: 'Lý do hoàn tiền không được vượt quá 500 ký tự.',
            code: 'REASON_TOO_LONG',
          },
          { status: 400 }
        );
      }
    }

    if (status === 'cancelled' && existingOrder.status !== 'cancelled') {
      const trimmedCancelledReason = rawCancelledReason
        ? rawCancelledReason.trim()
        : '';
      if (trimmedCancelledReason.length > 500) {
        return NextResponse.json(
          {
            error: 'Lý do hủy đơn không được vượt quá 500 ký tự.',
            code: 'REASON_TOO_LONG',
          },
          { status: 400 }
        );
      }
    }

    if (status === 'completed' && payment_status === 'paid') {
      return NextResponse.json(
        {
          error:
            'Hoàn tất phục vụ không được tự xác nhận đã thanh toán. Hãy xử lý thanh toán riêng.',
          code: 'FULFILLMENT_CANNOT_COLLECT_PAYMENT',
        },
        { status: 400 }
      );
    }

    const {
      order: updated,
      previousOrder,
      changed,
    } = await dbUpdateOrderStatusWithOutcome(resolvedOrderId, {
      status,
      workflow_step_id: resolvedWorkflowStepId,
      payment_method,
      payment_status,
      payment_idempotency_key:
        payment_idempotency_key ||
        req.headers.get('x-idempotency-key') ||
        undefined,
      paid_by: isMarkingPaid ? auth.user.sub : undefined,
      refund_reason: rawRefundReason?.trim(),
      refunded_by: isRefunding ? auth.user.sub : undefined,
      cancelled_reason: rawCancelledReason?.trim(),
      restock_items,
      table_id: resolvedTableId,
      table_code: resolvedTableCode,
      table_label,
      customer_note,
      items,
      discount_amount,
      apply_shop_promotions,
      canApplyDiscount: canApplyManualDiscount,
      expected_total: body.expected_total,
      expected_bill_version,
    });

    // Skip the audit row for an idempotent no-op replay (including concurrent replays
    // serialized by the mutation lock where the locked pre-state already matched).
    if (changed) {
      await recordOrderAuditLog({
        shopId: previousOrder.shop_id,
        orderId: previousOrder.id,
        subjectType: 'order',
        actorId: auth.user.sub,
        actorRole: auth.membership.role,
        action: 'update_order',
        before: {
          status: previousOrder.status,
          workflow_step_id: previousOrder.workflow_step_id,
          payment_status: previousOrder.payment_status,
          refund_reason: previousOrder.refund_reason ?? null,
          subtotal_amount: previousOrder.subtotal_amount,
          discount_amount: previousOrder.discount_amount,
          total_amount: previousOrder.total_amount,
          bill_version: previousOrder.bill_version,
        },
        after: {
          status: updated.status,
          workflow_step_id: updated.workflow_step_id,
          payment_status: updated.payment_status,
          refund_reason: updated.refund_reason ?? null,
          subtotal_amount: updated.subtotal_amount,
          discount_amount: updated.discount_amount,
          total_amount: updated.total_amount,
          bill_version: updated.bill_version,
          waste_recorded: updated.waste_recorded,
          ...(updated.cancelled_reason
            ? { cancelled_reason: updated.cancelled_reason }
            : {}),
        },
        reason: updated.refund_reason || updated.cancelled_reason || null,
      });
    }

    return NextResponse.json({ order: updated });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : 'Không thể cập nhật trạng thái đơn';
    const statusCode = /PRICE_CHANGED|ORDER_ALREADY_PAID|CONCURRENT_|CUSTOMER_EDIT_LOCKED|AMBIGUOUS_WORKFLOW_TRANSITION/.test(message) ? 409 : message.startsWith('DB_COMMIT_FAILED') ? 503 : 400;
    const code = extractOrderErrorCode(message);
    return NextResponse.json({ error: message, ...(code ? { code } : {}) }, { status: statusCode });
  }
}
