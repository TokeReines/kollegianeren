import {Timestamp} from 'firebase/firestore';
import {tidyProductName} from './interfaces/product';
import {
  Bought, accounts, dayTable, lastSettled, partyTable, paymentTable, productKey, productTable, sinceSettled, toCsv,
} from './components/accounting/accounting';

const t = (key: string) => key;
const line = (userId: string, userName: string, userRoom: string, productName: string, amount: number, price: number, day: string): Bought =>
  ({userId, userName, userRoom, productName, amount, price, day});

describe('Regnskab: names and products', () => {
  it('shows a resident by the name and room they bought under last', () => {
    const a = accounts([
      line('u1', '205 - Heleeeene', '205', 'Cola', 1, 6, '2026-10-02'),
      line('u1', 'Heleeeene', '207', 'Cola', 1, 6, '2026-11-20'),
      line('u1', '205 - Heleeeene', '205', 'Øl', 1, 6, '2026-10-05'),
    ]);
    expect(a.rows).toHaveLength(1);
    expect(a.rows[0]).toMatchObject({name: 'Heleeeene', room: '207', total: 18});
  });

  it('takes a purchase read live as newer than the summary\'s lines of the same day', () => {
    const live = {userId: 'u1', userName: 'Mathias', userRoom: '214', productName: 'Øl', amount: 1, price: 6,
      timestamp: Timestamp.fromDate(new Date(2026, 11, 5, 12))};
    const a = accounts([line('u1', '215 - Mathias', '215', 'Øl', 1, 6, '2026-12-05'), live]);
    expect(a.rows[0]).toMatchObject({name: 'Mathias', room: '214'});
  });

  it('puts product names that differ only in capitals or spaces in one column, spelled as last used', () => {
    const a = accounts([
      line('u1', 'A', '1', 'Grøn Tuborg', 2, 14, '2026-08-10'),
      line('u2', 'B', '2', 'Grøn tuborg ', 1, 6, '2026-11-24'),
    ]);
    expect(a.products).toEqual(['Grøn tuborg']);
    expect(a.sums.units).toEqual({'Grøn tuborg': 3});
    expect(productKey('  Grøn   TUBORG ')).toBe('grøn tuborg');
  });
});

describe('Regnskab: since the last settlement', () => {
  const at = Timestamp.now();
  it('starts the day after the newest period someone was marked paid for', () => {
    const settled = lastSettled([
      {from: '2026-11-01', to: '2026-11-30', paid: {u1: {kr: 10, at}}},
      {from: '2026-12-01', to: '2026-12-03', paid: {}},
      {from: '2026-10-01', to: '2026-10-31', paid: {u1: {kr: 5, at}}},
    ]);
    expect(settled).toBe('2026-11-30');
    expect(sinceSettled(settled, new Date(2026, 11, 5, 15))).toEqual({from: new Date(2026, 11, 1), to: new Date(2026, 11, 5)});
  });

  it('is not offered before the first settlement, or when it ended today', () => {
    expect(lastSettled([])).toBeNull();
    expect(sinceSettled(null)).toBeNull();
    expect(sinceSettled('2026-12-05', new Date(2026, 11, 5, 15))).toBeNull();
  });
});

describe('Regnskab: the Excel sheets', () => {
  const purchases = [
    line('u1', 'Anna', '101', 'Øl', 2, 12, '2026-11-02'),
    line('u2', 'Bo', '102', 'Øl', 1, 6, '2026-11-02'),
    line('u1', 'Anna', '101', 'Mate', 1, 16, '2026-11-01'),
    line('u1', 'Anna', '101', 'Øl', 1, 6, '2026-11-02'),
  ];
  const a = accounts(purchases);

  it('gives each product its sales, purchase cost at today\'s price and margin', () => {
    const p = productTable(a.rows, a.products, new Map([['øl', 4.12]]), t);
    expect(p.rows).toEqual([['Mate', 1, 16, null, null, null], ['Øl', 4, 24, 4.12, 16.48, 7.52]]);
    expect(p.footer).toEqual(['ACCOUNTING_SUM', 5, 40, null, 16.48, 7.52]);
    expect(p.kr).toEqual([false, false, true, true, true, true]);
  });

  it('lists every day\'s purchases per resident and product, by date and room, only for the residents given', () => {
    const d = dayTable(purchases, a.rows.filter(r => r.userId === 'u1'), t);
    expect(d.rows).toEqual([
      [new Date(Date.UTC(2026, 10, 1)), 'Anna', '101', 'Mate', 1, 16],
      [new Date(Date.UTC(2026, 10, 2)), 'Anna', '101', 'Øl', 3, 18],
    ]);
    expect(d.footer).toEqual(['ACCOUNTING_SUM', '', '', '', 4, 34]);
    expect(toCsv(d).split('\r\n')[1]).toBe('1.11.2026;Anna;101;Mate;1;16');
  });

  it('shows who has paid and what is missing', () => {
    // Late in the evening: still that day in the sheet, wherever Excel opens it.
    const paidAt = Timestamp.fromDate(new Date(2026, 11, 1, 23, 30));
    const p = paymentTable(a.rows, {u1: {kr: 30, at: paidAt}}, t);
    expect(p.rows).toEqual([['Anna', '101', 34, 30, new Date(Date.UTC(2026, 11, 1)), 4], ['Bo', '102', 6, null, null, 6]]);
    expect(p.footer).toEqual(['ACCOUNTING_SUM', '', 40, 30, null, 10]);
  });
});

