export interface Product {
  id: string;
  name: string;
  price: number;
  retailPrice: number | null;
  // A picture URL, or a Cloudinary public id in clId (uploads). At most one is set.
  image: string;
  clId: string;
  // In the fridge: shown on the buy page.
  active: boolean;
  // Units in stock; absent when the kitchen does not track stock for this product ("Følg lager").
  stock?: number | null;
  // Warn when stock is at or below this (default LOW_STOCK_DEFAULT).
  lowStock?: number;
  // Units sold, counted up with every sale; orders the buy page (most bought first).
  sold?: number;
  // What it is, for battles between the kitchens ("most beers"). Absent until a manager sets it.
  category?: ProductCategory | null;
  // Svind: what counts of the stock found missing (negative) or extra, per month ("2026-12": -5).
  // Counted up with every "Ret lager" and Optælling (ProductService.count), shown under Statistik.
  shrink?: Record<string, number>;
}

export const PRODUCT_CATEGORIES = ['beer', 'cider', 'soda', 'water', 'wine', 'spirits', 'snack', 'other'] as const;
export type ProductCategory = typeof PRODUCT_CATEGORIES[number];

// Battles about "most beers" count only products set as beer: a kitchen with none scores 0.
// False until the products have loaded, so nothing is said about a list not yet there.
export function lacksBeer(products: Pick<Product, 'active' | 'category'>[]): boolean {
  return products.length > 0 && !products.some(p => p.active && p.category === 'beer');
}

export type ProductFields = Omit<Product, 'id'>;
// What the product dialog edits.
export type EditableProduct = Pick<Product, 'name' | 'price' | 'retailPrice' | 'image' | 'clId' | 'active' | 'category'>;

// A new product: what the dialog edits, and the stock to start from if it is to be tracked.
export type NewProduct = EditableProduct & Pick<Product, 'stock'>;

export const LOW_STOCK_DEFAULT = 5;

export function tracksStock<T extends object>(p: T & Pick<Product, 'stock'>): p is T & {stock: number} {
  return typeof p.stock === 'number';
}

// Units left of a product with tracked stock, never below 0; null when stock is not tracked.
// A tracked product cannot be bought beyond this, and shows as sold out at 0: it never disappears.
export function stockLeft(p: Pick<Product, 'stock'>): number | null {
  return typeof p.stock === 'number' ? Math.max(0, p.stock) : null;
}

// Whether `amount` each for `buyers` people fits in what is left. Always true without tracked stock.
export function fitsStock(p: Pick<Product, 'stock'>, amount: number, buyers: number): boolean {
  const left = stockLeft(p);
  return left === null || amount * Math.max(1, buyers) <= left;
}

export function isLowStock(p: Product): boolean {
  return tracksStock(p) && p.stock <= (p.lowStock ?? LOW_STOCK_DEFAULT);
}

// The month a count goes under in Product.shrink, local time: "2026-12".
export function monthKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// The last `n` months up to and including `now`'s, oldest first.
export function lastMonths(now: Date, n: number): string[] {
  return Array.from({length: n}, (_, i) => monthKey(new Date(now.getFullYear(), now.getMonth() - (n - 1 - i), 1)));
}

// What a unit of svind cost the kitchen: the cost price, or the sale price when there is none.
function unitCost(p: Pick<Product, 'price' | 'retailPrice'>): number {
  const cost = p.retailPrice ?? p.price;
  return isFinite(Number(cost)) ? Number(cost) : 0;
}

export interface Shrink {
  // Negative: missing. Positive: more than the stock said (a delivery not put in, say).
  units: number;
  kr: number;
}

// Svind per month over `months` (oldest first), all products together.
export function shrinkByMonth(products: Pick<Product, 'shrink' | 'price' | 'retailPrice'>[], months: string[]): (Shrink & {month: string})[] {
  return months.map(month => {
    let units = 0, kr = 0;
    for (const p of products) {
      const n = Number(p.shrink?.[month]) || 0;
      units += n;
      kr += n * unitCost(p);
    }
    return {month, units, kr: Math.round(kr * 100) / 100};
  });
}

