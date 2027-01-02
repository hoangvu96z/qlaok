import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { getItemEffectivePrice, StorefrontFlashSaleSection } from '../src/components/storefront/StorefrontCustomDecor';
import { getFlashSaleRemainingSeconds, getItemFlashSalePrice } from '../src/lib/order-pricing';
import { addDaysToDateKey, getVietnamDateKey } from '../src/lib/date-utils';
import type { CatalogItem, Shop, ShopFlashSaleConfig } from '../src/types/qlaok';

const item = { id: 'item-a', price: 35001, name_i18n: { vi: 'Món A' }, is_available: true } as CatalogItem;
const other = { ...item, id: 'item-b', price: 39000 } as CatalogItem;
const baseSale: ShopFlashSaleConfig = {
  enabled: true, title: 'Flash QA', discountType: 'percent', discountValue: 20,
  itemIds: ['item-a'], startDate: '2027-01-02', endDate: '2027-01-02',
  startTime: '08:00', endTime: '20:00',
};
const shopFor = (sale: ShopFlashSaleConfig) => ({
  currency: 'VND', vertical: 'fnb', theme_config: { flashSale: sale },
}) as Shop;

test('storefront Flash Sale prices match server across dates, times, targets, rounding, and fixed reductions', () => {
  for (const [when, active] of [
    ['2027-01-01T10:00:00Z', false], // before start date in Vietnam
    ['2027-01-02T00:59:00Z', false], // 07:59 Vietnam
    ['2027-01-02T01:00:00Z', true],
    ['2027-01-02T13:00:59Z', true],
    ['2027-01-02T13:01:00Z', false],
    ['2027-01-03T03:00:00Z', false],
  ] as const) {
    const now = new Date(when);
    const ui = getItemEffectivePrice(item, shopFor(baseSale), now);
    const server = getItemFlashSalePrice(item, baseSale, now);
    assert.equal(ui.isFlashSale, active, when);
    assert.equal(ui.finalPrice, server.effectivePrice, when);
    assert.equal(getItemEffectivePrice(other, shopFor(baseSale), now).finalPrice, other.price);
  }
  const now = new Date('2027-01-02T03:00:00Z');
  for (const sale of [
    { ...baseSale, discountValue: 100 },
    { ...baseSale, discountType: 'fixed' as const, discountValue: 10000 },
    { ...baseSale, itemIds: [] },
    { ...baseSale, itemIds: [], selectedItemIds: ['item-b'] },
  ]) {
    for (const candidate of [item, other]) {
      assert.equal(getItemEffectivePrice(candidate, shopFor(sale), now).finalPrice,
        getItemFlashSalePrice(candidate, sale, now).effectivePrice);
    }
  }
});

test('future and expired Flash Sales are absent from rendered storefront section', () => {
  const today = getVietnamDateKey();
  for (const offset of [-2, 2]) {
    const date = addDaysToDateKey(today, offset);
    const shop = shopFor({ ...baseSale, startDate: date, endDate: date, startTime: '00:00', endTime: '23:59' });
    assert.equal(renderToStaticMarkup(React.createElement(StorefrontFlashSaleSection, { shop, items: [item], locale: 'vi' })), '');
  }
});

test('countdown follows Vietnam sale windows and end-date boundaries', () => {
  const sale = { ...baseSale, startDate: '2027-01-01', endDate: '2027-01-03' };
  assert.equal(getFlashSaleRemainingSeconds(sale, new Date('2027-01-01T10:00:00Z')), 10860);
  assert.equal(getFlashSaleRemainingSeconds(sale, new Date('2027-01-01T13:00:59Z')), 1);
  assert.equal(getFlashSaleRemainingSeconds(sale, new Date('2027-01-01T13:01:00Z')), null);
  const overnight = { ...sale, startTime: '22:00', endTime: '02:00' };
  assert.equal(getFlashSaleRemainingSeconds(overnight, new Date('2027-01-01T16:00:00Z')), 10860);
  assert.equal(getFlashSaleRemainingSeconds(overnight, new Date('2027-01-03T16:00:00Z')), 3600);
  const allDay = { ...sale, startTime: '00:00', endTime: '23:59' };
  assert.equal(getFlashSaleRemainingSeconds(allDay, new Date('2027-01-03T16:00:00Z')), 3600);
  assert.equal(getFlashSaleRemainingSeconds({ ...allDay, endDate: undefined }, new Date('2027-01-03T16:00:00Z')), null);
});

test('adjacent overnight windows remain continuously active until the last date', () => {
  const continuous = { ...baseSale, startDate: '2027-01-01', endDate: '2027-01-03', startTime: '10:00', endTime: '09:59' };
  const now = new Date('2027-01-01T02:59:00Z'); // 09:59 Vietnam, before next window
  assert.equal(getFlashSaleRemainingSeconds(continuous, now), 223260);
  assert.equal(getFlashSaleRemainingSeconds({ ...continuous, endDate: undefined }, now), null);
});
