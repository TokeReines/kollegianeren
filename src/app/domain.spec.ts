import {Timestamp} from 'firebase/firestore';
import {accounts, matchesSearch, periodEnded, periodRange, sumRows, toCsv, toTable} from './components/accounting/accounting';
import {isBillLine} from './interfaces/meal';
import {authErrorKey, errorKey, resetLooksSent} from './interfaces/errors';
import {canTakeBack} from './interfaces/purchase';
import {LOCK_CODE, hashLockCode, lockWait, lockedFor, parseLock} from './interfaces/lock';
import {parseDanishDate} from './date-adapter';
import {notBlank} from './validators';
import {FormControl} from '@angular/forms';
import {computeStats, heatLevel, periodStart} from './components/stats/stats';
import {AVATAR_BACKGROUNDS, avatarBackground, initials, tone} from './components/shared/resident-avatar.component';
import {kitchenKey} from './interfaces/kitchen';
import {inviteLink, isOpen, newCode} from './interfaces/invite';
import {newestFirst, toThreads} from './interfaces/message';
import {byName, fitsStock, isLowStock, lacksBeer, lastMonths, margin, monthKey, shrinkByMonth, shrinkByProduct, shrinkCount, stockLeft, tracksStock} from './interfaces/product';
import {byRoom} from './interfaces/user';
import {AdminProduct, KitchenStats, lastActive, lockedScreens, stockStatus, summarise as summariseKitchens, trend} from './interfaces/admin-stats';
import {computeFoodStats} from './components/stats/food-stats';
import {Meal, MealTag, atTime, closeHours, closeHoursFor, dayKey, isoWeek, newMeal, signupOpen, weekDays, weekStart} from './interfaces/meal';
import {byMonth, isDueForAnonymising, summarise} from './services/residency';
import {sortValue} from './table-sort';
import {describeSale, joinNames, productOrder} from './components/buy-page/basket';
import {kr, krInput, parseKr} from './format';
import {millis} from './time';

const at = (y: number, m: number, d: number, h = 20) => Timestamp.fromDate(new Date(y, m - 1, d, h));

const product = {id: 'p', name: 'Tuborg', price: 7, retailPrice: 4.9, image: '', clId: '', active: true};

describe('products', () => {
  it('margin is sale price minus cost, null without a cost', () => {
    expect(margin(product)).toBeCloseTo(2.1);
    expect(margin({...product, retailPrice: null})).toBeNull();
  });

  it('stock is tracked only when it is a number, and low at 5 or below by default', () => {
    expect(tracksStock(product)).toBe(false);
    expect(isLowStock({...product, stock: 5})).toBe(true);
    expect(isLowStock({...product, stock: 6})).toBe(false);
    expect(isLowStock({...product, stock: 6, lowStock: 10})).toBe(true);
    expect(isLowStock({...product, stock: null})).toBe(false);
  });

  it('sorts names the Danish way', () => {
    expect(['Øl', 'Cola', 'Æble'].map(name => ({name})).sort(byName).map(p => p.name)).toEqual(['Cola', 'Æble', 'Øl']);
  });

  it('what is left of tracked stock is never below 0, and unknown when not tracked', () => {
    expect(stockLeft({stock: 96})).toBe(96);
    expect(stockLeft({stock: 0})).toBe(0);
    expect(stockLeft({stock: -3})).toBe(0);
    expect(stockLeft({stock: null})).toBeNull();
    expect(stockLeft({})).toBeNull();
  });

  it('names months the way svind is kept, and counts back across a new year', () => {
    expect(monthKey(new Date(2026, 0, 31, 23, 59))).toBe('2026-01');
    expect(lastMonths(new Date(2027, 1, 15), 4)).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
  });

  it('adds up svind per month and per product, at cost price, most missing first', () => {
    const beer = {id: 'b', name: 'Øl', price: 7, retailPrice: 4, shrink: {'2026-11': -10, '2026-12': -2}};
    const cola = {id: 'c', name: 'Cola', price: 6, retailPrice: null, shrink: {'2026-12': 3}};
    const water = {id: 'w', name: 'Vand', price: 5, retailPrice: 2};
    const months = ['2026-11', '2026-12'];
    expect(shrinkByMonth([beer, cola, water], months)).toEqual([
      {month: '2026-11', units: -10, kr: -40},
      {month: '2026-12', units: 1, kr: 10},
    ]);
    expect(shrinkByProduct([beer, cola, water], months)).toEqual([
      {id: 'b', name: 'Øl', units: -12, kr: -48},
      {id: 'c', name: 'Cola', units: 3, kr: 18},
    ]);
    expect(shrinkByProduct([beer], ['2026-10'])).toEqual([]);
  });

  it('an Optælling counts against the stock seen when it was typed, and only whole numbers on followed stock', () => {
    const beer = {id: 'b', stock: 18, price: 7, retailPrice: 4};
    const cola = {id: 'c', stock: 5, price: 6, retailPrice: null};
    const juice = {id: 'j', stock: null, price: 5, retailPrice: 2};
    // The beer was at 20 when counted; two have been sold since, and stay sold.
    const result = shrinkCount([beer, cola, juice], {b: {raw: '17', seen: 20}, c: {raw: ' 6 ', seen: 5}, j: {raw: '3', seen: 0}});
    expect(result.rows.map(r => [r.product.id, r.counted, r.delta])).toEqual([['b', 17, -3], ['c', 6, 1]]);
    expect(result.units).toBe(-2);
    expect(result.kr).toBe(-6);
    expect(shrinkCount([beer], {b: {raw: '1,5', seen: 20}}).rows).toEqual([]);
    expect(shrinkCount([beer], {b: {raw: '', seen: 20}}).rows).toEqual([]);
  });

  it('a sale fits what is left: amount times buyers, never beyond, anything without stock', () => {
    expect(fitsStock({stock: 6}, 2, 3)).toBe(true);
    expect(fitsStock({stock: 5}, 2, 3)).toBe(false);
    expect(fitsStock({stock: 3}, 3, 0)).toBe(true);
    expect(fitsStock({stock: 3}, 4, 0)).toBe(false);
    expect(fitsStock({stock: 0}, 1, 1)).toBe(false);
    expect(fitsStock({stock: -2}, 1, 1)).toBe(false);
    expect(fitsStock({stock: null}, 99, 9)).toBe(true);
    expect(fitsStock({}, 99, 9)).toBe(true);
  });
});

