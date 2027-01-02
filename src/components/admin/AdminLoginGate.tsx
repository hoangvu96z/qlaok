'use client';

import React from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Mail,
  ShieldCheck,
} from 'lucide-react';
import {
  AppLanguageSwitcher,
  useAppI18n,
} from '@/components/ui/AppI18nProvider';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { SUPER_ADMIN_EMAIL } from '@/lib/auth-session';
import { bilingualText, translateApp } from '@/lib/app-i18n';
import {
  formatAdminFeedbackMessage,
  shouldRenderLoginGateToast,
  type AdminFeedbackLocale,
  type AdminFeedbackMessage,
  type AdminToastState,
} from '@/lib/admin-ui-feedback';

export interface AdminLoginGateProps {
  loginEmail: string;
  loginLoading: boolean;
  loginError: AdminFeedbackMessage | null;
  toast?: AdminToastState | null;
  localeOverride?: AdminFeedbackLocale;
  onLoginEmailChange: (value: string) => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function AdminLoginGate({
  loginEmail,
  loginLoading,
  loginError,
  toast = null,
  localeOverride,
  onLoginEmailChange,
  onSubmit,
}: AdminLoginGateProps) {
  const { locale: contextLocale } = useAppI18n();
  const locale = localeOverride ?? contextLocale;

  const t = (key: Parameters<typeof translateApp>[1]) =>
    translateApp(locale, key);
  const tx = (viText: string, enText: string) =>
    bilingualText(locale, viText, enText);

  const resolvedLoginError = loginError
    ? formatAdminFeedbackMessage(loginError, locale)
    : null;
  const showToast = shouldRenderLoginGateToast(toast, loginError);
  const resolvedToastText =
    showToast && toast ? formatAdminFeedbackMessage(toast.message, locale) : '';

  return (
    <div className="min-h-screen bg-slate-950 text-white theme-surface-page flex flex-col justify-center items-center p-4">
      {showToast && toast && resolvedToastText && (
        <div
          role={toast.type === 'error' ? 'alert' : 'status'}
          data-testid="admin-toast"
          data-toast-source={toast.source}
          className={`fixed top-4 right-4 z-50 max-w-md rounded-2xl border px-4 py-3 text-xs font-bold shadow-2xl flex items-start gap-2.5 ${
            toast.type === 'success'
              ? 'border-emerald-500/60 bg-emerald-950/95 text-emerald-200'
              : 'border-rose-500/60 bg-rose-950/95 text-rose-200'
          }`}
        >
          <div
            className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-lg ${
              toast.type === 'success'
                ? 'bg-emerald-500/20 text-emerald-400'
                : 'bg-rose-500/20 text-rose-400'
            }`}
          >
            {toast.type === 'success' ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : (
              <AlertTriangle className="h-3.5 w-3.5" />
            )}
          </div>
          <span className="flex-1 leading-relaxed">{resolvedToastText}</span>
        </div>
      )}

      <div className="w-full max-w-md rounded-3xl border border-amber-500/30 bg-slate-900 p-6 sm:p-8 shadow-2xl space-y-6">
        <div className="flex items-center justify-end gap-2">
          <AppLanguageSwitcher variant="dark" />
          <ThemeToggle />
        </div>

        <div className="text-center space-y-2">
          <div className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-400 text-slate-950 shadow-lg">
            <ShieldCheck className="h-8 w-8" />
          </div>
          <span className="inline-block rounded-full bg-amber-400/15 border border-amber-400/30 px-3 py-0.5 text-[11px] font-black uppercase tracking-wider text-amber-300">
            {t('admin.title')}
          </span>
          <h1 className="text-2xl font-black tracking-tight text-white">
            {tx('Quản Trị Toàn Hệ Thống', 'System Administration')}
          </h1>
          <p className="text-xs text-slate-400">
            {tx(
              'Khu vực điều hành dành riêng cho Super Admin',
              'Dedicated administration portal for Super Admin'
            )}{' '}
            <strong className="text-amber-300">{SUPER_ADMIN_EMAIL}</strong>
          </p>
        </div>

        {resolvedLoginError && (
          <div
            role="alert"
            data-testid="admin-login-error"
            className="rounded-xl border border-rose-500/50 bg-rose-950/90 p-3.5 text-xs font-bold text-rose-200 flex items-start gap-2.5"
          >
            <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-lg bg-rose-500/20 text-rose-400">
              <AlertTriangle className="h-3.5 w-3.5" />
            </div>
            <span className="leading-relaxed">{resolvedLoginError}</span>
          </div>
        )}

        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-slate-300 mb-1">
              {tx('Email Super Admin', 'Super Admin Email')}
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-amber-400" />
              <input
                type="email"
                value={loginEmail}
                onChange={(e) => onLoginEmailChange(e.target.value)}
                required
                className="w-full rounded-xl border border-slate-800 bg-slate-950 pl-10 pr-4 py-2.5 text-xs font-bold text-white focus:border-amber-400 focus:outline-none"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loginLoading}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-amber-400 py-3 text-xs font-black text-slate-950 hover:bg-amber-300 disabled:opacity-50 shadow-lg"
          >
            <span>
              {loginLoading
                ? tx('Đang chuyển tới Zitadel...', 'Redirecting to Zitadel...')
                : tx(
                    'Đăng nhập Super Admin với Zitadel',
                    'Sign in as Super Admin with Zitadel'
                  )}
            </span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        <div className="border-t border-slate-800 pt-4 flex items-center justify-between text-xs text-slate-400">
          <Link href="/" className="hover:text-white">
            {tx('← Trang chủ Qlaok', '← Qlaok Home')}
          </Link>
          <Link
            href="/login"
            className="font-bold text-emerald-400 hover:underline"
          >
            {tx('Đăng nhập Chủ quán →', 'Shop Owner Login →')}
          </Link>
        </div>
      </div>
    </div>
  );
}
