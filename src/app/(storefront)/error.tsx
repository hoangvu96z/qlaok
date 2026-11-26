'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import {
  ALL_LOCALES,
  detectVisitorLocale,
  UI_LABELS,
} from '@/lib/i18n-helper';
import { isStorefrontReadOnlyPreview } from '@/lib/storefront-preview';
import type { SupportedLocale } from '@/types/qlaok';

const UNAVAILABLE_COPY: Record<
  SupportedLocale,
  { title: string; subtitle: string; retry: string }
> = {
  vi: {
    title: 'Tạm thời không thể tải dữ liệu cửa hàng',
    subtitle:
      'Hệ thống đang gặp sự cố kết nối tạm thời. Vui lòng thử tải lại sau ít giây.',
    retry: 'Thử lại',
  },
  en: {
    title: 'Storefront is temporarily unavailable',
    subtitle:
      'We are experiencing a temporary connection issue. Please try again in a moment.',
    retry: 'Try again',
  },
  ko: {
    title: '매장 정보를 일시적으로 불러올 수 없습니다',
    subtitle:
      '일시적인 연결 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.',
    retry: '다시 시도',
  },
  ja: {
    title: '店舗情報を一時的に読み込めません',
    subtitle:
      '一時的な接続エラーが発生しました。しばらくしてからもう一度お試しください。',
    retry: '再試行',
  },
  zh: {
    title: '暂时无法加载门店信息',
    subtitle: '系统出现临时连接问题，请稍后重试。',
    retry: '重试',
  },
  es: {
    title: 'La tienda no está disponible temporalmente',
    subtitle:
      'Estamos teniendo un problema temporal de conexión. Inténtalo de nuevo en unos segundos.',
    retry: 'Reintentar',
  },
  it: {
    title: 'Il negozio è temporaneamente non disponibile',
    subtitle:
      'Si è verificato un problema temporaneo di connessione. Riprova tra qualche secondo.',
    retry: 'Riprova',
  },
  ru: {
    title: 'Страница заведения временно недоступна',
    subtitle:
      'Возникла временная проблема с подключением. Пожалуйста, повторите попытку чуть позже.',
    retry: 'Повторить',
  },
};

export default function StorefrontError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [locale, setLocale] = useState<SupportedLocale>('vi');
  const [isReadOnlyPreview, setIsReadOnlyPreview] = useState(false);

  useEffect(() => {
    const detected = detectVisitorLocale(ALL_LOCALES);
    setLocale(detected);
    if (typeof document !== 'undefined') {
      document.documentElement.lang = detected;
    }
    if (typeof window !== 'undefined') {
      setIsReadOnlyPreview(isStorefrontReadOnlyPreview(window.location.search));
    }
  }, []);

  const labels = UI_LABELS[locale] || UI_LABELS.vi;
  const copy = UNAVAILABLE_COPY[locale] || UNAVAILABLE_COPY.vi;

  return (
    <div
      data-testid="storefront-unavailable-error"
      className="flex flex-1 flex-col items-center justify-center p-8 text-center space-y-4"
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
        <AlertTriangle className="h-6 w-6" aria-hidden="true" />
      </div>
      <div className="space-y-1.5">
        <h1 className="text-base font-bold text-slate-900 dark:text-slate-100">
          {copy.title}
        </h1>
        <p className="text-xs text-slate-600 dark:text-slate-400">
          {copy.subtitle}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => reset()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-700"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{copy.retry}</span>
        </button>
        {!isReadOnlyPreview && (
          <Link
            href="/explore"
            className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {labels.backToExplore}
          </Link>
        )}
      </div>
    </div>
  );
}
