'use client';

import React from 'react';
import { ShieldCheck } from 'lucide-react';

export interface ImpersonationExitHeaderProps {
  isImpersonating: boolean;
  contextLabel: string;
  exitLabel: string;
  onExit: () => void;
}

/**
 * Sticky-header impersonation / Super Admin return control.
 * - Mobile & tablet (< lg): renders as a dedicated, full-width amber strip inside <header>
 *   so the exit action is immediately visible on initial load without scrolling or crowding.
 * - Desktop (lg+): sits inline inside the header bar.
 * - Always enforces a >= 44x44px touch target and visible translated exit text at every viewport.
 */
export function ImpersonationExitHeader({
  isImpersonating,
  contextLabel,
  exitLabel,
  onExit,
}: ImpersonationExitHeaderProps) {
  return (
    <div
      data-testid="header-impersonation-bar"
      data-impersonating={isImpersonating ? 'true' : 'false'}
      className="basis-full min-w-0 max-w-full flex items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-2.5 py-1 text-amber-950 dark:border-amber-700/80 dark:bg-amber-950/60 dark:text-amber-100 lg:basis-auto lg:border-0 lg:bg-transparent lg:dark:bg-transparent lg:p-0"
    >
      <div className="flex items-center gap-1.5 min-w-0 lg:hidden">
        <ShieldCheck
          className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400"
          aria-hidden="true"
        />
        <span className="truncate text-[11px] font-bold">{contextLabel}</span>
      </div>
      <button
        type="button"
        onClick={onExit}
        aria-label={exitLabel}
        title={exitLabel}
        data-testid="header-exit-impersonation"
        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl border border-amber-500/80 bg-amber-400 px-3 py-2 text-xs font-black text-slate-950 shadow-xs hover:bg-amber-300 active:bg-amber-500/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600 dark:focus-visible:outline-amber-300 shrink-0"
      >
        <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="whitespace-nowrap">{exitLabel}</span>
      </button>
    </div>
  );
}
