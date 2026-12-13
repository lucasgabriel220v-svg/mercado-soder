const unitText = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const nameKey = value => unitText(value).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const portions = new Map([
  ['kg', ['kg', 1]], ['quilo', ['kg', 1]], ['g', ['kg', 0.001]],
  ['l', ['L', 1]], ['litro', ['L', 1]], ['litros', ['L', 1]], ['ml', ['L', 0.001]]
]);

function comparable(offer) {
  if (typeof offer?.name !== 'string' || typeof offer.unit !== 'string' || !Number.isFinite(offer.price) || offer.price < 0) return;
  const unit = unitText(offer.unit).replace(/[.\s]+/g, '');
  const portion = portions.get(unit);
  if (portion) return { name: nameKey(offer.name), unit: portion[0], price: offer.price / portion[1] };
  const single = /^(?:un|und|unid|unidade|unidades|pc|pct|pacote|fr|frasco)$/.test(unit);
  if (single) {
    const pack = /^(.*?)\s+\(?(\d+(?:[,.]\d+)?)\s*(kg|g|ml|l)\)?$/i.exec(offer.name.trim());
    if (pack && !/(?:\d\s*[x×]|\s[x×]|\d\s*(?:a|e))$/i.test(pack[1])) {
      const [, label, quantity, amount] = pack;
      const volume = ['ml', 'l'].includes(amount.toLowerCase());
      const factor = ['g', 'ml'].includes(amount.toLowerCase()) ? 0.001 : 1;
      const size = Number(quantity.replace(',', '.')) * factor;
      const price = offer.price / size;
      if (size > 0 && Number.isFinite(price)) return { name: nameKey(label), unit: volume ? 'L' : 'kg', price };
    }
  }
  return { name: nameKey(offer.name), unit: single ? 'unid.' : unit, price: offer.price };
}

export function compareOffer(stores, selectedStore, selectedOffer) {
  const target = comparable(selectedOffer);
  if (!target?.name || !target.unit) return [];
  const rows = stores.flatMap(store => store.products.flatMap(offer => {
    const item = comparable(offer);
    if (item?.name !== target.name || item.unit !== target.unit) return [];
    return [{ store, offer, unit: item.unit, price: item.price,
      current: store.storeId === selectedStore.storeId && offer.offerId === selectedOffer.offerId }];
  })).sort((left, right) => left.price - right.price);
  return rows.some(({ store }) => store.storeId !== selectedStore.storeId) ? rows : [];
}
