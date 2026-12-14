#!/usr/bin/env node
// The maker's admin overview: how each kitchen uses Kollegianeren, as numbers per kitchen, written
// to adminStats/latest for the app's Admin page (readable by admins only). No resident names or
// per-resident purchases: counts, the product list with its stock and svind, the parties as sums,
// when logins were last active and which screens are locked to buying.
//
//   node admin-stats.js --project dev            # write adminStats/latest
//   node admin-stats.js --project prod --dry     # print the summary, write nothing
//
// Counts are aggregation queries (1 read per 1000 documents), so a run is a few hundred reads:
// mostly the product lists, the parties and the last 30 days of meals. Runs once a day from cron.
const { init, parseArgs } = require('./lib/firebase');
const { dailyUsage } = require('./lib/quota');
const { FieldPath, Timestamp } = require('firebase-admin/firestore');

const args = parseArgs();
const { projectId, db, auth, accessToken } = init(args.project);
const DAY = 864e5;
// Where each project's app is hosted, to tell which build is the newest.
const SITES = { 'firebase-ehp': 'https://ehp.web.app/', kollegianeren: 'https://kollegianeren.web.app/' };
let reads = 0;

// A count, at 1 read per 1000 documents. (Sums over a date range would need a composite index.)
async function count(q) {
  const n = (await q.count().get()).data().count;
  reads += Math.max(1, Math.ceil(n / 1000));
  return n;
}

async function get(q) {
  const s = await q.get();
  reads += Math.max(1, s.size);
  return s.docs;
}

const ts = ms => (ms ? Timestamp.fromMillis(ms) : null);

// When a login was created and last used. Needs Firebase Auth read access; null without it.
async function loginInfo(uid, role) {
  try {
    const u = await auth.getUser(uid);
    const last = Math.max(Date.parse(u.metadata.lastRefreshTime || 0) || 0, Date.parse(u.metadata.lastSignInTime || 0) || 0);
    return { role, created: ts(Date.parse(u.metadata.creationTime)), lastActive: ts(last) };
  } catch (e) {
    if (e.code === 'auth/user-not-found') return null;
    return { role, created: null, lastActive: null };
  }
}

// Danish midnight today, whatever the machine's time zone.
function danishMidnight(now = new Date()) {
  const day = now.toLocaleDateString('en-CA', { timeZone: 'Europe/Copenhagen' });
  const offset = new Date(now.toLocaleString('en-US', { timeZone: 'Europe/Copenhagen' })) - new Date(now.toLocaleString('en-US', { timeZone: 'UTC' }));
  return new Date(Date.parse(`${day}T00:00:00Z`) - offset);
}

// A Danish day as the app names it ("2026-10-02").
const dayKey = ms => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Europe/Copenhagen' });
// Kept this long; older days are deleted.
const USAGE_KEEP_DAYS = 92;

// What the app counted (src/app/interfaces/usage.ts), summed per kind of login (t: tablet, m:
// managers) over 7 and 30 days: views, actions and reads; the hours of the 30 days, and each day's
// total of views and actions.
function usageOf(docs, now) {
  const d7 = dayKey(now - 6 * DAY);
  const d30 = dayKey(now - 29 * DAY);
  const empty = () => ({ t: { v: {}, a: {}, r: {} }, m: { v: {}, a: {}, r: {} } });
  const out = { d7: empty(), d30: empty(), hours: new Array(24).fill(0), days: {} };
  const add = (c, k, n) => { c[k] = (c[k] || 0) + n; };
  for (const d of docs) {
    if (d.id < d30) continue;
    let total = 0;
    for (const who of ['t', 'm']) {
      const x = d.get(who) || {};
      for (const kind of ['v', 'a', 'r']) {
        for (const [k, n] of Object.entries(x[kind] || {})) {
          add(out.d30[who][kind], k, n);
          if (d.id >= d7) add(out.d7[who][kind], k, n);
          // A day's total is what people did; reads are counted apart.
          if (kind !== 'r') total += n;
        }
      }
      for (const [h, n] of Object.entries(x.h || {})) out.hours[+h] += n;
    }
    out.days[d.id] = total;
  }
  return out;
}