describe('food club', () => {
  const dinner = at(2026, 10, 2, 18);
  const meal = (hoursBefore: number, askCook = false) => ({date: dinner, closesAt: Timestamp.fromMillis(dinner.toMillis() - hoursBefore * 3.6e6), askCook});

  it('sign-up is open until it closes, and never when people ask the cook', () => {
    const dayBefore = at(2026, 10, 1, 17).toMillis();
    expect(signupOpen(meal(24), dayBefore)).toBe(true);
    expect(signupOpen(meal(24), at(2026, 10, 1, 18).toMillis())).toBe(false);
    expect(signupOpen(meal(24, true), dayBefore)).toBe(false);
  });

  it('finds the closing choice a meal was made with', () => {
    expect(closeHours(meal(48))).toBe(48);
    expect(closeHours(meal(0))).toBe(0);
    expect(closeHours(meal(11))).toBe(12);
  });

  it('books a day with only the cook, closing 24 hours before 18:30', () => {
    // A day well ahead: a dinner whose closing time has passed is clamped.
    const m = newMeal(new Date(2036, 9, 2, 11), 'u1');
    expect(m.date.toDate()).toEqual(new Date(2036, 9, 2, 18, 30));
    expect(closeHours(m)).toBe(24);
    expect(m.menu).toBe('');
  });

  it('pages by week, Monday to Sunday, days before today as history', () => {
    const today = new Date(2026, 8, 30, 11); // a Wednesday
    expect(weekStart(today)).toEqual(new Date(2026, 8, 28));
    expect(weekStart(today, 1)).toEqual(new Date(2026, 9, 5));
    expect(weekStart(new Date(2026, 9, 4))).toEqual(new Date(2026, 8, 28)); // Sunday
    const friday = {date: at(2026, 10, 2, 18), menu: 'y'} as Meal;
    const days = weekDays([friday], weekStart(today), today);
    expect(days.map(d => d.day.getDate())).toEqual([28, 29, 30, 1, 2, 3, 4]);
    expect(days.map(d => d.meals.length)).toEqual([0, 0, 0, 0, 1, 0, 0]);
    expect(days.map(d => d.past)).toEqual([true, true, false, false, false, false, false]);
    expect(weekDays([], weekStart(today, -1), today).every(d => d.past)).toBe(true);
  });

  it('keys a meal by its local day, one meal a day', () => {
    expect(dayKey(new Date(2026, 9, 1, 23, 30))).toBe('2026-10-01');
    expect(dayKey(new Date(2026, 11, 31, 0, 5))).toBe('2026-12-31');
  });

  it('counts eaten meals per day, weekday, tag and resident', () => {
    const m = (d: number, cooks: string[], signups: string[], tags: MealTag[] = []) => ({date: at(2026, 9, d, 18), cooks, signups, tags});
    const from = new Date(2026, 8, 21);
    const s = computeFoodStats([
      m(22, ['a'], ['a', 'b', 'c'], ['vegan']),
      m(24, ['a', 'b'], ['a', 'b', 'c', 'd', 'e'], ['vegan', 'glutenFree']),
      m(29, ['c'], ['c']), // not eaten yet
    ], from, 7, at(2026, 9, 27, 12).toMillis());
    expect(s.totals).toEqual({meals: 2, eaters: 8, perMeal: 4, cooks: 2, dayShare: 2 / 7});
    expect(s.daily.map(d => d.eaters)).toEqual([0, 3, 0, 5, 0, 0, 0]);
    expect(s.daily[3].cooks).toEqual(['a', 'b']);
    expect(s.weekdays[1]).toEqual({weekday: 1, meals: 1, eaters: 3}); // Tuesday
    expect(s.tags).toEqual([{tag: 'vegan', meals: 2}, {tag: 'glutenFree', meals: 1}]);
    expect(s.people['a']).toEqual({ate: 2, cooked: 2, guests: 8});
    expect(s.people['b']).toEqual({ate: 2, cooked: 1, guests: 5}); // shared the second one
    expect(s.people['c']).toEqual({ate: 2, cooked: 0, guests: 0}); // their own food club is still to come
    expect(s.people['e']).toEqual({ate: 1, cooked: 0, guests: 0});
  });

  it('never books a dinner with its sign-up already closed', () => {
    const now = new Date(2026, 8, 30, 16, 1).getTime();
    const hoursBefore = (m: {date: Timestamp, closesAt: Timestamp}) => (m.date.toMillis() - m.closesAt.toMillis()) / 3.6e6;
    expect(hoursBefore(newMeal(new Date(2026, 8, 30), 'u1', now))).toBe(0); // tonight: open until we eat
    expect(hoursBefore(newMeal(new Date(2026, 9, 1), 'u1', now))).toBe(24); // tomorrow 18:30: 24 hours still fits
    expect(closeHoursFor(new Date(2026, 9, 1, 12), 24, now)).toBe(12); // tomorrow at noon: 24 hours has passed
    expect(closeHoursFor(new Date(2026, 9, 5, 18), 48, now)).toBe(48);
    expect(closeHoursFor(new Date(2026, 8, 29, 18), 24, now)).toBe(24); // history keeps its choice
  });

  it('numbers weeks as Danish calendars do', () => {
    expect(isoWeek(new Date(2026, 9, 1))).toBe(40);
    expect(isoWeek(new Date(2026, 0, 1))).toBe(1);
    expect(isoWeek(new Date(2027, 0, 1))).toBe(53);
  });

  it('puts the dinner time on the chosen day', () => {
    expect(atTime(new Date(2026, 9, 2, 0, 0), '18:30')).toEqual(new Date(2026, 9, 2, 18, 30));
  });
});

