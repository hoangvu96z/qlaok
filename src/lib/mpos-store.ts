import fs from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  computeAdminTodayOrderMetrics,
  getAsiaHoChiMinhDayBounds,
  type AdminTodayOrderMetrics,
  type AdminTodayOrderMetricsInput,
} from '@/lib/admin-overview-metrics';
import type {
  CatalogItem,
  OpeningHours,
  OrderLineItem,
  OrderPaymentStatus,
  OrderStatus,
  PaymentMethod,
  ShopOrder,
  ShopThemeConfig,
  SupportedLocale,
  TableBillSummary,
  TicketPrintType,
} from '@/types/qlaok';
import { getSupabaseDbClient } from './db';
import { hasBusinessStateChanged } from './audit-replay';
import { checkShopOpenStatus, DEFAULT_SHOP_TIMEZONE } from './i18n-helper';
import {
  calculateLineManualDiscountAmount,
  computeSharedOrderQuote,
  getItemFlashSalePrice,
  isFlashSaleActiveNow,
  isPromoBannerActiveNow,
  type SharedOrderQuoteResult,
} from './order-pricing';
import {
  getStoredManualDiscountAmount,
  getStoredPromoDiscountAmount,
} from './order-discounts';
import {
  resolveCompletedTerminalWorkflowStep,
  resolveOrderWorkflowMutation,
  resolveShopOrderWorkflowConfig,
} from './order-workflow';
import { SEED_ITEMS, SEED_SHOPS } from './seed-data';
import { dbGetShopTables, dbResolveOrderTableIdentity } from './shop-tables';
import { isSupabaseConfigured } from './supabase/client';
import { isTakeawayTableLabel, summarizeOrdersByTable } from './table-helpers';

export {
  computeSharedOrderQuote,
  getItemFlashSalePrice,
  isFlashSaleActiveNow,
  isPromoBannerActiveNow,
  summarizeOrdersByTable,
  type SharedOrderQuoteResult,
};

interface InventoryMeta {
  stock_quantity: number | null;
  sold_count: number;
}

interface MposStoreData {
  inventory: Record<string, InventoryMeta>;
  orders: ShopOrder[];
}

const DEFAULT_STORE_DIR = path.join(process.cwd(), '.local-db');
const DEFAULT_STORE_FILE = path.join(DEFAULT_STORE_DIR, 'mpos-store.json');

const IS_NODE_TEST_PROCESS =
  Boolean(process.env.NODE_TEST_CONTEXT) ||
  process.argv.includes('--test') ||
  process.execArgv.includes('--test') ||
  process.env.NODE_ENV === 'test';

const PROCESS_TEST_STORE_FILE = IS_NODE_TEST_PROCESS
  ? path.join(
      os.tmpdir(),
      `qlaok-mpos-test-${process.pid}-${Date.now()}`,
      'mpos-store.json'
    )
  : null;

let testStoreFileOverride: string | null = null;
let testDbClientOverride: SupabaseClient | null = null;
let testForceDbMode: boolean | null = null;
let testOpeningHoursEnforcement: boolean | null = null;

/**
 * Guest opening-hours enforcement is ON in every runtime except node:test processes
 * (where many fixtures create guest orders at arbitrary wall-clock times). Tests that
 * exercise SHOP_CLOSED opt in explicitly via this setter.
 */
export function setOpeningHoursEnforcementForTests(enabled: boolean | null) {
  testOpeningHoursEnforcement = enabled;
}

function isOpeningHoursEnforcementActive(): boolean {
  if (testOpeningHoursEnforcement !== null) return testOpeningHoursEnforcement;
  return !IS_NODE_TEST_PROCESS;
}

export function setMposStoreFileForTests(filePath: string | null) {
  testStoreFileOverride = filePath;
}

export function resetMposStoreForTests() {
  const targetFile = resolveStoreFilePath();
  const dir = path.dirname(targetFile);
  fs.mkdirSync(dir, { recursive: true });
  const initial = buildInitialSeedStore();
  fs.writeFileSync(targetFile, JSON.stringify(initial, null, 2), 'utf8');
}

export function dbSetOrderCodeForTests(
  orderId: string,
  orderCode: string
): ShopOrder | null {
  const store = readStore();
  const idx = store.orders.findIndex((o) => o.id === orderId);
  if (idx === -1) return null;
  store.orders[idx] = {
    ...store.orders[idx],
    order_code: orderCode.trim(),
  };
  writeStore(store);
  return normalizeOrderRecord(store.orders[idx]);
}

export function setMposDbClientForTests(
  client: unknown | null,
  forceDbMode?: boolean
) {
  testDbClientOverride = (client as SupabaseClient | null) ?? null;
  testForceDbMode =
    forceDbMode !== undefined ? forceDbMode : client !== null ? true : null;
}

export function isOrderDbConfigured(): boolean {
  if (testForceDbMode !== null) return testForceDbMode;
  if (testDbClientOverride !== null) return true;
  if (IS_NODE_TEST_PROCESS && process.env.QLAOK_ENABLE_TEST_SUPABASE !== '1') {
    return false;
  }
  return isSupabaseConfigured() || Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

function getActiveDbClient(): SupabaseClient {
  if (testDbClientOverride) return testDbClientOverride;
  return getSupabaseDbClient();
}

function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === 'production';
}

function resolveStoreFilePath(): string {
  if (testStoreFileOverride) return testStoreFileOverride;
  if (process.env.QLAOK_MPOS_STORE_FILE?.trim()) {
    return process.env.QLAOK_MPOS_STORE_FILE.trim();
  }
  if (PROCESS_TEST_STORE_FILE) return PROCESS_TEST_STORE_FILE;
  return DEFAULT_STORE_FILE;
}

function buildInitialSeedStore(): MposStoreData {
  const now = new Date();
  const hoursAgo = (h: number) =>
    new Date(now.getTime() - h * 3600 * 1000).toISOString();
  const daysAgo = (d: number, h = 2) =>
    new Date(now.getTime() - (d * 24 + h) * 3600 * 1000).toISOString();

  return {
    inventory: {
      // F&B Demo Stock & Sold Counts
      'item-fnb-1': { stock_quantity: 28, sold_count: 42 },
      'item-fnb-2': { stock_quantity: 18, sold_count: 31 },
      'item-fnb-3': { stock_quantity: 45, sold_count: 54 },
      'item-fnb-4': { stock_quantity: 4, sold_count: 26 }, // Low stock warning (<= 5)
      'item-fnb-5': { stock_quantity: 22, sold_count: 19 },
      // Service Demo Stock (null = unlimited service slots, or daily cap)
      'item-srv-1': { stock_quantity: null, sold_count: 24 },
      'item-srv-2': { stock_quantity: null, sold_count: 18 },
      'item-srv-3': { stock_quantity: 6, sold_count: 15 },
      // Retail Demo Stock
      'item-ret-1': { stock_quantity: 35, sold_count: 29 },
      'item-ret-2': { stock_quantity: 3, sold_count: 27 }, // Low stock warning (<= 5)
      'item-ret-3': { stock_quantity: 14, sold_count: 11 },
    },
    orders: [
      {
        id: 'ord-seed-101',
        order_code: 'ORD-101',
        shop_id: 'shop-fnb-001',
        table_label: 'Bàn 03',
        visitor_lang: 'ko',
        customer_note: 'Cho thêm chanh ớt riêng giúp mình',
        status: 'new',
        payment_method: 'vietqr',
        payment_status: 'unpaid',
        total_amount: 165000,
        source: 'qr_table',
        created_at: hoursAgo(0.15),
        updated_at: hoursAgo(0.15),
        items: [
          {
            item_id: 'item-fnb-1',
            name_vi: 'Phở Bò Tái Nạm Đặc Biệt',
            quantity: 2,
            unit_price: 65000,
            extra_price: 0,
            selected_choices: [],
            quick_tags: ['Ít hành'],
          },
          {
            item_id: 'item-fnb-3',
            name_vi: 'Cà Phê Sữa Đá Phin Truyền Thống',
            quantity: 1,
            unit_price: 35000,
            extra_price: 0,
            selected_choices: [],
            quick_tags: ['Ít đá'],
          },
        ],
      },
      {
        id: 'ord-seed-102',
        order_code: 'ORD-102',
        shop_id: 'shop-fnb-001',
        table_label: 'Bàn 01',
        visitor_lang: 'en',
        status: 'preparing',
        payment_method: 'cash',
        payment_status: 'unpaid',
        total_amount: 145000,
        source: 'qr_table',
        created_at: hoursAgo(0.4),
        updated_at: hoursAgo(0.3),
        items: [
          {
            item_id: 'item-fnb-2',
            name_vi: 'Bún Chả Hà Nội Nướng Than Hoa',
            quantity: 2,
            unit_price: 55000,
            extra_price: 0,
            selected_choices: [],
          },
          {
            item_id: 'item-fnb-3',
            name_vi: 'Cà Phê Sữa Đá Phin Truyền Thống',
            quantity: 1,
            unit_price: 35000,
            extra_price: 0,
            selected_choices: [],
          },
        ],
      },
      {
        id: 'ord-seed-103',
        order_code: 'ORD-103',
        shop_id: 'shop-fnb-001',
        table_label: 'Bàn 05',
        visitor_lang: 'ja',
        status: 'completed',
        payment_method: 'vietqr',
        payment_status: 'paid',
        total_amount: 215000,
        source: 'qr_table',
        created_at: hoursAgo(2),
        updated_at: hoursAgo(1.7),
        items: [
          {
            item_id: 'item-fnb-1',
            name_vi: 'Phở Bò Tái Nạm Đặc Biệt',
            quantity: 2,
            unit_price: 65000,
            extra_price: 20000,
            selected_choices: [],
          },
          {
            item_id: 'item-fnb-5',
            name_vi: 'Nem Rán Hà Nội Giòn Rụm (4 cuốn)',
            quantity: 1,
            unit_price: 45000,
            extra_price: 0,
            selected_choices: [],
          },
        ],
      },
      {
        id: 'ord-seed-104',
        order_code: 'ORD-104',
        shop_id: 'shop-fnb-001',
        table_label: 'Mang về (Quầy)',
        visitor_lang: 'vi',
        status: 'completed',
        payment_method: 'cash',
        payment_status: 'paid',
        total_amount: 195000,
        source: 'counter_pos',
        created_at: hoursAgo(3.5),
        updated_at: hoursAgo(3.4),
        items: [
          {
            item_id: 'item-fnb-1',
            name_vi: 'Phở Bò Tái Nạm Đặc Biệt',
            quantity: 3,
            unit_price: 65000,
            extra_price: 0,
            selected_choices: [],
          },
        ],
      },
      // Previous days completed orders for 7-day revenue chart
      {
        id: 'ord-seed-105',
        order_code: 'ORD-098',
        shop_id: 'shop-fnb-001',
        table_label: 'Bàn 02',
        visitor_lang: 'zh',
        status: 'completed',
        payment_method: 'vietqr',
        payment_status: 'paid',
        total_amount: 340000,
        source: 'qr_table',
        created_at: daysAgo(1),
        updated_at: daysAgo(1),
        items: [
          {
            item_id: 'item-fnb-1',
            name_vi: 'Phở Bò Tái Nạm Đặc Biệt',
            quantity: 4,
            unit_price: 65000,
            extra_price: 20000,
            selected_choices: [],
          },
        ],
      },
      {
        id: 'ord-seed-106',
        order_code: 'ORD-095',
        shop_id: 'shop-fnb-001',
        table_label: 'Bàn 06',
        visitor_lang: 'ko',
        status: 'completed',
        payment_method: 'cash',
        payment_status: 'paid',
        total_amount: 285000,
        source: 'qr_table',
        created_at: daysAgo(2),
        updated_at: daysAgo(2),
        items: [
          {
            item_id: 'item-fnb-2',
            name_vi: 'Bún Chả Hà Nội Nướng Than Hoa',
            quantity: 3,
            unit_price: 55000,
            extra_price: 0,
            selected_choices: [],
          },
          {
            item_id: 'item-fnb-4',
            name_vi: 'Bạc Xỉu Đá Sữa Dừa Non',
            quantity: 3,
            unit_price: 40000,
            extra_price: 0,
            selected_choices: [],
          },
        ],
      },
      {
        id: 'ord-seed-107',
        order_code: 'ORD-091',
        shop_id: 'shop-fnb-001',
        table_label: 'Bàn 04',
        visitor_lang: 'en',
        status: 'completed',
        payment_method: 'vietqr',
        payment_status: 'paid',
        total_amount: 420000,
        source: 'qr_table',
        created_at: daysAgo(3, 4),
        updated_at: daysAgo(3, 4),
        items: [
          {
            item_id: 'item-fnb-1',
            name_vi: 'Phở Bò Tái Nạm Đặc Biệt',
            quantity: 4,
            unit_price: 65000,
            extra_price: 0,
            selected_choices: [],
          },
          {
            item_id: 'item-fnb-3',
            name_vi: 'Cà Phê Sữa Đá Phin Truyền Thống',
            quantity: 4,
            unit_price: 40000,
            extra_price: 0,
            selected_choices: [],
          },
        ],
      },
      {
        id: 'ord-seed-108',
        order_code: 'ORD-088',
        shop_id: 'shop-fnb-001',
        table_label: 'Bàn 08',
        visitor_lang: 'vi',
        status: 'completed',
        payment_method: 'cash',
        payment_status: 'paid',
        total_amount: 310000,
        source: 'counter_pos',
        created_at: daysAgo(4, 6),
        updated_at: daysAgo(4, 6),
        items: [
          {
            item_id: 'item-fnb-2',
            name_vi: 'Bún Chả Hà Nội Nướng Than Hoa',
            quantity: 4,
            unit_price: 55000,
            extra_price: 0,
            selected_choices: [],
          },
          {
            item_id: 'item-fnb-5',
            name_vi: 'Nem Rán Hà Nội Giòn Rụm (4 cuốn)',
            quantity: 2,
            unit_price: 45000,
            extra_price: 0,
            selected_choices: [],
          },
        ],
      },
      {
        id: 'ord-seed-109',
        order_code: 'ORD-084',
        shop_id: 'shop-fnb-001',
        table_label: 'Bàn 02',
        visitor_lang: 'ko',
        status: 'completed',
        payment_method: 'vietqr',
        payment_status: 'paid',
        total_amount: 495000,
        source: 'qr_table',
        created_at: daysAgo(5, 1),
        updated_at: daysAgo(5, 1),
        items: [
          {
            item_id: 'item-fnb-1',
            name_vi: 'Phở Bò Tái Nạm Đặc Biệt',
            quantity: 5,
            unit_price: 65000,
            extra_price: 0,
            selected_choices: [],
          },
          {
            item_id: 'item-fnb-4',
            name_vi: 'Bạc Xỉu Đá Sữa Dừa Non',
            quantity: 5,
            unit_price: 34000,
            extra_price: 0,
            selected_choices: [],
          },
        ],
      },
      {
        id: 'ord-seed-110',
        order_code: 'ORD-079',
        shop_id: 'shop-fnb-001',
        table_label: 'Bàn 07',
        visitor_lang: 'ja',
        status: 'completed',
        payment_method: 'vietqr',
        payment_status: 'paid',
        total_amount: 365000,
        source: 'qr_table',
        created_at: daysAgo(6, 3),
        updated_at: daysAgo(6, 3),
        items: [
          {
            item_id: 'item-fnb-1',
            name_vi: 'Phở Bò Tái Nạm Đặc Biệt',
            quantity: 3,
            unit_price: 65000,
            extra_price: 0,
            selected_choices: [],
          },
          {
            item_id: 'item-fnb-2',
            name_vi: 'Bún Chả Hà Nội Nướng Than Hoa',
            quantity: 2,
            unit_price: 55000,
            extra_price: 30000,
            selected_choices: [],
          },
        ],
      },
      // Service shop sample order
      {
        id: 'ord-seed-201',
        order_code: 'ORD-201',
        shop_id: 'shop-service-002',
        table_label: 'Ghế Spa 02',
        visitor_lang: 'ko',
        status: 'new',
        payment_method: 'vietqr',
        payment_status: 'unpaid',
        total_amount: 430000,
        source: 'qr_table',
        created_at: hoursAgo(0.2),
        updated_at: hoursAgo(0.2),
        items: [
          {
            item_id: 'item-srv-1',
            name_vi: 'Gội Đầu Dưỡng Sinh Thảo Dược Hoàng Cung',
            quantity: 1,
            unit_price: 180000,
            extra_price: 0,
            selected_choices: [],
          },
          {
            item_id: 'item-srv-2',
            name_vi: 'Massage Tinh Dầu Đá Nóng Toàn Thân',
            quantity: 1,
            unit_price: 250000,
            extra_price: 0,
            selected_choices: [],
          },
        ],
      },
      // Retail shop sample order
      {
        id: 'ord-seed-301',
        order_code: 'ORD-301',
        shop_id: 'shop-retail-003',
        table_label: 'Quầy Đóng Gói 01',
        visitor_lang: 'zh',
        status: 'completed',
        payment_method: 'vietqr',
        payment_status: 'paid',
        total_amount: 335000,
        source: 'qr_table',
        created_at: hoursAgo(1.2),
        updated_at: hoursAgo(1.0),
        items: [
          {
            item_id: 'item-ret-1',
            name_vi: 'Cà Phê Rang Mộc Cầu Đất (Túi 500g)',
            quantity: 1,
            unit_price: 165000,
            extra_price: 0,
            selected_choices: [],
          },
          {
            item_id: 'item-ret-2',
            name_vi: 'Bánh Dừa Nướng Quảng Nam Đặc Biệt',
            quantity: 2,
            unit_price: 85000,
            extra_price: 0,
            selected_choices: [],
          },
        ],
      },
    ],
  };
}

