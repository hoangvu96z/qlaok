import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  LayoutDashboard,
  BellRing,
  ChefHat,
  FileSpreadsheet,
  UtensilsCrossed,
  ScanLine,
  QrCode,
  Megaphone,
  Settings,
  CreditCard,
} from 'lucide-react';
import {
  computeHorizontalOverflowState,
  computeNextHorizontalScrollLeft,
  resolveNavKeyboardTargetIndex,
} from '@/lib/mobile-nav-scroll';
import {
  MobileBottomNav,
  type MobileBottomNavItem,
} from '@/components/dashboard/MobileBottomNav';
import { ImpersonationExitHeader } from '@/components/dashboard/ImpersonationExitHeader';
import { canAccessDashboardHref } from '@/lib/dashboard-nav';
import { translateApp } from '@/lib/app-i18n';
import {
  getAdminBackupSession,
  getStoredAuthOwner,
  startAdminImpersonation,
  stopAdminImpersonation,
} from '@/lib/auth-session';
import type { Profile, ShopMembership } from '@/types/qlaok';

const ROOT = process.cwd();

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

const ALL_DASHBOARD_TABS: Array<{
  href: string;
  labelKey: Parameters<typeof translateApp>[1];
  icon: MobileBottomNavItem['icon'];
  isOrders?: boolean;
}> = [
  { href: '/dashboard', labelKey: 'nav.overview', icon: LayoutDashboard },
  { href: '/dashboard/orders', labelKey: 'nav.orders', icon: BellRing, isOrders: true },
  { href: '/dashboard/kitchen', labelKey: 'nav.kitchen', icon: ChefHat },
  { href: '/dashboard/reports', labelKey: 'nav.reports', icon: FileSpreadsheet },
  { href: '/dashboard/catalog', labelKey: 'nav.catalog', icon: UtensilsCrossed },
  { href: '/dashboard/ai-scanner', labelKey: 'nav.aiScanner', icon: ScanLine },
  { href: '/dashboard/qr-studio', labelKey: 'nav.qrStudio', icon: QrCode },
  { href: '/dashboard/posts', labelKey: 'nav.promotions', icon: Megaphone },
  { href: '/dashboard/settings', labelKey: 'nav.settings', icon: Settings },
  { href: '/dashboard/billing', labelKey: 'nav.billing', icon: CreditCard },
];

function buildNavItemsForMembership(
  membership: Pick<ShopMembership, 'role' | 'permissions' | 'is_active'>,
  activePath: string,
  locale: 'vi' | 'en' = 'vi',
  newOrdersCount = 0
): MobileBottomNavItem[] {
  return ALL_DASHBOARD_TABS.filter((item) =>
    canAccessDashboardHref(item.href, membership)
  ).map((item) => ({
    href: item.href,
    label: translateApp(locale, item.labelKey),
    icon: item.icon,
    active:
      item.href === '/dashboard'
        ? activePath === '/dashboard'
        : activePath.startsWith(item.href),
    badgeCount: item.isOrders ? newOrdersCount : undefined,
  }));
}

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

