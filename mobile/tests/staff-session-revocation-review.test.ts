import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createStaffApiClient,
  StaffApiError,
  type StaffSessionClearedContext,
} from '../src/lib/staff-api.ts';
import {
  createInMemoryStaffSessionStorage,
  STAFF_SESSION_REVOKED_CODE,
  STAFF_SESSION_STORAGE_KEY,
} from '../src/lib/staff-session.ts';

test('createStaffApiClient retains staff session on backend 403 stale-session response without error code, while clearing on 401 or STAFF_SESSION_REVOKED', async () => {
  const storage = createInMemoryStaffSessionStorage();
  const initialSessionJson = JSON.stringify({
    accessToken: 'synthetic-staff-token-sv1',
    activeShopId: 'shop-patch-qa',
  });
  await storage.setItem(STAFF_SESSION_STORAGE_KEY, initialSessionJson);

  let clearSessionCalls = 0;
  const onSessionClearedCalls: StaffSessionClearedContext[] = [];
  let nextResponseFactory: () => Response = () =>
    new Response(
      JSON.stringify({
        error:
          'Bạn không có quyền truy cập hoặc chỉnh sửa dữ liệu của cửa hàng này.',
      }),
      {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      }
    );

  const client = createStaffApiClient({
    baseUrl: 'https://api.example.test',
    storage,
    getAccessToken: () => 'synthetic-staff-token-sv1',
    clearSession: async () => {
      clearSessionCalls += 1;
      await storage.removeItem?.(STAFF_SESSION_STORAGE_KEY);
    },
    fetchRequest: async () => nextResponseFactory(),
    onSessionCleared: (ctx) => {
      onSessionClearedCalls.push(ctx);
    },
  });

  // 1. Exact 403 response produced by PATCH /api/orders for a stale shop-scoped staff token (no `code` field)
  await assert.rejects(
    () =>
      client('/api/orders', {
        method: 'PATCH',
        body: JSON.stringify({
          orderId: 'ord-1',
          payment_status: 'refunded',
          refund_reason: 'Khách yêu cầu hoàn tiền hợp lệ',
        }),
      }),
    (err: unknown) => {
      assert.ok(err instanceof StaffApiError);
      assert.equal(err.status, 403);
      assert.equal(err.code, undefined);
      assert.equal(err.sessionCleared, false);
      assert.equal(
        err.message,
        'Bạn không có quyền truy cập hoặc chỉnh sửa dữ liệu của cửa hàng này.'
      );
      return true;
    }
  );
  assert.equal(clearSessionCalls, 0);
  assert.equal(onSessionClearedCalls.length, 0);
  assert.equal(
    await storage.getItem(STAFF_SESSION_STORAGE_KEY),
    initialSessionJson
  );

  nextResponseFactory = () => new Response(JSON.stringify({
    error: 'Không thể xác minh phiên nhân viên. Vui lòng thử lại.',
    code: 'STAFF_SESSION_UNAVAILABLE',
  }), { status: 503, headers: { 'Content-Type': 'application/json' } });
  await assert.rejects(() => client('/api/orders'), (err: unknown) => {
    assert.ok(err instanceof StaffApiError);
    assert.equal(err.status, 503);
    assert.equal(err.sessionCleared, false);
    return true;
  });
  assert.equal(await storage.getItem(STAFF_SESSION_STORAGE_KEY), initialSessionJson);
  assert.equal(clearSessionCalls, 0);

  // 2. HTTP 401 clears the session
  nextResponseFactory = () =>
    new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });

  await assert.rejects(
    () => client('/api/orders', { method: 'PATCH' }),
    (err: unknown) => {
      assert.ok(err instanceof StaffApiError);
      assert.equal(err.status, 401);
      assert.equal(err.sessionCleared, true);
      return true;
    }
  );
  assert.equal(clearSessionCalls, 1);
  assert.deepEqual(onSessionClearedCalls, [{ status: 401, code: undefined }]);
  assert.equal(await storage.getItem(STAFF_SESSION_STORAGE_KEY), null);

  // 3. HTTP 403 with explicit STAFF_SESSION_REVOKED code clears the session
  await storage.setItem(STAFF_SESSION_STORAGE_KEY, initialSessionJson);
  nextResponseFactory = () =>
    new Response(
      JSON.stringify({
        error: 'Staff session revoked',
        code: STAFF_SESSION_REVOKED_CODE,
      }),
      {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      }
    );

  await assert.rejects(
    () => client('/api/orders', { method: 'PATCH' }),
    (err: unknown) => {
      assert.ok(err instanceof StaffApiError);
      assert.equal(err.status, 403);
      assert.equal(err.code, STAFF_SESSION_REVOKED_CODE);
      assert.equal(err.sessionCleared, true);
      return true;
    }
  );
  assert.equal(clearSessionCalls, 2);
  assert.deepEqual(onSessionClearedCalls, [
    { status: 401, code: undefined },
    { status: 403, code: STAFF_SESSION_REVOKED_CODE },
  ]);
  assert.equal(await storage.getItem(STAFF_SESSION_STORAGE_KEY), null);
});