function readStore(): MposStoreData {
  const STORE_FILE = resolveStoreFilePath();
  const STORE_DIR = path.dirname(STORE_FILE);
  try {
    if (!fs.existsSync(STORE_FILE)) {
      fs.mkdirSync(STORE_DIR, { recursive: true });
      const initial = buildInitialSeedStore();
      fs.writeFileSync(STORE_FILE, JSON.stringify(initial, null, 2), 'utf8');
      return initial;
    }
    const raw = fs.readFileSync(STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as MposStoreData;
    return {
      inventory: parsed.inventory || {},
      orders: Array.isArray(parsed.orders) ? parsed.orders : [],
    };
  } catch {
    return buildInitialSeedStore();
  }
}

function writeStore(data: MposStoreData) {
  const STORE_FILE = resolveStoreFilePath();
  const STORE_DIR = path.dirname(STORE_FILE);
  try {
    fs.mkdirSync(STORE_DIR, { recursive: true });
    fs.writeFileSync(STORE_FILE, JSON.stringify(data, null, 2), 'utf8');
  } catch (err) {
    throw new Error('MPOS_STORE_WRITE_FAILED', { cause: err });
  }
}

export function enrichItemsWithInventory(items: CatalogItem[]): CatalogItem[] {
  if (isOrderDbConfigured()) return items;
  const store = readStore();
  return items.map((item) => {
    const meta = store.inventory[item.id];
    const stockQty =
      meta !== undefined
        ? meta.stock_quantity
        : item.stock_quantity !== undefined
          ? item.stock_quantity
          : null;
    const soldCount =
      meta !== undefined
        ? meta.sold_count
        : item.sold_count !== undefined
          ? item.sold_count
          : 0;

    return {
      ...item,
      stock_quantity: stockQty,
      sold_count: soldCount,
      is_available: stockQty === 0 ? false : item.is_available,
    };
  });
}

export async function setItemStockMetadata(
  itemId: string,
  stockQuantity: number | null | undefined,
  soldCount?: number
) {
  if (isOrderDbConfigured()) {
    const patch: Record<string, unknown> = {};
    if (stockQuantity !== undefined) {
      if (stockQuantity !== null && (!Number.isInteger(stockQuantity) || stockQuantity < 0)) throw new Error('INVALID_STOCK');
      patch.stock_quantity = stockQuantity;
      if (stockQuantity !== null) patch.is_available = stockQuantity > 0;
    }
    if (soldCount !== undefined) patch.sold_count = soldCount;
    const { error } = await getActiveDbClient().from('items').update(patch).eq('id', itemId);
    if (error) throw new Error(error.message);
    return;
  }
  const store = readStore();
  const prev = store.inventory[itemId] || { stock_quantity: null, sold_count: 0 };
  const nextStock =
    stockQuantity === undefined
      ? prev.stock_quantity
      : stockQuantity === null || Number.isNaN(Number(stockQuantity))
        ? null
        : Math.max(0, Math.floor(Number(stockQuantity)));

  store.inventory[itemId] = {
    stock_quantity: nextStock,
    sold_count: soldCount !== undefined ? soldCount : prev.sold_count,
  };
  writeStore(store);

  // Sync availability & stock columns (if 002 migration is applied) to Supabase items table
  try {
    const sb = getActiveDbClient();
    await sb
      .from('items')
      .update({
        stock_quantity: nextStock,
        sold_count: soldCount !== undefined ? soldCount : prev.sold_count,
        ...(nextStock === 0
          ? { is_available: false }
          : nextStock !== null && nextStock > 0 && prev.stock_quantity === 0
            ? { is_available: true }
            : {}),
      })
      .eq('id', itemId);

    if (nextStock === 0) {
      await sb.from('items').update({ is_available: false }).eq('id', itemId);
    } else if (nextStock !== null && nextStock > 0 && prev.stock_quantity === 0) {
      await sb.from('items').update({ is_available: true }).eq('id', itemId);
    }
  } catch {
    // ignore if offline or 002 migration not yet run
  }
}

export function syncLocalItemStockOnly(
  itemId: string,
  stockQuantity: number | null,
  fallbackSoldCount?: number
) {
  if (isOrderDbConfigured()) return;
  const store = readStore();
  const prev = store.inventory[itemId];
  const normalizedFallbackSold =
    typeof fallbackSoldCount === 'number' &&
    Number.isFinite(fallbackSoldCount) &&
    fallbackSoldCount >= 0
      ? Math.floor(fallbackSoldCount)
      : 0;
  store.inventory[itemId] = {
    stock_quantity: stockQuantity,
    sold_count:
      prev !== undefined
        ? Math.max(prev.sold_count, normalizedFallbackSold)
        : normalizedFallbackSold,
  };
  writeStore(store);
}

const VN_OFFSET_MS = 7 * 3600 * 1000;

export function getVietnamDateKey(
  dateInput: Date | string | number = new Date()
): string {
  const ts = new Date(dateInput).getTime();
  if (Number.isNaN(ts)) {
    return new Date(Date.now() + VN_OFFSET_MS).toISOString().slice(0, 10);
  }
  return new Date(ts + VN_OFFSET_MS).toISOString().slice(0, 10);
}

export function getVietnamHour(dateInput: Date | string | number): number {
  const ts = new Date(dateInput).getTime();
  if (Number.isNaN(ts)) return 12;
  return new Date(ts + VN_OFFSET_MS).getUTCHours();
}

// In-process async mutex queue to serialize order creation & inventory updates (prevents concurrent race conditions)
let orderInventoryMutexQueue: Promise<unknown> = Promise.resolve();

export function withOrderInventoryLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = orderInventoryMutexQueue.then(fn, fn);
  orderInventoryMutexQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

const VALID_ORDER_STATUSES = new Set<OrderStatus>([
  'new',
  'preparing',
  'completed',
  'cancelled',
]);

const VALID_PAYMENT_STATUSES = new Set<OrderPaymentStatus>([
  'unpaid',
  'paid',
  'refunded',
]);

export function normalizeOrderRecord(raw: Partial<ShopOrder>): ShopOrder {
  const items: OrderLineItem[] = Array.isArray(raw.items)
    ? raw.items.map((line) => ({
        ...line,
        quantity: Math.max(1, Number(line?.quantity || 1)),
        unit_price: Number(line?.unit_price || 0),
        original_unit_price:
          line?.original_unit_price !== undefined
            ? Number(line.original_unit_price)
            : Number(line?.unit_price || 0),
        extra_price: Number(line?.extra_price || 0),
        discount_percent:
          line?.discount_percent !== undefined
            ? Number(line.discount_percent)
            : undefined,
        custom_unit_price:
          line?.custom_unit_price !== undefined &&
          line?.custom_unit_price !== null
            ? Number(line.custom_unit_price)
            : null,
        selected_choices: Array.isArray(line?.selected_choices)
          ? line.selected_choices
          : [],
        quick_tags: Array.isArray(line?.quick_tags) ? line.quick_tags : [],
      }))
    : [];

  const computedSubtotal = items.reduce(
    (sum, l) => sum + (l.unit_price + (l.extra_price || 0)) * l.quantity,
    0
  );
  const subtotalAmount =
    raw.subtotal_amount !== undefined && !Number.isNaN(Number(raw.subtotal_amount))
      ? Number(raw.subtotal_amount)
      : computedSubtotal;
  const discountAmount =
    raw.discount_amount !== undefined && !Number.isNaN(Number(raw.discount_amount))
      ? Math.max(0, Number(raw.discount_amount))
      : 0;
  const rawTotal = Number(raw.total_amount);
  const fallbackTotal = Math.max(0, subtotalAmount - discountAmount);

  const paymentStatus: OrderPaymentStatus = VALID_PAYMENT_STATUSES.has(
    raw.payment_status as OrderPaymentStatus
  )
    ? (raw.payment_status as OrderPaymentStatus)
    : 'unpaid';

  return {
    id: String(raw.id || `ord-${Date.now()}`),
    order_code: String(raw.order_code || 'ORD-000'),
    shop_id: String(raw.shop_id || 'shop-fnb-001'),
    table_id:
      raw.table_id !== undefined &&
      raw.table_id !== null &&
      String(raw.table_id).trim() !== ''
        ? String(raw.table_id).trim()
        : null,
    table_label: String(raw.table_label || 'Tại quầy'),
    session_id: raw.session_id || undefined,
    bill_version:
      raw.bill_version !== undefined && Number(raw.bill_version) >= 1
        ? Math.floor(Number(raw.bill_version))
        : 1,
    visitor_lang: (raw.visitor_lang as SupportedLocale) || 'vi',
    customer_note: raw.customer_note || '',
    status: (raw.status as OrderStatus) || 'new',
    workflow_step_id:
      raw.workflow_step_id !== undefined &&
      raw.workflow_step_id !== null &&
      String(raw.workflow_step_id).trim() !== ''
        ? String(raw.workflow_step_id).trim()
        : null,
    payment_method: (raw.payment_method as PaymentMethod) || 'cash',
    payment_status: paymentStatus,
    subtotal_amount: subtotalAmount,
    discount_amount: discountAmount,
    promo_discount_amount:
      raw.promo_discount_amount !== undefined
        ? Number(raw.promo_discount_amount)
        : undefined,
    manual_discount_amount:
      raw.manual_discount_amount !== undefined
        ? Number(raw.manual_discount_amount)
        : undefined,
    discount_code: raw.discount_code || undefined,
    total_amount: !Number.isNaN(rawTotal) ? rawTotal : fallbackTotal,
    items,
    source: raw.source === 'counter_pos' ? 'counter_pos' : 'qr_table',
    tracking_token: raw.tracking_token,
    idempotency_key: raw.idempotency_key,
    payment_idempotency_key: raw.payment_idempotency_key,
    paid_at: raw.paid_at,
    paid_by: raw.paid_by,
    refunded_at: raw.refunded_at,
    refund_reason: raw.refund_reason,
    refunded_by: raw.refunded_by,
    cancelled_reason: raw.cancelled_reason,
    waste_recorded: raw.waste_recorded,
    print_count:
      raw.print_count !== undefined
        ? Number(raw.print_count)
        : Number(raw.kitchen_printed_count || 0) +
          Number(raw.provisional_printed_count || 0) +
          Number(raw.receipt_printed_count || 0) +
          Number(raw.label_printed_count || 0),
    kitchen_printed_count:
      raw.kitchen_printed_count !== undefined
        ? Number(raw.kitchen_printed_count)
        : 0,
    provisional_printed_count:
      raw.provisional_printed_count !== undefined
        ? Number(raw.provisional_printed_count)
        : 0,
    receipt_printed_count:
      raw.receipt_printed_count !== undefined
        ? Number(raw.receipt_printed_count)
        : 0,
    label_printed_count:
      raw.label_printed_count !== undefined && raw.label_printed_count !== null
        ? Math.max(0, Number(raw.label_printed_count || 0))
        : 0,
    last_printed_at: raw.last_printed_at,
    created_at: raw.created_at || new Date().toISOString(),
    updated_at: raw.updated_at || raw.created_at || new Date().toISOString(),
  };
}

async function upsertOrderToSupabaseSafe(_order: ShopOrder): Promise<void> {
  if (isOrderDbConfigured()) throw new Error('DB_COMMIT_REQUIRED: Phải ghi đơn hàng qua transaction.');
}

async function orderRpc(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await getActiveDbClient().rpc(name, args);
  if (error) throw new Error(`DB_COMMIT_FAILED: ${error.message}`);
  if (!data) throw new Error('DB_COMMIT_FAILED: Máy chủ không xác nhận ghi đơn hàng.');
  return data;
}

function isOrderCodeUniqueViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error || '');
  return (
    /order_code/i.test(message) &&
    /(23505|duplicate key|unique constraint)/i.test(message)
  );
}

function isGuestOrderIdempotencyUniqueViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error || '');
  return (
    /idx_orders_shop_idempotency/i.test(message) &&
    /(23505|duplicate key|unique constraint)/i.test(message)
  );
}

function isPosIdempotencyPrefixUniqueViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error || '');
  return (
    /idx_orders_shop_posv1_idempotency_prefix/i.test(message) &&
    /(23505|duplicate key|unique constraint)/i.test(message)
  );
}

function isAssistedOrderIdempotencyUniqueViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error || '');
  return (
    /(?:idx_orders_shop_assistv1_idempotency_prefix|idx_orders_shop_idempotency)/i.test(
      message
    ) && /(23505|duplicate key|unique constraint)/i.test(message)
  );
}

function orderStockDemand(order: ShopOrder): Map<string, number> {
  const demand = new Map<string, number>();
  if (order.status === 'cancelled' && !order.waste_recorded) return demand;
  for (const line of order.items) demand.set(line.item_id, (demand.get(line.item_id) || 0) + line.quantity);
  return demand;
}

function orderInventoryDelta(before: ShopOrder, after: ShopOrder) {
  const oldDemand = orderStockDemand(before), nextDemand = orderStockDemand(after);
  return Array.from(new Set([...oldDemand.keys(), ...nextDemand.keys()])).map((item_id) => ({
    item_id, delta: (nextDemand.get(item_id) || 0) - (oldDemand.get(item_id) || 0),
  })).filter((entry) => entry.delta !== 0);
}

function assertPaymentTransition(existing: ShopOrder, nextStatus: OrderStatus, nextPayment: OrderPaymentStatus) {
  if (!VALID_PAYMENT_STATUSES.has(nextPayment)) throw new Error('INVALID_PAYMENT_STATUS');
  if ((existing.payment_status === 'paid' && nextPayment === 'unpaid') ||
      (existing.payment_status === 'refunded' && nextPayment !== 'refunded') ||
      (existing.payment_status === 'unpaid' && nextPayment === 'refunded') ||
      (nextPayment === 'paid' && existing.payment_status !== 'paid' && (existing.status === 'cancelled' || nextStatus === 'cancelled'))) {
    throw new Error('INVALID_PAYMENT_TRANSITION: Không thể đổi trạng thái thanh toán này.');
  }
}

/**
 * Validates each order line item:
 * 1) Strict positive integer quantity (1..999)
 * 2) Verifies item belongs to `shopId` and is available, except quantities already reserved by the order being edited
 * 3) Computes `unit_price` and `extra_price` strictly from server catalog (ignoring client price fields)
 * 4) Validates `selected_choices` against `dbItem.options_json`
 */
function validateAndPriceOrderLines(
  rawLines: OrderLineItem[],
  shopId: string,
  itemMap: Map<string, CatalogItem>,
  options?: {
    preserveStaffLineDiscountMeta?: boolean;
    allowUnavailableItemQuantities?: ReadonlyMap<string, number>;
  }
): OrderLineItem[] {
  if (!Array.isArray(rawLines) || rawLines.length === 0) {
    throw new Error('EMPTY_ORDER_ITEMS: Đơn hàng phải có ít nhất 1 món/dịch vụ.');
  }
  if (rawLines.length > 100) {
    throw new Error('TOO_MANY_LINES: Đơn hàng không được vượt quá 100 dòng món.');
  }

  const submittedQuantitiesByItem = new Map<string, number>();
  for (const line of rawLines) {
    if (!line || typeof line.item_id !== 'string') continue;
    const quantity = Number(line.quantity);
    if (Number.isInteger(quantity) && quantity > 0) {
      submittedQuantitiesByItem.set(
        line.item_id,
        (submittedQuantitiesByItem.get(line.item_id) || 0) + quantity
      );
    }
  }

  const catalogLoaded = itemMap.size > 0;

  return rawLines.map((line) => {
    if (!line || typeof line.item_id !== 'string' || !line.item_id.trim()) {
      throw new Error('INVALID_ITEM_ID: Thiếu mã món ăn/dịch vụ (item_id).');
    }

    const rawQty = Number(line.quantity);
    if (
      typeof line.quantity !== 'number' ||
      !Number.isFinite(rawQty) ||
      !Number.isInteger(rawQty) ||
      rawQty < 1 ||
      rawQty > 999
    ) {
      throw new Error(
        `INVALID_QUANTITY: Số lượng món "${line.name_vi || line.item_id}" phải là số nguyên dương từ 1 đến 999.`
      );
    }

    const dbItem = itemMap.get(line.item_id);
    const isSyntheticUnitTestItem =
      (line.item_id.startsWith('item-unit-test-') ||
        line.item_id.startsWith('unit-test-item-')) &&
      !dbItem;

    if ((catalogLoaded || isOrderDbConfigured() || isProductionRuntime()) &&
        !(isSyntheticTestBypass(isSyntheticUnitTestItem) && !isOrderDbConfigured() && !isProductionRuntime())) {
      if (!dbItem || (dbItem.shop_id && dbItem.shop_id !== shopId)) {
        throw new Error(
          `ITEM_NOT_IN_SHOP: Món "${line.name_vi || line.item_id}" không tồn tại hoặc không thuộc cửa hàng này.`
        );
      }
    }

    if (dbItem && dbItem.shop_id && dbItem.shop_id !== shopId) {
      throw new Error(
        `ITEM_NOT_IN_SHOP: Món "${line.name_vi || line.item_id}" không thuộc cửa hàng "${shopId}".`
      );
    }

    if (dbItem && dbItem.is_available === false) {
      const requestedQuantity =
        submittedQuantitiesByItem.get(line.item_id) || 0;
      const alreadyReservedQuantity =
        options?.allowUnavailableItemQuantities?.get(line.item_id) || 0;
      if (requestedQuantity > alreadyReservedQuantity) {
        throw new Error(
          `ITEM_UNAVAILABLE: Món "${dbItem.name_i18n?.vi || line.name_vi}" hiện đã tạm hết hàng.`
        );
      }
    }

    // Server-authoritative unit price from catalog when catalog item exists
    const authoritativeUnitPrice = dbItem
      ? Math.max(0, Number(dbItem.price || 0))
      : Math.max(0, Number(line.unit_price || 0));

    const submittedChoices = Array.isArray(line.selected_choices)
      ? line.selected_choices
      : [];

    let authoritativeExtraPrice = 0;
    const verifiedChoices: OrderLineItem['selected_choices'] = [];

    if (dbItem) {
      const optionGroups = Array.isArray(dbItem.options_json)
        ? dbItem.options_json
        : [];
      type OptionEntry = {
        choice: {
          id: string;
          group_id: string;
          label_vi: string;
          label_i18n: { vi: string };
          extra_price: number;
        };
        groupId: string;
        required: boolean;
      };
      const byGroupAndId = new Map<string, OptionEntry>();
      const byGroupAndLabel = new Map<string, OptionEntry>();
      const byIdList = new Map<string, OptionEntry[]>();
      const byLabelList = new Map<string, OptionEntry[]>();

      const pushToListMap = (
        map: Map<string, OptionEntry[]>,
        key: string,
        entry: OptionEntry
      ) => {
        const list = map.get(key);
        if (list) list.push(entry);
        else map.set(key, [entry]);
      };

      for (const grp of optionGroups) {
        const grpId = String(grp?.id || '');
        const grpIdLower = grpId.toLowerCase();
        for (const ch of grp?.choices || []) {
          const chId = String(ch.id || '').trim();
          const labelVi = String(ch.label_vi || ch.label_i18n?.vi || '').trim();
          const option: OptionEntry = {
            choice: {
              id: chId || labelVi,
              group_id: grpId,
              label_vi: labelVi,
              label_i18n: ch.label_i18n || { vi: labelVi },
              extra_price: Math.max(0, Number(ch.extra_price || 0)),
            },
            groupId: grpId,
            required: Boolean(grp?.required),
          };
          if (chId) {
            byGroupAndId.set(`${grpIdLower}\u0000${chId.toLowerCase()}`, option);
            pushToListMap(byIdList, chId.toLowerCase(), option);
          }
          if (labelVi) {
            byGroupAndLabel.set(`${grpIdLower}\u0000${labelVi.toLowerCase()}`, option);
            pushToListMap(byLabelList, labelVi.toLowerCase(), option);
          }
        }
      }

      const selectedChoiceKeys = new Set<string>();
      const selectedCountByGroup = new Map<string, number>();
      for (const rawChoice of submittedChoices as Array<
        (typeof submittedChoices)[number] | string
      >) {
        const rawGroupId =
          typeof rawChoice === 'object' && rawChoice !== null
            ? String(rawChoice.group_id || '')
                .trim()
                .toLowerCase()
            : '';
        const rawId =
          typeof rawChoice === 'string'
            ? rawChoice.trim().toLowerCase()
            : String(rawChoice?.id || '')
                .trim()
                .toLowerCase();
        const rawLabel =
          typeof rawChoice === 'object' && rawChoice !== null
            ? String(rawChoice.label_vi || rawChoice.label_i18n?.vi || '')
                .trim()
                .toLowerCase()
            : '';
        const keyCandidate = rawId || rawLabel;

        if (!keyCandidate) {
          throw new Error(
            `INVALID_OPTION: Tùy chọn rỗng không hợp lệ cho món "${dbItem.name_i18n?.vi || line.name_vi}".`
          );
        }

        let matched: OptionEntry | undefined;
        if (rawGroupId) {
          matched =
            (rawId ? byGroupAndId.get(`${rawGroupId}\u0000${rawId}`) : undefined) ||
            (rawLabel
              ? byGroupAndLabel.get(`${rawGroupId}\u0000${rawLabel}`)
              : undefined);
        } else {
          let candidates: OptionEntry[] = [];
          if (rawId && rawLabel) {
            const byId = byIdList.get(rawId) || [];
            const exactLabelMatches = byId.filter(
              (entry) => entry.choice.label_vi.toLowerCase() === rawLabel
            );
            candidates =
              exactLabelMatches.length > 0 ? exactLabelMatches : byId;
            if (candidates.length === 0) {
              candidates = byLabelList.get(rawLabel) || [];
            }
          } else if (rawId) {
            candidates = byIdList.get(rawId) || [];
            if (candidates.length === 0) {
              candidates = byLabelList.get(rawId) || [];
            }
          } else if (rawLabel) {
            candidates = byLabelList.get(rawLabel) || [];
          }

          if (candidates.length > 0) {
            matched =
              candidates.find((entry) => {
                const candidateChoiceKey = `${entry.groupId}\u0000${entry.choice.id.toLowerCase()}`;
                if (selectedChoiceKeys.has(candidateChoiceKey)) return false;
                if (
                  entry.required &&
                  (selectedCountByGroup.get(entry.groupId) || 0) >= 1
                ) {
                  return false;
                }
                return true;
              }) || candidates[0];
          }
        }

        if (!matched) {
          throw new Error(
            `INVALID_OPTION: Tùy chọn "${keyCandidate}" không tồn tại trong cấu hình món "${dbItem.name_i18n?.vi || line.name_vi}".`
          );
        }

        const choiceKey = `${matched.groupId}\u0000${matched.choice.id.toLowerCase()}`;
        if (selectedChoiceKeys.has(choiceKey)) {
          throw new Error(
            `DUPLICATE_OPTION: Không thể chọn lặp lại tùy chọn "${matched.choice.label_vi}" cho món "${dbItem.name_i18n?.vi || line.name_vi}".`
          );
        }
        selectedChoiceKeys.add(choiceKey);

        const selectedCount = (selectedCountByGroup.get(matched.groupId) || 0) + 1;
        if (matched.required && selectedCount > 1) {
          throw new Error(
            `MULTIPLE_OPTIONS: Chỉ được chọn một tùy chọn trong nhóm bắt buộc của món "${dbItem.name_i18n?.vi || line.name_vi}".`
          );
        }
        selectedCountByGroup.set(matched.groupId, selectedCount);

        authoritativeExtraPrice += matched.choice.extra_price;
        verifiedChoices.push(matched.choice);
      }

      for (const group of optionGroups) {
        const groupId = String(group?.id || '');
        if (
          group?.required &&
          Array.isArray(group.choices) &&
          group.choices.length > 0 &&
          !selectedCountByGroup.get(groupId)
        ) {
          throw new Error(
            `REQUIRED_OPTION: Vui lòng chọn một tùy chọn bắt buộc cho món "${dbItem.name_i18n?.vi || line.name_vi}".`
          );
        }
      }
    } else {
      // Synthetic unit test fallback when dbItem is not in DB
      authoritativeExtraPrice = Math.max(0, Number(line.extra_price || 0));
    }

    const allowDiscountMeta = Boolean(options?.preserveStaffLineDiscountMeta);

    return {
      ...line,
      name_vi: dbItem?.name_i18n?.vi || line.name_vi || 'Món',
      name_i18n: dbItem?.name_i18n || line.name_i18n,
      quantity: rawQty,
      unit_price: authoritativeUnitPrice,
      original_unit_price: authoritativeUnitPrice,
      extra_price: authoritativeExtraPrice,
      discount_percent:
        allowDiscountMeta && line.discount_percent !== undefined
          ? Math.min(100, Math.max(0, Number(line.discount_percent || 0)))
          : undefined,
      custom_unit_price:
        allowDiscountMeta &&
        line.custom_unit_price !== undefined &&
        line.custom_unit_price !== null
          ? Math.max(0, Math.round(Number(line.custom_unit_price)))
          : null,
      selected_choices: dbItem ? verifiedChoices : submittedChoices,
      quick_tags: Array.isArray(line.quick_tags) ? line.quick_tags : [],
    };
  });
}

