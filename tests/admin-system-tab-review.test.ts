import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AdminSystemHealthSection } from '@/components/admin/AdminSystemHealthSection';
import {
  resolveAdminAiGatewayStatus,
  resolveAdminObjectStorageStatus,
  resolveAdminReseedCopy,
  sanitizeSystemEndpointOrigin,
  sanitizeSystemModelLabel,
  type AdminSystemHealthData,
} from '@/lib/admin-system-health';
import { formatAdminFeedbackMessage } from '@/lib/admin-ui-feedback';

const repoRoot = process.cwd();

const BASE_SYSTEM_HEALTH: AdminSystemHealthData = {
  supabaseConnected: true,
  supabaseUrl: 'https://db.example.test',
  aiGatewayUrl: '',
  aiTextModel: 'combo1',
  aiVisionModel: 'combo2',
  r2Configured: false,
  demoReseedAllowed: false,
  tableCounts: {
    profiles: 12,
    shops: 8,
    categories: 24,
    items: 145,
    posts: 19,
    analytics_events: 942,
    payment_transactions: 37,
    mpos_orders: 215,
  },
  serverTime: '2026-11-25T01:00:00.000Z',
};

const noop = () => {};

test('Task #33: endpoint and model sanitizers strip credentials, query tokens, paths, and reject malformed secrets', () => {
  assert.equal(
    sanitizeSystemEndpointOrigin(
      'https://user:super-secret-pass@ai.staging.example.com/v1/chat?api_key=sk-live-999&token=abc#frag'
    ),
    'https://ai.staging.example.com'
  );
  assert.equal(
    sanitizeSystemEndpointOrigin('http://127.0.0.1:8080/v1?key=secret-token'),
    'http://127.0.0.1:8080'
  );
  assert.equal(sanitizeSystemEndpointOrigin(''), null);
  assert.equal(sanitizeSystemEndpointOrigin('   '), null);
  assert.equal(
    sanitizeSystemEndpointOrigin('sk-live-raw-secret-without-scheme'),
    null
  );
  assert.equal(
    sanitizeSystemEndpointOrigin('javascript:alert(1)?token=abc'),
    null
  );

  assert.equal(sanitizeSystemModelLabel('combo1'), 'combo1');
  assert.equal(
    sanitizeSystemModelLabel('openai/gpt-4o-mini'),
    'openai/gpt-4o-mini'
  );
  assert.equal(
    sanitizeSystemModelLabel('https://user:pass@host/model?token=123'),
    null
  );
  assert.equal(sanitizeSystemModelLabel('Bearer sk-secret-123'), null);
  assert.equal(sanitizeSystemModelLabel('model?api_key=secret'), null);
});

test('Task #33: AI gateway status truthfully reflects configured vs unconfigured state and never leaks secrets', () => {
  // 1. Unconfigured gateway must NOT claim READY
  for (const locale of ['vi', 'en'] as const) {
    const unconfigured = resolveAdminAiGatewayStatus(BASE_SYSTEM_HEALTH, locale);
    assert.equal(unconfigured.status, 'unconfigured');
    assert.equal(unconfigured.gatewayOrigin, null);
    assert.doesNotMatch(unconfigured.badgeLabel, /\bREADY\b/i);
    assert.match(
      unconfigured.badgeLabel,
      locale === 'vi' ? /CHƯA CẤU HÌNH/ : /NOT CONFIGURED/
    );
  }

  // 2. Configured gateway with credentials + query tokens must only expose safe origin
  const dirtyHealth: AdminSystemHealthData = {
    ...BASE_SYSTEM_HEALTH,
    aiGatewayUrl:
      'https://svc_user:topsecret99@gateway.qlaok.test/v1?token=tok_secret_777#hash',
    aiTextModel: 'combo1',
    aiVisionModel: 'combo2',
  };
  for (const locale of ['vi', 'en'] as const) {
    const configured = resolveAdminAiGatewayStatus(dirtyHealth, locale);
    assert.equal(configured.status, 'configured');
    assert.equal(configured.gatewayOrigin, 'https://gateway.qlaok.test');
    assert.equal(configured.gatewayDisplay, 'https://gateway.qlaok.test');
    assert.doesNotMatch(configured.gatewayDisplay, /svc_user|topsecret99|tok_secret_777|\/v1|hash/);
    assert.doesNotMatch(configured.badgeLabel, /\bREADY\b/i);
  }

  // 3. Explicit server boolean aiConfigured=false overrides non-empty URL
  const explicitlyDisabled = resolveAdminAiGatewayStatus(
    {
      ...dirtyHealth,
      aiConfigured: false,
    },
    'en'
  );
  assert.equal(explicitlyDisabled.status, 'unconfigured');
  assert.equal(explicitlyDisabled.badgeLabel, 'NOT CONFIGURED');
});