// The kitchen's parties (docs/fest.md), as counts and kroner: no titles and no guests' names. Live
// now; started in the last 30 days, with their guests and what they bought; and over every party
// still there, what guests have bought and their hosts have not ticked as paid back.
function partiesOf(docs, now) {
  const round = n => Math.round(n * 100) / 100;
  const out = { total: docs.length, live: 0, last30: 0, guests30: 0, units30: 0, kr30: 0, owedGuests: 0, owedKr: 0 };
  for (const p of docs) {
    const guests = Object.keys(p.get('guests') || {});
    const tally = p.get('tally') || {};
    const paid = p.get('paid') || {};
    const recent = (p.get('from')?.toMillis() ?? 0) >= now - 30 * DAY;
    if ((p.get('to')?.toMillis() ?? 0) > now) out.live++;
    if (recent) {
      out.last30++;
      out.guests30 += guests.length;
    }
    for (const id of guests) {
      const units = Number(tally[id]?.units) || 0, kr = Number(tally[id]?.kr) || 0;
      if (recent) {
        out.units30 += units;
        out.kr30 += kr;
      }
      if (!(id in paid) && kr >= 0.005) {
        out.owedGuests++;
        out.owedKr += kr;
      }
    }
  }
  return { ...out, kr30: round(out.kr30), owedKr: round(out.owedKr) };
}

async function kitchen(k, now) {
  const ref = k.ref;
  const purchases = ref.collection('purchases');
  const since = ms => purchases.where('timestamp', '>=', Timestamp.fromMillis(ms));
  const [today, last7, last30, prev7] = await Promise.all([
    count(since(danishMidnight(new Date(now)).getTime())),
    count(since(now - 7 * DAY)),
    count(since(now - 30 * DAY)),
    count(since(now - 14 * DAY).where('timestamp', '<', Timestamp.fromMillis(now - 7 * DAY))),
  ]);
  const [lastPurchase] = await get(purchases.orderBy('timestamp', 'desc').limit(1));

  const products = await get(ref.collection('products'));
  // The new buy page moves the product's sold counter with every sale; the 2019 build does not.
  // So the last purchase came from the new app if its product changed at the same moment (within a
  // minute, so a later edit of the product, or the one-off sold backfill, does not count).
  let app = null;
  if (lastPurchase) {
    const p = products.find(d => d.id === lastPurchase.get('productId'));
    const lag = p ? p.updateTime.toMillis() - lastPurchase.get('timestamp').toMillis() : null;
    app = lag === null ? null : lag >= -2000 && lag < 60e3 ? 'new' : 'old';
  }

  const users = ref.collection('users');
  const [residents, active, movedOut, anonymised] = await Promise.all([
    count(users), count(users.where('active', '==', true)),
    count(users.where('movedOutAt', '!=', null)), count(users.where('anonymisedAt', '!=', null)),
  ]);

  const meals = await get(ref.collection('meals').where('date', '>=', Timestamp.fromMillis(now - 30 * DAY)));
  const eaten = meals.filter(m => m.get('date').toMillis() < now);
  const cooks = new Set(eaten.flatMap(m => m.get('cooks') || []));
  const booked = meals.map(m => m.get('createdAt')).filter(Boolean).sort((a, b) => b.toMillis() - a.toMillis());

  const messages = ref.collection('messages');
  const [msgCount, [lastMsg]] = await Promise.all([count(messages), get(messages.orderBy('createdAt', 'desc').limit(1))]);

  const members = await get(ref.collection('members'));
  // The build each login last opened (the app reports it on start), against the one deployed now.
  const versions = new Map((await get(ref.collection('appVersions'))).map(v => [v.id, v]));
  const withBuild = (uid, info) => {
    const v = versions.get(uid);
    // The screens locked to buying with this login (Lås til køb), by when each was locked, oldest first.
    const locked = Object.values(v?.get('locks') || {}).filter(t => t?.toMillis).sort((a, b) => a.toMillis() - b.toMillis());
    return info && { ...info, build: v?.get('build') ?? null, loadedAt: v?.get('loadedAt') ?? null,
      latest: v && liveBuild ? v.get('build') === liveBuild : null, locked };
  };
  const logins = (await Promise.all([
    loginInfo(k.id, 'owner').then(i => withBuild(k.id, i)),
    ...members.map(m => loginInfo(m.id, m.get('role')).then(i => withBuild(m.id, i))),
  ])).filter(Boolean);

  const usage = ref.collection('usage');
  const usageDays = await get(usage.where(FieldPath.documentId(), '>=', dayKey(now - 29 * DAY)));
  if (!args.dry) {
    const old = await get(usage.where(FieldPath.documentId(), '<', dayKey(now - USAGE_KEEP_DAYS * DAY)).limit(100));
    await Promise.all(old.map(d => d.ref.delete()));
  }

  const parties = partiesOf(await get(ref.collection('parties')), now);

  const invites = await get(db.collection('invites').where('kitchenId', '==', k.id));
  const links = await count(db.collection('residentLinks').where('kitchenId', '==', k.id));

  return {
    id: k.id, name: k.get('name') || k.id, createdAt: ts(k.createTime?.toMillis()),
    app, logins,
    residents: { total: residents, active, movedOut, anonymised },
    products: products.map(p => ({
      name: p.get('name') || '', price: p.get('price') ?? null, retailPrice: p.get('retailPrice') ?? null,
      stock: p.get('stock') ?? null, lowStock: p.get('lowStock') ?? null, sold: p.get('sold') ?? null,
      active: p.get('active') !== false, shrink: p.get('shrink') ?? null,
    })).sort((a, b) => Number(b.active) - Number(a.active) || (b.sold ?? 0) - (a.sold ?? 0)),
    parties,
    purchases: { today, last7, prev7, last30, lastAt: lastPurchase ? lastPurchase.get('timestamp') : null },
    meals: {
      eaten30: eaten.length, eaters30: eaten.reduce((n, m) => n + (m.get('signups') || []).length, 0),
      cooks30: cooks.size, upcoming: meals.length - eaten.length, lastBookedAt: booked[0] ?? null,
    },
    messages: { total: msgCount, lastAt: lastMsg ? lastMsg.get('createdAt') : null, lastFrom: lastMsg ? lastMsg.get('from') : null },
    invites: {
      open: invites.filter(i => !i.get('usedBy') && i.get('expiresAt')?.toMillis() > now).length,
      used: invites.filter(i => i.get('usedBy')).length,
    },
    residentLinks: links,
    usage: usageOf(usageDays, now),
  };
}