function orderLineDiscountIdentity(line: OrderLineItem): string | null {
  if (!line.item_id || !Number.isFinite(Number(line.quantity))) return null;
  const baseUnitPrice = Number(line.original_unit_price ?? line.unit_price);
  if (!Number.isFinite(baseUnitPrice)) return null;

  const choices = (Array.isArray(line.selected_choices) ? line.selected_choices : [])
    .map((rawChoice) => {
      const choice = rawChoice as unknown;
      if (typeof choice === 'string') return choice.trim().toLowerCase();
      if (!choice || typeof choice !== 'object') return '';
      const record = choice as {
        id?: unknown;
        label_vi?: unknown;
        label_i18n?: { vi?: unknown };
      };
      return String(record.id || record.label_i18n?.vi || record.label_vi || '')
        .trim()
        .toLowerCase();
    })
    .sort();

  return JSON.stringify([
    line.item_id,
    Number(line.quantity),
    baseUnitPrice,
    choices,
    String(line.custom_note || '').trim(),
  ]);
}

function preserveUnchangedOrderLineDiscounts(
  existingLines: readonly OrderLineItem[],
  validatedLines: OrderLineItem[]
): OrderLineItem[] {
  const existingByIdentity = new Map<string, OrderLineItem[]>();
  const submittedCountByIdentity = new Map<string, number>();
  for (const line of existingLines) {
    const identity = orderLineDiscountIdentity(line);
    if (!identity) continue;
    const matches = existingByIdentity.get(identity) || [];
    matches.push(line);
    existingByIdentity.set(identity, matches);
  }
  for (const line of validatedLines) {
    const identity = orderLineDiscountIdentity(line);
    if (identity) {
      submittedCountByIdentity.set(
        identity,
        (submittedCountByIdentity.get(identity) || 0) + 1
      );
    }
  }
  const existingCountByIdentity = new Map(
    Array.from(existingByIdentity, ([identity, matches]) => [
      identity,
      matches.length,
    ])
  );

  return validatedLines.map((line) => {
    const identity = orderLineDiscountIdentity(line);
    const isUnambiguousMatch =
      identity !== null &&
      existingCountByIdentity.get(identity) ===
        submittedCountByIdentity.get(identity);
    const previous = isUnambiguousMatch
      ? existingByIdentity.get(identity)?.shift()
      : undefined;
    if (!previous) return line;

    return {
      ...line,
      discount_percent: previous.discount_percent,
      custom_unit_price: previous.custom_unit_price,
    };
  });
}

function isSyntheticTestBypass(isSynthetic: boolean): boolean {
  return isSynthetic;
}

async function loadShopCatalogAndTheme(shopId: string): Promise<{
  itemMap: Map<string, CatalogItem>;
  themeConfig: ShopThemeConfig | null;
  openingHours: OpeningHours | null;
}> {
  const itemMap = new Map<string, CatalogItem>();
  let themeConfig: ShopThemeConfig | null = null;
  let openingHours: OpeningHours | null = null;

  for (const seedItem of (isOrderDbConfigured() ? [] : SEED_ITEMS)) {
    if (seedItem.shop_id === shopId) {
      itemMap.set(seedItem.id, seedItem);
    }
  }
  const seedShop = SEED_SHOPS.find((s) => s.id === shopId);
  if (!isOrderDbConfigured() && seedShop?.theme_config) {
    themeConfig = seedShop.theme_config;
  }
  if (!isOrderDbConfigured() && seedShop?.opening_hours) {
    openingHours = seedShop.opening_hours;
  }

  try {
    const sb = getActiveDbClient();
    const [{ data: dbItems, error: itemsError }, { data: dbShop, error: shopError }] = await Promise.all([
      sb.from('items').select('*').eq('shop_id', shopId),
      sb.from('shops').select('theme_config, opening_hours').eq('id', shopId).maybeSingle(),
    ]);
    if (isOrderDbConfigured() && (itemsError || shopError || !dbShop)) throw new Error(itemsError?.message || shopError?.message || 'SHOP_NOT_FOUND');
    for (const raw of dbItems || []) {
      itemMap.set(raw.id, raw as CatalogItem);
    }
    if (dbShop?.theme_config) {
      themeConfig = {
        ...(themeConfig || {}),
        ...(dbShop.theme_config as ShopThemeConfig),
      };
    }
    if (dbShop && 'opening_hours' in dbShop) {
      openingHours = (dbShop.opening_hours as OpeningHours | null) ?? null;
    }
  } catch (error) {
    if (isOrderDbConfigured()) throw error;
    // offline or unit test mode
  }

  return { itemMap, themeConfig, openingHours };
}

export async function quoteOrderPricing(params: {
  shop_id: string;
  items: OrderLineItem[];
  discount_amount?: number;
  discount_code?: string;
  apply_shop_promotions?: boolean;
  preservedPromoDiscountAmount?: number;
  canApplyManualDiscount?: boolean;
  themeConfigOverride?: ShopThemeConfig | null;
  itemMapOverride?: Map<string, CatalogItem>;
  now?: Date;
}): Promise<SharedOrderQuoteResult & { items: OrderLineItem[] }> {
  if (!params.shop_id) {
    throw new Error('MISSING_SHOP_ID: Thiếu mã cửa hàng (shop_id).');
  }
  const loaded = await loadShopCatalogAndTheme(params.shop_id);
  const itemMap = params.itemMapOverride || loaded.itemMap;
  const themeConfig =
    params.themeConfigOverride !== undefined
      ? params.themeConfigOverride
      : loaded.themeConfig;

  const canApplyManual = Boolean(params.canApplyManualDiscount);
  const validatedItems = validateAndPriceOrderLines(
    params.items,
    params.shop_id,
    itemMap,
    { preserveStaffLineDiscountMeta: canApplyManual }
  );

  const quote = computeSharedOrderQuote({
    lines: validatedItems,
    themeConfig,
    applyShopPromotions: params.apply_shop_promotions !== false,
    discountCode: params.discount_code,
    manualOrderDiscountAmount: params.discount_amount,
    preservedPromoDiscountAmount: params.preservedPromoDiscountAmount,
    canApplyManualDiscount: canApplyManual,
    now: params.now,
  });

  return {
    ...quote,
    items: validatedItems,
  };
}

/**
 * Aggregates total requested quantity per `item_id` across all lines in the order
 * and validates against current inventory stock_quantity BEFORE any deduction.
 */
function assertAggregatedStockAvailable(
  lines: OrderLineItem[],
  inventory: Record<string, InventoryMeta>,
  itemMap: Map<string, CatalogItem>,
  allowUnavailableItemQuantities?: ReadonlyMap<string, number>
): Map<string, number> {
  const demandByItem = new Map<string, number>();
  const nameByItem = new Map<string, string>();

  for (const line of lines) {
    demandByItem.set(
      line.item_id,
      (demandByItem.get(line.item_id) || 0) + line.quantity
    );
    if (!nameByItem.has(line.item_id)) {
      nameByItem.set(line.item_id, line.name_vi || line.item_id);
    }
  }

  for (const [itemId, totalRequestedQty] of demandByItem.entries()) {
    const dbItem = itemMap.get(itemId);
    const meta = inventory[itemId];
    const itemName = dbItem?.name_i18n?.vi || nameByItem.get(itemId) || itemId;

    const alreadyReservedQuantity =
      allowUnavailableItemQuantities?.get(itemId) || 0;
    if (
      dbItem &&
      dbItem.is_available === false &&
      totalRequestedQty > alreadyReservedQuantity
    ) {
      throw new Error(`ITEM_UNAVAILABLE: Món "${itemName}" hiện đã tạm hết hàng.`);
    }

    const effectiveStock =
      meta && meta.stock_quantity !== undefined
        ? meta.stock_quantity
        : dbItem && dbItem.stock_quantity !== undefined
          ? dbItem.stock_quantity
          : null;

    if (effectiveStock !== null && effectiveStock < totalRequestedQty) {
      throw new Error(
        `INSUFFICIENT_STOCK: Món "${itemName}" chỉ còn ${effectiveStock} phần trong kho.`
      );
    }
  }

  return demandByItem;
}

/**
 * Loads orders from Supabase `public.orders` (filtered by shopId when provided)
 * and merges with local `.local-db/mpos-store.json`.
 */
async function loadMergedOrders(shopId?: string): Promise<ShopOrder[]> {
  if (isOrderDbConfigured()) {
    let query = getActiveDbClient().from('orders').select('*');
    if (shopId) query = query.eq('shop_id', shopId);
    query = query.order('created_at', { ascending: false });
    const limitFn = (
      query as unknown as { limit?: (count: number) => typeof query }
    ).limit;
    if (typeof limitFn === 'function') {
      query = limitFn.call(query, STATS_ORDER_PAGE_SIZE);
    }
    const { data, error } = await query;
    if (error || !Array.isArray(data)) throw new Error(error?.message || 'DB_READ_FAILED');
    const rows = data
      .slice(0, STATS_ORDER_PAGE_SIZE)
      .map((row) => normalizeOrderRecord(row));
    return rows;
  }

  const store = readStore();
  const orderMap = new Map<string, ShopOrder>();

  for (const localOrd of store.orders) {
    const norm = normalizeOrderRecord(localOrd);
    orderMap.set(norm.id, norm);
  }

  let storeNeedsWrite = false;
  try {
    const sb = getActiveDbClient();
    let query = sb.from('orders').select('*');
    if (shopId) {
      query = query.eq('shop_id', shopId);
    }
    const { data: sbRows, error } = await query.order('created_at', {
      ascending: false,
    });

    if (!error && Array.isArray(sbRows)) {
      for (const row of sbRows) {
        const sbOrd = normalizeOrderRecord(row as Partial<ShopOrder>);
        const existing = orderMap.get(sbOrd.id);
        if (!existing) {
          orderMap.set(sbOrd.id, sbOrd);
          storeNeedsWrite = true;
        } else {
          const sbTime = new Date(sbOrd.updated_at).getTime() || 0;
          const localTime = new Date(existing.updated_at).getTime() || 0;
          if (sbTime >= localTime) {
            // Preserve local extended fields that legacy DB rows might not have yet
            const mergedOrd: ShopOrder = {
              ...existing,
              ...sbOrd,
              payment_status:
                existing.payment_status === 'refunded' &&
                sbOrd.payment_status === 'unpaid'
                  ? 'refunded'
                  : sbOrd.payment_status,
              subtotal_amount:
                (row as Record<string, unknown>).subtotal_amount !== undefined
                  ? sbOrd.subtotal_amount
                  : existing.subtotal_amount,
              discount_amount:
                (row as Record<string, unknown>).discount_amount !== undefined
                  ? sbOrd.discount_amount
                  : existing.discount_amount,
              promo_discount_amount:
                sbOrd.promo_discount_amount ?? existing.promo_discount_amount,
              manual_discount_amount:
                sbOrd.manual_discount_amount ?? existing.manual_discount_amount,
              session_id: sbOrd.session_id ?? existing.session_id,
              bill_version: Math.max(
                existing.bill_version || 1,
                sbOrd.bill_version || 1
              ),
              tracking_token: sbOrd.tracking_token ?? existing.tracking_token,
              idempotency_key: sbOrd.idempotency_key ?? existing.idempotency_key,
              payment_idempotency_key:
                sbOrd.payment_idempotency_key ??
                existing.payment_idempotency_key,
              paid_at: sbOrd.paid_at ?? existing.paid_at,
              paid_by: sbOrd.paid_by ?? existing.paid_by,
              refunded_at: sbOrd.refunded_at ?? existing.refunded_at,
              refund_reason: sbOrd.refund_reason ?? existing.refund_reason,
              refunded_by: sbOrd.refunded_by ?? existing.refunded_by,
              cancelled_reason:
                sbOrd.cancelled_reason ?? existing.cancelled_reason,
              waste_recorded: sbOrd.waste_recorded ?? existing.waste_recorded,
              kitchen_printed_count: Math.max(
                existing.kitchen_printed_count || 0,
                sbOrd.kitchen_printed_count || 0
              ),
              provisional_printed_count: Math.max(
                existing.provisional_printed_count || 0,
                sbOrd.provisional_printed_count || 0
              ),
              receipt_printed_count: Math.max(
                existing.receipt_printed_count || 0,
                sbOrd.receipt_printed_count || 0
              ),
              last_printed_at:
                sbOrd.last_printed_at ?? existing.last_printed_at,
            };
            if (
              existing.status !== mergedOrd.status ||
              existing.payment_status !== mergedOrd.payment_status ||
              existing.total_amount !== mergedOrd.total_amount
            ) {
              storeNeedsWrite = true;
            }
            orderMap.set(mergedOrd.id, mergedOrd);
          }
        }
      }
    }
  } catch {
    // Fallback to local store if offline or Supabase orders table not reachable
  }

  const allMerged = Array.from(orderMap.values()).sort(
    (a, b) =>
      new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );

  if (storeNeedsWrite) {
    store.orders = allMerged;
    writeStore(store);
  }

  return shopId
    ? allMerged.filter((o) => o.shop_id === shopId)
    : allMerged;
}

export async function dbGetAllOrders(): Promise<ShopOrder[]> {
  return loadMergedOrders();
}

const ADMIN_TODAY_ORDER_SELECT_COLUMNS =
  'id,status,payment_status,total_amount,created_at';

export interface PlatformTodayOrderMetricsOptions {
  clientOverride?: SupabaseClient;
  fallbackOrders?: readonly AdminTodayOrderMetricsInput[];
  now?: Date | string | number;
  pageSize?: number;
  maxPages?: number;
}

/**
 * Computes Super Admin platform-wide today order count and GMV in Asia/Ho_Chi_Minh (UTC+7).
 *
 * - In DB-configured mode, queries `public.orders` strictly within the Asia/Ho_Chi_Minh
 *   day window `[startIso, endExclusiveIso)` excluding `cancelled` orders and paginates
 *   via `.range()` so high-volume days (> 1,000 orders) are never silently truncated.
 * - Refuses to return truncated metrics when `.range()` is unavailable for a full page
 *   or when `maxPages` is exceeded.
 * - In non-DB/local test mode, computes the exact same metrics over `fallbackOrders`
 *   (or `dbGetAllOrders()`).
 */
export async function dbGetPlatformTodayOrderMetrics(
  options?: PlatformTodayOrderMetricsOptions
): Promise<AdminTodayOrderMetrics> {
  const bounds = getAsiaHoChiMinhDayBounds(options?.now);

  if (options?.clientOverride !== undefined || isOrderDbConfigured()) {
    const sb = options?.clientOverride ?? getActiveDbClient();
    const pageSize = Math.max(
      1,
      Math.floor(options?.pageSize ?? STATS_ORDER_PAGE_SIZE)
    );
    const maxPages = Math.max(
      1,
      Math.floor(options?.maxPages ?? STATS_ORDER_MAX_PAGES)
    );
    const collectedByKey = new Map<string, AdminTodayOrderMetricsInput>();

    for (let page = 0; page < maxPages; page++) {
      const from = page * pageSize;
      const to = from + pageSize - 1;
      let query: Record<string, unknown> = sb
        .from('orders')
        .select(ADMIN_TODAY_ORDER_SELECT_COLUMNS) as unknown as Record<
        string,
        unknown
      >;

      if (typeof query.neq === 'function') {
        query = (
          query.neq as (col: string, val: string) => Record<string, unknown>
        ).call(query, 'status', 'cancelled');
      }
      if (typeof query.gte === 'function') {
        query = (
          query.gte as (col: string, val: string) => Record<string, unknown>
        ).call(query, 'created_at', bounds.startIso);
      }
      if (typeof query.lt === 'function') {
        query = (
          query.lt as (col: string, val: string) => Record<string, unknown>
        ).call(query, 'created_at', bounds.endExclusiveIso);
      }
      if (typeof query.order === 'function') {
        query = (
          query.order as (
            col: string,
            opts: { ascending: boolean }
          ) => Record<string, unknown>
        ).call(query, 'created_at', { ascending: false });
      }
      if (typeof query.order === 'function') {
        query = (
          query.order as (
            col: string,
            opts: { ascending: boolean }
          ) => Record<string, unknown>
        ).call(query, 'id', { ascending: false });
      }

      const supportsRange = typeof query.range === 'function';
      if (supportsRange) {
        query = (
          query.range as (start: number, end: number) => Record<string, unknown>
        ).call(query, from, to);
      }

      const { data, error } = await (query as unknown as PromiseLike<{
        data: unknown;
        error: { message?: string } | null;
      }>);
      if (error || !Array.isArray(data)) {
        throw new Error(error?.message || 'DB_READ_FAILED');
      }

      for (let idx = 0; idx < data.length; idx++) {
        const row = data[idx] as AdminTodayOrderMetricsInput | null;
        if (!row || typeof row !== 'object') continue;
        const rowId = typeof row.id === 'string' ? row.id.trim() : '';
        const dedupeKey = rowId || `__page_${page}_row_${idx}`;
        if (!collectedByKey.has(dedupeKey)) {
          collectedByKey.set(dedupeKey, row);
        }
      }

      if (data.length < pageSize) {
        break;
      }

      if (!supportsRange) {
        throw new Error(
          'DB_TODAY_ORDERS_PAGE_LIMIT_REACHED: Client does not support .range() pagination for a full today order page; refusing to return truncated today order metrics.'
        );
      }

      if (page === maxPages - 1) {
        throw new Error(
          'DB_TODAY_ORDERS_PAGE_LIMIT_REACHED: Today orders exceeded maximum pagination pages; refusing to return truncated today order metrics.'
        );
      }
    }

    return computeAdminTodayOrderMetrics(
      Array.from(collectedByKey.values()),
      bounds.startMs
    );
  }

  const fallbackOrders = options?.fallbackOrders ?? (await dbGetAllOrders());
  return computeAdminTodayOrderMetrics(fallbackOrders, bounds.startMs);
}

export async function dbGetShopOrders(shopId: string): Promise<ShopOrder[]> {
  return loadMergedOrders(shopId);
}

const ACTIVE_KITCHEN_ORDER_STATUSES: readonly OrderStatus[] = [
  'new',
  'preparing',
];

function sortActiveKitchenOrdersOldestFirst(orders: ShopOrder[]): ShopOrder[] {
  return orders.sort((a, b) => {
    const aMs = Date.parse(String(a.created_at || ''));
    const bMs = Date.parse(String(b.created_at || ''));
    const aValid = !Number.isNaN(aMs);
    const bValid = !Number.isNaN(bMs);
    if (aValid && bValid && aMs !== bMs) {
      return aMs - bMs;
    }
    if (aValid !== bValid) {
      return aValid ? -1 : 1;
    }
    if (a.status !== b.status) {
      return a.status === 'new' ? -1 : 1;
    }
    const codeCompare = String(a.order_code || '').localeCompare(
      String(b.order_code || '')
    );
    if (codeCompare !== 0) return codeCompare;
    return String(a.id || '').localeCompare(String(b.id || ''));
  });
}

/**
 * Loads all active kitchen orders (`new`, `preparing`) for a shop, sorted oldest-first.
 * - For Supabase: filters to `shop_id = shopId` and `status IN ('new', 'preparing')`
 *   at the database level BEFORE pagination/limits and paginates all matching active
 *   rows using `.range()` so older active tickets never disappear behind 1000+ newer
 *   completed/cancelled orders.
 * - For local storage: loads all shop orders and filters to `new` and `preparing`.
 */
