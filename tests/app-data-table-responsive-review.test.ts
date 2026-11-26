import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  AppDataTablePagination,
  computeAppDataTablePaginationMeta,
} from '@/components/ui/AppDataTable';

const ROOT = process.cwd();

test('computeAppDataTablePaginationMeta calculates range, total pages, and edge states accurately', () => {
  const firstPage = computeAppDataTablePaginationMeta({
    currentPage: 1,
    rowsPerPage: 10,
    rowCount: 25,
    rangeSeparatorText: 'trên',
  });
  assert.equal(firstPage.rangeStart, 1);
  assert.equal(firstPage.rangeEnd, 10);
  assert.equal(firstPage.totalPages, 3);
  assert.equal(firstPage.rangeText, '1-10 trên 25');
  assert.equal(firstPage.isFirstPage, true);
  assert.equal(firstPage.isLastPage, false);

  const lastPage = computeAppDataTablePaginationMeta({
    currentPage: 3,
    rowsPerPage: 10,
    rowCount: 25,
    rangeSeparatorText: 'of',
  });
  assert.equal(lastPage.rangeStart, 21);
  assert.equal(lastPage.rangeEnd, 25);
  assert.equal(lastPage.rangeText, '21-25 of 25');
  assert.equal(lastPage.isFirstPage, false);
  assert.equal(lastPage.isLastPage, true);

  const clamped = computeAppDataTablePaginationMeta({
    currentPage: 99,
    rowsPerPage: 10,
    rowCount: 12,
    rangeSeparatorText: 'of',
  });
  assert.equal(clamped.safePage, 2);
  assert.equal(clamped.rangeText, '11-12 of 12');

  const empty = computeAppDataTablePaginationMeta({
    currentPage: 1,
    rowsPerPage: 10,
    rowCount: 0,
    rangeSeparatorText: 'of',
  });
  assert.equal(empty.rangeText, '0-0 of 0');
  assert.equal(empty.isFirstPage, true);
  assert.equal(empty.isLastPage, true);
});

test('AppDataTablePagination always renders rows-per-page label, select, record range, and nav buttons', () => {
  const html = renderToStaticMarkup(
    React.createElement(AppDataTablePagination, {
      rowsPerPage: 10,
      rowCount: 25,
      currentPage: 2,
      paginationRowsPerPageOptions: [10, 20, 50],
      paginationComponentOptions: {
        rowsPerPageText: 'Số dòng mỗi trang:',
        rangeSeparatorText: 'trên',
      },
      localization: {
        navigationAriaLabel: 'Phân trang bảng',
        firstPageAriaLabel: 'Trang đầu',
        previousPageAriaLabel: 'Trang trước',
        nextPageAriaLabel: 'Trang sau',
        lastPageAriaLabel: 'Trang cuối',
      },
      onChangePage: () => {},
      onChangeRowsPerPage: () => {},
    })
  );

  assert.match(html, /data-testid="table-pagination-rows-label"[^>]*>Số dòng mỗi trang:/);
  assert.match(html, /data-testid="table-pagination-rows-select"/);
  assert.match(html, /data-testid="table-pagination-range"[^>]*>11-20 trên 25</);
  assert.match(html, /data-testid="pagination-first-page"/);
  assert.match(html, /data-testid="pagination-previous-page"/);
  assert.match(html, /data-testid="pagination-next-page"/);
  assert.match(html, /data-testid="pagination-last-page"/);
  assert.match(html, /<option value="10" selected=""/);
  assert.match(html, /<option value="20"/);
  assert.match(html, /<option value="50"/);
});

test('AppDataTable pins empty and loading states inside the visible scroll viewport and wires responsive pagination', () => {
  const tableSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/ui/AppDataTable.tsx'),
    'utf8'
  );
  const cssSrc = fs.readFileSync(
    path.join(ROOT, 'src/app/globals.css'),
    'utf8'
  );

  assert.match(tableSrc, /className="app-data-table /);
  assert.match(tableSrc, /paginationComponent=\{paginationComponent \?\? AppDataTablePagination\}/);
  assert.match(tableSrc, /justifyContent:\s*'flex-start'/);

  assert.match(cssSrc, /\.app-data-table\s*\{[\s\S]*container-type:\s*inline-size/);
  assert.match(cssSrc, /\.app-data-table \.rdt_noData > \[role='cell'\]\s*\{[\s\S]*position:\s*sticky[\s\S]*inset-inline-start:\s*0[\s\S]*min\(100%, 100cqi\)/);
  assert.match(cssSrc, /\.app-data-table \.rdt_bodyOverlayEmpty > \*\s*\{[\s\S]*position:\s*sticky[\s\S]*inset-inline-start:\s*0[\s\S]*min\(100%, 100cqi\)/);
  assert.match(cssSrc, /@container app-data-table \(max-width: 599px\)/);
});

test('Super Admin owners, orders, and billing empty states expose clear-filter and refresh actions inside AppDataTable', () => {
  const adminSrc = fs.readFileSync(
    path.join(ROOT, 'src/app/(admin)/admin/page.tsx'),
    'utf8'
  );
  const billingSrc = fs.readFileSync(
    path.join(ROOT, 'src/app/(dashboard)/dashboard/billing/page.tsx'),
    'utf8'
  );

  for (const testId of [
    'admin-owners-empty-state',
    'admin-owners-clear-filters',
    'admin-owners-refresh',
    'admin-orders-empty-state',
    'admin-orders-clear-filters',
    'admin-orders-refresh',
    'admin-billing-empty-state',
    'admin-billing-clear-filters',
    'admin-billing-refresh',
  ]) {
    assert.ok(
      adminSrc.includes(`data-testid="${testId}"`),
      `Expected Super Admin empty state to include data-testid="${testId}"`
    );
  }

  // Owner billing continues using shared AppDataTable with its empty/loading states intact.
  assert.ok(billingSrc.includes('data-testid="billing-empty-state"'));
  assert.ok(billingSrc.includes('data-testid="billing-loading-state"'));
});
