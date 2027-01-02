import test from 'node:test';
import assert from 'node:assert/strict';
import { refreshCartCatalog } from '../src/lib/storefront-cart-refresh';
import type { CartSelection, CatalogItem } from '../src/types/qlaok';

const choice = (id: string, extra_price: number) => ({ id, extra_price, label_i18n: { vi: id } });
const item = (groups: CatalogItem['options_json']) => ({ id: 'item', price: 35000, options_json: groups }) as CatalogItem;
const group = (id: string, price: number) => ({ id, required: true, name_i18n: { vi: id }, choices: [choice('large', price)] });
const original = item([group('size', 10000)]);
const cart = [{ item: original, quantity: 2, selectedChoices: [{ ...choice('large', 10000), group_id: 'size' }], customNote: 'ít đá' }] as CartSelection[];

test('catalog refresh updates chosen option price and preserves quantity and notes', () => {
  const result = refreshCartCatalog(cart, [item([group('size', 15000)])]);
  assert.equal(result[0].selectedChoices[0].extra_price, 15000);
  assert.equal(result[0].selectedChoices[0].group_id, 'size');
  assert.equal(result[0].quantity, 2);
  assert.equal(result[0].customNote, 'ít đá');
  assert.equal(cart[0].selectedChoices[0].extra_price, 10000);
});

test('removed or ambiguous legacy choices are not silently substituted', () => {
  const legacy = [{ ...cart[0], selectedChoices: [choice('large', 10000)] }];
  assert.equal(refreshCartCatalog(legacy, [item([group('a', 15000), group('b', 20000)])])[0].selectedChoices[0].extra_price, 10000);
  assert.equal(refreshCartCatalog(cart, [item([])])[0].selectedChoices[0].extra_price, 10000);
  assert.equal(refreshCartCatalog(cart, [item([group('size', 15000), group('other', 20000)])])[0].selectedChoices[0].extra_price, 15000);
});
