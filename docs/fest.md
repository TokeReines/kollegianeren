# Parties with guests

A kitchen has a party, and the residents' friends drink from the fridge too. Asked for by Ny2 and
put to the kitchens as a proposal (Aktuelt, Forslag) in December 2026. A party is made in the app
with its guests on it. While it is on, the guests stand on the buy page and buy under their own
name, **on their host's bill**. The party is the host's overview: what each guest bought, so the
host can get the money back from their friends, and so the treasurer can see why room 822 drank 80
beers that night.

There is no choice about who pays: a guest's drinks are always the host's, in Regnskab, Statistik
and the battles (bringing ten friends to a battle counts). How the host gets the money back is up
to them; the app only helps with the overview, a tick per guest and texts to send.

Logic: `src/app/interfaces/party.ts` (tested in `party.spec.ts`). I/O: `PartyService`, and
`PurchaseService.sell` and `remove` for the sales. Screens: `src/app/components/party/`.

## Data

`kitchens/{kid}/parties/{id}`, one document per party:

| Field | What |
| --- | --- |
| `title`, `from`, `to` | Its name, when it started and when it stops (see The evening). At most 72 hours. |
| `guests` | Per guest id: `name` and `hostId`, the resident who brought them. At most 60. |
| `tally` | Per guest id: `units` and `kr` bought so far. |
| `paid` | Per guest id, when ticked: the guest has paid the host back. The host's list, not money the kitchen counts. |

A guest's purchase is an ordinary purchase **on the host** (`userId`, `userName`, `userRoom` are
the host's), with three more fields:

- `party` and `guest`: the party's id and the guest's id (random letters, not the name).
- `partyTitle`: the party's title at the time, so Regnskab can say why after the party is deleted.

The guest's `tally` on the party moves in the same batch, so the party always adds up to its
purchases. Taking the purchase back ("Seneste køb", where it shows as "Emil, gæst hos Anna") moves it
back, if the party is still there (`remove` reads the party once to know). The note in `removed/`
carries `party` and `guest`, so the nightly summary takes it off the right line.

Stock, the sold counter, battles between kitchens and the kitchen's own battles count a guest's
drinks as the host's. A host with two guests in one sale gets both (one battle write per guest).

## The evening

- **Making one:** the "Fest" button in the top bar of the buy page, by "Battle". Any of the
  kitchen's logins, the tablet too. A party has no times to fill in: it starts now and runs until
  someone stops it. A guest who turns up at two at night is added there and then: a tap on the
  party's chip in "Lige nu" opens the panel, and "Tilføj gæst" is on the party's card. One way
  only, like the battle chips.
- **While it is on:** a chip in the "Lige nu" row above the buy page, and the guests above the residents under
  "Gæster", each with the host's room. A guest is chosen like a resident, also together with
  residents. A guest whose host has moved out is not shown.
- **Stopping:** "Stop festen" on the card, by any login (the tablet too), sets `to` to now. The
  guests leave the buy page. Forgotten, it stops by itself at the first noon at least 12 hours
  after the start (`autoEnd`), so a party going past midnight is never cut short. "Åbn igen" opens
  it until the next such noon, within 72 hours of the start (`reopenEnd`).

## Afterwards

A stopped party stays, names and all, so the host can come back a week later and see who still
owes what. Settling between friends takes time.

- **The card:** the guests under their hosts, each with what they bought, and a "Har betalt" tick.
  Per host the sum and what is missing; for the party what was bought, paid back and missing.
- **Kopiér besked til gæsten** (a guest's menu): the host's message to one friend, with the amount.
- **Kopiér opsummering:** the party as plain text for a group chat: per host the guests who bought
  something, units, kroner and ✅ for those who have paid, and the sums (`partySummary`). The copy
  button by a host's name gives only that host's part.
- **Slet festen:** any login but a locked screen, at any time. The party and the guests' names go;
  the purchases stay on the hosts' bills. A party stopped more than 3 months ago
  (`PARTY_STALE_DAYS`) asks "Har alle betalt? Så slet festen." Nothing is ever deleted by itself.
- **The list:** the panel watches the parties that are on or stopped within 31 days
  (`PARTY_RECENT_DAYS`). Older ones are read only when someone taps "Tidligere fester".

## Regnskab

A host's line includes their guests' purchases. A 🎉 by the name shows that guests bought on the
bill, with the parties' titles, and opens the parties. The Excel file gets a sheet "Fester": per
party and host the first day, the party, the host, the number of guests, units and kroner
(`partyTable`). Both come from the purchases (`party`, `partyTitle`, `guest`), so they hold after
the party is deleted.

The nightly summary (`ops/lib/accounts-summary.js`) keeps the guests' part of each resident's day
in `f` (per "party|guest", per product), inside the usual totals, so an app from before it sees the
same totals. `fromSummary` gives the guests' part lines of their own, with the party on them.

## Rules

- `parties`: every login of the kitchen reads, creates (empty `tally` and `paid`), updates and
  deletes. Trusted like the sold counter: the money is on the hosts' bills either way.
- `purchases`: `party`, `partyTitle` (at most 80 characters) and `guest` go together or not at
  all. A note in `removed/` may carry `party` and `guest`, and only the purchase's own.

A party puts the kitchen's screen in front of people who are not residents. A screen signed in as
the owner or treasurer can be locked to buying: "Lås til køb" on the parties panel while a party is
on, and in the account menu. Whoever locks it chooses a code for the lock, 4 to 8 digits (1234 will
do for an evening): it has nothing to do with the login's password and is kept on the device only,
as a salted hash (`interfaces/lock.ts`). Locked, the screen acts as a tablet login
(`AuthService.locked`, which `canManage` and `manageGuard` respect), only Ølsystem can be opened,
and "Låst til køb" shows in the top bar until the code is typed; after 3 wrong ones each try waits
30 seconds. A locked screen buys, and takes back its own purchases of the last minute, and that is
all: the party chip only shows the party (a tap opens nothing), the parties and battles
buttons are gone, the battle chips do nothing and a live call from another kitchen cannot be
answered. Adding a guest, stopping a party and the rest take the lock off first. A reload does not
open it. The maker's Admin page shows which screens are locked and since when: locking writes the
lock's id and time into the login's `appVersions` document (`locks`), opening it or logging out
takes it out again, and the build report when the app starts says it once more (`AuthService.reportLock`).
Never the code or its hash. A forgotten
code: "Glemt koden?" logs out, and logging in again takes the login's real email and password. The
lock guards the app's screens only, not the rules: a shared screen is best given a tablet login of
its own (Adgang).

## Privacy

Guests' names are on the party document only, seen by the kitchen's own logins only, and kept until
the party is deleted. They are not in purchases (only a random guest id), the summaries, the backup
(which snapshots residents and products) or Statistik. The privacy page says so.

## Reads

One live listener on the recent parties per screen (a handful of documents), and the earlier ones
only when asked. A guest's sale is one more write in the sale's batch, and one read on each of the
kitchen's screens; taking one back reads the party once.
