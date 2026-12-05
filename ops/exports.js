#!/usr/bin/env node
// "Hent jeres data": the app queues kitchens/{kid}/exports/{id} (status "queued", Adgang); this job,
// on tokeserver every quarter of an hour, builds the kitchen's zip (lib/kitchen-export.js: purchases,
// residents and products as spreadsheets, and everything as one JSON file) and stores it in
// Firestore, where the app downloads it: the free plan has no Cloud Storage.
//
// Cheap on the read quota: the purchases come from the local backup (backup.js), and only those
// since the last backup are read live, with the residents, products, food club and what was taken
// back since. An idle run is 1 read. The zip goes in exports/{id}/parts/{n}, at most PART bytes
// each (Firestore's limit is 1 MiB a document); the export document gets the status and what the
// app shows about it. Only the newest --keep exports of a kitchen are kept.
//
//   node exports.js --project prod --from ~/kollegianeren-backups/firebase-ehp [--keep 5] [--dry]
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { FieldValue, Timestamp } = require('firebase-admin/firestore');
const { init, parseArgs } = require('./lib/firebase');
const { encode } = require('./lib/codec');
const { ANONYMOUS_NAME } = require('./lib/scrub');
const { kitchenFiles } = require('./lib/kitchen-export');
const { zip } = require('./lib/zip');

const args = parseArgs();
const { db, auth } = init(args.project);
const FROM = String(args.from || path.join(os.homedir(), 'kollegianeren-backups', 'firebase-ehp'));
const KEEP = +(args.keep || 5);
// --part only to try the splitting by hand.
const PART = +(args.part || 900e3);
// A run that died halfway leaves "working"; after this long the next run takes it again.
const STALE_MS = 60 * 60e3;

