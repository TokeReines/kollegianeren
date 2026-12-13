import {FieldValue, Timestamp} from 'firebase/firestore';
import {millis} from '../time';
import {Product, tracksStock} from './product';

// What kind of stock change a log entry records (kitchens/{kid}/stockLogs/{id}):
// restock: units received from a supplier; fix: a single manual correction; count: a physical stock-take.
export const STOCK_LOG_KINDS = ['restock', 'fix', 'count'] as const;
export type StockLogKind = typeof STOCK_LOG_KINDS[number];

export const STOCK_LOG_NOTE_MAX = 300;
export const STOCK_LOG_ITEMS_MAX = 150;

export interface StockLogItem {
  productId: string;
  productName: string;
  expected: number;
  actual: number;
  delta: number;
  unitPrice: number | null;
  unitCost: number | null;
}

export interface StockLog {
  id: string;
  kind: StockLogKind;
  at: Timestamp | null;
  by: string;
  byEmail: string | null;
  note: string;
  items: StockLogItem[];
  totalDeltaUnits: number;
  totalDiffCost: number;
  totalDiffSell: number;
}

export type NewStockLog = Omit<StockLog, 'id' | 'at'> & {at: FieldValue};

export interface StockSummary {
  totalDeltaUnits: number;
  totalDiffCost: number;
  totalDiffSell: number;
  changedCount: number;
}

export interface ProductDiscrepancySummary {
  productId: string;
  productName: string;
  netDeltaUnits: number;
  netDiffCost: number;
  netDiffSell: number;
  adjustments: number;
  lastAt: Timestamp | null;
}

// One chronological point on the discrepancy-over-time chart (count or fix event, never restock).
export interface DiscrepancyPoint {
  logId: string;
  at: Timestamp | null;
  kind: 'count' | 'fix';
  note: string;
  deltaUnits: number;
  diffCost: number;
  diffSell: number;
  cumDeltaUnits: number;
  cumDiffCost: number;
  cumDiffSell: number;
}

// One row in the physical count draft before it is committed.
export interface CountDraftRow {
  productId: string;
  productName: string;
  expected: number;
  actual: number | null;
  delta: number | null;
  diffCost: number | null;
  diffSell: number | null;
  unitPrice: number | null;
  unitCost: number | null;
  crates: number | null;
  packSize: number;
  loose: number | null;
}

export interface StockLogCsvHeaders {
  date: string;
  time: string;
  kind: string;
  by: string;
  product: string;
  expected: string;
  actual: string;
  delta: string;
  diffCost: string;
  diffSell: string;
  note: string;
  kinds?: Partial<Record<StockLogKind, string>>;
}

const DEFAULT_CSV_HEADERS: StockLogCsvHeaders = {
  date: 'Dato',
  time: 'Tid',
  kind: 'Type',
  by: 'Af',
  product: 'Vare',
  expected: 'Forventet',
  actual: 'Talt',
  delta: 'Afvigelse',
  diffCost: 'Indkøb (kr.)',
  diffSell: 'Salg (kr.)',
  note: 'Note',
};