// The deployed build: the main bundle hash in the live index.html, as the app reports it.
let liveBuild = null;
async function deployedBuild() {
  const site = SITES[projectId];
  if (!site || process.env.FIRESTORE_EMULATOR_HOST) return null;
  const html = await fetch(site, { headers: { 'cache-control': 'no-cache' } }).then(r => r.text()).catch(() => '');
  return /main-([\w-]+)\.js/.exec(html)?.[1] ?? null;
}

(async () => {
  const now = Date.now();
  liveBuild = await deployedBuild();
  const kitchens = await get(db.collection('kitchens'));
  const rows = [];
  for (const k of kitchens) rows.push(await kitchen(k, now));
  rows.sort((a, b) => b.purchases.last30 - a.purchases.last30 || a.name.localeCompare(b.name, 'da'));
  // Reads and writes per quota day. The emulator has no Monitoring.
  const usage = process.env.FIRESTORE_EMULATOR_HOST ? [] : await dailyUsage(accessToken, projectId, 7).catch(() => []);
  // The maker's own use of the app (its counts are kept under its uid, which is not a kitchen).
  let makerUsage = null;
  for (const a of await get(db.collection('admins'))) {
    const days = await get(db.collection('kitchens').doc(a.id).collection('usage').where(FieldPath.documentId(), '>=', dayKey(now - 29 * DAY)));
    if (days.length) makerUsage = usageOf(days, now);
  }
  const stats = { at: Timestamp.fromMillis(now), usage, build: liveBuild, kitchens: rows, makerUsage, reads };

  for (const r of rows) {
    console.log(`${r.name.padEnd(18)} ${String(r.purchases.last7).padStart(4)} buys/7d  ${String(r.purchases.last30).padStart(5)} buys/30d  ` +
      `app ${r.app ?? '-'}  ${r.logins.length} logins  ${r.residents.active} residents  ${r.meals.eaten30} meals/30d  ` +
      `${Object.values(r.usage.days).reduce((n, x) => n + x, 0)} counted/30d`);
  }
  console.log(`deployed build ${liveBuild ?? '?'}`);
  console.log(`${rows.length} kitchens, about ${reads} reads`);
  if (args.dry) return;
  await db.doc('adminStats/latest').set(stats);
  console.log(`wrote adminStats/latest on ${projectId}`);
})().catch(e => { console.error(e.message); process.exit(1); });
