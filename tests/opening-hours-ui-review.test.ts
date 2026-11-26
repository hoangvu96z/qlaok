import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  HALF_HOUR_TIME_OPTIONS_24H,
  TIME_OPTIONS_24H,
  TimeSelect24h,
  WeeklyOpeningHoursPicker,
} from '../src/components/ui/TimeSchedulePicker';
import {
  checkShopOpenStatus,
  isValidOpeningHoursTime,
} from '../src/lib/i18n-helper';
import { validateOpeningHoursInput } from '../src/lib/shop-setup-checklist';
import type { OpeningHours } from '../src/types/qlaok';

const repoRoot = process.cwd();
const readSource = (relPath: string) =>
  fs.readFileSync(path.join(repoRoot, relPath), 'utf8');

const LATE_NIGHT_HALF_HOURS = [
  '00:30',
  '01:00',
  '01:30',
  '02:00',
  '02:30',
  '03:00',
  '03:30',
  '04:00',
  '04:30',
];

test('Vikunja #26: TIME_OPTIONS_24H exposes all 48 half-hour slots including 00:30–04:30 plus 23:59', () => {
  assert.equal(HALF_HOUR_TIME_OPTIONS_24H.length, 48);
  assert.equal(HALF_HOUR_TIME_OPTIONS_24H[0], '00:00');
  assert.equal(HALF_HOUR_TIME_OPTIONS_24H[47], '23:30');
  assert.equal(TIME_OPTIONS_24H.length, 49);
  assert.equal(TIME_OPTIONS_24H[TIME_OPTIONS_24H.length - 1], '23:59');

  for (const slot of LATE_NIGHT_HALF_HOURS) {
    assert.equal(
      TIME_OPTIONS_24H.includes(slot),
      true,
      `TIME_OPTIONS_24H must include ${slot}`
    );
  }

  for (const slot of TIME_OPTIONS_24H) {
    assert.equal(
      isValidOpeningHoursTime(slot),
      true,
      `Option ${slot} must satisfy server 24h HH:mm format`
    );
  }
});

test('Vikunja #26: WeeklyOpeningHoursPicker renders 00:30–04:30 in open/close selects and supports overnight schedules without altering server semantics', () => {
  const schedule: OpeningHours = {
    mon: { open: '08:00', close: '22:00', closed: false },
    tue: { open: '08:00', close: '22:00', closed: false },
    wed: { open: '08:00', close: '22:00', closed: false },
    thu: { open: '08:00', close: '22:00', closed: false },
    fri: { open: '18:00', close: '02:30', closed: false },
    sat: { open: '19:00', close: '04:30', closed: false },
    sun: { open: '20:00', close: '00:30', closed: false },
  };

  const html = renderToStaticMarkup(
    React.createElement(WeeklyOpeningHoursPicker, {
      openingHours: schedule,
      onChange: () => {},
    })
  );

  // Extract Friday closing <select> markup and confirm 00:30–04:30 options and selected 02:30
  const friCloseMatch = html.match(
    /<select[^>]*data-testid="opening-hours-close-fri"[^>]*>([\s\S]*?)<\/select>/
  );
  assert.ok(friCloseMatch, 'Friday closing select must render');
  for (const slot of LATE_NIGHT_HALF_HOURS) {
    assert.match(
      friCloseMatch[1],
      new RegExp(`<option value="${slot}"`),
      `Friday closing select must offer ${slot}`
    );
  }
  assert.match(
    friCloseMatch[1],
    /<option value="02:30" selected="">02:30<\/option>/,
    'Selected overnight closing time 02:30 must be preserved'
  );

  // Overnight indicator renders only for overnight days
  assert.match(html, /data-testid="opening-hours-overnight-fri"/);
  assert.match(html, /data-testid="opening-hours-overnight-sat"/);
  assert.match(html, /data-testid="opening-hours-overnight-sun"/);
  assert.doesNotMatch(html, /data-testid="opening-hours-overnight-mon"/);

  // Server validation & open status semantics remain unchanged
  const validated = validateOpeningHoursInput(schedule);
  assert.equal(validated.valid, true);
  if (validated.valid) {
    assert.deepEqual(validated.openingHours?.fri, {
      open: '18:00',
      close: '02:30',
      closed: false,
    });
  }

  // Friday 23:30 VN (16:30 UTC) -> open; Saturday 02:30 VN (Friday 19:30 UTC) -> open via Friday tail;
  // Saturday 03:00 VN (Friday 20:00 UTC) -> closed
  assert.equal(
    checkShopOpenStatus(schedule, {
      now: new Date('2026-11-27T16:30:00.000Z'),
    }).isOpen,
    true
  );
  assert.equal(
    checkShopOpenStatus(schedule, {
      now: new Date('2026-11-27T19:30:00.000Z'),
    }).isOpen,
    true
  );
  assert.equal(
    checkShopOpenStatus(schedule, {
      now: new Date('2026-11-27T20:00:00.000Z'),
    }).isOpen,
    false
  );
});

test('Vikunja #26: TimeSelect24h still preserves legacy non-half-hour values when loaded from saved shops', () => {
  const html = renderToStaticMarkup(
    React.createElement(TimeSelect24h, {
      value: '22:15',
      label: 'Closes',
      testId: 'custom-time-select',
      onChange: () => {},
    })
  );
  assert.match(html, /<option value="22:15" selected="">22:15<\/option>/);
  assert.match(html, /<option value="02:30">02:30<\/option>/);
});

test('Vikunja #27: Opening hours grid adapts to container width via CSS container queries instead of viewport breakpoints', () => {
  const pickerHtml = renderToStaticMarkup(
    React.createElement(WeeklyOpeningHoursPicker, {
      openingHours: {
        mon: { open: '08:00', close: '22:00', closed: false },
        tue: { open: '08:00', close: '22:00', closed: false },
        wed: { open: '08:00', close: '22:00', closed: false },
        thu: { open: '08:00', close: '22:00', closed: false },
        fri: { open: '08:00', close: '22:00', closed: false },
        sat: { open: '08:00', close: '22:00', closed: false },
        sun: { open: '08:00', close: '22:00', closed: false },
      },
      onChange: () => {},
    })
  );

  // Must not rely on viewport lg:grid-cols-3 / sm:grid-cols-2 that squeeze inputs at 1280x900 with both sidebars open
  assert.doesNotMatch(pickerHtml, /lg:grid-cols-3/);
  assert.doesNotMatch(pickerHtml, /sm:grid-cols-2/);
  assert.match(pickerHtml, /opening-hours-container/);
  assert.match(pickerHtml, /opening-hours-grid/);
  assert.match(pickerHtml, /opening-hours-day-card/);
  assert.match(pickerHtml, /opening-hours-time-row/);
  assert.match(pickerHtml, /tabular-nums/);

  const cssSource = readSource('src/app/globals.css');
  assert.match(cssSource, /\.opening-hours-container\s*\{[\s\S]*container-type:\s*inline-size;/);
  assert.match(cssSource, /@container\s+opening-hours\s+\(min-width:\s*540px\)/);
  assert.match(cssSource, /@container\s+opening-hours\s+\(min-width:\s*820px\)/);
  assert.match(cssSource, /@container\s+opening-hours-day\s+\(max-width:\s*225px\)/);

  const settingsSource = readSource(
    'src/app/(dashboard)/dashboard/settings/page.tsx'
  );
  assert.match(
    settingsSource,
    /id="opening-hours-settings"\s+className="min-w-0/
  );
});
