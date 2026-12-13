import {Injectable, inject} from '@angular/core';
import {addDoc, deleteDoc, doc, getDoc, increment, query, updateDoc, where, writeBatch} from 'firebase/firestore';
import {Observable} from 'rxjs';
import {db} from '../firebase';
import {EditableProduct, Product, ProductFields, tidyProductName, tracksStock} from '../interfaces/product';
import {singleStockLogItem} from '../interfaces/stock-log';
import {AuthService} from './auth.service';
import {kitchenCollection, watchInKitchen} from './kitchen-data';
import {StockLogService} from './stock-log.service';
import {UsageService} from './usage.service';

@Injectable({providedIn: 'root'})
export class ProductService {
  private readonly usage = inject(UsageService);
  private readonly auth = inject(AuthService);
  private readonly stockLogs = inject(StockLogService);

  private products() {
    return kitchenCollection(this.auth.currentKitchenId, 'products');
  }

  list(): Observable<Product[]> {
    return watchInKitchen<Product>(this.auth.kitchenId$, kid => kitchenCollection(kid, 'products'));
  }

  // Only what the buy page shows. Most kitchens keep more inactive products than active ones (Ny8: 43
  // of 52), and a tablet reads the whole list again each time it wakes after half an hour away.
  listActive(): Observable<Product[]> {
    return watchInKitchen<Product>(this.auth.kitchenId$, kid => query(kitchenCollection(kid, 'products'), where('active', '==', true)));
  }

  // One product, also an inactive one; undefined when it is gone.
  async get(id: string): Promise<Product | undefined> {
    const snap = await getDoc(doc(this.products(), id));
    return snap.exists() ? {...snap.data(), id: snap.id} as Product : undefined;
  }

  add(product: ProductFields) {
    this.usage.act('product-add');
    return addDoc(this.products(), {...product, name: tidyProductName(product.name)});
  }

  // Only the given fields: writing the whole product back could undo sales made meanwhile.
  update(product: Product, fields: Partial<EditableProduct>) {
    this.usage.act('product-edit');
    return updateDoc(doc(this.products(), product.id), typeof fields.name === 'string' ? {...fields, name: tidyProductName(fields.name)} : fields);
  }

  delete(product: Product) {
    this.usage.act('product-delete');
    return deleteDoc(doc(this.products(), product.id));
  }

  // Receiving stock. Sales move stock and the sold counter in PurchaseService.sell.
  // When given the product, atomically increments {stock} and records a 'restock' log entry.
  adjustStock(product: Product | string, delta: number, note = '') {
    this.usage.act('stock');
    if (typeof product === 'string') {
      return updateDoc(doc(this.products(), product), {stock: increment(delta)});
    }
    if (delta > 0 && tracksStock(product)) {
      const batch = writeBatch(db);
      batch.update(doc(this.products(), product.id), {stock: increment(delta)});
      this.stockLogs.writeSingleStockLog(batch, 'restock', singleStockLogItem(product, product.stock, product.stock + delta), note);
      return batch.commit();
    }
    return updateDoc(doc(this.products(), product.id), {stock: increment(delta)});
  }

  // Starts tracking (null -> number), stops tracking (number -> null), or fixes tracked stock.
  // Fixing an already-tracked product to a new count atomically logs a 'fix' entry.
  setStock(product: Product | string, stock: number | null, note = '') {
    this.usage.act('stock');
    if (typeof product === 'string') {
      return updateDoc(doc(this.products(), product), {stock});
    }
    if (stock !== null && tracksStock(product) && stock !== product.stock) {
      const batch = writeBatch(db);
      batch.update(doc(this.products(), product.id), {stock});
      this.stockLogs.writeSingleStockLog(batch, 'fix', singleStockLogItem(product, product.stock, stock), note);
      return batch.commit();
    }
    return updateDoc(doc(this.products(), product.id), {stock});
  }
}
