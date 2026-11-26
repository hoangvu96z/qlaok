import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AdminLoginGate } from '@/components/admin/AdminLoginGate';
import {
  applyAdminAuthFailureToFeedback,
  applyAdminFetchSuccessToFeedback,
  classifyAdminApiFailure,
  classifyAdminNetworkFailure,
  clearObsoleteFetchErrorToast,
  createAdminToastState,
  formatAdminFeedbackMessage,
  shouldRenderLoginGateToast,
  validateAdminGateEmail,
  type AdminFeedbackUiState,
} from '@/lib/admin-ui-feedback';
import { SUPER_ADMIN_EMAIL, SUPER_ADMIN_ID } from '@/lib/auth-session';
import { setSupabaseDbClientForTests } from '@/lib/db';
import { issueSessionToken } from '@/lib/server-auth';
import { GET as adminAuditGet } from '@/app/api/admin/audit/route';
import { GET as adminGet, POST as adminPost } from '@/app/api/admin/route';

const repoRoot = process.cwd();

after(() => {
  setSupabaseDbClientForTests(null);
});

const RAW_TECHNICAL_PATTERNS = [
  /OWNER_SESSION_VERSION_UNAVAILABLE/i,
  /owner session version/i,
  /ADMIN_DB_QUERY_FAILED/i,
  /SUPABASE_NOT_READY/i,
  /SERVER_AUTH_MISCONFIGURED/i,
  /MISSING_SERVICE_ROLE_KEY/i,
  /ECONNREFUSED/i,
  /relation\s+"?public\./i,
  /Bad Gateway/i,
  /HTTP\s*5\d\d/i,
  /Failed to fetch/i,
  /TypeError/i,
  /stack/i,
];

function assertFriendlyLocalizedText(text: string, label: string) {
  assert.ok(text.trim().length > 10, `${label}: message should be non-empty`);
  for (const pattern of RAW_TECHNICAL_PATTERNS) {
    assert.doesNotMatch(
      text,
      pattern,
      `${label}: must not expose raw technical detail matching ${pattern}`
    );
  }
}

test('Task 35: successful admin retry clears obsolete fetch-error toast without clearing unrelated action toasts', () => {
  const fetchErrToast = createAdminToastState({
    id: 1,
    type: 'error',
    source: 'admin_fetch',
    message: { kind: 'fetch_server_error' },
  });

  // 1. Successful retry clears obsolete fetch-error toast and loadError immediately
  const afterRetry = applyAdminFetchSuccessToFeedback({
    toast: fetchErrToast,
    loadError: { kind: 'fetch_server_error' },
    loginError: null,
  });
  assert.equal(afterRetry.loadError, null);
  assert.equal(afterRetry.toast, null);

  // 2. Unrelated admin action success toast (e.g. quick plan switch or approve tx)
  //    survives the automatic post-mutation fetchAdminData() refresh
  const actionSuccessToast = createAdminToastState({
    id: 2,
    type: 'success',
    source: 'admin_action',
    message: 'Đã cập nhật gói PREMIUM cho owner@example.test!',
  });
  const afterActionRefresh = applyAdminFetchSuccessToFeedback({
    toast: actionSuccessToast,
    loadError: { kind: 'fetch_server_error' },
    loginError: null,
  });
  assert.equal(afterActionRefresh.loadError, null);
  assert.deepEqual(afterActionRefresh.toast, actionSuccessToast);

  // 3. Unrelated action error toast (e.g. 409 conflict refresh or validation error),
  //    AI test toast, and logout toast are NOT cleared by a successful admin fetch
  const unrelatedToasts = [
    createAdminToastState({
      id: 3,
      type: 'error',
      source: 'admin_action',
      message: 'Giao dịch đã được xử lý trước đó.',
    }),
    createAdminToastState({
      id: 4,
      type: 'error',
      source: 'ai_test',
      message: { kind: 'ai_translate_failed' },
    }),
    createAdminToastState({
      id: 5,
      type: 'error',
      source: 'logout',
      message: 'Could not revoke your session.',
    }),
    createAdminToastState({
      id: 6,
      type: 'success',
      source: 'general',
      message: 'General notice',
    }),
  ];

  for (const toast of unrelatedToasts) {
    assert.deepEqual(
      clearObsoleteFetchErrorToast(toast),
      toast,
      `Toast with source=${toast.source} must not be cleared on admin fetch success`
    );
  }
});

