import {Injectable, computed, inject} from '@angular/core';
import {toSignal} from '@angular/core/rxjs-interop';
import {
  FieldPath, Timestamp, addDoc, arrayRemove, arrayUnion, deleteDoc, doc, increment, limit, orderBy, query, serverTimestamp, updateDoc, where,
} from 'firebase/firestore';
import {Observable} from 'rxjs';
import {watch} from '../firebase';
import {HOUSE_KEPT_DAYS, HouseBattle, HouseBattleFields, houseMoves, houseState} from '../interfaces/house-battle';
import {Product} from '../interfaces/product';
import {AuthService} from './auth.service';
import {kitchenCollection, whileSignedIn} from './kitchen-data';
import {LeagueService} from './league.service';
import {UsageService} from './usage.service';

// Battles inside the kitchen (interfaces/house-battle.ts). One document each, with the scores in
// it: the tablet adds to a buyer's score right after the sale, as its own write, so a battle
// ending mid-sale never blocks the sale. A sale costs one extra write per battle that is on, and
// one read on each of the kitchen's screens.
@Injectable({providedIn: 'root'})
export class HouseBattleService {
  private readonly auth = inject(AuthService);
  private readonly usage = inject(UsageService);
  private readonly league = inject(LeagueService);

  // On, coming, or over within the last week: a handful of documents, live.
  readonly battles$: Observable<HouseBattle[]> = whileSignedIn(this.auth.kitchen$, kid => watch<HouseBattle>(query(
    kitchenCollection(kid, 'houseBattles'), where('to', '>=', Timestamp.fromMillis(Date.now() - HOUSE_KEPT_DAYS * 864e5)),
    orderBy('to', 'desc'), limit(20))), [] as HouseBattle[]);
  readonly battles = toSignal(this.battles$, {initialValue: []});

  // The minute tick, or the moment the list last changed if that is later: a battle started "now"
  // is on at once, not at the next tick.
  readonly now = computed(() => {
    this.battles();
    return Math.max(this.league.now(), Date.now());
  });

  readonly live = computed(() => {
    const now = this.now();
    return this.battles().filter(b => houseState(b, now) === 'live');
  });

  create(fields: HouseBattleFields) {
    this.usage.act('house-battle');
    return addDoc(kitchenCollection(this.auth.currentKitchenId, 'houseBattles'), {...fields, scores: {}, createdAt: serverTimestamp()});
  }

  // An open one: residents in, or one out again. Their score stays if they come back.
  signUp(battle: HouseBattle, userIds: string[]) {
    this.usage.act('house-battle-signup');
    return updateDoc(this.ref(battle), {participants: arrayUnion(...userIds)});
  }

  leave(battle: HouseBattle, userIds: string[]) {
    return updateDoc(this.ref(battle), {participants: arrayRemove(...userIds)});
  }

  callOff(battle: HouseBattle) {
    this.usage.act('house-battle-calloff');
    return deleteDoc(this.ref(battle));
  }

  // A sale of `units` to each buyer (or its undo, units < 0) at `at`.
  onSale(product: Pick<Product, 'category'>, units: number, buyerIds: string[], at = Date.now()) {
    let battles: HouseBattle[];
    try {
      battles = this.battles();
    } catch {
      return;
    }
    for (const {battle, userIds} of houseMoves(battles, product, units, buyerIds, at)) {
      // Resident ids as field paths, whatever characters an old id has.
      const [first, ...rest] = userIds.flatMap(id => [new FieldPath('scores', id), increment(units)]);
      updateDoc(this.ref(battle), first as FieldPath, rest[0], ...rest.slice(1)).catch(() => undefined);
    }
  }

  private ref(battle: HouseBattle) {
    return doc(kitchenCollection(this.auth.currentKitchenId, 'houseBattles'), battle.id);
  }
}
