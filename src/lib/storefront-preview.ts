import type { SupportedLocale } from '@/types/qlaok';
import {
  serializeStorefrontSearchParams,
  type StorefrontSearchParamsInput,
} from '@/lib/table-helpers';

export const STOREFRONT_PREVIEW_PARAM = 'preview';
export const STOREFRONT_PREVIEW_READONLY_VALUE = 'readonly';

export type StorefrontPreviewMode = 'draft' | 'saved';
export type StorefrontPreviewViewport = 'mobile' | 'desktop';

export interface StorefrontPreviewViewportPreset {
  id: StorefrontPreviewViewport;
  width: number;
  height: number;
  widthLabel: string;
  labelVi: string;
  labelEn: string;
}

export const STOREFRONT_PREVIEW_VIEWPORTS: Record<
  StorefrontPreviewViewport,
  StorefrontPreviewViewportPreset
> = {
  mobile: {
    id: 'mobile',
    width: 390,
    height: 640,
    widthLabel: '390px',
    labelVi: 'Di động',
    labelEn: 'Mobile',
  },
  desktop: {
    id: 'desktop',
    width: 1280,
    height: 760,
    widthLabel: '1280px',
    labelVi: 'Máy tính',
    labelEn: 'Desktop',
  },
};

export interface StorefrontReadOnlyCopy {
  bannerBadge: string;
  bannerText: string;
  orderDisabledNotice: string;
  orderDisabledButton: string;
  serviceRequestDisabledNotice: string;
  externalLinkDisabledHint: string;
  notFoundPreviewHint: string;
}

