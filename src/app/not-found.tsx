'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ALL_LOCALES,
  detectVisitorLocale,
  UI_LABELS,
} from '@/lib/i18n-helper';
import type { SupportedLocale } from '@/types/qlaok';

const PAGE_NOT_FOUND: Record<SupportedLocale, string> = {
  vi: 'Không tìm thấy trang',
  en: 'Page not found',
  ko: '페이지를 찾을 수 없습니다',
  ja: 'ページが見つかりません',
  zh: '找不到页面',
  es: 'Página no encontrada',
  it: 'Pagina non trovata',
  ru: 'Страница не найдена',
};

export default function NotFound() {
  const pathname = usePathname();
  const [locale, setLocale] = useState<SupportedLocale>('vi');

  useEffect(() => {
    const detected = detectVisitorLocale(ALL_LOCALES);
    setLocale(detected);
    if (typeof document !== 'undefined') {
      document.documentElement.lang = detected;
    }
  }, []);

  const labels = UI_LABELS[locale] || UI_LABELS.vi;
  const isStorefrontRoute = Boolean(pathname && pathname.startsWith('/s/'));
  const isMenuRoute = Boolean(isStorefrontRoute && pathname?.endsWith('/menu'));

  if (isStorefrontRoute) {
    return (
      <div className="min-h-screen bg-slate-100/80 dark:bg-slate-950 flex justify-center transition-colors">
        <div
          data-testid="storefront-not-found"
          className="w-full max-w-md min-h-screen bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xl ring-1 ring-slate-200/70 dark:ring-slate-800 flex flex-col items-center justify-center p-8 text-center space-y-4 transition-colors"
        >
          <div className="text-4xl" aria-hidden="true">
            🏪
          </div>
          <h1 className="text-base font-bold text-slate-900 dark:text-slate-100">
            {isMenuRoute ? labels.menuNotFoundTitle : labels.shopNotFoundTitle}
          </h1>
          <Link
            href="/explore"
            className="rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-700"
          >
            {labels.backToExplore}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="app-not-found"
      className="min-h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 p-8 text-center space-y-4"
    >
      <div className="text-4xl font-black text-emerald-600">404</div>
      <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
        {PAGE_NOT_FOUND[locale]}
      </h1>
      <div className="flex items-center gap-2">
        <Link
          href="/"
          className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
        >
          Qlaok
        </Link>
        <Link
          href="/explore"
          className="rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-700"
        >
          {labels.backToExplore}
        </Link>
      </div>
    </div>
  );
}
