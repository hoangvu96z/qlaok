export interface HorizontalOverflowMetrics {
  scrollLeft: number;
  clientWidth: number;
  scrollWidth: number;
  /**
   * Optional outer viewport width before overflow controls mount.
   * Passing outerWidth + intrinsicContentWidth prevents ResizeObserver
   * oscillation when left/right scroll buttons occupy horizontal space.
   */
  outerWidth?: number;
  intrinsicContentWidth?: number;
}

export interface HorizontalOverflowState {
  hasOverflow: boolean;
  canScrollStart: boolean;
  canScrollEnd: boolean;
  maxScroll: number;
  /** 0..1 scroll offset fraction across maxScroll */
  progress: number;
  /** 0..1 visible thumb width fraction relative to total scrollWidth */
  thumbRatio: number;
  /** 0..1 left offset of the thumb as a fraction of the indicator track */
  thumbOffsetRatio: number;
}

export const DEFAULT_OVERFLOW_TOLERANCE_PX = 2;
const MIN_THUMB_RATIO = 0.14;
const MIN_SCROLL_STEP_PX = 120;
const END_SNAP_MARGIN_PX = 16;

export const EMPTY_HORIZONTAL_OVERFLOW_STATE: HorizontalOverflowState = {
  hasOverflow: false,
  canScrollStart: false,
  canScrollEnd: false,
  maxScroll: 0,
  progress: 0,
  thumbRatio: 1,
  thumbOffsetRatio: 0,
};

function isFinitePositive(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * Computes deterministic start/end overflow flags and scroll thumb metrics
 * for a horizontally scrollable navigation bar.
 */
export function computeHorizontalOverflowState(
  metrics: HorizontalOverflowMetrics,
  tolerancePx: number = DEFAULT_OVERFLOW_TOLERANCE_PX
): HorizontalOverflowState {
  const { scrollLeft, clientWidth, scrollWidth, outerWidth, intrinsicContentWidth } =
    metrics;

  if (!isFinitePositive(clientWidth) || !isFinitePositive(scrollWidth)) {
    return { ...EMPTY_HORIZONTAL_OVERFLOW_STATE };
  }

  const tolerance =
    typeof tolerancePx === 'number' && Number.isFinite(tolerancePx)
      ? Math.max(0, tolerancePx)
      : DEFAULT_OVERFLOW_TOLERANCE_PX;

  const hasIntrinsicOverflow =
    isFinitePositive(outerWidth) && isFinitePositive(intrinsicContentWidth)
      ? intrinsicContentWidth - outerWidth > tolerance
      : scrollWidth - clientWidth > tolerance;

  const maxScroll = Math.max(0, scrollWidth - clientWidth);
  const hasOverflow = hasIntrinsicOverflow && maxScroll > tolerance;

  if (!hasOverflow) {
    return { ...EMPTY_HORIZONTAL_OVERFLOW_STATE };
  }

  const rawScrollLeft = Number.isFinite(scrollLeft) ? scrollLeft : 0;
  const clampedScrollLeft = Math.min(maxScroll, Math.max(0, rawScrollLeft));
  const canScrollStart = clampedScrollLeft > tolerance;
  const canScrollEnd = clampedScrollLeft < maxScroll - tolerance;
  const progress = maxScroll > 0 ? clampedScrollLeft / maxScroll : 0;
  const thumbRatio = Math.min(
    1,
    Math.max(MIN_THUMB_RATIO, clientWidth / scrollWidth)
  );
  const thumbOffsetRatio = (1 - thumbRatio) * progress;

  return {
    hasOverflow: true,
    canScrollStart,
    canScrollEnd,
    maxScroll,
    progress,
    thumbRatio,
    thumbOffsetRatio,
  };
}

/**
 * Computes the next horizontal scrollLeft target when tapping a directional
 * scroll indicator button. Snaps cleanly to the start/end boundary when close.
 */
export function computeNextHorizontalScrollLeft(
  metrics: Pick<HorizontalOverflowMetrics, 'scrollLeft' | 'clientWidth' | 'scrollWidth'>,
  direction: 'start' | 'end',
  stepFraction: number = 0.72
): number {
  const { scrollLeft, clientWidth, scrollWidth } = metrics;
  if (!isFinitePositive(clientWidth) || !isFinitePositive(scrollWidth)) {
    return 0;
  }

  const maxScroll = Math.max(0, scrollWidth - clientWidth);
  if (maxScroll <= 0) return 0;

  const current = Number.isFinite(scrollLeft)
    ? Math.min(maxScroll, Math.max(0, scrollLeft))
    : 0;
  const clampedFraction =
    Number.isFinite(stepFraction) && stepFraction > 0
      ? Math.min(1, stepFraction)
      : 0.72;
  const step = Math.max(
    MIN_SCROLL_STEP_PX,
    Math.round(clientWidth * clampedFraction)
  );

  if (direction === 'start') {
    const next = Math.max(0, current - step);
    return next <= END_SNAP_MARGIN_PX ? 0 : next;
  }

  const next = Math.min(maxScroll, current + step);
  return maxScroll - next <= END_SNAP_MARGIN_PX ? maxScroll : next;
}

/**
 * Resolves the next focusable item index for horizontal arrow/Home/End keyboard
 * navigation across mobile bottom nav controls. Returns null for unhandled keys.
 */
export function resolveNavKeyboardTargetIndex(
  currentIndex: number,
  itemCount: number,
  key: string
): number | null {
  if (itemCount <= 0 || currentIndex < 0 || currentIndex >= itemCount) {
    return null;
  }
  if (key === 'ArrowRight') {
    return Math.min(itemCount - 1, currentIndex + 1);
  }
  if (key === 'ArrowLeft') {
    return Math.max(0, currentIndex - 1);
  }
  if (key === 'Home') {
    return 0;
  }
  if (key === 'End') {
    return itemCount - 1;
  }
  return null;
}
