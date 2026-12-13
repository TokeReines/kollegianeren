import {Injectable, computed, inject} from '@angular/core';
import {toSignal} from '@angular/core/rxjs-interop';
import {addDoc, deleteDoc, deleteField, doc, limit, orderBy, query, serverTimestamp, updateDoc, where, writeBatch} from 'firebase/firestore';
import {Observable} from 'rxjs';
import {db, snapshotOptions, watch} from '../firebase';
import {
  GuestRow, Party, PartyFields, PartyGuest, liveGuests, moveLines, moveProductId, newGuestId, openOnParties, partyState,
} from '../interfaces/party';
import {Purchase} from '../interfaces/purchase';
import {User} from '../interfaces/user';
import {getDocs} from '../read-meter';
import {AuthService} from './auth.service';
import {kitchenCollection, whileSignedIn} from './kitchen-data';
import {LeagueService} from './league.service';
import {PurchaseService} from './purchase.service';
import {UsageService} from './usage.service';

// Parties with guests (interfaces/party.ts, docs/fest.md). One document each, with its guests, what
// each has bought and how each was settled. Kept until the treasurer closes it, so the list is the
// parties that are coming, on, or not yet settled: a handful of documents, live. A guest's sale
// moves the count in the sale's own batch (PurchaseService.sell).
@Injectable({providedIn: 'root'})
export class PartyService {
  private readonly auth = inject(AuthService);
  private readonly usage = inject(UsageService);
  private readonly league = inject(LeagueService);
  private readonly purchases = inject(PurchaseService);

  readonly parties$: Observable<Party[]> = whileSignedIn(this.auth.kitchen$, kid => watch<Party>(query(
    kitchenCollection(kid, 'parties'), orderBy('to', 'desc'), limit(20))), [] as Party[]);
  readonly parties = toSignal(this.parties$, {initialValue: []});

  // The minute tick, or the moment the list last changed if that is later: a party started "now"
  // is on at once.
  readonly now = computed(() => {
    this.parties();
    return Math.max(this.league.now(), Date.now());
  });

  readonly live = computed(() => {
    const now = this.now();
    return this.parties().filter(p => partyState(p, now) === 'live');
  });
  // The guests the buy page shows.
  readonly guests = computed(() => liveGuests(this.parties(), this.now()));
  // Kroner not yet settled on any party, for Regnskab's line of guests.
  readonly open = computed(() => openOnParties(this.parties()));

  create(fields: PartyFields, guests: PartyGuest[]) {
    this.usage.act('party');
    return addDoc(kitchenCollection(this.auth.currentKitchenId, 'parties'), {
      ...fields, guests: Object.fromEntries(guests.map(g => [newGuestId(), g])), tally: {}, settled: {}, createdAt: serverTimestamp(),
    });
  }

  update(party: Party, fields: PartyFields) {
    return updateDoc(this.ref(party), fields);
  }

  addGuest(party: Party, guest: PartyGuest) {
    this.usage.act('party-guest');
    return updateDoc(this.ref(party), {[`guests.${newGuestId()}`]: guest});
  }

  // Only one who has bought nothing: a guest with purchases stays until the party is closed.
  removeGuest(party: Party, guestId: string) {
    return updateDoc(this.ref(party), {[`guests.${guestId}`]: deleteField(), [`tally.${guestId}`]: deleteField()});
  }

  // The guest paid the kitchen what is on the party now.
  setPaid(party: Party, row: GuestRow) {
    this.usage.act('party-settle');
    return updateDoc(this.ref(party), {[`settled.${row.id}`]: {how: 'paid', kr: row.kr, at: serverTimestamp()}});
  }

  // Onto the host's bill: the amount on the host and off the guests' line in Regnskab (moveLines),
  // and the guest marked settled, together.
  moveToHost(party: Party, row: GuestRow, host: Pick<User, 'id' | 'name' | 'room'>) {
    this.usage.act('party-move');
    const purchases = kitchenCollection(this.auth.currentKitchenId, 'purchases');
    const batch = writeBatch(db);
    for (const line of moveLines(party.id, row.id, row.kr, host)) {
      batch.set(doc(purchases), {...line, timestamp: serverTimestamp()});
    }
    batch.update(this.ref(party), {[`settled.${row.id}`]: {how: 'host', kr: row.kr, at: serverTimestamp()}});
    return batch.commit();
  }

  // Not settled after all. A move to the host is taken back out of Regnskab, with its notes.
  async undoSettled(party: Party, row: GuestRow) {
    const batch = writeBatch(db);
    if (row.settled?.how === 'host') {
      const lines = await getDocs(query(kitchenCollection(this.auth.currentKitchenId, 'purchases'),
        where('productId', '==', moveProductId(party.id, row.id))));
      lines.docs.forEach(d => this.purchases.takeBack(batch, {id: d.id, ...d.data(snapshotOptions)} as Purchase));
    }
    batch.update(this.ref(party), {[`settled.${row.id}`]: deleteField()});
    return batch.commit();
  }

  // Deletes the party, and the guests' names with it. Their purchases stay in Regnskab.
  close(party: Party) {
    this.usage.act('party-close');
    return deleteDoc(this.ref(party));
  }

  private ref(party: Party) {
    return doc(kitchenCollection(this.auth.currentKitchenId, 'parties'), party.id);
  }
}
