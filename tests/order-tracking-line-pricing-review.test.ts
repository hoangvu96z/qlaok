import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ShowToStaffModal,
  resolveTrackerOrderLinePricing,
} from '../src/components/storefront/ShowToStaffModal';
import {
  ALL_LOCALES,
  formatCurrency,
  getGuestOrderLabels,
  UI_LABELS,
} from '../src/lib/i18n-helper';
import type { Shop, ShopOrder, SupportedLocale } from '../src/types/qlaok';

const SAMPLE_SHOP: Shop = {
  id: 'shop-qa-1',
  owner_id: 'owner-qa-1',
  slug: 'pho-co-demo',
  name: 'Phố Cổ Demo',
  vertical: 'fnb',
  tagline_i18n: { vi: 'Cà phê & Phở' },
  description_i18n: { vi: 'Demo' },
  logo_url: null,
  cover_urls: [],
  address: null,
  city: 'Hà Nội',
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
  theme_config: {
    primaryColor: '#10b981',
    layout: 'list',
  },
};

function renderTrackerModal(order: ShopOrder, locale: SupportedLocale = 'vi'): string {
  return renderToStaticMarkup(
    React.createElement(ShowToStaffModal, {
      isOpen: true,
      onClose: () => {},
      shop: SAMPLE_SHOP,
      locale,
      cart: [],
      activeOrderProp: order,
      onUpdateQuantity: () => {},
      onClearCart: () => {},
    })
  );
}

test('resolveTrackerOrderLinePricing computes unit price, extras, and line discounts', () => {
  const simple = resolveTrackerOrderLinePricing({
    item_id: 'item-1',
    name_vi: 'Bạc Xỉu Đá Phố Cổ',
    quantity: 2,
    unit_price: 35000,
    extra_price: 0,
    selected_choices: [],
  });
  assert.equal(simple.quantity, 2);
  assert.equal(simple.effectiveUnitPrice, 35000);
  assert.equal(simple.lineSubtotal, 70000);
  assert.equal(simple.hasUnitDiscount, false);

  const withExtra = resolveTrackerOrderLinePricing({
    item_id: 'item-2',
    name_vi: 'Phở Bò Tái Nạm',
    quantity: 2,
    unit_price: 65000,
    extra_price: 20000,
    selected_choices: [
      {
        id: 'size-l',
        group_id: 'opt-size',
        label_i18n: { vi: 'Tô Đặc Biệt' },
        extra_price: 20000,
      },
    ],
  });
  assert.equal(withExtra.effectiveUnitPrice, 85000);
  assert.equal(withExtra.lineSubtotal, 170000);
  assert.equal(withExtra.hasUnitDiscount, false);

  const withCustomPrice = resolveTrackerOrderLinePricing({
    item_id: 'item-3',
    name_vi: 'Trà Đào',
    quantity: 2,
    original_unit_price: 40000,
    unit_price: 40000,
    custom_unit_price: 30000,
    extra_price: 5000,
    selected_choices: [],
  });
  assert.equal(withCustomPrice.grossUnitPrice, 45000);
  assert.equal(withCustomPrice.effectiveUnitPrice, 35000);
  assert.equal(withCustomPrice.lineSubtotal, 70000);
  assert.equal(withCustomPrice.hasUnitDiscount, true);

  const withPercentDiscount = resolveTrackerOrderLinePricing({
    item_id: 'item-4',
    name_vi: 'Cà phê sữa',
    quantity: 3,
    original_unit_price: 30000,
    unit_price: 30000,
    discount_percent: 10,
    extra_price: 5000,
    selected_choices: [],
  });
  assert.equal(withPercentDiscount.grossUnitPrice, 35000);
  assert.equal(withPercentDiscount.effectiveUnitPrice, 32000);
  assert.equal(withPercentDiscount.lineSubtotal, 96000);
  assert.equal(withPercentDiscount.hasUnitDiscount, true);
});

