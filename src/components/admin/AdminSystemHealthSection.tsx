'use client';

import React from 'react';
import { Cpu, Database, HardDrive } from 'lucide-react';
import { bilingualText, type AppLocale } from '@/lib/app-i18n';
import {
  resolveAdminAiGatewayStatus,
  resolveAdminObjectStorageStatus,
  resolveAdminReseedCopy,
  type AdminSystemHealthData,
} from '@/lib/admin-system-health';

export interface AdminSystemHealthSectionProps {
  systemHealth: AdminSystemHealthData;
  locale: AppLocale;
  refreshLabel: string;
  loading: boolean;
  actionBusy: boolean;
  canReseedDemoData: boolean;
  aiTestInput: string;
  aiTestLoading: boolean;
  aiTestOutput: Record<string, string> | null;
  onRefresh: () => void;
  onReseedDemoData: () => void;
  onAiTestInputChange: (value: string) => void;
  onTestAiTranslate: () => void;
}

export function AdminSystemHealthSection({
  systemHealth,
  locale,
  refreshLabel,
  loading,
  actionBusy,
  canReseedDemoData,
  aiTestInput,
  aiTestLoading,
  aiTestOutput,
  onRefresh,
  onReseedDemoData,
  onAiTestInputChange,
  onTestAiTranslate,
}: AdminSystemHealthSectionProps) {
  const tx = (vi: string, en: string) => bilingualText(locale, vi, en);
  const tableCountEntries = Object.entries(systemHealth.tableCounts || {});
  const aiStatus = resolveAdminAiGatewayStatus(systemHealth, locale);
  const storageStatus = resolveAdminObjectStorageStatus(systemHealth, locale);
  const reseedCopy = resolveAdminReseedCopy(
    {
      canReseedDemoData,
      deploymentEnvironment: systemHealth.deploymentEnvironment,
    },
    locale
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* Cloud DB & Object Storage Status */}
      <div className="min-w-0 rounded-3xl border border-slate-800 bg-slate-900 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-400">
              <Database className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-black text-white">
                {tx('Cơ Sở Dữ Liệu Đám Mây', 'Cloud Database')}
              </h3>
              <p className="text-[11px] text-slate-400">
                {tx(
                  'Đồng bộ dữ liệu cho toàn bộ cửa hàng',
                  'Data synchronization across all stores'
                )}
              </p>
            </div>
          </div>
          {systemHealth.supabaseConnected ? (
            <span className="shrink-0 whitespace-nowrap rounded-full bg-emerald-500/20 border border-emerald-500/30 px-2.5 py-0.5 text-[10px] font-black text-emerald-300">
              ONLINE
            </span>
          ) : (
            <span className="shrink-0 whitespace-nowrap rounded-full bg-rose-500/20 border border-rose-500/30 px-2.5 py-0.5 text-[10px] font-black text-rose-300">
              OFFLINE
            </span>
          )}
        </div>

        {tableCountEntries.length === 0 ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-950 p-4 text-xs text-slate-400 flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between">
            <span className="min-w-0 flex-1">
              {tx(
                'Chưa có thống kê số bản ghi các bảng.',
                'No table record counts available yet.'
              )}
            </span>
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading || actionBusy}
              className="w-full sm:w-auto shrink-0 min-h-11 sm:min-h-9 inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-bold text-slate-200 hover:border-amber-400 disabled:opacity-50"
            >
              {refreshLabel}
            </button>
          </div>
        ) : (
          <div
            data-testid="admin-system-table-counts"
            className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,11.5rem),1fr))] gap-2.5"
          >
            {tableCountEntries.map(([table, count]) => (
              <div
                key={table}
                data-testid={`admin-table-count-${table}`}
                className="min-w-0 rounded-2xl border border-slate-800 bg-slate-950 p-3 flex items-center justify-between gap-3 sm:flex-col sm:items-start sm:gap-1"
              >
                <code className="min-w-0 text-[11px] leading-snug font-mono text-slate-300 [overflow-wrap:anywhere]">
                  {table}
                </code>
                <span className="shrink-0 text-base font-black tabular-nums text-white">
                  {count}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Object Storage Configuration Status */}
        <div
          data-testid="admin-system-storage-status"
          className="rounded-2xl border border-slate-800 bg-slate-950 p-3.5 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <HardDrive
                className="h-3.5 w-3.5 shrink-0 text-sky-400"
                aria-hidden="true"
              />
              <span className="text-xs font-black text-white">
                {tx('Lưu Trữ Đối Tượng (Media)', 'Object Storage (Media)')}
              </span>
            </div>
            <span
              data-testid="admin-storage-status-badge"
              className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[10px] font-black ${
                storageStatus.status === 'configured'
                  ? 'border-emerald-500/30 bg-emerald-500/20 text-emerald-300'
                  : storageStatus.status === 'partial'
                    ? 'border-slate-700 bg-slate-800 text-slate-200'
                    : 'border-amber-400/30 bg-amber-400/15 text-amber-300'
              }`}
            >
              {storageStatus.badgeLabel}
            </span>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
            <div className="min-w-0 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2">
              <dt className="text-slate-400">{storageStatus.primaryLabel}</dt>
              <dd className="mt-0.5 font-bold text-slate-200 break-words">
                {storageStatus.primaryValue}
              </dd>
            </div>
            <div className="min-w-0 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2">
              <dt className="text-slate-400">{storageStatus.fallbackLabel}</dt>
              <dd className="mt-0.5 font-bold text-slate-200 break-words">
                {storageStatus.fallbackValue}
              </dd>
            </div>
          </dl>

          <p className="text-[11px] leading-relaxed text-slate-400">
            {storageStatus.note}
          </p>
        </div>

        <div
          data-testid="admin-reseed-row"
          className="pt-3 border-t border-slate-800 flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <p
            data-testid="admin-reseed-description"
            className="min-w-0 flex-1 text-xs leading-relaxed text-slate-400"
          >
            {reseedCopy.description}
          </p>
          <button
            type="button"
            data-testid="admin-reseed-demo-btn"
            disabled={actionBusy || !canReseedDemoData}
            aria-disabled={actionBusy || !canReseedDemoData}
            onClick={() => {
              if (!canReseedDemoData) return;
              onReseedDemoData();
            }}
            className="w-full sm:w-auto shrink-0 min-h-11 sm:min-h-9 inline-flex items-center justify-center rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 sm:py-2 text-xs font-bold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {reseedCopy.buttonLabel}
          </button>
        </div>
      </div>

      {/* AI Service Status & Live Tester */}
      <div className="min-w-0 rounded-3xl border border-slate-800 bg-slate-900 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-400/30 bg-amber-400/15 text-amber-400">
              <Cpu className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-black text-white">
                {tx(
                  'Dịch Thuật & Quét Thực Đơn Tự Động',
                  'Auto Translation & Menu OCR'
                )}
              </h3>
              <p className="text-[11px] text-slate-400">
                {tx(
                  'Nhận diện thực đơn & dịch tự động đa ngôn ngữ',
                  'Menu OCR & multilingual auto-translation'
                )}
              </p>
            </div>
          </div>
          <span
            data-testid="admin-ai-status-badge"
            className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[10px] font-black ${
              aiStatus.status === 'configured'
                ? 'border-emerald-500/30 bg-emerald-500/20 text-emerald-300'
                : 'border-amber-400/30 bg-amber-400/15 text-amber-300'
            }`}
          >
            {aiStatus.badgeLabel}
          </span>
        </div>

        {/* Truthful AI Gateway Status */}
        <div
          data-testid="admin-ai-gateway-status"
          className="rounded-2xl border border-slate-800 bg-slate-950 p-3.5 space-y-2.5"
        >
          <dl className="space-y-2 text-xs">
            <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
              <dt className="shrink-0 text-[11px] font-bold text-slate-400">
                AI Gateway
              </dt>
              <dd className="min-w-0 sm:text-right">
                {aiStatus.gatewayOrigin ? (
                  <code className="font-mono text-[11px] font-bold text-emerald-300 [overflow-wrap:anywhere]">
                    {aiStatus.gatewayDisplay}
                  </code>
                ) : (
                  <span className="text-[11px] font-bold text-amber-300">
                    {aiStatus.gatewayDisplay}
                  </span>
                )}
              </dd>
            </div>

            {(aiStatus.textModel || aiStatus.visionModel) && (
              <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                <dt className="shrink-0 text-[11px] font-bold text-slate-400">
                  {tx('Mô hình cấu hình', 'Configured models')}
                </dt>
                <dd className="min-w-0 text-[11px] text-slate-200 sm:text-right [overflow-wrap:anywhere]">
                  {[
                    aiStatus.textModel ? `Text: ${aiStatus.textModel}` : null,
                    aiStatus.visionModel
                      ? `Vision: ${aiStatus.visionModel}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </dd>
              </div>
            )}
          </dl>

          <p className="text-[11px] leading-relaxed text-slate-400">
            {aiStatus.note}
          </p>
        </div>

        <div className="space-y-2">
          <label
            htmlFor="admin-ai-test-input"
            className="block text-xs font-bold text-slate-300"
          >
            {tx('Thử nghiệm dịch tự động:', 'Test auto-translation:')}
          </label>
          <div
            data-testid="admin-ai-test-row"
            className="flex flex-col gap-2.5 sm:flex-row sm:items-center"
          >
            <input
              id="admin-ai-test-input"
              data-testid="admin-ai-test-input"
              type="text"
              value={aiTestInput}
              onChange={(e) => onAiTestInputChange(e.target.value)}
              className="min-w-0 w-full sm:flex-1 min-h-11 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm sm:text-xs font-semibold text-white"
            />
            <button
              type="button"
              data-testid="admin-ai-test-btn"
              disabled={aiTestLoading}
              onClick={onTestAiTranslate}
              className="w-full sm:w-auto shrink-0 min-h-11 inline-flex items-center justify-center rounded-xl bg-amber-400 px-4 py-2.5 text-xs font-black text-slate-950 hover:bg-amber-300 disabled:opacity-50"
            >
              {aiTestLoading
                ? tx('Đang dịch...', 'Translating...')
                : tx('Thử dịch', 'Test')}
            </button>
          </div>
        </div>

        {aiTestOutput && (
          <div className="rounded-2xl border border-slate-800 bg-slate-950 p-3 text-xs space-y-1">
            {Object.entries(aiTestOutput).map(([lang, val]) => (
              <div key={lang} className="flex items-start gap-2">
                <span className="font-mono font-black uppercase text-amber-400 w-8 shrink-0">
                  {lang}:
                </span>
                <span className="min-w-0 flex-1 break-words text-slate-200">
                  {String(val)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