const READ_ONLY_COPY: Record<SupportedLocale, StorefrontReadOnlyCopy> = {
  vi: {
    bannerBadge: 'Chỉ đọc',
    bannerText:
      'Đang xem trước trang đã lưu (chỉ đọc) — không gửi đơn, không gọi phục vụ và không ghi thống kê.',
    orderDisabledNotice:
      'Đặt đơn, chỉnh sửa hoặc hủy đơn đã tắt ở chế độ xem trước chỉ đọc.',
    orderDisabledButton: 'Chỉ xem trước (đã tắt gửi đơn)',
    serviceRequestDisabledNotice:
      'Gọi phục vụ và xin hóa đơn đã tắt ở chế độ xem trước chỉ đọc.',
    externalLinkDisabledHint:
      'Liên kết ngoài bị tắt trong chế độ xem trước chỉ đọc.',
    notFoundPreviewHint:
      'Không tìm thấy trang cửa hàng đã lưu cho đường dẫn này.',
  },
  en: {
    bannerBadge: 'Read-only',
    bannerText:
      'Saved storefront preview (read-only) — viewing only; ordering, table service calls, and analytics are disabled.',
    orderDisabledNotice:
      'Placing, editing, and cancelling orders are disabled in read-only preview mode.',
    orderDisabledButton: 'Preview only (ordering disabled)',
    serviceRequestDisabledNotice:
      'Calling staff and requesting the bill are disabled in read-only preview mode.',
    externalLinkDisabledHint:
      'External links are disabled in read-only preview mode.',
    notFoundPreviewHint:
      'The saved storefront page could not be found for this path.',
  },
  ko: {
    bannerBadge: '읽기 전용',
    bannerText:
      '저장된 매장 미리보기(읽기 전용) — 주문, 직원 호출 및 통계 기록이 비활성화되어 있습니다.',
    orderDisabledNotice:
      '읽기 전용 미리보기 모드에서는 주문 전송, 수정 및 취소가 비활성화됩니다.',
    orderDisabledButton: '미리보기 전용 (주문 비활성화)',
    serviceRequestDisabledNotice:
      '읽기 전용 미리보기 모드에서는 직원 호출 및 계산서 요청이 비활성화됩니다.',
    externalLinkDisabledHint:
      '읽기 전용 미리보기 모드에서는 외부 링크가 비활성화됩니다.',
    notFoundPreviewHint: '이 경로에 저장된 매장 페이지를 찾을 수 없습니다.',
  },
  ja: {
    bannerBadge: '閲覧専用',
    bannerText:
      '保存済み店舗の閲覧専用プレビュー — 注文送信・店員呼び出し・アクセス計測は無効です。',
    orderDisabledNotice:
      '閲覧専用プレビューモードでは注文の送信・変更・キャンセルは無効です。',
    orderDisabledButton: 'プレビュー専用（注文無効）',
    serviceRequestDisabledNotice:
      '閲覧専用プレビューモードでは店員呼び出し・お会計依頼は無効です。',
    externalLinkDisabledHint:
      '閲覧専用プレビューモードでは外部リンクは無効です。',
    notFoundPreviewHint: 'このパスの保存済み店舗ページが見つかりません。',
  },
  zh: {
    bannerBadge: '只读预览',
    bannerText:
      '已保存门店页面只读预览 — 仅供查看，已禁用下单、呼叫服务与统计记录。',
    orderDisabledNotice: '只读预览模式下已禁用提交、修改和取消订单。',
    orderDisabledButton: '仅预览（已禁用下单）',
    serviceRequestDisabledNotice: '只读预览模式下已禁用呼叫服务和结账请求。',
    externalLinkDisabledHint: '只读预览模式下已禁用外部链接。',
    notFoundPreviewHint: '找不到此路径对应的已保存门店页面。',
  },
  es: {
    bannerBadge: 'Solo lectura',
    bannerText:
      'Vista previa guardada (solo lectura): pedidos, llamadas al personal y analíticas desactivados.',
    orderDisabledNotice:
      'Enviar, editar o cancelar pedidos está desactivado en la vista previa de solo lectura.',
    orderDisabledButton: 'Solo vista previa (pedidos desactivados)',
    serviceRequestDisabledNotice:
      'Llamar al personal y pedir la cuenta están desactivados en la vista previa de solo lectura.',
    externalLinkDisabledHint:
      'Los enlaces externos están desactivados en la vista previa de solo lectura.',
    notFoundPreviewHint:
      'No se pudo encontrar la página guardada de la tienda para esta ruta.',
  },
  it: {
    bannerBadge: 'Sola lettura',
    bannerText:
      'Anteprima salvata (sola lettura): ordini, chiamate al personale e statistiche sono disattivati.',
    orderDisabledNotice:
      'Invio, modifica e annullamento ordini sono disattivati in modalità anteprima di sola lettura.',
    orderDisabledButton: 'Solo anteprima (ordini disattivati)',
    serviceRequestDisabledNotice:
      'Chiamata personale e richiesta conto sono disattivati in modalità anteprima di sola lettura.',
    externalLinkDisabledHint:
      'I collegamenti esterni sono disattivati in modalità anteprima di sola lettura.',
    notFoundPreviewHint:
      'Impossibile trovare la pagina salvata del negozio per questo percorso.',
  },
  ru: {
    bannerBadge: 'Только чтение',
    bannerText:
      'Предпросмотр сохранённой страницы (только чтение) — заказы, вызов персонала и аналитика отключены.',
    orderDisabledNotice:
      'Отправка, изменение и отмена заказов отключены в режиме предпросмотра.',
    orderDisabledButton: 'Только предпросмотр (заказы отключены)',
    serviceRequestDisabledNotice:
      'Вызов персонала и запрос счёта отключены в режиме предпросмотра.',
    externalLinkDisabledHint:
      'Внешние ссылки отключены в режиме предпросмотра.',
    notFoundPreviewHint:
      'Сохранённая страница заведения по этому адресу не найдена.',
  },
};

export function getStorefrontReadOnlyCopy(
  locale: SupportedLocale
): StorefrontReadOnlyCopy {
  return READ_ONLY_COPY[locale] || READ_ONLY_COPY.vi;
}

export function normalizeSafePreviewSlug(slug?: string | null): string | null {
  const clean = (slug ?? '').trim();
  if (!clean) return null;
  if (
    clean.includes('/') ||
    clean.includes('\\') ||
    clean.includes('?') ||
    clean.includes('#') ||
    clean === '.' ||
    clean === '..' ||
    clean.includes('..')
  ) {
    return null;
  }
  return clean;
}