export async function dbGetShopActiveKitchenOrders(
  shopId: string,
  clientOverride?: SupabaseClient,
  options?: PaginatedStatsFetchOptions
): Promise<ShopOrder[]> {
  const cleanShopId = (shopId ?? '').trim();
  if (!cleanShopId) return [];

  if (clientOverride !== undefined || isOrderDbConfigured()) {
    const sb = clientOverride ?? getActiveDbClient();
    const seenById = new Map<string, ShopOrder>();
    const pageSize = Math.max(
      1,
      Math.floor(options?.pageSize ?? STATS_ORDER_PAGE_SIZE)
    );
    const maxPages = Math.max(
      1,
      Math.floor(options?.maxPages ?? STATS_ORDER_MAX_PAGES)
    );

    const probeQuery = sb.from('orders').select('*').eq('shop_id', cleanShopId);
    const supportsInFilter =
      typeof (
        probeQuery as unknown as {
          in?: (column: string, values: readonly string[]) => typeof probeQuery;
        }
      ).in === 'function';

    const appendValidRow = (row: unknown) => {
      const normalized = normalizeOrderRecord(row as Partial<ShopOrder>);
      if (
        normalized.shop_id === cleanShopId &&
        (normalized.status === 'new' || normalized.status === 'preparing') &&
        !seenById.has(normalized.id)
      ) {
        seenById.set(normalized.id, normalized);
      }
    };

    if (supportsInFilter) {
      for (let page = 0; page < maxPages; page++) {
        const from = page * pageSize;
        const to = from + pageSize - 1;
        const base = sb.from('orders').select('*').eq('shop_id', cleanShopId);
        const inFn = (
          base as unknown as {
            in: (column: string, values: readonly string[]) => typeof base;
          }
        ).in;
        let query = inFn
          .call(base, 'status', ACTIVE_KITCHEN_ORDER_STATUSES)
          .order('created_at', { ascending: true });

        const rangeFn = (
          query as unknown as {
            range?: (start: number, end: number) => typeof query;
          }
        ).range;
        const supportsRange = typeof rangeFn === 'function';
        if (supportsRange) {
          query = rangeFn.call(query, from, to);
        }

        const { data, error } = await query;
        if (error || !Array.isArray(data)) {
          throw new Error(error?.message || 'DB_READ_FAILED');
        }

        for (const row of data) {
          appendValidRow(row);
        }

        if (data.length < pageSize) {
          break;
        }

        if (!supportsRange) {
          throw new Error(
            'DB_KDS_PAGE_LIMIT_REACHED: Client does not support .range() pagination for a full active order page; refusing to return truncated KDS queue.'
          );
        }

        if (page === maxPages - 1) {
          throw new Error(
            'DB_KDS_PAGE_LIMIT_REACHED: Active kitchen orders exceeded maximum pagination pages; refusing to return truncated KDS queue.'
          );
        }
      }
    } else {
      for (const status of ACTIVE_KITCHEN_ORDER_STATUSES) {
        for (let page = 0; page < maxPages; page++) {
          const from = page * pageSize;
          const to = from + pageSize - 1;
          let query = sb
            .from('orders')
            .select('*')
            .eq('shop_id', cleanShopId)
            .eq('status', status)
            .order('created_at', { ascending: true });

          const rangeFn = (
            query as unknown as {
              range?: (start: number, end: number) => typeof query;
            }
          ).range;
          const supportsRange = typeof rangeFn === 'function';
          if (supportsRange) {
            query = rangeFn.call(query, from, to);
          }

          const { data, error } = await query;
          if (error || !Array.isArray(data)) {
            throw new Error(error?.message || 'DB_READ_FAILED');
          }

          for (const row of data) {
            appendValidRow(row);
          }

          if (data.length < pageSize) {
            break;
          }

          if (!supportsRange) {
            throw new Error(
              'DB_KDS_PAGE_LIMIT_REACHED: Client does not support .range() pagination for a full active order page; refusing to return truncated KDS queue.'
            );
          }

          if (page === maxPages - 1) {
            throw new Error(
              'DB_KDS_PAGE_LIMIT_REACHED: Active kitchen orders exceeded maximum pagination pages; refusing to return truncated KDS queue.'
            );
          }
        }
      }
    }

    return sortActiveKitchenOrdersOldestFirst(Array.from(seenById.values()));
  }

  const allShopOrders = await loadMergedOrders(cleanShopId);
  return sortActiveKitchenOrdersOldestFirst(
    allShopOrders.filter(
      (order) =>
        order.shop_id === cleanShopId &&
        (order.status === 'new' || order.status === 'preparing')
    )
  );
}

export async function dbGetOrderById(
  orderId: string
): Promise<ShopOrder | null> {
  if (!orderId) return null;
  if (isOrderDbConfigured()) {
    const { data, error } = await getActiveDbClient().from('orders').select('*').eq('id', orderId).maybeSingle();
    if (error) throw new Error(error.message);
    return data ? normalizeOrderRecord(data) : null;
  }

  const store = readStore();
  const localFound = store.orders.find((o) => o.id === orderId);

  try {
    const sb = getActiveDbClient();
    const { data, error } = await sb
      .from('orders')
      .select('*')
      .eq('id', orderId)
      .maybeSingle();
    if (!error && data) {
      const sbNorm = normalizeOrderRecord(data as Partial<ShopOrder>);
      if (localFound) {
        const localNorm = normalizeOrderRecord(localFound);
        return {
          ...localNorm,
          ...sbNorm,
          payment_status:
            localNorm.payment_status === 'refunded' &&
            sbNorm.payment_status === 'unpaid'
              ? 'refunded'
              : sbNorm.payment_status,
          subtotal_amount:
            (data as Record<string, unknown>).subtotal_amount !== undefined
              ? sbNorm.subtotal_amount
              : localNorm.subtotal_amount,
          discount_amount:
            (data as Record<string, unknown>).discount_amount !== undefined
              ? sbNorm.discount_amount
              : localNorm.discount_amount,
          promo_discount_amount:
            sbNorm.promo_discount_amount ?? localNorm.promo_discount_amount,
          manual_discount_amount:
            sbNorm.manual_discount_amount ?? localNorm.manual_discount_amount,
          session_id: sbNorm.session_id ?? localNorm.session_id,
          bill_version: Math.max(
            localNorm.bill_version || 1,
            sbNorm.bill_version || 1
          ),
          tracking_token: sbNorm.tracking_token ?? localNorm.tracking_token,
          idempotency_key: sbNorm.idempotency_key ?? localNorm.idempotency_key,
          payment_idempotency_key:
            sbNorm.payment_idempotency_key ?? localNorm.payment_idempotency_key,
          paid_at: sbNorm.paid_at ?? localNorm.paid_at,
          paid_by: sbNorm.paid_by ?? localNorm.paid_by,
          refunded_at: sbNorm.refunded_at ?? localNorm.refunded_at,
          refund_reason: sbNorm.refund_reason ?? localNorm.refund_reason,
          refunded_by: sbNorm.refunded_by ?? localNorm.refunded_by,
          cancelled_reason:
            sbNorm.cancelled_reason ?? localNorm.cancelled_reason,
          waste_recorded: sbNorm.waste_recorded ?? localNorm.waste_recorded,
          kitchen_printed_count: Math.max(
            localNorm.kitchen_printed_count || 0,
            sbNorm.kitchen_printed_count || 0
          ),
          provisional_printed_count: Math.max(
            localNorm.provisional_printed_count || 0,
            sbNorm.provisional_printed_count || 0
          ),
          receipt_printed_count: Math.max(
            localNorm.receipt_printed_count || 0,
            sbNorm.receipt_printed_count || 0
          ),
          last_printed_at: sbNorm.last_printed_at ?? localNorm.last_printed_at,
        };
      }
      return sbNorm;
    }
  } catch {
    // fallback to store
  }
  return localFound ? normalizeOrderRecord(localFound) : null;
}

/**
 * Counter POS Web Reserved Idempotency Key Protocol (`pos-web:` prefix):
 * - Reserved client key prefix: `pos-web:` (case-insensitive check via `isReservedPosWebIdempotencyKey`).
 * - Reserved server stored key prefix: `posv1:`.
 * - Generic legacy `pos:` keys are NOT reserved and follow existing legacy idempotency rules.
 * - Client format: `pos-web:<token>` (<= 120 chars).
 *   Anonymous or QR (`source !== 'counter_pos'`) requests must NEVER use `pos-web:` or `posv1:`.
 * - Server stored key format (`<= 120` chars for `orders.idempotency_key VARCHAR(120)`):
 *   `posv1:<actor_scope_hash16>:<raw_key_hash24>:<intent_fingerprint_hash24>`
 *   where:
 *   - `actor_scope_hash16 = sha256("${shop_id}|${actor_user_id}").slice(0, 16)`
 *   - `raw_key_hash24 = sha256("${shop_id}|${actor_user_id}|${trimmed_raw_key}").slice(0, 24)`
 *   - `intent_fingerprint_hash24 = sha256(canonical_request_intent_json).slice(0, 24)`
 *     computed over the exact JSON request intent with recursive lexicographical object-key
 *     ordering after excluding only `idempotency_key`.
 * - Because `raw_key_hash24` is bound to `(shop_id, actor_user_id, raw_key)`, another user or shop
 *   supplying the same raw key derives a disjoint prefix and cannot read or collide with the order.
 * - Database index `idx_orders_shop_posv1_idempotency_prefix` enforces uniqueness on
 *   `(shop_id, left(idempotency_key, 48))` where `idempotency_key LIKE 'posv1:%'`, preventing
 *   concurrent requests with the same `(shop_id, actor_user_id, raw_key)` and different payloads
 *   from both committing.
 */
export const RESERVED_POS_WEB_IDEMPOTENCY_PREFIX = 'pos-web:';
const STORED_POS_WEB_IDEMPOTENCY_PREFIX = 'posv1:';
const POS_WEB_STORED_PREFIX_LEN = 48;
const STORED_ASSISTED_ORDER_IDEMPOTENCY_PREFIX = 'assistv1:';
const ASSISTED_ORDER_STORED_PREFIX_LEN = 51;
const MAX_IDEMPOTENCY_KEY_LENGTH = 120;

export function isReservedAssistedOrderIdempotencyKey(
  rawKey: string | null | undefined
): boolean {
  return (
    typeof rawKey === 'string' &&
    rawKey.trim().toLowerCase().startsWith(
      STORED_ASSISTED_ORDER_IDEMPOTENCY_PREFIX
    )
  );
}

export function isReservedPosWebIdempotencyKey(
  rawKey: string | null | undefined
): boolean {
  if (typeof rawKey !== 'string') return false;
  const trimmed = rawKey.trim().toLowerCase();
  if (!trimmed) return false;
  return (
    trimmed.startsWith(RESERVED_POS_WEB_IDEMPOTENCY_PREFIX) ||
    trimmed.startsWith(STORED_POS_WEB_IDEMPOTENCY_PREFIX)
  );
}

function canonicalizeJsonIntentValue(
  value: unknown,
  isTopLevel = false
): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeJsonIntentValue(item, false));
  }
  const record = value as Record<string, unknown>;
  const sortedKeys = Object.keys(record)
    .filter((key) => !(isTopLevel && key === 'idempotency_key') && record[key] !== undefined)
    .sort();
  const canonicalObj: Record<string, unknown> = {};
  for (const key of sortedKeys) {
    canonicalObj[key] = canonicalizeJsonIntentValue(record[key], false);
  }
  return canonicalObj;
}

export function computePosOrderIntentFingerprint(
  requestBody: unknown
): string {
  const canonicalPayload = canonicalizeJsonIntentValue(requestBody, true);
  return createHash('sha256')
    .update(JSON.stringify(canonicalPayload))
    .digest('hex')
    .slice(0, 24);
}

/**
 * Assisted mobile orders intentionally ignore the display locale when binding
 * a retry key to its order intent. Switching VI/EN must not turn the same cart
 * into a different attempt.
 */
export function computeAssistedOrderIntentFingerprint(
  requestBody: unknown
): string {
  const requestRecord =
    requestBody && typeof requestBody === 'object' && !Array.isArray(requestBody)
      ? (requestBody as Record<string, unknown>)
      : {};
  const canonicalPayload = canonicalizeJsonIntentValue(
    { ...requestRecord, visitor_lang: undefined },
    true
  );
  return createHash('sha256')
    .update(JSON.stringify(canonicalPayload))
    .digest('hex')
    .slice(0, 24);
}

export function buildScopedPosWebIdempotencyKey(params: {
  shopId: string;
  actorUserId: string;
  rawIdempotencyKey: string;
  intentFingerprint: string;
}): {
  scopedKey: string;
  keyLookupPrefix: string;
} {
  const cleanShopId = String(params.shopId || '').trim();
  const cleanUserId = String(params.actorUserId || '').trim();
  const cleanRawKey = String(params.rawIdempotencyKey || '').trim();
  const cleanFingerprint = String(params.intentFingerprint || '').trim();

  if (!cleanShopId || !cleanUserId || !cleanRawKey) {
    throw new Error(
      'INVALID_POS_IDEMPOTENCY_KEY: Thiếu thông tin định danh khóa chống trùng tại quầy.'
    );
  }
  const lowerRawKey = cleanRawKey.toLowerCase();
  if (
    cleanRawKey.length > MAX_IDEMPOTENCY_KEY_LENGTH ||
    lowerRawKey.startsWith(STORED_POS_WEB_IDEMPOTENCY_PREFIX) ||
    !lowerRawKey.startsWith(RESERVED_POS_WEB_IDEMPOTENCY_PREFIX)
  ) {
    throw new Error(
      'INVALID_POS_IDEMPOTENCY_KEY: Định dạng khóa idempotency_key tại quầy không hợp lệ.'
    );
  }
  const restAfterPrefix = cleanRawKey
    .slice(RESERVED_POS_WEB_IDEMPOTENCY_PREFIX.length)
    .trim();
  if (!restAfterPrefix) {
    throw new Error(
      'INVALID_POS_IDEMPOTENCY_KEY: Khóa idempotency_key tại quầy không được để trống.'
    );
  }

  const actorScopeHash = createHash('sha256')
    .update(`${cleanShopId}|${cleanUserId}`)
    .digest('hex')
    .slice(0, 16);
  const rawKeyHash = createHash('sha256')
    .update(`${cleanShopId}|${cleanUserId}|${cleanRawKey}`)
    .digest('hex')
    .slice(0, 24);
  const keyLookupPrefix = `${STORED_POS_WEB_IDEMPOTENCY_PREFIX}${actorScopeHash}:${rawKeyHash}:`;
  const scopedKey = `${keyLookupPrefix}${cleanFingerprint}`;
  return { scopedKey, keyLookupPrefix };
}

/**
 * Server scope for mobile assisted-order retries. The stable prefix binds an
 * attempt to one shop, staff actor, and raw client key; the suffix binds the
 * request intent. The partial unique index on the prefix closes cross-process
 * races where two changed carts reuse the same attempt key.
 */
export function buildScopedAssistedOrderIdempotencyKey(params: {
  shopId: string;
  actorUserId: string;
  rawIdempotencyKey: string;
  intentFingerprint: string;
}): {
  scopedKey: string;
  keyLookupPrefix: string;
} {
  const cleanShopId = String(params.shopId || '').trim();
  const cleanUserId = String(params.actorUserId || '').trim();
  const cleanRawKey = String(params.rawIdempotencyKey || '').trim();
  const cleanFingerprint = String(params.intentFingerprint || '').trim();
  const lowerRawKey = cleanRawKey.toLowerCase();

  if (
    !cleanShopId ||
    !cleanUserId ||
    cleanRawKey.length > MAX_IDEMPOTENCY_KEY_LENGTH ||
    !lowerRawKey.startsWith('assist-') ||
    lowerRawKey.startsWith(STORED_ASSISTED_ORDER_IDEMPOTENCY_PREFIX) ||
    !cleanRawKey.slice('assist-'.length).trim() ||
    !/^[a-f0-9]{24}$/i.test(cleanFingerprint)
  ) {
    throw new Error(
      'INVALID_ASSISTED_ORDER_IDEMPOTENCY_KEY: Khóa chống trùng đơn gọi món không hợp lệ.'
    );
  }

  const actorScopeHash = createHash('sha256')
    .update(`${cleanShopId}|${cleanUserId}`)
    .digest('hex')
    .slice(0, 16);
  const rawKeyHash = createHash('sha256')
    .update(`${cleanShopId}|${cleanUserId}|${cleanRawKey}`)
    .digest('hex')
    .slice(0, 24);
  const keyLookupPrefix = `${STORED_ASSISTED_ORDER_IDEMPOTENCY_PREFIX}${actorScopeHash}:${rawKeyHash}:`;
  const scopedKey = `${keyLookupPrefix}${cleanFingerprint.toLowerCase()}`;

  if (
    keyLookupPrefix.length !== ASSISTED_ORDER_STORED_PREFIX_LEN ||
    scopedKey.length > MAX_IDEMPOTENCY_KEY_LENGTH
  ) {
    throw new Error(
      'INVALID_ASSISTED_ORDER_IDEMPOTENCY_KEY: Khóa chống trùng đơn gọi món vượt giới hạn.'
    );
  }

  return { scopedKey, keyLookupPrefix };
}

/**
 * Looks up an already-committed order by `(shop_id, idempotency_key)` directly
 * against PostgreSQL (using `idx_orders_shop_idempotency`) or the local store,
 * without relying on the 1000-row order list window.
 * Fails closed by throwing when the database is configured and returns an error.
 */
export async function dbGetOrderByShopIdempotencyKey(
  shopId: string,
  idempotencyKey: string,
  options?: {
    keyLookupPrefix?: string;
  }
): Promise<{
  order: ShopOrder | null;
  payloadMismatch: boolean;
}> {
  const cleanShopId = typeof shopId === 'string' ? shopId.trim() : '';
  const cleanKey =
    typeof idempotencyKey === 'string' ? idempotencyKey.trim() : '';
  const cleanPrefix =
    typeof options?.keyLookupPrefix === 'string'
      ? options.keyLookupPrefix.trim()
      : '';

  if (!cleanShopId || !cleanKey) {
    return { order: null, payloadMismatch: false };
  }

  if (isOrderDbConfigured()) {
    const sb = getActiveDbClient();
    const exactQuery = sb
      .from('orders')
      .select('*')
      .eq('shop_id', cleanShopId)
      .eq('idempotency_key', cleanKey);
    const maybeSingleFn = (
      exactQuery as unknown as {
        maybeSingle?: () => Promise<{
          data: unknown;
          error: { message: string } | null;
        }>;
      }
    ).maybeSingle;
    const { data, error } =
      typeof maybeSingleFn === 'function'
        ? await maybeSingleFn.call(exactQuery)
        : await exactQuery;
    if (error) {
      throw new Error(
        `ORDER_IDEMPOTENCY_LOOKUP_FAILED: ${error.message || 'Không thể kiểm tra khóa chống trùng đơn hàng.'}`
      );
    }
    const rawRow = Array.isArray(data) ? (data[0] ?? null) : data;
    if (rawRow) {
      const normalized = normalizeOrderRecord(rawRow as Partial<ShopOrder>);
      if (
        normalized.shop_id === cleanShopId &&
        normalized.idempotency_key === cleanKey
      ) {
        return { order: normalized, payloadMismatch: false };
      }
    }

    if (cleanPrefix) {
      const prefixQuery = sb
        .from('orders')
        .select('*')
        .eq('shop_id', cleanShopId);
      const likeFn = (
        prefixQuery as unknown as {
          like?: (col: string, pattern: string) => typeof prefixQuery;
        }
      ).like;
      if (typeof likeFn === 'function') {
        const filteredQuery = likeFn.call(
          prefixQuery,
          'idempotency_key',
          `${cleanPrefix}%`
        );
        const prefixMaybeSingle = (
          filteredQuery as unknown as {
            maybeSingle?: () => Promise<{
              data: unknown;
              error: { message: string } | null;
            }>;
          }
        ).maybeSingle;
        const { data: prefixData, error: prefixError } =
          typeof prefixMaybeSingle === 'function'
            ? await prefixMaybeSingle.call(filteredQuery)
            : await filteredQuery;
        if (prefixError) {
          throw new Error(
            `ORDER_IDEMPOTENCY_LOOKUP_FAILED: ${prefixError.message || 'Không thể kiểm tra khóa chống trùng đơn hàng.'}`
          );
        }
        const prefixRow = Array.isArray(prefixData)
          ? (prefixData[0] ?? null)
          : prefixData;
        if (prefixRow) {
          const normalized = normalizeOrderRecord(
            prefixRow as Partial<ShopOrder>
          );
          if (
            normalized.shop_id === cleanShopId &&
            typeof normalized.idempotency_key === 'string' &&
            normalized.idempotency_key.startsWith(cleanPrefix)
          ) {
            return {
              order: normalized,
              payloadMismatch: normalized.idempotency_key !== cleanKey,
            };
          }
        }
      } else {
        const { data: shopRows, error: shopError } = await prefixQuery;
        if (shopError) {
          throw new Error(
            `ORDER_IDEMPOTENCY_LOOKUP_FAILED: ${shopError.message || 'Không thể kiểm tra khóa chống trùng đơn hàng.'}`
          );
        }
        if (Array.isArray(shopRows)) {
          const matchedRow = shopRows.find((r) => {
            const k = (r as Partial<ShopOrder>)?.idempotency_key;
            return (
              (r as Partial<ShopOrder>)?.shop_id === cleanShopId &&
              typeof k === 'string' &&
              k.startsWith(cleanPrefix)
            );
          });
          if (matchedRow) {
            const normalized = normalizeOrderRecord(
              matchedRow as Partial<ShopOrder>
            );
            return {
              order: normalized,
              payloadMismatch: normalized.idempotency_key !== cleanKey,
            };
          }
        }
      }
    }

    return { order: null, payloadMismatch: false };
  }

  const store = readStore();
  const localExact = store.orders.find(
    (o) => o.shop_id === cleanShopId && o.idempotency_key === cleanKey
  );
  if (localExact) {
    return {
      order: normalizeOrderRecord(localExact),
      payloadMismatch: false,
    };
  }
  if (cleanPrefix) {
    const localPrefixMatch = store.orders.find(
      (o) =>
        o.shop_id === cleanShopId &&
        typeof o.idempotency_key === 'string' &&
        o.idempotency_key.startsWith(cleanPrefix)
    );
    if (localPrefixMatch) {
      const normalized = normalizeOrderRecord(localPrefixMatch);
      return {
        order: normalized,
        payloadMismatch: normalized.idempotency_key !== cleanKey,
      };
    }
  }

  return { order: null, payloadMismatch: false };
}

/** Read report history in one database statement so concurrent writes cannot
 * shift page boundaries or combine different snapshots. */
export async function dbGetShopOrdersForReportSnapshot(
  shopId: string,
  clientOverride?: SupabaseClient
): Promise<ShopOrder[]> {
  const cleanShopId = (shopId ?? '').trim();
  if (!cleanShopId) return [];
  if (clientOverride !== undefined || isOrderDbConfigured()) {
    const sb = clientOverride ?? getActiveDbClient();
    const { data, error } = await sb.rpc('report_orders_snapshot', {
      p_shop_id: cleanShopId,
    });
    if (error || !Array.isArray(data)) {
      throw new Error(error?.message || 'REPORT_ORDER_SNAPSHOT_READ_FAILED');
    }
    const orders = data.map((row) => normalizeOrderRecord(row as Partial<ShopOrder>));
    if (orders.some((order) => order.shop_id !== cleanShopId || !order.id)) {
      throw new Error('REPORT_ORDER_SNAPSHOT_INVALID');
    }
    return orders;
  }
  return (await loadMergedOrders(cleanShopId)).filter((order) => order.shop_id === cleanShopId);
}