test('Vikunja #4: computeHorizontalOverflowState accurately reflects both ends on 320px and 390px viewports', () => {
  // 1. No overflow (e.g., restricted staff with 2 items fitting inside 320px/390px)
  const noOverflow320 = computeHorizontalOverflowState({
    scrollLeft: 0,
    clientWidth: 320,
    scrollWidth: 260,
    outerWidth: 320,
    intrinsicContentWidth: 260,
  });
  assert.equal(noOverflow320.hasOverflow, false);
  assert.equal(noOverflow320.canScrollStart, false);
  assert.equal(noOverflow320.canScrollEnd, false);

  // 2. Initial position (scrollLeft = 0) on 320px with 10 tabs (buttons take 88px -> scroller 232px)
  const start320 = computeHorizontalOverflowState({
    scrollLeft: 0,
    clientWidth: 232,
    scrollWidth: 760,
    outerWidth: 320,
    intrinsicContentWidth: 760,
  });
  assert.equal(start320.hasOverflow, true);
  assert.equal(start320.canScrollStart, false);
  assert.equal(start320.canScrollEnd, true);
  assert.equal(start320.progress, 0);
  assert.equal(start320.thumbOffsetRatio, 0);

  // 3. Middle position on 390px (scroller 302px, scrollWidth 760px, maxScroll 458px)
  const mid390 = computeHorizontalOverflowState({
    scrollLeft: 229,
    clientWidth: 302,
    scrollWidth: 760,
    outerWidth: 390,
    intrinsicContentWidth: 760,
  });
  assert.equal(mid390.hasOverflow, true);
  assert.equal(mid390.canScrollStart, true);
  assert.equal(mid390.canScrollEnd, true);
  assert.ok(mid390.progress > 0.45 && mid390.progress < 0.55);
  assert.ok(mid390.thumbOffsetRatio > 0);
  assert.ok(mid390.thumbOffsetRatio + mid390.thumbRatio < 1);

  // 4. Far right end (including sub-pixel 1.5px within tolerance)
  const end390 = computeHorizontalOverflowState({
    scrollLeft: 456.5,
    clientWidth: 302,
    scrollWidth: 760,
    outerWidth: 390,
    intrinsicContentWidth: 760,
  });
  assert.equal(end390.hasOverflow, true);
  assert.equal(end390.canScrollStart, true);
  assert.equal(end390.canScrollEnd, false);
  assert.ok(end390.thumbOffsetRatio + end390.thumbRatio >= 0.99);

  // 5. iOS overscroll rubber-banding must never flip the wrong edge indicator on
  const overscrollLeft = computeHorizontalOverflowState({
    scrollLeft: -18,
    clientWidth: 232,
    scrollWidth: 760,
    outerWidth: 320,
    intrinsicContentWidth: 760,
  });
  assert.equal(overscrollLeft.canScrollStart, false);
  assert.equal(overscrollLeft.canScrollEnd, true);

  const overscrollRight = computeHorizontalOverflowState({
    scrollLeft: 600,
    clientWidth: 232,
    scrollWidth: 760,
    outerWidth: 320,
    intrinsicContentWidth: 760,
  });
  assert.equal(overscrollRight.canScrollStart, true);
  assert.equal(overscrollRight.canScrollEnd, false);

  // 6. Non-oscillating resize: when outerWidth grows beyond intrinsicContentWidth,
  //    hasOverflow cleanly returns false even while mounted scroll buttons narrow clientWidth.
  const resizedNoOverflow = computeHorizontalOverflowState({
    scrollLeft: 0,
    clientWidth: 342, // 430 - 88px buttons
    scrollWidth: 400,
    outerWidth: 430,
    intrinsicContentWidth: 400,
  });
  assert.equal(resizedNoOverflow.hasOverflow, false);
  assert.equal(resizedNoOverflow.canScrollStart, false);
  assert.equal(resizedNoOverflow.canScrollEnd, false);
});

test('Vikunja #4: step scrolling and keyboard arrow/Home/End navigation helpers work predictably', () => {
  // Stepping forward from start on 320px (scroller 232px, content 760px, maxScroll 528px)
  const step1 = computeNextHorizontalScrollLeft(
    { scrollLeft: 0, clientWidth: 232, scrollWidth: 760 },
    'end'
  );
  assert.ok(step1 >= 120 && step1 < 528);

  // Snaps cleanly to maxScroll when close to end
  const snapEnd = computeNextHorizontalScrollLeft(
    { scrollLeft: 370, clientWidth: 232, scrollWidth: 760 },
    'end'
  );
  assert.equal(snapEnd, 528);

  // Snaps cleanly to 0 when close to start
  const snapStart = computeNextHorizontalScrollLeft(
    { scrollLeft: 170, clientWidth: 232, scrollWidth: 760 },
    'start'
  );
  assert.equal(snapStart, 0);

  // Keyboard navigation indices
  assert.equal(resolveNavKeyboardTargetIndex(0, 10, 'ArrowRight'), 1);
  assert.equal(resolveNavKeyboardTargetIndex(9, 10, 'ArrowRight'), 9);
  assert.equal(resolveNavKeyboardTargetIndex(4, 10, 'ArrowLeft'), 3);
  assert.equal(resolveNavKeyboardTargetIndex(0, 10, 'ArrowLeft'), 0);
  assert.equal(resolveNavKeyboardTargetIndex(6, 10, 'Home'), 0);
  assert.equal(resolveNavKeyboardTargetIndex(2, 10, 'End'), 9);
  assert.equal(resolveNavKeyboardTargetIndex(2, 10, 'Tab'), null);
  assert.equal(resolveNavKeyboardTargetIndex(2, 10, 'Enter'), null);
});

