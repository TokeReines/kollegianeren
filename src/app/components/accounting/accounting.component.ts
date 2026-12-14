import {Component, computed, effect, inject, signal, viewChild} from '@angular/core';
import {toObservable, toSignal} from '@angular/core/rxjs-interop';
import {DecimalPipe} from '@angular/common';
import {FormsModule} from '@angular/forms';
import {map, switchMap} from 'rxjs';
import {MatButtonModule} from '@angular/material/button';
import {MatButtonToggleModule} from '@angular/material/button-toggle';
import {MatDatepickerModule} from '@angular/material/datepicker';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatIconModule} from '@angular/material/icon';
import {MatInputModule} from '@angular/material/input';
import {MatMenuModule} from '@angular/material/menu';
import {MatSort, MatSortModule} from '@angular/material/sort';
import {MatTableDataSource, MatTableModule} from '@angular/material/table';
import {MatTooltipModule} from '@angular/material/tooltip';
import {Notify} from '../../services/notify.service';
import {TranslateService} from '../../services/translate.service';
import {sortValue} from '../../table-sort';
import {TranslatePipe} from '../../translate.pipe';
import type {Cell, Sheet} from 'write-excel-file/browser';
import {AccountRow, Period, Table, TableCell, accounts, dayTable, kroner, matchesSearch, paymentMessage, paymentTable, periodEnded, periodRange, productTable,
  sinceSettled, sumRows, toCsv, toTable} from './accounting';
import {MatCheckboxModule} from '@angular/material/checkbox';
import {MatDialog} from '@angular/material/dialog';
import {GUESTS_ID} from '../../interfaces/party';
import {PartyService} from '../../services/party.service';
import {UsageService} from '../../services/usage.service';
import {AccountingService} from './accounting.service';
import {MobilePayComponent} from './mobilepay.component';

// Product columns get a prefix, so a product called "name" or "total" cannot clash.
const PRODUCT = 'p:';

// The treasurer's view: what each resident bought in a period, and the total to collect.
@Component({
  selector: 'app-accounting',
  imports: [MobilePayComponent, DecimalPipe, FormsModule, MatButtonModule, MatButtonToggleModule, MatCheckboxModule, MatDatepickerModule, MatFormFieldModule,
    MatIconModule, MatInputModule, MatMenuModule, MatSortModule, MatTableModule, MatTooltipModule, TranslatePipe],
  templateUrl: './accounting.component.html',
  styleUrl: './accounting.component.scss',
})
export class AccountingComponent {
  private readonly usage = inject(UsageService);
  private readonly i18n = inject(TranslateService);
  private readonly notify = inject(Notify);
  private readonly accounting = inject(AccountingService);
  private readonly dialog = inject(MatDialog);
  // Party guests' purchases are one line, "Gæster" (interfaces/party.ts). It is settled on the
  // parties, guest by guest, so it has no tick here: it shows what is still open there.
  protected readonly guestsOpen = inject(PartyService).open;
  protected readonly isGuests = (row: AccountRow) => row.userId === GUESTS_ID;
  protected readonly hasGuests = computed(() => this.accounts().rows.some(r => this.isGuests(r)));
  // What the guests bought in the period (less what was moved to hosts), and what there is to collect
  // from the residents: the guests' line is not part of it.
  protected readonly guestsTotal = computed(() => this.accounts().rows.filter(r => this.isGuests(r)).reduce((sum, r) => sum + r.total, 0));
  protected readonly toCollect = computed(() => Math.round((this.accounts().sums.total - this.guestsTotal()) * 100) / 100);

  // Siden sidste afregning: from the day after the newest period someone was marked paid for.
  private readonly settledTo = toSignal(this.accounting.lastSettled$, {initialValue: null});
  protected readonly sinceLast = computed(() => sinceSettled(this.settledTo()));
  protected readonly periods = computed(() => [
    ...(this.sinceLast() ? [{id: 'sinceSettled' as const, label: 'ACCOUNTING_SINCE_SETTLED'}] : []),
    {id: 'thisMonth' as const, label: 'ACCOUNTING_THIS_MONTH'},
    {id: 'lastMonth' as const, label: 'ACCOUNTING_LAST_MONTH'},
    {id: 'last30' as const, label: 'ACCOUNTING_LAST_30'},
    {id: 'thisYear' as const, label: 'ACCOUNTING_THIS_YEAR'},
  ]);
  // A named period, or 'custom' for the dates in the range picker.
  protected readonly period = signal<Period | 'sinceSettled' | 'custom'>('last30');
  protected readonly from = signal(periodRange('last30').from);
  protected readonly to = signal(periodRange('last30').to);
  protected readonly show = signal<'units' | 'kr'>('units');
  protected readonly search = signal('');

