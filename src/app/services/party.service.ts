import {Injectable, computed, inject, signal} from '@angular/core';
import {toObservable, toSignal} from '@angular/core/rxjs-interop';
import {Timestamp, addDoc, deleteDoc, deleteField, doc, limit, orderBy, query, serverTimestamp, updateDoc, where} from 'firebase/firestore';
import {Observable, of, switchMap} from 'rxjs';
import {watch} from '../firebase';
import {PARTY_RECENT_DAYS, Party, PartyGuest, autoEnd, liveGuests, newGuestId, partyState, reopenEnd} from '../interfaces/party';
import {AuthService} from './auth.service';
import {kitchenCollection, whileSignedIn} from './kitchen-data';
import {LeagueService} from './league.service';
import {UsageService} from './usage.service';

// Parties with guests (interfaces/party.ts, docs/fest.md). One document each, with its guests, what
// each has bought and who has paid their host back. Kept until someone deletes it. The panel
// watches the ones on or stopped within PARTY_RECENT_DAYS: a handful of documents. Older ones are
// read only when someone opens "Tidligere fester". A guest's sale moves the count in the sale's own
// batch (PurchaseService.sell).
@Injectable({providedIn: 'root'})
export class PartyService {
  private readonly auth = inject(AuthService);
  private readonly usage = inject(UsageService);
  private readonly league = inject(LeagueService);

  // Fixed when the app starts: a tablet that runs for weeks shows a few parties too many in the
  // recent list, never too few, and the earlier list starts where this one ends.
  private readonly recentFrom = Timestamp.fromMillis(Date.now() - PARTY_RECENT_DAYS * 864e5);

  readonly parties$: Observable<Party[]> = whileSignedIn(this.auth.kitchen$, kid => watch<Party>(query(
    kitchenCollection(kid, 'parties'), where('to', '>=', this.recentFrom), orderBy('to', 'desc'), limit(30))), [] as Party[]);
  readonly parties = toSignal(this.parties$, {initialValue: []});

  // "Tidligere fester": read once someone asks, then live like the rest.
  readonly showEarlier = signal(false);
  readonly earlier = toSignal(toObservable(this.showEarlier).pipe(switchMap(show => show
    ? whileSignedIn(this.auth.kitchen$, kid => watch<Party>(query(kitchenCollection(kid, 'parties'), where('to', '<', this.recentFrom),
      orderBy('to', 'desc'), limit(50))), [] as Party[])
    : of([] as Party[]))), {initialValue: []});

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

  // On from now, by the server's clock (Stop sets the end by it too, and the end must come after the
  // start), until someone stops it, or autoEnd.
  create(title: string, guests: PartyGuest[]) {
    this.usage.act('party');
    const now = Date.now();
    return addDoc(kitchenCollection(this.auth.currentKitchenId, 'parties'), {
      title, from: serverTimestamp(), to: Timestamp.fromMillis(autoEnd(now)),
      guests: Object.fromEntries(guests.map(g => [newGuestId(), g])), tally: {}, paid: {}, createdAt: serverTimestamp(),
    });
  }

  rename(party: Party, title: string) {
    return updateDoc(this.ref(party), {title});
  }

  // The party is over: its guests leave the buy page on every screen. Any login may, the tablet too.
  stop(party: Party) {
    return updateDoc(this.ref(party), {to: serverTimestamp()});
  }

  // Stopped too early, or someone turned up after all.
  reopen(party: Party) {
    const end = reopenEnd(party);
    return end ? updateDoc(this.ref(party), {to: Timestamp.fromMillis(end)}) : Promise.resolve();
  }

  addGuest(party: Party, guest: PartyGuest) {
    this.usage.act('party-guest');
    return updateDoc(this.ref(party), {[`guests.${newGuestId()}`]: guest});
  }

  // Only one who has bought nothing: a guest with purchases stays, so the host can see them.
  removeGuest(party: Party, guestId: string) {
    return updateDoc(this.ref(party), {[`guests.${guestId}`]: deleteField(), [`tally.${guestId}`]: deleteField(), [`paid.${guestId}`]: deleteField()});
  }

  // The host's tick: the guest has paid them back. Nothing in Regnskab changes.
  setPaid(party: Party, guestId: string, paid: boolean) {
    this.usage.act('party-paid');
    return updateDoc(this.ref(party), {[`paid.${guestId}`]: paid ? serverTimestamp() : deleteField()});
  }

  // Removes the party, and the guests' names with it. Their purchases stay on the hosts' bills.
  remove(party: Party) {
    this.usage.act('party-delete');
    return deleteDoc(this.ref(party));
  }

  private ref(party: Party) {
    return doc(kitchenCollection(this.auth.currentKitchenId, 'parties'), party.id);
  }
}