/** Loads shop orders for reconciliation, paging through the database history. */
export async function dbGetShopOrdersForReconciliation(
  shopId: string,
  clientOverride?: SupabaseClient
): Promise<ShopOrder[]> {
  const cleanShopId = (shopId ?? '').trim();
  if (!cleanShopId) return [];

  if (clientOverride !== undefined || isOrderDbConfigured()) {
    const sb = clientOverride ?? getActiveDbClient();
    const seenById = new Map<string, ShopOrder>();
    const pageSize = STATS_ORDER_PAGE_SIZE;
    const maxPages = STATS_ORDER_MAX_PAGES;

    let exhausted = false;

    for (let page = 0; page < maxPages; page++) {
      const from = page * pageSize;
      const to = from + pageSize - 1;
      let query = sb
        .from('orders')
        .select('*')
        .eq('shop_id', cleanShopId)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false });

      const rangeFn = (
        query as unknown as {
          range?: (start: number, end: number) => typeof query;
        }
      ).range;
      const supportsRange = typeof rangeFn === 'function';
      if (supportsRange) {
        query = rangeFn.call(query, from, to);
      }

      const { data, error } = await query;
      if (error || !Array.isArray(data)) {
        throw new Error(error?.message || 'DB_READ_FAILED');
      }

      for (const row of data) {
        const normalized = normalizeOrderRecord(row as Partial<ShopOrder>);
        if (normalized.shop_id === cleanShopId && !seenById.has(normalized.id)) {
          seenById.set(normalized.id, normalized);
        }
      }

      if (data.length < pageSize) {
        exhausted = true;
        break;
      }

      if (!supportsRange) {
        throw new Error(
          'ORDER_RECONCILIATION_PAGINATION_UNSUPPORTED: Truy vấn đơn hàng đạt giới hạn trang nhưng client không hỗ trợ phân trang .range().'
        );
      }
    }

    if (!exhausted) {
      throw new Error(
        `ORDER_RECONCILIATION_PAGE_CAP_EXCEEDED: Số lượng đơn hàng vượt quá giới hạn phân trang an toàn (${maxPages} trang).`
      );
    }

    return Array.from(seenById.values());
  }

  const allOrders = await loadMergedOrders(cleanShopId);
  return allOrders.filter((o) => o.shop_id === cleanShopId);
}

/**
 * Marks a single unpaid VietQR order as paid in the local store (when DB mode is off)
 * or via `update_order_with_inventory` (if RPC fallback is used), strictly preserving
 * fulfillment status, items, discounts, totals, and inventory.
 */
export async function dbMarkOrderPaidViaSePayInStore(params: {
  shopId: string;
  orderId: string;
  expectedAmount: number;
  paymentIdempotencyKey: string;
  paidBy: string;
  nowIso?: string;
}): Promise<
  | { ok: true; order: ShopOrder; previousStatus: OrderStatus }
  | {
      ok: false;
      reasonCode:
        | 'ORDER_NOT_FOUND'
        | 'ORDER_CANCELLED'
        | 'PAYMENT_METHOD_NOT_VIETQR'
        | 'ORDER_ALREADY_PAID'
        | 'AMOUNT_MISMATCH'
        | 'CONFLICTING_BANK_REFERENCE';
      order?: ShopOrder;
    }
> {
  const store = readStore();
  const idx = store.orders.findIndex(
    (o) => o.id === params.orderId && o.shop_id === params.shopId
  );
  if (idx === -1) {
    return { ok: false, reasonCode: 'ORDER_NOT_FOUND' };
  }

  const existing = normalizeOrderRecord(store.orders[idx]);
  if (existing.status === 'cancelled') {
    return { ok: false, reasonCode: 'ORDER_CANCELLED', order: existing };
  }
  if (existing.payment_method !== 'vietqr') {
    return {
      ok: false,
      reasonCode: 'PAYMENT_METHOD_NOT_VIETQR',
      order: existing,
    };
  }
  if (existing.payment_status !== 'unpaid') {
    return { ok: false, reasonCode: 'ORDER_ALREADY_PAID', order: existing };
  }
  if (
    !Number.isFinite(params.expectedAmount) ||
    params.expectedAmount <= 0 ||
    Math.round(Number(existing.total_amount)) !==
      Math.round(params.expectedAmount)
  ) {
    return { ok: false, reasonCode: 'AMOUNT_MISMATCH', order: existing };
  }

  const duplicateKeyOrder = store.orders.find(
    (o) =>
      o.id !== existing.id &&
      o.payment_idempotency_key === params.paymentIdempotencyKey
  );
  if (duplicateKeyOrder) {
    return {
      ok: false,
      reasonCode: 'CONFLICTING_BANK_REFERENCE',
      order: existing,
    };
  }

  const nowIso = params.nowIso || new Date().toISOString();
  const updated: ShopOrder = {
    ...existing,
    // Strictly preserve fulfillment status, items, discounts, and totals:
    status: existing.status,
    items: existing.items,
    subtotal_amount: existing.subtotal_amount,
    discount_amount: existing.discount_amount,
    promo_discount_amount: existing.promo_discount_amount,
    manual_discount_amount: existing.manual_discount_amount,
    total_amount: existing.total_amount,
    bill_version: existing.bill_version,
    payment_method: 'vietqr',
    payment_status: 'paid',
    payment_idempotency_key: params.paymentIdempotencyKey,
    paid_at: nowIso,
    paid_by: params.paidBy,
    updated_at: nowIso,
  };

  store.orders[idx] = updated;
  writeStore(store);

  return { ok: true, order: updated, previousStatus: existing.status };
}

