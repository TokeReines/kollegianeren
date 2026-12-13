import {Injectable, inject} from '@angular/core';
import {WriteBatch, doc, increment, limit, orderBy, query, serverTimestamp, writeBatch} from 'firebase/firestore';
import {Observable} from 'rxjs';
import {db} from '../firebase';
import {Product} from '../interfaces/product';
import {
  NewStockLog, STOCK_LOG_NOTE_MAX, StockLog, StockLogItem, StockLogKind, summarizeStockItems,
} from '../interfaces/stock-log';
import {AuthService} from './auth.service';
import {kitchenCollection, watchInKitchen} from './kitchen-data';
import {UsageService} from './usage.service';

@Injectable({providedIn: 'root'})
export class StockLogService {
  private readonly auth = inject(AuthService);
  private readonly usage = inject(UsageService);

  private stockLogs() {
    return kitchenCollection(this.auth.currentKitchenId, 'stockLogs');
  }

  private products() {
    return kitchenCollection(this.auth.currentKitchenId, 'products');
  }

  // Newest stock logs first, read-meter counted through watchInKitchen -> watch -> read-meter.onSnapshot.
  list(max = 50): Observable<StockLog[]> {
    return watchInKitchen<StockLog>(this.auth.kitchenId$, kid =>
      query(kitchenCollection(kid, 'stockLogs'), orderBy('at', 'desc'), limit(max)));
  }

  // Commits a physical count: sets only {stock} on each changed product and writes one immutable log doc.
  commitCount(products: Product[], items: StockLogItem[], note = ''): Promise<void> {
    if (items.length === 0) {
      return Promise.resolve();
    }
    const known = new Set(products.map(p => p.id));
    const productsCol = this.products();
    const batch = writeBatch(db);
    for (const item of items) {
      if (item.delta !== 0 && (known.size === 0 || known.has(item.productId))) {
        batch.update(doc(productsCol, item.productId), {stock: item.actual});
      }
    }
    batch.set(doc(this.stockLogs()), this.newLog('count', items, note));
    this.usage.act('stock');
    return batch.commit();
  }

  // Commits a delivery/restock: increments {stock} so concurrent tablet sales stay intact, and logs it.
  commitRestock(products: Product[], items: StockLogItem[], note = ''): Promise<void> {
    const positive = items.filter(i => i.delta > 0);
    if (positive.length === 0) {
      return Promise.resolve();
    }
    const known = new Set(products.map(p => p.id));
    const productsCol = this.products();
    const batch = writeBatch(db);
    for (const item of positive) {
      if (known.size === 0 || known.has(item.productId)) {
        batch.update(doc(productsCol, item.productId), {stock: increment(item.delta)});
      }
    }
    batch.set(doc(this.stockLogs()), this.newLog('restock', positive, note));
    this.usage.act('stock');
    return batch.commit();
  }

  // Appends a single-product restock or fix entry to an existing writeBatch (used by ProductService).
  writeSingleStockLog(batch: WriteBatch, kind: 'restock' | 'fix', item: StockLogItem, note = ''): void {
    batch.set(doc(this.stockLogs()), this.newLog(kind, [item], note));
  }

  private newLog(kind: StockLogKind, items: StockLogItem[], note: string): NewStockLog {
    const user = this.auth.user();
    const uid = user?.uid ?? this.auth.membership()?.uid;
    if (!uid) {
      throw new Error('Not signed in');
    }
    const {totalDeltaUnits, totalDiffCost, totalDiffSell} = summarizeStockItems(items);
    return {
      kind,
      at: serverTimestamp(),
      by: uid,
      byEmail: user?.email ?? null,
      note: note.trim().slice(0, STOCK_LOG_NOTE_MAX),
      items,
      totalDeltaUnits,
      totalDiffCost,
      totalDiffSell,
    };
  }
}
