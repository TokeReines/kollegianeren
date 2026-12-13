import {DatePipe} from '@angular/common';
import {Component, computed, effect, inject, signal} from '@angular/core';
import {toSignal} from '@angular/core/rxjs-interop';
import {RouterLink} from '@angular/router';
import {MatButtonModule} from '@angular/material/button';
import {MatButtonToggleModule} from '@angular/material/button-toggle';
import {MatCardModule} from '@angular/material/card';
import {MatExpansionModule} from '@angular/material/expansion';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatIconModule} from '@angular/material/icon';
import {MatInputModule} from '@angular/material/input';
import {MatSelectModule} from '@angular/material/select';
import {MatTabsModule} from '@angular/material/tabs';
import {MatTooltipModule} from '@angular/material/tooltip';
import {kr} from '../../format';
import {Product, byName, isLowStock, tracksStock} from '../../interfaces/product';
import {
  DiscrepancyPoint, STOCK_LOG_ITEMS_MAX, STOCK_LOG_NOTE_MAX, StockLog, StockLogCsvHeaders,
  StockLogItem, StockLogKind, aggregateDiscrepancies, buildCountItems, buildDiscrepancyTimeline,
  buildRestockItems, parsePackMath, stockLogCsv, summarizeStockItems,
} from '../../interfaces/stock-log';
import {AuthService} from '../../services/auth.service';
import {download} from '../../services/export.service';
import {Notify} from '../../services/notify.service';
import {ProductService} from '../../services/product.service';
import {StockLogService} from '../../services/stock-log.service';
import {TranslateService} from '../../services/translate.service';
import {millis} from '../../time';
import {TranslatePipe} from '../../translate.pipe';
import {Confirm} from '../confirm-dialog/confirm-dialog.component';
import {ProductPictureComponent} from '../shared/product-picture.component';

type TrackedProduct = Product & {stock: number};
type LogKindFilter = 'all' | StockLogKind;
type ChartMetric = 'kr' | 'units';

interface PackDraft {
  cratesRaw: string;
  packSize: number;
  looseRaw: string;
}

interface InventoryDraft {
  countRaw: Record<string, string>;
  packDrafts: Record<string, PackDraft>;
  countNote: string;
  restockRaw: Record<string, string>;
  restockNote: string;
}

interface CountRowView {
  product: TrackedProduct;
  raw: string;
  actual: number | null;
  invalid: boolean;
  delta: number | null;
  diffCost: number;
  packOpen: boolean;
  pack: PackDraft;
  packTotal: number | null;
  lowStock: boolean;
}

interface RestockRowView {
  product: TrackedProduct;
  raw: string;
  add: number | null;
  invalid: boolean;
  nextStock: number | null;
  lowStock: boolean;
}

interface TimelineBarPoint {
  id: string;
  cx: number;
  barX: number;
  barY: number;
  barW: number;
  barH: number;
  eventVal: number;
  cumY: number;
  cumVal: number;
  tooltip: string;
  xLabel: string;
  showLabel: boolean;
}

interface TimelineChartView {
  points: TimelineBarPoint[];
  polyline: string;
  zeroY: number;
  yMaxLabel: string;
  yMinLabel: string;
  showMaxLabel: boolean;
  showMinLabel: boolean;
}

const DEFAULT_PACK_SIZE = 24;
const PACK_SIZES = [30, 24, 18, 12, 6] as const;
const COUNT_QUICK_ADDS = [30, 24, 18, 12] as const;
const RESTOCK_QUICK_ADDS = [30, 24, 12] as const;
const LOG_KIND_FILTERS: readonly LogKindFilter[] = ['all', 'count', 'restock', 'fix'];
const DRAFT_PREFIX = 'kollegianeren:inventory-draft:';

// SVG viewBox geometry for the discrepancies-over-time chart.
const SVG_LEFT = 56;
const SVG_RIGHT = 584;
const SVG_TOP = 16;
const SVG_BOTTOM = 178;

function cleanZero(n: number): number {
  return Object.is(n, -0) ? 0 : n;
}