export function isStorefrontReadOnlyPreview(
  searchParams?: StorefrontSearchParamsInput
): boolean {
  const serialized = serializeStorefrontSearchParams(searchParams);
  if (!serialized) return false;
  const params = new URLSearchParams(serialized);
  const raw = params.get(STOREFRONT_PREVIEW_PARAM);
  return (raw ?? '').trim().toLowerCase() === STOREFRONT_PREVIEW_READONLY_VALUE;
}

export function buildPublicStorefrontMenuUrl(savedSlug?: string | null): string | null {
  const cleanSlug = normalizeSafePreviewSlug(savedSlug);
  if (!cleanSlug) return null;
  return `/s/${encodeURIComponent(cleanSlug)}/menu?src=table`;
}

export function buildSavedStorefrontPreviewUrl(
  savedSlug?: string | null
): string | null {
  const cleanSlug = normalizeSafePreviewSlug(savedSlug);
  if (!cleanSlug) return null;
  return `/s/${encodeURIComponent(cleanSlug)}/menu?src=table&${STOREFRONT_PREVIEW_PARAM}=${STOREFRONT_PREVIEW_READONLY_VALUE}`;
}

export function appendStorefrontReadOnlyPreviewParam(
  href: string,
  enabled: boolean
): string {
  if (!enabled) return href;
  const trimmed = (href ?? '').trim();
  if (!trimmed || !trimmed.startsWith('/')) {
    return href;
  }
  const url = new URL(trimmed, 'http://qlaok.local');
  url.searchParams.set(
    STOREFRONT_PREVIEW_PARAM,
    STOREFRONT_PREVIEW_READONLY_VALUE
  );
  return `${url.pathname}${url.search}${url.hash}`;
}

export function isAllowedSavedPreviewPath(
  pathname: string,
  savedSlug?: string | null
): boolean {
  const cleanSlug = normalizeSafePreviewSlug(savedSlug);
  if (!cleanSlug) return false;
  const normalizedTarget = cleanSlug.toLowerCase();
  const normalizedPath = (pathname ?? '').trim().replace(/\/+$/, '');
  const segments = normalizedPath.split('/').filter(Boolean);
  if (segments.length < 2 || segments.length > 3) return false;
  if (segments[0] !== 's') return false;
  let decodedSlug: string;
  try {
    decodedSlug = decodeURIComponent(segments[1]).trim().toLowerCase();
  } catch {
    return false;
  }
  if (decodedSlug !== normalizedTarget) return false;
  if (segments.length === 2) return true;
  return segments[2] === 'menu';
}

export function isSafeHttpReadMethod(method?: string | null): boolean {
  const normalized = (method ?? 'GET').trim().toUpperCase();
  return normalized === 'GET' || normalized === 'HEAD';
}

export function extractFetchRequestMethod(
  input: RequestInfo | URL,
  init?: RequestInit
): string {
  if (init?.method && typeof init.method === 'string') {
    return init.method.trim().toUpperCase() || 'GET';
  }
  if (typeof Request !== 'undefined' && input instanceof Request) {
    return (input.method || 'GET').trim().toUpperCase();
  }
  if (
    input &&
    typeof input === 'object' &&
    'method' in input &&
    typeof (input as { method?: unknown }).method === 'string'
  ) {
    return ((input as { method: string }).method || 'GET').trim().toUpperCase();
  }
  return 'GET';
}

export function createReadOnlyPreviewBlockedResponse(
  method: string
): Response {
  return new Response(
    JSON.stringify({
      error: 'Mutations are disabled in read-only storefront preview mode.',
      code: 'PREVIEW_READ_ONLY',
      method: method.trim().toUpperCase() || 'POST',
    }),
    {
      status: 403,
      headers: {
        'Content-Type': 'application/json',
        'X-Qlaok-Preview-Blocked': '1',
      },
    }
  );
}

interface InstalledWindowGuardEntry {
  count: number;
  teardown: () => void;
}

