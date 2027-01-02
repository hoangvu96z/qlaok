import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const originalCwd = process.cwd();
const fixture = fs.mkdtempSync(
  path.join(os.tmpdir(), 'qlaok-admin-quick-plan-')
);
process.chdir(fixture);
after(() => {
  process.chdir(originalCwd);
  fs.rmSync(fixture, { recursive: true, force: true });
});

const {
  buildAdminQuickPlanConfirmation,
  buildAdminQuickPlanCopy,
  computeAdminPlanExpiresAt,
  createAdminQuickPlanFlow,
} = await import('@/lib/admin-plan-actions');
const { AdminQuickPlanConfirmDialog } = await import(
  '@/components/admin/AdminQuickPlanConfirmDialog'
);
const { setSupabaseDbClientForTests } = await import('@/lib/db');
const { issueSessionToken, readAdminAuditLog } = await import(
  '@/lib/server-auth'
);
const { SUPER_ADMIN_EMAIL, SUPER_ADMIN_ID } = await import(
  '@/lib/auth-session'
);
const { POST: adminPost } = await import('@/app/api/admin/route');

const FIXED_NOW = new Date('2026-11-24T05:00:00.000Z');

test('quick plan confirmation models build exact payloads and truthful expiry semantics for FREE, BASIC, PREMIUM, and +1 Year VIP', () => {
  const owner = {
    id: 'owner-101',
    email: 'owner101@example.test',
    full_name: 'Nguyễn Văn An',
    phone: '0909123456',
    plan: 'basic' as const,
    plan_expires_at: '2026-12-10T05:00:00.000Z',
    shopsCount: 2,
  };

  // FREE: clears expiry (durationDays = 0, expectedExpiresAt = null), downgrade -> danger
  const freeModel = buildAdminQuickPlanConfirmation(owner, 'free', FIXED_NOW);
  assert.deepEqual(freeModel.payload, {
    action: 'update_owner_plan',
    ownerId: 'owner-101',
    plan: 'free',
    durationDays: 0,
  });
  assert.equal(freeModel.expectedExpiresAt, null);
  assert.equal(freeModel.isDowngrade, true);
  assert.equal(freeModel.variant, 'danger');
  const freeVi = buildAdminQuickPlanCopy(freeModel, 'vi');
  const freeEn = buildAdminQuickPlanCopy(freeModel, 'en');
  assert.match(freeVi.durationSemantics, /Xóa ngày hết hạn/);
  assert.doesNotMatch(freeVi.successToast, /\+30 ngày/);
  assert.match(freeEn.durationSemantics, /Clears plan_expires_at/);
  assert.doesNotMatch(freeEn.successToast, /\+30 days/);

  // BASIC: sets 30 days from today (replaces existing expiry)
  const basicModel = buildAdminQuickPlanConfirmation(owner, 'basic', FIXED_NOW);
  assert.deepEqual(basicModel.payload, {
    action: 'update_owner_plan',
    ownerId: 'owner-101',
    plan: 'basic',
    durationDays: 30,
  });
  assert.equal(
    basicModel.expectedExpiresAt,
    computeAdminPlanExpiresAt('basic', 30, FIXED_NOW)
  );
  assert.equal(basicModel.isDowngrade, false);
  assert.equal(basicModel.variant, 'default');
  assert.match(
    buildAdminQuickPlanCopy(basicModel, 'en').durationSemantics,
    /replaces any existing expiry date rather than extending it/i
  );

  // PREMIUM (30 days)
  const premiumModel = buildAdminQuickPlanConfirmation(
    owner,
    'premium',
    FIXED_NOW
  );
  assert.deepEqual(premiumModel.payload, {
    action: 'update_owner_plan',
    ownerId: 'owner-101',
    plan: 'premium',
    durationDays: 30,
  });
  assert.equal(
    premiumModel.expectedExpiresAt,
    computeAdminPlanExpiresAt('premium', 30, FIXED_NOW)
  );
  assert.equal(premiumModel.isVipOneYear, false);

  // +1 Year VIP: sets PREMIUM 365 days from today (replaces existing expiry, does not stack)
  const vipModel = buildAdminQuickPlanConfirmation(
    owner,
    'premium_vip_1y',
    FIXED_NOW
  );
  assert.deepEqual(vipModel.payload, {
    action: 'update_owner_plan',
    ownerId: 'owner-101',
    plan: 'premium',
    durationDays: 365,
  });
  assert.equal(vipModel.isVipOneYear, true);
  assert.equal(
    vipModel.expectedExpiresAt,
    computeAdminPlanExpiresAt('premium', 365, FIXED_NOW)
  );
  const vipVi = buildAdminQuickPlanCopy(vipModel, 'vi');
  const vipEn = buildAdminQuickPlanCopy(vipModel, 'en');
  assert.match(vipVi.durationSemantics, /365 ngày/);
  assert.match(vipVi.durationSemantics, /không cộng dồn/);
  assert.doesNotMatch(vipVi.successToast, /Đã gia hạn/);
  assert.match(vipEn.durationSemantics, /365 days/);
  assert.match(vipEn.durationSemantics, /replaces any existing expiry|instead of adding \+365 days/i);
  assert.doesNotMatch(vipEn.successToast, /Extended PREMIUM by 1 year/);
});

