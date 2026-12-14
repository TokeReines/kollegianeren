import {Timestamp} from 'firebase/firestore';
import {Purchase} from '../../interfaces/purchase';
import {dayName} from '../stats/stats';

export interface AccountRow {
  userId: string;
  name: string;
  room: string;
  // Kroner for the period.
  total: number;
  // Per product name: units bought, and kroner.
  units: Record<string, number>;
  kr: Record<string, number>;
  // The parties at which guests bought on this resident's bill, by title.
  parties: string[];
}

export interface Accounts {
  rows: AccountRow[];
  // Product names that were bought in the period, alphabetically.
  products: string[];
  // Column sums for the totals row.
  sums: {units: Record<string, number>, kr: Record<string, number>, total: number, allUnits: number, purchases: number};
}

// A purchase, or several of one product by one resident on one day added up (`n` purchases, from
// the summary, with its `day`). A purchase read live has its timestamp instead.
// A party guest's has the party and the guest on it (interfaces/party.ts), from the summary too.
export type Bought = Pick<Purchase, 'userId' | 'userName' | 'userRoom' | 'productName' | 'amount' | 'price' | 'party' | 'partyTitle' | 'guest'>
  & {n?: number, day?: string, timestamp?: Timestamp | null};

// The Danish day ("2026-10-01") a line belongs to; '' when it cannot be told.
export function dayOf(p: Bought): string {
  return p.day ?? (p.timestamp ? dayName(p.timestamp.toDate()) : '');
}

