# Svind

Svind is what a count of the stock finds missing: the stock says 20, the fridge holds 15. It is mostly drinks taken without being put in, often at parties. Kitchens that follow the stock can see how much goes missing, on which products and in which months.

## Where it comes from

A count is the only source. There are two ways to count:

- **Ret lager** in a product's Lager dialog, for one product.
- **Optælling** on Produkter, for the whole fridge at once. Each followed product gets a box. Empty boxes are skipped, and one save writes everything in one batch.

Both go through `ProductService.count`. Each product moves by the counted number minus the stock seen when it was typed in, written as `increment`. A sale made while the count is typed in therefore stays sold, and it is not counted as svind. The same difference goes on the product under that month: `shrink: {"2026-12": -5}`.

Negative is missing. Positive is more than the stock said, for example a delivery that was not put in with Læg til. A month shows the net of the two.

Læg til (a delivery), starting to follow the stock and stopping do not touch `shrink`.

## Where it is shown

Statistik, Ølsystem: a Svind section for the last six months when any product has svind. It has one bar per month and the products with the most svind, at cost price (the sale price when there is no cost price). The section is hidden when there is nothing to show.

## Cost

- No new collection, and no new rules: managers already write products freely, and tablets may only move `stock` and `sold`.
- No extra reads on the buy page. The product documents grow by a few bytes a month.
- Statistik reads the products (one read each) for the Ølsystem view.
- A deleted product takes its svind with it.
