// @ts-expect-error: plain JavaScript, the export job's own code (ops/exports.js uses it).
import {kitchenFiles, plain, purchasesCsv} from '../../ops/lib/kitchen-export.js';

// "Hent jeres data" is built on tokeserver from the backup, where timestamps are {__t: 'ts', s, n}.
describe('a kitchen\'s data as files (ops/lib/kitchen-export.js)', () => {
  // 21:05 Danish time on 1 October 2026 (summer time, UTC+2).
  const at = {__t: 'ts', s: Date.parse('2026-10-01T19:05:00Z') / 1000, n: 0};
  const later = {__t: 'ts', s: at.s + 86400, n: 0};

  it('writes purchases as a Danish spreadsheet: semicolons, decimal commas, Danish time, quoted when needed', () => {
    const csv = purchasesCsv([
      {userName: 'Bo', userRoom: '211', productName: 'Øl', amount: 2, price: 12, timestamp: at},
      {userName: 'Ida; "B"', userRoom: null, productName: 'Cola', amount: 1, price: 6.5, timestamp: at},
    ]).split('\r\n');
    expect(csv[0]).toBe('﻿Dato;Tid;Beboer;Værelse;Vare;Antal;Beløb (kr.)');
    expect(csv[1]).toBe('1.10.2026;21.05;Bo;211;Øl;2;12,00');
    expect(csv[2]).toBe('1.10.2026;21.05;"Ida; ""B""";;Cola;1;6,50');
  });

  it('turns timestamps into text, deep inside too', () => {
    expect(plain({a: at, list: [{b: at}], n: 1, ref: {__t: 'ref', p: 'kitchens/a'}}))
      .toEqual({a: '2026-10-01T19:05:00.000Z', list: [{b: '2026-10-01T19:05:00.000Z'}], n: 1, ref: 'kitchens/a'});
  });

  it('puts everything in four files, purchases oldest first, and says what is in it', () => {
    const built = kitchenFiles({
      kitchen: {id: 'k', name: 'Gl2'},
      residents: [{id: 'u2', name: 'Åse', room: '2', active: false, movedOutAt: at}, {id: 'u1', name: 'Bo', room: '1', active: true}],
      products: [{id: 'p1', name: 'Øl', price: 6, retailPrice: 4.12, stock: 12, active: true, category: 'beer'}],
      foodClub: [],
      purchases: [
        {id: 'b', userId: 'u1', userName: 'Bo', userRoom: '1', productName: 'Øl', amount: 1, price: 6, timestamp: later},
        {id: 'a', userId: 'u1', userName: 'Bo', userRoom: '1', productName: 'Øl', amount: 1, price: 6, timestamp: at},
      ],
      exportedAt: new Date('2026-12-05T10:00:00Z'),
    });
    expect(built.files.map((f: {name: string}) => f.name)).toEqual(['koeb.csv', 'beboere.csv', 'varer.csv', 'data.json']);
    expect(built.counts).toEqual({residents: 2, products: 1, meals: 0, purchases: 2});
    expect(built.purchasesFrom).toBe('2026-10-01T19:05:00.000Z');
    expect(built.purchasesTo).toBe('2026-10-02T19:05:00.000Z');
    const [koeb, beboere, varer, json] = built.files.map((f: {data: string}) => f.data);
    expect(koeb.split('\r\n')[1]).toContain('1.10.2026');
    expect(beboere.split('\r\n').slice(1, 3)).toEqual(['Bo;1;ja;', 'Åse;2;nej;1.10.2026']);
    expect(varer.split('\r\n')[1]).toBe('Øl;beer;6,00;4,12;12;ja');
    const data = JSON.parse(json);
    expect(data.purchases.map((p: {id: string}) => p.id)).toEqual(['a', 'b']);
    expect(data.exportedAt).toBe('2026-12-05T10:00:00.000Z');
  });
});