test('customer order tracker renders unit price, quantity breakdown, and labeled subtotal for quantity 2 while preserving cancelled state', () => {
  const order: ShopOrder = {
    id: 'ord-599',
    order_code: 'ORD-599',
    shop_id: SAMPLE_SHOP.id,
    table_label: 'Mang về',
    visitor_lang: 'vi',
    status: 'cancelled',
    payment_method: 'cash',
    payment_status: 'unpaid',
    subtotal_amount: 70000,
    discount_amount: 0,
    total_amount: 70000,
    source: 'qr_table',
    created_at: '2026-12-02T10:00:00.000Z',
    updated_at: '2026-12-02T10:01:00.000Z',
    items: [
      {
        item_id: 'item-bac-xiu',
        name_vi: 'Bạc Xỉu Đá Phố Cổ',
        name_i18n: { vi: 'Bạc Xỉu Đá Phố Cổ', en: 'Iced White Coffee' },
        quantity: 2,
        unit_price: 35000,
        extra_price: 0,
        selected_choices: [],
      },
    ],
  };

  const html = renderTrackerModal(order, 'vi');
  const unitFormatted = formatCurrency(35000, 'VND', 'vi');
  const subtotalFormatted = formatCurrency(70000, 'VND', 'vi');

  assert.ok(html.includes('ORD-599'));
  assert.ok(html.includes('Mang về'));
  assert.ok(html.includes('Chưa thanh toán'));
  assert.ok(html.includes('guest-order-cancelled'));
  assert.ok(html.includes('Đơn hàng đã bị hủy'));
  assert.ok(html.includes('2x'));
  assert.ok(html.includes('Bạc Xỉu Đá Phố Cổ'));
  assert.ok(html.includes('Thành tiền'));
  assert.ok(html.includes(`Đơn giá:`));
  assert.ok(html.includes(unitFormatted));
  assert.ok(html.includes(`2 × ${unitFormatted} = ${subtotalFormatted}`));
  assert.ok(html.includes('Tổng cộng tạm tính'));
});

test('customer order tracker renders option extras, effective unit price, and discounts in vi and en', () => {
  const order: ShopOrder = {
    id: 'ord-987',
    order_code: 'ORD-987',
    shop_id: SAMPLE_SHOP.id,
    table_label: 'Bàn 01',
    visitor_lang: 'vi',
    status: 'new',
    payment_method: 'cash',
    payment_status: 'unpaid',
    subtotal_amount: 170000,
    discount_amount: 20000,
    total_amount: 150000,
    source: 'qr_table',
    created_at: '2026-12-02T11:00:00.000Z',
    updated_at: '2026-12-02T11:00:00.000Z',
    items: [
      {
        item_id: 'item-pho',
        name_vi: 'Phở Bò Tái Nạm',
        name_i18n: { vi: 'Phở Bò Tái Nạm', en: 'Beef Pho' },
        quantity: 2,
        unit_price: 65000,
        extra_price: 20000,
        selected_choices: [
          {
            id: 'size-l',
            group_id: 'opt-size',
            label_i18n: { vi: 'Tô Đặc Biệt', en: 'Special Bowl' },
            extra_price: 20000,
          },
        ],
      },
    ],
  };

  const htmlVi = renderTrackerModal(order, 'vi');
  const unitVi = formatCurrency(85000, 'VND', 'vi');
  const subtotalVi = formatCurrency(170000, 'VND', 'vi');
  const extraVi = formatCurrency(20000, 'VND', 'vi');
  const totalVi = formatCurrency(150000, 'VND', 'vi');

  assert.ok(htmlVi.includes(`+ Tô Đặc Biệt (+${extraVi})`));
  assert.ok(htmlVi.includes(`2 × ${unitVi} = ${subtotalVi}`));
  assert.ok(htmlVi.includes('Tạm tính'));
  assert.ok(htmlVi.includes('Giảm giá'));
  assert.ok(htmlVi.includes(totalVi));

  const htmlEn = renderTrackerModal(order, 'en');
  const unitEn = formatCurrency(85000, 'VND', 'en');
  const subtotalEn = formatCurrency(170000, 'VND', 'en');
  const extraEn = formatCurrency(20000, 'VND', 'en');

  assert.ok(htmlEn.includes('Beef Pho'));
  assert.ok(htmlEn.includes(`+ Special Bowl (+${extraEn})`));
  assert.ok(htmlEn.includes('Subtotal'));
  assert.ok(htmlEn.includes('Unit price:'));
  assert.ok(htmlEn.includes(`2 × ${unitEn} = ${subtotalEn}`));
  assert.ok(htmlEn.includes('Discount'));
});

