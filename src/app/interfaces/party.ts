import {Timestamp} from 'firebase/firestore';
import {BattleState, battleState} from './kollegiet';
import {User, byRoom} from './user';

// A party with guests (kitchens/{kid}/parties/{id}, docs/fest.md). While it is on, the guests stand
// on the buy page and buy under their own name. Their purchases are ordinary purchases, booked on
// one shared line, "Gæster" (GUESTS_ID), with the party and the guest on them, so no resident pays
// for them by mistake and no guest's name ends up in Regnskab, the backup or Statistik. What each
// guest has bought is counted on the party (tally), in the same batch as the purchase.
//
// Afterwards each guest is settled on the party: paid to the kitchen, or moved to the host's bill
// (a pair of lines in purchases, see moveLines). Once everyone is, the party is closed, which
// deletes it and the guests' names with it.
export const GUESTS_ID = 'guests';
// The name on the shared line, as Regnskab, its Excel file and the nightly summary show it.
export const GUESTS_NAME = 'Gæster';

export const PARTY_TITLE_MAX = 80;
export const GUEST_NAME_MAX = 40;
export const PARTY_GUESTS_MAX = 60;
// From start to end, at most.
export const PARTY_MAX_HOURS = 72;

export interface PartyGuest {
  name: string;
  // The resident who brought them.
  hostId: string;
}

// What a guest has bought at the party so far.
export interface PartyTally {
  units: number;
  kr: number;
}

// paid: the guest paid the kitchen. host: moved to the host's bill in Regnskab. `kr` is what was
// settled, so purchases made or taken back afterwards show as a difference.
export type SettledHow = 'paid' | 'host';
export interface PartySettled {
  how: SettledHow;
  kr: number;
  at: Timestamp | null;
}

export interface Party {
  id: string;
  title: string;
  from: Timestamp;
  to: Timestamp;
  // Per guest id (newGuestId).
  guests: Record<string, PartyGuest>;
  tally: Record<string, PartyTally>;
  settled: Record<string, PartySettled>;
  createdAt: Timestamp;
}

// A guest as a buyer on the buy page.
export interface GuestBuyer {
  partyId: string;
  guestId: string;
  name: string;
}

export function partyState(p: Pick<Party, 'from' | 'to'>, now = Date.now()): BattleState {
  return battleState(p, now);
}

// Letters and digits only: it is part of a field path and of a product id (moveProductId).
export function newGuestId(random: () => number = Math.random): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from({length: 8}, () => chars[Math.floor(random() * chars.length)]).join('');
}

// The id a guest has among the buyers chosen on the buy page, next to the residents' ids.
export function guestKey(partyId: string, guestId: string): string {
  return `guest:${partyId}:${guestId}`;
}

// To the øre, half up (as Regnskab).
const round = (n: number) => Math.round(n * 100 + 1e-4) / 100;

export interface GuestRow {
  id: string;
  name: string;
  hostId: string;
  units: number;
  kr: number;
  settled: PartySettled | null;
  // Kroner not settled: everything, or what was bought (or taken back, negative) since.
  open: number;
}

export function guestRow(party: Pick<Party, 'guests' | 'tally' | 'settled'>, id: string): GuestRow {
  const g = party.guests[id], t = party.tally?.[id], s = party.settled?.[id] ?? null;
  const units = Number(t?.units) || 0, kr = round(Number(t?.kr) || 0);
  return {id, name: g?.name ?? '', hostId: g?.hostId ?? '', units, kr, settled: s, open: round(kr - (s?.kr ?? 0))};
}

// A guest is done with when there is nothing left open: settled in full, or nothing bought.
export function isSettled(row: Pick<GuestRow, 'open'>): boolean {
  return Math.abs(row.open) < 0.005;
}

export interface HostGroup<R = Pick<User, 'id' | 'name' | 'room'>> {
  hostId: string;
  // Null when the resident is no longer on the buy page (moved out).
  host: R | null;
  guests: GuestRow[];
}

// The guests under their hosts: hosts by room, a host who has moved out last, guests by name.
export function hostGroups<R extends Pick<User, 'id' | 'name' | 'room'>>(party: Pick<Party, 'guests' | 'tally' | 'settled'>, residents: R[]): HostGroup<R>[] {
  const byId = new Map(residents.map(r => [r.id, r]));
  const groups = new Map<string, HostGroup<R>>();
  for (const id of Object.keys(party.guests ?? {})) {
    const row = guestRow(party, id);
    const group = groups.get(row.hostId) ?? {hostId: row.hostId, host: byId.get(row.hostId) ?? null, guests: []};
    group.guests.push(row);
    groups.set(row.hostId, group);
  }
  const list = [...groups.values()];
  list.forEach(g => g.guests.sort((a, b) => a.name.localeCompare(b.name, 'da')));
  return list.sort((a, b) => (a.host ? 0 : 1) - (b.host ? 0 : 1) || (a.host && b.host ? byRoom(a.host, b.host) : 0)
    || a.hostId.localeCompare(b.hostId));
}

export interface PartySums {
  guests: number;
  units: number;
  // Bought by the guests, paid to the kitchen, moved to hosts, and still open.
  kr: number;
  paid: number;
  moved: number;
  open: number;
}