test('Vikunja #4: MobileBottomNav renders dual-end overflow indicators, accessible 44px targets, active state, and permission filtering', () => {
  const ownerMembership = { role: 'owner' as const, permissions: [], is_active: true };
  const ownerItems = buildNavItemsForMembership(
    ownerMembership,
    '/dashboard/orders',
    'vi',
    3
  );

  // At start: only end overflow indicator is active/visible
  const startHtml = renderToStaticMarkup(
    React.createElement(MobileBottomNav, {
      items: ownerItems,
      navAriaLabel: 'Quản lý cửa hàng di động',
      scrollLeftLabel: 'Xem các mục bên trái',
      scrollRightLabel: 'Xem các mục bên phải',
      initialOverflowState: {
        hasOverflow: true,
        canScrollStart: false,
        canScrollEnd: true,
        maxScroll: 500,
        progress: 0,
        thumbRatio: 0.3,
        thumbOffsetRatio: 0,
      },
    })
  );

  assert.match(startHtml, /data-testid="mobile-bottom-nav"/);
  assert.match(startHtml, /data-has-overflow="true"/);
  assert.match(startHtml, /data-can-scroll-start="false"/);
  assert.match(startHtml, /data-can-scroll-end="true"/);
  assert.match(startHtml, /data-testid="mobile-bottom-nav-scroll-track"/);
  assert.match(startHtml, /data-testid="mobile-bottom-nav-scroll-thumb"/);
  assert.match(
    startHtml,
    /aria-label="Xem các mục bên trái"[^>]*aria-disabled="true"[^>]*data-testid="mobile-bottom-nav-scroll-start"[^>]*data-overflow-active="false"/
  );
  assert.match(
    startHtml,
    /aria-label="Xem các mục bên phải"[^>]*aria-disabled="false"[^>]*data-testid="mobile-bottom-nav-scroll-end"[^>]*data-overflow-active="true"/
  );
  assert.match(
    startHtml,
    /data-testid="mobile-bottom-nav-fade-start"[^>]*data-visible="false"/
  );
  assert.match(
    startHtml,
    /data-testid="mobile-bottom-nav-fade-end"[^>]*data-visible="true"/
  );
  // Active link uses aria-current="page" (regardless of attribute order) and badge renders
  assert.match(
    startHtml,
    /<a\b(?:(?=[^>]*\bhref="\/dashboard\/orders")(?=[^>]*\baria-current="page"))[^>]*>/
  );
  assert.equal((startHtml.match(/aria-current="page"/g) || []).length, 1);
  assert.match(startHtml, />3<\/span>/);
  // Touch targets >= 44px on links and scroll controls
  assert.match(startHtml, /min-h-\[44px\] min-w-\[44px\]/);
  assert.match(startHtml, /min-h-\[44px\] min-w-\[56px\]/);

  // Mid scroll: both start and end indicators are active/visible
  const midHtml = renderToStaticMarkup(
    React.createElement(MobileBottomNav, {
      items: ownerItems,
      navAriaLabel: 'Mobile store dashboard',
      scrollLeftLabel: 'Scroll left for more items',
      scrollRightLabel: 'Scroll right for more items',
      initialOverflowState: {
        hasOverflow: true,
        canScrollStart: true,
        canScrollEnd: true,
        maxScroll: 500,
        progress: 0.5,
        thumbRatio: 0.3,
        thumbOffsetRatio: 0.35,
      },
    })
  );
  assert.match(midHtml, /data-can-scroll-start="true"/);
  assert.match(midHtml, /data-can-scroll-end="true"/);
  assert.match(
    midHtml,
    /data-testid="mobile-bottom-nav-scroll-start"[^>]*data-overflow-active="true"/
  );
  assert.match(
    midHtml,
    /data-testid="mobile-bottom-nav-scroll-end"[^>]*data-overflow-active="true"/
  );
  assert.match(
    midHtml,
    /data-testid="mobile-bottom-nav-fade-start"[^>]*data-visible="true"/
  );
  assert.match(
    midHtml,
    /data-testid="mobile-bottom-nav-fade-end"[^>]*data-visible="true"/
  );

  // Far end: start active/visible, end inactive/hidden
  const endHtml = renderToStaticMarkup(
    React.createElement(MobileBottomNav, {
      items: ownerItems,
      navAriaLabel: 'Mobile store dashboard',
      scrollLeftLabel: 'Scroll left for more items',
      scrollRightLabel: 'Scroll right for more items',
      initialOverflowState: {
        hasOverflow: true,
        canScrollStart: true,
        canScrollEnd: false,
        maxScroll: 500,
        progress: 1,
        thumbRatio: 0.3,
        thumbOffsetRatio: 0.7,
      },
    })
  );
  assert.match(endHtml, /data-can-scroll-start="true"/);
  assert.match(endHtml, /data-can-scroll-end="false"/);
  assert.match(
    endHtml,
    /data-testid="mobile-bottom-nav-scroll-start"[^>]*data-overflow-active="true"/
  );
  assert.match(
    endHtml,
    /data-testid="mobile-bottom-nav-scroll-end"[^>]*data-overflow-active="false"/
  );
  assert.match(
    endHtml,
    /data-testid="mobile-bottom-nav-fade-start"[^>]*data-visible="true"/
  );
  assert.match(
    endHtml,
    /data-testid="mobile-bottom-nav-fade-end"[^>]*data-visible="false"/
  );

  // Staff with restricted permissions (only orders.view): no overflow controls & forbidden tabs omitted
  const staffMembership = {
    role: 'staff' as const,
    permissions: ['orders.view' as const],
    is_active: true,
  };
  const staffItems = buildNavItemsForMembership(
    staffMembership,
    '/dashboard/orders',
    'en'
  );
  const staffHtml = renderToStaticMarkup(
    React.createElement(MobileBottomNav, {
      items: staffItems,
      navAriaLabel: 'Mobile store dashboard',
      scrollLeftLabel: 'Scroll left for more items',
      scrollRightLabel: 'Scroll right for more items',
      initialOverflowState: {
        hasOverflow: false,
        canScrollStart: false,
        canScrollEnd: false,
      },
    })
  );
  assert.match(staffHtml, /data-has-overflow="false"/);
  assert.doesNotMatch(staffHtml, /data-testid="mobile-bottom-nav-scroll-track"/);
  assert.doesNotMatch(staffHtml, /data-testid="mobile-bottom-nav-scroll-start"/);
  assert.doesNotMatch(staffHtml, /data-testid="mobile-bottom-nav-scroll-end"/);
  assert.match(staffHtml, /href="\/dashboard\/orders"/);
  assert.match(staffHtml, /href="\/dashboard\/kitchen"/);
  assert.doesNotMatch(staffHtml, /href="\/dashboard\/billing"/);
  assert.doesNotMatch(staffHtml, /href="\/dashboard\/settings"/);
});

