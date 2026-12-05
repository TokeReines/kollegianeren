// "Hent jeres data" (ops/exports.js): a kitchen's data as the files in its zip. Plain functions on
// the backup's encoding (lib/codec.js: timestamps as {__t: 'ts', s, n}), so the app's tests run them
// too (src/app/export.spec.ts). No reads, no Firebase.
const TZ = 'Europe/Copenhagen';
// A byte order mark, so Excel reads the Danish letters.
const BOM = '﻿';

const isTs = v => v && typeof v === 'object' && v.__t === 'ts';
const msOf = t => t.s * 1000 + Math.floor((t.n || 0) / 1e6);

// The backup's encoding as plain JSON: timestamps as ISO text, references as paths, bytes left out.
function plain(v) {
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === 'object') {
    switch (v.__t) {
      case 'ts': return new Date(msOf(v)).toISOString();
      case 'ref': return v.p;
      case 'geo': return { lat: v.lat, lng: v.lng };
      case 'bytes': return null;
    }
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  }
  return v;
}

const cell = v => {
  const s = v == null ? '' : String(v);
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
// Danish Excel: semicolons between cells and decimal commas.
const kr = n => typeof n === 'number' ? n.toFixed(2).replace('.', ',') : '';
const num = n => typeof n === 'number' ? String(n).replace('.', ',') : '';
const yes = b => b ? 'ja' : 'nej';
const day = t => isTs(t) ? new Date(msOf(t)).toLocaleDateString('da-DK', { timeZone: TZ }) : '';
const time = t => isTs(t) ? new Date(msOf(t)).toLocaleTimeString('da-DK', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }) : '';
const sheet = (header, rows) => BOM + [header, ...rows.map(r => r.map(cell).join(';'))].join('\r\n') + '\r\n';

function purchasesCsv(purchases) {
  return sheet('Dato;Tid;Beboer;Værelse;Vare;Antal;Beløb (kr.)',
    purchases.map(p => [day(p.timestamp), time(p.timestamp), p.userName, p.userRoom, p.productName, p.amount, kr(p.price)]));
}

function residentsCsv(residents) {
  return sheet('Navn;Værelse;Aktiv;Flyttet ud',
    residents.map(r => [r.name, r.room, yes(r.active), day(r.movedOutAt)]));
}

function productsCsv(products) {
  return sheet('Vare;Kategori;Pris (kr.);Indkøbspris (kr.);Lager;Aktiv',
    products.map(p => [p.name, p.category, kr(p.price), kr(p.retailPrice), num(p.stock), yes(p.active)]));
}

const byName = (a, b) => String(a.name ?? '').localeCompare(String(b.name ?? ''), 'da');
const byTime = (a, b) => (isTs(a.timestamp) ? msOf(a.timestamp) : 0) - (isTs(b.timestamp) ? msOf(b.timestamp) : 0);

// The zip's files and what the app shows about them. Every list holds documents as {id, ...data}
// in the backup's encoding.
function kitchenFiles({ kitchen, residents, products, foodClub, purchases, exportedAt }) {
  const sorted = [...purchases].sort(byTime);
  const people = [...residents].sort(byName);
  const goods = [...products].sort(byName);
  const json = { exportedAt: exportedAt.toISOString(), kitchen, residents: people, products: goods, foodClub, purchases: sorted };
  const dated = sorted.filter(p => isTs(p.timestamp));
  return {
    files: [
      { name: 'koeb.csv', data: purchasesCsv(sorted) },
      { name: 'beboere.csv', data: residentsCsv(people) },
      { name: 'varer.csv', data: productsCsv(goods) },
      { name: 'data.json', data: JSON.stringify(plain(json), null, 2) },
    ],
    counts: { residents: residents.length, products: products.length, meals: foodClub.length, purchases: purchases.length },
    purchasesFrom: dated.length ? new Date(msOf(dated[0].timestamp)).toISOString() : null,
    purchasesTo: dated.length ? new Date(msOf(dated[dated.length - 1].timestamp)).toISOString() : null,
  };
}

module.exports = { kitchenFiles, purchasesCsv, residentsCsv, productsCsv, plain };
