import {Timestamp} from 'firebase/firestore';
import {Product} from './interfaces/product';
import {
  StockLog, StockLogItem, aggregateDiscrepancies, buildCountItems, buildDiscrepancyTimeline,
  buildRestockItems, parsePackMath, singleStockLogItem, stockLogCsv, summarizeStockItems,
} from './interfaces/stock-log';

const at = (y: number, m: number, d: number, h = 18, min = 0) => Timestamp.fromDate(new Date(y, m - 1, d, h, min));

const prod = (id: string, name: string, stock: number | null | undefined, price = 7, retailPrice: number | null = 4.9): Product => ({
  id, name, price, retailPrice, image: '', clId: '', active: true, stock,
});

const log = (
  id: string,
  kind: StockLog['kind'],
  when: Timestamp | null,
  items: StockLogItem[],
  note = '',
  byEmail: string | null = 'kasserer@test.dk',
): StockLog => {
  const s = summarizeStockItems(items);
  return {
    id, kind, at: when, by: 'uid1', byEmail, note, items,
    totalDeltaUnits: s.totalDeltaUnits, totalDiffCost: s.totalDiffCost, totalDiffSell: s.totalDiffSell,
  };
};

describe('stock log: count and restock items', () => {
  const products = [
    prod('p1', 'Grøn Tuborg', 24, 7, 4.9),
    prod('p2', 'Faxe Kondi', 12, 6, 3.5),
    prod('p3', 'Club Mate', 8, 16, null),
    prod('p4', 'Kaffe (utracket)', null, 5, 2),
    prod('p5', 'Te (udefineret)', undefined, 5, 2),
  ];

  it('builds count items for tracked products and skips unchanged ones by default', () => {
    const items = buildCountItems(products, {p1: 20, p2: 12, p3: 10, p4: 5, p5: 3});
    expect(items).toEqual([
      {productId: 'p1', productName: 'Grøn Tuborg', expected: 24, actual: 20, delta: -4, unitPrice: 7, unitCost: 4.9},
      {productId: 'p3', productName: 'Club Mate', expected: 8, actual: 10, delta: 2, unitPrice: 16, unitCost: null},
    ]);
  });

  it('includes unchanged products when includeUnchanged is true, and allows counting down to 0', () => {
    const items = buildCountItems(products, {p1: 0, p2: 12}, true);
    expect(items).toEqual([
      {productId: 'p1', productName: 'Grøn Tuborg', expected: 24, actual: 0, delta: -24, unitPrice: 7, unitCost: 4.9},
      {productId: 'p2', productName: 'Faxe Kondi', expected: 12, actual: 12, delta: 0, unitPrice: 6, unitCost: 3.5},
    ]);
  });

  it('ignores missing, null, negative and fractional counts', () => {
    const items = buildCountItems(products, {p1: null, p2: -1, p3: 2.5}, true);
    expect(items).toEqual([]);
  });

  it('builds restock items only for positive whole additions on tracked products', () => {
    const items = buildRestockItems(products, {p1: 48, p2: 0, p3: -4, p4: 24, p5: 12});
    expect(items).toEqual([
      {productId: 'p1', productName: 'Grøn Tuborg', expected: 24, actual: 72, delta: 48, unitPrice: 7, unitCost: 4.9},
    ]);
  });

  it('ignores fractional additions when restocking', () => {
    expect(buildRestockItems(products, {p1: 1.5})).toEqual([]);
  });
});

describe('stock log: totals', () => {
  it('sums deltas, cost diffs (falling back to unitPrice), sell diffs and changed count cleanly', () => {
    const items: StockLogItem[] = [
      // Shrinkage of 3 at cost 4.12, sell 7 -> cost -12.36, sell -21
      {productId: 'p1', productName: 'Øl', expected: 24, actual: 21, delta: -3, unitPrice: 7, unitCost: 4.12},
      // Surplus of 1 with no unitCost -> falls back to unitPrice 15.5
      {productId: 'p2', productName: 'Mate', expected: 5, actual: 6, delta: 1, unitPrice: 15.5, unitCost: null},
      // Unchanged item: does not bump changedCount
      {productId: 'p3', productName: 'Cola', expected: 10, actual: 10, delta: 0, unitPrice: 6, unitCost: 3.2},
      // Both prices null -> 0 kr. impact
      {productId: 'p4', productName: 'Vand', expected: 4, actual: 2, delta: -2, unitPrice: null, unitCost: null},
    ];
    expect(summarizeStockItems(items)).toEqual({
      totalDeltaUnits: -4,
      totalDiffCost: 3.14,
      totalDiffSell: -5.5,
      changedCount: 3,
    });
  });

  it('returns clean zeroes with no negative zero on empty or cancelling items', () => {
    expect(summarizeStockItems([])).toEqual({
      totalDeltaUnits: 0, totalDiffCost: 0, totalDiffSell: 0, changedCount: 0,
    });
    const cancelling: StockLogItem[] = [
      {productId: 'p1', productName: 'A', expected: 5, actual: 4, delta: -1, unitPrice: 6.3, unitCost: 4.1},
      {productId: 'p2', productName: 'B', expected: 5, actual: 6, delta: 1, unitPrice: 6.3, unitCost: 4.1},
    ];
    const sum = summarizeStockItems(cancelling);
    expect(sum.totalDiffCost).toBe(0);
    expect(Object.is(sum.totalDiffCost, -0)).toBe(false);
    expect(sum.changedCount).toBe(2);
  });
});