// Svind per product over `months`, most missing (in kr.) first; products that came out even are left out.
export function shrinkByProduct(products: Pick<Product, 'id' | 'name' | 'shrink' | 'price' | 'retailPrice'>[], months: string[]): (Shrink & {id: string, name: string})[] {
  return products
    .map(p => {
      const units = months.reduce((sum, m) => sum + (Number(p.shrink?.[m]) || 0), 0);
      return {id: p.id, name: p.name, units, kr: Math.round(units * unitCost(p) * 100) / 100};
    })
    .filter(r => r.units !== 0)
    .sort((a, b) => a.kr - b.kr || a.units - b.units || byName(a, b));
}

// An Optælling as typed so far: per product the count and the stock seen when it was typed in (see
// ProductService.count). Rows only for whole numbers on followed stock; units and kr. are the svind.
export function shrinkCount<P extends Pick<Product, 'id' | 'stock' | 'price' | 'retailPrice'>>(
  products: P[], counts: Record<string, {raw: string, seen: number}>,
): {rows: {product: P, seen: number, counted: number, delta: number}[], units: number, kr: number} {
  const rows = products.flatMap(product => {
    const c = counts[product.id];
    const raw = c?.raw.trim() ?? '';
    return tracksStock(product) && /^\d+$/.test(raw) ? [{product, seen: c.seen, counted: Number(raw), delta: Number(raw) - c.seen}] : [];
  });
  const units = rows.reduce((sum, r) => sum + r.delta, 0);
  const kr = rows.reduce((sum, r) => sum + r.delta * unitCost(r.product), 0);
  return {rows, units, kr: Math.round(kr * 100) / 100};
}

// Sale price minus cost price, per unit.
export function margin(p: Product): number | null {
  const price = Number(p.price), cost = Number(p.retailPrice);
  return p.retailPrice != null && isFinite(price) && isFinite(cost) ? price - cost : null;
}

export function byName(a: {name: string}, b: {name: string}): number {
  return a.name.localeCompare(b.name, 'da');
}

// A product name as saved: no stray spaces, and every word that is all small letters starts with a
// capital ("grøn tuborg" → "Grøn Tuborg", "frem/hancock" → "Frem/Hancock"). Words with a capital or a
// digit are left as typed ("JULIUS", "Mate 0,5L"), so a deliberate spelling stays, and so are small
// words after the first ("Faxe eller Free", "Lemonade inkl pant"), units ("0,5 l") and anything in
// brackets ("Monster (all colors)"). Regnskab puts names that differ only in capitals in one column
// anyway (accounting.ts, productKey).
const SMALL_WORDS = new Set(['og', 'eller', 'el', 'el.', 'med', 'uden', 'inkl', 'inkl.', 'ink', 'fra', 'på', 'm', 'm.', 'm/', 'i',
  'til', 'af', 'for', 'et', 'en', 'pant', 'aka', 'minus', 'with', 'and', 'without', 'or', 'of', 'the', 'l', 'cl', 'ml']);
const CAPITALS = new Set(['ipa', 'apa', 'neipa']);
const small = /^[^\p{L}\d]*\p{Ll}[\p{Ll}\p{P}]*$/u;

export function tidyProductName(name: string): string {
  let bracket = 0;
  return name.trim().replace(/\s+/g, ' ').split(' ').map((w, i) => {
    const inBracket = bracket > 0 || w.startsWith('(');
    bracket += (w.match(/\(/g)?.length ?? 0) - (w.match(/\)/g)?.length ?? 0);
    if (inBracket || !small.test(w) || (i > 0 && SMALL_WORDS.has(w))) {
      return w;
    }
    return w.split('/').map(part => {
      const core = part.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
      if (CAPITALS.has(core)) {
        return part.replace(core, core.toLocaleUpperCase('da'));
      }
      return i > 0 && SMALL_WORDS.has(part) ? part : part.replace(/\p{Ll}/u, c => c.toLocaleUpperCase('da'));
    }).join('/');
  }).join(' ');
}