describe('admin overview', () => {
  const k = (name: string, last7: number, prev7: number, app: 'new' | 'old' | null, eaten30 = 0, upcoming = 0) => ({
    id: name, name, createdAt: null, app, logins: [{role: 'owner', created: null, lastActive: at(2026, 9, 30, 12)}],
    residents: {total: 20, active: 18, movedOut: 2, anonymised: 0}, products: [],
    purchases: {today: 0, last7, prev7, last30: last7 * 4, lastAt: at(2026, 9, 30, 20)},
    meals: {eaten30, eaters30: eaten30 * 8, cooks30: eaten30, upcoming, lastBookedAt: null},
    messages: {total: 0, lastAt: null, lastFrom: null}, invites: {open: 0, used: 0}, residentLinks: 0,
  }) as KitchenStats;

  it('sums the kitchens, and compares the week with the one before', () => {
    const s = summariseKitchens([k('Ny2', 120, 100, 'new', 2, 1), k('Ny7', 80, 100, 'old'), k('Gl3', 0, 0, 'old')]);
    expect(s).toEqual({kitchens: 3, inUse: 2, onNewApp: 1, purchases7: 200, purchasesTrend: 0, meals30: 2, eaters30: 16, foodClubKitchens: 1,
      partiesLive: 0, lockedScreens: 0, stockKitchens: 0, stockLowKitchens: 0});
    expect(trend(120, 100)).toBe(20);
    expect(trend(5, 0)).toBeNull();
  });

  it('a kitchen was last active at its last login or purchase, whichever is later', () => {
    expect(lastActive(k('Ny2', 1, 1, null))).toBe(at(2026, 9, 30, 20).toMillis());
  });

  const product = (stock: number | null, extra: Partial<AdminProduct> = {}): AdminProduct =>
    ({name: 'Øl', price: 10, retailPrice: 6, stock, sold: 0, active: true, ...extra});

  it('sums the stock a kitchen follows: low, sold out and this month\'s svind against the last', () => {
    const now = new Date(2026, 11, 14);
    expect(stockStatus([product(null)], now)).toBeNull();
    const st = stockStatus([
      product(40, {shrink: {'2026-12': -2, '2026-11': -5}}),
      product(3),
      product(5, {lowStock: 2}),
      product(0, {retailPrice: null, shrink: {'2026-12': -1}}),
      product(12, {active: false}),
    ], now);
    expect(st).toEqual({tracked: 4, low: 1, soldOut: 1, trackedOff: 1, shrink: {units: -3, kr: -22}, shrinkPrev: {units: -5, kr: -30}});
  });

  it('counts the screens locked to buying over all logins, oldest first, and what is on now', () => {
    const t = (ms: number) => Timestamp.fromMillis(ms);
    const ny2 = {...k('Ny2', 1, 1, null), logins: [
      {role: 'owner', created: null, lastActive: null, locked: [t(300)]},
      {role: 'treasurer', created: null, lastActive: null, locked: [t(100), t(200)]},
      {role: 'tablet', created: null, lastActive: null},
    ], products: [product(2)], parties: {total: 3, live: 1, last30: 2, guests30: 9, units30: 30, kr30: 300, owedGuests: 2, owedKr: 40}};
    expect(lockedScreens(ny2).map(x => x.toMillis())).toEqual([100, 200, 300]);
    const s = summariseKitchens([ny2, k('Ny7', 1, 1, null)]);
    expect([s.partiesLive, s.lockedScreens, s.stockKitchens, s.stockLowKitchens]).toEqual([1, 3, 1, 1]);
  });
});