  private readonly range = computed(() => ({from: this.from(), to: this.to()}));
  private readonly purchases = toSignal(
    toObservable(this.range).pipe(switchMap(({from, to}) => this.accounting.between(from, to))), {initialValue: []});
  protected readonly accounts = computed(() => accounts(this.purchases()));
  protected readonly productColumns = computed(() => this.accounts().products.map(name => ({id: PRODUCT + name, name})));
  // Paid can only be ticked for a period that has ended (periodEnded).
  protected readonly ended = computed(() => periodEnded(this.to()));
  protected readonly displayedColumns = computed(() => ['name', 'room', ...this.productColumns().map(c => c.id), 'total', ...(this.ended() ? ['paid'] : [])]);
  protected readonly table = new MatTableDataSource<AccountRow>([]);
  // The table (and its sort) only exists once the period has purchases.
  private readonly sort = viewChild(MatSort);

  // Who has paid for this exact period, and the number the messages ask them to pay to.
  private readonly settlement = toSignal(
    toObservable(this.range).pipe(switchMap(({from, to}) => this.accounting.settlement(from, to))), {initialValue: null});
  protected readonly mobilePay = toSignal(this.accounting.settings$.pipe(map(s => s?.mobilePay ?? '')), {initialValue: ''});
  // Only the residents who still owe (or have money to get back).
  protected readonly unpaidOnly = signal(false);
  // Residents with something to settle, and how many of them have.
  private readonly owing = computed(() => this.accounts().rows.filter(r => r.total !== 0 && !this.isGuests(r)));
  protected readonly paidCount = computed(() => this.owing().filter(r => this.paid(r)).length);
  protected readonly owingCount = computed(() => this.owing().length);
  protected readonly outstanding = computed(() => this.owing().filter(r => !this.paid(r)).reduce((sum, r) => sum + r.total, 0));
  // The rows shown, after "Mangler at betale" and the search, and the totals row for exactly them.
  private readonly shownRows = computed(() => (this.ended() && this.unpaidOnly() ? this.owing().filter(r => !this.paid(r)) : this.accounts().rows)
    .filter(r => matchesSearch(r, this.search())));
  protected readonly shownSums = computed(() => sumRows(this.shownRows()));

  constructor() {
    this.table.sortingDataAccessor = (row, column) => column.startsWith(PRODUCT)
      ? (this.show() === 'units' ? row.units : row.kr)[column.slice(PRODUCT.length)] ?? 0
      : column === 'paid' ? (this.paid(row) ? 1 : 0)
      : sortValue(row[column as 'name' | 'room' | 'total']);
    effect(() => this.table.sort = this.sort() ?? null);
    effect(() => this.table.data = this.shownRows());
  }

  protected paid(row: AccountRow) {
    return this.settlement()?.paid?.[row.userId] ?? null;
  }

  // Ticked for an amount that has changed since (a purchase added or taken back later).
  protected changed(row: AccountRow) {
    const p = this.paid(row);
    return !!p && Math.abs(p.kr - row.total) >= 0.005;
  }

  protected changedText(row: AccountRow) {
    const p = this.paid(row);
    return p ? this.i18n.t('ACCOUNTING_PAID_CHANGED').replace('{paid}', kroner(p.kr)).replace('{now}', kroner(row.total)) : '';
  }

  protected togglePaid(row: AccountRow, paid: boolean) {
    this.accounting.setPaid(this.from(), this.to(), row.userId, paid ? row.total : null).catch(this.notify.error);
  }

  protected async openParties() {
    const {PartyPanelComponent} = await import('../party/party-panel.component');
    this.dialog.open(PartyPanelComponent, {width: '640px', maxWidth: '96vw', autoFocus: 'dialog'});
  }

  protected copyMessage(row: AccountRow) {
    this.usage.act('accounting-message');
    const period = `${this.from().getDate()}/${this.from().getMonth() + 1} ${this.i18n.t('FOOD_TO')} ${this.to().getDate()}/${this.to().getMonth() + 1}`;
    this.notify.copy(paymentMessage(row, period, this.mobilePay(), k => this.i18n.t(k)), this.i18n.t('ACCOUNTING_MESSAGE_COPIED'));
  }

