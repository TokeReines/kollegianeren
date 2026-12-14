import {Timestamp} from 'firebase/firestore';
import {BattleState, battleState} from './kollegiet';
import {User, byRoom} from './user';

// A party with guests (kitchens/{kid}/parties/{id}, docs/fest.md). While it is on, the guests stand
// on the buy page and buy under their own name, on their host's bill: an ordinary purchase on the
// host, with the party and the guest on it (and the party's title, so Regnskab can say why after
// the party is gone). The guests' drinks are the host's, in Regnskab, Statistik and the battles.
//
// The party is the host's overview: what each guest has bought, so the host can get it back from
// them, and a tick for who has paid. What each has bought is counted on the party (tally), in the
// sale's batch. Stopped, it stays with its names until someone deletes it; the purchases stay.
export const PARTY_TITLE_MAX = 80;
export const GUEST_NAME_MAX = 40;
export const PARTY_GUESTS_MAX = 60;
// From start to end, at most.
export const PARTY_MAX_HOURS = 72;
// The parties the panel shows at once: on, or stopped within this many days. Older ones are read
// when someone opens "Tidligere fester".
export const PARTY_RECENT_DAYS = 31;
// A stopped party this old asks whether everyone has paid, so it can be deleted. Only a reminder:
// nothing is deleted by itself, as the host may still be owed.
export const PARTY_STALE_DAYS = 90;

export interface PartyGuest {
  name: string;
  // The resident who brought them, and whose bill they buy on.
  hostId: string;
}

// What a guest has bought at the party so far.
export interface PartyTally {
  units: number;
  kr: number;
}

export interface Party {
  id: string;
  title: string;
  from: Timestamp;
  to: Timestamp;
  // Per guest id (newGuestId).
  guests: Record<string, PartyGuest>;
  tally: Record<string, PartyTally>;
  // The guests who have paid their host back, ticked by the host: a list to remember by, not money
  // the kitchen counts.
  paid: Record<string, Timestamp | null>;
  createdAt: Timestamp;
}

// A guest as a buyer on the buy page.
export interface GuestBuyer {
  partyId: string;
  partyTitle: string;
  guestId: string;
  name: string;
  hostId: string;
}

// A party starts when it is made, so it is never upcoming: a screen whose clock is behind the
// server's still shows the guests at once.
export function partyState(p: Pick<Party, 'from' | 'to'>, now = Date.now()): BattleState {
  return battleState({from: Timestamp.fromMillis(0), to: p.to}, now);
}

// Letters and digits only: it is part of a field path.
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
  // Has paid the host back (the host's tick).
  paid: boolean;
}

export function guestRow(party: Pick<Party, 'guests' | 'tally' | 'paid'>, id: string): GuestRow {
  const g = party.guests[id], t = party.tally?.[id];
  return {id, name: g?.name ?? '', hostId: g?.hostId ?? '', units: Number(t?.units) || 0, kr: round(Number(t?.kr) || 0), paid: id in (party.paid ?? {})};
}

// Bought something that still counts (not all of it taken back).
export function hasBought(row: Pick<GuestRow, 'units' | 'kr'>): boolean {
  return row.units > 0 || Math.abs(row.kr) >= 0.005;
}

export interface PartySums {
  guests: number;
  units: number;
  // Bought by the guests; paid back to their hosts (ticked); not yet.
  kr: number;
  paid: number;
  owed: number;
}

export function sumGuests(rows: GuestRow[]): PartySums {
  const sums: PartySums = {guests: rows.length, units: 0, kr: 0, paid: 0, owed: 0};
  for (const r of rows) {
    sums.units += r.units;
    sums.kr += r.kr;
    sums[r.paid ? 'paid' : 'owed'] += r.kr;
  }
  return {...sums, kr: round(sums.kr), paid: round(sums.paid), owed: round(sums.owed)};
}

export function partySums(party: Pick<Party, 'guests' | 'tally' | 'paid'>): PartySums {
  return sumGuests(Object.keys(party.guests ?? {}).map(id => guestRow(party, id)));
}

export interface HostGroup<R = Pick<User, 'id' | 'name' | 'room'>> {
  hostId: string;
  // Null when the resident is no longer on the buy page (moved out).
  host: R | null;
  guests: GuestRow[];
  sums: PartySums;
}