test('Task #33: object storage status truthfully reflects r2Configured and optional garageConfigured without overclaiming', () => {
  // Current /api/admin contract (only r2Configured boolean)
  const r2FalseVi = resolveAdminObjectStorageStatus(
    { r2Configured: false },
    'vi'
  );
  assert.equal(r2FalseVi.status, 'partial');
  assert.equal(r2FalseVi.badgeLabel, 'R2 CHƯA CẤU HÌNH');
  assert.match(r2FalseVi.primaryValue, /Chưa có trong payload/);
  assert.equal(r2FalseVi.fallbackValue, 'Chưa cấu hình');

  const r2TrueEn = resolveAdminObjectStorageStatus(
    { r2Configured: true },
    'en'
  );
  assert.equal(r2TrueEn.status, 'configured');
  assert.equal(r2TrueEn.badgeLabel, 'R2 CONFIGURED');
  assert.equal(r2TrueEn.fallbackValue, 'Configured');
  assert.match(r2TrueEn.primaryValue, /Not reported/);

  // Enriched contract if garageConfigured is ever added
  const garageTrueEn = resolveAdminObjectStorageStatus(
    { r2Configured: false, garageConfigured: true },
    'en'
  );
  assert.equal(garageTrueEn.status, 'configured');
  assert.equal(garageTrueEn.badgeLabel, 'CONFIGURED');
  assert.equal(garageTrueEn.primaryValue, 'Configured');
  assert.equal(garageTrueEn.fallbackValue, 'Not configured');
  assert.match(garageTrueEn.note, /does not probe live connectivity/i);

  const r2FallbackVi = resolveAdminObjectStorageStatus(
    { r2Configured: true, garageConfigured: false },
    'vi'
  );
  assert.equal(r2FallbackVi.status, 'configured');
  assert.equal(r2FallbackVi.primaryValue, 'Chưa cấu hình');
  assert.equal(r2FallbackVi.fallbackValue, 'Đã cấu hình');
  assert.match(r2FallbackVi.note, /không kiểm tra kết nối trực tiếp/i);
});

test('Task #33: /api/admin reports complete AI, Garage, and R2 configuration state without secrets', () => {
  const adminRouteSource = fs.readFileSync(
    path.join(repoRoot, 'src/app/api/admin/route.ts'),
    'utf8'
  );
  const systemHealthBlock = adminRouteSource.slice(
    adminRouteSource.indexOf('systemHealth: {')
  );

  assert.match(
    systemHealthBlock,
    /aiConfigured:\s*Boolean\(\s*process\.env\.AI_BASE_URL\?\.trim\(\)\s*&&\s*process\.env\.AI_API_KEY\?\.trim\(\)\s*\)/
  );
  assert.match(systemHealthBlock, /garageConfigured:\s*isGarageConfigured\(\)/);
  assert.match(systemHealthBlock, /r2Configured:\s*isR2Configured\(\)/);
  assert.match(
    systemHealthBlock,
    /aiGatewayUrl:\s*sanitizeSystemEndpointOrigin\(process\.env\.AI_BASE_URL\)\s*\|\|\s*''/
  );
  assert.doesNotMatch(
    systemHealthBlock,
    /aiGatewayUrl:\s*process\.env\.AI_BASE_URL/
  );
  assert.doesNotMatch(
    systemHealthBlock,
    /AI_API_KEY\s*[:,]|S3_SECRET_ACCESS_KEY\s*[:,]|R2_SECRET_ACCESS_KEY\s*[:,]/
  );
});

test('Task #33: reseed locked copy is neutral and environment-independent unless authoritative environment exists', () => {
  for (const locale of ['vi', 'en'] as const) {
    const lockedNeutral = resolveAdminReseedCopy(
      { canReseedDemoData: false },
      locale
    );
    assert.doesNotMatch(
      lockedNeutral.description,
      /production/i,
      `Neutral locked description (${locale}) must not claim Production`
    );
    assert.doesNotMatch(
      lockedNeutral.buttonLabel,
      /production/i,
      `Neutral locked button (${locale}) must not claim Production`
    );

    const feedbackToast = formatAdminFeedbackMessage(
      { kind: 'demo_reseed_forbidden' },
      locale
    );
    assert.doesNotMatch(
      feedbackToast,
      /production/i,
      `Feedback toast (${locale}) must not claim Production`
    );

    const lockedStaging = resolveAdminReseedCopy(
      { canReseedDemoData: false, deploymentEnvironment: 'staging' },
      locale
    );
    assert.match(lockedStaging.description, /Staging/);
    assert.match(lockedStaging.buttonLabel, /Staging/);

    const lockedProd = resolveAdminReseedCopy(
      { canReseedDemoData: false, deploymentEnvironment: 'production' },
      locale
    );
    assert.match(lockedProd.description, /Production/);
    assert.match(lockedProd.buttonLabel, /Production/);

    const allowed = resolveAdminReseedCopy(
      { canReseedDemoData: true },
      locale
    );
    assert.match(
      allowed.buttonLabel,
      locale === 'vi' ? /Khôi phục dữ liệu mẫu/ : /Restore Demo Data/
    );
  }
});