test('customer order tracker renders discounted unit price with strikethrough gross price and option extras', () => {
  const order: ShopOrder = {
    id: 'ord-line-disc',
    order_code: 'ORD-DISC',
    shop_id: SAMPLE_SHOP.id,
    table_label: 'Bàn 02',
    visitor_lang: 'vi',
    status: 'preparing',
    payment_method: 'cash',
    payment_status: 'unpaid',
    subtotal_amount: 70000,
    discount_amount: 0,
    total_amount: 70000,
    source: 'qr_table',
    created_at: '2026-12-02T12:00:00.000Z',
    updated_at: '2026-12-02T12:00:00.000Z',
    items: [
      {
        item_id: 'item-3',
        name_vi: 'Trà Đào',
        name_i18n: { vi: 'Trà Đào', en: 'Peach Tea' },
        quantity: 2,
        original_unit_price: 40000,
        unit_price: 40000,
        custom_unit_price: 30000,
        extra_price: 5000,
        selected_choices: [
          {
            id: 'topping-pearl',
            group_id: 'opt-topping',
            label_i18n: { vi: 'Trân châu', en: 'Pearls' },
            extra_price: 5000,
          },
        ],
      },
    ],
  };

  const html = renderTrackerModal(order, 'vi');
  const grossFormatted = formatCurrency(45000, 'VND', 'vi');
  const effectiveFormatted = formatCurrency(35000, 'VND', 'vi');
  const subtotalFormatted = formatCurrency(70000, 'VND', 'vi');
  const extraFormatted = formatCurrency(5000, 'VND', 'vi');

  assert.ok(html.includes(`+ Trân châu (+${extraFormatted})`));
  assert.ok(html.includes(`line-through`) && html.includes(grossFormatted));
  assert.ok(html.includes(`Đơn giá:`));
  assert.ok(html.includes(`2 × ${effectiveFormatted} = ${subtotalFormatted}`));
});

test('customer order tracker renders localized unit price and subtotal labels across all 8 supported locales', () => {
  const order: ShopOrder = {
    id: 'ord-i18n',
    order_code: 'ORD-I18N',
    shop_id: SAMPLE_SHOP.id,
    table_label: 'Mang về',
    visitor_lang: 'vi',
    status: 'new',
    payment_method: 'cash',
    payment_status: 'unpaid',
    subtotal_amount: 80000,
    discount_amount: 10000,
    total_amount: 70000,
    source: 'qr_table',
    created_at: '2026-12-02T13:00:00.000Z',
    updated_at: '2026-12-02T13:00:00.000Z',
    items: [
      {
        item_id: 'item-1',
        name_vi: 'Bạc Xỉu Đá Phố Cổ',
        name_i18n: { vi: 'Bạc Xỉu Đá Phố Cổ', en: 'Iced White Coffee' },
        quantity: 2,
        original_unit_price: 40000,
        unit_price: 40000,
        discount_percent: 12.5,
        extra_price: 0,
        selected_choices: [],
      },
    ],
  };

  for (const loc of ALL_LOCALES) {
    const html = renderTrackerModal(order, loc);
    const ui = UI_LABELS[loc];
    const guest = getGuestOrderLabels(loc);
    const unitFormatted = formatCurrency(35000, 'VND', loc);
    const grossFormatted = formatCurrency(40000, 'VND', loc);
    const subtotalFormatted = formatCurrency(70000, 'VND', loc);

    assert.ok(html.includes(`${ui.unitPriceLabel}:`), `${loc} missing unitPriceLabel`);
    assert.ok(html.includes(guest.lineSubtotalLabel), `${loc} missing lineSubtotalLabel`);
    assert.ok(html.includes(guest.orderSubtotalLabel), `${loc} missing orderSubtotalLabel`);
    assert.ok(html.includes(guest.orderDiscountLabel), `${loc} missing orderDiscountLabel`);
    assert.ok(html.includes(grossFormatted), `${loc} missing gross unit price`);
    assert.ok(
      html.includes(`2 × ${unitFormatted} = ${subtotalFormatted}`),
      `${loc} missing breakdown`
    );
  }
});