// Rounds kroner to the øre, symmetrically for gains and losses, avoiding -0.
function round(n: number): number {
  const r = Math.round((n + Math.sign(n) * 1e-9) * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

function finiteOrNull(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

// One item from a product snapshot and its expected/actual unit counts.
export function singleStockLogItem(
  product: Pick<Product, 'id' | 'name' | 'price' | 'retailPrice'>,
  expected: number,
  actual: number,
): StockLogItem {
  return {
    productId: product.id,
    productName: product.name,
    expected,
    actual,
    delta: actual - expected,
    unitPrice: finiteOrNull(product.price),
    unitCost: finiteOrNull(product.retailPrice),
  };
}

// Builds count items from entered physical counts on tracked products.
// Products without a valid whole-number count are skipped; unchanged products are skipped unless includeUnchanged is true.
export function buildCountItems(
  products: Product[],
  counts: Record<string, number | null | undefined>,
  includeUnchanged = false,
): StockLogItem[] {
  const items: StockLogItem[] = [];
  for (const p of products) {
    if (!tracksStock(p)) {
      continue;
    }
    const raw = counts[p.id];
    if (raw == null || !Number.isInteger(raw) || raw < 0) {
      continue;
    }
    const item = singleStockLogItem(p, p.stock, raw);
    if (!includeUnchanged && item.delta === 0) {
      continue;
    }
    items.push(item);
  }
  return items;
}

// Builds restock items for tracked products with a positive whole-number addition.
export function buildRestockItems(
  products: Product[],
  additions: Record<string, number | null | undefined>,
): StockLogItem[] {
  const items: StockLogItem[] = [];
  for (const p of products) {
    if (!tracksStock(p)) {
      continue;
    }
    const add = additions[p.id];
    if (add == null || !Number.isInteger(add) || add <= 0) {
      continue;
    }
    items.push(singleStockLogItem(p, p.stock, p.stock + add));
  }
  return items;
}

// Totals across a set of stock log items: unit delta, cost-value diff, sell-value diff, and changed products.
// Falls back to unitPrice when unitCost is missing, so cost impact stays populated for products without retailPrice.
export function summarizeStockItems(items: StockLogItem[]): StockSummary {
  let totalDeltaUnits = 0;
  let totalDiffCost = 0;
  let totalDiffSell = 0;
  let changedCount = 0;
  for (const item of items) {
    totalDeltaUnits += item.delta;
    const costEach = item.unitCost ?? item.unitPrice ?? 0;
    const sellEach = item.unitPrice ?? 0;
    totalDiffCost += item.delta * costEach;
    totalDiffSell += item.delta * sellEach;
    if (item.delta !== 0) {
      changedCount++;
    }
  }
  return {
    totalDeltaUnits,
    totalDiffCost: round(totalDiffCost),
    totalDiffSell: round(totalDiffSell),
    changedCount,
  };
}

// Rolls up net discrepancies per product across count and fix logs (restocks are excluded).
// Sorted worst loss first (lowest netDiffCost, then lowest netDeltaUnits, then Danish name order).
export function aggregateDiscrepancies(logs: StockLog[]): ProductDiscrepancySummary[] {
  const byProduct = new Map<string, ProductDiscrepancySummary>();
  for (const log of logs) {
    if (log.kind === 'restock') {
      continue;
    }
    const logMs = millis(log.at);
    for (const item of log.items) {
      if (item.delta === 0) {
        continue;
      }
      const costEach = item.unitCost ?? item.unitPrice ?? 0;
      const sellEach = item.unitPrice ?? 0;
      const existing = byProduct.get(item.productId);
      if (!existing) {
        byProduct.set(item.productId, {
          productId: item.productId,
          productName: item.productName,
          netDeltaUnits: item.delta,
          netDiffCost: item.delta * costEach,
          netDiffSell: item.delta * sellEach,
          adjustments: 1,
          lastAt: log.at,
        });
      } else {
        existing.netDeltaUnits += item.delta;
        existing.netDiffCost += item.delta * costEach;
        existing.netDiffSell += item.delta * sellEach;
        existing.adjustments++;
        if (logMs > millis(existing.lastAt)) {
          existing.lastAt = log.at;
          existing.productName = item.productName;
        }
      }
    }
  }
  return [...byProduct.values()]
    .map(row => ({
      ...row,
      netDiffCost: round(row.netDiffCost),
      netDiffSell: round(row.netDiffSell),
    }))
    .sort((a, b) => a.netDiffCost - b.netDiffCost
      || a.netDeltaUnits - b.netDeltaUnits
      || a.productName.localeCompare(b.productName, 'da'));
}

// Chronological discrepancy series (oldest to newest) across count and fix logs (excluding restocks),
// with both per-event and running cumulative unit/cost/sell diffs. When productId is given, includes
// only logs that touched that product and sums only its items.
export function buildDiscrepancyTimeline(logs: StockLog[], productId?: string | null): DiscrepancyPoint[] {
  const filterId = productId || null;
  const relevant = logs
    .filter((log): log is StockLog & {kind: 'count' | 'fix'} => log.kind === 'count' || log.kind === 'fix')
    .sort((a, b) => millis(a.at) - millis(b.at) || a.id.localeCompare(b.id));

  const points: DiscrepancyPoint[] = [];
  let cumDeltaUnits = 0;
  let cumDiffCost = 0;
  let cumDiffSell = 0;

  for (const log of relevant) {
    let deltaUnits: number;
    let diffCost: number;
    let diffSell: number;

    if (filterId) {
      const matched = log.items.filter(item => item.productId === filterId);
      if (matched.length === 0) {
        continue;
      }
      const s = summarizeStockItems(matched);
      deltaUnits = s.totalDeltaUnits;
      diffCost = s.totalDiffCost;
      diffSell = s.totalDiffSell;
    } else if (log.items.length > 0) {
      const s = summarizeStockItems(log.items);
      deltaUnits = s.totalDeltaUnits;
      diffCost = s.totalDiffCost;
      diffSell = s.totalDiffSell;
    } else {
      deltaUnits = log.totalDeltaUnits;
      diffCost = log.totalDiffCost;
      diffSell = log.totalDiffSell;
    }

    const normUnits = Object.is(deltaUnits, -0) ? 0 : deltaUnits;
    const normCost = round(diffCost);
    const normSell = round(diffSell);

    cumDeltaUnits += normUnits;
    cumDiffCost = round(cumDiffCost + normCost);
    cumDiffSell = round(cumDiffSell + normSell);

    points.push({
      logId: log.id,
      at: log.at,
      kind: log.kind,
      note: log.note,
      deltaUnits: normUnits,
      diffCost: normCost,
      diffSell: normSell,
      cumDeltaUnits: Object.is(cumDeltaUnits, -0) ? 0 : cumDeltaUnits,
      cumDiffCost,
      cumDiffSell,
    });
  }

  return points;
}

// Fast crate/tray + loose unit count helper. Null when nothing is entered or any input is invalid.
export function parsePackMath(
  crates: number | null | undefined,
  packSize: number,
  loose: number | null | undefined,
): number | null {
  if (crates == null && loose == null) {
    return null;
  }
  if (!Number.isInteger(packSize) || packSize < 1) {
    return null;
  }
  const c = crates ?? 0;
  const l = loose ?? 0;
  if (!Number.isInteger(c) || c < 0 || !Number.isInteger(l) || l < 0) {
    return null;
  }
  return c * packSize + l;
}

// CSV in the format Danish Excel opens directly: UTF-8 BOM, semicolons, decimal commas, CRLF.
export function stockLogCsv(logs: StockLog[], headers?: Partial<StockLogCsvHeaders>): string {
  const h: StockLogCsvHeaders = {...DEFAULT_CSV_HEADERS, ...headers};
  const escape = (v: string | number | null | undefined): string => {
    if (v === null || v === undefined) {
      return '';
    }
    const s = typeof v === 'number' ? String(v).replace('.', ',') : v;
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const krCell = (n: number): string => round(n).toFixed(2).replace('.', ',');
  const pad = (n: number): string => String(n).padStart(2, '0');
  const headerRow = [h.date, h.time, h.kind, h.by, h.product, h.expected, h.actual, h.delta, h.diffCost, h.diffSell, h.note];
  const rows: (string | number)[][] = [];
  for (const log of logs) {
    const d = log.at?.toDate() ?? null;
    const date = d ? `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}` : '';
    const time = d ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : '';
    const kind = h.kinds?.[log.kind] ?? log.kind;
    const by = log.byEmail ?? log.by;
    for (const item of log.items) {
      const costDiff = item.delta * (item.unitCost ?? item.unitPrice ?? 0);
      const sellDiff = item.delta * (item.unitPrice ?? 0);
      rows.push([
        date, time, kind, by, item.productName, item.expected, item.actual, item.delta,
        krCell(costDiff), krCell(sellDiff), log.note,
      ]);
    }
  }
  return '\uFEFF' + [headerRow, ...rows].map(row => row.map(escape).join(';')).join('\r\n') + '\r\n';
}
