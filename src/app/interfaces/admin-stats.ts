import {Timestamp} from 'firebase/firestore';
import {millis} from '../time';
import {LOW_STOCK_DEFAULT, Shrink, lastMonths, shrinkByMonth} from './product';

// adminStats/latest, written once a day by ops/admin-stats.js: how each kitchen uses the app, as
// numbers. No residents' names and nothing per resident.
export interface AdminStats {
  at: Timestamp;
  // Firestore use per quota day (Pacific time), oldest first.
  usage: {day: string, reads: number, writes: number, deletes: number}[];
  // The deployed build (main bundle hash); null when the site could not be fetched.
  build?: string | null;
  kitchens: KitchenStats[];
  // The maker's own use of the app, apart from the kitchens.
  makerUsage?: KitchenUsage | null;
  // What the job itself read.
  reads: number;
}

export interface KitchenStats {
  id: string;
  name: string;
  createdAt: Timestamp | null;
  // From the last purchase: the new buy page moves the sold counter, the 2019 build does not.
  app: 'new' | 'old' | null;
  // build: what the login last opened (null on the 2019 build, which does not report), and whether
  // that is the deployed one.
  // locked: the screens locked to buying with the login (Lås til køb), when each was locked, oldest
  // first; missing before locks were reported.
  logins: {role: string, created: Timestamp | null, lastActive: Timestamp | null,
    build?: string | null, loadedAt?: Timestamp | null, latest?: boolean | null, locked?: Timestamp[]}[];
  residents: {total: number, active: number, movedOut: number, anonymised: number};
  products: AdminProduct[];
  // Missing before parties were counted.
  parties?: KitchenParties;
  purchases: {today: number, last7: number, prev7: number, last30: number, lastAt: Timestamp | null};
  meals: {eaten30: number, eaters30: number, cooks30: number, upcoming: number, lastBookedAt: Timestamp | null};
  messages: {total: number, lastAt: Timestamp | null, lastFrom: 'kitchen' | 'maker' | null};
  invites: {open: number, used: number};
  residentLinks: number;
  // What the app counted (interfaces/usage.ts); missing before the counting started.
  usage?: KitchenUsage;
}

// lowStock and shrink: missing before the stock was summed up.
export interface AdminProduct {
  name: string;
  price: number | null;
  retailPrice: number | null;
  stock: number | null;
  lowStock?: number | null;
  sold: number | null;
  active: boolean;
  shrink?: Record<string, number> | null;
}

// The kitchen's parties (docs/fest.md) as sums, no names: live now; started in the last 30 days, with
// their guests and what those bought (units, kr.); and over all the parties still there, the guests
// who have bought something their host has not ticked as paid back, and how much.
export interface KitchenParties {
  total: number;
  live: number;
  last30: number;
  guests30: number;
  units30: number;
  kr30: number;
  owedGuests: number;
  owedKr: number;
}

// The kitchen's stock, for the products in the fridge whose stock it follows: how many, those at or
// below their warning, those sold out, and the svind this month and the one before. Null when it
// follows none.
export interface StockStatus {
  tracked: number;
  low: number;
  soldOut: number;
  // Products out of the fridge whose stock is still followed.
  trackedOff: number;
  shrink: Shrink;
  shrinkPrev: Shrink;
}

export function stockStatus(products: AdminProduct[], now = new Date()): StockStatus | null {
  const tracked = products.filter(p => typeof p.stock === 'number');
  if (!tracked.length) {
    return null;
  }
  const on = tracked.filter(p => p.active);
  const [shrinkPrev, shrink] = shrinkByMonth(tracked.map(p => ({shrink: p.shrink ?? undefined, price: p.price ?? 0, retailPrice: p.retailPrice})),
    lastMonths(now, 2));
  return {
    tracked: on.length,
    low: on.filter(p => p.stock! > 0 && lowStock(p)).length,
    soldOut: on.filter(p => p.stock! <= 0).length,
    trackedOff: tracked.length - on.length,
    shrink: {units: shrink.units, kr: shrink.kr},
    shrinkPrev: {units: shrinkPrev.units, kr: shrinkPrev.kr},
  };
}

// At or below the product's warning (as the Varer page warns), sold out included.
export function lowStock(p: AdminProduct): boolean {
  return typeof p.stock === 'number' && p.stock <= (p.lowStock ?? LOW_STOCK_DEFAULT);
}

// The kitchen's screens locked to buying now, over all its logins: when each was locked, oldest first.
export function lockedScreens(k: KitchenStats): Timestamp[] {
  return k.logins.flatMap(l => l.locked ?? []).sort((a, b) => millis(a) - millis(b));
}

export interface UsageCounts {
  v: Record<string, number>;
  a: Record<string, number>;
  // Documents read by "page|collection|open, live or get"; missing before the read meter.
  r?: Record<string, number>;
}

