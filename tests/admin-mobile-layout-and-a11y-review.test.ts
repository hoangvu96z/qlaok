import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const repoRoot = process.cwd();

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(repoRoot, relPath), 'utf8');
}

test('Task #44: Super Admin Overview CTA prevents narrow-width squeeze and mobile nav exposes horizontal scroll affordances', () => {
  const adminSource = readSource('src/app/(admin)/admin/page.tsx');

  // Overview "Manage Owners" CTA wraps container and never squeezes CTA text
  assert.match(
    adminSource,
    /flex flex-wrap items-start justify-between gap-2[\s\S]*?data-testid="overview-manage-owners-cta"[\s\S]*?shrink-0 items-center whitespace-nowrap/
  );

  // Mobile horizontal admin nav computes overflow and exposes left/right scroll buttons, fades, and active scrollIntoView
  assert.match(adminSource, /computeHorizontalOverflowState/);
  assert.match(adminSource, /computeNextHorizontalScrollLeft/);
  assert.match(adminSource, /data-testid="admin-nav-container"/);
  assert.match(adminSource, /data-testid="admin-nav-scroll-start"/);
  assert.match(adminSource, /data-testid="admin-nav-scroll-end"/);
  assert.match(adminSource, /data-testid="admin-nav-fade-start"/);
  assert.match(adminSource, /data-testid="admin-nav-fade-end"/);
  assert.match(adminSource, /data-testid="admin-nav-scroll-track"/);
  assert.match(adminSource, /adminNavTabRefs\.current\[activeTab\][\s\S]*?scrollIntoView/);
});

test('Task #42: Super Admin Shops card actions stack cleanly on mobile viewports', () => {
  const adminSource = readSource('src/app/(admin)/admin/page.tsx');

  assert.match(
    adminSource,
    /data-testid=\{`admin-shop-card-actions-\$\{shop\.id\}`\}[\s\S]*?flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2/
  );
  assert.match(
    adminSource,
    /grid grid-cols-\[1fr_auto_auto\] sm:flex sm:items-center gap-1\.5 w-full sm:w-auto/
  );
});

test('Task #8: Login page adapts to light mode and meets touch-target and contrast requirements', () => {
  const loginSource = readSource('src/app/(auth)/login/page.tsx');
  const i18nProviderSource = readSource('src/components/ui/AppI18nProvider.tsx');
  const sepayManagerSource = readSource('src/components/dashboard/ShopSePayWebhookManager.tsx');
  const catalogSource = readSource('src/app/(dashboard)/dashboard/catalog/page.tsx');

  // Login page uses light-first classes with dark: variants instead of hardcoded dark-only background
  assert.match(loginSource, /bg-stone-50 text-stone-900 dark:bg-stone-950 dark:text-stone-100/);
  assert.match(loginSource, /bg-white\/95 border border-stone-200 dark:bg-stone-900\/90 dark:border-stone-800/);
  assert.doesNotMatch(loginSource, /<AppLanguageSwitcher\s+variant="dark"\s*\/>/);
  assert.match(loginSource, /<AppLanguageSwitcher\s*\/>/);

  // Touch targets for language switcher, password toggles, category actions, and secret eye toggle >= 28-36px
  assert.match(i18nProviderSource, /min-h-9 min-w-9/);
  assert.match(i18nProviderSource, /bg-emerald-700 text-white/);
  assert.match(sepayManagerSource, /h-9 w-9/);
  assert.match(catalogSource, /data-testid=\{`rename-category-btn-\$\{cat\.id\}`\}[\s\S]*?min-h-9 min-w-9/);
  assert.match(loginSource, /data-testid="login-mode-owner-btn"[\s\S]*?min-h-9/);
  assert.match(loginSource, /aria-pressed=\{showOwnerPassword\}[\s\S]*?min-h-8 min-w-8/);
});