describe('stock log: discrepancy aggregation', () => {
  const beer = prod('p1', 'Grøn Tuborg', 24, 7, 5);
  const mate = prod('p2', 'Club Mate', 10, 16, 12);
  const cola = prod('p3', 'Cola', 20, 6, 3.5);
  const cider = prod('p4', 'Somersby', 10, 10, 6);

  it('combines count and fix logs, ignores restocks and zero-delta rows, and sorts worst loss first', () => {
    const t1 = at(2026, 10, 1);
    const t2 = at(2026, 10, 15);
    const t3 = at(2026, 10, 20);
    const logs: StockLog[] = [
      // Restock must be excluded completely
      log('l-restock', 'restock', t3, [singleStockLogItem(beer, 20, 68)]),
      // Newer count: beer -2 (cost -10, sell -14), renamed spelling; cola unchanged (0)
      log('l-count-2', 'count', t2, [
        singleStockLogItem({...beer, name: 'Tuborg Grøn'}, 24, 22),
        singleStockLogItem(cola, 20, 20),
        singleStockLogItem(cider, 10, 12), // surplus +2 (cost +12, sell +20)
      ]),
      // Older count: mate -3 (cost -36, sell -48), beer -1 (cost -5, sell -7)
      log('l-count-1', 'count', t1, [
        singleStockLogItem(mate, 10, 7),
        singleStockLogItem(beer, 24, 23),
      ]),
      // Single fix: beer -3 (cost -15, sell -21) at t3
      log('l-fix', 'fix', t3, [
        singleStockLogItem({...beer, name: 'Tuborg Grøn'}, 20, 17),
      ]),
    ];

    const summary = aggregateDiscrepancies(logs);
    expect(summary).toEqual([
      // Worst loss: Club Mate (-36 kr. cost)
      {productId: 'p2', productName: 'Club Mate', netDeltaUnits: -3, netDiffCost: -36, netDiffSell: -48, adjustments: 1, lastAt: t1},
      // Second worst: beer (-10 - 5 - 15 = -30 kr. cost, -6 units, 3 adjustments, latest at t3)
      {productId: 'p1', productName: 'Tuborg Grøn', netDeltaUnits: -6, netDiffCost: -30, netDiffSell: -42, adjustments: 3, lastAt: t3},
      // Surplus last: Somersby (+12 kr. cost)
      {productId: 'p4', productName: 'Somersby', netDeltaUnits: 2, netDiffCost: 12, netDiffSell: 20, adjustments: 1, lastAt: t2},
    ]);
  });

  it('breaks cost ties by netDeltaUnits and then Danish alphabetical order', () => {
    const t = at(2026, 11, 1);
    const logs: StockLog[] = [
      log('l1', 'count', t, [
        singleStockLogItem(prod('a', 'Øl', 10, 6, 4), 10, 9), // -4 kr, -1 unit
        singleStockLogItem(prod('b', 'Æblemost', 10, 6, 4), 10, 9), // -4 kr, -1 unit
        singleStockLogItem(prod('c', 'Vand', 10, 3, 2), 10, 8), // -4 kr, -2 units
      ]),
    ];
    expect(aggregateDiscrepancies(logs).map(r => r.productName)).toEqual(['Vand', 'Æblemost', 'Øl']);
  });
});