// Parses a non-negative integer input string. Empty returns {value: null, invalid: false}.
function parseWhole(raw: string | undefined): {value: number | null; invalid: boolean} {
  const s = (raw ?? '').trim();
  if (!s) {
    return {value: null, invalid: false};
  }
  if (!/^\d+$/.test(s)) {
    return {value: null, invalid: true};
  }
  const n = Number(s);
  return Number.isSafeInteger(n) ? {value: n, invalid: false} : {value: null, invalid: true};
}

function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function shortDate(ms: number): string {
  return ms ? new Intl.DateTimeFormat('da-DK', {day: 'numeric', month: 'short'}).format(new Date(ms)) : '';
}

function fullDate(ms: number): string {
  return ms ? new Intl.DateTimeFormat('da-DK', {day: 'numeric', month: 'short', year: 'numeric'}).format(new Date(ms)) : '';
}

function isStringRecord(v: unknown): v is Record<string, string> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
    && Object.values(v).every(item => typeof item === 'string');
}

function parsePackDrafts(v: unknown): Record<string, PackDraft> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) {
    return {};
  }
  const out: Record<string, PackDraft> = {};
  for (const [key, item] of Object.entries(v)) {
    if (typeof item === 'object' && item !== null && !Array.isArray(item)) {
      const rec = item as Record<string, unknown>;
      if (typeof rec['cratesRaw'] === 'string'
        && typeof rec['packSize'] === 'number'
        && Number.isInteger(rec['packSize'])
        && rec['packSize'] >= 1
        && typeof rec['looseRaw'] === 'string') {
        out[key] = {cratesRaw: rec['cratesRaw'], packSize: rec['packSize'], looseRaw: rec['looseRaw']};
      }
    }
  }
  return out;
}

function readDraft(kitchenId: string): InventoryDraft | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_PREFIX + kitchenId);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    const rec = parsed as Record<string, unknown>;
    return {
      countRaw: isStringRecord(rec['countRaw']) ? rec['countRaw'] : {},
      packDrafts: parsePackDrafts(rec['packDrafts']),
      countNote: typeof rec['countNote'] === 'string' ? rec['countNote'] : '',
      restockRaw: isStringRecord(rec['restockRaw']) ? rec['restockRaw'] : {},
      restockNote: typeof rec['restockNote'] === 'string' ? rec['restockNote'] : '',
    };
  } catch {
    return null;
  }
}

function writeDraft(kitchenId: string, draft: InventoryDraft | null): void {
  try {
    const key = DRAFT_PREFIX + kitchenId;
    if (!draft) {
      sessionStorage.removeItem(key);
    } else {
      sessionStorage.setItem(key, JSON.stringify(draft));
    }
  } catch {
    // Storage unavailable (private mode or quota): draft still lives in memory.
  }
}

@Component({
  selector: 'app-inventory',
  imports: [
    DatePipe, RouterLink, MatButtonModule, MatButtonToggleModule, MatCardModule, MatExpansionModule,
    MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, MatTabsModule, MatTooltipModule,
    ProductPictureComponent, TranslatePipe,
  ],
  templateUrl: './inventory.component.html',
  styleUrl: './inventory.component.scss',
})
export class InventoryComponent {
  private readonly auth = inject(AuthService);
  private readonly productService = inject(ProductService);
  private readonly stockLogService = inject(StockLogService);
  private readonly confirm = inject(Confirm);
  private readonly notify = inject(Notify);
  private readonly i18n = inject(TranslateService);

  protected readonly noteMax = STOCK_LOG_NOTE_MAX;
  protected readonly itemsMax = STOCK_LOG_ITEMS_MAX;
  protected readonly packSizes = PACK_SIZES;
  protected readonly countQuickAdds = COUNT_QUICK_ADDS;
  protected readonly restockQuickAdds = RESTOCK_QUICK_ADDS;
  protected readonly logKindFilters = LOG_KIND_FILTERS;
  protected readonly millis = millis;

  private readonly kitchenId = computed(() => this.auth.membership()?.kitchenId ?? null);
  private loadedKitchenId: string | null = null;

  private readonly products = toSignal(this.productService.list(), {initialValue: []});
  protected readonly logs = toSignal(this.stockLogService.list(50), {initialValue: []});
  protected readonly trackedProducts = computed<TrackedProduct[]>(() =>
    this.products().filter(tracksStock).sort((a, b) => Number(b.active) - Number(a.active) || byName(a, b)));