test('VIP and timed plan switches flag danger warnings when replacing non-expiring grants or shortening longer expiry', () => {
  const manualNoExpiryOwner = {
    id: 'owner-manual',
    email: 'manual@example.test',
    full_name: 'Chủ quán VIP trọn đời',
    plan: 'premium' as const,
    plan_expires_at: null,
  };
  const replaceGrantModel = buildAdminQuickPlanConfirmation(
    manualNoExpiryOwner,
    'premium_vip_1y',
    FIXED_NOW
  );
  assert.equal(replaceGrantModel.currentExpiryStatus, 'manual_no_expiry');
  assert.equal(replaceGrantModel.replacesNonExpiringGrant, true);
  assert.equal(replaceGrantModel.variant, 'danger');
  assert.match(
    buildAdminQuickPlanCopy(replaceGrantModel, 'vi').warningNote || '',
    /không thời hạn/
  );
  assert.match(
    buildAdminQuickPlanCopy(replaceGrantModel, 'en').warningNote || '',
    /non-expiring/i
  );

  const longExpiryOwner = {
    id: 'owner-long',
    email: 'long@example.test',
    full_name: 'Long Expiry Owner',
    plan: 'premium' as const,
    plan_expires_at: '2028-06-01T00:00:00.000Z',
  };
  const shortenModel = buildAdminQuickPlanConfirmation(
    longExpiryOwner,
    'premium_vip_1y',
    FIXED_NOW
  );
  assert.equal(shortenModel.shortensExistingExpiry, true);
  assert.equal(shortenModel.variant, 'danger');
  assert.match(
    buildAdminQuickPlanCopy(shortenModel, 'en').warningNote || '',
    /shortened/i
  );
  assert.match(
    buildAdminQuickPlanCopy(shortenModel, 'vi').warningNote || '',
    /rút ngắn/
  );
});