describe('residents', () => {
  it('sorts rooms as numbers', () => {
    expect(['710', '99', '701'].map(room => ({room})).sort(byRoom).map(u => u.room)).toEqual(['99', '701', '710']);
  });

  it('makes initials and a stable colour', () => {
    expect(initials('Anna Holm')).toBe('AH');
    expect(initials('Beboer 230')).toBe('B2');
    expect(initials('bo')).toBe('B');
    // A name typed by hand, as a party guest's is: letters and digits only, never half an emoji.
    expect(initials('<b>Emil</b> 🍺')).toBe('B');
    expect(initials('Åse 🎉 Ørum')).toBe('ÅØ');
    expect(initials('🍺')).toBe('?');
    expect(initials('  ')).toBe('?');
    expect(tone('Anna Holm')).toBe(tone('Anna Holm'));
    expect([0, 1, 2]).toContain(tone('x'));
  });

  it('is due for anonymising 12 months after moving out, once', () => {
    const now = new Date(2026, 8, 29).getTime();
    const user = {id: 'u', name: 'A', kitchen: 'k', room: '1', image: '', clId: '', active: false};
    expect(isDueForAnonymising({...user, movedOutAt: at(2025, 9, 28)}, now)).toBe(true);
    expect(isDueForAnonymising({...user, movedOutAt: at(2025, 10, 1)}, now)).toBe(false);
    expect(isDueForAnonymising({...user, movedOutAt: at(2025, 1, 1), anonymisedAt: at(2026, 2, 1)}, now)).toBe(false);
    expect(isDueForAnonymising(user, now)).toBe(false);
  });

  it('sums this month and the last 12 months', () => {
    const now = new Date(2026, 8, 29);
    const s = summarise([{price: 10, timestamp: at(2026, 9, 2)}, {price: 5, timestamp: at(2026, 3, 1)}, {price: 100, timestamp: at(2024, 1, 1)}], now);
    expect(s).toEqual({thisMonth: 10, last12Months: 15, purchases: 3});
  });

  it('groups a tab into this month and the five before it', () => {
    const rows = byMonth([{price: 14, amount: 2, timestamp: at(2026, 9, 1)}, {price: 7, amount: 1, timestamp: at(2026, 7, 3)}], new Date(2026, 8, 29));
    expect(rows).toHaveLength(6);
    expect(rows[0]).toMatchObject({kr: 14, count: 2});
    expect(rows[2]).toMatchObject({kr: 7, count: 1});
  });
});