test('Vikunja #47: ImpersonationExitHeader enforces >=44x44 touch target and initially visible mobile exit in VI and EN', () => {
  const viHtml = renderToStaticMarkup(
    React.createElement(ImpersonationExitHeader, {
      isImpersonating: true,
      contextLabel: translateApp('vi', 'header.adminViewingShop', {
        shopName: 'Phở Hội An',
      }),
      exitLabel: translateApp('vi', 'header.exitAdminView'),
      onExit: () => {},
    })
  );

  assert.match(viHtml, /data-testid="header-impersonation-bar"/);
  assert.match(viHtml, /data-impersonating="true"/);
  assert.match(viHtml, /basis-full/);
  assert.match(viHtml, /lg:basis-auto/);
  assert.match(viHtml, /Đang quản trị quán: Phở Hội An/);
  assert.match(viHtml, /data-testid="header-exit-impersonation"/);
  assert.match(viHtml, /min-h-\[44px\] min-w-\[44px\]/);
  assert.match(viHtml, /<span class="whitespace-nowrap">Thoát xem thay<\/span>/);
  // Must NOT hide the exit label on mobile viewports (< lg)
  assert.doesNotMatch(viHtml, /hidden lg:inline/);

  const enHtml = renderToStaticMarkup(
    React.createElement(ImpersonationExitHeader, {
      isImpersonating: true,
      contextLabel: translateApp('en', 'header.adminViewingShop', {
        shopName: 'Pho Hoi An',
      }),
      exitLabel: translateApp('en', 'header.exitAdminView'),
      onExit: () => {},
    })
  );

  assert.match(enHtml, /Managing store: Pho Hoi An/);
  assert.match(enHtml, /<span class="whitespace-nowrap">Exit view<\/span>/);
  assert.match(enHtml, /aria-label="Exit view"/);
});

