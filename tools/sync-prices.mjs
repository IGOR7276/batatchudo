/* Syncs each product page's JSON-LD Product data from data/catalog.json, so
 * pages always match the authoritative price.html, and enriches offers with the
 * fields Google expects for merchant listings (itemCondition, shipping,
 * returns, Google product category).
 *
 * - price/availability come from price.html (via data/catalog.json)
 * - offers are removed when there is no price, and a Product without offers,
 *   review or aggregateRating is removed entirely (Google flags it otherwise)
 *
 * Run: node tools/sync-prices.mjs
 */
import { readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { updateShop } from './shop.mjs';

const root = process.cwd();
const catalog = JSON.parse(await readFile(path.join(root, 'data', 'catalog.json'), 'utf8'));

const season = (await readFile('price.html', 'utf8')).match(/class="season-badge">[^<]*?(\d{4}[–-]\d{4})/)[1];
const bySlug = new Map();
for (const p of catalog.products) {
  if (!p.slug || p.available == null) continue;
  if (!bySlug.has(p.slug)) bySlug.set(p.slug, []);
  bySlug.get(p.slug).push(p);
}

const AVAIL = {
  true: 'https://schema.org/InStock',
  false: 'https://schema.org/OutOfStock',
};

const CATEGORY = [
  {
    '@type': 'CategoryCode',
    inCodeSet: 'https://www.google.com/basepages/producttype/taxonomy-with-ids.en-US.txt',
    codeValue: 'Home & Garden > Plants',
  },
  'Саженцы и клубни батата',
];

const RETURN_POLICY = {
  '@type': 'MerchantReturnPolicy',
  applicableCountry: 'RU',
  returnPolicyCategory: 'https://schema.org/MerchantReturnNotPermitted',
};

const SHIPPING_DETAILS = {
  '@type': 'OfferShippingDetails',
  shippingRate: { '@type': 'MonetaryAmount', value: '350', currency: 'RUB' },
  shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'RU' },
  deliveryTime: {
    '@type': 'ShippingDeliveryTime',
    handlingTime: { '@type': 'QuantitativeValue', minValue: 1, maxValue: 3, unitCode: 'DAY' },
    transitTime: { '@type': 'QuantitativeValue', minValue: 3, maxValue: 10, unitCode: 'DAY' },
  },
};

const scriptRe = /(\r?\n[ \t]*)?(<script[^>]+type="application\/ld\+json"[^>]*>)([\s\S]*?)(<\/script>)/gi;

const files = (await readdir(root)).filter((f) => f.endsWith('.html'));
let updated = 0;
const report = [];

for (const file of files) {
  const slug = file.replace(/\.html$/, '');
  const rows = bySlug.get(slug) || [];
  // Never apply the last variant's price to an entire multi-product page.
  const product = rows.length === 1 ? rows[0] : null;
  let html = await readFile(path.join(root, file), 'utf8');

  const withShop = updateShop(html, slug, rows, season);
  const next = withShop.replace(scriptRe, (full, lead = '', open, body, close) => {
    let data;
    try { data = JSON.parse(body); } catch { return full; }
    if (data['@type'] !== 'Product') return full;

    const before = JSON.stringify(data);
    const exotic = rows.some(row => ['semena', 'sazhentsy'].includes(row.section));
    data.category = exotic ? [CATEGORY[0], 'Саженцы и семена экзотических растений'] : CATEGORY;
    if (data.offers) {
      data.offers.itemCondition = 'https://schema.org/NewCondition';
      data.offers.hasMerchantReturnPolicy = RETURN_POLICY;
      data.offers.shippingDetails = SHIPPING_DETAILS;
      if (product && product.price != null) data.offers.price = String(product.price);
      if (product && (product.available === true || product.available === false)) {
        data.offers.availability = AVAIL[product.available];
      }
      if (data.offers.price == null || data.offers.price === '') delete data.offers;
    }
    // Product rich results need at least one of offers, review or aggregateRating.
    if (!data.offers && !data.review && !data.aggregateRating) return '';
    if (JSON.stringify(data) === before) return full;
    const json = JSON.stringify(data, null, 2);
    return lead + open + '\n' + (exotic ? json.replace(/^/gm, '  ') : json) + '\n  ' + close;
  });

  const output = html.includes('\r\n') ? next.replace(/\r?\n/g, '\r\n') : next;
  if (output !== html) {
    await writeFile(path.join(root, file), output, 'utf8');
    updated++;
    report.push(file);
  }
}

console.log(`updated ${updated} page(s)`);
if (report.length) console.log(report.join('\n'));