test('Tasks #33 & #43: AdminSystemHealthSection renders full table names, truthful statuses, locked semantics, and responsive stacking/touch classes in VI & EN', () => {
  const healthWithSecrets: AdminSystemHealthData = {
    ...BASE_SYSTEM_HEALTH,
    aiGatewayUrl:
      'https://admin_key:secret_pw@ai.example.test/v1?api_key=leak_me_not',
    r2Configured: false,
    demoReseedAllowed: false,
  };

  for (const locale of ['vi', 'en'] as const) {
    const html = renderToStaticMarkup(
      React.createElement(AdminSystemHealthSection, {
        systemHealth: healthWithSecrets,
        locale,
        refreshLabel: locale === 'vi' ? 'Làm mới' : 'Refresh',
        loading: false,
        actionBusy: false,
        canReseedDemoData: false,
        aiTestInput: 'Phở bò tái nạm',
        aiTestLoading: false,
        aiTestOutput: null,
        onRefresh: noop,
        onReseedDemoData: noop,
        onAiTestInputChange: noop,
        onTestAiTranslate: noop,
      })
    );

    // #33: full table names present and not truncated with ellipsis utility
    assert.match(html, /data-testid="admin-table-count-analytics_events"/);
    assert.match(html, /data-testid="admin-table-count-payment_transactions"/);
    assert.match(html, />analytics_events</);
    assert.match(html, />payment_transactions</);
    assert.doesNotMatch(
      html,
      /class="[^"]*truncate[^"]*">analytics_events</
    );
    assert.doesNotMatch(
      html,
      /class="[^"]*truncate[^"]*">payment_transactions</
    );

    // #33: sanitized AI gateway origin shown, credentials/query tokens absent
    assert.match(html, /https:\/\/ai\.example\.test/);
    assert.doesNotMatch(html, /admin_key|secret_pw|leak_me_not|\/v1\?/);
    assert.match(html, /data-testid="admin-ai-status-badge"/);
    assert.match(html, /data-testid="admin-system-storage-status"/);
    assert.match(html, /data-testid="admin-storage-status-badge"/);

    // #33: neutral reseed locked copy and disabled semantics preserved
    assert.match(
      html,
      /data-testid="admin-reseed-demo-btn"[^>]*disabled=""[^>]*aria-disabled="true"/
    );
    assert.doesNotMatch(html, /Production/i);

    // #43: responsive stacking + usable touch targets on AI test row and reseed row
    assert.match(
      html,
      /data-testid="admin-reseed-row"[^>]*class="[^"]*flex-col[^"]*sm:flex-row/
    );
    assert.match(
      html,
      /data-testid="admin-reseed-demo-btn"[^>]*class="[^"]*w-full[^"]*sm:w-auto[^"]*min-h-11/
    );
    assert.match(
      html,
      /data-testid="admin-ai-test-row"[^>]*class="[^"]*flex-col[^"]*sm:flex-row/
    );
    assert.match(
      html,
      /data-testid="admin-ai-test-input"[^>]*class="[^"]*min-w-0[^"]*w-full[^"]*sm:flex-1[^"]*min-h-11/
    );
    assert.match(
      html,
      /data-testid="admin-ai-test-btn"[^>]*class="[^"]*w-full[^"]*sm:w-auto[^"]*min-h-11/
    );
  }
});

test('Super Admin page wires AdminSystemHealthSection while preserving server reseed gate and existing edits', () => {
  const adminPageSource = fs.readFileSync(
    path.join(repoRoot, 'src/app/(admin)/admin/page.tsx'),
    'utf8'
  );

  assert.match(adminPageSource, /import \{ AdminSystemHealthSection \} from '@\/components\/admin\/AdminSystemHealthSection'/);
  assert.match(adminPageSource, /<AdminSystemHealthSection/);
  assert.match(
    adminPageSource,
    /const canReseedDemoData =\s*process\.env\.NODE_ENV !== 'production' &&\s*data\?\.systemHealth\?\.demoReseedAllowed !== false;/
  );
  assert.doesNotMatch(adminPageSource, /Đã khóa trên Production/);
  assert.doesNotMatch(adminPageSource, /Disabled in Production/);
});
