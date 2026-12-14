import {Component, computed, effect, inject, signal, viewChild} from '@angular/core';
import {toSignal} from '@angular/core/rxjs-interop';
import {MatButtonModule} from '@angular/material/button';
import {MatCheckboxModule} from '@angular/material/checkbox';
import {MatDialog} from '@angular/material/dialog';
import {MatIconModule} from '@angular/material/icon';
import {MatSort, MatSortModule} from '@angular/material/sort';
import {MatTableDataSource, MatTableModule} from '@angular/material/table';
import {MatTooltipModule} from '@angular/material/tooltip';
import {DecimalPipe} from '@angular/common';
import {EditableProduct, NewProduct, Product, isLowStock, lacksBeer, margin, shrinkCount, tracksStock} from '../../interfaces/product';
import {ProductService} from '../../services/product.service';
import {AuthService} from '../../services/auth.service';
import {StatsService} from '../stats/stats.service';
import {Notify} from '../../services/notify.service';
import {TranslateService} from '../../services/translate.service';
import {TranslatePipe} from '../../translate.pipe';
import {Confirm} from '../confirm-dialog/confirm-dialog.component';
import {ProductPictureComponent} from '../shared/product-picture.component';
import {ProductDialogComponent} from './product-dialog.component';
import {ProductSalesDialogComponent} from './product-sales.component';
import {ProductStockDialogComponent} from './product-stock-dialog.component';
import {sortValue} from '../../table-sort';
import {kr as formatKr} from '../../format';

@Component({
  selector: 'app-products',
  imports: [DecimalPipe, MatButtonModule, MatCheckboxModule, MatIconModule, MatSortModule, MatTableModule, MatTooltipModule,
    TranslatePipe, ProductPictureComponent],
  templateUrl: './products.component.html',
  styleUrl: './products.component.scss',
})
export class ProductsComponent {
  private readonly productService = inject(ProductService);
  private readonly dialog = inject(MatDialog);
  private readonly notify = inject(Notify);
  private readonly i18n = inject(TranslateService);
  private readonly confirm = inject(Confirm);
  private readonly auth = inject(AuthService);
  private readonly stats = inject(StatsService);

  private readonly products = toSignal(this.productService.list(), {initialValue: []});
  // The stock on screen is the server's: until then a count could be measured against an old copy.
  protected readonly synced = toSignal(this.productService.synced(), {initialValue: false});
  protected readonly saving = signal(false);
  private readonly sort = viewChild.required(MatSort);
  protected readonly table = new MatTableDataSource<Product>([]);
  // Optælling: walk the fridge and type what is there, then save it all at once (ProductService.count).
  protected readonly counting = signal(false);
  // Per product: what was typed, and the stock when it was first typed in.
  protected readonly counts = signal<Record<string, {raw: string, seen: number}>>({});
  protected readonly anyTracked = computed(() => this.products().some(tracksStock));
  protected readonly countResult = computed(() => shrinkCount(this.products(), this.counts()));
  protected readonly displayedColumns = computed(() => this.counting()
    ? ['image', 'name', 'stock', 'count']
    : ['image', 'name', 'retailPrice', 'price', 'margin', 'sold', 'stock', 'active', 'edit', 'delete']);
  protected readonly lacksBeer = computed(() => lacksBeer(this.products()));
  protected readonly lowStock = computed(() => this.products().filter(p => p.active && isLowStock(p)));
  protected readonly lowStockText = computed(() => this.lowStock()
    .map(p => `${p.name} (${(p.stock ?? 0) > 0 ? p.stock : this.i18n.t('PRODUCTS_SOLD_OUT')})`).join(', '));
  protected readonly margin = margin;
  protected readonly tracksStock = tracksStock;
  protected readonly isLowStock = isLowStock;

  constructor() {
    this.table.sortingDataAccessor = (p, column) => column === 'margin' ? margin(p) ?? 0 : sortValue(p[column as keyof Product]);
    effect(() => this.table.sort = this.sort());
    // While counting, only the products whose stock is followed.
    effect(() => this.table.data = this.counting() ? this.products().filter(tracksStock) : this.products());
    // A count in progress survives leaving the page and a reload (the app reloads itself for a new
    // version when left alone): the stock seen is kept with each number, so it still adds up.
    const saved = readCount(this.draftKey());
    if (saved) {
      this.counts.set(saved);
      this.counting.set(true);
    }
    effect(() => writeCount(this.draftKey(), this.counting() ? this.counts() : null));
  }

