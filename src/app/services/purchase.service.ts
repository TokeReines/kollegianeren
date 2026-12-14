import {Injectable, inject} from '@angular/core';
import {WriteBatch, deleteField, doc, increment, limit, orderBy, query, serverTimestamp, updateDoc, where, writeBatch} from 'firebase/firestore';
import {Observable} from 'rxjs';
import {Product, tracksStock} from '../interfaces/product';
import {GuestBuyer, isGuestPurchase} from '../interfaces/party';
import {Purchase} from '../interfaces/purchase';
import {User} from '../interfaces/user';
import {db, snapshotOptions} from '../firebase';
import {getDocs} from '../read-meter';
import {AuthService} from './auth.service';
import {HouseBattleService} from './house-battle.service';
import {LeagueService} from './league.service';
import {kitchenCollection, watchInKitchen} from './kitchen-data';
import {millis} from '../time';
import {UsageService} from './usage.service';

// Units per product, for the stock and sold counters.
type Units = {product: Pick<Product, 'id' | 'stock'>, units: number}[];

@Injectable({providedIn: 'root'})
export class PurchaseService {
  private readonly usage = inject(UsageService);
  private readonly auth = inject(AuthService);
  private readonly league = inject(LeagueService);
  private readonly house = inject(HouseBattleService);

  private purchases() {
    return kitchenCollection(this.auth.currentKitchenId, 'purchases');
  }

  // Purchases from the start of `from` to the end of `to`.
  between(from: Date, to: Date): Observable<Purchase[]> {
    const start = new Date(from.getFullYear(), from.getMonth(), from.getDate());
    const end = new Date(to.getFullYear(), to.getMonth(), to.getDate() + 1);
    return watchInKitchen<Purchase>(this.auth.kitchenId$, kid =>
      query(kitchenCollection(kid, 'purchases'), where('timestamp', '>=', start), where('timestamp', '<', end)));
  }

  newest(count = 30): Observable<Purchase[]> {
    return watchInKitchen<Purchase>(this.auth.kitchenId$, kid =>
      query(kitchenCollection(kid, 'purchases'), orderBy('timestamp', 'desc'), limit(count)));
  }

  // The latest purchases of one product, read once (not live) when someone asks: Products'
  // "Solgt". Needs the index on productId + timestamp (firestore.indexes.json).
  async ofProduct(productId: string, count = 30): Promise<Purchase[]> {
    this.usage.act('product-sales');
    const snap = await getDocs(query(this.purchases(), where('productId', '==', productId), orderBy('timestamp', 'desc'), limit(count)));
    return snap.docs.map(d => ({id: d.id, ...d.data(snapshotOptions)}) as Purchase);
  }

  // Every buyer gets `amount` of the product: one purchase each, in one batch (queued while
  // offline, like any write). The stock and sold counters go in a second one: if that fails, for
  // a product deleted meanwhile, the purchases still count. Resolves once the server has them.
  // A party guest (interfaces/party.ts) buys on their host's bill: a purchase on the host, with the
  // party and the guest on it. It counts as the host's everywhere. What the guest has bought is
  // counted on the party in a batch of its own, like the stock: a party deleted meanwhile must not
  // take the sale (and the residents' purchases in it) down with it. A guest who buys again owes
  // their host again, so the host's "Har betalt" tick goes.
  sell(product: Product, amount: number, buyers: User[], guests: {guest: GuestBuyer, host: User}[] = []): Promise<void> {
    this.usage.act(buyers.length + guests.length > 1 ? 'buy-group' : 'buy');
    if (guests.length) {
      this.usage.act('buy-guest');
    }
    const batch = writeBatch(db);
    const line = (buyer: User) => ({
      productId: product.id, productName: product.name, amount, price: product.price * amount,
      userId: buyer.id, userName: buyer.name, userRoom: buyer.room, timestamp: serverTimestamp(),
    });
    const counts = new Map<string, Record<string, ReturnType<typeof increment>>>();
    for (const {guest, host} of guests) {
      batch.set(doc(this.purchases()), {...line(host), party: guest.partyId, partyTitle: guest.partyTitle, guest: guest.guestId});
      counts.set(guest.partyId, {...counts.get(guest.partyId), ...this.count(guest.guestId, amount, product.price * amount),
        [`paid.${guest.guestId}`]: deleteField()});
    }
    for (const buyer of buyers) {
      batch.set(doc(this.purchases()), line(buyer));
    }
    const sale = batch.commit();
    if (counts.size) {
      const tally = writeBatch(db);
      for (const [partyId, moves] of counts) {
        tally.update(doc(kitchenCollection(this.auth.currentKitchenId, 'parties'), partyId), moves);
      }
      tally.commit().catch(() => undefined);
    }
    this.moveCounters([{product, units: amount * (buyers.length + guests.length)}], -1).catch(() => undefined);
    // Live battles the kitchen is in: its own, separate write after the sale (docs/kollegiet.md, Battles).
    this.league.onSale(product, amount * (buyers.length + guests.length));
    // A guest's drinks are the host's in the kitchen's own battles too: one write per guest, as
    // a host with two guests in one sale gets both.
    this.house.onSale(product, amount, buyers.map(b => b.id));
    for (const {host} of guests) {
      this.house.onSale(product, amount, [host.id]);
    }
    return sale;
  }