describe('accounting', () => {
  it('has one row per resident, units per product, and a rounded total', () => {
    const p = (userId: string, productName: string, amount: number, price: number) =>
      ({userId, userName: userId.toUpperCase(), userRoom: '701', productName, amount, price});
    const a = accounts([p('a', 'Tuborg', 1, 7), p('a', 'Tuborg', 2, 14), p('a', 'Cola', 1, 6.1), p('b', 'Cola', 1, 6)]);
    expect(a.products).toEqual(['Cola', 'Tuborg']);
    expect(a.rows.find(r => r.userId === 'a')).toMatchObject({name: 'A', total: 27.1, units: {Tuborg: 3, Cola: 1}});
    expect(a.rows).toHaveLength(2);
  });

  it('keeps a product named like a column apart from the columns', () => {
    const a = accounts([{userId: 'a', userName: 'A', userRoom: null, productName: 'total', amount: 2, price: 10}]);
    expect(a.rows[0]).toMatchObject({total: 10, room: '', units: {total: 2}});
  });
});

describe('accounting periods and export', () => {
  const now = new Date(2026, 8, 29, 15);
  it('names periods by their first and last day', () => {
    expect(periodRange('thisMonth', now)).toEqual({from: new Date(2026, 8, 1), to: new Date(2026, 8, 29)});
    expect(periodRange('lastMonth', now)).toEqual({from: new Date(2026, 7, 1), to: new Date(2026, 7, 31)});
    expect(periodRange('last30', now)).toEqual({from: new Date(2026, 7, 31), to: new Date(2026, 8, 29)});
    expect(periodRange('thisYear', now)).toEqual({from: new Date(2026, 0, 1), to: new Date(2026, 8, 29)});
    expect(periodRange('lastMonth', new Date(2026, 0, 10))).toEqual({from: new Date(2025, 11, 1), to: new Date(2025, 11, 31)});
  });

  const a = accounts([
    {userId: 'a', userName: 'Anna; "A"', userRoom: '701', productName: 'Tuborg', amount: 2, price: 14},
    {userId: 'b', userName: 'Bo', userRoom: '702', productName: 'Cola', amount: 1, price: 6.5},
  ]);
  const labels = {name: 'Navn', room: 'Værelse', total: 'I alt, kr.', sum: 'I alt'};

  it('sums every column for the totals row', () => {
    expect(a.sums).toMatchObject({total: 20.5, allUnits: 3, purchases: 2, units: {Tuborg: 2, Cola: 1}, kr: {Tuborg: 14, Cola: 6.5}});
  });

  it('tables counts or kroner, with the total in kroner last', () => {
    expect(toTable(a, 'units', labels).rows[0]).toEqual(['Anna; "A"', '701', null, 2, 14]);
    expect(toTable(a, 'kr', labels).rows[1]).toEqual(['Bo', '702', 6.5, null, 6.5]);
    expect(toTable(a, 'units', labels).footer).toEqual(['I alt', '', 1, 2, 20.5]);
  });

  it('writes CSV for Danish Excel: BOM, semicolons, decimal commas, quoting', () => {
    const csv = toCsv(toTable(a, 'kr', labels));
    expect(csv.startsWith('﻿Navn;Værelse;Cola;Tuborg;I alt, kr.\r\n')).toBe(true);
    expect(csv).toContain('"Anna; ""A""";701;;14;14\r\n');
    expect(csv).toContain('Bo;702;6,5;;6,5\r\n');
    expect(csv.endsWith('I alt;;6,5;14;20,5\r\n')).toBe(true);
  });
});

