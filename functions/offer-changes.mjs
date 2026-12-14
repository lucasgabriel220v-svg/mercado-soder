const normalize = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/\s+/g, ' ');
export const isStoreId = value => typeof value === 'string' && /^loja-[a-z0-9-]{1,48}$/.test(value);

export function offerSnapshot(content) {
  if (!content) return [];
  const { branches, storeCount, ...primary } = content;
  const stores = [primary, ...(Array.isArray(branches) ? branches : [])];
  const visible = Number.isSafeInteger(storeCount) && storeCount >= 0 ? stores.slice(0, storeCount) : stores;
  return visible.flatMap((store, index) => {
    if (!store || !(store.visible ?? index === 0) || !Array.isArray(store.products)) return [];
    const name = store.storeName || (index === 0 ? 'Menino Deus' : 'Loja ' + (index + 1));
    const storeId = isStoreId(store.storeId) ? store.storeId : 'loja-' + (index + 1);
    const note = normalize(store.copy?.productNote ?? '');
    const offers = new Map();
    for (const [index, product] of store.products.entries()) {
      if (!product || product.hidden === true || typeof product.name !== 'string' || typeof product.unit !== 'string' || !Number.isFinite(product.price)) continue;
      const validity = product.noDate === true ? '' : note;
      const id = JSON.stringify([normalize(product.name), product.price, normalize(product.unit), validity]);
      const linkId = /^oferta-[a-z0-9-]{1,48}$/.test(product.offerId ?? '')
        ? product.offerId : 'oferta-' + (index + 1);
      offers.set(id, { name: product.name, id: linkId });
    }
    return [{ storeId, name, offers: [...offers] }];
  });
}

export function newOffers(before, after) {
  const oldNames = new Set(before.map(store => normalize(store.name)));
  const newNames = new Set(after.map(store => normalize(store.name)));
  return after.flatMap(store => {
    const name = normalize(store.name);
    let previous = before.find(candidate => candidate.storeId === store.storeId)
      ?? before.find(candidate => normalize(candidate.name) === name);
    if (!previous && !oldNames.has(name)) {
      previous = before.find(candidate => !newNames.has(normalize(candidate.name))
        && candidate.offers.length === store.offers.length
        && candidate.offers.every(([id]) => store.offers.some(offer => offer[0] === id)));
    }
    const known = new Set(previous?.offers.map(([id]) => id));
    return store.offers.filter(([id]) => !known.has(id))
      .map(([, product]) => ({ product: product.name, offerId: product.id, store: store.name, storeId: store.storeId }));
  });
}

export function offerMessage(offers) {
  return offers.length === 1
    ? offers[0].product + ' · ' + offers[0].store
    : offers.length + ' novas ofertas no Mercado Soder.';
}