  protected readonly activeTab = signal(0);

  // ---- Tab 1: Physical count ----
  protected readonly countRaw = signal<Record<string, string>>({});
  protected readonly packOpen = signal<Record<string, boolean>>({});
  protected readonly packDrafts = signal<Record<string, PackDraft>>({});
  protected readonly countNote = signal('');
  protected readonly savingCount = signal(false);

  private readonly countParsed = computed(() => {
    const raw = this.countRaw();
    const counts: Record<string, number | null> = {};
    const invalid: Record<string, boolean> = {};
    for (const p of this.trackedProducts()) {
      const parsed = parseWhole(raw[p.id]);
      counts[p.id] = parsed.value;
      invalid[p.id] = parsed.invalid;
    }
    return {counts, invalid};
  });

  protected readonly countRows = computed<CountRowView[]>(() => {
    const rawMap = this.countRaw();
    const openMap = this.packOpen();
    const packMap = this.packDrafts();
    const {counts, invalid} = this.countParsed();
    return this.trackedProducts().map(product => {
      const actual = counts[product.id] ?? null;
      const delta = actual === null ? null : actual - product.stock;
      const costEach = product.retailPrice ?? product.price ?? 0;
      const pack = packMap[product.id] ?? {cratesRaw: '', packSize: DEFAULT_PACK_SIZE, looseRaw: ''};
      const crates = parseWhole(pack.cratesRaw);
      const loose = parseWhole(pack.looseRaw);
      const packInvalid = crates.invalid || loose.invalid;
      const packTotal = packInvalid ? null : parsePackMath(crates.value, pack.packSize, loose.value);
      return {
        product,
        raw: rawMap[product.id] ?? '',
        actual,
        invalid: (invalid[product.id] ?? false) || packInvalid,
        delta,
        diffCost: delta === null ? 0 : cleanZero(delta * costEach),
        packOpen: !!openMap[product.id],
        pack,
        packTotal,
        lowStock: isLowStock(product),
      };
    });
  });

  protected readonly hasInvalidCount = computed(() =>
    this.countRows().some(row => row.invalid));

  protected readonly hasAnyCountDraft = computed(() =>
    Object.values(this.countRaw()).some(v => v.trim().length > 0)
    || Object.values(this.packDrafts()).some(d => d.cratesRaw.trim().length > 0 || d.looseRaw.trim().length > 0)
    || this.countNote().trim().length > 0);

  // Always record every counted product (including 0-delta items) so the monthly snapshot is complete.
  protected readonly countItemsToSave = computed(() =>
    buildCountItems(this.trackedProducts(), this.countParsed().counts, true));

  protected readonly countSummary = computed(() =>
    summarizeStockItems(this.countItemsToSave()));

  protected readonly countTooMany = computed(() =>
    this.countItemsToSave().length > this.itemsMax);

  protected readonly canSaveCount = computed(() =>
    !this.savingCount()
    && !this.hasInvalidCount()
    && this.countItemsToSave().length > 0
    && !this.countTooMany());

  protected readonly countedShortLabel = computed(() => {
    this.i18n.dictionary();
    return this.i18n.t('INVENTORY_COUNTED_SHORT').replace('{count}', String(this.countItemsToSave().length));
  });

  // ---- Tab 2: Restock ----
  protected readonly restockRaw = signal<Record<string, string>>({});
  protected readonly restockNote = signal('');
  protected readonly savingRestock = signal(false);

  private readonly restockParsed = computed(() => {
    const raw = this.restockRaw();
    const additions: Record<string, number | null> = {};
    const invalid: Record<string, boolean> = {};
    for (const p of this.trackedProducts()) {
      const parsed = parseWhole(raw[p.id]);
      additions[p.id] = parsed.value;
      invalid[p.id] = parsed.invalid;
    }
    return {additions, invalid};
  });

  protected readonly hasInvalidRestock = computed(() =>
    Object.values(this.restockParsed().invalid).some(Boolean));