describe('statistics', () => {
  it('starts the period at midnight, days - 1 days back', () => {
    expect(periodStart(7, new Date(2026, 8, 29, 15))).toEqual(new Date(2026, 8, 23));
  });

  it('totals, ranks products, fills every day and counts by weekday and hour', () => {
    const from = new Date(2026, 8, 23);
    const purchase = (d: number, h: number, productId: string, productName: string, amount: number, price: number, userId = 'u1') =>
      ({timestamp: at(2026, 9, d, h), productId, productName, amount, price, userId});
    const s = computeStats([
      purchase(28, 21, 'p1', 'Tuborg', 2, 14),
      purchase(28, 21, 'p2', 'Cola', 1, 6, 'u2'),
      purchase(29, 12, 'p1', 'Tuborg', 1, 7),
    ], from, 7, new Map([['p1', 4]]));
    expect(s.totals).toEqual({kr: 27, purchases: 3, units: 4, buyers: 2, profit: 27 - 6 - 12});
    expect(s.products.map(p => p.name)).toEqual(['Tuborg', 'Cola']);
    expect(s.daily).toHaveLength(7);
    expect(s.daily[5]).toMatchObject({kr: 20, purchases: 2});
    expect(s.heat[0][21]).toBe(2); // 28 September 2026 is a Monday
  });

  it('has no profit without cost prices, and level -1 for empty cells', () => {
    const s = computeStats([], new Date(2026, 8, 1), 3, new Map());
    expect(s.totals.profit).toBeNull();
    expect(heatLevel(0, [1, 2, 3, 4])).toBe(-1);
    expect(heatLevel(5, [1, 2, 3, 4])).toBe(4);
    expect(heatLevel(1, [1, 2, 3, 4])).toBe(0);
  });
});

describe('invites and kitchens', () => {
  it('makes codes without look-alike characters', () => {
    const code = newCode(200);
    expect(code).toHaveLength(200);
    expect(code).not.toMatch(/[0O1Il]/);
    expect(inviteLink('abc')).toMatch(/\/register\?invite=abc$/);
  });

  it('is open until used or expired', () => {
    const invite = {id: 'x', kitchenId: 'k', role: 'tablet' as const, createdBy: 'o', createdAt: at(2026, 9, 1), expiresAt: at(2026, 9, 15), usedBy: null, usedAt: null};
    expect(isOpen(invite, new Date(2026, 8, 10).getTime())).toBe(true);
    expect(isOpen(invite, new Date(2026, 8, 20).getTime())).toBe(false);
    expect(isOpen({...invite, usedBy: 'someone'}, new Date(2026, 8, 10).getTime())).toBe(false);
  });

  it('treats Gl4, Gamle 4 and gamle4 as one kitchen', () => {
    expect(kitchenKey('Gl4')).toBe(kitchenKey('Gamle 4'));
    expect(kitchenKey('Ml8')).toBe(kitchenKey('Mellemste 8'));
    expect(kitchenKey('Ny 2')).toBe(kitchenKey('ny2'));
  });

  it('groups messages into threads, newest first, counting unread', () => {
    const m = (kitchenId: string, day: number, seenByMaker: boolean) =>
      ({id: `${kitchenId}${day}`, kitchenId, text: 't', from: 'kitchen' as const, createdAt: at(2026, 9, day), seenByMaker, seenByKitchen: true});
    const threads = toThreads([{id: 'a', name: 'Ny2'}, {id: 'c', name: 'Gl8'}, {id: 'd', name: 'Ml5'}, {id: 'e', name: ''}],
      [m('a', 1, true), m('b', 5, false), m('a', 3, false)]);
    // Kitchens nobody has written with yet come last, by name, so the maker can write first; a
    // kitchen without a name is not listed.
    expect(threads.map(t => t.kitchenName)).toEqual(['b', 'Ny2', 'Gl8', 'Ml5']);
    expect(threads[1]).toMatchObject({unread: 1, messages: [{id: 'a1'}, {id: 'a3'}]});
    expect(threads[2]).toMatchObject({unread: 0, messages: [], lastAt: 0});
  });

  it('puts the newest unread message first for the banner', () => {
    const m = (day: number) => ({id: `m${day}`, text: 't', from: 'maker' as const, createdAt: at(2026, 9, day), seenByMaker: true, seenByKitchen: false});
    const list = [m(2), m(7), m(4)];
    expect(newestFirst(list).map(x => x.id)).toEqual(['m7', 'm4', 'm2']);
    expect(list[0].id).toBe('m2');
  });
});

describe('formatting', () => {
  it('writes kroner the Danish way', () => {
    expect(kr(1234.5)).toBe('1.234,5 kr.');
    expect(kr(3, 2)).toBe('3,00 kr.');
  });

  it('sorts text case-insensitively and numeric text as numbers', () => {
    expect(sortValue('Bo')).toBe('bo');
    expect(sortValue('701')).toBe(701);
    expect(sortValue(true)).toBe(1);
    expect(millis(null)).toBe(0);
  });
});

