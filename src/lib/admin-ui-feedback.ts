import { bilingualText, type AppLocale } from '@/lib/app-i18n';
import { SUPER_ADMIN_EMAIL } from '@/lib/auth-session';

export type AdminFeedbackLocale = AppLocale;

export type AdminToastSource =
  | 'admin_fetch'
  | 'admin_action'
  | 'ai_test'
  | 'logout'
  | 'general';

export type AdminApiFailureScope = 'fetch' | 'action' | 'audit';

export type AdminFeedbackMessage =
  | { kind: 'non_admin_email' }
  | { kind: 'login_failed' }
  | { kind: 'session_expired' }
  | { kind: 'admin_forbidden' }
  | { kind: 'owner_session_version_unavailable' }
  | { kind: 'fetch_server_error' }
  | { kind: 'action_server_error' }
  | { kind: 'audit_server_error' }
  | { kind: 'network_error' }
  | { kind: 'invalid_response' }
  | { kind: 'demo_reseed_forbidden' }
  | { kind: 'fetch_failed' }
  | { kind: 'action_failed' }
  | { kind: 'audit_failed' }
  | { kind: 'ai_translate_failed' }
  | { kind: 'custom'; text: string };

export interface AdminToastState {
  id: number;
  type: 'success' | 'error';
  source: AdminToastSource;
  message: AdminFeedbackMessage;
}

export interface AdminApiFailureClassification {
  authAction: 'clear_session' | 'keep_session';
  message: AdminFeedbackMessage;
}

export type AdminGateEmailValidationResult =
  | { ok: true; normalizedEmail: string }
  | { ok: false; message: AdminFeedbackMessage };

export interface AdminFeedbackUiState {
  toast: AdminToastState | null;
  loginError: AdminFeedbackMessage | null;
  loadError: AdminFeedbackMessage | null;
}

const RAW_OWNER_SESSION_VERSION_ERROR =
  'Could not read the current owner session version.';

export function normalizeAdminFeedbackMessage(
  input: string | AdminFeedbackMessage
): AdminFeedbackMessage {
  if (typeof input === 'string') {
    return { kind: 'custom', text: input };
  }
  return input;
}

/**
 * Formats structured Super Admin UI feedback in the active locale (VI/EN).
 * Storing structured descriptors instead of frozen strings ensures alerts and
 * banners update live whenever the admin switches language.
 */
export function formatAdminFeedbackMessage(
  message: AdminFeedbackMessage | null | undefined,
  locale: AdminFeedbackLocale | string | undefined | null
): string {
  if (!message) return '';

  switch (message.kind) {
    case 'non_admin_email':
      return bilingualText(
        locale,
        'Chỉ tài khoản Super Admin ({email}) mới được phép truy cập trang này.',
        'Only the Super Admin account ({email}) can access this portal.',
        { email: SUPER_ADMIN_EMAIL }
      );
    case 'login_failed':
      return bilingualText(
        locale,
        'Không thể bắt đầu đăng nhập Super Admin. Vui lòng thử lại.',
        'Could not start Super Admin sign-in. Please try again.'
      );
    case 'session_expired':
      return bilingualText(
        locale,
        'Phiên đăng nhập Super Admin đã hết hạn. Vui lòng đăng nhập lại.',
        'Super Admin session expired. Please sign in again.'
      );
    case 'admin_forbidden':
      return bilingualText(
        locale,
        'Truy cập bị từ chối. Tài khoản hiện tại không có quyền Super Admin.',
        'Access denied. This account does not have Super Admin permissions.'
      );
    case 'owner_session_version_unavailable':
      return bilingualText(
        locale,
        'Hệ thống tạm thời chưa thể xác minh phiên quản trị. Phiên của bạn vẫn được giữ nguyên; vui lòng thử lại sau giây lát.',
        'The system is temporarily unable to verify your admin session. Your session is still active; please try again in a moment.'
      );
    case 'fetch_server_error':
      return bilingualText(
        locale,
        'Hệ thống quản trị đang tạm thời gián đoạn nên chưa thể tải dữ liệu. Phiên của bạn vẫn được giữ nguyên; vui lòng thử tải lại sau giây lát.',
        'The administration service is temporarily unavailable and could not load data. Your session is still active; please retry in a moment.'
      );
    case 'action_server_error':
      return bilingualText(
        locale,
        'Hệ thống quản trị đang tạm thời gặp sự cố nên chưa thể xử lý thao tác. Phiên của bạn vẫn được giữ nguyên; vui lòng thử lại sau giây lát.',
        'The administration service is temporarily unavailable and could not complete this action. Your session is still active; please try again in a moment.'
      );
    case 'audit_server_error':
      return bilingualText(
        locale,
        'Hệ thống tạm thời chưa thể tải nhật ký kiểm toán. Phiên của bạn vẫn được giữ nguyên; vui lòng thử lại sau giây lát.',
        'The audit log is temporarily unavailable. Your session is still active; please try again in a moment.'
      );
    case 'network_error':
      return bilingualText(
        locale,
        'Không thể kết nối tới máy chủ quản trị. Vui lòng kiểm tra kết nối mạng và thử lại.',
        'Could not connect to the administration server. Please check your network connection and try again.'
      );
    case 'invalid_response':
      return bilingualText(
        locale,
        'Phản hồi từ máy chủ không hợp lệ. Vui lòng thử lại sau giây lát.',
        'Received an invalid response from the server. Please try again in a moment.'
      );
    case 'demo_reseed_forbidden':
      return bilingualText(
        locale,
        'Khôi phục dữ liệu mẫu hiện đang bị khóa bởi cấu hình máy chủ để bảo vệ dữ liệu hiện có.',
        'Demo data restore is currently locked by server configuration to protect existing data.'
      );
    case 'fetch_failed':
      return bilingualText(
        locale,
        'Không thể tải dữ liệu quản trị. Vui lòng thử lại.',
        'Could not load administration data. Please try again.'
      );
    case 'action_failed':
      return bilingualText(
        locale,
        'Thao tác thất bại. Vui lòng thử lại.',
        'Action failed. Please try again.'
      );
    case 'audit_failed':
      return bilingualText(
        locale,
        'Không thể tải nhật ký kiểm toán. Vui lòng thử lại.',
        'Could not load the audit log. Please try again.'
      );
    case 'ai_translate_failed':
      return bilingualText(
        locale,
        'Dịch tự động tạm thời không khả dụng. Vui lòng thử lại sau giây lát.',
        'Auto-translation is temporarily unavailable. Please try again in a moment.'
      );
    case 'custom':
      return message.text;
  }
}