const activeWindowGuards = new WeakMap<
  Window & typeof globalThis,
  InstalledWindowGuardEntry
>();

/**
 * Installs a scoped, reversible client guard for read-only storefront preview mode.
 * Blocks all non-GET/HEAD fetch, XMLHttpRequest, sendBeacon, and native form submissions
 * inside the preview window without affecting normal public storefront pages.
 */
export function installStorefrontReadOnlyWindowGuard(
  win: Window & typeof globalThis
): () => void {
  const existing = activeWindowGuards.get(win);
  if (existing) {
    existing.count += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      existing.count -= 1;
      if (existing.count <= 0) {
        activeWindowGuards.delete(win);
        existing.teardown();
      }
    };
  }

  const originalFetch = typeof win.fetch === 'function' ? win.fetch.bind(win) : null;
  const rawFetchRef = win.fetch;
  if (originalFetch) {
    win.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const method = extractFetchRequestMethod(input, init);
      if (!isSafeHttpReadMethod(method)) {
        return Promise.resolve(createReadOnlyPreviewBlockedResponse(method));
      }
      return originalFetch(input, init);
    }) as typeof win.fetch;
  }

  const nav = win.navigator;
  const hasSendBeacon = Boolean(nav && typeof nav.sendBeacon === 'function');
  const originalSendBeacon = hasSendBeacon ? nav.sendBeacon : undefined;
  let patchedSendBeacon = false;
  if (hasSendBeacon) {
    try {
      Object.defineProperty(nav, 'sendBeacon', {
        configurable: true,
        writable: true,
        value: () => false,
      });
      patchedSendBeacon = true;
    } catch {
      // Ignore if navigator.sendBeacon is non-configurable in a restricted host
    }
  }

  const XhrCtor = win.XMLHttpRequest;
  const originalXhrOpen = XhrCtor?.prototype?.open;
  const originalXhrSend = XhrCtor?.prototype?.send;
  const xhrMethods = new WeakMap<XMLHttpRequest, string>();
  if (XhrCtor && originalXhrOpen && originalXhrSend) {
    XhrCtor.prototype.open = function (
      method: string,
      url: string | URL,
      async?: boolean,
      username?: string | null,
      password?: string | null
    ) {
      xhrMethods.set(this, String(method || 'GET').trim().toUpperCase());
      return originalXhrOpen.call(
        this,
        method,
        url,
        async ?? true,
        username ?? null,
        password ?? null
      );
    };
    XhrCtor.prototype.send = function (
      body?: Document | XMLHttpRequestBodyInit | null
    ) {
      const method = xhrMethods.get(this) ?? 'GET';
      if (!isSafeHttpReadMethod(method)) {
        if (typeof this.dispatchEvent === 'function' && typeof Event === 'function') {
          this.dispatchEvent(new Event('error'));
        }
        return;
      }
      return originalXhrSend.call(this, body ?? null);
    };
  }

  const handleSubmitCapture = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  if (win.document && typeof win.document.addEventListener === 'function') {
    win.document.addEventListener('submit', handleSubmitCapture, true);
  }

  const entry: InstalledWindowGuardEntry = {
    count: 1,
    teardown() {
      if (originalFetch) {
        win.fetch = rawFetchRef;
      }
      if (patchedSendBeacon && nav && originalSendBeacon) {
        try {
          Object.defineProperty(nav, 'sendBeacon', {
            configurable: true,
            writable: true,
            value: originalSendBeacon,
          });
        } catch {
          // ignore
        }
      }
      if (XhrCtor && originalXhrOpen && originalXhrSend) {
        XhrCtor.prototype.open = originalXhrOpen;
        XhrCtor.prototype.send = originalXhrSend;
      }
      if (win.document && typeof win.document.removeEventListener === 'function') {
        win.document.removeEventListener('submit', handleSubmitCapture, true);
      }
    },
  };

  activeWindowGuards.set(win, entry);

  let released = false;
  return () => {
    if (released) return;
    released = true;
    entry.count -= 1;
    if (entry.count <= 0) {
      activeWindowGuards.delete(win);
      entry.teardown();
    }
  };
}