describe('buy page', () => {
  const words = {and: ' og ', bought: ' købte ', each: ' hver'};

  it('says who bought what, and "hver" for more than one', () => {
    expect(describeSale(['Anna'], [[2, 'Cola']], words)).toBe('Anna købte 2 Cola');
    expect(describeSale(['Anna', 'Bo'], [[2, 'Cola'], [3, 'Tuborg']], words)).toBe('Anna og Bo købte 2 Cola og 3 Tuborg hver');
    expect(joinNames(['A', 'B', 'C'], ' og ')).toBe('A, B og C');
  });

  it('puts the most bought products first, then by name', () => {
    expect(productOrder([{id: 'c', name: 'Cola', sold: 5}, {id: 'a', name: 'Apollinaris'}, {id: 't', name: 'Tuborg', sold: 40}, {id: 'b', name: 'Blanc'}]))
      .toEqual(['t', 'c', 'a', 'b']);
  });

  it('keeps a sold out product in its place', () => {
    const products = [{id: 't', name: 'Tuborg', sold: 40, stock: 0}, {id: 'c', name: 'Cola', sold: 5, stock: 12}, {id: 'a', name: 'Amper'}];
    expect(productOrder(products)).toEqual(['t', 'c', 'a']);
  });
});

describe('money and access fixes', () => {
  it('knows a food club bill line by its product id', () => {
    expect(isBillLine({productId: 'madklub-2026-11-22'})).toBe(true);
    expect(isBillLine({productId: 'p1'})).toBe(false);
    expect(isBillLine({productId: null})).toBe(false);
  });

  it('Statistik leaves split food club bills out of the sales', () => {
    const p = (productId: string, productName: string, amount: number, price: number) =>
      ({timestamp: Timestamp.fromDate(new Date(2026, 9, 28, 20)), productId, productName, amount, price, userId: 'u1'});
    const s = computeStats([p('p1', 'Tuborg', 2, 14), p('madklub-x', 'Madklub', 1, 75), p('madklub-x', 'Madklub', -1, -150)],
      new Date(2026, 9, 26), 7, new Map());
    expect(s.totals).toMatchObject({kr: 14, purchases: 1, units: 2});
    expect(s.products.map(r => r.name)).toEqual(['Tuborg']);
  });

  it('the totals row adds up the residents shown, also in an export', () => {
    const a = accounts([
      {userId: 'a', userName: 'Anna', userRoom: '1', productName: 'Cola', amount: 1, price: 6},
      {userId: 'b', userName: 'Bo', userRoom: '2', productName: 'Cola', amount: 2, price: 12.5},
    ]);
    const bo = a.rows.filter(r => matchesSearch(r, ' bo '));
    expect(bo.map(r => r.name)).toEqual(['Bo']);
    expect(sumRows(bo)).toEqual({units: {Cola: 2}, kr: {Cola: 12.5}, total: 12.5});
    const t = toTable({...a, rows: bo}, 'kr', {name: 'Navn', room: 'Værelse', total: 'I alt', sum: 'Sum'});
    expect(t.footer).toEqual(['Sum', '', 12.5, 12.5]);
  });

  it('a period can be marked paid once it has ended, not while it ends today', () => {
    const now = new Date(2026, 10, 22, 15);
    expect(periodEnded(new Date(2026, 10, 22), now)).toBe(false);
    expect(periodEnded(new Date(2026, 10, 21), now)).toBe(true);
    expect(periodEnded(periodRange('lastMonth', now).to, now)).toBe(true);
    expect(periodEnded(periodRange('last30', now).to, now)).toBe(false);
  });

  it('turns Firebase Auth errors into texts, and never tells whether an email has a login', () => {
    expect(authErrorKey({code: 'auth/email-already-in-use'})).toBe('AUTH_EMAIL_IN_USE');
    expect(authErrorKey(new Error('boom'))).toBe('AUTH_FAILED');
    expect(resetLooksSent({code: 'auth/user-not-found'})).toBe(true);
    expect(resetLooksSent({code: 'auth/network-request-failed'})).toBe(false);
  });
});