// Product names that differ only in capitals or spaces ("Grøn Tuborg", "Grøn tuborg ") are one product.
export const productKey = (name: string) => String(name ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('da');

// Per product key, the spelling to show: the one used last.
export function productLabels(purchases: Bought[]): Map<string, string> {
  const labels = new Map<string, {name: string, day: string}>();
  for (const p of purchases) {
    const key = productKey(p.productName), day = dayOf(p), seen = labels.get(key);
    if (!seen || day >= seen.day) {
      labels.set(key, {name: String(p.productName ?? '').trim().replace(/\s+/g, ' '), day});
    }
  }
  return new Map([...labels].map(([k, v]) => [k, v.name]));
}

// To the øre, half up. Prices that are not whole øre (85 kr. a crate of 24) can make a sum land
// exactly on half an øre, and adding in another order puts it a hair either side of it: the
// tolerance, far below any real difference, rounds both the same way.
const round = (n: number) => Math.round(n * 100 + 1e-4) / 100;

// Who bought how much of what: one row per resident, one column per product, and a total.
export function accounts(purchases: Bought[]): Accounts {
  const byUser = new Map<string, Omit<AccountRow, 'parties'> & {at: string, parties: Set<string>}>();
  const labels = productLabels(purchases);
  const products = new Set<string>();
  const sums: Accounts['sums'] = {units: {}, kr: {}, total: 0, allUnits: 0, purchases: 0};
  for (const p of purchases) {
    sums.purchases += p.n ?? 1;
    const day = dayOf(p), name = labels.get(productKey(p.productName)) ?? p.productName;
    const row = byUser.get(p.userId) ?? {userId: p.userId, name: p.userName, room: '', total: 0, units: {}, kr: {}, at: day, parties: new Set<string>()};
    if (p.party && p.partyTitle) {
      row.parties.add(p.partyTitle);
    }
    // A resident who changed name or room shows as they were last.
    if (!byUser.has(p.userId) || day >= row.at) {
      row.name = p.userName;
      row.room = p.userRoom == null ? '' : String(p.userRoom);
      row.at = day;
    }
    const amount = Number(p.amount) || 0, price = Number(p.price) || 0;
    row.units[name] = (row.units[name] ?? 0) + amount;
    row.kr[name] = (row.kr[name] ?? 0) + price;
    row.total += price;
    sums.units[name] = (sums.units[name] ?? 0) + amount;
    sums.kr[name] = (sums.kr[name] ?? 0) + price;
    sums.total += price;
    sums.allUnits += amount;
    byUser.set(p.userId, row);
    products.add(name);
  }
  const rows: AccountRow[] = [...byUser.values()].map(r => ({
    userId: r.userId, name: r.name, room: r.room, total: round(r.total), units: r.units,
    kr: Object.fromEntries(Object.entries(r.kr).map(([k, v]) => [k, round(v)])), parties: [...r.parties].sort((a, b) => a.localeCompare(b, 'da')),
  }));
  sums.total = round(sums.total);
  sums.kr = Object.fromEntries(Object.entries(sums.kr).map(([k, v]) => [k, round(v)]));
  return {rows, products: [...products].sort((a, b) => a.localeCompare(b, 'da')), sums};
}

// Regnskab's nightly summary (ops/lib/accounts-summary.js), kitchens/{kid}/summaries/accounts-YYYY-MM:
// per Danish day ("2026-10-01") and resident id, the name and room on their first purchase that
// day and per product name [units, kroner, purchases]. Complete from the day `since`, up to and
// including the purchase at `through`; purchases taken back up to `removedThrough` are left out.
type SummaryLines = Record<string, [number, number, number]>;
export interface AccountsMonth {
  // `f`: of those, party guests' purchases, per "party|guest" (ops/lib/accounts-summary.js).
  days: Record<string, Record<string, {n: string | null, r: string, p: SummaryLines, f?: Record<string, {t: string, p: SummaryLines}>}>>;
  since: string;
  through: Timestamp;
  removedThrough: Timestamp;
}

// A purchase taken back, as the app notes it in kitchens/{kid}/removed/{purchaseId}. A guest's has
// the party and the guest.
export interface Removed {
  userId: string;
  party?: string;
  guest?: string;
  productName: string | null;
  amount: number;
  price: number | null;
  timestamp: Timestamp;
  removedAt: Timestamp;
}

// The months ("2026-10") a period touches.
export function monthsOf(from: Date, to: Date): string[] {
  const months: string[] = [];
  for (let d = new Date(from.getFullYear(), from.getMonth(), 1); d <= to; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    months.push(dayName(d).slice(0, 7));
  }
  return months;
}

// The period from the summary's days, less what was taken back since the summary was made, plus
// the purchases after `through`: the same accounts as from every purchase in the period. One line
// per resident, product and day, so the export can list the days, and party guests' purchases on
// lines of their own, with the party and the guest, so the export can list the parties.
// Timestamps compare by valueOf(), which keeps Firestore's microseconds.
export function fromSummary(months: AccountsMonth[], from: Date, to: Date, after: Bought[], removed: Removed[]): Bought[] {
  const first = dayName(from), last = dayName(to);
  const {through, removedThrough} = months[0];
  const lines = new Map<string, Bought & {n: number}>();
  for (const m of months) {
    for (const day of Object.keys(m.days).sort()) {
      if (day < first || day > last) {
        continue;
      }
      for (const [userId, u] of Object.entries(m.days[day])) {
        const add = (productName: string, [units, kr, n]: [number, number, number], party?: {party: string, guest: string, partyTitle: string}) => {
          const key = `${userId}\n${productName}\n${day}\n${party ? `${party.party}|${party.guest}` : ''}`;
          const line = lines.get(key) ?? {userId, userName: u.n ?? '', userRoom: u.r, productName, amount: 0, price: 0, n: 0, day, ...party};
          line.amount += units;
          line.price += kr;
          line.n += n;
          lines.set(key, line);
        };
        // The guests' part of each total on lines of their own, and the rest as the resident's.
        const rest = Object.fromEntries(Object.entries(u.p).map(([name, l]) => [name, [...l] as [number, number, number]]));
        for (const [key, f] of Object.entries(u.f ?? {})) {
          const [party, guest] = key.split('|');
          for (const [productName, l] of Object.entries(f.p)) {
            add(productName, l, {party, guest, partyTitle: f.t});
            const r = rest[productName];
            if (r) {
              r[0] -= l[0];
              r[1] -= l[1];
              r[2] -= l[2];
            }
          }
        }
        for (const [productName, l] of Object.entries(rest)) {
          add(productName, l);
        }
      }
    }
  }
  for (const r of removed) {
    const day = dayName(r.timestamp.toDate());
    if (r.timestamp.valueOf() > through.valueOf() || r.removedAt.valueOf() <= removedThrough.valueOf() || day < first || day > last) {
      continue;
    }
    // The line of that day; failing that (a day told apart differently), any of that resident and product.
    const party = r.party && r.guest ? `${r.party}|${r.guest}` : '';
    const line = lines.get(`${r.userId}\n${r.productName}\n${day}\n${party}`)
      ?? [...lines.values()].find(l => l.userId === r.userId && l.productName === r.productName && (l.party && l.guest ? `${l.party}|${l.guest}` : '') === party && l.n > 0)
      ?? [...lines.values()].find(l => l.userId === r.userId && l.productName === r.productName && l.n > 0);
    if (line) {
      line.amount -= Number(r.amount) || 0;
      line.price -= Number(r.price) || 0;
      line.n--;
    }
  }
  return [...[...lines.values()].filter(l => l.n > 0), ...after];
}

// Who has paid for a period: kitchens/{kid}/settlements/{from}_{to}, per resident the kroner they
// paid (what they owed when it was ticked) and when. Only for exactly that period.
export interface Settlement {
  from: string;
  to: string;
  paid?: Record<string, {kr: number, at: Timestamp | null}>;
}

// The end of the newest period with at least one resident marked paid, or null.
export function lastSettled(settlements: Settlement[]): string | null {
  return settlements.filter(s => Object.keys(s.paid ?? {}).length).map(s => s.to).sort().at(-1) ?? null;
}

// From the day after the last settled period to today; null when that period has not ended yet.
export function sinceSettled(settledTo: string | null, now = new Date()): {from: Date, to: Date} | null {
  if (!settledTo) {
    return null;
  }
  const [y, m, d] = settledTo.split('-').map(Number);
  const from = new Date(y, m - 1, d + 1), to = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return from <= to ? {from, to} : null;
}

export function settlementId(from: Date, to: Date): string {
  return `${dayName(from)}_${dayName(to)}`;
}

// "1.234,50", as Danes write kroner.
export const kroner = (n: number) => n.toLocaleString('da-DK', {minimumFractionDigits: 2, maximumFractionDigits: 2});

// The message for one resident, to paste into a chat: what they owe for the period and where to pay
// it, or what they have to get back. `t` gives the texts, with {name}, {period}, {kr} and {number}.
export function paymentMessage(row: Pick<AccountRow, 'name' | 'total'>, period: string, mobilePay: string,
                               t: (key: string) => string): string {
  const fill = (key: string) => t(key).replace('{name}', row.name).replace('{period}', period)
    .replace('{kr}', kroner(Math.abs(row.total))).replace('{number}', mobilePay);
  if (row.total < 0) {
    return fill('ACCOUNTING_MESSAGE_CREDIT');
  }
  return [fill('ACCOUNTING_MESSAGE_OWE'), mobilePay.trim() ? fill('ACCOUNTING_MESSAGE_PAY') : '', t('ACCOUNTING_MESSAGE_THANKS')]
    .filter(Boolean).join(' ');
}

export type Period = 'thisMonth' | 'lastMonth' | 'last30' | 'thisYear';

// The first and last day of a named period.
export function periodRange(period: Period, now = new Date()): {from: Date, to: Date} {
  const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
  switch (period) {
    case 'thisMonth': return {from: new Date(y, m, 1), to: new Date(y, m, d)};
    case 'lastMonth': return {from: new Date(y, m - 1, 1), to: new Date(y, m, 0)};
    case 'last30': return {from: new Date(y, m, d - 29), to: new Date(y, m, d)};
    case 'thisYear': return {from: new Date(y, 0, 1), to: new Date(y, m, d)};
  }
}

export type TableCell = string | number | Date | null;

export interface Table {
  header: string[];
  rows: TableCell[][];
  footer: TableCell[];
  // Which columns are kroner (two decimals in Excel).
  kr?: boolean[];
}

// The sums of the rows shown (after a search or "Mangler at betale"), for the totals row.
export function sumRows(rows: AccountRow[]): Pick<Accounts['sums'], 'units' | 'kr' | 'total'> {
  const sums = {units: {} as Record<string, number>, kr: {} as Record<string, number>, total: 0};
  for (const r of rows) {
    for (const [p, n] of Object.entries(r.units)) {
      sums.units[p] = (sums.units[p] ?? 0) + n;
    }
    for (const [p, kr] of Object.entries(r.kr)) {
      sums.kr[p] = (sums.kr[p] ?? 0) + kr;
    }
    sums.total += r.total;
  }
  return {units: sums.units, total: round(sums.total), kr: Object.fromEntries(Object.entries(sums.kr).map(([k, v]) => [k, round(v)]))};
}

// Whether a resident matches the search on Regnskab (name or room).
export function matchesSearch(row: Pick<AccountRow, 'name' | 'room'>, term: string): boolean {
  return `${row.name} ${row.room}`.toLocaleLowerCase('da').includes(term.trim().toLocaleLowerCase('da'));
}

// A period can be marked paid once it has ended. One that ends today (Sidste 30 dage, Denne måned,
// I år) is a different period tomorrow, and the ticks are kept per exact period.
export function periodEnded(to: Date, now = new Date()): boolean {
  return to < new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

// The accounts as a plain table: counts or kroner per product, then the total in kroner. The totals
// row adds up the rows given, so an export of some residents sums to what it shows.
export function toTable(a: Accounts, show: 'units' | 'kr', labels: {name: string, room: string, total: string, sum: string}): Table {
  const cell = (values: Record<string, number>, p: string) => values[p] ?? null;
  const sums = sumRows(a.rows);
  return {
    header: [labels.name, labels.room, ...a.products, labels.total],
    rows: a.rows.map(r => [r.name, r.room, ...a.products.map(p => cell(show === 'units' ? r.units : r.kr, p)), r.total]),
    footer: [labels.sum, '', ...a.products.map(p => cell(show === 'units' ? sums.units : sums.kr, p)), sums.total],
    kr: [false, false, ...a.products.map(() => show === 'kr'), true],
  };
}

// CSV the way Danish Excel opens it: semicolons, decimal commas, UTF-8 with a byte order mark.
export function toCsv(t: Table): string {
  const field = (v: TableCell) => {
    if (v === null) {
      return '';
    }
    if (v instanceof Date) {
      return `${v.getUTCDate()}.${v.getUTCMonth() + 1}.${v.getUTCFullYear()}`;
    }
    const s = typeof v === 'number' ? String(v).replace('.', ',') : v;
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [t.header, ...t.rows, t.footer].map(row => row.map(field).join(';')).join('\r\n') + '\r\n';
}

// The Excel file's other sheets. `t` gives the column names; the rows are the residents shown.
// Dates in tables are calendar days at midnight UTC: Excel has no time zones, and the file writer
// reads a date as UTC, so a local midnight would show as the day before.
export function calendarDay(d: Date): Date {
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
}

// What each product sold for in the period, what it cost at today's purchase price, and the margin.
// `retail` is the purchase price per unit by product key (productKey), where the product has one.
export function productTable(rows: AccountRow[], products: string[], retail: Map<string, number>, t: (key: string) => string): Table {
  const sums = sumRows(rows);
  const lines = products.filter(p => sums.units[p] || sums.kr[p]).map(p => {
    const each = retail.get(productKey(p)) ?? null, units = sums.units[p] ?? 0, kr = sums.kr[p] ?? 0;
    const cost = each === null ? null : round(each * units);
    return [p, units, kr, each, cost, cost === null ? null : round(kr - cost)] as TableCell[];
  });
  const total = (i: number) => lines.some(l => l[i] !== null) ? round(lines.reduce((s, l) => s + (Number(l[i]) || 0), 0)) : null;
  return {
    header: [t('ACCOUNTING_COL_PRODUCT'), t('ACCOUNTING_COL_UNITS'), t('ACCOUNTING_COL_REVENUE'), t('ACCOUNTING_COL_RETAIL_EACH'),
      t('ACCOUNTING_COL_RETAIL'), t('ACCOUNTING_COL_MARGIN')],
    rows: lines,
    footer: [t('ACCOUNTING_SUM'), lines.reduce((s, l) => s + Number(l[1]), 0), total(2), null, total(4), total(5)],
    kr: [false, false, true, true, true, true],
  };
}

// Every day's purchases per resident and product, with the residents as they are named now.
export function dayTable(purchases: Bought[], rows: AccountRow[], t: (key: string) => string): Table {
  const who = new Map(rows.map(r => [r.userId, r]));
  const labels = productLabels(purchases);
  const lines = new Map<string, {day: string, row: AccountRow, product: string, units: number, kr: number}>();
  for (const p of purchases) {
    const row = who.get(p.userId);
    if (!row) {
      continue;
    }
    const day = dayOf(p), product = labels.get(productKey(p.productName)) ?? p.productName;
    const key = `${day}\n${p.userId}\n${product}`;
    const line = lines.get(key) ?? {day, row, product, units: 0, kr: 0};
    line.units += Number(p.amount) || 0;
    line.kr += Number(p.price) || 0;
    lines.set(key, line);
  }
  const sorted = [...lines.values()].filter(l => l.units || l.kr).sort((a, b) => a.day.localeCompare(b.day)
    || a.row.room.localeCompare(b.row.room, 'da', {numeric: true}) || a.row.name.localeCompare(b.row.name, 'da') || a.product.localeCompare(b.product, 'da'));
  const date = (day: string) => {
    const [y, m, d] = day.split('-').map(Number);
    return day ? new Date(Date.UTC(y, m - 1, d)) : null;
  };
  return {
    header: [t('ACCOUNTING_COL_DATE'), t('NAME'), t('ROOM'), t('ACCOUNTING_COL_PRODUCT'), t('ACCOUNTING_COL_UNITS'), t('ACCOUNTING_COL_AMOUNT')],
    rows: sorted.map(l => [date(l.day), l.row.name, l.row.room, l.product, l.units, round(l.kr)]),
    footer: [t('ACCOUNTING_SUM'), '', '', '', sorted.reduce((s, l) => s + l.units, 0), round(sorted.reduce((s, l) => s + l.kr, 0))],
    kr: [false, false, false, false, false, true],
  };
}

// The parties at which guests bought on residents' bills: per party and host, the day it started,
// how many guests, and what they bought. From the purchases, so it holds after a party is deleted.
// Only the hosts among the rows (the residents shown).
export function partyTable(purchases: Bought[], rows: AccountRow[], t: (key: string) => string): Table {
  const who = new Map(rows.map(r => [r.userId, r]));
  const lines = new Map<string, {day: string, title: string, row: AccountRow, guests: Set<string>, units: number, kr: number}>();
  for (const p of purchases) {
    const row = who.get(p.userId);
    if (!row || !p.party) {
      continue;
    }
    const key = `${p.party}\n${p.userId}`, day = dayOf(p);
    const line = lines.get(key) ?? {day, title: p.partyTitle ?? '', row, guests: new Set<string>(), units: 0, kr: 0};
    if (day && (!line.day || day < line.day)) {
      line.day = day;
    }
    if (p.guest) {
      line.guests.add(p.guest);
    }
    line.units += Number(p.amount) || 0;
    line.kr += Number(p.price) || 0;
    lines.set(key, line);
  }
  const sorted = [...lines.values()].filter(l => l.units || l.kr).sort((a, b) => a.day.localeCompare(b.day) || a.title.localeCompare(b.title, 'da')
    || a.row.room.localeCompare(b.row.room, 'da', {numeric: true}) || a.row.name.localeCompare(b.row.name, 'da'));
  const date = (day: string) => {
    const [y, m, d] = day.split('-').map(Number);
    return day ? new Date(Date.UTC(y, m - 1, d)) : null;
  };
  return {
    header: [t('ACCOUNTING_COL_DATE'), t('ACCOUNTING_COL_PARTY'), t('NAME'), t('ROOM'), t('ACCOUNTING_COL_GUESTS'), t('ACCOUNTING_COL_UNITS'), t('ACCOUNTING_COL_AMOUNT')],
    rows: sorted.map(l => [date(l.day), l.title, l.row.name, l.row.room, l.guests.size, l.units, round(l.kr)]),
    footer: [t('ACCOUNTING_SUM'), '', '', '', sorted.reduce((s, l) => s + l.guests.size, 0), sorted.reduce((s, l) => s + l.units, 0),
      round(sorted.reduce((s, l) => s + l.kr, 0))],
    kr: [false, false, false, false, false, false, true],
  };
}

// Who has paid for the period and what is still missing; residents with nothing to settle are left out.
export function paymentTable(rows: AccountRow[], paid: Settlement['paid'], t: (key: string) => string): Table {
  const owing = rows.filter(r => r.total !== 0);
  const lines = owing.map(r => {
    const p = paid?.[r.userId];
    return [r.name, r.room, r.total, p ? p.kr : null, p?.at ? calendarDay(p.at.toDate()) : null, p ? round(r.total - p.kr) : r.total] as TableCell[];
  });
  const sum = (i: number) => round(lines.reduce((s, l) => s + (Number(l[i]) || 0), 0));
  return {
    header: [t('NAME'), t('ROOM'), t('ACCOUNTING_TOTAL_KR'), t('ACCOUNTING_COL_PAID_KR'), t('ACCOUNTING_COL_PAID_AT'), t('ACCOUNTING_COL_OUTSTANDING')],
    rows: lines,
    footer: [t('ACCOUNTING_SUM'), '', sum(2), sum(3), null, sum(5)],
    kr: [false, false, true, true, false, true],
  };
}
