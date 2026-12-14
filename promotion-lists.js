const listLimit = 40;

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
    render();
    message((cards.length === 1 ? 'Produto incluído no rascunho.' : cards.length + ' produtos incluídos no rascunho.')
      + ' Clique em Salvar e publicar para atualizar a vitrine.');
  }

  function render() {
    const draft = getDraft();
    const available = draft ? lists(draft) : [];
    const preferred = draft?.selectedListId;
    const active = available.find(list => list.id === preferred) ?? available[0];
    if (draft) draft.selectedListId = active?.id;
    select.replaceChildren(...available.map(list => new Option(list.name, list.id)));
    if (active) select.value = active.id;
    select.disabled = !available.length || !canChange();
    current.hidden = remove.hidden = !active;
    products.replaceChildren();
    members.replaceChildren();
    if (!active) return;

    const cards = getProducts();
    const included = new Set(active.offers);
    let hiddenCount = 0;
    let memberCount = 0;
    for (const card of cards) {
      const labelText = card.querySelector('legend').textContent;
      const member = included.has(card.offerId);
      const label = el('label');
      const check = el('input');
      check.type = 'checkbox';
      check.checked = member;
      check.addEventListener('change', () => {
        if (!canChange()) return;
        if (check.checked) active.offers.push(card.offerId);
        else active.offers = active.offers.filter(id => id !== card.offerId);
        render();
        [...members.querySelectorAll('input')].find(input => input.value === card.offerId)?.focus();
      });
      check.value = card.offerId;
      label.append(check, labelText);
      members.append(label);
      if (!member) continue;

      memberCount++;
      const item = el('li');
      const hidden = card.isOfferHidden();
      item.append(el('span', labelText));
      if (hidden) {
        hiddenCount++;
        const button = el('button', 'Colocar na vitrine');
        button.type = 'button';
        button.setAttribute('aria-label', 'Colocar ' + labelText + ' na vitrine');
        button.addEventListener('click', () => {
          show([card]);
          showAll.disabled ? add.focus() : showAll.focus();
        });
        item.append(button);
      } else {
        item.append(el('span', 'Na vitrine ao publicar'));
      }
      products.append(item);
    }
    if (!memberCount) products.append(el('li', 'Adicione um produto novo ou escolha produtos da loja.'));
    showAll.disabled = !hiddenCount || !canChange();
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
  name.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    createList();
  });
  select.addEventListener('change', () => {
    const draft = getDraft();
    if (!draft) return;
    draft.selectedListId = select.value;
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