describe('stock log: discrepancy timeline', () => {
  const beer = prod('p1', 'Grøn Tuborg', 24, 7, 4.5);
  const mate = prod('p2', 'Club Mate', 10, 16, 12);
  const free = prod('p3', 'Vand', 10, 0, null);

  it('sorts count and fix logs oldest to newest, excludes restocks, and accumulates running totals', () => {
    const t1 = at(2026, 10, 1, 18);
    const t2 = at(2026, 10, 10, 18);
    const t3 = at(2026, 10, 20, 18);
    // Provided newest-first (as Firestore returns them) plus a restock and a same-time tie.
    const logs: StockLog[] = [
      log('l-restock', 'restock', t3, [singleStockLogItem(beer, 20, 44)], 'Delivery'),
      log('l-b', 'fix', t2, [singleStockLogItem(beer, 20, 21)], 'Found 1'),
      log('l-c', 'count', t3, [singleStockLogItem(beer, 24, 22), singleStockLogItem(mate, 10, 9)], 'Late Oct'),
      log('l-a', 'count', t1, [singleStockLogItem(beer, 24, 21)], 'Early Oct'),
      log('l-a2', 'fix', t2, [singleStockLogItem(mate, 10, 8)], 'Same time tie'),
    ];

    const timeline = buildDiscrepancyTimeline(logs);
    expect(timeline).toEqual([
      {
        logId: 'l-a', at: t1, kind: 'count', note: 'Early Oct',
        deltaUnits: -3, diffCost: -13.5, diffSell: -21,
        cumDeltaUnits: -3, cumDiffCost: -13.5, cumDiffSell: -21,
      },
      // Tie at t2 broken deterministically by logId ('l-a2' before 'l-b').
      {
        logId: 'l-a2', at: t2, kind: 'fix', note: 'Same time tie',
        deltaUnits: -2, diffCost: -24, diffSell: -32,
        cumDeltaUnits: -5, cumDiffCost: -37.5, cumDiffSell: -53,
      },
      {
        logId: 'l-b', at: t2, kind: 'fix', note: 'Found 1',
        deltaUnits: 1, diffCost: 4.5, diffSell: 7,
        cumDeltaUnits: -4, cumDiffCost: -33, cumDiffSell: -46,
      },
      {
        logId: 'l-c', at: t3, kind: 'count', note: 'Late Oct',
        deltaUnits: -3, diffCost: -21, diffSell: -30,
        cumDeltaUnits: -7, cumDiffCost: -54, cumDiffSell: -76,
      },
    ]);
  });

  it('filters by productId, skipping logs without that product and keeping 0-delta counts of it', () => {
    const t1 = at(2026, 10, 1);
    const t2 = at(2026, 10, 8);
    const t3 = at(2026, 10, 15);
    const logs: StockLog[] = [
      log('l-restock', 'restock', t2, [singleStockLogItem(mate, 5, 17)]),
      log('l1', 'count', t1, [singleStockLogItem(beer, 24, 22), singleStockLogItem(mate, 10, 8)]),
      log('l2', 'fix', t2, [singleStockLogItem(beer, 22, 20)]), // no mate
      log('l3', 'count', t3, [singleStockLogItem(mate, 8, 8)]), // mate counted, 0 diff
    ];

    expect(buildDiscrepancyTimeline(logs, 'p2')).toEqual([
      {
        logId: 'l1', at: t1, kind: 'count', note: '',
        deltaUnits: -2, diffCost: -24, diffSell: -32,
        cumDeltaUnits: -2, cumDiffCost: -24, cumDiffSell: -32,
      },
      {
        logId: 'l3', at: t3, kind: 'count', note: '',
        deltaUnits: 0, diffCost: 0, diffSell: 0,
        cumDeltaUnits: -2, cumDiffCost: -24, cumDiffSell: -32,
      },
    ]);
    // Null/empty productId behaves like all products.
    expect(buildDiscrepancyTimeline(logs, null)).toHaveLength(3);
    expect(buildDiscrepancyTimeline(logs, '')).toHaveLength(3);
  });

  it('normalizes -0 to 0 on both per-event and cumulative values', () => {
    const t1 = at(2026, 10, 1);
    const t2 = at(2026, 10, 2);
    const logs: StockLog[] = [
      log('l1', 'count', t1, [singleStockLogItem(free, 10, 8)]), // -2 * 0 => -0 before normalization
      log('l2', 'fix', t2, [singleStockLogItem(free, 8, 10)]), // cancels back to 0
    ];

    const timeline = buildDiscrepancyTimeline(logs, 'p3');
    expect(timeline).toHaveLength(2);
    for (const pt of timeline) {
      expect(Object.is(pt.deltaUnits, -0)).toBe(false);
      expect(Object.is(pt.diffCost, -0)).toBe(false);
      expect(Object.is(pt.diffSell, -0)).toBe(false);
      expect(Object.is(pt.cumDeltaUnits, -0)).toBe(false);
      expect(Object.is(pt.cumDiffCost, -0)).toBe(false);
      expect(Object.is(pt.cumDiffSell, -0)).toBe(false);
    }
    expect(timeline[0]).toMatchObject({deltaUnits: -2, diffCost: 0, diffSell: 0, cumDeltaUnits: -2, cumDiffCost: 0, cumDiffSell: 0});
    expect(timeline[1]).toMatchObject({deltaUnits: 2, diffCost: 0, diffSell: 0, cumDeltaUnits: 0, cumDiffCost: 0, cumDiffSell: 0});
  });

  it('returns an empty array for empty or restock-only logs', () => {
    expect(buildDiscrepancyTimeline([])).toEqual([]);
    expect(buildDiscrepancyTimeline([log('r1', 'restock', at(2026, 10, 1), [singleStockLogItem(beer, 10, 34)])])).toEqual([]);
  });
});

