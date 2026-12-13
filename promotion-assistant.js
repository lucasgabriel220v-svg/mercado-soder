import { promotionDraft, promotionLimits, promotionLines } from './functions/promotion-draft.mjs';
import { promotionOpenAIEnabled } from './promotion-openai-config.js?v=1';

const byId = id => document.getElementById(id);
const view = window.soderStorefront;
const dialog = byId('promotion-assistant');
const source = byId('promotion-source');
const organize = byId('promotion-organize');
const openAI = byId('promotion-openai');
const status = byId('promotion-status');
const review = byId('promotion-review');
const rows = byId('promotion-rows');
const apply = byId('promotion-apply');
const start = byId('draft-promotion-start');
const end = byId('draft-promotion-end');
const formFields = [
  ['name', 'Produto'], ['price', 'Preço em R$'], ['unit', 'Unidade'],
  ['category', 'Categoria'], ['desc', 'Descrição (opcional)']
];
let context;
let busy = false;
let attempt = 0;

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function syncControls() {
  organize.disabled = busy;
  source.disabled = busy;
  openAI.disabled = busy || !promotionOpenAIEnabled;
  apply.disabled = busy || !rows.querySelector('[name="include"]:checked');
  dialog.setAttribute('aria-busy', String(busy));
}

function clearReview() {
  review.hidden = true;
  rows.replaceChildren();
  syncControls();
}

function rowFor(offer, index) {
  const row = element('fieldset');
  row.append(element('legend', 'Produto ' + (index + 1)));
  const original = element('p', offer.source);
  original.className = 'editor-help promotion-original';
  row.append(original);

  const includeLabel = element('label');
  includeLabel.className = 'promotion-include';
  const include = element('input');
  include.name = 'include';
  include.type = 'checkbox';
  include.checked = Boolean(offer.name && Number.isFinite(offer.price));
  include.addEventListener('change', syncControls);
  includeLabel.append(include, 'Incluir no rascunho');
  row.append(includeLabel);

  const grid = element('div');
  grid.className = 'editor-grid';
  for (const [key, caption] of formFields) {
    const label = element('label', caption);
    const input = element('input');
    input.name = key;
    input.type = 'text';
    input.maxLength = promotionLimits[key] ?? 14;
    input.value = key === 'price'
      ? (Number.isFinite(offer.price) ? offer.price.toFixed(2).replace('.', ',') : '')
      : offer[key];
    if (key === 'price') {
      input.inputMode = 'decimal';
      input.placeholder = 'Informe o valor';
    }
    input.addEventListener('input', () => input.removeAttribute('aria-invalid'));
    label.append(input);
    grid.append(label);
  }
  row.append(grid);
  return row;
}

function showReview(offers) {
  rows.replaceChildren(...offers.map(rowFor));
  review.hidden = false;
  const missing = offers.filter(offer => !Number.isFinite(offer.price)).length;
  status.textContent = missing
    ? 'Confira os dados. Complete os preços em branco e marque os produtos que quiser adicionar.'
    : 'Confira os produtos e preços antes de adicionar ao rascunho.';
  syncControls();
}

function readSource() {
  try {
    return promotionLines(source.value);
  } catch (error) {
    status.textContent = error.message;
    source.focus();
    return null;
  }
}

byId('open-promotion-assistant').addEventListener('click', () => {
  if (dialog.open) return;
  context = view.promotionDraftContext?.();
  if (!context) {
    byId('editor-status').textContent = 'Abra ou adicione uma aba de loja primeiro.';
    return;
  }
  ++attempt;
  busy = false;
  source.value = start.value = end.value = '';
  status.textContent = '';
  byId('promotion-store').textContent = context.storeName || 'Loja selecionada';
  byId('promotion-backend-status').textContent = promotionOpenAIEnabled ? ''
    : 'A integração com a OpenAI ainda precisa ser ativada. Organizar lista já está disponível.';
  clearReview();
  dialog.showModal();
});

byId('promotion-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => {
  ++attempt;
  context = undefined;
  busy = false;
  clearReview();
});

source.addEventListener('input', () => {
  if (!review.hidden) status.textContent = 'A lista mudou. Organize novamente para revisar os novos dados.';
  clearReview();
});

organize.addEventListener('click', () => {
  const lines = readSource();
  if (lines) showReview(promotionDraft(lines));
});

openAI.addEventListener('click', async () => {
  if (!promotionOpenAIEnabled || busy || !context) return;
  if (!readSource()) return;
  const sequence = ++attempt;
  busy = true;
  clearReview();
  status.textContent = 'Montando o rascunho com a OpenAI…';
  try {
    const { getFunctions, httpsCallable } = await import('https://www.gstatic.com/firebasejs/13.5.0/firebase-functions.js');
    const generate = httpsCallable(getFunctions(undefined, 'us-central1'), 'draftStorefrontPromotions', { timeout: 45000 });
    const { data } = await generate({ source: source.value });
    if (sequence !== attempt || !dialog.open) return;
    if (!Array.isArray(data.offers) || !data.offers.length) throw new Error('no-offers');
    showReview(data.offers);
  } catch {
    if (sequence === attempt && dialog.open) {
      status.textContent = 'A OpenAI não respondeu. Tente novamente ou use Organizar lista.';
    }
  } finally {
    if (sequence === attempt) {
      busy = false;
      syncControls();
    }
  }
});

function readProducts() {
  const products = [];
  for (const selected of rows.querySelectorAll('[name="include"]:checked')) {
    const row = selected.closest('fieldset');
    const product = { img: '' };
    for (const [key, caption] of formFields) {
      const input = row.querySelector('[name="' + key + '"]');
      const value = input.value.trim();
      const valid = key === 'price'
        ? /^\d{1,6}(?:[.,]\d{1,2})?$/.test(value) && Number(value.replace(',', '.')) <= 999999
        : Boolean(value) || key === 'desc';
      if (!valid) {
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        throw new Error('Confira o campo ' + caption + ' nos itens marcados.');
      }
      product[key] = key === 'price' ? Number(value.replace(',', '.')) : value;
    }
    products.push(product);
  }
  return products;
}

function readDates() {
  if (!start.value && !end.value) return undefined;
  if (!start.value || !end.value) throw new Error('Preencha as duas datas de validade ou deixe as duas em branco.');
  if (!start.checkValidity() || !end.checkValidity() || start.value > end.value) {
    throw new Error('Confira o intervalo de datas da promoção.');
  }
  return { start: start.value, end: end.value };
}

apply.addEventListener('click', () => {
  if (!context || busy) return;
  try {
    const products = readProducts();
    if (!products.length) return;
    view.appendPromotionDraft(context, products, readDates());
    dialog.close();
  } catch (error) {
    status.textContent = error.message;
  }
});