export async function dbCreateOrder(params: {
  shop_id: string;
  table_id?: string | null;
  table_code?: string | null;
  table_label?: string;
  table_qr_sig?: string | null;
  require_table_qr_sig?: boolean;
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
  canApplyDiscount?: boolean;
  canCollectPayment?: boolean;
  paid_by?: string;
  idempotency_key?: string;
  payment_idempotency_key?: string;
  isStaffAuthorized?: boolean;
  expected_total?: number;
  require_guest_checkout_confirmation?: boolean;
  resolved_table_identity?: { table_id: string | null; table_label: string };
  themeConfigOverride?: ShopThemeConfig | null;
  /** Reference clock for opening-hours enforcement (tests). */
  now?: Date;
  items: OrderLineItem[];
}): Promise<ShopOrder> {
  return withOrderInventoryLock(async () => {
    if (!params.shop_id || typeof params.shop_id !== 'string') {
      throw new Error('MISSING_SHOP_ID: Thiếu mã cửa hàng (shop_id).');
    }

    const cleanIdempKey =
      typeof params.idempotency_key === 'string' &&
      params.idempotency_key.trim()
        ? params.idempotency_key.trim()
        : '';
    const posKeyPrefix =
      cleanIdempKey.startsWith(STORED_POS_WEB_IDEMPOTENCY_PREFIX) &&
      cleanIdempKey.length >= POS_WEB_STORED_PREFIX_LEN
        ? cleanIdempKey.slice(0, POS_WEB_STORED_PREFIX_LEN)
        : undefined;
    const assistedOrderKeyPrefix =
      cleanIdempKey.startsWith(
        STORED_ASSISTED_ORDER_IDEMPOTENCY_PREFIX
      ) && cleanIdempKey.length >= ASSISTED_ORDER_STORED_PREFIX_LEN
        ? cleanIdempKey.slice(0, ASSISTED_ORDER_STORED_PREFIX_LEN)
        : undefined;
    const idempotencyLookupPrefix = posKeyPrefix || assistedOrderKeyPrefix;
    // 0. Validate managed table identity BEFORE stock deduction
    const resolvedTable =
      params.resolved_table_identity ??
      (await dbResolveOrderTableIdentity({
        shop_id: params.shop_id,
        table_id: params.table_id,
        table_code: params.table_code,
        table_label: params.table_label,
        table_qr_sig: params.table_qr_sig,
        require_table_qr_sig: params.require_table_qr_sig,
        dbClient: isOrderDbConfigured() ? getActiveDbClient() : undefined,
      }));
    const resolvedTableId = resolvedTable.table_id;
    const normalizedTableLabel =
      resolvedTable.table_label || (params.table_label || '').trim() || 'Bàn khách';

    const loadedOrders = await loadMergedOrders(params.shop_id);
    const store = readStore();
    if (isOrderDbConfigured()) store.orders = loadedOrders;

    // Validate table identity and any required QR signature before revealing an
    // idempotent replay to a caller.
    const expectedOrderSource =
      params.isStaffAuthorized === true && params.source === 'counter_pos'
        ? 'counter_pos'
        : 'qr_table';
    const assertReplaySource = (order: ShopOrder): ShopOrder => {
      if (order.source !== expectedOrderSource) {
        throw new Error(
          'IDEMPOTENCY_KEY_SOURCE_MISMATCH: Khóa chống trùng thuộc một loại đơn hàng khác.'
        );
      }
      return order;
    };

    if (cleanIdempKey) {
      const directLookup = await dbGetOrderByShopIdempotencyKey(
        params.shop_id,
        cleanIdempKey,
        idempotencyLookupPrefix
          ? { keyLookupPrefix: idempotencyLookupPrefix }
          : undefined
      );
      if (directLookup.payloadMismatch) {
        throw new Error(
          'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH: Khóa idempotency_key này đã gắn với một yêu cầu đơn hàng khác. Không thể gửi lại với nội dung hoặc số tiền thay đổi.'
        );
      }
      if (directLookup.order) {
        return assertReplaySource(directLookup.order);
      }
    }

    // Idempotency key deduplication for the local fallback store.
    if (cleanIdempKey) {
      if (idempotencyLookupPrefix) {
        const existingPrefixMatch = store.orders.find(
          (o) =>
            o.shop_id === params.shop_id &&
            typeof o.idempotency_key === 'string' &&
            o.idempotency_key.startsWith(idempotencyLookupPrefix)
        );
        if (existingPrefixMatch) {
          if (existingPrefixMatch.idempotency_key !== cleanIdempKey) {
            throw new Error(
              'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH: Khóa idempotency_key này đã gắn với một yêu cầu đơn hàng khác. Không thể gửi lại với nội dung hoặc số tiền thay đổi.'
            );
          }
          return assertReplaySource(normalizeOrderRecord(existingPrefixMatch));
        }
      }
      const existingIdemp = store.orders.find(
        (o) =>
          o.shop_id === params.shop_id && o.idempotency_key === cleanIdempKey
      );
      if (existingIdemp) {
        return assertReplaySource(normalizeOrderRecord(existingIdemp));
      }
    }

    const loaded = await loadShopCatalogAndTheme(params.shop_id);
    const itemMap = loaded.itemMap;
    const themeConfig = params.themeConfigOverride !== undefined ? params.themeConfigOverride : loaded.themeConfig;

    // 0b. Guest (QR) orders are rejected while the shop is closed, evaluated in the
    // shop timezone with overnight ranges. Staff counter orders are never blocked.
    const isGuestOrder =
      params.isStaffAuthorized !== true && params.source !== 'counter_pos';
    if (isGuestOrder && isOpeningHoursEnforcementActive()) {
      const openStatus = checkShopOpenStatus(loaded.openingHours, {
        now: params.now,
        timeZone: DEFAULT_SHOP_TIMEZONE,
      });
      if (!openStatus.isOpen) {
        throw new Error(
          'SHOP_CLOSED: Quán hiện đang đóng cửa, chưa thể nhận đơn. Vui lòng quay lại trong giờ mở cửa.'
        );
      }
    }
    if (params.require_guest_checkout_confirmation) {
      if (!cleanIdempKey) {
        throw new Error(
          'GUEST_ORDER_IDEMPOTENCY_KEY_REQUIRED: Thiếu khóa chống gửi trùng cho đơn hàng khách.'
        );
      }
      if (
        typeof params.expected_total !== 'number' ||
        !Number.isFinite(params.expected_total)
      ) {
        throw new Error(
          'PRICE_CHANGED: Giá hoặc ưu đãi đã thay đổi. Vui lòng kiểm tra lại tổng tiền.'
        );
      }
    }
    if (isOrderDbConfigured()) for (const item of itemMap.values()) {
      store.inventory[item.id] = { stock_quantity: item.stock_quantity ?? null, sold_count: Number(item.sold_count || 0) };
    }

    const isStaff = params.isStaffAuthorized === true;
    const canApplyDiscount =
      params.canApplyDiscount !== undefined ? params.canApplyDiscount : isStaff;
    const canCollectPayment =
      params.canCollectPayment !== undefined
        ? params.canCollectPayment
        : isStaff;

    // 1. Validate quantities, shop membership, options, and calculate authoritative prices
    const validatedItems = validateAndPriceOrderLines(
      params.items,
      params.shop_id,
      itemMap,
      { preserveStaffLineDiscountMeta: canApplyDiscount }
    );

    // 2. Aggregate demand per item_id across all lines and check stock availability BEFORE deducting
    const demandByItem = assertAggregatedStockAvailable(
      validatedItems,
      store.inventory,
      itemMap
    );

    // 3. Shared server quote/discount/checkout calculation
    const shouldApplyShopPromotions =
      Boolean(params.apply_shop_promotions) ||
      Boolean(params.discount_code) ||
      params.themeConfigOverride !== undefined;

    const quote = computeSharedOrderQuote({
      lines: validatedItems,
      themeConfig,
      applyShopPromotions: shouldApplyShopPromotions,
      discountCode: params.discount_code,
      manualOrderDiscountAmount: params.discount_amount,
      canApplyManualDiscount: canApplyDiscount,
    });

    if (
      params.expected_total !== undefined &&
      (!Number.isFinite(Number(params.expected_total)) ||
        Number(params.expected_total) !== quote.total_amount)
    ) {
      throw new Error(
        'PRICE_CHANGED: Giá hoặc ưu đãi đã thay đổi. Vui lòng kiểm tra lại tổng tiền.'
      );
    }

    // 4. Resolve a globally unique order_code BEFORE mutating inventory or committing
    const nowIso = new Date().toISOString();
    const existingCodes = new Set(
      store.orders.map((o) => String(o.order_code || '').trim().toUpperCase())
    );
    let resolvedOrderCode: string | null = null;
    let randomCode = Math.floor(100 + Math.random() * 900);
    for (let attempt = 0; attempt < 30; attempt++) {
      const candidateCode = `ORD-${randomCode}`;
      let existsInDb = false;
      if (isOrderDbConfigured()) {
        const sb = getActiveDbClient();
        const { data: existingRows, error: lookupError } = await sb
          .from('orders')
          .select('id')
          .eq('order_code', candidateCode);
        if (lookupError || !Array.isArray(existingRows)) {
          throw new Error(
            `ORDER_CODE_LOOKUP_FAILED: ${lookupError?.message || 'Không thể kiểm tra mã đơn hàng trên cơ sở dữ liệu.'}`
          );
        }
        existsInDb = existingRows.length > 0;
      }
      if (!existingCodes.has(candidateCode) && !existsInDb) {
        resolvedOrderCode = candidateCode;
        break;
      }
      randomCode =
        attempt < 10
          ? Math.floor(100 + Math.random() * 900)
          : Math.floor(1000 + Math.random() * 90000);
    }
    if (!resolvedOrderCode) {
      throw new Error(
        'ORDER_CODE_EXHAUSTED: Không thể sinh mã đơn hàng duy nhất sau tối đa số lần thử cho phép.'
      );
    }

    // 5. Deduct aggregated stock & increment sold_count atomically under lock
    const zeroedItemIds: string[] = [];
    for (const [itemId, totalQty] of demandByItem.entries()) {
      const dbItem = itemMap.get(itemId);
      const prev = store.inventory[itemId] || {
        stock_quantity:
          dbItem && dbItem.stock_quantity !== undefined
            ? dbItem.stock_quantity
            : null,
        sold_count: Number(dbItem?.sold_count || 0),
      };
      const nextStock =
        prev.stock_quantity !== null
          ? Math.max(0, prev.stock_quantity - totalQty)
          : null;
      store.inventory[itemId] = {
        stock_quantity: nextStock,
        sold_count: (prev.sold_count || 0) + totalQty,
      };
      if (nextStock === 0) {
        zeroedItemIds.push(itemId);
      }
    }

    const trackingToken = `trk_${randomUUID()}`;

    const markCompleted = isStaff && Boolean(params.markCompletedImmediately);
    const isPaid = canCollectPayment && params.payment_status === 'paid';

    const workflowConfig = resolveShopOrderWorkflowConfig(themeConfig);
    const initialWorkflowStep = markCompleted
      ? resolveCompletedTerminalWorkflowStep(workflowConfig)
      : workflowConfig.steps.find((s) => s.id === workflowConfig.start_step_id) ||
        workflowConfig.steps[0];

    const orderSource =
      isStaff && params.source === 'counter_pos' ? 'counter_pos' : 'qr_table';

    // Reuse active unpaid table session_id for multi-round dine-in orders on the same table
    let resolvedSessionId = params.session_id?.trim() || undefined;
    if (!resolvedSessionId && !isPaid) {
      const existingActiveForTable = store.orders.find(
        (o) =>
          o.shop_id === params.shop_id &&
          o.status !== 'cancelled' &&
          o.payment_status === 'unpaid' &&
          (resolvedTableId
            ? o.table_id === resolvedTableId
            : !o.table_id &&
              o.table_label.trim().toLowerCase() ===
                normalizedTableLabel.toLowerCase()) &&
          Boolean(o.session_id)
      );
      resolvedSessionId =
        existingActiveForTable?.session_id ||
        `sess-${params.shop_id}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    } else if (!resolvedSessionId) {
      resolvedSessionId = `sess-${params.shop_id}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    }

    const newOrder: ShopOrder = {
      id: `ord-${randomUUID()}`,
      order_code: resolvedOrderCode,
      shop_id: params.shop_id,
      table_id: resolvedTableId,
      table_label: normalizedTableLabel,
      session_id: resolvedSessionId,
      bill_version: 1,
      visitor_lang: params.visitor_lang || 'vi',
      customer_note: params.customer_note?.trim() || '',
      status: markCompleted ? 'completed' : 'new',
      workflow_step_id: initialWorkflowStep.id,
      payment_method: params.payment_method || 'cash',
      payment_status: isPaid ? 'paid' : 'unpaid',
      subtotal_amount: quote.subtotal_amount,
      discount_amount: quote.discount_amount,
      promo_discount_amount: quote.promo_discount_amount,
      manual_discount_amount: quote.manual_discount_amount,
      discount_code: params.discount_code?.trim() || undefined,
      total_amount: quote.total_amount,
      items: validatedItems,
      source: orderSource,
      tracking_token: trackingToken,
      idempotency_key: cleanIdempKey || undefined,
      payment_idempotency_key: isPaid
        ? params.payment_idempotency_key?.trim() ||
          `pay-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        : undefined,
      paid_at: isPaid ? nowIso : undefined,
      paid_by: isPaid ? params.paid_by : undefined,
      print_count: 0,
      kitchen_printed_count: 0,
      provisional_printed_count: 0,
      receipt_printed_count: 0,
      label_printed_count: 0,
      created_at: nowIso,
      updated_at: nowIso,
    };

    if (isOrderDbConfigured()) {
      let committed: unknown;
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          committed = await orderRpc('commit_order_with_inventory', {
            p_order: newOrder,
            p_inventory_deltas: Array.from(demandByItem, ([item_id, delta]) => ({
              item_id,
              delta,
            })),
          });
          break;
        } catch (error) {
          const isScopedIdempotencyUniqueViolation =
            Boolean(posKeyPrefix) &&
            isPosIdempotencyPrefixUniqueViolation(error) ||
            Boolean(assistedOrderKeyPrefix) &&
            isAssistedOrderIdempotencyUniqueViolation(error);
          if (isScopedIdempotencyUniqueViolation) {
            if (idempotencyLookupPrefix) {
              const concurrentLookup = await dbGetOrderByShopIdempotencyKey(
                params.shop_id,
                cleanIdempKey,
                { keyLookupPrefix: idempotencyLookupPrefix }
              );
              if (
                concurrentLookup.order &&
                !concurrentLookup.payloadMismatch
              ) {
                return concurrentLookup.order;
              }
            }
            throw new Error(
              'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH: Khóa idempotency_key này đã gắn với một yêu cầu đơn hàng khác. Không thể gửi lại với nội dung hoặc số tiền thay đổi.'
            );
          }
          if (
            expectedOrderSource === 'qr_table' &&
            !idempotencyLookupPrefix &&
            cleanIdempKey &&
            isGuestOrderIdempotencyUniqueViolation(error)
          ) {
            const concurrentLookup = await dbGetOrderByShopIdempotencyKey(
              params.shop_id,
              cleanIdempKey
            );
            if (concurrentLookup.payloadMismatch) {
              throw new Error(
                'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH: Khóa idempotency_key này đã gắn với một yêu cầu đơn hàng khác. Không thể gửi lại với nội dung hoặc số tiền thay đổi.'
              );
            }
            if (concurrentLookup.order) {
              return assertReplaySource(concurrentLookup.order);
            }
          }
          if (!isOrderCodeUniqueViolation(error) || attempt === 4) throw error;
          // The transaction rolls inventory back with the failed insert. Pick a
          // wider candidate and retry the complete atomic RPC.
          newOrder.order_code = `ORD-${Math.floor(10_000 + Math.random() * 90_000)}`;
        }
      }
      if (committed === undefined) {
        throw new Error('DB_COMMIT_FAILED: Máy chủ không xác nhận ghi đơn hàng.');
      }
      const normalizedCommitted = normalizeOrderRecord(committed as ShopOrder);
      if (normalizedCommitted.id === newOrder.id) {
        newlyCreatedOrders.add(normalizedCommitted);
      }
      return normalizedCommitted;
    }

    store.orders.unshift(newOrder);
    writeStore(store);

    // 5. Sync new order & updated inventory to Supabase and check errors
    await upsertOrderToSupabaseSafe(newOrder);
    try {
      const sb = getActiveDbClient();
      for (const [itemId] of demandByItem.entries()) {
        const meta = store.inventory[itemId];
        if (meta) {
          await sb
            .from('items')
            .update({
              stock_quantity: meta.stock_quantity,
              sold_count: meta.sold_count,
            })
            .eq('id', itemId);
        }
      }
      if (zeroedItemIds.length > 0) {
        await Promise.all(
          zeroedItemIds.map((id) =>
            sb.from('items').update({ is_available: false }).eq('id', id)
          )
        );
      }
    } catch {
      // ignore if offline or 002 migration not yet run
    }

    newlyCreatedOrders.add(newOrder);
    return newOrder;
  });
}

const newlyCreatedOrders = new WeakSet<ShopOrder>();

/**
 * Returns true only when the returned `ShopOrder` instance was freshly created
 * during `dbCreateOrder` (and false when returned from an idempotency_key replay).
 */
export function wasOrderNewlyCreated(
  order: ShopOrder | null | undefined
): boolean {
  if (!order) return false;
  return newlyCreatedOrders.has(order);
}

export interface OrderStatusUpdatePatch {
  status?: OrderStatus;
  workflow_step_id?: string | null;
  payment_method?: PaymentMethod;
  payment_status?: OrderPaymentStatus;
  payment_idempotency_key?: string;
  paid_by?: string;
  refund_reason?: string;
  refunded_by?: string;
  cancelled_reason?: string;
  restock_items?: boolean;
  table_id?: string | null;
  table_code?: string | null;
  table_label?: string;
  table_qr_sig?: string | null;
  require_table_qr_sig?: boolean;
  customer_note?: string;
  items?: OrderLineItem[];
  discount_amount?: number;
  apply_shop_promotions?: boolean;
  canApplyDiscount?: boolean;
  require_new_unpaid?: boolean;
  expected_total?: number;
  expected_bill_version?: number;
}

export interface OrderStatusUpdateOutcome {
  order: ShopOrder;
  previousOrder: ShopOrder;
  changed: boolean;
  becamePaid: boolean;
  becameRefunded: boolean;
}

export async function dbUpdateOrderStatusWithOutcome(
  orderId: string,
  patch: OrderStatusUpdatePatch
): Promise<OrderStatusUpdateOutcome> {
  return withOrderInventoryLock(async () => {
    const loadedOrders = isOrderDbConfigured()
      ? [await dbGetOrderById(orderId)].filter((order): order is ShopOrder => Boolean(order))
      : await loadMergedOrders();
    const store = readStore();
    if (isOrderDbConfigured()) store.orders = loadedOrders;
    const idx = store.orders.findIndex((o) => o.id === orderId);
    if (idx === -1) {
      throw new Error('Không tìm thấy đơn hàng.');
    }

    const existing = normalizeOrderRecord(store.orders[idx]);
    if (patch.expected_bill_version !== undefined) {
      if (
        !Number.isFinite(patch.expected_bill_version) ||
        Number(patch.expected_bill_version) !== Number(existing.bill_version || 1)
      ) {
        throw new Error(
          'CONCURRENT_ORDER_UPDATE: Đơn đã được cập nhật trên thiết bị khác. Vui lòng tải lại đơn trước khi lưu.'
        );
      }
    }
    if (patch.require_new_unpaid && (existing.status !== 'new' || existing.payment_status !== 'unpaid')) {
      throw new Error('ORDER_ALREADY_PAID: Đơn hàng đã được tiếp nhận hoặc đã thanh toán.');
    }

    const requestedStatus = patch.status;

    if (requestedStatus !== undefined && !VALID_ORDER_STATUSES.has(requestedStatus)) {
      throw new Error(`INVALID_STATUS: Trạng thái đơn "${requestedStatus}" không hợp lệ.`);
    }

    if (requestedStatus === 'completed' && patch.payment_status === 'paid') {
      throw new Error(
        'FULFILLMENT_CANNOT_COLLECT_PAYMENT: Hoàn tất phục vụ không được tự xác nhận đã thanh toán.'
      );
    }

    const isCancellingPaidOrder =
      requestedStatus === 'cancelled' &&
      existing.status !== 'cancelled' &&
      existing.payment_status === 'paid';
    if (isCancellingPaidOrder) {
      const refundReason = patch.refund_reason?.trim() || '';
      const cancelledReason = patch.cancelled_reason?.trim() || '';
      if (patch.payment_status !== 'refunded') {
        throw new Error(
          'PAID_ORDER_REQUIRES_EXPLICIT_REFUND: Đơn đã thanh toán phải được xác nhận hoàn tiền trước khi hủy.'
        );
      }
      if (!refundReason) throw new Error('REFUND_REASON_REQUIRED');
      if (refundReason.length > 500 || cancelledReason.length > 500) {
        throw new Error('REASON_TOO_LONG');
      }
    }

    // State machine guard: completed order cannot revert backward to 'new'
    if (existing.status === 'completed' && requestedStatus === 'new') {
      throw new Error(
        'INVALID_STATE_TRANSITION: Đơn hàng đã hoàn tất không thể chuyển ngược về trạng thái mới.'
      );
    }

    // Lock item, discount, and table modifications once an order is already paid
    const isChangingItems = Array.isArray(patch.items);
    const isChangingDiscount =
      patch.discount_amount !== undefined &&
      Number(patch.discount_amount) !== getStoredManualDiscountAmount(existing);
    const isChangingTableId =
      patch.table_id !== undefined &&
      (patch.table_id?.trim() || null) !== (existing.table_id || null);
    const isChangingTableCode =
      patch.table_id === undefined &&
      patch.table_code !== undefined &&
      (patch.table_code?.trim() || '') !== '';
    const isChangingTableLabel =
      patch.table_id === undefined &&
      patch.table_code === undefined &&
      patch.table_label !== undefined &&
      patch.table_label.trim() !== '' &&
      patch.table_label.trim() !== existing.table_label;

    if (
      existing.payment_status !== 'unpaid' &&
      (isChangingItems ||
        isChangingDiscount ||
        isChangingTableId ||
        isChangingTableCode ||
        isChangingTableLabel)
    ) {
      throw new Error(
        'ORDER_ALREADY_PAID: Không thể sửa món, bàn hoặc giảm giá khi đơn hàng đã thanh toán.'
      );
    }

    // Payment idempotency: if already paid and patch is a duplicate payment collection request, return existing
    if (
      existing.payment_status === 'paid' &&
      patch.payment_status === 'paid' &&
      (requestedStatus === undefined || requestedStatus === existing.status) &&
      patch.workflow_step_id === undefined &&
      !isChangingItems &&
      !isChangingDiscount &&
      !isChangingTableId &&
      !isChangingTableCode &&
      patch.table_label === undefined &&
      patch.customer_note === undefined
    ) {
      return {
        order: existing,
        previousOrder: existing,
        changed: false,
        becamePaid: false,
        becameRefunded: false,
      };
    }

    let nextTableId: string | null = existing.table_id ?? null;
    let nextTableLabel: string = existing.table_label;

    if (patch.table_id !== undefined) {
      const requestedTableId = (patch.table_id ?? '').trim();
      if (!requestedTableId) {
        const requestedLabel = (patch.table_label ?? '').trim();
        if (patch.require_table_qr_sig && existing.table_id) {
          throw new Error(
            'MISSING_TABLE_QR_SIGNATURE: Không thể thay đổi hoặc gỡ bàn của đơn hàng khi thiếu mã xác thực QR bàn.'
          );
        }
        if (requestedLabel) {
          const resolved = await dbResolveOrderTableIdentity({
            shop_id: existing.shop_id,
            table_label: requestedLabel,
            table_qr_sig: patch.table_qr_sig,
            require_table_qr_sig:
              Boolean(patch.require_table_qr_sig) && !isTakeawayTableLabel(requestedLabel),
            dbClient: isOrderDbConfigured() ? getActiveDbClient() : undefined,
          });
          nextTableId = resolved.table_id;
          nextTableLabel = resolved.table_label;
        } else {
          nextTableId = null;
          nextTableLabel = existing.table_id ? 'Mang về' : existing.table_label || 'Mang về';
        }
      } else if (
        requestedTableId !== (existing.table_id || '') ||
        (patch.table_qr_sig !== undefined && patch.table_qr_sig !== null)
      ) {
        const resolved = await dbResolveOrderTableIdentity({
          shop_id: existing.shop_id,
          table_id: requestedTableId,
          table_qr_sig: patch.table_qr_sig,
          require_table_qr_sig: patch.require_table_qr_sig,
          dbClient: isOrderDbConfigured() ? getActiveDbClient() : undefined,
        });
        nextTableId = resolved.table_id;
        nextTableLabel =
          resolved.table_id && existing.table_id && resolved.table_id === existing.table_id
            ? existing.table_label
            : resolved.table_label;
      }
    } else if (isChangingTableCode) {
      const resolved = await dbResolveOrderTableIdentity({
        shop_id: existing.shop_id,
        table_code: patch.table_code,
        table_qr_sig: patch.table_qr_sig,
        require_table_qr_sig: patch.require_table_qr_sig,
        dbClient: isOrderDbConfigured() ? getActiveDbClient() : undefined,
      });
      nextTableId = resolved.table_id;
      nextTableLabel =
        resolved.table_id && existing.table_id && resolved.table_id === existing.table_id
          ? existing.table_label
          : resolved.table_label;
    } else if (isChangingTableLabel) {
      const requestedLabel = (patch.table_label ?? '').trim();
      if (patch.require_table_qr_sig && existing.table_id) {
        throw new Error(
          'MISSING_TABLE_QR_SIGNATURE: Không thể thay đổi bàn của đơn hàng khi thiếu mã xác thực QR bàn.'
        );
      }
      const resolved = await dbResolveOrderTableIdentity({
        shop_id: existing.shop_id,
        table_label: patch.table_label,
        table_qr_sig: patch.table_qr_sig,
        require_table_qr_sig:
          Boolean(patch.require_table_qr_sig) &&
          !(existing.table_id === null && isTakeawayTableLabel(requestedLabel)),
        dbClient: isOrderDbConfigured() ? getActiveDbClient() : undefined,
      });
      nextTableId = resolved.table_id;
      nextTableLabel =
        resolved.table_id && existing.table_id && resolved.table_id === existing.table_id
          ? existing.table_label
          : resolved.table_label;
    }

    const loaded = await loadShopCatalogAndTheme(existing.shop_id);
    const itemMap = loaded.itemMap;
    if (isOrderDbConfigured()) for (const item of itemMap.values()) {
      store.inventory[item.id] = { stock_quantity: item.stock_quantity ?? null, sold_count: Number(item.sold_count || 0) };
    }

    const hasOtherFieldMutations = Boolean(
      isChangingItems ||
        isChangingDiscount ||
        isChangingTableId ||
        isChangingTableCode ||
        isChangingTableLabel ||
        patch.payment_status !== undefined ||
        patch.payment_method !== undefined ||
        patch.customer_note !== undefined ||
        patch.cancelled_reason !== undefined ||
        patch.refund_reason !== undefined
    );
    const workflowMutation = resolveOrderWorkflowMutation({
      existingOrder: existing,
      requestedStatus: patch.status,
      requestedWorkflowStepId: patch.workflow_step_id,
      themeConfig: loaded.themeConfig,
      hasOtherFieldMutations,
    });
    const nextStatus = workflowMutation.nextStatus;
    const nextWorkflowStepId = workflowMutation.nextWorkflowStepId;
    if (existing.status === 'cancelled' && nextStatus === 'completed') {
      throw new Error(
        'CANCELLED_ORDER_CANNOT_COMPLETE: Không thể hoàn tất đơn hàng đã hủy.'
      );
    }

    const restoredItemIds: string[] = [];
    const zeroedItemIds: string[] = [];
    let pendingInventory: Record<string, InventoryMeta> | null = null;
    let nextItems = existing.items;
    let nextSubtotalAmount = Number(
      existing.subtotal_amount ?? existing.total_amount ?? 0
    );
    let nextDiscountAmount = Number(existing.discount_amount || 0);
    let nextPromoDiscountAmount = existing.promo_discount_amount;
    let nextManualDiscountAmount = existing.manual_discount_amount;
    let nextTotalAmount = Number(existing.total_amount || 0);
    let nextBillVersion = Number(existing.bill_version || 1);
    let nextWasteRecorded = existing.waste_recorded;

    // Case A: Updating the items list of an order
    if (Array.isArray(patch.items)) {
      const alreadyReservedQuantities = new Map<string, number>();
      if (existing.status !== 'cancelled') {
        for (const line of existing.items || []) {
          alreadyReservedQuantities.set(
            line.item_id,
            (alreadyReservedQuantities.get(line.item_id) || 0) +
              Number(line.quantity || 0)
          );
        }
      }
      let validatedNewItems = validateAndPriceOrderLines(
        patch.items,
        existing.shop_id,
        itemMap,
        {
          preserveStaffLineDiscountMeta: patch.canApplyDiscount !== false,
          allowUnavailableItemQuantities: alreadyReservedQuantities,
        }
      );
      if (patch.canApplyDiscount !== true) {
        validatedNewItems = preserveUnchangedOrderLineDiscounts(
          existing.items || [],
          validatedNewItems
        );
      }

      // 1. Temporarily restore old quantities into a working copy of inventory (if order was active)
      const workingInventory: Record<string, InventoryMeta> = JSON.parse(
        JSON.stringify(store.inventory)
      );

      if (existing.status !== 'cancelled') {
        for (const oldLine of existing.items || []) {
          const meta = workingInventory[oldLine.item_id];
          if (meta) {
            meta.stock_quantity =
              meta.stock_quantity !== null
                ? meta.stock_quantity + Number(oldLine.quantity || 1)
                : null;
            meta.sold_count = Math.max(
              0,
              (meta.sold_count || 0) - Number(oldLine.quantity || 1)
            );
          }
        }
      }

      // 2. Check aggregated stock availability for new items & deduct if nextStatus is active
      if (nextStatus !== 'cancelled') {
        const demandByItem = assertAggregatedStockAvailable(
          validatedNewItems,
          workingInventory,
          itemMap,
          alreadyReservedQuantities
        );

        for (const [itemId, totalQty] of demandByItem.entries()) {
          const prev = workingInventory[itemId] || {
            stock_quantity: null,
            sold_count: 0,
          };
          const nextStock =
            prev.stock_quantity !== null
              ? Math.max(0, prev.stock_quantity - totalQty)
              : null;
          workingInventory[itemId] = {
            stock_quantity: nextStock,
            sold_count: (prev.sold_count || 0) + totalQty,
          };
        }
      }

      // Determine restored vs zeroed items after commit
      for (const [itemId, nextMeta] of Object.entries(workingInventory)) {
        const prevMeta = store.inventory[itemId];
        if (
          prevMeta?.stock_quantity === 0 &&
          (nextMeta.stock_quantity ?? 0) > 0
        ) {
          restoredItemIds.push(itemId);
        } else if (nextMeta.stock_quantity === 0) {
          zeroedItemIds.push(itemId);
        }
      }
      pendingInventory = workingInventory;
      nextItems = validatedNewItems;

      nextSubtotalAmount = nextItems.reduce(
        (sum, line) =>
          sum +
          (Number(line.unit_price || 0) + Number(line.extra_price || 0)) *
            line.quantity,
        0
      );
      const existingManualDiscountAmount = getStoredManualDiscountAmount(existing);
      const preservedOrderManualDiscountAmount = Math.max(
        0,
        existingManualDiscountAmount -
          calculateLineManualDiscountAmount(existing.items || [])
      );
      const requestedDiscount =
        patch.discount_amount !== undefined
          ? Number(patch.discount_amount)
          : preservedOrderManualDiscountAmount;
      if (!Number.isFinite(requestedDiscount) || requestedDiscount < 0) {
        throw new Error('INVALID_DISCOUNT: Số tiền giảm giá không hợp lệ.');
      }
      nextManualDiscountAmount = Math.max(0, Math.round(
        patch.discount_amount !== undefined && patch.canApplyDiscount === false
          ? preservedOrderManualDiscountAmount
          : requestedDiscount
      ));
      nextDiscountAmount = nextManualDiscountAmount;
      nextTotalAmount = Math.max(0, nextSubtotalAmount - nextDiscountAmount);
      nextBillVersion += 1;
    } else if (patch.discount_amount !== undefined) {
      // Updating discount_amount without changing items
      const requestedDiscount = Number(patch.discount_amount);
      if (!Number.isFinite(requestedDiscount) || requestedDiscount < 0) {
        throw new Error('INVALID_DISCOUNT: Số tiền giảm giá không hợp lệ.');
      }
      nextSubtotalAmount = nextItems.reduce(
        (sum, line) =>
          sum +
          (Number(line.unit_price || 0) + Number(line.extra_price || 0)) *
            line.quantity,
        0
      );
      const existingManualDiscountAmount = getStoredManualDiscountAmount(existing);
      nextManualDiscountAmount = Math.max(0, Math.round(
        patch.canApplyDiscount === false
          ? existingManualDiscountAmount
          : requestedDiscount
      ));
      nextDiscountAmount = nextManualDiscountAmount;
      nextTotalAmount = Math.max(0, nextSubtotalAmount - nextDiscountAmount);
      if (
        patch.canApplyDiscount !== false &&
        nextManualDiscountAmount !== existingManualDiscountAmount
      ) {
        nextBillVersion += 1;
      }
    }

    if (isChangingItems || patch.discount_amount !== undefined) {
      const existingManualDiscountAmount = getStoredManualDiscountAmount(existing);
      const preservedOrderManualDiscountAmount = Math.max(
        0,
        existingManualDiscountAmount -
          calculateLineManualDiscountAmount(existing.items || [])
      );
      const requestedManualDiscountAmount =
        patch.discount_amount !== undefined && patch.canApplyDiscount !== false
          ? Number(patch.discount_amount)
          : preservedOrderManualDiscountAmount;
      const shouldApplyShopPromotions =
        patch.apply_shop_promotions ??
        Boolean(existing.discount_code || existing.promo_discount_amount);
      const quote = computeSharedOrderQuote({
        lines: nextItems, themeConfig: loaded.themeConfig,
        applyShopPromotions: shouldApplyShopPromotions,
        // POS edits send false to keep the promotion already recorded on this order,
        // even if its configured promotion has expired since checkout.
        preservedPromoDiscountAmount:
          patch.apply_shop_promotions === false
            ? getStoredPromoDiscountAmount(existing)
            : undefined,
        discountCode: existing.discount_code,
        manualOrderDiscountAmount: requestedManualDiscountAmount,
        // Changed incoming discounts were rejected at the route permission boundary;
        // keep already authorized discounts when an editor lacks discount.apply.
        canApplyManualDiscount: true,
      });
      nextSubtotalAmount = quote.subtotal_amount; nextDiscountAmount = quote.discount_amount;
      nextPromoDiscountAmount = quote.promo_discount_amount; nextManualDiscountAmount = quote.manual_discount_amount;
      nextTotalAmount = quote.total_amount;
    }

    if (
      !Array.isArray(patch.items) &&
      existing.status !== 'cancelled' &&
      nextStatus === 'cancelled'
    ) {
      // Case B: Cancelling an active order -> check restock_items policy (default true; false records kitchen waste without restoring stock)
      const shouldRestock = patch.restock_items !== false;
      nextWasteRecorded = !shouldRestock;
      if (shouldRestock) {
        for (const line of existing.items) {
          const meta = store.inventory[line.item_id];
          if (meta) {
            const wasZero = meta.stock_quantity === 0;
            meta.stock_quantity =
              meta.stock_quantity !== null
                ? meta.stock_quantity + line.quantity
                : null;
            meta.sold_count = Math.max(
              0,
              (meta.sold_count || 0) - line.quantity
            );
            if (wasZero && (meta.stock_quantity ?? 0) > 0) {
              restoredItemIds.push(line.item_id);
            }
          }
        }
      }
    } else if (
      !Array.isArray(patch.items) &&
      existing.status === 'cancelled' &&
      nextStatus !== 'cancelled'
    ) {
      // Case C (P1 #9 Fix): Re-opening a cancelled order MUST re-verify and re-deduct stock if it was restored on cancel
      if (!existing.waste_recorded) {
        const demandByItem = assertAggregatedStockAvailable(
          existing.items,
          store.inventory,
          itemMap
        );

        for (const [itemId, totalQty] of demandByItem.entries()) {
          const prev = store.inventory[itemId] || {
            stock_quantity: null,
            sold_count: 0,
          };
          const nextStock =
            prev.stock_quantity !== null
              ? Math.max(0, prev.stock_quantity - totalQty)
              : null;
          store.inventory[itemId] = {
            stock_quantity: nextStock,
            sold_count: (prev.sold_count || 0) + totalQty,
          };
          if (nextStock === 0) {
            zeroedItemIds.push(itemId);
          }
        }
      }
      nextWasteRecorded = false;
    }

    const nowIso = new Date().toISOString();

    const nextPaymentStatus: OrderPaymentStatus =
      patch.payment_status !== undefined
        ? patch.payment_status
        : existing.payment_status;

    if (!VALID_PAYMENT_STATUSES.has(nextPaymentStatus)) {
      throw new Error(
        `INVALID_PAYMENT_STATUS: Trạng thái thanh toán "${nextPaymentStatus}" không hợp lệ.`
      );
    }

    assertPaymentTransition(existing, nextStatus, nextPaymentStatus);
    if (patch.expected_total !== undefined && Number(patch.expected_total) !== nextTotalAmount) {
      throw new Error('PRICE_CHANGED: Tổng tiền đã thay đổi, vui lòng tải lại đơn.');
    }

    const becamePaid =
      existing.payment_status !== 'paid' && nextPaymentStatus === 'paid';
    const becameRefunded =
      existing.payment_status !== 'refunded' &&
      nextPaymentStatus === 'refunded';

    const updated: ShopOrder = {
      ...existing,
      table_id: nextTableId,
      table_label: nextTableLabel,
      customer_note:
        patch.customer_note !== undefined
          ? patch.customer_note.trim()
          : existing.customer_note,
      items: nextItems,
      subtotal_amount: nextSubtotalAmount,
      discount_amount: nextDiscountAmount,
      promo_discount_amount: nextPromoDiscountAmount,
      manual_discount_amount: nextManualDiscountAmount,
      total_amount: nextTotalAmount,
      bill_version: nextBillVersion,
      status: nextStatus,
      workflow_step_id: nextWorkflowStepId,
      payment_method: patch.payment_method || existing.payment_method,
      payment_status: nextPaymentStatus,
      payment_idempotency_key:
        patch.payment_idempotency_key?.trim() ||
        existing.payment_idempotency_key ||
        (becamePaid
          ? `pay-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
          : undefined),
      paid_at: becamePaid ? nowIso : existing.paid_at,
      paid_by: patch.paid_by || existing.paid_by,
      refunded_at: becameRefunded ? nowIso : existing.refunded_at,
      refund_reason:
        patch.refund_reason ||
        (becameRefunded ? patch.cancelled_reason : undefined) ||
        existing.refund_reason,
      refunded_by: patch.refunded_by || existing.refunded_by,
      cancelled_reason:
        patch.cancelled_reason !== undefined
          ? patch.cancelled_reason
          : existing.cancelled_reason,
      waste_recorded: nextWasteRecorded,
      updated_at: nowIso,
    };

    if (nextStatus === 'cancelled' && existing.status !== 'cancelled') updated.waste_recorded = patch.restock_items === false;
    const inventoryDeltas = orderInventoryDelta(existing, updated);
    const hasStateChange = hasBusinessStateChanged(existing, updated);
    if (!hasStateChange && inventoryDeltas.length === 0) {
      return {
        order: existing,
        previousOrder: existing,
        changed: false,
        becamePaid: false,
        becameRefunded: false,
      };
    }

    if (isOrderDbConfigured()) {
      const deltasForCommit =
        existing.status !== 'cancelled' && nextStatus === 'cancelled'
          ? inventoryDeltas.filter(
              ({ item_id, delta }) => delta >= 0 || itemMap.has(item_id)
            )
          : inventoryDeltas;
      const committed = await orderRpc('update_order_with_inventory', {
        p_order_id: orderId, p_order: updated, p_inventory_deltas: deltasForCommit,
        p_guards: { expected_updated_at: existing.updated_at, expected_bill_version: existing.bill_version,
          expected_status: existing.status, expected_payment_status: existing.payment_status,
          require_new_unpaid: Boolean(patch.require_new_unpaid) },
      });
      if (pendingInventory) store.inventory = pendingInventory;
      const committedOrder = normalizeOrderRecord(committed as ShopOrder);
      return {
        order: committedOrder,
        previousOrder: existing,
        changed: hasBusinessStateChanged(existing, committedOrder),
        becamePaid,
        becameRefunded,
      };
    }

    if (pendingInventory) store.inventory = pendingInventory;
    store.orders[idx] = updated;
    writeStore(store);

    await upsertOrderToSupabaseSafe(updated);
    try {
      const sb = getActiveDbClient();
      if (restoredItemIds.length > 0) {
        await Promise.all(
          restoredItemIds.map((id) =>
            sb.from('items').update({ is_available: true }).eq('id', id)
          )
        );
      }
      if (zeroedItemIds.length > 0) {
        await Promise.all(
          zeroedItemIds.map((id) =>
            sb.from('items').update({ is_available: false }).eq('id', id)
          )
        );
      }
    } catch {
      // ignore if offline or 002 migration not yet run
    }

    return {
      order: updated,
      previousOrder: existing,
      changed: hasStateChange,
      becamePaid,
      becameRefunded,
    };
  });
}