  // Takes a purchase back (a wrong tap, or a correction by the treasurer), and gives its units
  // back to the stock and sold counters. Tablets may do this for a minute after buying. A note in
  // removed/ goes with it, so Regnskab's nightly summary (ops/stats-summary.js) can leave it out.
  // A party guest's purchase comes off the guest's count too, if the party is still there.
  async remove(purchase: Purchase, product: Pick<Product, 'id' | 'stock' | 'category'> | undefined): Promise<void> {
    this.usage.act('purchase-remove');
    const batch = writeBatch(db);
    this.takeBack(batch, purchase);
    await batch.commit();
    // Off the guest's count, if the party is still there (no read to find out: the write just fails).
    if (isGuestPurchase(purchase) && purchase.party && purchase.guest) {
      const party = doc(kitchenCollection(this.auth.currentKitchenId, 'parties'), purchase.party);
      updateDoc(party, this.count(purchase.guest, -(Number(purchase.amount) || 0), -(Number(purchase.price) || 0))).catch(() => undefined);
    }
    this.league.onSale(product ?? {category: null}, -(Number(purchase.amount) || 0), millis(purchase.timestamp));
    this.house.onSale(product ?? {category: null}, -(Number(purchase.amount) || 0), [purchase.userId], millis(purchase.timestamp));
    if (product) {
      await this.moveCounters([{product, units: Number(purchase.amount) || 0}], 1).catch(() => undefined);
    }
  }

  // The delete and its note, into a batch that may hold more (a food club bill taken back at once,
  // MealService.undoBill). No stock or battles: a bill has no product.
  takeBack(batch: WriteBatch, purchase: Purchase) {
    batch.delete(doc(this.purchases(), purchase.id));
    batch.set(doc(kitchenCollection(this.auth.currentKitchenId, 'removed'), purchase.id), {
      userId: purchase.userId, productName: purchase.productName ?? null, amount: purchase.amount, price: purchase.price ?? null,
      timestamp: purchase.timestamp, removedAt: serverTimestamp(),
      // A guest's: which party line in Regnskab's summary it comes off (accounting.ts, fromSummary).
      ...(purchase.party && purchase.guest ? {party: purchase.party, guest: purchase.guest} : {}),
    });
  }

  // What a guest's sale (or its undo, negative) moves on the party.
  private count(guestId: string, units: number, kr: number) {
    return {[`tally.${guestId}.units`]: increment(units), [`tally.${guestId}.kr`]: increment(kr)};
  }

  // direction -1 for a sale (stock down, sold up), 1 for taking it back.
  private moveCounters(units: Units, direction: 1 | -1) {
    const batch = writeBatch(db);
    for (const {product, units: n} of units) {
      batch.update(doc(kitchenCollection(this.auth.currentKitchenId, 'products'), product.id), {
        sold: increment(-direction * n),
        ...(tracksStock(product) ? {stock: increment(direction * n)} : {}),
      });
    }
    return batch.commit();
  }
}
