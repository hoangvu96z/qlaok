'use client';

import React from 'react';
import { Calendar, Clock, Copy, Sparkles } from 'lucide-react';
import type { OpeningHours, ShopFlashSaleConfig } from '@/types/qlaok';
import { useAppI18n } from '@/components/ui/AppI18nProvider';
import {
  getVietnamDateKey,
  addDaysToDateKey,
  countDaysInclusive,
} from '@/lib/date-utils';

export const HALF_HOUR_TIME_OPTIONS_24H: string[] = Array.from(
  { length: 48 },
  (_, index) => {
    const hour = String(Math.floor(index / 2)).padStart(2, '0');
    const minute = index % 2 === 0 ? '00' : '30';
    return `${hour}:${minute}`;
  }
);

export const TIME_OPTIONS_24H: string[] = [
  ...HALF_HOUR_TIME_OPTIONS_24H,
  '23:59',
];

function isOvernightSchedule(open: string, close: string): boolean {
  const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  return timePattern.test(open) && timePattern.test(close) && close < open;
}

export const DAYS_OF_WEEK_LIST: {
  key: keyof OpeningHours;
  label: string;
}[] = [
  { key: 'mon', label: 'Thứ 2' },
  { key: 'tue', label: 'Thứ 3' },
  { key: 'wed', label: 'Thứ 4' },
  { key: 'thu', label: 'Thứ 5' },
  { key: 'fri', label: 'Thứ 6' },
  { key: 'sat', label: 'Thứ 7' },
  { key: 'sun', label: 'Chủ Nhật' },
];

const EN_WEEKDAYS: Record<keyof OpeningHours, string> = {
  mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday',
  fri: 'Friday', sat: 'Saturday', sun: 'Sunday',
};

/**
 * Compact 24-hour time dropdown that adapts cleanly to container width without clipping values
 */