export async function dbUpdateOrderStatus(
  orderId: string,
  patch: OrderStatusUpdatePatch
): Promise<ShopOrder> {
  const result = await dbUpdateOrderStatusWithOutcome(orderId, patch);
  return result.order;
}

async function resolveTargetManagedTableId(
  shopId: string,
  explicitTableId?: string | null,
  tableLabelOrCode?: string | null
): Promise<string | null> {
  const cleanExplicitId = (explicitTableId ?? '').trim();
  if (cleanExplicitId) return cleanExplicitId;

  const cleanNeedle = (tableLabelOrCode ?? '').trim().toLowerCase();
  if (!cleanNeedle) return null;

  try {
    const allTables = await dbGetShopTables(shopId, {
      includeInactive: true,
      includeArchived: true,
      dbClient: isOrderDbConfigured() ? getActiveDbClient() : undefined,
    });
    const byId = allTables.find((t) => t.id.trim().toLowerCase() === cleanNeedle);
    if (byId) return byId.id;

    const byActiveNameOrCode = allTables.find(
      (t) =>
        !t.is_archived &&
        (t.name.trim().toLowerCase() === cleanNeedle ||
          t.table_code.trim().toLowerCase() === cleanNeedle)
    );
    if (byActiveNameOrCode) return byActiveNameOrCode.id;
  } catch {
    // fallback if shop_tables unavailable
  }
  return null;
}

export async function dbGetTableBill(params: {
  shop_id: string;
  table_id?: string | null;
  table_label?: string;
  session_id?: string;
}): Promise<TableBillSummary> {
  const shopOrders = await dbGetShopOrders(params.shop_id);
  const targetSession = params.session_id?.trim();
  const targetTable = params.table_label?.trim().toLowerCase();
  const resolvedTableId = !targetSession
    ? await resolveTargetManagedTableId(
        params.shop_id,
        params.table_id,
        params.table_label
      )
    : null;

  const matchingOrders = shopOrders
    .filter((o) => {
      if (o.status === 'cancelled') return false;
      if (o.payment_status !== 'unpaid') return false;
      if (targetSession) {
        return o.session_id === targetSession;
      }
      if (resolvedTableId) {
        return o.table_id === resolvedTableId;
      }
      if (targetTable) {
        return !o.table_id && o.table_label.trim().toLowerCase() === targetTable;
      }
      return false;
    })
    .sort(
      (a, b) =>
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
    );

  const combinedMap = new Map<string, OrderLineItem>();
  let subtotalAmount = 0;
  let discountAmount = 0;
  let totalAmount = 0;
  let billVersion = 0;

  for (const ord of matchingOrders) {
    subtotalAmount += Number(ord.subtotal_amount ?? ord.total_amount ?? 0);
    discountAmount += Number(ord.discount_amount || 0);
    totalAmount += Number(ord.total_amount || 0);
    billVersion += Number(ord.bill_version || 1);

    for (const line of ord.items || []) {
      const choicesKey = (line.selected_choices || [])
        .map((c) => `${c.group_id || ''}:${c.id || c.label_vi}`)
        .sort()
        .join('|');
      const tagsKey = (line.quick_tags || []).slice().sort().join('|');
      const key = `${line.item_id}::${line.unit_price}::${line.extra_price || 0}::${choicesKey}::${tagsKey}`;
      const prev = combinedMap.get(key);
      if (prev) {
        prev.quantity += line.quantity;
      } else {
        combinedMap.set(key, { ...line });
      }
    }
  }

  const allPaid =
    matchingOrders.length > 0 &&
    matchingOrders.every((o) => o.payment_status === 'paid');
  const allRefunded =
    matchingOrders.length > 0 &&
    matchingOrders.every((o) => o.payment_status === 'refunded');

  return {
    shop_id: params.shop_id,
    table_id: matchingOrders[0]?.table_id ?? resolvedTableId ?? null,
    table_label:
      matchingOrders[0]?.table_label || params.table_label || 'Bàn khách',
    session_id:
      targetSession ||
      matchingOrders[0]?.session_id ||
      `sess-${params.shop_id}`,
    order_ids: matchingOrders.map((o) => o.id),
    order_codes: matchingOrders.map((o) => o.order_code),
    orders: matchingOrders,
    combined_items: Array.from(combinedMap.values()),
    subtotal_amount: subtotalAmount,
    discount_amount: discountAmount,
    total_amount: totalAmount,
    payment_status: allPaid ? 'paid' : allRefunded ? 'refunded' : 'unpaid',
    bill_version: Math.max(1, billVersion),
    created_at: matchingOrders[0]?.created_at || new Date().toISOString(),
    updated_at:
      matchingOrders[matchingOrders.length - 1]?.updated_at ||
      new Date().toISOString(),
  };
}