describe('everyday fixes', () => {
  it('reads an amount typed with a comma or a point, and nothing else', () => {
    expect(parseKr('40,5')).toBe(40.5);
    expect(parseKr('240,50')).toBe(240.5);
    expect(parseKr(' 40.50 ')).toBe(40.5);
    expect(parseKr('40')).toBe(40);
    expect(parseKr('')).toBeNull();
    expect(parseKr('1.240,50')).toBeNull();
    expect(parseKr('4,505')).toBeNull();
    expect(parseKr('-5')).toBeNull();
    expect(parseKr('fem')).toBeNull();
  });

  it('writes an amount back the Danish way', () => {
    expect(krInput(6.5)).toBe('6,5');
    expect(krInput(12)).toBe('12');
    expect(krInput(null)).toBe('');
    expect(krInput(undefined)).toBe('');
  });

  it('refuses a name of only spaces', () => {
    expect(notBlank(new FormControl('   '))).toEqual({blank: true});
    expect(notBlank(new FormControl(' Bo '))).toBeNull();
    expect(notBlank(new FormControl(''))).toBeNull();
  });

  it('says when no product in the fridge is beer, once they have loaded', () => {
    expect(lacksBeer([])).toBe(false);
    expect(lacksBeer([{active: true, category: 'soda'}, {active: true}])).toBe(true);
    expect(lacksBeer([{active: false, category: 'beer'}, {active: true, category: 'soda'}])).toBe(true);
    expect(lacksBeer([{active: true, category: 'beer'}])).toBe(false);
  });

  it('lets the tablet take back only within its minute', () => {
    expect(canTakeBack(0, 54e3, false)).toBe(true);
    expect(canTakeBack(0, 56e3, false)).toBe(false);
    expect(canTakeBack(0, 864e5, true)).toBe(true);
  });

  it('says Firebase errors in words, and leaves the app\'s own as they are', () => {
    expect(errorKey({code: 'permission-denied', message: 'PERMISSION_DENIED: evaluation error at L677'})).toBe('ERROR_NOT_ALLOWED');
    expect(errorKey({code: 'unavailable'})).toBe('ERROR_OFFLINE');
    expect(errorKey({code: 'resource-exhausted'})).toBe('ERROR_QUOTA');
    expect(errorKey({code: 'internal'})).toBe('ERROR_FAILED');
    expect(errorKey({code: 'auth/email-already-in-use'})).toBe('AUTH_EMAIL_IN_USE');
    expect(errorKey(new Error('two at a time'))).toBeNull();
  });

  it('reads a date typed the Danish way', () => {
    expect(parseDanishDate('20.11.2026')).toEqual(new Date(2026, 10, 20));
    expect(parseDanishDate('1/2/26')).toEqual(new Date(2026, 1, 1));
    expect(parseDanishDate('20-11', 2025)).toEqual(new Date(2025, 10, 20));
    expect(parseDanishDate('31.2.2026')?.getTime()).toBeNaN();
    expect(parseDanishDate('2026-11-20')).toBeUndefined();
    expect(parseDanishDate('i går')).toBeUndefined();
  });

  it('picks the background of a drawn avatar from its seed, the same every time', () => {
    expect(avatarBackground('abc')).toBe(avatarBackground('abc'));
    expect(AVATAR_BACKGROUNDS).toContain(avatarBackground('abc'));
    expect(new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(avatarBackground)).size).toBeGreaterThan(1);
    expect(AVATAR_BACKGROUNDS).toContain(avatarBackground(''));
  });

  it('locks a screen to buying with a code of its own, for the login that locked it only', async () => {
    const lock = {uid: 'abc', salt: 's1', hash: await hashLockCode('1234', 's1')};
    expect(lockedFor(lock, 'abc')).toBe(true);
    expect(lockedFor(lock, 'xyz')).toBe(false);
    expect(lockedFor(null, 'abc')).toBe(false);
    expect(lockedFor(lock, null)).toBe(false);
    expect(parseLock(JSON.stringify(lock))).toEqual(lock);
    expect(parseLock('abc')).toBeNull();
    expect(parseLock(null)).toBeNull();
    // Salted: the same code on another lock is another hash.
    expect(await hashLockCode('1234', 's2')).not.toBe(lock.hash);
    expect(await hashLockCode('1234', 's1')).toBe(lock.hash);
    expect(['1234', '12345678'].every(c => LOCK_CODE.test(c))).toBe(true);
    expect(['123', '123456789', '12a4', ''].some(c => LOCK_CODE.test(c))).toBe(false);
  });

  it('makes you wait after three wrong codes', () => {
    expect(lockWait({fails: 2, failAt: 1000}, 1000)).toBe(0);
    expect(lockWait({fails: 3, failAt: 1000}, 1000)).toBe(30e3);
    expect(lockWait({fails: 3, failAt: 1000}, 31e3)).toBe(0);
    expect(lockWait({}, 0)).toBe(0);
  });
});