  protected readonly hasAnyRestockDraft = computed(() =>
    Object.values(this.restockRaw()).some(v => v.trim().length > 0) || this.restockNote().trim().length > 0);

  protected readonly restockRows = computed<RestockRowView[]>(() => {
    const rawMap = this.restockRaw();
    const {additions, invalid} = this.restockParsed();
    return this.trackedProducts().map(product => {
      const add = additions[product.id] ?? null;
      return {
        product,
        raw: rawMap[product.id] ?? '',
        add,
        invalid: invalid[product.id] ?? false,
        nextStock: add !== null && add > 0 ? product.stock + add : null,
        lowStock: isLowStock(product),
      };
    });
  });

  protected readonly restockItems = computed(() =>
    buildRestockItems(this.trackedProducts(), this.restockParsed().additions));

  protected readonly restockSummary = computed(() =>
    summarizeStockItems(this.restockItems()));

  protected readonly restockTooMany = computed(() =>
    this.restockItems().length > this.itemsMax);

  protected readonly canSaveRestock = computed(() =>
    !this.savingRestock()
    && !this.hasInvalidRestock()
    && this.restockItems().length > 0
    && !this.restockTooMany());

  protected readonly restockCtaLabel = computed(() => {
    this.i18n.dictionary();
    const units = this.restockSummary().totalDeltaUnits;
    return units > 0
      ? this.i18n.t('INVENTORY_ADD_UNITS_TO_STOCK').replace('{units}', String(units))
      : this.i18n.t('INVENTORY_ADD_TO_STOCK');
  });

  // ---- Tab 3: Discrepancies & log ----
  protected readonly logKindFilter = signal<LogKindFilter>('all');
  protected readonly chartMetric = signal<ChartMetric>('kr');
  protected readonly selectedProductId = signal<string | null>(null);

  protected readonly discrepancies = computed(() =>
    aggregateDiscrepancies(this.logs()).filter(d => d.netDeltaUnits !== 0));

  protected readonly activeProductId = computed(() => {
    const id = this.selectedProductId();
    return id && this.discrepancies().some(d => d.productId === id) ? id : null;
  });

  protected readonly discrepancyTotals = computed(() => {
    let units = 0;
    let cost = 0;
    let sell = 0;
    for (const d of this.discrepancies()) {
      units += d.netDeltaUnits;
      cost += d.netDiffCost;
      sell += d.netDiffSell;
    }
    return {units: cleanZero(units), cost: cleanZero(cost), sell: cleanZero(sell)};
  });

  protected readonly maxProductDiscrepancy = computed(() => {
    const metric = this.chartMetric();
    let max = 0;
    for (const d of this.discrepancies()) {
      const v = Math.abs(metric === 'kr' ? d.netDiffCost : d.netDeltaUnits);
      if (v > max) {
        max = v;
      }
    }
    return max || 1;
  });

  protected readonly timelinePoints = computed<DiscrepancyPoint[]>(() =>
    buildDiscrepancyTimeline(this.logs(), this.activeProductId()));