export function partySums(party: Pick<Party, 'guests' | 'tally' | 'settled'>): PartySums {
  const sums: PartySums = {guests: 0, units: 0, kr: 0, paid: 0, moved: 0, open: 0};
  for (const id of Object.keys(party.guests ?? {})) {
    const row = guestRow(party, id);
    sums.guests++;
    sums.units += row.units;
    sums.kr += row.kr;
    sums.paid += row.settled?.how === 'paid' ? row.settled.kr : 0;
    sums.moved += row.settled?.how === 'host' ? row.settled.kr : 0;
    sums.open += row.open;
  }
  return {...sums, kr: round(sums.kr), paid: round(sums.paid), moved: round(sums.moved), open: round(sums.open)};
}

// A party can be closed (deleted, names and all) once nothing is open. One nobody bought at can
// always go.
export function canClose(party: Pick<Party, 'guests' | 'tally' | 'settled'>): boolean {
  return Object.keys(party.guests ?? {}).every(id => isSettled(guestRow(party, id)));
}

// Nothing bought at it that still counts: no purchase, or all of them taken back, and nobody settled.
// Such a party can be deleted by anyone; there is nothing to settle.
export function partyUnused(party: Pick<Party, 'tally' | 'settled'>): boolean {
  return !Object.keys(party.settled ?? {}).length
    && Object.values(party.tally ?? {}).every(t => !Number(t.units) && Math.abs(Number(t.kr) || 0) < 0.005);
}

// The guests on the buy page right now: those of the parties that are on, by name.
export function liveGuests(parties: Party[], now = Date.now()): GuestBuyer[] {
  return parties.filter(p => partyState(p, now) === 'live')
    .flatMap(p => Object.entries(p.guests ?? {}).map(([guestId, g]) => ({partyId: p.id, guestId, name: g.name})))
    .sort((a, b) => a.name.localeCompare(b.name, 'da'));
}

// A guest's name among the others at the party: trimmed, and not one already there (two Emils are
// told apart by whoever adds the second). Null when it cannot be used.
export function guestName(party: Pick<Party, 'guests'> | null, name: string): string | null {
  const clean = name.trim().replace(/\s+/g, ' ').slice(0, GUEST_NAME_MAX);
  const taken = Object.values(party?.guests ?? {}).some(g => g.name.toLocaleLowerCase('da') === clean.toLocaleLowerCase('da'));
  return clean && !taken ? clean : null;
}

// A party starts when it is made and runs until someone stops it: no end to guess beforehand, and
// no guests gone from the buy page at midnight while they are still drinking. In case nobody stops
// it, it stops by itself at the first noon at least 12 hours on: after the night, never during it.
export function autoEnd(from: number): number {
  const end = new Date(from);
  end.setHours(12, 0, 0, 0);
  while (end.getTime() - from < 12 * 3600e3) {
    end.setDate(end.getDate() + 1);
  }
  return end.getTime();
}

// Stopped too early: open again until the next auto end, within PARTY_MAX_HOURS of the start (the
// rules' limit). Null once that is past: then it is a new party.
export function reopenEnd(party: Pick<Party, 'from'>, now = Date.now()): number | null {
  const end = Math.min(autoEnd(now), party.from.toMillis() + PARTY_MAX_HOURS * 3600e3);
  return end > now + 60e3 ? end : null;
}

// A guest moved to the host's bill is a pair of lines in purchases under this product id: the
// amount on the host, and the same amount off the guests' line, so the kitchen's total is as before.
// Not sales: Statistik, the battles and the stock leave them out (isGuestMove).
export const MOVE_PRODUCT = 'Gæst ved fest';
export function moveProductId(partyId: string, guestId: string): string {
  return `fest-${partyId}-${guestId}`;
}

export function isGuestMove(p: {productId?: string | null}): boolean {
  return String(p.productId ?? '').startsWith('fest-');
}

// A guest's own purchase (not a move line): it has the party and the guest on it.
export function isGuestPurchase(p: {userId?: string | null, party?: string | null}): boolean {
  return p.userId === GUESTS_ID && !!p.party;
}

export interface MoveLine {
  productId: string;
  productName: string;
  amount: number;
  price: number;
  userId: string;
  userName: string;
  userRoom: string | null;
}

export function moveLines(partyId: string, guestId: string, kr: number, host: Pick<User, 'id' | 'name' | 'room'>): MoveLine[] {
  const line = {productId: moveProductId(partyId, guestId), productName: MOVE_PRODUCT};
  return [
    {...line, amount: 1, price: round(kr), userId: host.id, userName: host.name, userRoom: host.room ?? null},
    {...line, amount: 0, price: -round(kr), userId: GUESTS_ID, userName: GUESTS_NAME, userRoom: null},
  ];
}

// "72,00", as Danes write kroner.
const kroner = (n: number) => n.toLocaleString('da-DK', {minimumFractionDigits: 2, maximumFractionDigits: 2});

// The message to a guest, to paste into a chat: what they bought and where to pay. `t` gives the
// texts, with {name}, {party}, {units}, {kr} and {number}.
export function guestMessage(row: Pick<GuestRow, 'name' | 'units' | 'open'>, partyTitle: string, mobilePay: string, t: (key: string) => string): string {
  const fill = (key: string) => t(key).replace('{name}', row.name).replace('{party}', partyTitle).replace('{units}', String(row.units))
    .replace('{kr}', kroner(row.open)).replace('{number}', mobilePay.trim());
  return [fill('PARTY_MESSAGE_OWE'), mobilePay.trim() ? fill('PARTY_MESSAGE_PAY') : '', t('PARTY_MESSAGE_THANKS')].filter(Boolean).join(' ');
}

// Kroner still open on the kitchen's parties, for Regnskab's line of guests.
export function openOnParties(parties: Party[]): number {
  return round(parties.reduce((sum, p) => sum + partySums(p).open, 0));
}
