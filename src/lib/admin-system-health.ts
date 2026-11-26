import { bilingualText, type AppLocale } from '@/lib/app-i18n';

export type AdminSystemLocale = AppLocale;

export interface AdminSystemHealthData {
  supabaseConnected: boolean;
  supabaseUrl: string;
  aiGatewayUrl: string;
  aiTextModel: string;
  aiVisionModel: string;
  r2Configured: boolean;
  demoReseedAllowed?: boolean;
  tableCounts: Record<string, number>;
  serverTime: string;
  // Optional forward-compatible fields if provided by an enriched API payload
  aiConfigured?: boolean;
  garageConfigured?: boolean;
  objectStorageConfigured?: boolean;
  deploymentEnvironment?: string | null;
}

export interface AdminAiGatewayStatusModel {
  status: 'configured' | 'unconfigured';
  badgeLabel: string;
  gatewayOrigin: string | null;
  gatewayDisplay: string;
  textModel: string | null;
  visionModel: string | null;
  note: string;
}

export interface AdminObjectStorageStatusModel {
  status: 'configured' | 'partial' | 'unconfigured';
  badgeLabel: string;
  primaryLabel: string;
  primaryValue: string;
  fallbackLabel: string;
  fallbackValue: string;
  note: string;
}

export interface AdminReseedCopyModel {
  description: string;
  buttonLabel: string;
}

const SAFE_MODEL_LABEL_PATTERN = /^[A-Za-z0-9._:/-]{1,80}$/;

/**
 * Extracts only a safe HTTP(S) origin (`scheme://host[:port]`) from a configured
 * endpoint URL. Credentials (`user:pass@`), paths, query parameters (tokens),
 * fragments, and malformed strings are stripped or rejected so secrets can never
 * leak into the UI.
 */
