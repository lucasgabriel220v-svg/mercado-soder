const commonsHost = 'commons.wikimedia.org';
const imageHost = 'upload.wikimedia.org';
const thumbnailHost = 'thumb.wikimedia.org';
const searchAliases = new Map([
  ['maca', 'apple fruit'], ['maca vermelha', 'red apple fruit'], ['banana', 'banana fruit'],
  ['laranja', 'orange fruit'], ['tomate', 'tomato fruit'], ['batata', 'raw potatoes'],
  ['cebola', 'onion vegetable'], ['cenoura', 'carrots vegetable'], ['alface', 'lettuce vegetable'],
  ['arroz', 'uncooked rice grains'], ['feijao', 'dry beans'], ['feijao preto', 'black beans'],
  ['acucar', 'granulated sugar'], ['cafe', 'coffee beans'], ['leite', 'milk glass'],
  ['ovo', 'chicken eggs'], ['ovos', 'chicken eggs'], ['queijo', 'cheese'],
  ['pao', 'bread loaf'], ['pao frances', 'French bread roll'], ['macarrao', 'dry pasta'],
  ['frango', 'raw chicken meat'], ['coxa de frango', 'raw chicken legs'], ['coxa dorsal', 'raw chicken legs'],
  ['paleta suina', 'pork shoulder'], ['chuleta suina', 'pork chop'],
  ['salsichao a granel', 'raw sausage'], ['carne moida', 'ground beef'],
  ['file de peixe', 'raw fish fillet'], ['manteiga', 'butter food'], ['azeite', 'olive oil'],
  ['amaciante', 'fabric softener'], ['detergente', 'dishwashing liquid']
]);

const potatoNames = new Set(['batata', 'batatas', 'batata inglesa', 'batatas inglesas', 'batata branca']);
const potatoPhoto = {
  url: 'https://upload.wikimedia.org/wikipedia/commons/f/f3/Potatoes.jpg',
  title: 'Batata inglesa in natura'
};
const contextWords = new Set(['raw', 'fruit', 'vegetable', 'food']);
const unrelatedTitle = /\b(?:logo|logotipo|flag|bandeira|portrait|retrato|football|soccer|stadium|estadio|map|mapa|aerial|illustration|ilustracao|drawing|desenho|icon|icone|festival|vendor|microscope|microscopy|micrograph|figure|figura|kit|titel op object)\b/u;
const processedProduce = /\b(?:chips|fries|fried|frita|fritas|salad|salada|soup|sopa|cooked|cozida|baked|roasted|mashed|pure|receita|recipe|wine|vinho|juice|suco|cake|bolo)\b/u;
const unrelatedPotato = /\b(?:sweet|doce|flower|flor|leaf|leaves|folhas|sprout|sprouts|sprouted|parasitism|amyloplasts|stained|disease|blight)\b/u;
const produceNames = /\b(?:apples?|bananas?|oranges?|tomato(?:es)?|potato(?:es)?|tangerines?|avocados?|onions?|carrots?|mango(?:es|s)?|lettuce)\b/gu;

function normalize(value) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function productNameOnly(term) {
  return normalize(term.replace(/\s+\d+(?:[.,]\d+)?\s*(?:kg|g|ml|l|unid\.?|unidades?)\s*$/iu, ''));
}

function hasPhrase(value, phrase) {
  return Boolean(phrase) && (' ' + value + ' ').includes(' ' + phrase + ' ');
}

function matchesAlias(title, alias) {
  return alias.split(' ').filter(word => !contextWords.has(word)).every(word =>
    hasPhrase(title, word) || hasPhrase(title, word + (word.endsWith('o') ? 'es' : 's'))
  );
}

function googleImageSearchUrl(term) {
  return 'https://www.google.com/search?' + new URLSearchParams({ q: term.trim(), udm: '2', hl: 'pt-BR' });
}