test('quick plan confirmation flow sends zero requests on cancel and exactly one request under rapid clicks and pending state', async () => {
  const flow = createAdminQuickPlanFlow(() => FIXED_NOW);
  const ownerA = {
    id: 'owner-a',
    email: 'a@example.test',
    full_name: 'Owner A',
    plan: 'free' as const,
    plan_expires_at: null,
  };
  const ownerB = {
    id: 'owner-b',
    email: 'b@example.test',
    full_name: 'Owner B',
    plan: 'basic' as const,
    plan_expires_at: '2026-12-30T00:00:00.000Z',
  };

  const submittedRequests: Array<{
    payload: Record<string, unknown>;
    successToast: string;
  }> = [];

  // 1. Open and cancel -> 0 requests sent
  assert.ok(flow.requestChange(ownerA, 'premium_vip_1y'));
  assert.equal(flow.getSnapshot().pendingSelection?.owner.id, 'owner-a');
  assert.equal(flow.cancel(), true);
  assert.equal(flow.getSnapshot().pendingSelection, null);
  assert.equal(submittedRequests.length, 0);

  // Confirm with no open dialog -> 0 requests sent
  const emptyConfirm = await flow.confirm('vi', async (payload, toast) => {
    submittedRequests.push({ payload, successToast: toast });
    return { ok: true };
  });
  assert.equal(emptyConfirm.executed, false);
  assert.equal(submittedRequests.length, 0);

  // 2. Open and trigger 5 rapid confirm clicks while request is in flight -> exactly 1 request sent
  assert.ok(flow.requestChange(ownerA, 'premium_vip_1y'));
  let resolveSubmit!: (value: { ok: boolean; error?: string | null }) => void;
  const submitPromise = new Promise<{ ok: boolean; error?: string | null }>(
    (resolve) => {
      resolveSubmit = resolve;
    }
  );

  const submitFn = async (
    payload: Record<string, unknown>,
    successToast: string
  ) => {
    submittedRequests.push({ payload, successToast });
    return submitPromise;
  };

  const p1 = flow.confirm('en', submitFn);
  const p2 = flow.confirm('en', submitFn);
  const p3 = flow.confirm('en', submitFn);
  const p4 = flow.confirm('en', submitFn);
  const p5 = flow.confirm('en', submitFn);

  // While pending: cancel and opening another owner's dialog are both blocked
  assert.equal(flow.isSubmitting(), true);
  assert.equal(flow.cancel(), false);
  assert.equal(flow.requestChange(ownerB, 'free'), null);
  assert.equal(flow.getSnapshot().pendingSelection?.owner.id, 'owner-a');
  assert.equal(submittedRequests.length, 1);

  resolveSubmit({ ok: true });
  const results = await Promise.all([p1, p2, p3, p4, p5]);
  assert.equal(results[0].executed, true);
  assert.equal(results[0].ok, true);
  for (const extra of results.slice(1)) {
    assert.equal(extra.executed, false);
  }
  assert.equal(submittedRequests.length, 1);
  assert.deepEqual(submittedRequests[0].payload, {
    action: 'update_owner_plan',
    ownerId: 'owner-a',
    plan: 'premium',
    durationDays: 365,
  });
  assert.equal(flow.getSnapshot().pendingSelection, null);
  assert.equal(flow.isSubmitting(), false);

  // 3. Server error keeps dialog open with inline error; cancel afterward sends no extra request
  assert.ok(flow.requestChange(ownerB, 'free'));
  const failedResult = await flow.confirm('vi', async (payload, toast) => {
    submittedRequests.push({ payload, successToast: toast });
    return { ok: false, error: 'Lỗi cập nhật gói máy chủ' };
  });
  assert.equal(failedResult.executed, true);
  assert.equal(failedResult.ok, false);
  assert.equal(flow.getSnapshot().pendingSelection?.owner.id, 'owner-b');
  assert.equal(flow.getSnapshot().error, 'Lỗi cập nhật gói máy chủ');
  assert.equal(flow.cancel(), true);
  assert.equal(flow.getSnapshot().pendingSelection, null);
  assert.equal(flow.getSnapshot().error, null);
  assert.equal(submittedRequests.length, 2);
});

