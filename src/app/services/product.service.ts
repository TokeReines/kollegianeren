import {Injectable, inject} from '@angular/core';
import {addDoc, deleteDoc, doc, getDoc, increment, query, updateDoc, where, writeBatch} from 'firebase/firestore';
import {Observable, switchMap} from 'rxjs';
import {db, watchSynced} from '../firebase';
import {EditableProduct, Product, ProductFields, monthKey, tidyProductName} from '../interfaces/product';
import {AuthService} from './auth.service';
import {kitchenCollection, watchInKitchen} from './kitchen-data';
import {UsageService} from './usage.service';

@Injectable({providedIn: 'root'})
export class ProductService {
  private readonly usage = inject(UsageService);
  private readonly auth = inject(AuthService);

  private products() {
    return kitchenCollection(this.auth.currentKitchenId, 'products');
  }

  list(): Observable<Product[]> {
    return watchInKitchen<Product>(this.auth.kitchenId$, kid => kitchenCollection(kid, 'products'));
  }

  // Whether list() shows the server's stock and not an old local copy (offline, or the first moment
  // after opening). A count is measured against the stock on screen, so it waits for this.
  synced(): Observable<boolean> {
    return this.auth.kitchenId$.pipe(switchMap(kid => watchSynced(kitchenCollection(kid, 'products'))));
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
  adjustStock(productId: string, delta: number) {
    this.usage.act('stock');
    return updateDoc(doc(this.products(), productId), {stock: increment(delta)});
  }

  // Counted stock ("Ret lager", Optælling): each product moves by what was counted minus the stock
  // seen when it was counted, so a sale made meanwhile is not undone. The difference is that month's
  // svind (Product.shrink). One batch, so a count goes in whole or not at all.
  count(counts: {product: Pick<Product, 'id'>, seen: number, counted: number}[]) {
    const moved = counts.filter(c => c.counted !== c.seen);
    if (!moved.length) {
      return Promise.resolve();
    }
    this.usage.act('stock');
    const month = `shrink.${monthKey(new Date())}`;
    const batch = writeBatch(db);
    for (const c of moved) {
      const delta = c.counted - c.seen;
      batch.update(doc(this.products(), c.product.id), {stock: increment(delta), [month]: increment(delta)});
    }
    return batch.commit();
  }

  // Starts following the stock (a number) or stops (null). Counting a followed stock is count().
  setStock(productId: string, stock: number | null) {
    this.usage.act('stock');
    return updateDoc(doc(this.products(), productId), {stock});
  }
}