export async function dbSettleTableBill(params: {
  shop_id: string;
  table_id?: string | null;
  table_label?: string;
  session_id?: string;
  payment_method: PaymentMethod;
  payment_idempotency_key?: string;
  paid_by?: string;
  markCompleted?: boolean;
  expected_total?: number;
  expected_bill_version?: number;
}): Promise<TableBillSummary> {
  return withOrderInventoryLock(async () => {
    const effectiveTableLookup =
      (params.table_id ?? '').trim() || params.table_label || null;

    if (
      params.expected_total !== undefined &&
      (typeof params.expected_total !== 'number' ||
        !Number.isFinite(params.expected_total) ||
        params.expected_total < 0)
    ) {
      throw new Error('INVALID_EXPECTED_TOTAL: Tổng tiền kỳ vọng không hợp lệ.');
    }

    if (
      params.expected_bill_version !== undefined &&
      (typeof params.expected_bill_version !== 'number' ||
        !Number.isInteger(params.expected_bill_version) ||
        params.expected_bill_version < 1)
    ) {
      throw new Error('INVALID_EXPECTED_BILL_VERSION: Phiên bản bill kỳ vọng không hợp lệ.');
    }

    if (isOrderDbConfigured()) {
      const rows = await orderRpc('settle_table_bill_atomic', {
        p_shop_id: params.shop_id,
        p_session_id: params.session_id || null,
        p_table_label: effectiveTableLookup,
        p_payment_method: params.payment_method,
        p_paid_by: params.paid_by || null,
        p_payment_idempotency_key: params.payment_idempotency_key || `table-${randomUUID()}`,
        p_mark_completed: Boolean(params.markCompleted),
        p_now: new Date().toISOString(),
        p_expected_total: params.expected_total ?? null,
        p_expected_bill_version: params.expected_bill_version ?? null,
      });
      if (!Array.isArray(rows)) throw new Error('DB_COMMIT_FAILED: Phản hồi bill không hợp lệ');
      return summarizeSettledOrders(params.shop_id, rows.map(normalizeOrderRecord));
    }

    const targetSession = params.session_id?.trim();
    const targetTableLookup = effectiveTableLookup?.trim();
    if (!targetSession && !targetTableLookup) {
      throw new Error(
        'TABLE_BILL_EMPTY: Vui lòng cung cấp session_id hoặc table_label để tất toán bàn.'
      );
    }

    await loadMergedOrders(params.shop_id);
    const store = readStore();
    const targetTable = params.table_label?.trim().toLowerCase();
    const resolvedTableId = !targetSession
      ? await resolveTargetManagedTableId(
          params.shop_id,
          params.table_id,
          params.table_label
        )
      : null;

    const replayKey = params.payment_idempotency_key?.trim();
    if (replayKey) {
      const replay = store.orders.filter(
        (order) =>
          order.shop_id === params.shop_id &&
          (order.payment_idempotency_key === replayKey ||
            order.payment_idempotency_key?.startsWith(`${replayKey}:`))
      );
      if (replay.length) {
        if (
          targetSession &&
          replay.some((order) => (order.session_id ?? '') !== targetSession)
        ) {
          throw new Error(
            'DUPLICATE_PAYMENT_IDEMPOTENCY_KEY: Mã khóa thanh toán gộp bàn đã được sử dụng cho phiên bàn khác.'
          );
        }

        if (
          !targetSession &&
          (resolvedTableId || targetTable) &&
          replay.some((order) =>
            resolvedTableId
              ? (order.table_id ?? '') !== resolvedTableId
              : (order.table_label ?? '').trim().toLowerCase() !== targetTable
          )
        ) {
          throw new Error(
            'DUPLICATE_PAYMENT_IDEMPOTENCY_KEY: Mã khóa thanh toán gộp bàn đã được sử dụng cho bàn khác.'
          );
        }

        return summarizeSettledOrders(params.shop_id, replay);
      }
    }
    const matchingIndices: number[] = [];
    for (let i = 0; i < store.orders.length; i++) {
      const o = store.orders[i];
      if (o.shop_id !== params.shop_id || o.status === 'cancelled' || o.payment_status !== 'unpaid') continue;
      if (targetSession && o.session_id === targetSession) {
        matchingIndices.push(i);
      } else if (!targetSession && resolvedTableId) {
        if (o.table_id === resolvedTableId) {
          matchingIndices.push(i);
        }
      } else if (
        !targetSession &&
        !resolvedTableId &&
        targetTable &&
        !o.table_id &&
        o.table_label.trim().toLowerCase() === targetTable
      ) {
        matchingIndices.push(i);
      }
    }

    if (matchingIndices.length === 0) {
      throw new Error(
        'TABLE_BILL_EMPTY: Không tìm thấy đơn hàng chưa thanh toán nào cho bàn này.'
      );
    }

    let currentTotalAmount = 0;
    let currentBillVersion = 0;
    for (const idx of matchingIndices) {
      const ord = normalizeOrderRecord(store.orders[idx]);
      currentTotalAmount += Number(ord.total_amount || 0);
      currentBillVersion += Number(ord.bill_version || 1);
    }
    currentBillVersion = Math.max(1, currentBillVersion);

    if (
      params.expected_bill_version !== undefined &&
      currentBillVersion !== params.expected_bill_version
    ) {
      throw new Error(
        `CONCURRENT_ORDER_UPDATE: Hóa đơn bàn đã thay đổi (phiên bản hiện tại ${currentBillVersion}, tổng ${currentTotalAmount}). Vui lòng tải lại bill trước khi thu tiền.`
      );
    }

    if (
      params.expected_total !== undefined &&
      currentTotalAmount !== params.expected_total
    ) {
      throw new Error(
        `PRICE_CHANGED: Tổng tiền hóa đơn bàn đã thay đổi từ ${params.expected_total} sang ${currentTotalAmount}. Vui lòng tải lại bill trước khi thu tiền.`
      );
    }

    const nowIso = new Date().toISOString();
    const batchPayKey =
      params.payment_idempotency_key?.trim() ||
      `pay-table-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    const updatedOrders: ShopOrder[] = [];
    for (const idx of matchingIndices) {
      const existing = normalizeOrderRecord(store.orders[idx]);
      if (existing.payment_status === 'paid') {
        updatedOrders.push(existing);
        continue;
      }
      const next: ShopOrder = {
        ...existing,
        status: params.markCompleted ? 'completed' : existing.status,
        payment_method: params.payment_method || existing.payment_method,
        payment_status: 'paid',
        payment_idempotency_key: `${batchPayKey}:${existing.id}`,
        paid_at: nowIso,
        paid_by: params.paid_by || existing.paid_by,
        updated_at: nowIso,
      };
      store.orders[idx] = next;
      updatedOrders.push(next);
    }

    writeStore(store);
    await Promise.all(
      updatedOrders.map((ord) => upsertOrderToSupabaseSafe(ord))
    );

    return summarizeSettledOrders(params.shop_id, updatedOrders);
  });
}

function summarizeSettledOrders(shopId: string, orders: ShopOrder[]): TableBillSummary {
  return { shop_id: shopId, session_id: orders[0]?.session_id || '',
    table_id: orders[0]?.table_id ?? null,
    table_label: orders[0]?.table_label || '',
    order_ids: orders.map((order) => order.id), order_codes: orders.map((order) => order.order_code), orders,
    combined_items: orders.flatMap((order) => order.items),
    subtotal_amount: orders.reduce((sum, order) => sum + (order.subtotal_amount ?? order.total_amount), 0),
    discount_amount: orders.reduce((sum, order) => sum + (order.discount_amount || 0), 0),
    total_amount: orders.reduce((sum, order) => sum + order.total_amount, 0),
    payment_status: orders.every((order) => order.payment_status === 'paid') ? 'paid' : 'unpaid',
    bill_version: orders.reduce((sum, order) => sum + (order.bill_version || 1), 0),
    created_at: orders[0]?.created_at || '', updated_at: orders.at(-1)?.updated_at || '' };
}

export async function dbRecordOrderPrint(
  orderId: string,
  ticketType: TicketPrintType
): Promise<{
  order: ShopOrder;
  ticketType: TicketPrintType;
  printCount: number;
  isReprint: boolean;
}> {
  return withOrderInventoryLock(async () => {
    const loadedOrders = isOrderDbConfigured()
      ? [await dbGetOrderById(orderId)].filter((order): order is ShopOrder => Boolean(order))
      : await loadMergedOrders();
    const store = readStore();
    if (isOrderDbConfigured()) store.orders = loadedOrders;
    const idx = store.orders.findIndex((o) => o.id === orderId);
    if (idx === -1) {
      throw new Error('Không tìm thấy đơn hàng.');
    }
    const existing = normalizeOrderRecord(store.orders[idx]);
    const nowIso = new Date().toISOString();

    const kitchenCount =
      (existing.kitchen_printed_count || 0) +
      (ticketType === 'kitchen' ? 1 : 0);
    const provisionalCount =
      (existing.provisional_printed_count || 0) +
      (ticketType === 'provisional' ? 1 : 0);
    const receiptCount =
      (existing.receipt_printed_count || 0) +
      (ticketType === 'receipt' ? 1 : 0);
    const labelCount =
      (existing.label_printed_count || 0) +
      (ticketType === 'label' ? 1 : 0);

    const printCount =
      ticketType === 'kitchen'
        ? kitchenCount
        : ticketType === 'provisional'
          ? provisionalCount
          : ticketType === 'label'
            ? labelCount
            : receiptCount;

    const updated: ShopOrder = {
      ...existing,
      print_count:
        kitchenCount + provisionalCount + receiptCount + labelCount,
      kitchen_printed_count: kitchenCount,
      provisional_printed_count: provisionalCount,
      receipt_printed_count: receiptCount,
      label_printed_count: labelCount,
      last_printed_at: nowIso,
      updated_at: nowIso,
    };

    if (isOrderDbConfigured()) {
      const committed = normalizeOrderRecord(await orderRpc('update_order_with_inventory', {
        p_order_id: orderId, p_order: updated, p_inventory_deltas: [],
        p_guards: { expected_updated_at: existing.updated_at, expected_bill_version: existing.bill_version },
      }) as ShopOrder);
      return { order: committed, ticketType, printCount, isReprint: printCount > 1 };
    }
    store.orders[idx] = updated;
    writeStore(store);
    await upsertOrderToSupabaseSafe(updated);

    return {
      order: updated,
      ticketType,
      printCount,
      isReprint: printCount > 1,
    };
  });
}

export function computeShopRevenueAndInventoryStats(
  shopId: string,
  enrichedItems: CatalogItem[],
  preloadedOrders?: ShopOrder[]
) {
  const shopOrders = (
    preloadedOrders ??
    readStore().orders.filter((o) => o.shop_id === shopId)
  ).map(normalizeOrderRecord);

  const todayVnKey = getVietnamDateKey();

  const validOrders = shopOrders.filter((o) => o.status !== 'cancelled');
  const paidOrders = validOrders.filter((o) => o.payment_status === 'paid');
  const unpaidOrders = validOrders.filter((o) => o.payment_status === 'unpaid');
  const refundedOrders = shopOrders.filter(
    (o) => o.payment_status === 'refunded'
  );
  const completedOrders = shopOrders.filter(
    (o) => o.status === 'completed' || o.payment_status === 'paid'
  );

  const todayValidOrders = validOrders.filter(
    (o) => getVietnamDateKey(o.created_at) === todayVnKey
  );
  const todayPaidOrders = paidOrders.filter(
    (o) => getVietnamDateKey(o.created_at) === todayVnKey
  );
  const todayUnpaidOrders = unpaidOrders.filter(
    (o) => getVietnamDateKey(o.created_at) === todayVnKey
  );
  const todayRefundedOrders = refundedOrders.filter(
    (o) => getVietnamDateKey(o.created_at) === todayVnKey
  );
  const todayCompletedOrders = completedOrders.filter(
    (o) => getVietnamDateKey(o.created_at) === todayVnKey
  );

  // Collected revenue strictly sums non-cancelled paid orders (F12 fix)
  const todayRevenue = todayPaidOrders.reduce(
    (sum, o) => sum + Number(o.total_amount || 0),
    0
  );
  const totalRevenue = paidOrders.reduce(
    (sum, o) => sum + Number(o.total_amount || 0),
    0
  );

  const todayGrossOrderAmount = todayValidOrders.reduce(
    (sum, o) => sum + Number(o.total_amount || 0),
    0
  );
  const todayUnpaidAmount = todayUnpaidOrders.reduce(
    (sum, o) => sum + Number(o.total_amount || 0),
    0
  );
  const todayRefundedAmount = todayRefundedOrders.reduce(
    (sum, o) => sum + Number(o.total_amount || 0),
    0
  );
  const totalRefundedAmount = refundedOrders.reduce(
    (sum, o) => sum + Number(o.total_amount || 0),
    0
  );

  const newOrdersCount = shopOrders.filter((o) => o.status === 'new').length;
  const preparingOrdersCount = shopOrders.filter(
    (o) => o.status === 'preparing'
  ).length;

  const avgOrderValue =
    paidOrders.length > 0 ? Math.round(totalRevenue / paidOrders.length) : 0;

  // 7-day daily revenue chart in Vietnam timezone (UTC+7) using collected paid orders
  const dailyRevenue7d: Array<{
    date: string;
    label: string;
    revenue: number;
    cashRevenue: number;
    vietqrRevenue: number;
    orders: number;
    orderCount: number;
  }> = [];

  const nowMs = Date.now();
  for (let i = 6; i >= 0; i--) {
    const targetDayMs = nowMs - i * 24 * 3600 * 1000;
    const dayKey = getVietnamDateKey(targetDayMs);
    const [, mm, dd] = dayKey.split('-');

    const dayPaidOrders = paidOrders.filter(
      (o) => getVietnamDateKey(o.created_at) === dayKey
    );
    const dayValidOrders = validOrders.filter(
      (o) => getVietnamDateKey(o.created_at) === dayKey
    );
    const rev = dayPaidOrders.reduce(
      (s, o) => s + Number(o.total_amount || 0),
      0
    );
    const cashRev = dayPaidOrders
      .filter((o) => o.payment_method === 'cash')
      .reduce((s, o) => s + Number(o.total_amount || 0), 0);
    const vietqrRev = dayPaidOrders
      .filter((o) => o.payment_method !== 'cash')
      .reduce((s, o) => s + Number(o.total_amount || 0), 0);

    dailyRevenue7d.push({
      date: dayKey,
      label: i === 0 ? `Hôm nay` : `${dd}/${mm}`,
      revenue: rev,
      cashRevenue: cashRev,
      vietqrRevenue: vietqrRev,
      orders: dayValidOrders.length,
      orderCount: dayValidOrders.length,
    });
  }

  // Payment method breakdown (VietQR vs Cash) across paid orders
  const vietqrOrders = paidOrders.filter((o) => o.payment_method !== 'cash');
  const cashOrders = paidOrders.filter((o) => o.payment_method === 'cash');
  const vietqrRevenueTotal = vietqrOrders.reduce(
    (s, o) => s + Number(o.total_amount || 0),
    0
  );
  const cashRevenueTotal = cashOrders.reduce(
    (s, o) => s + Number(o.total_amount || 0),
    0
  );
  const hasCollectedRevenue = paidOrders.length > 0 && totalRevenue > 0;
  const vietqrPct = hasCollectedRevenue
    ? Math.round((vietqrRevenueTotal / totalRevenue) * 100)
    : 0;
  const cashPct = hasCollectedRevenue ? Math.max(0, 100 - vietqrPct) : 0;

  const paymentBreakdown = {
    vietqr: {
      count: vietqrOrders.length,
      revenue: vietqrRevenueTotal,
      percentage: vietqrPct,
    },
    cash: {
      count: cashOrders.length,
      revenue: cashRevenueTotal,
      percentage: cashPct,
    },
  };

  // Order source breakdown (QR Table vs Counter POS)
  const qrTableOrders = paidOrders.filter((o) => o.source !== 'counter_pos');
  const counterPosOrders = paidOrders.filter((o) => o.source === 'counter_pos');
  const qrTableRevenue = qrTableOrders.reduce(
    (s, o) => s + Number(o.total_amount || 0),
    0
  );
  const counterPosRevenue = counterPosOrders.reduce(
    (s, o) => s + Number(o.total_amount || 0),
    0
  );
  const qrTablePct = hasCollectedRevenue
    ? Math.round((qrTableOrders.length / paidOrders.length) * 100)
    : 0;
  const counterPosPct = hasCollectedRevenue
    ? Math.max(0, 100 - qrTablePct)
    : 0;

  const sourceBreakdown = {
    qr_table: {
      count: qrTableOrders.length,
      revenue: qrTableRevenue,
      percentage: qrTablePct,
    },
    counter_pos: {
      count: counterPosOrders.length,
      revenue: counterPosRevenue,
      percentage: counterPosPct,
    },
  };

  // Peak hours breakdown (6 slots) in Vietnam timezone (UTC+7)
  const slotsDef = [
    { slot: '06h-09h', label: 'Sáng (6-9h)', minH: 6, maxH: 9 },
    { slot: '09h-12h', label: 'Trưa (9-12h)', minH: 9, maxH: 12 },
    { slot: '12h-15h', label: 'Chiều (12-15h)', minH: 12, maxH: 15 },
    { slot: '15h-18h', label: 'Xế (15-18h)', minH: 15, maxH: 18 },
    { slot: '18h-21h', label: 'Tối (18-21h)', minH: 18, maxH: 21 },
    { slot: '21h-24h', label: 'Đêm (21-24h)', minH: 21, maxH: 24 },
  ];

  const rawHourly = slotsDef.map((s) => {
    const matched = paidOrders.filter((o) => {
      const h = getVietnamHour(o.created_at);
      return h >= s.minH && h < s.maxH;
    });
    const rev = matched.reduce((acc, o) => acc + Number(o.total_amount || 0), 0);
    return {
      slot: s.slot,
      label: s.label,
      orders: matched.length,
      revenue: rev,
    };
  });

  const maxSlotRev = Math.max(...rawHourly.map((h) => h.revenue), 1);
  const hourlyBreakdown = rawHourly.map((h) => ({
    ...h,
    percentage:
      h.revenue > 0 ? Math.max(14, Math.round((h.revenue / maxSlotRev) * 100)) : 0,
  }));

  // Compute real item sold counts & revenue from validOrders so stats are never out of sync
  const orderSoldMap = new Map<string, { qty: number; rev: number }>();
  for (const ord of validOrders) {
    for (const line of ord.items || []) {
      const prev = orderSoldMap.get(line.item_id) || { qty: 0, rev: 0 };
      const lineQty = Number(line.quantity || 1);
      const lineRev =
        (Number(line.unit_price || 0) + Number(line.extra_price || 0)) * lineQty;
      orderSoldMap.set(line.item_id, {
        qty: prev.qty + lineQty,
        rev: prev.rev + lineRev,
      });
    }
  }

  const { lowStockItems, outOfStockItems, topSellingItems } =
    buildInventoryAndTopItemsStats(enrichedItems, orderSoldMap);

  return {
    todayRevenue,
    todayGrossOrderAmount,
    todayUnpaidAmount,
    todayRefundedAmount,
    totalRefundedAmount,
    todayOrdersCount: todayValidOrders.length,
    todayPaidOrdersCount: todayPaidOrders.length,
    todayCompletedCount: todayCompletedOrders.length,
    completedOrdersCount: completedOrders.length,
    paidOrdersCount: paidOrders.length,
    totalRevenue,
    totalOrdersCount: validOrders.length,
    newOrdersCount,
    preparingOrdersCount,
    avgOrderValue,
    lowStockCount: lowStockItems.length,
    outOfStockCount: outOfStockItems.length,
    lowStockItems,
    dailyRevenue7d,
    dailyRevenue7Days: dailyRevenue7d,
    paymentBreakdown,
    sourceBreakdown,
    hourlyBreakdown,
    topSellingItems,
  };
}

function buildInventoryAndTopItemsStats(
  enrichedItems: CatalogItem[],
  orderSoldMap: Map<string, { qty: number; rev: number }>
) {
  const lowStockItems = enrichedItems.filter(
    (i) =>
      i.stock_quantity !== null &&
      i.stock_quantity !== undefined &&
      i.stock_quantity > 0 &&
      i.stock_quantity <= 5
  );
  const outOfStockItems = enrichedItems.filter(
    (i) => !i.is_available || i.stock_quantity === 0
  );

  const topSellingItems = [...enrichedItems]
    .map((item) => {
      const fromOrders = orderSoldMap.get(item.id);
      const effectiveSold = Math.max(
        item.sold_count || 0,
        fromOrders?.qty || 0
      );
      const effectiveRev =
        fromOrders && fromOrders.qty >= (item.sold_count || 0)
          ? fromOrders.rev
          : effectiveSold * item.price;
      return {
        ...item,
        name_vi: item.name_i18n?.vi || 'Món',
        sold_count: effectiveSold,
        stock_quantity:
          item.stock_quantity === undefined ? null : item.stock_quantity,
        revenue: effectiveRev,
        estimated_revenue: effectiveRev,
      };
    })
    .sort((a, b) => (b.sold_count || 0) - (a.sold_count || 0))
    .slice(0, 5);

  return {
    lowStockItems,
    outOfStockItems,
    topSellingItems,
  };
}

const STATS_ORDER_PAGE_SIZE = 1000;
const STATS_ORDER_MAX_PAGES = 100;
const STATS_ORDER_SELECT_COLUMNS =
  'id,shop_id,status,payment_status,payment_method,source,total_amount,items,created_at,updated_at';

export interface PaginatedStatsFetchOptions {
  pageSize?: number;
  maxPages?: number;
}

export async function fetchAllShopOrdersPaginatedForStats(
  shopId: string,
  clientOverride?: SupabaseClient,
  options?: PaginatedStatsFetchOptions
): Promise<ShopOrder[]> {
  const sb = clientOverride ?? getActiveDbClient();
  const seenById = new Map<string, ShopOrder>();
  const pageSize = Math.max(
    1,
    Math.floor(options?.pageSize ?? STATS_ORDER_PAGE_SIZE)
  );
  const maxPages = Math.max(
    1,
    Math.floor(options?.maxPages ?? STATS_ORDER_MAX_PAGES)
  );

  for (let page = 0; page < maxPages; page++) {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    let query = sb
      .from('orders')
      .select(STATS_ORDER_SELECT_COLUMNS)
      .eq('shop_id', shopId)
      .order('created_at', { ascending: false });

    const rangeFn = (
      query as unknown as {
        range?: (start: number, end: number) => typeof query;
      }
    ).range;
    const supportsRange = typeof rangeFn === 'function';
    if (supportsRange) {
      query = rangeFn.call(query, from, to);
    }

    const { data, error } = await query;
    if (error || !Array.isArray(data)) {
      throw new Error(error?.message || 'DB_READ_FAILED');
    }

    for (const row of data) {
      const normalized = normalizeOrderRecord(row as Partial<ShopOrder>);
      if (!seenById.has(normalized.id)) {
        seenById.set(normalized.id, normalized);
      }
    }

    if (data.length < pageSize) {
      return Array.from(seenById.values());
    }

    if (!supportsRange) {
      throw new Error(
        'DB_STATS_PAGE_LIMIT_REACHED: Client does not support .range() pagination for a full order page; refusing to return truncated stats.'
      );
    }

    if (page === maxPages - 1) {
      throw new Error(
        'DB_STATS_PAGE_LIMIT_REACHED: Order history exceeded maximum fallback pagination pages; refusing to return truncated stats.'
      );
    }
  }

  return Array.from(seenById.values());
}

function isMissingStatsRpcError(error: {
  code?: string;
  message?: string;
} | null | undefined): boolean {
  if (!error) return false;
  const code = String(error.code || '').toUpperCase();
  const msg = String(error.message || '').toLowerCase();
  return (
    code === 'PGRST202' ||
    code === '42883' ||
    (msg.includes('get_shop_order_stats_summary') &&
      (msg.includes('not exist') ||
        msg.includes('could not find') ||
        msg.includes('schema cache')))
  );
}

function normalizeStatsFromRpcPayload(
  rawPayload: Record<string, unknown>,
  enrichedItems: CatalogItem[]
): ReturnType<typeof computeShopRevenueAndInventoryStats> {
  const orderSoldMap = new Map<string, { qty: number; rev: number }>();
  const rawItemSales = Array.isArray(rawPayload.itemSales)
    ? rawPayload.itemSales
    : [];
  for (const entry of rawItemSales) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const itemId = typeof record.item_id === 'string' ? record.item_id.trim() : '';
    if (!itemId) continue;
    orderSoldMap.set(itemId, {
      qty: Math.max(0, Number(record.qty || 0)),
      rev: Math.max(0, Number(record.rev || 0)),
    });
  }

  const { lowStockItems, outOfStockItems, topSellingItems } =
    buildInventoryAndTopItemsStats(enrichedItems, orderSoldMap);

  const dailyRevenue7d = Array.isArray(rawPayload.dailyRevenue7d)
    ? rawPayload.dailyRevenue7d.map((rawDay) => {
        const day = (rawDay || {}) as Record<string, unknown>;
        const ordersCount = Math.max(
          0,
          Number(day.orderCount ?? day.orders ?? 0)
        );
        return {
          date: String(day.date || ''),
          label: String(day.label || ''),
          revenue: Math.max(0, Number(day.revenue || 0)),
          cashRevenue: Math.max(0, Number(day.cashRevenue || 0)),
          vietqrRevenue: Math.max(0, Number(day.vietqrRevenue || 0)),
          orders: ordersCount,
          orderCount: ordersCount,
        };
      })
    : [];

  const paidOrdersCount = Math.max(0, Number(rawPayload.paidOrdersCount || 0));
  const totalRevenue = Math.max(0, Number(rawPayload.totalRevenue || 0));
  const hasCollectedRevenue = paidOrdersCount > 0 && totalRevenue > 0;

  const rawPayment = (rawPayload.paymentBreakdown || {}) as Record<
    string,
    Record<string, unknown>
  >;
  const vietqrCount = Math.max(0, Number(rawPayment.vietqr?.count || 0));
  const vietqrRevenue = Math.max(0, Number(rawPayment.vietqr?.revenue || 0));
  const cashCount = Math.max(0, Number(rawPayment.cash?.count || 0));
  const cashRevenue = Math.max(0, Number(rawPayment.cash?.revenue || 0));
  const hasPaymentRevenue =
    hasCollectedRevenue || vietqrRevenue + cashRevenue > 0;
  const vietqrPct = hasPaymentRevenue
    ? Number(
        rawPayment.vietqr?.percentage ??
          Math.round(
            (vietqrRevenue /
              Math.max(totalRevenue, vietqrRevenue + cashRevenue, 1)) *
              100
          )
      )
    : 0;
  const cashPct = hasPaymentRevenue
    ? Number(rawPayment.cash?.percentage ?? Math.max(0, 100 - vietqrPct))
    : 0;
  const paymentBreakdown = {
    vietqr: {
      count: vietqrCount,
      revenue: vietqrRevenue,
      percentage: vietqrPct,
    },
    cash: {
      count: cashCount,
      revenue: cashRevenue,
      percentage: cashPct,
    },
  };

  const rawSource = (rawPayload.sourceBreakdown || {}) as Record<
    string,
    Record<string, unknown>
  >;
  const qrTableCount = Math.max(0, Number(rawSource.qr_table?.count || 0));
  const qrTableRevenue = Math.max(0, Number(rawSource.qr_table?.revenue || 0));
  const counterPosCount = Math.max(
    0,
    Number(rawSource.counter_pos?.count || 0)
  );
  const counterPosRevenue = Math.max(
    0,
    Number(rawSource.counter_pos?.revenue || 0)
  );
  const hasSourceOrders =
    (hasCollectedRevenue || qrTableRevenue + counterPosRevenue > 0) &&
    (paidOrdersCount > 0 || qrTableCount + counterPosCount > 0);
  const qrTablePct = hasSourceOrders
    ? Number(
        rawSource.qr_table?.percentage ??
          Math.round(
            (qrTableCount /
              Math.max(paidOrdersCount, qrTableCount + counterPosCount, 1)) *
              100
          )
      )
    : 0;
  const counterPosPct = hasSourceOrders
    ? Number(rawSource.counter_pos?.percentage ?? Math.max(0, 100 - qrTablePct))
    : 0;
  const sourceBreakdown = {
    qr_table: {
      count: qrTableCount,
      revenue: qrTableRevenue,
      percentage: qrTablePct,
    },
    counter_pos: {
      count: counterPosCount,
      revenue: counterPosRevenue,
      percentage: counterPosPct,
    },
  };

  const hourlyBreakdown = Array.isArray(rawPayload.hourlyBreakdown)
    ? rawPayload.hourlyBreakdown.map((rawSlot) => {
        const slot = (rawSlot || {}) as Record<string, unknown>;
        const orders = Math.max(0, Number(slot.orders || 0));
        const revenue = Math.max(0, Number(slot.revenue || 0));
        return {
          slot: String(slot.slot || ''),
          label: String(slot.label || ''),
          orders,
          revenue,
          percentage:
            revenue > 0 ? Math.max(14, Number(slot.percentage || 14)) : 0,
        };
      })
    : [];

  return {
    todayRevenue: Math.max(0, Number(rawPayload.todayRevenue || 0)),
    todayGrossOrderAmount: Math.max(
      0,
      Number(rawPayload.todayGrossOrderAmount || 0)
    ),
    todayUnpaidAmount: Math.max(0, Number(rawPayload.todayUnpaidAmount || 0)),
    todayRefundedAmount: Math.max(
      0,
      Number(rawPayload.todayRefundedAmount || 0)
    ),
    totalRefundedAmount: Math.max(
      0,
      Number(rawPayload.totalRefundedAmount || 0)
    ),
    todayOrdersCount: Math.max(0, Number(rawPayload.todayOrdersCount || 0)),
    todayPaidOrdersCount: Math.max(
      0,
      Number(rawPayload.todayPaidOrdersCount || 0)
    ),
    todayCompletedCount: Math.max(
      0,
      Number(rawPayload.todayCompletedCount || 0)
    ),
    completedOrdersCount: Math.max(
      0,
      Number(rawPayload.completedOrdersCount || 0)
    ),
    paidOrdersCount: Math.max(0, Number(rawPayload.paidOrdersCount || 0)),
    totalRevenue: Math.max(0, Number(rawPayload.totalRevenue || 0)),
    totalOrdersCount: Math.max(0, Number(rawPayload.totalOrdersCount || 0)),
    newOrdersCount: Math.max(0, Number(rawPayload.newOrdersCount || 0)),
    preparingOrdersCount: Math.max(
      0,
      Number(rawPayload.preparingOrdersCount || 0)
    ),
    avgOrderValue: Math.max(0, Number(rawPayload.avgOrderValue || 0)),
    lowStockCount: lowStockItems.length,
    outOfStockCount: outOfStockItems.length,
    lowStockItems,
    dailyRevenue7d,
    dailyRevenue7Days: dailyRevenue7d,
    paymentBreakdown,
    sourceBreakdown,
    hourlyBreakdown,
    topSellingItems,
  };
}

/**
 * Server-side shop order & inventory summary that avoids PostgREST's 1000-row
 * `.select('*')` truncation by using the PostgreSQL aggregate RPC
 * `get_shop_order_stats_summary` (or a paginated `.range(...)` aggregate scan
 * when the RPC is not available on a mock client), without loading all
 * historical order records into every `/api/orders` list response.
 */
export async function dbComputeShopRevenueAndInventoryStats(
  shopId: string,
  enrichedItems: CatalogItem[],
  options?: {
    preferPaginatedScan?: boolean;
    now?: Date | string | number;
    pageSize?: number;
    maxPages?: number;
  }
): Promise<ReturnType<typeof computeShopRevenueAndInventoryStats>> {
  if (!isOrderDbConfigured()) {
    const shopOrders = await loadMergedOrders(shopId);
    return computeShopRevenueAndInventoryStats(shopId, enrichedItems, shopOrders);
  }

  const sb = getActiveDbClient();
  const rpcFn = (
    sb as unknown as {
      rpc?: (
        fn: string,
        args: Record<string, unknown>
      ) => PromiseLike<{
        data: unknown;
        error: { code?: string; message?: string } | null;
      }>;
    }
  ).rpc;

  if (!options?.preferPaginatedScan && typeof rpcFn === 'function') {
    const nowIso =
      options?.now !== undefined
        ? new Date(options.now).toISOString()
        : new Date().toISOString();
    const rpcRes = await rpcFn.call(sb, 'get_shop_order_stats_summary', {
      p_shop_id: shopId,
      p_now: nowIso,
    });
    if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === 'object') {
      return normalizeStatsFromRpcPayload(
        rpcRes.data as Record<string, unknown>,
        enrichedItems
      );
    }
    if (rpcRes.error && !isMissingStatsRpcError(rpcRes.error)) {
      throw new Error(rpcRes.error.message || 'DB_STATS_RPC_FAILED');
    }
  }

  const allOrderRows = await fetchAllShopOrdersPaginatedForStats(shopId, sb, {
    pageSize: options?.pageSize,
    maxPages: options?.maxPages,
  });
  return computeShopRevenueAndInventoryStats(
    shopId,
    enrichedItems,
    allOrderRows
  );
}