function secureLink(value) {
  if (typeof value !== 'string') return '';
  try {
    const url = new URL(value.startsWith('//') ? 'https:' + value : value);
    if (url.protocol === 'https:' && [imageHost, thumbnailHost].includes(url.hostname)
      && !url.username && !url.password) {
      return url.href;
    }
  } catch {}
  return '';
}

function asResult(page) {
  const info = page.imageinfo?.[0];
  if (!info || !/^image\/(jpeg|png|webp)$/.test(info.mime) || Math.min(info.width, info.height) < 250) return null;

  const license = info.extmetadata?.LicenseShortName?.value?.trim() || '';
  const requiresCredit = info.extmetadata?.AttributionRequired?.value === 'true';
  if (requiresCredit || !/^(CC0(?: 1\.0)?|public domain|domínio público)$/i.test(license)) return null;

  const url = secureLink(info.thumburl) || secureLink(info.url);
  if (!url) return null;
  return {
    url,
    title: page.title.replace(/^File:/i, '').replace(/\.(jpe?g|png|webp)$/i, '').replaceAll('_', ' ').slice(0, 250)
  };
}

async function searchCommons(term, signal) {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    origin: '*',
    generator: 'search',
    gsrnamespace: '6',
    gsrlimit: '48',
    gsrsearch: term + ' filetype:bitmap haslicense:unrestricted',
    prop: 'imageinfo',
    iiprop: 'url|size|mime|extmetadata',
    iiurlwidth: '500',
    iiextmetadatalanguage: 'en',
    iiextmetadatafilter: 'LicenseShortName|AttributionRequired',
    maxlag: '5'
  });
  const response = await fetch('https://' + commonsHost + '/w/api.php?' + params, {
    signal, credentials: 'omit', referrerPolicy: 'strict-origin-when-cross-origin'
  });
  if (!response.ok) throw new Error('image-search-unavailable');
  const payload = await response.json();
  if (payload.error) throw new Error('image-search-unavailable');
  return (payload.query?.pages || [])
    .sort((left, right) => (left.index ?? 0) - (right.index ?? 0))
    .map(asResult)
    .filter(Boolean);
}

function isMatchingTitle(result, product, alias) {
  const title = normalize(result.title);
  if (unrelatedTitle.test(title)) return false;
  if (potatoNames.has(product)) {
    return !processedProduce.test(title) && !unrelatedPotato.test(title)
      && /\b(?:potato|potatoes|batata|batatas|solanum tuberosum)\b/u.test(title);
  }
  if (alias && /\b(?:fruit|vegetable)\b/u.test(alias)) {
    const produce = title.match(produceNames) || [];
    if (processedProduce.test(title) || produce.some(name => !matchesAlias(name, alias.split(' ').at(-2)))) {
      return false;
    }
  }
  return hasPhrase(title, product) || (alias && matchesAlias(title, alias));
}

export async function findProductImages(term, signal) {
  const product = productNameOnly(term);
  if (!product) return [];
  const potato = potatoNames.has(product);
  const alias = potato ? 'potato tubers' : searchAliases.get(product);
  const results = await searchCommons(alias || '"' + product + '"', signal);
  return results.filter(result =>
    (!potato || !new URL(result.url).pathname.includes('/Potatoes.jpg'))
    && isMatchingTitle(result, product, alias)
  ).slice(0, 8);
}

