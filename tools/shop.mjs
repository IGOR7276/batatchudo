// Render the offer in the HTML itself, so the price is visible before JS loads.
const escape = text => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const marker = /<!-- shop:start -->[\s\S]*?<!-- shop:end -->/;

export function updateShop(html, slug, rows, season) {
  const isYakon = slug === 'yakon';
  const isBatat = rows[0]?.section === 'batat';
  const available = rows.filter(p => p.available);
  if (!rows.length) return html.replace(marker, isYakon ? '<!-- shop:start --><!-- shop:end -->' : '');

  const options = rows.map(p => {
    const name = escape(p.namePrice);
    const price = p.available ? `${p.priceFrom ? 'от ' : ''}${p.price.toLocaleString('ru-RU')} ₽` : 'Нет в наличии';
    if (isBatat) return `<strong>${price}${p.available ? ' за клубень' : ''}</strong>`;
    const radio = rows.length > 1 ? `<input type="radio" name="offer" value="${name}"${p === available[0] ? ' checked' : ''}${p.available ? '' : ' disabled'}>` : '';
    return `<label>${radio}<span>${name}</span><b>${price}</b></label>`;
  }).join('\n');
  const unit = rows[0].section === 'sazhentsy' ? 'Цена за саженец' : isBatat ? 'Клубни батата' : 'Посадочный материал';
  const links = available.length ? `<div class="shop-links" data-item="${escape(available[0].namePrice)}">
<a href="https://wa.me/79183913327" target="_blank" rel="noopener noreferrer">WhatsApp</a>
<a href="https://t.me/nataliyen" target="_blank" rel="noopener noreferrer">Telegram</a></div>`
    : '<a href="opisanie-sortov-batata.html?stock=1">Сорта в наличии →</a>';
  const block = `<!-- shop:start --><div class="shop-panel${isBatat ? ' shop-batat' : ''}">
<div class="shop-items"><small>${unit} · ${season}</small>${options}</div>
${available.length ? '<span class="shop-hint">Уточнить наличие и заказать</span>' : ''}${links}
</div><!-- shop:end -->`;
  if (marker.test(html)) return html.replace(marker, () => block);
  const anchor = isBatat ? /<main class="container">/ : /<p class="pl-hero-desc">[\s\S]*?<\/p>/;
  if (!anchor.test(html)) throw new Error(`Missing shop anchor: ${slug}`);
  return html.replace(anchor, match => match + '\n' + block);
}