  protected readonly timelineChart = computed<TimelineChartView>(() => {
    const pts = this.timelinePoints();
    const metric = this.chartMetric();
    this.i18n.dictionary();
    const plotW = SVG_RIGHT - SVG_LEFT;
    const plotH = SVG_BOTTOM - SVG_TOP;
    if (!pts.length) {
      return {
        points: [], polyline: '', zeroY: SVG_TOP + plotH / 2,
        yMaxLabel: '', yMinLabel: '', showMaxLabel: false, showMinLabel: false,
      };
    }

    const vals: number[] = [0];
    for (const p of pts) {
      vals.push(metric === 'kr' ? p.diffCost : p.deltaUnits);
      vals.push(metric === 'kr' ? p.cumDiffCost : p.cumDeltaUnits);
    }
    let rawMax = Math.max(...vals);
    let rawMin = Math.min(...vals);
    if (rawMax === 0 && rawMin === 0) {
      rawMax = 1;
      rawMin = -1;
    }
    const span = rawMax - rawMin || 1;
    const yMax = rawMax > 0 ? rawMax + span * 0.12 : 0;
    const yMin = rawMin < 0 ? rawMin - span * 0.12 : 0;
    const yRange = yMax - yMin || 1;
    const toY = (v: number) => SVG_TOP + ((yMax - v) / yRange) * plotH;
    const zeroY = toY(0);

    const slotW = plotW / pts.length;
    const barW = Math.min(28, Math.max(6, slotW * 0.44));
    const labelStep = Math.max(1, Math.ceil(pts.length / 5));
    const unitSuffix = this.i18n.t('PIECES');
    const cumWord = this.i18n.t('INVENTORY_CUMULATIVE_SHORT');
    const justNow = this.i18n.t('INVENTORY_JUST_NOW');
    const fmt = (v: number) => metric === 'kr' ? this.signedKr(v) : `${this.signedUnits(v)} ${unitSuffix}`;

    const barPoints: TimelineBarPoint[] = pts.map((p, i) => {
      const eventVal = cleanZero(metric === 'kr' ? p.diffCost : p.deltaUnits);
      const cumVal = cleanZero(metric === 'kr' ? p.cumDiffCost : p.cumDeltaUnits);
      const cx = SVG_LEFT + (i + 0.5) * slotW;
      const evY = toY(eventVal);
      const barY = Math.min(zeroY, evY);
      const barH = eventVal === 0 ? 2 : Math.max(2, Math.abs(evY - zeroY));
      const cumY = toY(cumVal);
      const ms = millis(p.at);
      const dateStr = ms ? fullDate(ms) : justNow;
      const notePart = p.note ? `, ${p.note}` : '';
      return {
        id: p.logId,
        cx,
        barX: cx - barW / 2,
        barY: eventVal === 0 ? zeroY - 1 : barY,
        barW,
        barH,
        eventVal,
        cumY,
        cumVal,
        tooltip: `${dateStr}: ${fmt(eventVal)} (${cumWord}: ${fmt(cumVal)})${notePart}`,
        xLabel: ms ? shortDate(ms) : justNow,
        showLabel: i === 0 || i === pts.length - 1 || i % labelStep === 0,
      };
    });

    const polyline = barPoints.map(p => `${p.cx.toFixed(1)},${p.cumY.toFixed(1)}`).join(' ');
    const axisFmt = (v: number) => metric === 'kr' ? `${Math.round(v)} kr.` : `${Math.round(v)}`;
    return {
      points: barPoints,
      polyline,
      zeroY,
      yMaxLabel: axisFmt(rawMax),
      yMinLabel: axisFmt(rawMin),
      showMaxLabel: rawMax > 0 && zeroY - SVG_TOP > 24,
      showMinLabel: rawMin < 0 && SVG_BOTTOM - zeroY > 24,
    };
  });

  protected readonly filteredLogs = computed(() => {
    const kind = this.logKindFilter();
    const all = this.logs();
    return kind === 'all' ? all : all.filter(l => l.kind === kind);
  });

  constructor() {
    effect(() => {
      const kid = this.kitchenId();
      if (!kid || kid === this.loadedKitchenId) {
        return;
      }
      this.loadedKitchenId = kid;
      const saved = readDraft(kid);
      if (saved) {
        this.countRaw.set(saved.countRaw);
        this.packDrafts.set(saved.packDrafts);
        this.countNote.set(saved.countNote);
        this.restockRaw.set(saved.restockRaw);
        this.restockNote.set(saved.restockNote);
        const openPacks: Record<string, boolean> = {};
        for (const [id, d] of Object.entries(saved.packDrafts)) {
          if (d.cratesRaw.trim() || d.looseRaw.trim()) {
            openPacks[id] = true;
          }
        }
        this.packOpen.set(openPacks);
      }
    });

    effect(() => {
      const kid = this.kitchenId();
      const countRaw = this.countRaw();
      const packDrafts = this.packDrafts();
      const countNote = this.countNote();
      const restockRaw = this.restockRaw();
      const restockNote = this.restockNote();
      if (!kid || kid !== this.loadedKitchenId) {
        return;
      }
      const hasAny = this.hasAnyCountDraft() || this.hasAnyRestockDraft();
      writeDraft(kid, hasAny ? {countRaw, packDrafts, countNote, restockRaw, restockNote} : null);
    });
  }

