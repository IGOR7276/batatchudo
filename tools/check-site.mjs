import { access, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const errors = [];

async function walk(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (['.git', 'node_modules'].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await walk(full));
    else if (entry.name.endsWith('.html')) files.push(full);
  }
  return files;
}

for (const file of await walk(root)) {
  const html = await readFile(file, 'utf8');
  const relative = path.relative(root, file);
  if (html.charCodeAt(0) === 0xfeff) errors.push(`${relative}: UTF-8 BOM`);
  if (/type=["']text\/javascript/i.test(html)) errors.push(`${relative}: obsolete script type`);
  if (/<button\b(?![^>]*\btype=)/i.test(html)) errors.push(`${relative}: button without type`);

  for (const match of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let data;
    try { data = JSON.parse(match[1]); } catch (error) { errors.push(`${relative}: invalid JSON-LD (${error.message})`); continue; }
    const nodes = data['@graph'] ? data['@graph'] : [data];
    for (const node of nodes) {
      if (node['@type'] !== 'Product') continue;
      const categories = Array.isArray(node.category) ? node.category : [node.category];
      if (!categories.some((c) => c && c['@type'] === 'CategoryCode')) {
        errors.push(`${relative}: Product has no Google product category (CategoryCode)`);
      }
      if (!node.offers && !node.review && !node.aggregateRating) {
        errors.push(`${relative}: Product has no offers, review or aggregateRating`);
        continue;
      }
      if (!node.offers) continue;
      const offers = Array.isArray(node.offers) ? node.offers : [node.offers];
      for (const offer of offers) {
        if (offer.price == null || offer.price === '') {
          errors.push(`${relative}: Product offer without price`);
          continue;
        }
        if (!offer.shippingDetails) errors.push(`${relative}: offer without shippingDetails`);
        if (!offer.hasMerchantReturnPolicy) errors.push(`${relative}: offer without hasMerchantReturnPolicy`);
        if (!offer.itemCondition) errors.push(`${relative}: offer without itemCondition`);
      }
    }
  }

  for (const match of html.matchAll(/\b(?:href|src)=["']([^"']+)["']/gi)) {
    const value = match[1].split(/[?#]/)[0];
    if (!value || value.includes('${') || /^(?:https?:|mailto:|tel:|data:|javascript:|#|\/\/)/i.test(value)) continue;
    const resolved = value.startsWith('/')
      ? path.resolve(root, value.slice(1))
      : path.resolve(path.dirname(file), value);
    try { await access(resolved); } catch { errors.push(`${relative}: missing ${value}`); }
  }

  if (/property=["']og:image["']/i.test(html) && !/property=["']og:image:width["']/i.test(html)) {
    errors.push(`${relative}: og:image has no dimensions`);
  }
}

const sitemap = await readFile(path.join(root, 'sitemap.xml'), 'utf8');
for (const [, url] of sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)) {
  const { pathname } = new URL(url);
  const target = pathname.endsWith('/') ? pathname + 'index.html' : pathname;
  try { await access(path.join(root, target)); } catch { errors.push(`sitemap.xml: missing ${target}`); }
}

const priceHtml = await readFile(path.join(root, 'price.html'), 'utf8');
for (const [, section] of priceHtml.matchAll(/<section class="price-section[^"]*"[^>]*>([\s\S]*?)<\/section>/g)) {
  const expected = Number(section.match(/class="count">(\d+)/)?.[1]);
  const count = [...section.matchAll(/class="item-name"/g)].length;
  if (expected !== count) errors.push(`price.html: section lists ${expected}, found ${count} items`);
}
for (const row of priceHtml.matchAll(/<tr><td class="item-name"><a href="([^"]+)">[^<]+<\/a><\/td><td class="(price-(?:available|unavailable|sale))">([\s\S]*?)<\/td><\/tr>/g)) {
  const [, page, status, priceText] = row;
  const html = await readFile(path.join(root, page), 'utf8');
  const expectedPrice = priceText.match(/\d+/)?.[0];
  const panel = html.match(/<!-- shop:start -->([\s\S]*?)<!-- shop:end -->/)?.[1] || '';
  const priceLabel = expectedPrice ? `${expectedPrice}₽` : 'Нетвналичии';
  if (!panel.replace(/\s/g, '').includes(priceLabel)) errors.push(`${page}: visible price differs from price.html`);
  const scripts = [...html.matchAll(/<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)];
  const product = scripts.map((match) => JSON.parse(match[1])).find((data) => data['@type'] === 'Product');
  if (!product?.offers) continue;
  const expectedAvailability = status === 'price-unavailable' ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock';
  if (product.offers.availability !== expectedAvailability) errors.push(`${page}: availability differs from price.html`);
  if (expectedPrice && String(product.offers.price) !== expectedPrice) errors.push(`${page}: price differs from price.html`);
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
} else {
  console.log('Site checks passed');
}
