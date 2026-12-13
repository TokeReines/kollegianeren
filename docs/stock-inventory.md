# Stock inventory and discrepancy log

Treasurers already track product stock on each item (`products/{id}.stock`), and sales move it automatically. Until now, adding a delivery or correcting a wrong count overwrote the number without leaving a record. Over a semester a kitchen could not tell restocks from missing drinks, see which products drift most, or export a history for kitchen meetings.

This feature adds an immutable log of stock counts, restocks, and manual fixes under `kitchens/{kid}/stockLogs`, along with a dedicated inventory page for doing full physical counts and bulk restocks.

## Data model

Each stock event is one compact document under the kitchen. Product documents are still updated with partial writes touching only `{stock}`, never writing the whole product back, so concurrent tablet sales are not lost.

| Collection | Fields | Written by | Notes |
| --- | --- | --- | --- |
| `kitchens/{kid}/stockLogs/{logId}` | `kind` (`restock`, `fix`, `count`), `at` (server timestamp), `by` (uid), `byEmail` (string ≤ 200 or `null`), `note` (string ≤ 300), `items` (1 to 150 items), `totalDeltaUnits` (int), `totalDiffCost` (number), `totalDiffSell` (number) | owners and treasurers, immutable | Written in the same `writeBatch` as the `{stock}` updates on `products/`. |

Each entry in `items` records a snapshot of that product at the moment of the action:

- `productId`, `productName`
- `expected` (stock before the change), `actual` (stock after), `delta` (`actual - expected`)
- `unitPrice` (sale price) and `unitCost` (purchase price, or `null`)

When computing cost impact, `unitCost` is used when present and falls back to `unitPrice` otherwise. Discrepancy summaries aggregate `count` and `fix` logs per product and leave `restock` logs out, sorted by worst cost loss first.

### Concurrent sales safety

- **Restocks** (`commitRestock` and `ProductService.adjustStock`) use `increment(delta)` on `products/{id}.stock` inside a `writeBatch` with the `stockLogs` insert. A sale tapped on the kitchen tablet at the same time is preserved.
- **Physical counts and fixes** (`commitCount` and `ProductService.setStock`) update only `{stock: actual}` on products that actually changed (`delta !== 0`), leaving untouched products and other fields (`price`, `sold`, `active`) alone.
- **Starting or stopping tracking** (`stock: null` to a starting number, or back to `null`) writes only `{stock}` and does not create a bogus discrepancy entry.

## Spark quota impact

The feature stays well inside the free Spark tier:

- **Buy page (tablets):** 0 extra reads and 0 extra writes. Tablets never read or write `stockLogs`.
- **Inventory page (managers only):** reuses the existing `products` listener and opens one `stockLogs` listener ordered by `at desc` with `limit(50)`, counted by `read-meter.ts`.
- **Writes:** one batch per count or restock session (1 write per changed product plus 1 `stockLogs` doc). No composite Firestore indexes are required because the query sorts on a single field (`at`).

## Security rules

`match /stockLogs/{logId}` inside `match /kitchens/{kid}`:

- **Read:** `canManage(kid)` (owners and treasurers only; tablets and other kitchens are denied).
- **Create:** `canManage(kid)` with strict field validation (`hasOnly`/`hasAll` on the nine allowed keys, `kind in ['restock', 'fix', 'count']`, `at == request.time`, `by == request.auth.uid`, bounded `byEmail`, `note`, `items`, and totals).
- **Update and delete:** denied for everyone (`if false`), keeping the audit trail append-only like `removed/`.
- Excluded from the kitchen catch-all `match /{collection}/{rest=**}` rule so it cannot be bypassed.

## Workflow

- **Quick stock dialog (`ProductStockDialogComponent`):** clicking add ("Læg til") logs a `restock`, and fixing a tracked count to a new number ("Ret lager") logs a `fix`, both atomically with the stock update.
- **Inventory page (`/inventory`, behind `manageGuard`):**
  - **Count tab:** walk the fridge with crate/tray + loose pack math (`crates * packSize + loose`), see live expected vs. counted deltas in units and kr., add a short note, and commit once. Every product with an entered count is logged automatically (including products whose count matches expected), while blank rows are left out.
  - **Restock tab:** enter delivered quantities for multiple products (with `+30`, `+24`, `+12` quick-add chips) and commit them together using `increment`.
  - **Session draft persistence:** unfinished count and restock inputs, pack helpers, and notes are saved per kitchen in `sessionStorage` so switching tabs, navigating away, or reloading does not lose work. Drafts clear on successful commit or when explicitly cleared.
  - **Discrepancies tab:** displays a responsive discrepancy-over-time trend chart (per-event bars and cumulative line in kr. or units, filterable by product), a clickable per-product cumulative discrepancy bar list, the recent audit log, and Danish Excel CSV export (UTF-8 BOM, semicolons, decimal commas).
