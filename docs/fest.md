# Parties with guests

A kitchen has a party, and the residents' friends drink from the fridge too. Asked for by Ny2 and
put to the kitchens as a proposal (Aktuelt, Forslag) in December 2026. A party is made in the app
with its guests on it; while it is on, the guests stand on the buy page and buy under their own
name; afterwards each guest is settled on the party.

Logic: `src/app/interfaces/party.ts` (tested in `party.spec.ts`). I/O: `PartyService`, and
`PurchaseService.sell` and `remove` for the sales. Screens: `src/app/components/party/`.

## Data

`kitchens/{kid}/parties/{id}`, one document per party:

| Field | What |
| --- | --- |
| `title`, `from`, `to` | Its name, when it started and when it stops (see The evening). At most 72 hours. |
| `guests` | Per guest id: `name` and `hostId`, the resident who brought them. At most 60. |
| `tally` | Per guest id: `units` and `kr` bought so far. |
| `settled` | Per guest id: `how` (`paid` or `host`), the `kr` settled, and `at`. |

A guest's purchase is an ordinary document in `purchases`, with three things that differ:

- `userId` is `guests` and `userName` is "Gæster" for every guest, so Regnskab, its Excel file, the
  nightly summary and the backup see **one shared line** and no guest's name.
- `party` and `guest` say whose it is.
- The guest's `tally` on the party moves in the same batch, so the party always adds up to its
  purchases. Taking the purchase back ("Seneste køb") moves it back, while the party is still there.

Stock, the sold counter and battles between kitchens count a guest's drinks like anyone's. A battle
inside the kitchen does not: it is between residents.

## The evening

- **Making one:** the "Fest" button on the buy page, by "Battle" and "Seneste køb". Any of the
  kitchen's logins, the tablet too. A party has no times to fill in: it starts now and runs until
  someone stops it. A guest who turns up at two at night is added there and then ("Tilføj gæst" on
  the strip or the card).
- **While it is on:** a strip above the buy page, and the guests above the residents under
  "Gæster", each with the host's room. A guest is chosen like a resident, also together with
  residents.
- **Stopping:** "Stop festen" on the card, by any login (the tablet too), sets `to` to now. The
  guests leave the buy page, and settling starts. Forgotten, it stops by itself at the first noon at
  least 12 hours after the start (`autoEnd`), so a party going past midnight is never cut short and
  the guests do not stop buying because the party ran out. "Åbn igen" opens it until the next such
  noon, within 72 hours of the start (`reopenEnd`), for a guest who still wants to buy.
- **Afterwards:** the party stays in the list until it is closed.

## Settling

On the party's card, guest by guest. Everyone sees the amounts and can copy the message to a guest
(what they bought, the amount, and the kitchen's MobilePay number). The number is shown at the top
of the parties panel and of Regnskab, and the treasurer changes it in either place. The rest is the
treasurer's and the owner's, once the party is stopped:

- **Betalt:** the guest paid the kitchen. `settled` gets `paid` and the amount.
- **På værtens regning:** the amount moves to the host's bill. Two lines in `purchases` under the
  product id `fest-{party}-{guest}` (`moveLines`): the amount on the host, and the same amount off
  the guests' line as a negative price. The kitchen's total is as before, and the host pays it with
  the rest of their bill. Only managers may write these lines.
- **Fortryd afregning:** takes either back. A move's two lines are taken back with their notes in
  `removed`, like a food club bill.
- A purchase made or taken back after a guest was settled shows as a difference on the guest; the
  treasurer undoes the settling and settles again.
- **Afslut festen:** once it is stopped and every guest who bought is settled, the treasurer closes
  it, which deletes the document and the guests' names with it. The purchases are never deleted:
  they stay on the guests' line in Regnskab (and on the host's, for a move). A party nobody bought
  at can be deleted by anyone.

**Regnskab** shows the guests' line with what is still open on the parties and a link to them, in
place of the tick the residents have: it is settled on the parties, not per period. It is left out
of "I alt at opkræve" (mostly it was paid on MobilePay on the night), of the count of who has paid,
and of the Excel file's payments sheet. A note under the total says what the guests bought in the
period and what is still missing on the parties.

Lines that are not sales (`fest-…`, like the food club's `madklub-…`) are left out of Statistik
(`stats.ts`, `ops/stats-summary.js`) and of the drinks count in `ops/league.js`.

## Rules

- `parties`: every login of the kitchen reads, creates (empty `tally` and `settled`), and updates
  everything but `settled`; only managers change `settled`. Deleting: anyone while `tally` is
  empty, otherwise managers only, and only once `to` is past and every guest in `tally` is in
  `settled`. `PartyService.close` first drops tally entries that came back to nothing (a guest whose
  purchases were all taken back), so they do not block it.
- `purchases`: `party` and `guest` are allowed only together and only with `userId` `guests`. A
  negative price is allowed only on a food club bill or a guest move, and a guest move only for
  managers.

What a tablet may do is on trust, like the rest of the tab: it can already buy in anyone's name.

A party puts the kitchen's screen in front of people who are not residents. A screen signed in as
the owner or treasurer can be locked to buying: "Lås til køb" on the parties panel, and in the
account menu. Whoever locks it chooses a code for the lock, 4 to 8 digits (1234 will do for an
evening): it has nothing to do with the login's password and is kept on the device only, as a
salted hash (`interfaces/lock.ts`). Locked, the screen acts as a tablet login (`AuthService.locked`,
which `canManage` and `manageGuard` respect) and shows "Låst til køb" in the top bar, until the code
is typed; after 3 wrong ones each try waits 30 seconds. A locked screen cannot make a party or
rename one, and adding a guest asks for the lock's code (`lockCodeOk`): a made-up guest would drink
on a host's bill. Stopping and opening again stay, as anyone can undo them. A reload does not open it. A forgotten code:
"Glemt koden?" logs out, and logging in again takes the login's real email and password. The lock
guards the app's screens only, not the rules: a shared screen is best given a tablet login of its
own (Adgang).

## Privacy

Guests' names are on the party document only, seen by the kitchen's own logins only, and gone when
the party is closed. They are not in purchases, the summaries, the backup (which snapshots residents
and products) or Statistik. The privacy page says so.

## Reads

One live listener on `parties` per screen (the parties not yet closed: a handful of documents). A
guest's sale is one more write in the sale's batch, and one read on each of the kitchen's screens.