let reads = 0;
const log = (...m) => console.log(new Date().toISOString(), ...m);
const readNdjson = file => zlib.gunzipSync(fs.readFileSync(file)).toString('utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const idOf = p => p.split('/').pop();
const docs = snap => {
  reads += Math.max(1, snap.size);
  return snap.docs.map(d => ({ id: d.id, ...encode(d.data()) }));
};

// The kitchen's purchases: the backup's, less those taken back since, plus the ones after it.
async function purchasesOf(kid, st) {
  const k = db.doc(`kitchens/${kid}`);
  const byId = new Map();
  const pdir = path.join(FROM, 'purchases', kid);
  if (st && fs.existsSync(pdir)) {
    // Later files overwrite earlier copies (the names start with the run time).
    for (const f of fs.readdirSync(pdir).sort()) for (const r of readNdjson(path.join(pdir, f))) byId.set(idOf(r.path), { id: idOf(r.path), ...r.data });
  }
  // From the newest backed-up moment itself: a group purchase shares one timestamp.
  const after = st?.newest ? k.collection('purchases').where('timestamp', '>=', new Timestamp(st.newest.s, st.newest.n)) : k.collection('purchases');
  for (const p of docs(await after.get())) byId.set(p.id, p);
  const rdir = path.join(FROM, 'removed', kid);
  const removed = new Set(fs.existsSync(rdir) ? fs.readdirSync(rdir).flatMap(f => readNdjson(path.join(rdir, f)).map(r => r.id)) : []);
  const since = st?.removedThrough ? k.collection('removed').where('removedAt', '>', new Timestamp(st.removedThrough.s, st.removedThrough.n)) : k.collection('removed');
  for (const r of docs(await since.get())) removed.add(r.id);
  for (const id of removed) byId.delete(id);
  return [...byId.values()];
}

async function build(kid, state) {
  const k = db.doc(`kitchens/${kid}`);
  const kitchenSnap = await k.get();
  reads++;
  if (!kitchenSnap.exists) throw new Error('the kitchen is gone');
  const [residents, products, foodClub] = await Promise.all(['users', 'products', 'meals'].map(async c => docs(await k.collection(c).get())));
  const st = state.kitchens?.[kid];
  const purchases = await purchasesOf(kid, st);
  // Anonymised today, before tonight's backup carries it into the files (lib/scrub.js).
  const gone = new Set(residents.filter(r => r.anonymisedAt).map(r => r.id));
  for (const p of purchases) if (gone.has(p.userId)) Object.assign(p, { userName: ANONYMOUS_NAME, userRoom: null });
  const built = kitchenFiles({ kitchen: { id: kid, ...encode(kitchenSnap.data()) }, residents, products, foodClub, purchases, exportedAt: new Date() });
  // Every purchase back to the kitchen's first, once the backup keeps them all (backup.js --keep-days 0).
  const complete = !!st?.backfillDone && state.keepDays === 0;
  return { ...built, complete };
}

async function requester(uid) {
  try {
    return (await auth.getUser(uid)).email || null;
  } catch {
    return null;
  }
}

const quotaGone = e => /RESOURCE_EXHAUSTED|Quota exceeded/i.test(String(e?.message));

async function handle(ref, data, state) {
  const kid = ref.parent.parent.id;
  if (args.dry) {
    const b = await build(kid, state);
    const file = zip(b.files);
    log(`${kid}/${ref.id}: ${b.counts.purchases} purchases (${b.purchasesFrom} to ${b.purchasesTo}), complete ${b.complete}, zip ${Math.round(file.length / 1024)} KB`);
    if (args.out) fs.writeFileSync(args.out, file);
    return;
  }
  await ref.update({ status: 'working', startedAt: FieldValue.serverTimestamp() });
  try {
    const b = await build(kid, state);
    const file = zip(b.files);
    const parts = Math.ceil(file.length / PART);
    for (let i = 0; i < parts; i++) await ref.collection('parts').doc(String(i)).set({ data: file.subarray(i * PART, (i + 1) * PART) });
    const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Copenhagen' });
    const name = `kollegianeren-${(state.kitchenNames?.[kid] || kid).slice(0, 20)}-${day}.zip`.replace(/[^\w.æøåÆØÅ-]+/g, '-');
    await ref.update({
      status: 'ready', doneAt: FieldValue.serverTimestamp(), requestedByEmail: await requester(data.requestedBy),
      file: { name, size: file.length, parts }, counts: b.counts, purchasesFrom: b.purchasesFrom, purchasesTo: b.purchasesTo, complete: b.complete,
    });
    log(`${kid}/${ref.id}: ready, ${b.counts.purchases} purchases, ${Math.round(file.length / 1024)} KB in ${parts} part(s)`);
  } catch (e) {
    // The day's free reads are used up: it waits for the next run instead of failing.
    const retry = quotaGone(e);
    await ref.update(retry ? { status: 'queued', startedAt: FieldValue.delete() } : { status: 'failed', doneAt: FieldValue.serverTimestamp(), error: String(e.message).slice(0, 200) })
      .catch(() => undefined);
    log(`${kid}/${ref.id}: ${retry ? 'quota used up, left queued' : 'failed'}: ${e.message}`);
  }
}

// The newest KEEP exports of a kitchen stay; older ones go, with their parts.
async function prune(kid) {
  const all = await db.collection(`kitchens/${kid}/exports`).orderBy('requestedAt', 'desc').get();
  reads += Math.max(1, all.size);
  for (const d of all.docs.slice(KEEP)) {
    const parts = d.get('file.parts') || 0;
    const batch = db.batch();
    for (let i = 0; i < parts; i++) batch.delete(d.ref.collection('parts').doc(String(i)));
    batch.delete(d.ref);
    await batch.commit();
    log(`${kid}/${d.id}: removed (only the newest ${KEEP} are kept)`);
  }
}

(async () => {
  const stateFile = path.join(FROM, 'state.json');
  if (!fs.existsSync(stateFile)) throw new Error(`no backup at ${FROM}`);
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  // Names for the file names, from the backup's newest snapshot of the kitchens.
  const sdir = path.join(FROM, 'snapshots');
  const snaps = fs.existsSync(sdir) ? fs.readdirSync(sdir).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort() : [];
  const kitchens = snaps.length && fs.existsSync(path.join(FROM, 'snapshots', snaps.at(-1), 'kitchens.ndjson.gz'))
    ? readNdjson(path.join(FROM, 'snapshots', snaps.at(-1), 'kitchens.ndjson.gz')) : [];
  state.kitchenNames = Object.fromEntries(kitchens.map(r => [idOf(r.path), r.data.name]));

  if (args.kitchen) {
    // By hand: one kitchen's zip without a request, to look at (--out FILE); nothing is written.
    if (!args.dry) throw new Error('--kitchen only with --dry');
    await handle(db.doc(`kitchens/${args.kitchen}/exports/manual`), {}, state);
    return;
  }
  const waiting = await db.collectionGroup('exports').where('status', 'in', ['queued', 'working']).get();
  reads += Math.max(1, waiting.size);
  const done = new Set();
  for (const d of waiting.docs) {
    if (d.get('status') === 'working' && Date.now() - (d.get('startedAt')?.toMillis() ?? 0) < STALE_MS) continue;
    await handle(d.ref, d.data(), state);
    done.add(d.ref.parent.parent.id);
  }
  if (!args.dry) for (const kid of done) await prune(kid);
  if (waiting.size) log(`${waiting.size} waiting, ${done.size} kitchen(s) handled, ${reads} reads`);
})().catch(e => { console.error(e.message); process.exit(1); });