export function validateAdminGateEmail(
  email: string
): AdminGateEmailValidationResult {
  const normalized = email.trim().toLowerCase();
  if (normalized !== SUPER_ADMIN_EMAIL) {
    return {
      ok: false,
      message: { kind: 'non_admin_email' },
    };
  }
  return { ok: true, normalizedEmail: normalized };
}

/**
 * Classifies Super Admin API failures while preserving 401/403 session security
 * and shielding users from raw technical 5xx/503 error details.
 */
export function classifyAdminApiFailure(params: {
  status: number;
  code?: unknown;
  error?: unknown;
  paymentResolutionCode?: unknown;
  invalidJson?: boolean;
  scope: AdminApiFailureScope;
}): AdminApiFailureClassification {
  const code = typeof params.code === 'string' ? params.code.trim() : '';
  const apiError = typeof params.error === 'string' ? params.error.trim() : '';
  const paymentResolutionCode =
    typeof params.paymentResolutionCode === 'string'
      ? params.paymentResolutionCode.trim()
      : '';

  if (params.status === 401) {
    return {
      authAction: 'clear_session',
      message: { kind: 'session_expired' },
    };
  }

  if (params.status === 403) {
    if (
      params.scope === 'action' &&
      code === 'DEMO_RESEED_FORBIDDEN_IN_PRODUCTION'
    ) {
      return {
        authAction: 'keep_session',
        message: { kind: 'demo_reseed_forbidden' },
      };
    }
    return {
      authAction: 'clear_session',
      message: { kind: 'admin_forbidden' },
    };
  }

  if (
    params.status >= 500 &&
    (code === 'OWNER_SESSION_VERSION_UNAVAILABLE' ||
      (params.status === 503 && apiError === RAW_OWNER_SESSION_VERSION_ERROR))
  ) {
    return {
      authAction: 'keep_session',
      message: { kind: 'owner_session_version_unavailable' },
    };
  }

  if (params.status >= 500) {
    return {
      authAction: 'keep_session',
      message: {
        kind:
          params.scope === 'action'
            ? 'action_server_error'
            : params.scope === 'audit'
              ? 'audit_server_error'
              : 'fetch_server_error',
      },
    };
  }

  if (params.invalidJson) {
    return {
      authAction: 'keep_session',
      message: { kind: 'invalid_response' },
    };
  }

  if (params.scope === 'audit') {
    return {
      authAction: 'keep_session',
      message: { kind: 'audit_failed' },
    };
  }

  if (apiError) {
    return {
      authAction: 'keep_session',
      message: { kind: 'custom', text: apiError },
    };
  }

  if (params.scope === 'action' && paymentResolutionCode) {
    return {
      authAction: 'keep_session',
      message: { kind: 'custom', text: paymentResolutionCode },
    };
  }

  return {
    authAction: 'keep_session',
    message: {
      kind: params.scope === 'action' ? 'action_failed' : 'fetch_failed',
    },
  };
}

export function classifyAdminNetworkFailure(): AdminApiFailureClassification {
  return {
    authAction: 'keep_session',
    message: { kind: 'network_error' },
  };
}

export function createAdminToastState(params: {
  id: number;
  type: 'success' | 'error';
  source: AdminToastSource;
  message: string | AdminFeedbackMessage;
}): AdminToastState {
  return {
    id: params.id,
    type: params.type,
    source: params.source,
    message: normalizeAdminFeedbackMessage(params.message),
  };
}

/**
 * Clears only an obsolete error toast emitted by a previous failed admin data
 * fetch. Unrelated action toasts (success or error) are preserved untouched.
 */
export function clearObsoleteFetchErrorToast(
  current: AdminToastState | null
): AdminToastState | null {
  if (!current) return null;
  if (current.type === 'error' && current.source === 'admin_fetch') {
    return null;
  }
  return current;
}

export function applyAdminFetchSuccessToFeedback(
  state: AdminFeedbackUiState
): AdminFeedbackUiState {
  return {
    ...state,
    loadError: null,
    toast: clearObsoleteFetchErrorToast(state.toast),
  };
}

export function applyAdminAuthFailureToFeedback(
  state: AdminFeedbackUiState,
  message: AdminFeedbackMessage
): AdminFeedbackUiState {
  return {
    ...state,
    toast: null,
    loadError: null,
    loginError: message,
  };
}

export function shouldRenderLoginGateToast(
  toast: AdminToastState | null,
  loginError: AdminFeedbackMessage | null
): boolean {
  return Boolean(toast && !loginError);
}