describe('stock log: CSV export', () => {
  it('writes Danish Excel CSV with BOM, semicolons, decimal commas and escaped quotes/newlines', () => {
    const when = at(2026, 11, 5, 9, 7);
    const logs: StockLog[] = [
      log('l1', 'count', when, [
        {productId: 'p1', productName: 'Øl; "special"', expected: 24, actual: 21, delta: -3, unitPrice: 7, unitCost: 4.12},
        {productId: 'p2', productName: 'Mate', expected: 8, actual: 9, delta: 1, unitPrice: 15.5, unitCost: null},
      ], 'Talt efter fest;\n2. sal'),
    ];
    const csv = stockLogCsv(logs, {kinds: {count: 'Optælling'}});
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.endsWith('\r\n')).toBe(true);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe('Dato;Tid;Type;Af;Vare;Forventet;Talt;Afvigelse;Indkøb (kr.);Salg (kr.);Note');
    // Line 1 has a multiline note inside quotes, so check the full serialized record directly.
    expect(csv).toContain(
      '5.11.2026;09:07;Optælling;kasserer@test.dk;"Øl; ""special""";24;21;-3;-12,36;-21,00;"Talt efter fest;\n2. sal"\r\n',
    );
    expect(csv).toContain(
      '5.11.2026;09:07;Optælling;kasserer@test.dk;Mate;8;9;1;15,50;15,50;"Talt efter fest;\n2. sal"\r\n',
    );
  });

  it('supports custom translated column headers and missing timestamps or emails', () => {
    const logs: StockLog[] = [
      log('l2', 'fix', null, [
        {productId: 'p1', productName: 'Cola', expected: 10, actual: 8, delta: -2, unitPrice: 6, unitCost: 3.5},
      ], '', null),
    ];
    const csv = stockLogCsv(logs, {date: 'Date', product: 'Product', kinds: {fix: 'Fix'}});
    const rows = csv.slice(1).split('\r\n');
    expect(rows[0].startsWith('Date;Tid;Type;Af;Product;')).toBe(true);
    expect(rows[1]).toBe(';;Fix;uid1;Cola;10;8;-2;-7,00;-12,00;');
  });
});

describe('stock log: pack math', () => {
  it('multiplies crates by pack size and adds loose units', () => {
    expect(parsePackMath(2, 24, 5)).toBe(53);
    expect(parsePackMath(3, 24, null)).toBe(72);
    expect(parsePackMath(null, 24, 7)).toBe(7);
    expect(parsePackMath(0, 24, 0)).toBe(0);
    expect(parsePackMath(0, 24, null)).toBe(0);
    expect(parsePackMath(null, 24, 0)).toBe(0);
  });

  it('returns null when nothing is entered or any input is invalid', () => {
    expect(parsePackMath(null, 24, null)).toBeNull();
    expect(parsePackMath(undefined, 24, undefined)).toBeNull();
    expect(parsePackMath(2, 0, 1)).toBeNull();
    expect(parsePackMath(2, -6, 1)).toBeNull();
    expect(parsePackMath(-1, 24, 0)).toBeNull();
    expect(parsePackMath(1, 24, -2)).toBeNull();
    expect(parsePackMath(1.5, 24, 0)).toBeNull();
    expect(parsePackMath(1, 24, 0.5)).toBeNull();
  });
});