test('Vikunja #47: admin impersonation session start/stop contract remains intact', () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
  const storage = createMemoryStorage();

  try {
    (globalThis as { window?: unknown }).window = { localStorage: storage };
    (globalThis as { localStorage?: unknown }).localStorage = storage;

    const adminProfile: Profile = {
      id: 'admin-1',
      email: 'hoangvu96z@gmail.com',
      full_name: 'Super Admin',
      plan: 'premium',
      is_admin: true,
      role: 'admin',
    };
    const ownerProfile: Profile = {
      id: 'owner-1',
      email: 'owner@pho.vn',
      full_name: 'Chủ quán Phở',
      plan: 'basic',
      role: 'owner',
    };

    startAdminImpersonation(adminProfile, ownerProfile, 'shop-pho-1');
    assert.equal(getStoredAuthOwner()?.id, 'owner-1');
    assert.equal(getAdminBackupSession()?.id, 'admin-1');
    assert.equal(storage.getItem('qlaok_active_shop_id'), 'shop-pho-1');

    const restored = stopAdminImpersonation();
    assert.equal(restored?.id, 'admin-1');
    assert.equal(getStoredAuthOwner()?.id, 'admin-1');
    assert.equal(getAdminBackupSession(), null);
    assert.equal(storage.getItem('qlaok_active_shop_id'), null);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
    if (prevLocalStorage === undefined) {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    } else {
      (globalThis as { localStorage?: unknown }).localStorage = prevLocalStorage;
    }
  }
});

test('Dashboard layout wires MobileBottomNav & ImpersonationExitHeader while preserving pre-existing dirty edit and CSS rules', () => {
  const layoutSource = readSource('src/app/(dashboard)/dashboard/layout.tsx');
  assert.match(layoutSource, /<MobileBottomNav/);
  assert.match(layoutSource, /<ImpersonationExitHeader/);
  assert.match(layoutSource, /canAccessDashboardHref/);
  assert.match(layoutSource, /stopAdminImpersonation\(\)/);
  assert.match(layoutSource, /sidebar-exit-impersonation/);
  // Pre-existing dirty edit in layout.tsx must remain intact
  assert.match(layoutSource, /authEmail \|\| profile\?\.email \|\| '—'/);
  assert.doesNotMatch(layoutSource, /chuquan@qlaok\.vn/);

  const cssSource = readSource('src/app/globals.css');
  assert.match(cssSource, /\.mobile-bottom-nav-scroller\s*\{[\s\S]*scroll-padding-inline:\s*2\.25rem;/);
  assert.match(cssSource, /@media\s*\(max-width:\s*767px\)\s*\{[\s\S]*scroll-padding-bottom:/);
});