// Per kind of login (t: tablet, m: owner or treasurer) over 7 and 30 days; the 30 days' views and
// actions by hour (0 to 23), and the total of each day ("2026-10-02").
export interface KitchenUsage {
  d7: {t: UsageCounts, m: UsageCounts};
  d30: {t: UsageCounts, m: UsageCounts};
  hours: number[];
  days: Record<string, number>;
}

// Change against the week before, in whole percent; null when there is nothing to compare with.
export function trend(now: number, before: number): number | null {
  return before ? Math.round((now - before) / before * 100) : null;
}

// The latest a login of the kitchen was used, or its last purchase if later.
export function lastActive(k: KitchenStats): number {
  return Math.max(0, millis(k.purchases.lastAt), ...k.logins.map(l => millis(l.lastActive)));
}

export interface AdminSummary {
  kitchens: number;
  // Bought something in the last 7 days.
  inUse: number;
  onNewApp: number;
  purchases7: number;
  purchasesTrend: number | null;
  meals30: number;
  eaters30: number;
  foodClubKitchens: number;
  // Right now: parties on, and screens locked to buying.
  partiesLive: number;
  lockedScreens: number;
  // Kitchens that follow the stock of something in the fridge, and those with something low or sold out.
  stockKitchens: number;
  stockLowKitchens: number;
}

export function summarise(kitchens: KitchenStats[]): AdminSummary {
  const sum = (f: (k: KitchenStats) => number) => kitchens.reduce((n, k) => n + f(k), 0);
  const purchases7 = sum(k => k.purchases.last7);
  const stocks = kitchens.map(k => stockStatus(k.products)).filter(s => !!s);
  return {
    kitchens: kitchens.length,
    inUse: kitchens.filter(k => k.purchases.last7 > 0).length,
    onNewApp: kitchens.filter(k => k.app === 'new').length,
    purchases7,
    purchasesTrend: trend(purchases7, sum(k => k.purchases.prev7)),
    meals30: sum(k => k.meals.eaten30),
    eaters30: sum(k => k.meals.eaters30),
    foodClubKitchens: kitchens.filter(k => k.meals.eaten30 + k.meals.upcoming > 0).length,
    partiesLive: sum(k => k.parties?.live ?? 0),
    lockedScreens: sum(k => lockedScreens(k).length),
    stockKitchens: stocks.filter(s => s.tracked).length,
    stockLowKitchens: stocks.filter(s => s.low + s.soldOut).length,
  };
}

export type UsagePeriod = 'd7' | 'd30';
export type UsageWho = 'all' | 't' | 'm';

export interface UsageCell {
  // For the chosen logins; t and m for the tooltip.
  n: number;
  t: number;
  m: number;
  // 0 to 4 against the kitchen that uses it most, -1 when not used.
  level: number;
}

export interface UsageRow {
  key: string;
  total: number;
  cells: UsageCell[];
}

// Pages or actions (keys) by kitchen, most used first; keys nobody used go in `unused`. Keys a
// newer build counts and this one does not know are listed too, after the known ones.
export function usageGrid(kitchens: KitchenStats[], keys: readonly string[], kind: 'v' | 'a' | 'r', period: UsagePeriod,
                          who: UsageWho): {rows: UsageRow[], unused: string[]} {
  const seen = new Set(kitchens.flatMap(k => ['t', 'm'].flatMap(w => Object.keys(k.usage?.[period][w as 't' | 'm'][kind] ?? {}))));
  const all = [...keys, ...[...seen].filter(k => !keys.includes(k)).sort()];
  const rows = all.map(key => {
    const cells = kitchens.map(k => {
      const u = k.usage?.[period];
      const t = u?.t[kind]?.[key] ?? 0;
      const m = u?.m[kind]?.[key] ?? 0;
      return {t, m, n: who === 't' ? t : who === 'm' ? m : t + m, level: -1};
    });
    const max = Math.max(0, ...cells.map(c => c.n));
    for (const c of cells) {
      c.level = c.n ? Math.min(4, Math.ceil(c.n / max * 5) - 1) : -1;
    }
    return {key, total: cells.reduce((s, c) => s + c.n, 0), cells};
  });
  return {
    rows: rows.filter(r => r.total).sort((a, b) => b.total - a.total),
    unused: rows.filter(r => !r.total).map(r => r.key),
  };
}

// All kitchens' counts by hour of the day (30 days).
export function usageHours(kitchens: KitchenStats[]): number[] {
  const hours = new Array<number>(24).fill(0);
  for (const k of kitchens) {
    k.usage?.hours.forEach((n, h) => hours[h] += n);
  }
  return hours;
}

// All kitchens' counts per day, oldest first, for the days that have any; the first is when
// counting started.
export function usageDays(kitchens: KitchenStats[]): {day: string, n: number}[] {
  const days = new Map<string, number>();
  for (const k of kitchens) {
    for (const [day, n] of Object.entries(k.usage?.days ?? {})) {
      days.set(day, (days.get(day) ?? 0) + n);
    }
  }
  return [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, n]) => ({day, n}));
}