test('Task 36: login gate non-admin denial updates live across VI <-> EN locale switches', () => {
  const denied = validateAdminGateEmail('owner@example.com');
  assert.equal(denied.ok, false);
  assert.deepEqual(denied.message, { kind: 'non_admin_email' });

  const allowed = validateAdminGateEmail(`  ${SUPER_ADMIN_EMAIL.toUpperCase()}  `);
  assert.equal(allowed.ok, true);
  assert.equal(allowed.normalizedEmail, SUPER_ADMIN_EMAIL);

  const noop = () => {};

  // Render the exact same loginError state object in VI, then live-switch to EN, then back to VI
  const viHtml = renderToStaticMarkup(
    React.createElement(AdminLoginGate, {
      loginEmail: 'owner@example.com',
      loginLoading: false,
      loginError: denied.message,
      localeOverride: 'vi',
      onLoginEmailChange: noop,
      onSubmit: noop,
    })
  );
  assert.match(viHtml, /data-testid="admin-login-error"/);
  assert.match(viHtml, /Chỉ tài khoản Super Admin/);
  assert.ok(viHtml.includes(SUPER_ADMIN_EMAIL));
  assert.doesNotMatch(viHtml, /Only the Super Admin account/);

  const enHtml = renderToStaticMarkup(
    React.createElement(AdminLoginGate, {
      loginEmail: 'owner@example.com',
      loginLoading: false,
      loginError: denied.message,
      localeOverride: 'en',
      onLoginEmailChange: noop,
      onSubmit: noop,
    })
  );
  assert.match(enHtml, /data-testid="admin-login-error"/);
  assert.match(enHtml, /Only the Super Admin account/);
  assert.ok(enHtml.includes(SUPER_ADMIN_EMAIL));
  assert.doesNotMatch(enHtml, /Chỉ tài khoản Super Admin/);

  const backToViHtml = renderToStaticMarkup(
    React.createElement(AdminLoginGate, {
      loginEmail: 'owner@example.com',
      loginLoading: false,
      loginError: denied.message,
      localeOverride: 'vi',
      onLoginEmailChange: noop,
      onSubmit: noop,
    })
  );
  assert.match(backToViHtml, /Chỉ tài khoản Super Admin/);
});

test('Task 37: expired session 401 presents exactly one clear alert instead of duplicate toast and banner', () => {
  const rawServer401 =
    'Chưa xác thực phiên đăng nhập quản trị (Missing or invalid session token).';

  for (const scope of ['fetch', 'action', 'audit'] as const) {
    const classification = classifyAdminApiFailure({
      status: 401,
      error: rawServer401,
      scope,
    });
    assert.equal(classification.authAction, 'clear_session');
    assert.deepEqual(classification.message, { kind: 'session_expired' });
  }

  // Starting from an active fetch-error toast + banner, 401 must clear toast and loadError
  // and set only the single login gate alert.
  const pre401State: AdminFeedbackUiState = {
    toast: createAdminToastState({
      id: 10,
      type: 'error',
      source: 'admin_fetch',
      message: { kind: 'fetch_server_error' },
    }),
    loadError: { kind: 'fetch_server_error' },
    loginError: null,
  };

  const post401State = applyAdminAuthFailureToFeedback(pre401State, {
    kind: 'session_expired',
  });
  assert.equal(post401State.toast, null);
  assert.equal(post401State.loadError, null);
  assert.deepEqual(post401State.loginError, { kind: 'session_expired' });

  const noop = () => {};
  for (const locale of ['vi', 'en'] as const) {
    const html = renderToStaticMarkup(
      React.createElement(AdminLoginGate, {
        loginEmail: SUPER_ADMIN_EMAIL,
        loginLoading: false,
        loginError: post401State.loginError,
        toast: post401State.toast,
        localeOverride: locale,
        onLoginEmailChange: noop,
        onSubmit: noop,
      })
    );

    const alertMatches = html.match(/role="alert"/g) ?? [];
    assert.equal(
      alertMatches.length,
      1,
      `401 login gate in ${locale} must render exactly 1 role="alert" (no duplicate toast/banner)`
    );
    assert.match(html, /data-testid="admin-login-error"/);
    assert.doesNotMatch(html, /data-testid="admin-toast"/);
    assert.doesNotMatch(html, /Missing or invalid session token/);
    if (locale === 'vi') {
      assert.match(html, /Phiên đăng nhập Super Admin đã hết hạn/);
    } else {
      assert.match(html, /Super Admin session expired/);
    }
  }

  // Defensive guard: even if a toast object were passed alongside loginError,
  // login gate suppresses toast rendering so only one alert is ever shown.
  const staleToast = createAdminToastState({
    id: 11,
    type: 'error',
    source: 'admin_fetch',
    message: { kind: 'session_expired' },
  });
  assert.equal(
    shouldRenderLoginGateToast(staleToast, { kind: 'session_expired' }),
    false
  );
  const guardedHtml = renderToStaticMarkup(
    React.createElement(AdminLoginGate, {
      loginEmail: SUPER_ADMIN_EMAIL,
      loginLoading: false,
      loginError: { kind: 'session_expired' },
      toast: staleToast,
      localeOverride: 'en',
      onLoginEmailChange: noop,
      onSubmit: noop,
    })
  );
  assert.equal((guardedHtml.match(/role="alert"/g) ?? []).length, 1);
  assert.doesNotMatch(guardedHtml, /data-testid="admin-toast"/);
});