describe('product names as saved', () => {
  it('capitalises words in small letters and leaves deliberate spellings alone', () => {
    expect(tidyProductName('  grøn   tuborg ')).toBe('Grøn Tuborg');
    expect(tidyProductName('1664 blanc')).toBe('1664 Blanc');
    expect(tidyProductName('Mate 0,5L')).toBe('Mate 0,5L');
    expect(tidyProductName('JULIUS')).toBe('JULIUS');
    expect(tidyProductName('Coca-cola (glass)')).toBe('Coca-cola (glass)');
    expect(tidyProductName('øl')).toBe('Øl');
    expect(tidyProductName('To øl - 45 Days Organic Pilsner')).toBe('To Øl - 45 Days Organic Pilsner');
  });

  it('keeps small words, units and brackets small, IPA in capitals, and each side of a slash', () => {
    expect(tidyProductName('Lemonade inkl pant')).toBe('Lemonade inkl pant');
    expect(tidyProductName('Sparkling water with and without lemon')).toBe('Sparkling Water with and without Lemon');
    expect(tidyProductName('Club Mate 0,5 l')).toBe('Club Mate 0,5 l');
    expect(tidyProductName('Vin, rød (et glas)')).toBe('Vin, Rød (et glas)');
    expect(tidyProductName('brewmaster ipa')).toBe('Brewmaster IPA');
    expect(tidyProductName('ipa')).toBe('IPA');
    expect(tidyProductName('frem/hancock hindbær')).toBe('Frem/Hancock Hindbær');
    expect(tidyProductName('Peps med/uden Marx')).toBe('Peps med/uden Marx');
    expect(tidyProductName('pant')).toBe('Pant');
    expect(tidyProductName('Egekilde m/ hyldeblomst')).toBe('Egekilde m/ Hyldeblomst');
  });
});

describe('Regnskab: parties', () => {
  const guest = (b: Bought, party: string, partyTitle: string, g: string): Bought => ({...b, party, partyTitle, guest: g});
  const purchases = [
    line('u1', 'Anna', '101', 'Tuborg', 2, 15, '2026-12-13'),
    guest(line('u1', 'Anna', '101', 'Tuborg', 3, 22.5, '2026-12-13'), 'f1', 'Julefrokost', 'g1'),
    guest(line('u1', 'Anna', '101', 'Cola', 1, 6, '2026-12-14'), 'f1', 'Julefrokost', 'g2'),
    guest(line('u1', 'Anna', '101', 'Tuborg', 1, 7.5, '2026-12-14'), 'f1', 'Julefrokost', 'g1'),
    guest(line('u2', 'Bo', '102', 'Tuborg', 4, 30, '2026-12-13'), 'f1', 'Julefrokost', 'g3'),
    line('u3', 'Cille', '103', 'Tuborg', 1, 7.5, '2026-12-13'),
  ];

  it('marks the hosts whose guests bought on their bill, and counts it as theirs', () => {
    const a = accounts(purchases);
    const anna = a.rows.find(r => r.userId === 'u1')!;
    expect(anna.parties).toEqual(['Julefrokost']);
    expect(anna.total).toBe(51);
    expect(a.rows.find(r => r.userId === 'u3')!.parties).toEqual([]);
  });

  it('lists each party per host: the first day, the guests, what they bought', () => {
    const a = accounts(purchases);
    const table = partyTable(purchases, a.rows, t);
    expect(table.rows).toEqual([
      [new Date(Date.UTC(2026, 11, 13)), 'Julefrokost', 'Anna', '101', 2, 5, 36],
      [new Date(Date.UTC(2026, 11, 13)), 'Julefrokost', 'Bo', '102', 1, 4, 30],
    ]);
    expect(table.footer).toEqual(['ACCOUNTING_SUM', '', '', '', 3, 9, 66]);
    // Only the residents shown.
    expect(partyTable(purchases, a.rows.filter(r => r.userId === 'u2'), t).rows).toHaveLength(1);
  });
});