  protected choose(period: Period | 'sinceSettled' | 'custom') {
    this.period.set(period);
    const range = period === 'custom' ? null : period === 'sinceSettled' ? this.sinceLast() : periodRange(period);
    if (range) {
      this.from.set(range.from);
      this.to.set(range.to);
    }
  }

  // The range picker reports the start date first, then the end date.
  private pickedFrom: Date | null = null;

  // In the calendar the start waits for the end. Typed in the field, it counts at once (with the
  // end as it is), or nothing would come of it.
  protected startPicked(from: Date | null, inCalendar: boolean) {
    this.pickedFrom = from;
    if (!inCalendar && from) {
      this.endPicked(this.to());
    }
  }

  protected endPicked(to: Date | null) {
    const from = this.pickedFrom ?? this.from();
    if (to && from <= to) {
      this.period.set('custom');
      this.from.set(from);
      this.to.set(to);
      this.pickedFrom = null;
    }
  }

  // Exports what is shown: counts or kroner per product, residents matching the search.
  private sheet(show = this.show()) {
    const t = (k: string) => this.i18n.t(k);
    const a = this.accounts();
    return toTable({...a, rows: this.rowsShown()}, show,
      {name: t('NAME'), room: t('ROOM'), total: t('ACCOUNTING_TOTAL_KR'), sum: t('ACCOUNTING_SUM')});
  }

  // The rows shown, in the order they are shown.
  private rowsShown() {
    return this.table.sort ? this.table.sortData([...this.shownRows()], this.table.sort) : this.shownRows();
  }

  private fileName(ext: string) {
    return `${this.i18n.t('ACCOUNTING_FILE')}_${isoDate(this.from())}_${isoDate(this.to())}.${ext}`;
  }

  protected exportCsv() {
    this.usage.act('accounting-csv');
    const blob = new Blob([toCsv(this.sheet())], {type: 'text/csv;charset=utf-8'});
    const a = Object.assign(document.createElement('a'), {href: URL.createObjectURL(blob), download: this.fileName('csv')});
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  // Excel: the residents in kroner and in units, the products with their margin, every day's
  // purchases, and (for an ended period) who has paid. All for the residents shown.
  protected async exportXlsx() {
    this.usage.act('accounting-xlsx');
    const t = (k: string) => this.i18n.t(k);
    try {
      const rows = this.rowsShown();
      const retail = await this.accounting.retailPrices().catch(() => new Map<string, number>());
      const sheets: [string, Table][] = [
        [t('ACCOUNTING_SHEET_KR'), this.sheet('kr')],
        [t('ACCOUNTING_SHEET_UNITS'), this.sheet('units')],
        [t('ACCOUNTING_SHEET_PRODUCTS'), productTable(rows, this.accounts().products, retail, t)],
        [t('ACCOUNTING_SHEET_DAYS'), dayTable(this.purchases(), rows, t)],
        ...(this.ended() ? [[t('ACCOUNTING_SHEET_PAYMENTS'), paymentTable(rows.filter(r => !this.isGuests(r)), this.settlement()?.paid, t)] as [string, Table]] : []),
      ];
      // Loaded on first use; only the treasurer ever needs it.
      const {default: writeXlsxFile} = await import('write-excel-file/browser');
      await writeXlsxFile(sheets.map(([name, table]) => xlsxSheet(name, table))).toFile(this.fileName('xlsx'));
    } catch (e) {
      this.notify.error(e);
    }
  }
}

// One sheet: a bold header and totals row, kroner with two decimals, dates as dates.
function xlsxSheet(name: string, table: Table): Sheet<Blob> {
  const cell = (value: TableCell, column: number, bold = false): Cell => {
    if (value === null) {
      return bold ? {value: '', fontWeight: 'bold'} : null;
    }
    const style = bold ? {fontWeight: 'bold' as const} : {};
    if (value instanceof Date) {
      return {value, type: Date, format: 'dd.mm.yyyy', ...style};
    }
    if (typeof value === 'number') {
      return {value, type: Number, ...(table.kr?.[column] ? {format: '#,##0.00'} : {}), ...style};
    }
    return {value, ...style};
  };
  return {
    sheet: name.slice(0, 31),
    stickyRowsCount: 1,
    columns: table.header.map((h, i) => ({width: i === 0 ? 22 : Math.min(30, Math.max(10, h.length + 2))})),
    data: [table.header.map(h => cell(h, 0, true)), ...table.rows.map(r => r.map((v, i) => cell(v, i))), table.footer.map((v, i) => cell(v, i, true))],
  };
}

function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