test('POST /api/admin update_owner_plan matches quick-plan payloads, keeps auth/audit intact, and resets expiry from now', async () => {
  const profiles = new Map<string, Record<string, unknown>>([
    [
      'owner-live-1',
      {
        id: 'owner-live-1',
        email: 'merchant@example.test',
        full_name: 'Quán Phở Hòa',
        plan: 'premium',
        plan_expires_at: '2029-12-31T00:00:00.000Z',
      },
    ],
  ]);
  const updateCalls: Array<Record<string, unknown>> = [];

  const mockDb = {
    from(table: string) {
      if (table === 'shops') {
        return {
          select() {
            return {
              limit: async () => ({ data: [{ id: 'ready-shop' }], error: null }),
            };
          },
        };
      }
      if (table === 'profiles') {
        return {
          update(patch: Record<string, unknown>) {
            return {
              eq(column: string, value: string) {
                assert.equal(column, 'id');
                return {
                  select() {
                    return {
                      single: async () => {
                        const existing = profiles.get(value);
                        if (!existing) {
                          return { data: null, error: { message: 'Not found' } };
                        }
                        const updated = { ...existing, ...patch };
                        profiles.set(value, updated);
                        updateCalls.push({ ...patch });
                        return { data: updated, error: null };
                      },
                    };
                  },
                };
              },
            };
          },
        };
      }
      if (table === 'admin_audit_logs') {
        return {
          insert: async () => ({ data: null, error: null }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };

  const ownerToken = issueSessionToken({
    id: 'owner-live-1',
    email: 'merchant@example.test',
    role: 'owner',
    is_admin: false,
  });
  const adminToken = issueSessionToken({
    id: SUPER_ADMIN_ID,
    email: SUPER_ADMIN_EMAIL,
    role: 'admin',
    is_admin: true,
  });

  setSupabaseDbClientForTests(mockDb as never);
  try {
    // Non-admin must still be rejected with 403
    const forbidden = await adminPost(
      new Request('http://localhost/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify(
          buildAdminQuickPlanConfirmation(
            profiles.get('owner-live-1') as never,
            'premium_vip_1y'
          ).payload
        ),
      })
    );
    assert.equal(forbidden.status, 403);
    assert.equal(updateCalls.length, 0);

    // VIP (+1 Year): overwrites 2029 expiry with ~365 days from now (does NOT stack onto 2029)
    const beforeVip = new Date();
    const vipModel = buildAdminQuickPlanConfirmation(
      profiles.get('owner-live-1') as never,
      'premium_vip_1y',
      beforeVip
    );
    const vipRes = await adminPost(
      new Request('http://localhost/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(vipModel.payload),
      })
    );
    assert.equal(vipRes.status, 200);
    const vipBody = await vipRes.json();
    assert.equal(vipBody.owner.plan, 'premium');
    assert.ok(vipBody.owner.plan_expires_at);
    const vipExpMs = new Date(vipBody.owner.plan_expires_at).getTime();
    const expectedVipMs = new Date(vipModel.expectedExpiresAt!).getTime();
    assert.ok(
      Math.abs(vipExpMs - expectedVipMs) < 10_000,
      'VIP expiry must match ~365 days from now'
    );
    assert.ok(
      vipExpMs < new Date('2029-12-31T00:00:00.000Z').getTime(),
      'VIP action must replace rather than stack onto existing 2029 expiry'
    );

    // FREE: clears plan_expires_at to null
    const freeModel = buildAdminQuickPlanConfirmation(
      vipBody.owner,
      'free'
    );
    const freeRes = await adminPost(
      new Request('http://localhost/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(freeModel.payload),
      })
    );
    assert.equal(freeRes.status, 200);
    const freeBody = await freeRes.json();
    assert.equal(freeBody.owner.plan, 'free');
    assert.equal(freeBody.owner.plan_expires_at, null);

    // BASIC: sets plan='basic' with ~30 days from now
    const beforeBasic = new Date();
    const basicModel = buildAdminQuickPlanConfirmation(
      freeBody.owner,
      'basic',
      beforeBasic
    );
    const basicRes = await adminPost(
      new Request('http://localhost/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(basicModel.payload),
      })
    );
    assert.equal(basicRes.status, 200);
    const basicBody = await basicRes.json();
    assert.equal(basicBody.owner.plan, 'basic');
    assert.ok(
      Math.abs(
        new Date(basicBody.owner.plan_expires_at).getTime() -
          new Date(basicModel.expectedExpiresAt!).getTime()
      ) < 10_000
    );

    // Audit log recorded (DB mock succeeded, so check at least DB write path ran without failing)
    assert.equal(updateCalls.length, 3);
    assert.equal(Array.isArray(readAdminAuditLog(5)), true);
  } finally {
    setSupabaseDbClientForTests(null);
  }
});