  // ---- Formatting helpers ----
  protected signedUnits(n: number): string {
    const v = cleanZero(n);
    return v > 0 ? `+${v}` : String(v);
  }

  protected signedKr(amount: number): string {
    const v = cleanZero(amount);
    return v > 0 ? `+${kr(v)}` : kr(v);
  }

  protected itemCostDiff(item: StockLogItem): number {
    return cleanZero(item.delta * (item.unitCost ?? item.unitPrice ?? 0));
  }

  protected productsCountLabel(n: number): string {
    return `${n} ${this.i18n.t(n === 1 ? 'INVENTORY_PRODUCT_UNIT' : 'INVENTORY_PRODUCTS_UNIT')}`;
  }

  protected entriesCountLabel(n: number): string {
    return `${n} ${this.i18n.t(n === 1 ? 'INVENTORY_ENTRY_COUNT' : 'INVENTORY_ENTRIES_COUNT')}`;
  }

  protected kindLabel(kind: StockLogKind): string {
    return this.i18n.t(`INVENTORY_KIND_${kind}`);
  }

  protected filterKindLabel(filter: LogKindFilter): string {
    return filter === 'all' ? this.i18n.t('INVENTORY_FILTER_KIND_ALL') : this.kindLabel(filter);
  }

  protected tooManyItemsText(): string {
    return this.i18n.t('INVENTORY_TOO_MANY_ITEMS').replace('{max}', String(this.itemsMax));
  }

  protected productBarWidth(d: {netDiffCost: number; netDeltaUnits: number}): number {
    const v = Math.abs(this.chartMetric() === 'kr' ? d.netDiffCost : d.netDeltaUnits);
    return Math.min(100, Math.max(2, (v / this.maxProductDiscrepancy()) * 100));
  }

  protected toggleProductFilter(productId: string) {
    this.selectedProductId.set(this.activeProductId() === productId ? null : productId);
  }

  // ---- Tab 1 actions ----
  protected setCountRaw(productId: string, value: string) {
    this.countRaw.update(m => ({...m, [productId]: value}));
    this.clearPackDraft(productId);
  }

  protected addCountQuick(productId: string, amount: number) {
    const current = this.countParsed().counts[productId] ?? 0;
    this.countRaw.update(m => ({...m, [productId]: String(current + amount)}));
    this.clearPackDraft(productId);
  }

  protected togglePackHelper(productId: string) {
    this.packOpen.update(m => ({...m, [productId]: !m[productId]}));
  }

  protected setPackCrates(productId: string, cratesRaw: string) {
    this.updatePackDraft(productId, d => ({...d, cratesRaw}));
  }

  protected setPackSize(productId: string, packSize: number) {
    this.updatePackDraft(productId, d => ({...d, packSize}));
  }

  protected setPackLoose(productId: string, looseRaw: string) {
    this.updatePackDraft(productId, d => ({...d, looseRaw}));
  }

  private updatePackDraft(productId: string, update: (prev: PackDraft) => PackDraft) {
    const prev = this.packDrafts()[productId] ?? {cratesRaw: '', packSize: DEFAULT_PACK_SIZE, looseRaw: ''};
    const next = update(prev);
    this.packDrafts.update(m => ({...m, [productId]: next}));
    const crates = parseWhole(next.cratesRaw);
    const loose = parseWhole(next.looseRaw);
    if (crates.invalid || loose.invalid) {
      this.countRaw.update(m => ({...m, [productId]: ''}));
      return;
    }
    const total = parsePackMath(crates.value, next.packSize, loose.value);
    this.countRaw.update(m => ({...m, [productId]: total === null ? '' : String(total)}));
  }

  private clearPackDraft(productId: string) {
    if (!this.packDrafts()[productId]) {
      return;
    }
    this.packDrafts.update(m => {
      const next = {...m};
      delete next[productId];
      return next;
    });
  }

  protected clearCountDraft() {
    this.countRaw.set({});
    this.packDrafts.set({});
    this.packOpen.set({});
    this.countNote.set('');
  }

