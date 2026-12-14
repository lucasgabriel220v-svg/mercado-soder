const listLimit = 40;
const priceFormat = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

function productQuery(text) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR').trim();
}

function listsFrom(content) {
  if (!Array.isArray(content.promotionLists)) return [];
  const ids = new Set();
  return content.promotionLists.flatMap(list => {
    if (!list || typeof list.id !== 'string' || ids.has(list.id)
      || typeof list.name !== 'string' || !list.name.trim() || !Array.isArray(list.offers)) return [];
    ids.add(list.id);
    return [{
      id: list.id,
      name: list.name.trim().slice(0, 60),
      offers: [...new Set(list.offers.filter(id => typeof id === 'string'))]
    }];
  }).slice(0, listLimit);
}

function el(tag, text) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}

export function createPromotionListsEditor({ getDraft, getProducts, addProduct, canChange }) {
  const byId = id => document.getElementById(id);
  const name = byId('new-promotion-list-name');
  const select = byId('promotion-list-select');
  const create = byId('create-promotion-list');
  const remove = byId('delete-promotion-list');
  const add = byId('add-list-product');
  const showAll = byId('show-promotion-list');
  const products = byId('promotion-list-products');
  const existing = byId('promotion-list-existing');
  const title = byId('promotion-list-name');
  const summary = byId('promotion-list-summary');
  const search = byId('promotion-list-search');
  const noResults = byId('promotion-list-no-results');
  const members = byId('promotion-list-members');
  const current = byId('promotion-list-current');
  const status = byId('promotion-list-status');

  function lists(draft) {
    return draft.lists ??= listsFrom(draft.content);
  }

  function selected(draft) {
    return lists(draft).find(list => list.id === draft.selectedListId);
  }

  function message(text) {
    status.textContent = text;
  }

  function show(cards) {
    if (!canChange() || !cards.length) return;
    cards.forEach(card => card.setOfferHidden(false));
    renderOffers();
    message((cards.length === 1 ? 'Produto incluído no rascunho.' : cards.length + ' produtos incluídos no rascunho.')
      + ' Clique em Salvar e publicar para atualizar a vitrine.');
  }

  function filterProducts() {
    const query = productQuery(search.value);
    let matches = 0;
    for (const label of members.children) {
      label.hidden = !label.dataset.query.includes(query);
      if (!label.hidden) matches++;
    }
    noResults.hidden = matches > 0;
  }

  function renderOffers() {
    const draft = getDraft();
    const active = draft && selected(draft);
    if (!active) return;
    const included = new Set(active.offers);
    const publishedOffers = new Map(draft.content.products.map(offer => [offer.offerId, offer]));
    const cards = getProducts().filter(card => included.has(card.offerId));
    const rows = [];
    let alreadyVisible = 0;
    let waiting = 0;
    let hiddenCount = 0;
    for (const card of cards) {
      const labelText = card.querySelector('legend').textContent;
      const hidden = card.isOfferHidden();
      const published = publishedOffers.get(card.offerId);
      const visible = Boolean(published && published.hidden !== true && draft.content.visible);
      const info = el('div');
      info.className = 'promotion-list-info';
      const productName = el('strong', labelText);
      productName.className = 'promotion-list-product-name';
      info.append(productName);
      const value = card.querySelector('[name="price"]').valueAsNumber;
      const unit = card.querySelector('[name="unit"]').value.trim();
      if (Number.isFinite(value)) {
        const price = el('span', priceFormat.format(value) + (unit ? ' / ' + unit : ''));
        price.className = 'promotion-list-price';
        info.append(price);
      }
      const statusText = hidden ? 'Oculto no rascunho' : visible ? 'Na vitrine' : 'Pronto para publicar';
      const badge = el('span', statusText);
      badge.className = 'promotion-list-badge';
      badge.classList.toggle('is-ready', !hidden);
      info.append(badge);
      const item = el('li');
      item.append(info);
      if (hidden) {
        hiddenCount++;
        const button = el('button', 'Colocar na vitrine');
        button.type = 'button';
        button.setAttribute('aria-label', 'Colocar ' + labelText + ' na vitrine');
        button.addEventListener('click', () => {
          show([card]);
          (showAll.disabled ? add : showAll).focus();
        });
        item.append(button);
      } else if (visible) {
        alreadyVisible++;
      } else {
        waiting++;
      }
      rows.push(item);
    }
    if (!cards.length) {
      const empty = el('li');
      const hint = el('span', 'Escolha produtos da loja ou cadastre um produto novo.');
      hint.className = 'promotion-list-empty';
      empty.append(hint);
      rows.push(empty);
    }
    products.replaceChildren(...rows);
    title.textContent = active.name;
    const detail = [cards.length === 1 ? '1 produto' : cards.length + ' produtos'];
    if (alreadyVisible) detail.push(alreadyVisible + ' na vitrine');
    if (waiting) detail.push(waiting + ' para publicar');
    if (hiddenCount) detail.push(hiddenCount === 1 ? '1 oculto' : hiddenCount + ' ocultos');
    summary.textContent = detail.join(' · ');
    showAll.disabled = !hiddenCount || !canChange();
  }

  function render() {
    const draft = getDraft();
    const available = draft ? lists(draft) : [];
    const active = available.find(list => list.id === draft.selectedListId) ?? available[0];
    if (draft) draft.selectedListId = active?.id;
    select.replaceChildren(...available.map(list => new Option(list.name, list.id)));
    if (active) select.value = active.id;
    select.disabled = !available.length || !canChange();
    existing.hidden = current.hidden = remove.hidden = !active;
    members.replaceChildren();
    products.replaceChildren();
    if (!active) return;

    const included = new Set(active.offers);
    for (const card of getProducts()) {
      const labelText = card.querySelector('legend').textContent;
      const label = el('label');
      label.dataset.query = productQuery(labelText);
      const check = el('input');
      check.type = 'checkbox';
      check.checked = included.has(card.offerId);
      check.addEventListener('change', () => {
        if (!canChange()) return;
        if (check.checked) active.offers.push(card.offerId);
        else active.offers = active.offers.filter(id => id !== card.offerId);
        renderOffers();
      });
      label.append(check, labelText);
      members.append(label);
    }
    filterProducts();
    renderOffers();
  }

  function createList() {
    const draft = getDraft();
    if (!draft || !canChange()) return;
    const title = name.value.trim();
    if (!title) {
      message('Informe o nome da lista.');
      name.focus();
      return;
    }
    const available = lists(draft);
    if (available.length >= listLimit) {
      message('Esta loja aceita até ' + listLimit + ' listas.');
      return;
    }
    if (available.some(list => list.name.toLocaleLowerCase('pt-BR') === title.toLocaleLowerCase('pt-BR'))) {
      message('Já existe uma lista com esse nome nesta loja.');
      name.focus();
      return;
    }
    const id = 'lista-' + crypto.randomUUID();
    available.push({ id, name: title, offers: [] });
    draft.selectedListId = id;
    name.value = '';
    render();
    add.focus();
    message('Lista criada no rascunho.');
  }

  create.addEventListener('click', createList);
  search.addEventListener('input', filterProducts);
  name.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    createList();
  });
  select.addEventListener('change', () => {
    const draft = getDraft();
    if (!draft) return;
    draft.selectedListId = select.value;
    search.value = '';
    message('');
    render();
  });
  remove.addEventListener('click', () => {
    const draft = getDraft();
    const active = draft && selected(draft);
    if (!active || !canChange() || !window.confirm('Excluir a lista “' + active.name
      + '”? Os produtos continuam cadastrados. Clique em Salvar e publicar para aplicar.')) return;
    draft.lists = lists(draft).filter(list => list.id !== active.id);
    render();
    name.focus();
    message('Lista excluída do rascunho.');
  });
  add.addEventListener('click', () => {
    const draft = getDraft();
    const active = draft && selected(draft);
    if (!active || !canChange()) return;
    const card = addProduct();
    if (card) active.offers.push(card.offerId);
  });
  showAll.addEventListener('click', () => {
    const draft = getDraft();
    const active = draft && selected(draft);
    if (!active) return;
    const ids = new Set(active.offers);
    show(getProducts().filter(card => ids.has(card.offerId) && card.isOfferHidden()));
    add.focus();
  });

  return {
    render,
    reset() {
      name.value = '';
      search.value = '';
      message('');
      members.closest('details').open = false;
    },
    read(draft, offers) {
      const available = new Set(offers.map(offer => offer.offerId));
      return lists(draft).map(list => ({
        ...list, offers: list.offers.filter(id => available.has(id))
      }));
    }
  };
}
