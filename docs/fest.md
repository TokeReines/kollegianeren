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
| `title`, `from`, `to` | Its name and when it is on. At most 72 hours. |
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
  kitchen's logins, the tablet too: a guest who turns up at two at night is added there and then.
- **While it is on:** a strip above the buy page, and the guests above the residents under
  "Gæster", each with "gæst hos" and the host's room. A guest is chosen like a resident, also
  together with residents.
- **Afterwards:** the guests leave the buy page when the party ends. The party stays in the list
  until it is closed.

## Settling

On the party's card, guest by guest. Everyone sees the amounts and can copy the message to a guest
(what they bought, the amount, and the kitchen's MobilePay number from Regnskab). The rest is the
treasurer's and the owner's:

- **Betalt:** the guest paid the kitchen. `settled` gets `paid` and the amount.
- **På værtens regning:** the amount moves to the host's bill. Two lines in `purchases` under the
  product id `fest-{party}-{guest}` (`moveLines`): the amount on the host, and the same amount off
  the guests' line as a negative price. The kitchen's total is as before, and the host pays it with
  the rest of their bill. Only managers may write these lines.
- **Fortryd afregning:** takes either back. A move's two lines are taken back with their notes in
  `removed`, like a food club bill.
- A purchase made or taken back after a guest was settled shows as a difference on the guest; the
  treasurer undoes the settling and settles again.
- **Afslut festen:** once it is over and nothing is open, the treasurer closes it, which deletes the
  document and the guests' names with it. A party nobody bought at can be deleted by anyone.

**Regnskab** shows the guests' line with what is still open on the parties and a link to them, in
place of the tick the residents have: it is settled on the parties, not per period. It is left out
of the count of who has paid, and of the Excel file's payments sheet.

Lines that are not sales (`fest-…`, like the food club's `madklub-…`) are left out of Statistik
(`stats.ts`, `ops/stats-summary.js`) and of the drinks count in `ops/league.js`.

## Rules

- `parties`: every login of the kitchen reads, creates (empty `tally` and `settled`), and updates
  everything but `settled`; only managers change `settled`. Deleting: anyone while `tally` is
  empty, otherwise managers.
- `purchases`: `party` and `guest` are allowed only together and only with `userId` `guests`. A
  negative price is allowed only on a food club bill or a guest move, and a guest move only for
  managers.

What a tablet may do is on trust, like the rest of the tab: it can already buy in anyone's name.

## Privacy

Guests' names are on the party document only, seen by the kitchen's own logins only, and gone when
the party is closed. They are not in purchases, the summaries, the backup (which snapshots residents
and products) or Statistik. The privacy page says so.

## Reads

One live listener on `parties` per screen (the parties not yet closed: a handful of documents). A
guest's sale is one more write in the sale's batch, and one read on each of the kitchen's screens.