test('Task 45: 503 OWNER_SESSION_VERSION_UNAVAILABLE and generic 5xx show friendly localized messages, keep session intact, and hide raw technical details', () => {
  // 1. 503 OWNER_SESSION_VERSION_UNAVAILABLE across fetch, action, and audit
  for (const scope of ['fetch', 'action', 'audit'] as const) {
    const result = classifyAdminApiFailure({
      status: 503,
      code: 'OWNER_SESSION_VERSION_UNAVAILABLE',
      error: 'Could not read the current owner session version.',
      scope,
    });
    assert.equal(
      result.authAction,
      'keep_session',
      `503 OWNER_SESSION_VERSION_UNAVAILABLE on ${scope} must keep session intact`
    );
    assert.deepEqual(result.message, {
      kind: 'owner_session_version_unavailable',
    });

    const viText = formatAdminFeedbackMessage(result.message, 'vi');
    const enText = formatAdminFeedbackMessage(result.message, 'en');
    assertFriendlyLocalizedText(viText, `503 session-version (${scope}, vi)`);
    assertFriendlyLocalizedText(enText, `503 session-version (${scope}, en)`);
    assert.match(viText, /Phiên của bạn vẫn được giữ nguyên/);
    assert.match(enText, /Your session is still active/);
    assert.notEqual(viText, enText);
  }

  // 2. Generic 5xx responses (500, 502, 503, 504) including raw SQL/config/HTML errors
  const fiveXxCases = [
    {
      status: 500,
      code: 'ADMIN_DB_QUERY_FAILED',
      error:
        'Lỗi truy vấn bảng dữ liệu quản trị (profiles): relation "public.profiles" does not exist',
    },
    {
      status: 503,
      code: 'SUPABASE_NOT_READY',
      error:
        'Không thể kết nối hoặc khởi tạo cơ sở dữ liệu Supabase (ECONNREFUSED 127.0.0.1:5432).',
    },
    {
      status: 500,
      code: 'SERVER_AUTH_MISCONFIGURED',
      error: 'Lỗi cấu hình xác thực phiên quản trị trên máy chủ.',
    },
    {
      status: 500,
      error: 'MISSING_SERVICE_ROLE_KEY: TypeError stack trace details',
    },
    {
      status: 502,
      invalidJson: true,
      error: '<html>502 Bad Gateway</html>',
    },
    {
      status: 504,
      invalidJson: true,
    },
  ];

  for (const scope of ['fetch', 'action', 'audit'] as const) {
    for (const c of fiveXxCases) {
      const result = classifyAdminApiFailure({ ...c, scope });
      assert.equal(
        result.authAction,
        'keep_session',
        `HTTP ${c.status} on ${scope} must keep session intact`
      );
      const viText = formatAdminFeedbackMessage(result.message, 'vi');
      const enText = formatAdminFeedbackMessage(result.message, 'en');
      assertFriendlyLocalizedText(viText, `HTTP ${c.status} (${scope}, vi)`);
      assertFriendlyLocalizedText(enText, `HTTP ${c.status} (${scope}, en)`);
      assert.notEqual(viText, enText);
    }
  }

  // 3. Network failure also keeps session intact and avoids raw browser errors
  const netFailure = classifyAdminNetworkFailure();
  assert.equal(netFailure.authAction, 'keep_session');
  assertFriendlyLocalizedText(
    formatAdminFeedbackMessage(netFailure.message, 'vi'),
    'network failure vi'
  );
  assertFriendlyLocalizedText(
    formatAdminFeedbackMessage(netFailure.message, 'en'),
    'network failure en'
  );

  // 4. 403 security preserved: non-admin 403 clears session; only action reseed 403 keeps session
  assert.equal(
    classifyAdminApiFailure({ status: 403, scope: 'fetch' }).authAction,
    'clear_session'
  );
  assert.equal(
    classifyAdminApiFailure({
      status: 403,
      code: 'DEMO_RESEED_FORBIDDEN_IN_PRODUCTION',
      scope: 'fetch',
    }).authAction,
    'clear_session'
  );
  assert.equal(
    classifyAdminApiFailure({ status: 403, scope: 'audit' }).authAction,
    'clear_session'
  );
  assert.equal(
    classifyAdminApiFailure({ status: 403, scope: 'action' }).authAction,
    'clear_session'
  );
  const reseedBlocked = classifyAdminApiFailure({
    status: 403,
    code: 'DEMO_RESEED_FORBIDDEN_IN_PRODUCTION',
    scope: 'action',
  });
  assert.equal(reseedBlocked.authAction, 'keep_session');
  assert.deepEqual(reseedBlocked.message, { kind: 'demo_reseed_forbidden' });

  // 5. 4xx domain errors (e.g. 400/409 on action) preserve domain error & keep session
  const domainConflict = classifyAdminApiFailure({
    status: 409,
    error: 'Email chủ quán đã tồn tại trong hệ thống.',
    scope: 'action',
  });
  assert.equal(domainConflict.authAction, 'keep_session');
  assert.equal(
    formatAdminFeedbackMessage(domainConflict.message, 'vi'),
    'Email chủ quán đã tồn tại trong hệ thống.'
  );
});