export function createImageSearch(productName, ownImages, useImage) {
  const picker = document.createElement('div');
  const open = document.createElement('button');
  open.type = 'button';
  open.textContent = 'Buscar fotos';
  open.setAttribute('aria-haspopup', 'dialog');
  const panel = document.createElement('dialog');
  panel.className = 'product-image-search';
  panel.setAttribute('aria-label', 'Buscar fotos de produtos');
  const header = document.createElement('div');
  header.className = 'product-image-header';
  const heading = document.createElement('h3');
  heading.textContent = 'Buscar fotos';
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = 'Fechar';
  header.append(heading, close);
  const controls = document.createElement('div');
  controls.className = 'product-image-query';
  const label = document.createElement('label');
  label.textContent = 'Nome do produto para buscar';
  const query = document.createElement('input');
  query.type = 'search';
  query.maxLength = 100;
  query.autofocus = true;
  label.append(query);
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Pesquisar fotos';
  const google = document.createElement('a');
  google.className = 'image-link';
  google.target = '_blank';
  google.rel = 'noopener noreferrer';
  google.textContent = 'Google Imagens (nova aba)';
  controls.append(label, button);
  const status = document.createElement('p');
  status.className = 'product-image-status';
  status.setAttribute('role', 'status');
  const gallery = document.createElement('div');
  gallery.className = 'product-image-results';
  const footer = document.createElement('div');
  footer.className = 'product-image-footer';
  footer.append(google);
  panel.append(header, controls, status, gallery, footer);
  picker.append(open, panel);

  let pending;
  function resetSearch() {
    pending?.abort();
    pending = undefined;
    button.removeAttribute('aria-busy');
    gallery.replaceChildren();
    status.textContent = '';
  }
  function updateGoogleLink() {
    google.href = googleImageSearchUrl(query.value);
  }
  open.addEventListener('click', () => {
    query.value = productName().trim();
    updateGoogleLink();
    panel.showModal();
    panel.scrollTop = 0;
    search();
  });
  close.addEventListener('click', () => panel.close());
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      panel.close();
    }
  });
  panel.addEventListener('close', () => {
    if (!panel.open) resetSearch();
  });
  query.addEventListener('input', () => {
    resetSearch();
    updateGoogleLink();
  });
  function choose(result) {
    if (!useImage(result)) return;
    panel.close();
  }

  function displayResult(result) {
    const card = document.createElement('div');
    card.className = 'product-image-result';
    const imageButton = document.createElement('button');
    imageButton.type = 'button';
    imageButton.setAttribute('aria-label', 'Escolher foto: ' + result.title);
    const picture = document.createElement('img');
    picture.src = result.url;
    picture.alt = '';
    picture.loading = 'lazy';
    const title = document.createElement('span');
    title.className = 'product-image-title';
    title.textContent = result.title;
    const action = document.createElement('span');
    action.textContent = 'Usar foto';
    imageButton.append(picture, title, action);
    imageButton.addEventListener('click', () => choose(result));
    picture.addEventListener('error', () => {
      if (!card.isConnected) return;
      card.remove();
      if (!pending && !gallery.childElementCount) status.textContent = emptyMessage;
    });
    card.append(imageButton);
    return card;
  }

  const emptyMessage = 'Nenhuma foto compatível encontrada. Use o Google Imagens ou envie um arquivo.';
  async function search() {
    const term = query.value.trim();
    resetSearch();
    const product = productNameOnly(term);
    if (product.length < 2) {
      status.textContent = 'Digite pelo menos duas letras do nome do produto.';
      return;
    }
    const request = new AbortController();
    pending = request;
    button.setAttribute('aria-busy', 'true');
    const examples = ownImages.filter(example =>
      example.url && productNameOnly(example.title) === product
    ).slice(0, 4);
    if (potatoNames.has(product)) examples.push(potatoPhoto);
    gallery.append(...examples.map(displayResult));
    status.textContent = 'Buscando fotos…';
    const timeout = setTimeout(() => request.abort(), 12000);
    try {
      const results = await findProductImages(term, request.signal);
      if (pending !== request || !panel.open || !panel.isConnected) return;
      gallery.append(...results.map(displayResult));
      status.textContent = gallery.childElementCount
        ? 'Escolha uma foto para o produto.'
        : emptyMessage;
    } catch {
      if (pending === request && panel.open && panel.isConnected) {
        status.textContent = gallery.childElementCount
          ? 'Escolha uma foto disponível ou use o Google Imagens.'
          : 'A busca interna está indisponível. Use o Google Imagens ou envie um arquivo.';
      }
    } finally {
      clearTimeout(timeout);
      if (pending === request) {
        pending = undefined;
        button.removeAttribute('aria-busy');
      }
    }
  }

  button.addEventListener('click', search);
  query.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      search();
    }
  });
  return picker;
}