  protected async saveCount() {
    if (!this.canSaveCount()) {
      return;
    }
    const items = this.countItemsToSave();
    const summary = summarizeStockItems(items);
    const t = (k: string) => this.i18n.t(k);
    const details: [string, string][] = [
      [t('INVENTORY_COUNTED'), this.productsCountLabel(items.length)],
      [t('INVENTORY_CHANGED'), this.productsCountLabel(summary.changedCount)],
      [t('INVENTORY_DISCREPANCY_UNITS'), `${this.signedUnits(summary.totalDeltaUnits)} ${t('PIECES')}`],
      [t('INVENTORY_DISCREPANCY_COST'), this.signedKr(summary.totalDiffCost)],
      [t('INVENTORY_DISCREPANCY_SELL'), this.signedKr(summary.totalDiffSell)],
    ];
    const trimmedNote = this.countNote().trim();
    if (trimmedNote) {
      details.push([t('INVENTORY_CSV_NOTE'), trimmedNote]);
    }
    const confirmed = await this.confirm.ask({
      title: t('INVENTORY_COUNT_CONFIRM_TITLE'),
      message: t('INVENTORY_COUNT_CONFIRM_MSG'),
      details,
      confirm: t('INVENTORY_SAVE_COUNT'),
    });
    if (!confirmed) {
      return;
    }
    this.savingCount.set(true);
    try {
      await this.stockLogService.commitCount(this.trackedProducts(), items, trimmedNote);
      this.notify.info(t('INVENTORY_COUNT_SAVED'));
      this.clearCountDraft();
      this.activeTab.set(2);
    } catch (e) {
      this.notify.error(e);
    } finally {
      this.savingCount.set(false);
    }
  }

  // ---- Tab 2 actions ----
  protected setRestockRaw(productId: string, value: string) {
    this.restockRaw.update(m => ({...m, [productId]: value}));
  }

  protected addRestockQuick(productId: string, amount: number) {
    const current = this.restockParsed().additions[productId] ?? 0;
    this.restockRaw.update(m => ({...m, [productId]: String(current + amount)}));
  }

  protected clearRestockItem(productId: string) {
    this.restockRaw.update(m => {
      const next = {...m};
      delete next[productId];
      return next;
    });
  }

  protected clearRestockDraft() {
    this.restockRaw.set({});
    this.restockNote.set('');
  }

  protected async saveRestock() {
    if (!this.canSaveRestock()) {
      return;
    }
    const items = this.restockItems();
    const trimmedNote = this.restockNote().trim();
    this.savingRestock.set(true);
    try {
      await this.stockLogService.commitRestock(this.trackedProducts(), items, trimmedNote);
      this.notify.info(this.i18n.t('INVENTORY_RESTOCK_SAVED'));
      this.clearRestockDraft();
    } catch (e) {
      this.notify.error(e);
    } finally {
      this.savingRestock.set(false);
    }
  }

  // ---- Tab 3 actions ----
  protected exportCsv() {
    const logs = this.filteredLogs();
    if (!logs.length) {
      return;
    }
    const t = (k: string) => this.i18n.t(k);
    const headers: StockLogCsvHeaders = {
      date: t('INVENTORY_CSV_DATE'),
      time: t('INVENTORY_CSV_TIME'),
      kind: t('INVENTORY_CSV_KIND'),
      by: t('INVENTORY_CSV_BY'),
      product: t('INVENTORY_COL_PRODUCT'),
      expected: t('INVENTORY_COL_EXPECTED'),
      actual: t('INVENTORY_COL_ACTUAL'),
      delta: t('INVENTORY_COL_DELTA'),
      diffCost: t('INVENTORY_COL_COST_KR'),
      diffSell: t('INVENTORY_COL_SELL_KR'),
      note: t('INVENTORY_CSV_NOTE'),
      kinds: {
        count: t('INVENTORY_KIND_count'),
        restock: t('INVENTORY_KIND_restock'),
        fix: t('INVENTORY_KIND_fix'),
      },
    };
    const csv = stockLogCsv(logs, headers);
    download(`${t('INVENTORY_EXPORT_FILE')}-${isoDate(new Date())}.csv`, new Blob([csv], {type: 'text/csv;charset=utf-8'}));
  }

  protected logActor(log: StockLog): string {
    return log.byEmail || log.by;
  }
}