test('Server 401/403/503 OWNER_SESSION_VERSION_UNAVAILABLE contracts remain intact and map cleanly in UI classifier', async () => {
  const prevEnv = process.env.NODE_ENV;
  const prevSecret = process.env.SESSION_SECRET;
  const prevConsoleError = console.error;
  (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
  process.env.SESSION_SECRET = 'test-production-session-secret-at-least-32-chars!!';
  console.error = () => {};

  const failingSessionVersionDb = {
    from(table: string) {
      assert.equal(table, 'profiles');
      return {
        select(columns: string) {
          assert.equal(columns, 'session_version');
          return {
            eq() {
              return {
                async maybeSingle() {
                  return {
                    data: null,
                    error: { message: 'connection reset by peer' },
                  };
                },
              };
            },
          };
        },
      };
    },
  };

  setSupabaseDbClientForTests(failingSessionVersionDb as never);

  try {
    // 1. Unauthenticated request -> still 401
    const unauthRes = await adminGet(new Request('http://localhost/api/admin'));
    assert.equal(unauthRes.status, 401);
    const unauthBody = await unauthRes.json();
    const unauthClassified = classifyAdminApiFailure({
      status: unauthRes.status,
      code: unauthBody.code,
      error: unauthBody.error,
      scope: 'fetch',
    });
    assert.equal(unauthClassified.authAction, 'clear_session');
    assert.deepEqual(unauthClassified.message, { kind: 'session_expired' });

    // 2. Non-admin signed token -> still 403 (using non-UUID owner id that skips session_version DB check)
    const ownerToken = issueSessionToken({
      id: 'owner-fnb-001',
      email: 'owner@qlaok.com',
      role: 'owner',
      is_admin: false,
    });
    const forbiddenRes = await adminGet(
      new Request('http://localhost/api/admin', {
        headers: { Authorization: `Bearer ${ownerToken}` },
      })
    );
    assert.equal(forbiddenRes.status, 403);
    const forbiddenBody = await forbiddenRes.json();
    const forbiddenClassified = classifyAdminApiFailure({
      status: forbiddenRes.status,
      code: forbiddenBody.code,
      error: forbiddenBody.error,
      scope: 'fetch',
    });
    assert.equal(forbiddenClassified.authAction, 'clear_session');
    assert.deepEqual(forbiddenClassified.message, { kind: 'admin_forbidden' });

    // 3. Valid Super Admin token when session_version lookup fails in production -> 503 OWNER_SESSION_VERSION_UNAVAILABLE
    const adminToken = issueSessionToken({
      id: SUPER_ADMIN_ID,
      email: SUPER_ADMIN_EMAIL,
      role: 'admin',
      is_admin: true,
    });

    const getRes = await adminGet(
      new Request('http://localhost/api/admin', {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    );
    assert.equal(getRes.status, 503);
    const getBody = await getRes.json();
    assert.equal(getBody.code, 'OWNER_SESSION_VERSION_UNAVAILABLE');

    const postRes = await adminPost(
      new Request('http://localhost/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ action: 'update_owner_plan' }),
      })
    );
    assert.equal(postRes.status, 503);
    const postBody = await postRes.json();
    assert.equal(postBody.code, 'OWNER_SESSION_VERSION_UNAVAILABLE');

    const auditRes = await adminAuditGet(
      new Request('http://localhost/api/admin/audit?limit=10', {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    );
    assert.equal(auditRes.status, 503);
    const auditBody = await auditRes.json();
    assert.equal(auditBody.code, 'OWNER_SESSION_VERSION_UNAVAILABLE');

    // Feed real server responses into the UI classifier
    for (const [scope, res, body] of [
      ['fetch', getRes, getBody],
      ['action', postRes, postBody],
      ['audit', auditRes, auditBody],
    ] as const) {
      const classified = classifyAdminApiFailure({
        status: res.status,
        code: body.code,
        error: body.error,
        scope,
      });
      assert.equal(classified.authAction, 'keep_session');
      assert.deepEqual(classified.message, {
        kind: 'owner_session_version_unavailable',
      });
      assertFriendlyLocalizedText(
        formatAdminFeedbackMessage(classified.message, 'vi'),
        `live 503 ${scope} vi`
      );
      assertFriendlyLocalizedText(
        formatAdminFeedbackMessage(classified.message, 'en'),
        `live 503 ${scope} en`
      );
    }
  } finally {
    console.error = prevConsoleError;
    (process.env as Record<string, string | undefined>).NODE_ENV = prevEnv;
    if (prevSecret === undefined) {
      delete process.env.SESSION_SECRET;
    } else {
      process.env.SESSION_SECRET = prevSecret;
    }
    setSupabaseDbClientForTests(null);
  }
});

test('Super Admin page wires tasks 35, 36, 37, 45 feedback helpers while preserving quick-plan and metrics edits', () => {
  const adminPageSource = fs.readFileSync(
    path.join(repoRoot, 'src/app/(admin)/admin/page.tsx'),
    'utf8'
  );

  // Task 35: scoped fetch-error toast clearing on retry success
  assert.match(adminPageSource, /clearObsoleteFetchErrorToast/);
  assert.match(adminPageSource, /clearFetchErrorToast\(\)/);
  assert.match(adminPageSource, /showToastMessage\('error', failure\.message, 'admin_fetch'\)/);
  assert.match(adminPageSource, /showToastMessage\('success', successMsg, 'admin_action'\)/);

  // Task 36: structured loginError rendered by AdminLoginGate (live locale updates)
  assert.match(adminPageSource, /<AdminLoginGate/);
  assert.match(adminPageSource, /validateAdminGateEmail\(loginEmail\)/);

  // Task 37: single alert on auth failure (handleAdminAuthFailure clears toast, never emits toast)
  assert.match(adminPageSource, /handleAdminAuthFailure/);
  assert.match(
    adminPageSource,
    /handleAdminAuthFailure = useCallback\([\s\S]*?clearStoredAuthOwner\(\);[\s\S]*?clearToast\(\);[\s\S]*?setLoginError\(message\);/
  );

  // Task 45: unified failure classification for fetch, action, and audit
  assert.match(adminPageSource, /classifyAdminApiFailure\(/);
  assert.match(adminPageSource, /classifyAdminNetworkFailure\(\)/);

  // Existing dirty edits preserved: quick-plan dialog & today-orders overview metrics
  assert.match(adminPageSource, /AdminQuickPlanConfirmDialog/);
  assert.match(adminPageSource, /createAdminQuickPlanFlow/);
  assert.match(adminPageSource, /resolveAdminOverviewTodayOrderCount/);
  assert.match(adminPageSource, /data-testid="admin-overview-today-orders"/);
  assert.match(adminPageSource, /data-testid="admin-overview-today-gmv"/);
});
