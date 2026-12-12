import {Timestamp} from 'firebase/firestore';
import {BattleState, battleState, during} from './kollegiet';
import {ProductCategory} from './product';
import {User} from './user';

// A battle inside the kitchen (kitchens/{kid}/houseBattles/{id}): resident against resident, on
// what they buy while it is on. Only residents who take part are counted and shown. Never seen
// by other kitchens.
export const HOUSE_WHO = ['all', 'chosen', 'open'] as const;
// all: everyone who buys. chosen: picked when it is started. open: residents sign up themselves.
export type HouseWho = typeof HOUSE_WHO[number];
// What counts: every product, or the products of one category.
export type HouseCategory = 'all' | ProductCategory;

export interface HouseBattle {
  id: string;
  title: string;
  category: HouseCategory;
  from: Timestamp;
  to: Timestamp;
  who: HouseWho;
  // Resident ids. chosen: as picked. open: who has signed up. all: not used.
  participants: string[];
  // Units bought per resident id while it is on, moved by the tablet next to each sale.
  scores: Record<string, number>;
  createdAt: Timestamp;
}

export type HouseBattleFields = Pick<HouseBattle, 'title' | 'category' | 'from' | 'to' | 'who' | 'participants'>;

export const HOUSE_PARTICIPANTS_MAX = 200;
// How long a finished one stays in the kitchen's list of battles.
export const HOUSE_KEPT_DAYS = 7;

export function houseState(b: Pick<HouseBattle, 'from' | 'to'>, now = Date.now()): BattleState {
  return battleState(b, now);
}

export function takesPart(b: Pick<HouseBattle, 'who' | 'participants'>, userId: string): boolean {
  return b.who === 'all' || b.participants.includes(userId);
}

export function houseCounts(b: Pick<HouseBattle, 'category'>, product: {category?: string | null}): boolean {
  return b.category === 'all' || product.category === b.category;
}

// What a sale (units > 0 per buyer) or its undo (units < 0) at `at` moves: per battle that is on,
// the buyers who take part.
export function houseMoves(battles: HouseBattle[], product: {category?: string | null}, units: number, buyerIds: string[], at: number):
  {battle: HouseBattle, userIds: string[]}[] {
  if (!units) {
    return [];
  }
  return battles.filter(b => during(b, at) && houseCounts(b, product))
    .map(battle => ({battle, userIds: buyerIds.filter(id => takesPart(battle, id))}))
    .filter(m => m.userIds.length > 0);
}

export interface HouseRow<R = Pick<User, 'id' | 'name' | 'room'>> {
  userId: string;
  resident: R;
  score: number;
  rank: number;
}

// The standings. chosen and open: everyone taking part, also at 0. all: those who have bought.
// A resident no longer on the buy page (moved out) is left out. Equal scores share a place.
export function houseBoard<R extends Pick<User, 'id' | 'name' | 'room'>>(
  b: Pick<HouseBattle, 'who' | 'participants' | 'scores'>, residents: R[]): HouseRow<R>[] {
  const known = new Map(residents.map(r => [r.id, r]));
  const scores = b.scores ?? {};
  const ids = b.who === 'all' ? Object.keys(scores).filter(id => scores[id] > 0) : b.participants;
  const rows = [...new Set(ids)].flatMap(id => {
    const resident = known.get(id);
    return resident ? [{userId: id, resident, score: Math.max(0, scores[id] ?? 0), rank: 0}] : [];
  }).sort((x, y) => y.score - x.score || x.resident.name.localeCompare(y.resident.name, 'da'));
  rows.forEach((r, i) => r.rank = i > 0 && rows[i - 1].score === r.score ? rows[i - 1].rank : i + 1);
  return rows;
}

// Residents who may still sign up for an open one.
export function canSignUp(b: Pick<HouseBattle, 'who' | 'participants' | 'to'>, residents: Pick<User, 'id'>[], now = Date.now()): string[] {
  return b.who === 'open' && now < b.to.toMillis() ? residents.map(r => r.id).filter(id => !b.participants.includes(id)) : [];
}