// The guests under their hosts: hosts by room, a host who has moved out last, guests by name.
export function hostGroups<R extends Pick<User, 'id' | 'name' | 'room'>>(party: Pick<Party, 'guests' | 'tally' | 'paid'>, residents: R[]): HostGroup<R>[] {
  const byId = new Map(residents.map(r => [r.id, r]));
  const groups = new Map<string, HostGroup<R>>();
  for (const id of Object.keys(party.guests ?? {})) {
    const row = guestRow(party, id);
    const group = groups.get(row.hostId) ?? {hostId: row.hostId, host: byId.get(row.hostId) ?? null, guests: [], sums: sumGuests([])};
    group.guests.push(row);
    groups.set(row.hostId, group);
  }
  const list = [...groups.values()];
  for (const g of list) {
    g.guests.sort((a, b) => a.name.localeCompare(b.name, 'da'));
    g.sums = sumGuests(g.guests);
  }
  return list.sort((a, b) => (a.host ? 0 : 1) - (b.host ? 0 : 1) || (a.host && b.host ? byRoom(a.host, b.host) : 0)
    || a.hostId.localeCompare(b.hostId));
}

// Stopped long ago: the card asks whether everyone has paid, so it can go.
export function partyStale(party: Pick<Party, 'to'>, now = Date.now()): boolean {
  return party.to.toMillis() < now - PARTY_STALE_DAYS * 864e5;
}

// The guests on the buy page right now: those of the parties that are on, by name.
export function liveGuests(parties: Party[], now = Date.now()): GuestBuyer[] {
  return parties.filter(p => partyState(p, now) === 'live')
    .flatMap(p => Object.entries(p.guests ?? {}).map(([guestId, g]) => ({partyId: p.id, partyTitle: p.title, guestId, name: g.name, hostId: g.hostId})))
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

// A guest's purchase: on the host, with the party and the guest on it.
export function isGuestPurchase(p: {party?: string | null, guest?: string | null}): boolean {
  return !!p.party && !!p.guest;
}

// "72,00", as Danes write kroner.
const kroner = (n: number) => n.toLocaleString('da-DK', {minimumFractionDigits: 2, maximumFractionDigits: 2});

// Fills {name}, {party}, {units}, {kr} and the like into a text.
function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (all, key: string) => key in values ? String(values[key]) : all);
}

// The host's message to one guest, to paste into a chat: what they bought on the host's bill.
// To a friend, so by first name ("Hej Mads"). `t` gives the texts.
export function guestMessage(row: Pick<GuestRow, 'name' | 'units' | 'kr'>, partyTitle: string, t: (key: string) => string): string {
  return fill(t('PARTY_MESSAGE'), {name: row.name.split(' ')[0], party: partyTitle, units: row.units, kr: kroner(row.kr)});
}

// A party as plain text, for a group chat: per host the guests who bought something, what each
// bought and who has paid, and the sums. Only the groups given: one host's, or all of them.
// `date` is the party's day as the reader writes it.
export function partySummary(title: string, date: string, groups: HostGroup[], t: (key: string) => string): string {
  const sum = (s: PartySums) => fill(t('PARTY_SUMMARY_SUM'), {units: s.units, kr: kroner(s.kr)})
    + (s.owed >= 0.005 ? ` · ${fill(t('PARTY_SUMMARY_OWED'), {kr: kroner(s.owed)})}` : s.kr >= 0.005 ? ` · ${t('PARTY_SUMMARY_ALL_PAID')}` : '');
  const blocks = groups.map(g => {
    const host = g.host ? `${g.host.room} ${g.host.name}`.trim() : t('PARTY_HOST_GONE');
    const guests = g.guests.filter(hasBought).map(r => fill(t('PARTY_SUMMARY_GUEST'), {name: r.name, units: r.units, kr: kroner(r.kr)})
      + (r.paid ? ` ✅ ${t('PARTY_PAID_ME')}` : ''));
    return [fill(t('PARTY_SUMMARY_HOST'), {host}), '', ...(guests.length ? guests : [t('PARTY_NOTHING')]), '', sum(g.sums)].join('\n');
  });
  const total = groups.length > 1 ? [`${t('PARTY_SUMMARY_TOTAL')} ${sum(sumGuests(groups.flatMap(g => g.guests)))}`] : [];
  return [`🎉 ${title}, ${date}`, ...blocks, ...total].join('\n\n');
}
