'use client';

import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, ShieldCheck } from 'lucide-react';
import {
  computeHorizontalOverflowState,
  computeNextHorizontalScrollLeft,
  EMPTY_HORIZONTAL_OVERFLOW_STATE,
  resolveNavKeyboardTargetIndex,
  type HorizontalOverflowState,
} from '@/lib/mobile-nav-scroll';

export interface MobileBottomNavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{
    className?: string;
    'aria-hidden'?: React.AriaAttributes['aria-hidden'];
  }>;
  active: boolean;
  badgeCount?: number;
}

export interface MobileBottomNavProps {
  items: MobileBottomNavItem[];
  navAriaLabel: string;
  scrollLeftLabel: string;
  scrollRightLabel: string;
  showAdminExit?: boolean;
  adminExitLabel?: string;
  onAdminExit?: () => void;
  /** Optional initial overflow state for deterministic SSR/unit rendering */
  initialOverflowState?: Partial<HorizontalOverflowState>;
}

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

function prefersReducedMotion(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return true;
  }
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export function MobileBottomNav({
  items,
  navAriaLabel,
  scrollLeftLabel,
  scrollRightLabel,
  showAdminExit = false,
  adminExitLabel,
  onAdminExit,
  initialOverflowState,
}: MobileBottomNavProps) {
  const navRowRef = useRef<HTMLDivElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const itemRefs = useRef<Array<HTMLElement | null>>([]);

  const [overflow, setOverflow] = useState<HorizontalOverflowState>(() => ({
    ...EMPTY_HORIZONTAL_OVERFLOW_STATE,
    ...initialOverflowState,
  }));

  const measureOverflow = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;

    const outerWidth = navRowRef.current?.clientWidth;
    const contentWidth = contentRef.current?.scrollWidth;
    const horizontalPadding = (() => {
      if (typeof window === 'undefined') return 0;
      const style = window.getComputedStyle(scroller);
      const pl = Number.parseFloat(style.paddingLeft) || 0;
      const pr = Number.parseFloat(style.paddingRight) || 0;
      return pl + pr;
    })();

    const next = computeHorizontalOverflowState({
      scrollLeft: scroller.scrollLeft,
      clientWidth: scroller.clientWidth,
      scrollWidth: scroller.scrollWidth,
      outerWidth,
      intrinsicContentWidth:
        typeof contentWidth === 'number' && contentWidth > 0
          ? contentWidth + horizontalPadding
          : undefined,
    });

    setOverflow((prev) => {
      if (
        prev.hasOverflow === next.hasOverflow &&
        prev.canScrollStart === next.canScrollStart &&
        prev.canScrollEnd === next.canScrollEnd &&
        Math.abs(prev.progress - next.progress) < 0.002 &&
        Math.abs(prev.thumbRatio - next.thumbRatio) < 0.002 &&
        Math.abs(prev.thumbOffsetRatio - next.thumbOffsetRatio) < 0.002
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  const scheduleMeasure = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      measureOverflow();
    });
  }, [measureOverflow]);

  const itemsSignature = items.map((item) => `${item.href}:${item.label}`).join('|');
  const activeIndex = items.findIndex((item) => item.active);
  const activeHref = activeIndex >= 0 ? items[activeIndex].href : '';
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;

  const totalNavControls =
    items.length + (showAdminExit && onAdminExit && adminExitLabel ? 1 : 0);
  itemRefs.current.length = totalNavControls;

  useIsomorphicLayoutEffect(() => {
    measureOverflow();
    scheduleMeasure();

    const scroller = scrollerRef.current;
    const content = contentRef.current;
    const navRow = navRowRef.current;

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        scheduleMeasure();
      });
      if (navRow) ro.observe(navRow);
      if (scroller) ro.observe(scroller);
      if (content) ro.observe(content);
    }

    const handleResize = () => scheduleMeasure();
    window.addEventListener('resize', handleResize, { passive: true });

    let fontReadyCancelled = false;
    if (typeof document !== 'undefined' && 'fonts' in document && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!fontReadyCancelled) scheduleMeasure();
      });
    }

    return () => {
      fontReadyCancelled = true;
      if (ro) ro.disconnect();
      window.removeEventListener('resize', handleResize);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [itemsSignature, showAdminExit, adminExitLabel, measureOverflow, scheduleMeasure]);

  // Keep the active route tab visible on mount / route change without fighting manual scrolling
  useEffect(() => {
    const idx = activeIndexRef.current;
    if (idx < 0) return;
    const activeEl = itemRefs.current[idx];
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        inline: 'nearest',
        block: 'nearest',
      });
      scheduleMeasure();
    }
  }, [activeHref, scheduleMeasure]);

  const handleStepScroll = (direction: 'start' | 'end') => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    if (direction === 'start' && !overflow.canScrollStart) return;
    if (direction === 'end' && !overflow.canScrollEnd) return;

    const targetLeft = computeNextHorizontalScrollLeft(
      {
        scrollLeft: scroller.scrollLeft,
        clientWidth: scroller.clientWidth,
        scrollWidth: scroller.scrollWidth,
      },
      direction
    );

    if (typeof scroller.scrollTo === 'function') {
      scroller.scrollTo({
        left: targetLeft,
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      });
    } else {
      scroller.scrollLeft = targetLeft;
    }
    scheduleMeasure();
  };

  const handleItemKeyDown = (
    event: React.KeyboardEvent<HTMLElement>,
    currentIndex: number
  ) => {
    const nextIndex = resolveNavKeyboardTargetIndex(
      currentIndex,
      totalNavControls,
      event.key
    );
    if (nextIndex === null || nextIndex === currentIndex) return;
    const targetEl = itemRefs.current[nextIndex];
    if (!targetEl) return;
    event.preventDefault();
    targetEl.focus();
    if (typeof targetEl.scrollIntoView === 'function') {
      targetEl.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        inline: 'nearest',
        block: 'nearest',
      });
    }
    scheduleMeasure();
  };

  const handleItemFocus = (element: HTMLElement | null) => {
    if (!element || typeof element.scrollIntoView !== 'function') return;
    element.scrollIntoView({
      behavior: 'auto',
      inline: 'nearest',
      block: 'nearest',
    });
    scheduleMeasure();
  };

  const thumbWidthPercent = `${(overflow.thumbRatio * 100).toFixed(1)}%`;
  const thumbLeftPercent = `${(overflow.thumbOffsetRatio * 100).toFixed(1)}%`;

  return (
    <nav
      aria-label={navAriaLabel}
      data-testid="mobile-bottom-nav"
      data-has-overflow={overflow.hasOverflow ? 'true' : 'false'}
      data-can-scroll-start={overflow.canScrollStart ? 'true' : 'false'}
      data-can-scroll-end={overflow.canScrollEnd ? 'true' : 'false'}
      className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/98 dark:bg-slate-900/98 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 shadow-[0_-4px_16px_rgba(15,23,42,0.08)] dark:shadow-[0_-4px_16px_rgba(0,0,0,0.35)] pb-[max(0.25rem,env(safe-area-inset-bottom,0px))]"
    >
      {/* High-contrast horizontal scroll position indicator track (visible when overflowing) */}
      {overflow.hasOverflow && (
        <div
          aria-hidden="true"
          data-testid="mobile-bottom-nav-scroll-track"
          className="relative h-1 w-full bg-slate-200 dark:bg-slate-800 overflow-hidden"
        >
          <div
            data-testid="mobile-bottom-nav-scroll-thumb"
            className="absolute inset-y-0 rounded-full bg-emerald-700 dark:bg-emerald-400 transition-[left,width] duration-150 ease-out"
            style={{
              width: thumbWidthPercent,
              left: thumbLeftPercent,
            }}
          />
        </div>
      )}

      <div ref={navRowRef} className="relative flex items-center w-full">
        {/* Start (Left) Scroll Button — rendered only when bar overflows */}
        {overflow.hasOverflow && (
          <button
            type="button"
            onClick={() => handleStepScroll('start')}
            aria-label={scrollLeftLabel}
            title={scrollLeftLabel}
            aria-disabled={!overflow.canScrollStart}
            data-testid="mobile-bottom-nav-scroll-start"
            data-overflow-active={overflow.canScrollStart ? 'true' : 'false'}
            className={`shrink-0 flex min-h-[44px] min-w-[44px] items-center justify-center border-r border-slate-200 dark:border-slate-800 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-emerald-600 dark:focus-visible:outline-emerald-400 ${
              overflow.canScrollStart
                ? 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100 active:bg-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/70'
                : 'bg-slate-50/70 text-slate-300 dark:bg-slate-900/60 dark:text-slate-700 cursor-default'
            }`}
          >
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
        )}

        {/* Scrollable Viewport + Dual-End Edge Fade Indicators */}
        <div className="relative flex-1 min-w-0">
          <div
            aria-hidden="true"
            data-testid="mobile-bottom-nav-fade-start"
            data-visible={overflow.canScrollStart ? 'true' : 'false'}
            className={`pointer-events-none absolute inset-y-0 left-0 z-10 w-8 bg-gradient-to-r from-white via-white/90 to-transparent dark:from-slate-900 dark:via-slate-900/90 transition-opacity duration-150 ${
              overflow.canScrollStart ? 'opacity-100' : 'opacity-0'
            }`}
          />
          <div
            aria-hidden="true"
            data-testid="mobile-bottom-nav-fade-end"
            data-visible={overflow.canScrollEnd ? 'true' : 'false'}
            className={`pointer-events-none absolute inset-y-0 right-0 z-10 w-8 bg-gradient-to-l from-white via-white/90 to-transparent dark:from-slate-900 dark:via-slate-900/90 transition-opacity duration-150 ${
              overflow.canScrollEnd ? 'opacity-100' : 'opacity-0'
            }`}
          />

          <div
            ref={scrollerRef}
            data-testid="mobile-bottom-nav-scroller"
            onScroll={scheduleMeasure}
            className="mobile-bottom-nav-scroller flex items-center overflow-x-auto overscroll-x-contain no-scrollbar px-2 py-1"
          >
            <div
              ref={contentRef}
              className={`flex items-center gap-1 min-w-max ${
                overflow.hasOverflow ? '' : 'w-full justify-around'
              }`}
            >
              {items.map((item, idx) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    ref={(el) => {
                      itemRefs.current[idx] = el;
                    }}
                    aria-current={item.active ? 'page' : undefined}
                    onKeyDown={(e) => handleItemKeyDown(e, idx)}
                    onFocus={(e) => handleItemFocus(e.currentTarget)}
                    className={`relative shrink-0 flex min-h-[44px] min-w-[56px] flex-col items-center justify-center gap-0.5 rounded-xl px-2.5 py-1.5 text-[10px] font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-600 dark:focus-visible:outline-emerald-400 ${
                      item.active
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="whitespace-nowrap">{item.label}</span>
                    {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                      <span className="absolute -top-0.5 right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-400 px-1 text-[9px] font-black text-slate-950">
                        {item.badgeCount}
                      </span>
                    )}
                  </Link>
                );
              })}

              {showAdminExit && onAdminExit && adminExitLabel && (
                <button
                  type="button"
                  ref={(el) => {
                    itemRefs.current[items.length] = el;
                  }}
                  onClick={onAdminExit}
                  onKeyDown={(e) => handleItemKeyDown(e, items.length)}
                  onFocus={(e) => handleItemFocus(e.currentTarget)}
                  aria-label={adminExitLabel}
                  title={adminExitLabel}
                  data-testid="mobile-exit-impersonation"
                  className="shrink-0 flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-xl bg-amber-400 px-2.5 py-1.5 text-[10px] font-black text-slate-950 hover:bg-amber-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber-600"
                >
                  <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="whitespace-nowrap">{adminExitLabel}</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* End (Right) Scroll Button — rendered only when bar overflows */}
        {overflow.hasOverflow && (
          <button
            type="button"
            onClick={() => handleStepScroll('end')}
            aria-label={scrollRightLabel}
            title={scrollRightLabel}
            aria-disabled={!overflow.canScrollEnd}
            data-testid="mobile-bottom-nav-scroll-end"
            data-overflow-active={overflow.canScrollEnd ? 'true' : 'false'}
            className={`shrink-0 flex min-h-[44px] min-w-[44px] items-center justify-center border-l border-slate-200 dark:border-slate-800 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-emerald-600 dark:focus-visible:outline-emerald-400 ${
              overflow.canScrollEnd
                ? 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100 active:bg-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/70'
                : 'bg-slate-50/70 text-slate-300 dark:bg-slate-900/60 dark:text-slate-700 cursor-default'
            }`}
          >
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
      </div>
    </nav>
  );
}