export function sanitizeSystemEndpointOrigin(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (!parsed.hostname || !parsed.host) {
      return null;
    }
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

/**
 * Validates that a model identifier is a safe, non-secret token (no URLs,
 * query params, credentials, or whitespace).
 */
export function sanitizeSystemModelLabel(rawModel: unknown): string | null {
  if (typeof rawModel !== 'string') return null;
  const trimmed = rawModel.trim();
  if (!trimmed) return null;
  if (trimmed.includes('://') || trimmed.includes('@') || trimmed.includes('?')) {
    return null;
  }
  if (!SAFE_MODEL_LABEL_PATTERN.test(trimmed)) {
    return null;
  }
  return trimmed;
}

/**
 * Derives a truthful, secret-safe AI gateway status view model from `systemHealth`.
 * Never hardcodes READY when unconfigured and never exposes credentials or query tokens.
 */
export function resolveAdminAiGatewayStatus(
  health: Pick<
    AdminSystemHealthData,
    'aiGatewayUrl' | 'aiTextModel' | 'aiVisionModel' | 'aiConfigured'
  >,
  locale: AdminSystemLocale | string | undefined | null
): AdminAiGatewayStatusModel {
  const gatewayOrigin = sanitizeSystemEndpointOrigin(health.aiGatewayUrl);
  const textModel = sanitizeSystemModelLabel(health.aiTextModel);
  const visionModel = sanitizeSystemModelLabel(health.aiVisionModel);

  const isConfigured =
    typeof health.aiConfigured === 'boolean'
      ? health.aiConfigured
      : gatewayOrigin !== null;

  if (!isConfigured) {
    return {
      status: 'unconfigured',
      badgeLabel: bilingualText(locale, 'CHƯA CẤU HÌNH', 'NOT CONFIGURED'),
      gatewayOrigin: null,
      gatewayDisplay: bilingualText(locale, 'Chưa cấu hình', 'Not configured'),
      textModel,
      visionModel,
      note: bilingualText(
        locale,
        'Chưa cấu hình AI Gateway trên máy chủ; thử nghiệm dịch sẽ dùng chế độ dự phòng hoặc báo không khả dụng.',
        'AI gateway is not configured on the server; translation tests may use fallback output or return unavailable.'
      ),
    };
  }

  return {
    status: 'configured',
    badgeLabel: bilingualText(locale, 'ĐÃ CẤU HÌNH', 'CONFIGURED'),
    gatewayOrigin,
    gatewayDisplay:
      gatewayOrigin ??
      bilingualText(
        locale,
        'Đã cấu hình (ẩn địa chỉ)',
        'Configured (host hidden)'
      ),
    textModel,
    visionModel,
    note:
      typeof health.aiConfigured === 'boolean'
        ? bilingualText(
            locale,
            'Chỉ hiển thị tên miền an toàn từ cấu hình máy chủ; khóa API không hiển thị tại đây.',
            'Shows only the sanitized server host; API keys and query tokens are never exposed.'
          )
        : bilingualText(
            locale,
            'Đã phát hiện URL AI Gateway an toàn từ cấu hình máy chủ (khóa API và kết nối trực tiếp không kiểm tra tại thẻ này).',
            'Sanitized AI gateway host is configured on the server (API key and live upstream reachability are not probed here).'
          ),
  };
}

/**
 * Derives a truthful object-storage status view model from `systemHealth`.
 * Respects the actual fields reported by `/api/admin` (`r2Configured`) and any
 * optional `garageConfigured` / `objectStorageConfigured` flags without overclaiming.
 */
export function resolveAdminObjectStorageStatus(
  health: Pick<
    AdminSystemHealthData,
    'r2Configured' | 'garageConfigured' | 'objectStorageConfigured'
  >,
  locale: AdminSystemLocale | string | undefined | null
): AdminObjectStorageStatusModel {
  const r2Configured = Boolean(health.r2Configured);
  const hasGarageFlag = typeof health.garageConfigured === 'boolean';
  const garageConfigured = hasGarageFlag ? Boolean(health.garageConfigured) : null;

  const configuredLabel = bilingualText(locale, 'Đã cấu hình', 'Configured');
  const unconfiguredLabel = bilingualText(locale, 'Chưa cấu hình', 'Not configured');
  const notReportedLabel = bilingualText(
    locale,
    'Chưa có trong payload kiểm tra',
    'Not reported in payload'
  );

  if (garageConfigured !== null) {
    const anyConfigured = garageConfigured || r2Configured;
    return {
      status: anyConfigured ? 'configured' : 'unconfigured',
      badgeLabel: anyConfigured
        ? bilingualText(locale, 'ĐÃ CẤU HÌNH', 'CONFIGURED')
        : bilingualText(locale, 'CHƯA CẤU HÌNH', 'NOT CONFIGURED'),
      primaryLabel: 'Garage S3',
      primaryValue: garageConfigured ? configuredLabel : unconfiguredLabel,
      fallbackLabel: bilingualText(
        locale,
        'Cloudflare R2 (dự phòng)',
        'Cloudflare R2 (fallback)'
      ),
      fallbackValue: r2Configured ? configuredLabel : unconfiguredLabel,
      note: bilingualText(
        locale,
        'Chỉ kiểm tra các trường cấu hình bắt buộc trên máy chủ; không kiểm tra kết nối trực tiếp. Khóa truy cập không hiển thị tại đây.',
        'Checks only for required server configuration fields; it does not probe live connectivity. Storage credentials are never exposed.'
      ),
    };
  }

  return {
    status: r2Configured ? 'configured' : 'partial',
    badgeLabel: r2Configured
      ? bilingualText(locale, 'R2 ĐÃ CẤU HÌNH', 'R2 CONFIGURED')
      : bilingualText(locale, 'R2 CHƯA CẤU HÌNH', 'R2 NOT CONFIGURED'),
    primaryLabel: 'Garage S3',
    primaryValue: notReportedLabel,
    fallbackLabel: bilingualText(
      locale,
      'Cloudflare R2 (dự phòng)',
      'Cloudflare R2 (fallback)'
    ),
    fallbackValue: r2Configured ? configuredLabel : unconfiguredLabel,
    note: r2Configured
      ? bilingualText(
          locale,
          'Cloudflare R2 dự phòng đã được cấu hình. Trạng thái Garage S3 chính không được báo cáo trong dữ liệu systemHealth hiện tại; đây không phải kiểm tra kết nối trực tiếp.',
          'Cloudflare R2 fallback is configured. Primary Garage S3 status is not reported in the current systemHealth payload; this is not a live connectivity check.'
        )
      : bilingualText(
          locale,
          'Cloudflare R2 dự phòng chưa được cấu hình. Trạng thái Garage S3 chính không có trong payload systemHealth này; đây không phải kiểm tra kết nối trực tiếp.',
          'Cloudflare R2 fallback is not configured. Primary Garage S3 status is not included in this systemHealth payload; this is not a live connectivity check.'
        ),
  };
}

function normalizeAuthoritativeEnvironment(
  rawEnv: unknown
): 'production' | 'staging' | 'development' | null {
  if (typeof rawEnv !== 'string') return null;
  const normalized = rawEnv.trim().toLowerCase();
  if (normalized === 'production') return 'production';
  if (normalized === 'staging') return 'staging';
  if (normalized === 'development') return 'development';
  return null;
}

/**
 * Resolves reseed description and button copy.
 * Uses neutral environment-independent locked copy unless an authoritative
 * environment value is explicitly supplied by the server.
 */
export function resolveAdminReseedCopy(
  params: {
    canReseedDemoData: boolean;
    deploymentEnvironment?: string | null;
  },
  locale: AdminSystemLocale | string | undefined | null
): AdminReseedCopyModel {
  if (params.canReseedDemoData) {
    return {
      description: bilingualText(
        locale,
        'Khôi phục 3 cửa hàng Demo gốc (không xóa quán của khách)',
        'Restore 3 default demo shops (keeps customer shops)'
      ),
      buttonLabel: bilingualText(
        locale,
        'Khôi phục dữ liệu mẫu',
        'Restore Demo Data'
      ),
    };
  }

  const authoritativeEnv = normalizeAuthoritativeEnvironment(
    params.deploymentEnvironment
  );
  if (authoritativeEnv === 'production') {
    return {
      description: bilingualText(
        locale,
        'Khôi phục dữ liệu mẫu đang bị khóa trên môi trường Production để bảo vệ dữ liệu hiện có.',
        'Demo data restore is locked in Production to protect existing data.'
      ),
      buttonLabel: bilingualText(
        locale,
        'Đã khóa (Production)',
        'Locked (Production)'
      ),
    };
  }

  if (authoritativeEnv === 'staging') {
    return {
      description: bilingualText(
        locale,
        'Khôi phục dữ liệu mẫu đang bị khóa trên môi trường Staging để bảo vệ dữ liệu hiện có.',
        'Demo data restore is locked in Staging to protect existing data.'
      ),
      buttonLabel: bilingualText(locale, 'Đã khóa (Staging)', 'Locked (Staging)'),
    };
  }

  return {
    description: bilingualText(
      locale,
      'Khôi phục dữ liệu mẫu hiện đang bị khóa bởi cấu hình máy chủ để bảo vệ dữ liệu hiện có.',
      'Demo data restore is currently locked by server configuration to protect existing data.'
    ),
    buttonLabel: bilingualText(locale, 'Đã khóa khôi phục', 'Restore Locked'),
  };
}
