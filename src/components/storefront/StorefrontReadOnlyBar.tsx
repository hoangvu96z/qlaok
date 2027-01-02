'use client';

import React, { useEffect } from 'react';
import { Eye } from 'lucide-react';
import type { SupportedLocale } from '@/types/qlaok';
import {
  getStorefrontReadOnlyCopy,
  installStorefrontReadOnlyWindowGuard,
} from '@/lib/storefront-preview';

export function useStorefrontReadOnlyGuard(enabled: boolean): void {
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    return installStorefrontReadOnlyWindowGuard(window);
  }, [enabled]);
}

export function StorefrontReadOnlyBar({
  locale,
}: {
  locale: SupportedLocale;
}) {
  const copy = getStorefrontReadOnlyCopy(locale);

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="storefront-readonly-banner"
      className="relative z-40 flex items-start gap-2 border-b border-amber-300 bg-amber-50 px-3.5 py-2 text-[11px] font-semibold text-amber-950 dark:border-amber-600/50 dark:bg-amber-950/90 dark:text-amber-100"
    >
      <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-slate-950">
        <Eye className="h-3 w-3" aria-hidden="true" />
        <span>{copy.bannerBadge}</span>
      </span>
      <p className="leading-snug">{copy.bannerText}</p>
    </div>
  );
}