test('AdminQuickPlanConfirmDialog renders accessible VI/EN confirmation markup, pending state, and inline errors', () => {
  const owner = {
    id: 'owner-ui-77',
    email: 'vip-owner@example.test',
    full_name: 'Trần Minh Khôi',
    phone: '0912345678',
    plan: 'premium' as const,
    plan_expires_at: '2029-01-01T00:00:00.000Z',
    shopsCount: 3,
  };
  const noop = () => {};

  const viHtml = renderToStaticMarkup(
    React.createElement(AdminQuickPlanConfirmDialog, {
      open: true,
      owner,
      presetId: 'premium_vip_1y',
      openedAtIso: FIXED_NOW.toISOString(),
      localeOverride: 'vi',
      onConfirm: noop,
      onCancel: noop,
    })
  );
  assert.match(viHtml, /<dialog[^>]*aria-labelledby="[^"]+"/);
  assert.match(viHtml, /data-testid="confirm-dialog"/);
  assert.match(viHtml, /data-testid="admin-quick-plan-confirm-details"/);
  assert.match(viHtml, /Trần Minh Khôi/);
  assert.match(viHtml, /vip-owner@example\.test/);
  assert.match(viHtml, /owner-ui-77/);
  assert.match(viHtml, /365 ngày/);
  assert.match(viHtml, /không cộng dồn/);
  assert.match(viHtml, /rút ngắn/);
  assert.match(viHtml, /bg-rose-600/);

  const enHtml = renderToStaticMarkup(
    React.createElement(AdminQuickPlanConfirmDialog, {
      open: true,
      owner,
      presetId: 'free',
      openedAtIso: FIXED_NOW.toISOString(),
      localeOverride: 'en',
      pending: true,
      error: 'Network timeout',
      onConfirm: noop,
      onCancel: noop,
    })
  );
  assert.match(enHtml, /Confirm switch to FREE plan/);
  assert.match(enHtml, /Affected owner account/);
  assert.match(enHtml, /Clears plan_expires_at/);
  assert.match(enHtml, /aria-busy="true"/);
  assert.match(enHtml, /<button[^>]*type="submit"[^>]*disabled=""/);
  assert.match(enHtml, /<button[^>]*type="button"[^>]*disabled=""/);
  assert.match(enHtml, /role="alert"[^>]*>Network timeout/);

  const closedHtml = renderToStaticMarkup(
    React.createElement(AdminQuickPlanConfirmDialog, {
      open: false,
      owner: null,
      presetId: null,
      onConfirm: noop,
      onCancel: noop,
    })
  );
  assert.doesNotMatch(closedHtml, /<form/);
});

test('Super Admin page wires all 4 quick plan buttons through confirmation dialog rather than direct mutation', () => {
  const adminPageSource = fs.readFileSync(
    path.join(originalCwd, 'src/app/(admin)/admin/page.tsx'),
    'utf8'
  );

  assert.match(adminPageSource, /AdminQuickPlanConfirmDialog/);
  assert.match(adminPageSource, /createAdminQuickPlanFlow/);
  assert.match(adminPageSource, /requestQuickPlanChange\(owner, tier\)/);
  assert.match(
    adminPageSource,
    /requestQuickPlanChange\(owner, 'premium_vip_1y'\)/
  );
  assert.doesNotMatch(
    adminPageSource,
    /runAdminAction\(\s*\{\s*action:\s*'update_owner_plan'/
  );
  assert.doesNotMatch(adminPageSource, /sang \{plan\} \(\+30 ngày\)/);
  assert.doesNotMatch(adminPageSource, /Extended PREMIUM by 1 year/);
});
