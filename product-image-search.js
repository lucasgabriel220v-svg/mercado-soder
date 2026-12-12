const commonsHost = 'commons.wikimedia.org';
const imageHost = 'upload.wikimedia.org';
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

function termsFor(term) {
  const folded = term.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const product = folded.replace(/\s+(?:\d+(?:[.,]\d+)?\s*(?:kg|g|ml|l|unidades?))$/u, '').trim();
  const alias = searchAliases.get(product);
  const cleaned = term.replace(/["|]/g, ' ').replace(/\s+/g, ' ').trim();
  return alias ? [alias, cleaned] : [cleaned];
}


function secureLink(value, host) {
  if (typeof value !== 'string') return '';
  try {
    const url = new URL(value.startsWith('//') ? 'https:' + value : value);
    if (url.protocol === 'https:' && url.hostname === host && !url.username && !url.password) {
      return url.href;
    }
  } catch {}
  return '';
}

function textMetadata(value) {
  const template = document.createElement('template');
  template.innerHTML = typeof value === 'string' ? value : '';
  return template.content.textContent.replace(/\s+/g, ' ').trim();
}

function asResult(page) {
  const info = page.imageinfo?.[0];
  if (!info || !/^image\/(jpeg|png|webp)$/.test(info.mime) || Math.min(info.width, info.height) < 250) return null;

  const metadata = info.extmetadata;
  const license = textMetadata(metadata?.LicenseShortName?.value);
  const licenseUrl = secureLink(metadata?.LicenseUrl?.value, 'creativecommons.org');
  const author = textMetadata(metadata?.Attribution?.value || metadata?.Artist?.value);
  const freeOfAttribution = /^(CC0|public domain|domínio público)\b/i.test(license);
  const permitsAttribution = /^CC BY(?:-SA)? \d(?:\.\d)?$/i.test(license);
  if (!freeOfAttribution && !(permitsAttribution && licenseUrl && author)) return null;

  const url = secureLink(info.thumburl || info.url, imageHost);
  const source = secureLink(info.descriptionurl, commonsHost);
  if (!url || !source) return null;
  return {
    url,
    title: page.title.replace(/^File:/i, '').replace(/\.(jpe?g|png|webp)$/i, '').replaceAll('_', ' ').slice(0, 250),
    credit: { source, author: author.slice(0, 400), license, licenseUrl }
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
    gsrlimit: '24',
    gsrsearch: term + ' filetype:bitmap',
    prop: 'imageinfo',
    iiprop: 'url|size|mime|extmetadata',
    iiurlwidth: '500',
    iiextmetadatalanguage: 'en',
    iiextmetadatafilter: 'LicenseShortName|LicenseUrl|Artist|Attribution',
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
    .filter(Boolean)
    .slice(0, 12);
}

export async function findProductImages(term, signal) {
  for (const candidate of termsFor(term)) {
    if (!candidate) continue;
    const results = await searchCommons(candidate, signal);
    if (results.length) return results;
  }
  return [];
}

export function createImageSearch(productName, useImage) {
  const details = document.createElement('details');
  details.className = 'product-image-search';
  const summary = document.createElement('summary');
  summary.textContent = 'Buscar fotos de produtos';
  const controls = document.createElement('div');
  controls.className = 'product-image-query';
  const label = document.createElement('label');
  label.textContent = 'Nome do produto para buscar';
  const query = document.createElement('input');
  query.type = 'search';
  query.maxLength = 100;
  label.append(query);
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Pesquisar fotos';
  controls.append(label, button);
  const status = document.createElement('p');
  status.className = 'product-image-status';
  status.setAttribute('role', 'status');
  const gallery = document.createElement('div');
  gallery.className = 'product-image-results';
  details.append(summary, controls, status, gallery);

  let pending;
  let followsProductName = true;
  query.addEventListener('input', () => { followsProductName = false; });
  details.addEventListener('toggle', () => {
    if (details.open && followsProductName) query.value = productName().trim();
    if (!details.open && pending) {
      pending.abort();
      pending = undefined;
      button.removeAttribute('aria-busy');
      status.textContent = '';
    }
  });

  function choose(result) {
    if (!useImage(result)) return;
    details.open = false;
    summary.focus();
  }

  function displayResult(result) {
    const card = document.createElement('div');
    card.className = 'product-image-result';
    const imageButton = document.createElement('button');
    imageButton.type = 'button';
    imageButton.setAttribute('aria-label', 'Escolher foto: ' + result.title);
    const picture = document.createElement('img');
    picture.src = result.url;
    picture.alt = result.title;
    picture.loading = 'lazy';
    const action = document.createElement('span');
    action.textContent = 'Usar foto';
    imageButton.append(picture, action);
    imageButton.addEventListener('click', () => choose(result));
    picture.addEventListener('error', () => { card.hidden = true; });
    const source = document.createElement('a');
    source.href = result.credit.source;
    source.target = '_blank';
    source.rel = 'noopener noreferrer';
    source.textContent = result.title;
    card.append(imageButton, source);
    return card;
  }

  async function search() {
    const term = query.value.trim();
    if (pending) pending.abort();
    gallery.replaceChildren();
    if (term.length < 2) {
      pending = undefined;
      button.removeAttribute('aria-busy');
      status.textContent = 'Digite pelo menos duas letras do nome do produto.';
      return;
    }
    const request = new AbortController();
    pending = request;
    button.setAttribute('aria-busy', 'true');
    status.textContent = 'Buscando fotos no Wikimedia Commons…';
    const timeout = setTimeout(() => request.abort(), 12000);
    try {
      const results = await findProductImages(term, request.signal);
      if (pending !== request || !details.isConnected) return;
      gallery.append(...results.map(displayResult));
      status.textContent = results.length
        ? 'Escolha uma foto. O crédito da imagem será incluído na vitrine.'
        : 'Nenhuma foto disponível. Tente um nome mais genérico, como “maçã” ou “frango”.';
    } catch {
      if (pending === request && details.isConnected) {
        status.textContent = 'A busca está indisponível agora. Tente novamente ou envie uma foto.';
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
  return details;
}
