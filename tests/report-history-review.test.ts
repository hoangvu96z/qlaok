import test from 'node:test';
import assert from 'node:assert/strict';
import { dbGetShopOrdersForReconciliation, dbGetShopOrdersForReportSnapshot } from '@/lib/mpos-store';

function clientWithPageFailure() {
  const rows = Array.from({ length: 1000 }, (_, index) => ({
    id: `qa-${index}`, shop_id: 'shop-a', order_code: `QA-${index}`,
    created_at: '2027-01-01T00:00:00Z', updated_at: '2027-01-01T00:00:00Z',
    status: 'new', payment_status: 'unpaid', payment_method: 'cash', items: [], total_amount: 1000,
  }));
  const orders: string[] = [];
  return {
    orders,
    from() {
      let offset = 0;
      const query = {
        select() { return this; },
        eq() { return this; },
        order(field: string) { orders.push(field); return this; },
        range(start: number) { offset = start; return this; },
        then(resolve: (value: unknown) => void) {
          return Promise.resolve(offset === 0 ? { data: rows, error: null } : { data: null, error: { message: 'synthetic page failure' } }).then(resolve);
        },
      };
      return query;
    },
  };
}

test('report history fails closed when a later database page fails', async () => {
  const client = clientWithPageFailure();
  await assert.rejects(dbGetShopOrdersForReconciliation('shop-a', client as never), /synthetic page failure/);
  assert.deepEqual(client.orders, ['created_at', 'id', 'created_at', 'id']);
});

test('report snapshot fails closed on database error, malformed payload, or a foreign shop', async () => {
  for (const reply of [
    { data: null, error: { message: 'synthetic snapshot failure' } },
    { data: {}, error: null },
    { data: [{ id: 'other', shop_id: 'shop-b' }], error: null },
  ]) {
    const client = { rpc: async () => reply };
    await assert.rejects(dbGetShopOrdersForReportSnapshot('shop-a', client as never));
  }
});