  private draftKey() {
    return `kollegianeren.count.${this.auth.membership()?.kitchenId ?? ''}`;
  }

  // Rows keep their inputs when a sale changes the list, so the keyboard stays open while counting.
  protected readonly trackById = (_: number, p: Product) => p.id;

  protected edit(product: Product | null = null) {
    this.dialog.open<ProductDialogComponent, Product | null, EditableProduct | NewProduct>(ProductDialogComponent,
      {width: '440px', maxWidth: '94vw', data: product})
      .afterClosed().subscribe(fields => {
        if (fields) {
          (product ? this.productService.update(product, fields) : this.productService.add(fields)).catch(this.notify.error);
        }
      });
  }

  protected showStock(product: Product) {
    this.dialog.open(ProductStockDialogComponent, {width: '460px', maxWidth: '94vw', data: product});
  }

  protected showSales(product: Product) {
    this.dialog.open(ProductSalesDialogComponent, {width: '520px', maxWidth: '94vw', data: product});
  }

  protected startCount() {
    this.counts.set({});
    this.counting.set(true);
  }

  protected typeCount(product: Product, raw: string) {
    if (!this.synced()) {
      return;
    }
    this.counts.update(c => ({...c, [product.id]: {raw, seen: c[product.id]?.seen ?? product.stock ?? 0}}));
  }

  // What the count says for one product: the difference from the stock seen, or null when nothing (valid) is typed.
  protected countDelta(product: Product): number | null {
    return this.countResult().rows.find(r => r.product.id === product.id)?.delta ?? null;
  }

  protected async cancelCount() {
    const t = (k: string) => this.i18n.t(k);
    if (this.countResult().rows.length && !await this.confirm.ask({title: t('PRODUCTS_COUNT_DISCARD'), confirm: t('PRODUCTS_COUNT_DISCARD_OK')})) {
      return;
    }
    this.counting.set(false);
    this.counts.set({});
  }

  protected async saveCount() {
    const {rows, units, kr} = this.countResult();
    if (this.saving() || !this.synced()) {
      return;
    }
    this.saving.set(true);
    try {
      await this.productService.count(rows.map(r => ({product: r.product, seen: r.seen, counted: r.counted})));
      this.stats.forget();
      this.notify.info(units
        ? `${this.i18n.t('PRODUCTS_COUNT_SAVED')} ${this.i18n.t('PRODUCTS_SHRINK')}: ${units > 0 ? '+' : ''}${units} ${this.i18n.t('PIECES')} (${formatKr(kr, 2)})`
        : this.i18n.t('PRODUCTS_COUNT_SAVED'));
      this.counting.set(false);
      this.counts.set({});
    } catch (e) {
      this.notify.error(e);
    } finally {
      this.saving.set(false);
    }
  }

  protected setActive(product: Product, active: boolean) {
    this.productService.update(product, {active}).catch(this.notify.error);
  }

  async remove(product: Product) {
    const t = (k: string) => this.i18n.t(k);
    if (await this.confirm.ask({title: `${t('DELETE')} ${product.name}?`, message: t('PRODUCTS_DELETE_CONFIRM'), confirm: t('DELETE'), danger: true})) {
      this.productService.delete(product).catch(this.notify.error);
    }
  }
}

function readCount(key: string): Record<string, {raw: string, seen: number}> | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Record<string, {raw: string, seen: number}> | null;
    return saved && Object.keys(saved).length ? saved : null;
  } catch {
    return null;
  }
}

function writeCount(key: string, counts: Record<string, {raw: string, seen: number}> | null) {
  try {
    if (counts && Object.keys(counts).length) {
      sessionStorage.setItem(key, JSON.stringify(counts));
    } else {
      sessionStorage.removeItem(key);
    }
  } catch {
    // Private mode or full: the count stays on the page only.
  }
}