export function TimeSelect24h({
  value,
  onChange,
  label,
  className = '',
  testId,
}: {
  value: string;
  onChange: (nextTime: string) => void;
  label?: string;
  className?: string;
  testId?: string;
}) {
  const normalized = value?.trim() || '08:00';
  const options = TIME_OPTIONS_24H.includes(normalized)
    ? TIME_OPTIONS_24H
    : [normalized, ...TIME_OPTIONS_24H];

  return (
    <div className={`min-w-0 flex-1 ${className}`}>
      {label && (
        <span className="block text-[10px] font-bold text-slate-500 mb-1 truncate">
          {label}
        </span>
      )}
      <div className="relative flex items-center min-w-0">
        <Clock
          aria-hidden="true"
          className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-emerald-600"
        />
        <select
          data-testid={testId}
          aria-label={label}
          value={normalized}
          onChange={(e) => onChange(e.target.value)}
          className="w-full min-w-0 appearance-none rounded-xl border border-slate-200 bg-white pl-7 pr-5 py-1.5 text-xs font-extrabold tabular-nums text-slate-900 shadow-2xs focus:border-emerald-500 focus:outline-none cursor-pointer"
        >
          {options.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-1.5 text-[10px] font-bold text-slate-400"
        >
          ▾
        </span>
      </div>
    </div>
  );
}

/**
 * Shared 7-Day Weekly Opening Hours Editor with 1-Click Presets and Zero Overflow
 */
export function WeeklyOpeningHoursPicker({
  openingHours,
  onChange,
}: {
  openingHours: OpeningHours;
  onChange: (next: OpeningHours) => void;
}) {
  const { tx } = useAppI18n();
  const applyPresetToAllDays = (open: string, close: string) => {
    const updated = { ...openingHours };
    for (const d of DAYS_OF_WEEK_LIST) {
      updated[d.key] = { open, close, closed: false };
    }
    onChange(updated);
  };

  const copyMondayToAll = () => {
    const mon = openingHours.mon || {
      open: '08:00',
      close: '22:00',
      closed: false,
    };
    const updated = { ...openingHours };
    for (const d of DAYS_OF_WEEK_LIST) {
      updated[d.key] = { ...mon };
    }
    onChange(updated);
  };

  return (
    <div className="opening-hours-container min-w-0 w-full space-y-4">
      {/* Quick 1-Tap Presets Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200/80 bg-slate-50 p-3">
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
          <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
          <span>{tx('Cả tuần', 'Whole week')}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={copyMondayToAll}
            title={tx('Áp dụng giờ thứ 2 cho cả tuần', 'Apply Monday’s hours to the whole week')}
            className="inline-flex items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-extrabold text-emerald-800 hover:bg-emerald-100 transition"
          >
            <Copy className="h-3 w-3" />
            <span>{tx('Chép thứ 2', 'Copy Monday')}</span>
          </button>
          <button
            type="button"
            onClick={() => applyPresetToAllDays('07:00', '22:00')}
            className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100 transition"
          >
            ☀️ 07:00 – 22:00
          </button>
          <button
            type="button"
            onClick={() => applyPresetToAllDays('08:00', '23:00')}
            className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100 transition"
          >
            🌙 08:00 – 23:00
          </button>
          <button
            type="button"
            onClick={() => applyPresetToAllDays('00:00', '23:59')}
            className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100 transition"
          >
            {tx('Mở 24/7', 'Open 24/7')}
          </button>
        </div>
      </div>

      {/* 7-Day Container-Adaptive Grid (1 col <540px, 2 cols 540–819px, 3 cols >=820px) */}
      <div
        data-testid="opening-hours-days-grid"
        className="opening-hours-grid"
      >
        {DAYS_OF_WEEK_LIST.map(({ key, label }) => {
          const sched = openingHours[key] || {
            open: '08:00',
            close: '22:00',
            closed: false,
          };
          const isOpen = !sched.closed;
          const overnight = isOpen && isOvernightSchedule(sched.open, sched.close);

          return (
            <div
              key={key}
              data-testid={`opening-hours-day-${key}`}
              className={`opening-hours-day-card min-w-0 rounded-2xl border p-3 transition-all ${
                isOpen
                  ? 'border-slate-200 bg-slate-50/70'
                  : 'border-slate-200/60 bg-slate-100/60 opacity-75'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <span className="text-xs font-extrabold text-slate-900 truncate">
                  {tx(label, EN_WEEKDAYS[key])}
                </span>

                <button
                  type="button"
                  role="switch"
                  aria-checked={isOpen}
                  aria-label={tx('Giờ mở cửa: {day}', 'Opening hours: {day}', { day: tx(label, EN_WEEKDAYS[key]) })}
                  onClick={() =>
                    onChange({
                      ...openingHours,
                      [key]: { ...sched, closed: isOpen },
                    })
                  }
                  className={`shrink-0 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-extrabold transition ${
                    isOpen
                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                      : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      isOpen ? 'bg-emerald-600' : 'bg-slate-400'
                    }`}
                  />
                  <span>{isOpen ? tx('Mở', 'Open') : tx('Nghỉ', 'Closed')}</span>
                </button>
              </div>

              {isOpen ? (
                <div className="space-y-1.5">
                  <div className="opening-hours-time-row">
                    <TimeSelect24h
                      label={tx('Giờ mở', 'Opens')}
                      value={sched.open}
                      testId={`opening-hours-open-${key}`}
                      onChange={(nextOpen) =>
                        onChange({
                          ...openingHours,
                          [key]: { ...sched, open: nextOpen },
                        })
                      }
                    />
                    <span
                      aria-hidden="true"
                      className="opening-hours-time-arrow pt-4 text-xs font-black text-slate-400 shrink-0"
                    >
                      →
                    </span>
                    <TimeSelect24h
                      label={tx('Giờ đóng', 'Closes')}
                      value={sched.close}
                      testId={`opening-hours-close-${key}`}
                      onChange={(nextClose) =>
                        onChange({
                          ...openingHours,
                          [key]: { ...sched, close: nextClose },
                        })
                      }
                    />
                  </div>
                  {overnight && (
                    <p
                      data-testid={`opening-hours-overnight-${key}`}
                      className="text-[10px] font-bold text-indigo-700 dark:text-indigo-300"
                    >
                      {tx(
                        'Qua đêm (đóng cửa rạng sáng hôm sau)',
                        'Overnight (closes next morning)'
                      )}
                    </p>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-300 bg-white/60 py-1.5 text-center text-[11px] font-semibold text-slate-500">
                  {tx('Nghỉ cả ngày', 'Closed all day')}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Shared Multi-Day + Time Slot Picker for Flash Sale & Promotional Campaigns
 */
export function FlashSaleSchedulePicker({
  flashSale,
  onChange,
}: {
  flashSale: ShopFlashSaleConfig;
  onChange: (next: ShopFlashSaleConfig) => void;
}) {
  const { tx } = useAppI18n();
  const todayIso = getVietnamDateKey();
  const startDate = flashSale.startDate || todayIso;
  const endDate = flashSale.endDate || todayIso;
  const startTime = flashSale.startTime || '11:00';
  const endTime = flashSale.endTime || '22:00';

  const setDateRangeDays = (daysCount: number) => {
    const startIso = getVietnamDateKey();
    const endIso = addDaysToDateKey(startIso, Math.max(0, daysCount - 1));
    onChange({
      ...flashSale,
      startDate: startIso,
      endDate: endIso,
    });
  };

  const setTimeSlotPreset = (sTime: string, eTime: string) => {
    onChange({
      ...flashSale,
      startTime: sTime,
      endTime: eTime,
    });
  };

  // Calculate total days selected
  const diffDays = countDaysInclusive(startDate, endDate);

  return (
    <div className="rounded-2xl border border-rose-200 bg-rose-50/40 p-3.5 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-900">
          <Calendar className="h-4 w-4 text-rose-600" />
          <span>{tx('Lịch ưu đãi', 'Promotion schedule')}</span>
        </div>
        <span className="rounded-full bg-rose-600 px-2.5 py-0.5 text-[10px] font-black text-white">
          {tx('{count} ngày', diffDays === 1 ? '{count} day' : '{count} days', { count: diffDays })} ({startTime} – {endTime})
        </span>
      </div>

      {/* Quick Multi-Day Presets */}
      <div>
        <span className="block text-[11px] font-bold text-slate-600 mb-1.5">
          {tx('Thời hạn', 'Duration')}
        </span>
        <div className="flex flex-wrap gap-1.5">
          {[
            { label: tx('Hôm nay', 'Today'), days: 1 },
            { label: tx('3 ngày', '3 days'), days: 3 },
            { label: tx('7 ngày', '7 days'), days: 7 },
            { label: tx('14 ngày', '14 days'), days: 14 },
            { label: tx('30 ngày', '30 days'), days: 30 },
          ].map((preset) => {
            const active = diffDays === preset.days;
            return (
              <button
                key={preset.days}
                type="button"
                onClick={() => setDateRangeDays(preset.days)}
                className={`rounded-xl px-2.5 py-1.5 text-[11px] font-extrabold transition ${
                  active
                    ? 'bg-rose-600 text-white shadow-2xs'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Start Date & End Date Inputs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-[11px] font-bold text-slate-600 mb-1">
            {tx('Từ ngày', 'Start date')}
          </label>
          <input
            type="date"
            value={startDate}
            onChange={(e) => {
              const nextStart = e.target.value;
              onChange({
                ...flashSale,
                startDate: nextStart,
                endDate: endDate < nextStart ? nextStart : endDate,
              });
            }}
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-extrabold text-slate-900 focus:border-rose-500 focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-[11px] font-bold text-slate-600 mb-1">
            {tx('Đến ngày', 'End date')}
          </label>
          <input
            type="date"
            value={endDate}
            min={startDate}
            onChange={(e) =>
              onChange({
                ...flashSale,
                startDate,
                endDate: e.target.value,
              })
            }
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-extrabold text-slate-900 focus:border-rose-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Quick Daily Time Slot Presets + 24h Time Selectors */}
      <div className="pt-1 border-t border-rose-200/60 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="text-[11px] font-bold text-slate-600">
            {tx('Giờ áp dụng', 'Daily hours')}
          </span>
          <div className="flex flex-wrap gap-1">
            {[
              { label: tx('Trưa', 'Lunch') + ' (11:00–14:00)', s: '11:00', e: '14:00' },
              { label: tx('Tối', 'Evening') + ' (17:00–21:00)', s: '17:00', e: '21:00' },
              { label: tx('Cả ngày', 'Daytime') + ' (08:00–22:00)', s: '08:00', e: '22:00' },
              { label: '24h (00:00–23:59)', s: '00:00', e: '23:59' },
            ].map((slot) => {
              const active = startTime === slot.s && endTime === slot.e;
              return (
                <button
                  key={slot.label}
                  type="button"
                  onClick={() => setTimeSlotPreset(slot.s, slot.e)}
                  className={`rounded-lg px-2 py-1 text-[10px] font-bold transition ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {slot.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="opening-hours-day-card">
          <div className="opening-hours-time-row">
            <TimeSelect24h
              label={tx('Bắt đầu', 'Starts')}
              value={startTime}
              onChange={(nextStart) =>
                onChange({ ...flashSale, startTime: nextStart })
              }
            />
            <span
              aria-hidden="true"
              className="opening-hours-time-arrow pt-4 text-xs font-black text-slate-400 shrink-0"
            >
              →
            </span>
            <TimeSelect24h
              label={tx('Kết thúc', 'Ends')}
              value={endTime}
              onChange={(nextEnd) =>
                onChange({ ...flashSale, endTime: nextEnd })
              }
            />
          </div>
        </div>
      </div>
    </div>
  );
}
