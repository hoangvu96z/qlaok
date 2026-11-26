'use client';

import React from 'react';
import { ArrowRight } from 'lucide-react';
import { useAppI18n } from '@/components/ui/AppI18nProvider';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import {
  buildAdminQuickPlanConfirmation,
  buildAdminQuickPlanCopy,
  type AdminQuickPlanLocale,
  type AdminQuickPlanOwnerTarget,
  type AdminQuickPlanPresetId,
} from '@/lib/admin-plan-actions';

export interface AdminQuickPlanConfirmDialogProps {
  open: boolean;
  owner: AdminQuickPlanOwnerTarget | null;
  presetId: AdminQuickPlanPresetId | null;
  openedAtIso?: string | null;
  pending?: boolean;
  error?: string | null;
  localeOverride?: AdminQuickPlanLocale;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

function getTierBadgeClass(plan: 'free' | 'basic' | 'premium'): string {
  if (plan === 'premium') {
    return 'bg-amber-400 text-slate-950';
  }
  if (plan === 'basic') {
    return 'bg-emerald-500 text-slate-950';
  }
  return 'bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200';
}

export function AdminQuickPlanConfirmDialog({
  open,
  owner,
  presetId,
  openedAtIso,
  pending = false,
  error = null,
  localeOverride,
  onConfirm,
  onCancel,
}: AdminQuickPlanConfirmDialogProps) {
  const { locale: contextLocale } = useAppI18n();
  const locale: AdminQuickPlanLocale = localeOverride ?? contextLocale;
  const isEn = locale === 'en';

  const referenceDate =
    openedAtIso && Number.isFinite(new Date(openedAtIso).getTime())
      ? new Date(openedAtIso)
      : new Date();

  const model =
    open && owner && presetId
      ? buildAdminQuickPlanConfirmation(owner, presetId, referenceDate)
      : null;
  const copy = model ? buildAdminQuickPlanCopy(model, locale) : null;

  return (
    <ConfirmDialog
      open={Boolean(open && model && copy)}
      variant={model?.variant ?? 'default'}
      title={copy?.title ?? ''}
      description={copy?.description}
      confirmLabel={copy?.confirmLabel}
      cancelLabel={copy?.cancelLabel}
      pending={pending}
      error={error}
      onConfirm={() => onConfirm()}
      onCancel={onCancel}
      details={
        model && copy ? (
          <div
            data-testid="admin-quick-plan-confirm-details"
            className="space-y-3"
          >
            {/* Affected owner identity */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 space-y-1">
              <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                {isEn ? 'Affected owner account' : 'Tài khoản chủ quán bị tác động'}
              </p>
              <p className="text-xs font-black text-slate-900 break-words">
                {model.ownerName || copy.ownerFallbackName}
              </p>
              <p className="text-xs font-semibold text-slate-700 break-all">
                {model.ownerEmail}
              </p>
              <p className="text-[11px] text-slate-500 break-all">
                ID: <span className="font-mono">{model.ownerId}</span>
                {model.ownerPhone ? ` • ${model.ownerPhone}` : ''}
                {model.shopsCount > 0
                  ? ` • ${
                      isEn
                        ? `${model.shopsCount} ${model.shopsCount === 1 ? 'shop' : 'shops'}`
                        : `${model.shopsCount} cửa hàng`
                    }`
                  : ''}
              </p>
            </div>

            {/* Current -> Destination comparison */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto_1fr] sm:items-stretch">
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 space-y-1 min-w-0">
                <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                  {isEn ? 'Current plan' : 'Gói hiện tại'}
                </p>
                <span
                  className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase ${getTierBadgeClass(model.currentPlan)}`}
                >
                  {copy.currentPlanLabel}
                </span>
                <p className="text-[11px] leading-snug text-slate-600 break-words">
                  {copy.currentExpiryLabel}
                </p>
              </div>

              <div
                aria-hidden="true"
                className="flex items-center justify-center text-slate-400"
              >
                <ArrowRight className="h-4 w-4 rotate-90 sm:rotate-0" />
              </div>

              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 space-y-1 min-w-0">
                <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                  {isEn ? 'Destination plan' : 'Gói đích'}
                </p>
                <span
                  className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase ${getTierBadgeClass(model.targetPlan)}`}
                >
                  {copy.destinationPlanLabel}
                </span>
                <p className="text-[11px] leading-snug text-slate-600 break-words">
                  {copy.destinationExpiryLabel}
                </p>
              </div>
            </div>

            {/* Truthful duration / expiry semantics */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 space-y-1">
              <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                {isEn ? 'Duration & expiry effect' : 'Hiệu lực thời hạn & ngày hết hạn'}
              </p>
              <p className="text-xs leading-relaxed text-slate-700">
                {copy.durationSemantics}
              </p>
            </div>

            {copy.warningNote && (
              <div
                role="note"
                className="rounded-2xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-bold leading-relaxed text-rose-700 dark:border-rose-500/40 dark:bg-rose-950/60 dark:text-rose-200"
              >
                {copy.warningNote}
              </div>
            )}

            {copy.rootAdminNote && (
              <div
                role="note"
                className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs font-semibold leading-relaxed text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/60 dark:text-amber-200"
              >
                {copy.rootAdminNote}
              </div>
            )}
          </div>
        ) : undefined
      }
    />
  );
}
