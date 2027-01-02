// Real-browser Playwright verification + HTTP request ledger for Qlaok To-Do #13
// (strictly read-only saved storefront preview on /dashboard/settings and /dashboard/posts).
// Runs strictly on loopback with synthetic demo data — NEVER touches staging/production or real customer data.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT_DIR = process.cwd();
const SCREENSHOT_DIR = path.join(ROOT_DIR, 'output/playwright/2026-11-25');
const NEXT_PORT = 3121;
const PROXY_PORT = 3120;
const BASE_URL = `http://127.0.0.1:${PROXY_PORT}`;

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  try {
    return require('playwright');
  } catch {
    const npxRoot = path.join(process.env.HOME || '', '.npm/_npx');
    if (fs.existsSync(npxRoot)) {
      for (const dir of fs.readdirSync(npxRoot)) {
        const candidate = path.join(npxRoot, dir, 'node_modules/playwright');
        if (fs.existsSync(candidate)) {
          return require(candidate);
        }
      }
    }
    throw new Error('Playwright package not found in local node_modules or ~/.npm/_npx');
  }
}

function findCachedChromiumExecutable(chromium) {
  try {
    const defaultPath = chromium.executablePath();
    if (defaultPath && fs.existsSync(defaultPath)) return defaultPath;
  } catch {
    // fallback to cache search
  }
  const cacheDir = path.join(process.env.HOME || '', 'Library/Caches/ms-playwright');
  if (fs.existsSync(cacheDir)) {
    const dirs = fs
      .readdirSync(cacheDir)
      .filter((d) => d.startsWith('chromium_headless_shell-'))
      .sort()
      .reverse();
    for (const dir of dirs) {
      for (const sub of ['chrome-headless-shell-mac-arm64', 'chrome-headless-shell-mac-x64', 'chrome-linux']) {
        const candidate = path.join(cacheDir, dir, sub, 'chrome-headless-shell');
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  return undefined;
}

const FIXTURE_OWNER = {
  id: 'owner-demo-13',
  email: 'owner.demo@example.test',
  full_name: 'Chủ quán Demo',
  role: 'owner',
  plan: 'premium',
  created_at: '2026-11-01T00:00:00.000Z',
};

const FIXTURE_SHOP = {
  id: 'shop-pho-hoi-an-demo',
  owner_id: FIXTURE_OWNER.id,
  slug: 'pho-hoi-an',
  name: 'Phở Hội An (Saved)',
  vertical: 'fnb',
  tagline_i18n: {
    vi: 'Hương vị gia truyền đã lưu',
    en: 'Saved heritage flavors',
  },
  description_i18n: {
    vi: 'Quán phở demo dùng cho kiểm thử xem trước chỉ đọc.',
    en: 'Demo pho shop for read-only preview verification.',
  },
  logo_url: null,
  cover_urls: [],
  address: '123 Đường Demo, Hội An',
  city: 'Hội An',
  google_maps_url: 'https://maps.example.test/pho-hoi-an',
  google_review_url: 'https://reviews.example.test/pho-hoi-an',
  phone_contact: '0900000000',
  zalo_phone: '0900000000',
  wifi_info: { ssid: 'PhoDemo_WiFi', password: 'demo-wifi-password' },
  opening_hours: {
    mon: { open: '00:00', close: '23:59', closed: false },
    tue: { open: '00:00', close: '23:59', closed: false },
    wed: { open: '00:00', close: '23:59', closed: false },
    thu: { open: '00:00', close: '23:59', closed: false },
    fri: { open: '00:00', close: '23:59', closed: false },
    sat: { open: '00:00', close: '23:59', closed: false },
    sun: { open: '00:00', close: '23:59', closed: false },
  },
  opening_hours_confirmed: true,
  supported_langs: ['vi', 'en'],
  currency: 'VND',
  theme_config: {
    primaryColor: '#10b981',
    layout: 'list',
    backgroundStyle: 'clean',
    promoBanner: {
      enabled: true,
      badgeText: 'ƯU ĐÃI ĐÃ LƯU',
      title: 'Giảm 10% cho đơn từ 100.000đ',
      subtitle: 'Áp dụng cho toàn bộ món phở đã lưu',
      bgGradient: 'amber_rose',
      discountType: 'percent',
      discountValue: 10,
      minOrderAmount: 100000,
      voucherCode: 'SAVED10',
    },
  },
  is_published: true,
  created_at: '2026-11-01T00:00:00.000Z',
};

const FIXTURE_CATEGORIES = [
  {
    id: 'cat-pho',
    shop_id: FIXTURE_SHOP.id,
    name_i18n: { vi: 'Phở truyền thống', en: 'Traditional Pho' },
    sort_order: 1,
    is_active: true,
  },
  {
    id: 'cat-drinks',
    shop_id: FIXTURE_SHOP.id,
    name_i18n: { vi: 'Thức uống', en: 'Drinks' },
    sort_order: 2,
    is_active: true,
  },
];

const FIXTURE_ITEMS = [
  {
    id: 'item-pho-tai',
    shop_id: FIXTURE_SHOP.id,
    category_id: 'cat-pho',
    name_i18n: { vi: 'Phở bò tái nạm', en: 'Rare & Brisket Pho' },
    desc_i18n: { vi: 'Nước dùng ninh xương 12 giờ', en: '12-hour simmered beef broth' },
    price: 65000,
    options_json: [
      {
        id: 'opt-size',
        name_i18n: { vi: 'Kích cỡ', en: 'Size' },
        required: true,
        choices: [
          { id: 'size-m', label_i18n: { vi: 'Tô thường', en: 'Regular' }, extra_price: 0 },
          { id: 'size-l', label_i18n: { vi: 'Tô đặc biệt', en: 'Special' }, extra_price: 15000 },
        ],
      },
    ],
    is_available: true,
    is_featured: true,
    view_count: 42,
    sort_order: 1,
  },
  {
    id: 'item-tra-da',
    shop_id: FIXTURE_SHOP.id,
    category_id: 'cat-drinks',
    name_i18n: { vi: 'Trà đá chanh', en: 'Iced Lime Tea' },
    desc_i18n: { vi: 'Mát lạnh giải nhiệt', en: 'Refreshing iced tea' },
    price: 15000,
    options_json: [],
    is_available: true,
    is_featured: false,
    view_count: 15,
    sort_order: 2,
  },
];

const FIXTURE_TABLES = [
  {
    id: 'tbl-demo-1',
    shop_id: FIXTURE_SHOP.id,
    name: 'Bàn 01',
    table_code: 'B01',
    section: 'Tầng 1',
    capacity: 4,
    is_active: true,
    is_archived: false,
    sort_order: 1,
    created_at: '2026-11-01T00:00:00.000Z',
  },
];

const FIXTURE_POSTS = [
  {
    id: 'post-demo-1',
    shop_id: FIXTURE_SHOP.id,
    title_i18n: { vi: 'Thông báo giờ mở cửa đã lưu', en: 'Saved opening hours notice' },
    content_i18n: { vi: 'Phục vụ cả tuần.', en: 'Open all week.' },
    is_pinned: true,
    created_at: '2026-11-01T00:00:00.000Z',
  },
];

const FIXTURE_MEMBERSHIP = {
  id: 'mem-owner-13',
  shop_id: FIXTURE_SHOP.id,
  user_id: FIXTURE_OWNER.id,
  role: 'owner',
  is_active: true,
  permissions: [
    'orders.view',
    'orders.create',
    'orders.edit',
    'orders.fulfill',
    'orders.cancel',
    'payment.collect',
    'payment.refund',
    'discounts.apply',
    'catalog.manage',
    'inventory.adjust',
    'promotions.manage',
    'reports.view',
    'settings.manage',
    'staff.manage',
  ],
};

async function waitForHttp(url, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function run() {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const { chromium } = loadPlaywright();

  const useProdStart = process.argv.includes('--start');
  const nextSubcommand = useProdStart ? 'start' : 'dev';

  // Start isolated Next.js server with empty DB env so it NEVER touches staging/production
  const nextProc = spawn(
    'npx',
    ['next', nextSubcommand, '--port', String(NEXT_PORT), '--hostname', '127.0.0.1'],
    {
      cwd: ROOT_DIR,
      env: {
        ...process.env,
        NEXT_PUBLIC_SUPABASE_URL: '',
        NEXT_PUBLIC_SUPABASE_ANON_KEY: '',
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: '',
        SUPABASE_SERVICE_ROLE_KEY: '',
        QLAOK_DATABASE_URL: '',
        SESSION_SECRET: 'local-disposable-qa-secret-at-least-32-chars',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );

  let nextLogs = '';
  nextProc.stdout.on('data', (d) => {
    nextLogs += d.toString();
  });
  nextProc.stderr.on('data', (d) => {
    nextLogs += d.toString();
  });

  // Server-side request ledger
  const proxyLedger = [];
  let simulateStorefrontError = false;

  const proxyServer = http.createServer((req, res) => {
    const url = new URL(req.url || '/', BASE_URL);
    const method = (req.method || 'GET').toUpperCase();
    proxyLedger.push({ method, pathname: url.pathname, search: url.search });

    const sendJson = (body, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };

    if (simulateStorefrontError && url.pathname.startsWith('/s/')) {
      res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        '<!doctype html><html><head><title>Tạm thời không khả dụng | Qlaok</title></head><body><div data-testid="storefront-unavailable-error">Temporary outage fixture</div></body></html>'
      );
      return;
    }

    if (url.pathname === '/api/shops') {
      if (url.searchParams.get('ownerId')) {
        return sendJson({
          shops: [FIXTURE_SHOP],
          shopPlans: { [FIXTURE_SHOP.id]: 'premium' },
          memberships: { [FIXTURE_SHOP.id]: FIXTURE_MEMBERSHIP },
        });
      }
      if (url.searchParams.get('slug')) {
        if (url.searchParams.get('view') === 'menu') {
          return sendJson({
            shop: FIXTURE_SHOP,
            categories: FIXTURE_CATEGORIES,
            items: FIXTURE_ITEMS,
            tables: FIXTURE_TABLES,
            ownerPlan: 'premium',
            tableQrVerified: Boolean(url.searchParams.get('tableId') && url.searchParams.get('sig')),
          });
        }
        return sendJson({
          shop: FIXTURE_SHOP,
          items: FIXTURE_ITEMS,
          posts: FIXTURE_POSTS,
          ownerPlan: 'premium',
        });
      }
    }

    if (url.pathname === '/api/catalog') {
      return sendJson({
        shop: FIXTURE_SHOP,
        categories: FIXTURE_CATEGORIES,
        items: FIXTURE_ITEMS,
        ownerPlan: 'premium',
      });
    }

    if (url.pathname === '/api/tables') {
      return sendJson({ tables: FIXTURE_TABLES });
    }

    if (url.pathname === '/api/posts') {
      return sendJson({ posts: FIXTURE_POSTS });
    }

    if (url.pathname === '/api/shops/members' || url.pathname === '/api/members') {
      return sendJson({ members: [FIXTURE_MEMBERSHIP] });
    }

    if (url.pathname.startsWith('/api/')) {
      if (method !== 'GET' && method !== 'HEAD') {
        return sendJson(
          { error: `Unexpected non-GET request: ${method} ${url.pathname}` },
          403
        );
      }
      return sendJson({ ok: true });
    }

    // Proxy Next.js pages and assets
    const upstream = http.request(
      {
        hostname: '127.0.0.1',
        port: NEXT_PORT,
        path: req.url,
        method: req.method,
        headers: { ...req.headers, host: `127.0.0.1:${NEXT_PORT}` },
      },
      (upRes) => {
        res.writeHead(upRes.statusCode || 200, upRes.headers);
        upRes.pipe(res);
      }
    );
    upstream.on('error', (err) => {
      res.writeHead(502);
      res.end(String(err));
    });
    req.pipe(upstream);
  });

  await new Promise((resolve) => proxyServer.listen(PROXY_PORT, '127.0.0.1', resolve));

  let browser;
  try {
    await waitForHttp(`http://127.0.0.1:${NEXT_PORT}/s/pho-hoi-an/menu?src=table&preview=readonly`, 60000);

    const executablePath = findCachedChromiumExecutable(chromium);
    browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
    });
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      locale: 'vi-VN',
    });

    // Seed local owner session so /dashboard/settings and /dashboard/posts load with zero POST /api/auth
    await context.addInitScript(
      ({ owner, shopId }) => {
        window.localStorage.setItem('qlaok_auth_owner_v1', JSON.stringify(owner));
        window.localStorage.setItem('qlaok_auth_token_v1', 'fixture-demo-token');
        window.localStorage.setItem('qlaok_active_shop_id', shopId);
        window.localStorage.setItem('qlaok_right_preview_open', '1');
      },
      { owner: FIXTURE_OWNER, shopId: FIXTURE_SHOP.id }
    );

    const page = await context.newPage();
    const consoleErrors = [];
    const emptySrcSnapshots = [];
    const failedHttpResponses = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
        if (msg.text().includes('empty string')) {
          emptySrcSnapshots.push(
            Promise.all(
              page.frames().map(async (frame) => ({
                frameUrl: frame.url(),
                location: msg.location(),
                images: await frame
                  .locator('img')
                  .evaluateAll((images) =>
                    images
                      .filter((image) => image.getAttribute('src') === '')
                      .map((image) => ({
                        image: image.outerHTML,
                        parent: image.parentElement?.outerHTML.slice(0, 350) ?? '',
                      }))
                  )
                  .catch(() => []),
              }))
            )
          );
        }
      }
    });
    page.on('response', (response) => {
      if (response.status() >= 500) {
        failedHttpResponses.push({ status: response.status(), url: response.url() });
      }
    });
    page.on('pageerror', (err) => {
      consoleErrors.push(`pageerror: ${err.message}`);
    });

    // Browser-level request ledger capturing BOTH parent page and iframe requests
    let trackingPreview = false;
    const browserPreviewLedger = [];
    page.on('request', (req) => {
      if (!trackingPreview) return;
      browserPreviewLedger.push({
        method: req.method().toUpperCase(),
        url: req.url(),
        resourceType: req.resourceType(),
      });
    });

    // =========================================================================
    // 1. /dashboard/settings at 1280x900
    // =========================================================================
    await page.goto(`${BASE_URL}/dashboard/settings`, { waitUntil: 'networkidle' });
    await page.getByTestId('right-preview-sidebar').waitFor({ state: 'visible' });

    // Unconfigured payment settings must show a useful placeholder and never render img[src=""].
    await page.getByTestId('settings-tab-payments').click();
    await page.getByTestId('payment-qr-preview-placeholder').waitFor({ state: 'visible' });
    assert.equal(await page.locator('img[src=""]').count(), 0);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'settings-payment-qr-unconfigured-1280.png'),
      fullPage: false,
    });
    await page.getByTestId('settings-tab-store-info').click();
    await page.locator('#settings-store-name').waitFor({ state: 'visible' });

    // Draft tab is active by default
    assert.equal(
      await page.getByTestId('preview-mode-tab-draft').getAttribute('aria-selected'),
      'true'
    );

    // Edit unsaved draft fields in Settings form (name + slug)
    const nameInput = page.locator('#settings-store-name');
    await nameInput.waitFor({ state: 'visible' });
    await nameInput.fill('UNSAVED DRAFT SHOP NAME');

    const slugInput = page.getByTestId('settings-slug-input');
    if (await slugInput.isVisible()) {
      await slugInput.fill('unsaved-draft-slug-never-load');
    }

    // Verify Draft preview reflects unsaved shop name, while Open link keeps saved slug
    await page.getByTestId('preview-panel-draft').getByText('UNSAVED DRAFT SHOP NAME').first().waitFor({ state: 'visible' });
    const openHref = await page.getByTestId('preview-open-external-link').getAttribute('href');
    assert.equal(openHref, '/s/pho-hoi-an/menu?src=table');

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'settings-draft-preview-1280.png'),
      fullPage: false,
    });

    // START STRICT READ-ONLY REQUEST LEDGER
    proxyLedger.length = 0;
    browserPreviewLedger.length = 0;
    trackingPreview = true;

    // Switch to Saved page tab
    await page.getByTestId('preview-mode-tab-saved').click();
    assert.equal(
      await page.getByTestId('preview-mode-tab-saved').getAttribute('aria-selected'),
      'true'
    );
    await page.getByTestId('saved-preview-readonly-notice').waitFor({ state: 'visible' });

    const iframeEl = page.getByTestId('saved-storefront-iframe');
    await iframeEl.waitFor({ state: 'visible' });
    const iframeSrc = await iframeEl.getAttribute('src');
    assert.equal(iframeSrc, '/s/pho-hoi-an/menu?src=table&preview=readonly');

    const frame = page.frameLocator('[data-testid="saved-storefront-iframe"]');
    await frame.getByTestId('storefront-readonly-banner').waitFor({ state: 'visible', timeout: 20000 });
    await frame.getByText('Phở Hội An (Saved)').first().waitFor({ state: 'visible' });
    // Saved iframe must NEVER contain unsaved draft text
    assert.equal(await frame.getByText('UNSAVED DRAFT SHOP NAME').count(), 0);
    await page.getByTestId('saved-preview-loading').waitFor({ state: 'hidden', timeout: 10000 });

    // Check actual innerWidth of mobile viewport preset (390px)
    const iframeHandle = await iframeEl.elementHandle();
    const contentFrame = await iframeHandle.contentFrame();
    const mobileInnerWidth = await contentFrame.evaluate(() => window.innerWidth);
    assert.equal(mobileInnerWidth, 390);

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'settings-saved-preview-mobile-viewport-1280.png'),
      fullPage: false,
    });

    // Switch preview viewport to Desktop (1280px)
    await page.getByTestId('preview-viewport-desktop').click();
    assert.equal(
      await page.getByTestId('preview-viewport-desktop').getAttribute('aria-pressed'),
      'true'
    );
    await page.waitForTimeout(350);
    const desktopInnerWidth = await contentFrame.evaluate(() => window.innerWidth);
    assert.equal(desktopInnerWidth, 1280);

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'settings-saved-preview-desktop-viewport-1280.png'),
      fullPage: false,
    });

    // Switch back to Mobile (390px) and exercise every storefront read-only & blocked mutation action
    await page.getByTestId('preview-viewport-mobile').click();
    await page.waitForTimeout(250);

    // Search + clear
    await frame.locator('#storefront-menu-search').fill('Phở');
    await frame.getByText('Phở bò tái nạm').first().waitFor({ state: 'visible' });
    await frame.locator('#storefront-menu-search').fill('');

    // Category filter
    await frame.getByRole('button', { name: 'Thức uống' }).click();
    await frame.getByText('Trà đá chanh').first().waitFor({ state: 'visible' });
    await frame.getByRole('button', { name: 'Tất cả' }).click();

    // Language switch inside iframe (must NOT persist qlaok_lang)
    await frame.locator('button[aria-label="Chọn ngôn ngữ"]').click();
    await frame.getByRole('button', { name: /English/i }).click();
    await frame.getByText('Rare & Brisket Pho').first().waitFor({ state: 'visible' });
    const storedLangAfterPreview = await contentFrame.evaluate(() =>
      window.localStorage.getItem('qlaok_lang')
    );
    assert.equal(storedLangAfterPreview, null);

    // Theme toggle inside iframe (must NOT persist qlaok_theme)
    await frame.getByTestId('theme-toggle').click();
    const storedThemeAfterPreview = await contentFrame.evaluate(() =>
      window.localStorage.getItem('qlaok_theme')
    );
    assert.equal(storedThemeAfterPreview, null);
    await frame.getByTestId('theme-toggle').click();

    // Open ItemDetailDrawer (must NOT fire item_view analytics POST) + add to local cart
    await page.getByTestId('saved-preview-stage').scrollIntoViewIfNeeded();
    await frame.getByText('Rare & Brisket Pho').first().click();
    const itemDialog = frame.getByRole('dialog');
    await itemDialog.waitFor({ state: 'visible' });
    await itemDialog.getByRole('button', { name: /Add to/i }).click();

    // Open ShowToStaffModal (review cart) -> verify order submission is disabled + clear notice shown
    await frame.getByRole('button', { name: /Review Order|Xem đơn/i }).click();
    await frame.getByTestId('modal-readonly-preview-notice').waitFor({ state: 'visible' });
    assert.equal(await frame.getByTestId('modal-submit-order-btn').isDisabled(), true);
    await page.waitForTimeout(300);

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'settings-saved-preview-modal-readonly-1280.png'),
      fullPage: false,
    });

    // Programmatic adversarial check inside the iframe: direct POST/PUT/PATCH/DELETE, sendBeacon, XHR, native form submit
    const guardProof = await contentFrame.evaluate(async () => {
      const results = {};
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        const res = await window.fetch('/api/orders', {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ adversarial: true }),
        });
        results[`fetch_${method}`] = {
          status: res.status,
          blockedHeader: res.headers.get('X-Qlaok-Preview-Blocked'),
          body: await res.json(),
        };
      }
      results.sendBeacon = window.navigator.sendBeacon('/api/analytics/track', '{}');
      const form = document.createElement('form');
      form.method = 'POST';
      form.action = '/api/orders';
      document.body.appendChild(form);
      const ev = new Event('submit', { bubbles: true, cancelable: true });
      form.dispatchEvent(ev);
      results.formSubmitPrevented = ev.defaultPrevented;
      form.remove();
      return results;
    });

    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      assert.equal(guardProof[`fetch_${method}`].status, 403);
      assert.equal(guardProof[`fetch_${method}`].blockedHeader, '1');
      assert.equal(guardProof[`fetch_${method}`].body.code, 'PREVIEW_READ_ONLY');
    }
    assert.equal(guardProof.sendBeacon, false);
    assert.equal(guardProof.formSubmitPrevented, true);

    // Close ShowToStaffModal & navigate to same-shop Door page (/s/pho-hoi-an)
    await frame.locator('button[aria-label*="Close"], button[aria-label*="Đóng"]').first().click();
    await frame.locator('header a[href^="/s/pho-hoi-an"]').first().click();
    await contentFrame.waitForURL(/\/s\/pho-hoi-an(\?|$)/);
    assert.match(contentFrame.url(), /preview=readonly/);
    await frame.getByTestId('storefront-readonly-banner').waitFor({ state: 'visible' });

    // Click Wi-Fi copy button on Door page (must NOT fire wifi_copy POST)
    const copyWifiBtn = frame.getByRole('button', { name: /Copy|Sao chép/i }).first();
    if (await copyWifiBtn.isVisible()) {
      await copyWifiBtn.click();
    }

    // Navigate back to Menu from Door CTA -> preview=readonly preserved
    await frame.locator('a[href*="/s/pho-hoi-an/menu"]').first().click();
    await contentFrame.waitForURL(/\/s\/pho-hoi-an\/menu/);
    assert.match(contentFrame.url(), /preview=readonly/);
    await frame.getByTestId('storefront-readonly-banner').waitFor({ state: 'visible' });

    // Test in-preview Reload action
    await page.getByTestId('saved-preview-reload').click();
    await frame.getByTestId('storefront-readonly-banner').waitFor({ state: 'visible', timeout: 20000 });
    await page.getByTestId('saved-preview-loading').waitFor({ state: 'hidden', timeout: 10000 });

    // Test Error + Retry state
    simulateStorefrontError = true;
    await page.getByTestId('saved-preview-reload').click();
    await page.getByTestId('saved-preview-error').waitFor({ state: 'visible', timeout: 15000 });
    simulateStorefrontError = false;
    await page.getByTestId('saved-preview-retry').click();
    await page.getByTestId('saved-preview-error').waitFor({ state: 'hidden', timeout: 15000 });
    await frame.getByTestId('storefront-readonly-banner').waitFor({ state: 'visible', timeout: 20000 });

    // Switch back to Draft preview and confirm Settings form did NOT remount or lose draft values
    await page.getByTestId('preview-mode-tab-draft').click();
    assert.equal(await nameInput.inputValue(), 'UNSAVED DRAFT SHOP NAME');
    if (await slugInput.isVisible()) {
      assert.equal(await slugInput.inputValue(), 'unsaved-draft-slug-never-load');
    }

    // Verify preview mode was NOT persisted in localStorage / sessionStorage / cookies
    const storageCheck = await page.evaluate(() => ({
      lsKeys: Object.keys(window.localStorage).filter((k) => /preview.*mode/i.test(k)),
      ssKeys: Object.keys(window.sessionStorage).filter((k) => /preview|popup_seen/i.test(k)),
      cookieHasPreview: /preview/i.test(document.cookie),
    }));
    assert.deepEqual(storageCheck.lsKeys, []);
    assert.deepEqual(storageCheck.ssKeys, []);
    assert.equal(storageCheck.cookieHasPreview, false);

    // =========================================================================
    // 2. /dashboard/posts at 1280x900
    // =========================================================================
    await page.goto(`${BASE_URL}/dashboard/posts`, { waitUntil: 'networkidle' });
    await page.getByTestId('right-preview-sidebar').waitFor({ state: 'visible' });

    const promoTitleInput = page.locator('input[type="text"]').first();
    await promoTitleInput.waitFor({ state: 'visible' });
    await promoTitleInput.fill('UNSAVED PROMO BANNER TITLE');

    await page.getByTestId('preview-mode-tab-saved').click();
    const postsFrame = page.frameLocator('[data-testid="saved-storefront-iframe"]');
    await postsFrame.getByTestId('storefront-readonly-banner').waitFor({ state: 'visible', timeout: 20000 });
    assert.equal(await postsFrame.getByText('UNSAVED PROMO BANNER TITLE').count(), 0);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'posts-saved-preview-1280.png'),
      fullPage: false,
    });

    await page.getByTestId('preview-mode-tab-draft').click();
    assert.equal(await promoTitleInput.inputValue(), 'UNSAVED PROMO BANNER TITLE');

    // =========================================================================
    // 3. Mobile parent viewports (320px and 390px)
    // =========================================================================
    for (const width of [320, 390]) {
      const height = width === 320 ? 640 : 844;
      await page.setViewportSize({ width, height });
      await page.goto(`${BASE_URL}/dashboard/settings`, { waitUntil: 'networkidle' });
      // Open preview drawer via floating button or header toggle
      await page.getByRole('button', { name: /Xem trước|Mở khung xem trước|Open customer screen preview|Show preview/i }).first().click();
      await page.getByTestId('preview-mode-tab-saved').click();
      const mobFrame = page.frameLocator('[data-testid="saved-storefront-iframe"]');
      await mobFrame.getByTestId('storefront-readonly-banner').waitFor({ state: 'visible', timeout: 20000 });
      await page.getByTestId('saved-preview-loading').waitFor({ state: 'hidden', timeout: 10000 });

      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      assert.ok(
        overflow.scrollWidth <= overflow.clientWidth + 1,
        `Horizontal overflow at ${width}px: scrollWidth=${overflow.scrollWidth} clientWidth=${overflow.clientWidth}`
      );

      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `settings-saved-preview-parent-${width}.png`),
        fullPage: false,
      });
    }

    trackingPreview = false;

    // =========================================================================
    // 4. REQUEST LEDGER ASSERTION (BROWSER + SERVER)
    // =========================================================================
    const isNextDevInternalOverlay = (urlOrPath) =>
      String(urlOrPath).includes('/__nextjs_original-stack-frames');

    const nonGetBrowserAll = browserPreviewLedger.filter(
      (r) => r.method !== 'GET' && r.method !== 'HEAD'
    );
    const nonGetBrowserApp = nonGetBrowserAll.filter(
      (r) => !isNextDevInternalOverlay(r.url)
    );
    const nonGetProxyAll = proxyLedger.filter(
      (r) => r.method !== 'GET' && r.method !== 'HEAD'
    );
    const nonGetProxyApp = nonGetProxyAll.filter(
      (r) => !isNextDevInternalOverlay(r.pathname)
    );

    const summary = {
      browserTotalRequests: browserPreviewLedger.length,
      browserGetHeadRequests: browserPreviewLedger.length - nonGetBrowserAll.length,
      browserAppNonGetHeadRequests: nonGetBrowserApp.length,
      browserDevOverlayRequests: nonGetBrowserAll.length - nonGetBrowserApp.length,
      proxyTotalRequests: proxyLedger.length,
      proxyGetHeadRequests: proxyLedger.length - nonGetProxyAll.length,
      proxyAppNonGetHeadRequests: nonGetProxyApp.length,
      proxyDevOverlayRequests: nonGetProxyAll.length - nonGetProxyApp.length,
      blockedAdversarialChecks: {
        fetchPOST: guardProof.fetch_POST.status,
        fetchPUT: guardProof.fetch_PUT.status,
        fetchPATCH: guardProof.fetch_PATCH.status,
        fetchDELETE: guardProof.fetch_DELETE.status,
        sendBeacon: guardProof.sendBeacon,
        formSubmitPrevented: guardProof.formSubmitPrevented,
      },
      screenshots: [
        'output/playwright/2026-11-25/settings-payment-qr-unconfigured-1280.png',
        'output/playwright/2026-11-25/settings-draft-preview-1280.png',
        'output/playwright/2026-11-25/settings-saved-preview-mobile-viewport-1280.png',
        'output/playwright/2026-11-25/settings-saved-preview-desktop-viewport-1280.png',
        'output/playwright/2026-11-25/settings-saved-preview-modal-readonly-1280.png',
        'output/playwright/2026-11-25/posts-saved-preview-1280.png',
        'output/playwright/2026-11-25/settings-saved-preview-parent-320.png',
        'output/playwright/2026-11-25/settings-saved-preview-parent-390.png',
      ],
    };

    console.log('CONSOLE_ERRORS=' + JSON.stringify(consoleErrors));
    assert.deepEqual(
      consoleErrors.filter((message) => message.includes('empty string')),
      [],
      'The settings preview must not render an image with an empty src.'
    );
    console.log(
      'EMPTY_SRC_DIAGNOSTICS=' +
        JSON.stringify(await Promise.all(emptySrcSnapshots))
    );
    assert.equal(
      failedHttpResponses.length,
      1,
      `Only the intentional retry fault injection should return 5xx: ${JSON.stringify(failedHttpResponses)}`
    );
    assert.equal(failedHttpResponses[0].status, 500);
    assert.equal(
      failedHttpResponses[0].url,
      `${BASE_URL}/s/pho-hoi-an/menu?src=table&preview=readonly`
    );
    console.log(
      'EXPECTED_RETRY_FAULT_INJECTION=' + JSON.stringify(failedHttpResponses[0])
    );
    console.log('READONLY_PREVIEW_LEDGER_SUMMARY=' + JSON.stringify(summary, null, 2));

    assert.deepEqual(
      nonGetBrowserApp,
      [],
      `Expected ZERO non-GET/HEAD browser app requests, saw: ${JSON.stringify(nonGetBrowserApp)}`
    );
    assert.deepEqual(
      nonGetProxyApp,
      [],
      `Expected ZERO non-GET/HEAD proxy app requests, saw: ${JSON.stringify(nonGetProxyApp)}`
    );

    console.log('ALL BROWSER READ-ONLY PREVIEW ASSERTIONS PASSED.');
  } catch (err) {
    console.error('BROWSER QA FAILED:', err);
    if (nextLogs) {
      console.error('--- NEXT LOGS TAIL ---\n' + nextLogs.slice(-2000));
    }
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    proxyServer.close();
    nextProc.kill('SIGTERM');
  }
}

run();
