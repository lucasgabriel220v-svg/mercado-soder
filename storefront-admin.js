import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js';
import {
  browserLocalPersistence, browserSessionPersistence, getAuth, GoogleAuthProvider, onIdTokenChanged,
  setPersistence, signInWithPopup, signOut
} from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-auth.js';
import {
  collection, doc, getDocFromServer, getFirestore, onSnapshot, query, runTransaction, setDoc, where
} from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js';
import { createPromotionListsEditor } from './promotion-lists.js?v=3';
import { createImageSearch } from './product-image-search.js?v=4';
import { createHoursEditor } from './store-hours.mjs?v=2';

const app = initializeApp({
  apiKey: 'AIzaSyCbJmUTWTTEurzWSopTu0Z67pUHfWHvBQI',
  authDomain: 'mercado-soder.firebaseapp.com',
  projectId: 'mercado-soder',
  messagingSenderId: '658089294447',
  appId: '1:658089294447:web:eb03efbbd6b9f0cff86b9a'
});
const auth = getAuth(app);
const database = getFirestore(app);
const storefront = doc(database, 'site', 'storefront');
const view = window.soderStorefront;
const owner = 'lucasgabriel220v@gmail.com';
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: 'select_account' });

const byId = id => document.getElementById(id);
const signInButton = byId('google-sign-in');
const signOutButton = byId('sign-out');
const profileButton = byId('profile-toggle');
const profileDialog = byId('profile-dialog');
const profileStatus = byId('profile-status');
const comparePanel = byId('profile-comparison');
const compareToggle = byId('profile-compare-toggle');
const compareStatus = byId('profile-comparison-status');
const editButton = byId('edit-storefront');
const accountStatus = byId('account-status');
const editor = byId('storefront-editor');
const manageButton = byId('manage-access');
const permissionPanel = byId('access-panel');
const permissionForm = byId('access-form');
const emailInput = byId('editor-email');
const accessList = byId('editor-access-list');
const accessStatus = byId('access-status');
const grantButton = byId('grant-access');
const members = collection(database, 'editors');
const ownership = doc(database, 'site', 'ownership');
const ownerStatus = byId('owner-status');
const transferDialog = byId('transfer-ownership');
const transferForm = byId('transfer-ownership-form');
const transferTarget = byId('transfer-target');
const emailPattern = /^[^ @/]+@[^ @/]+[.][^ @/]+$/;
const form = byId('editor-form');
const storeTabs = byId('editor-stores');
const addStore = byId('add-store');
const storeFields = byId('editor-store-fields');
const editorSections = byId('editor-sections');
const storeSection = byId('editor-section-store');
const listsSection = byId('editor-section-lists');
const listsPanel = byId('promotion-lists-panel');
const noStores = byId('editor-no-stores');
const storeName = byId('store-name');
const storeVisible = byId('store-visible');
const storeAddress = byId('store-address');
const storeHours = byId('store-hours');
const hoursEditor = createHoursEditor(byId('store-weekly'), byId('store-exceptions'), byId('add-store-exception'));
const productList = byId('editor-products');
const categoryList = byId('offer-categories');
const noPromotionDate = byId('promotion-no-date');
const promotionDates = byId('promotion-date-fields');
const promotionStart = byId('promotion-start');
const promotionEnd = byId('promotion-end');
const previousValidity = byId('previous-validity');
const copyList = byId('editor-copy');
const editStatus = byId('editor-status');
const saveButton = byId('publish-storefront');
const addButton = byId('add-offer');
const closeButton = byId('close-editor');
const productFields = {
  name: ['Produto', 100],
  price: ['Preço em R$', 12],
  unit: ['Unidade (kg, unid. etc.)', 25],
  category: ['Categoria', 60],
  desc: ['Descrição (opcional)', 160]
};
const dateCopyFields = ['validityDays', 'validityMonth', 'productNote'];
const dateFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long', timeZone: 'UTC' });
const monthFormat = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const numericDateFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: 'UTC' });
const maximumProducts = 80;
const contentLimit = 850000;

let authorized = false;
let ownerEmail = null;
let activeGrant = false;
let ownershipListener;
let listedEditors = [];
let transferEmail = '';
let editorEmail = null;
let permissionBusy = false;
let stopOwnPermission = () => {};
let stopPermissionList = () => {};
let draftRevision = 0;
let drafts = [];
let activeStore = -1;
let loginAttempt = 0;
let editorAttempt = 0;
let publishing = false;
let comparisonBusy = false;
let listsOpen = false;
const promotionLists = createPromotionListsEditor({
  getDraft: () => drafts[activeStore],
  getProducts: () => [...productList.children],
  isStoreVisible: () => storeVisible.checked,
  canChange: () => authorized && !publishing && !editor.hidden,
  addProduct() {
    const card = addProduct({ hidden: true });
    if (card) {
      showEditorSection(false);
      card.querySelector('[name="name"]').focus();
    }
    return card;
  }
});
const persistence = setPersistence(auth, browserLocalPersistence)
  .catch(() => setPersistence(auth, browserSessionPersistence))
  .then(() => true, () => false);

function validate(content) {
  if (!content || !content.copy || !Array.isArray(content.products)) {
    throw new Error('O conteúdo publicado está em um formato inválido.');
  }
  for (const key of Object.keys(view.fields)) {
    const maximumLength = key === 'mark' ? 3 : 500;
    if (typeof content.copy[key] !== 'string' || content.copy[key].length > maximumLength) {
      throw new Error('Confira os textos da vitrine.');
    }
  }
  if (content.products.length > maximumProducts) {
    throw new Error('A vitrine aceita até 80 produtos.');
  }
  for (const product of content.products) {
    const textFields = Object.keys(productFields).filter(key => key !== 'price');
    if (!product || textFields.some(key =>
      typeof product[key] !== 'string' || (key !== 'desc' && !product[key].trim())
      || product[key].length > productFields[key][1]
    ) || !Number.isFinite(product.price) || product.price < 0 || product.price > 999999
      || typeof product.img !== 'string' || (product.img && !view.safeImage(product.img))) {
      throw new Error('Confira o nome, a categoria, o preço, a unidade e a foto dos produtos.');
    }
  }
  return content;
}

function validateStore(store) {
  if (typeof store.storeName !== 'string' || !store.storeName.trim() || store.storeName.length > 60
    || typeof store.visible !== 'boolean') {
    throw new Error('Confira o nome e a visibilidade da aba.');
  }
  for (const [value, limit] of [[store.address, 240], [store.hours, 350]]) {
    if (value !== undefined && (typeof value !== 'string' || value.length > limit)) {
      throw new Error('Confira o endereço e os horários da loja.');
    }
  }
  return validate(store);
}

function dateOnly(value) {
  return new Date(value + 'T00:00:00Z');
}

function footerWithoutDates(value) {
  return value.replace(/^Preços válidos (?:de |em )[^\n]*, conforme disponibilidade\.\n?/iu, '');
}

function updatePromotionCopy(copy, start, end) {
  const first = dateOnly(start);
  const last = dateOnly(end);
  const sameDay = start === end;
  const sameMonth = start.slice(0, 7) === end.slice(0, 7);
  const days = sameDay ? String(first.getUTCDate()) : first.getUTCDate() + ' a ' + last.getUTCDate();
  const range = sameDay ? dateFormat.format(first)
    : sameMonth ? days + ' de ' + monthFormat.format(last)
    : dateFormat.format(first) + ' a ' + dateFormat.format(last);
  const numericRange = sameDay ? numericDateFormat.format(first)
    : numericDateFormat.format(first) + ' a ' + numericDateFormat.format(last);
  const footer = footerWithoutDates(copy.footerNote).trim();
  return {
    ...copy,
    validityDays: sameMonth ? days : range,
    validityMonth: sameMonth ? 'De ' + monthFormat.format(first) : '',
    productNote: 'Oferta válida ' + (sameDay ? 'em ' : 'de ') + range,
    footerNote: ['Preços válidos ' + (sameDay ? 'em ' : 'de ') + numericRange + ', conforme disponibilidade.', footer]
      .filter(Boolean).join('\n')
  };
}

function clearPromotionCopy(copy) {
  return {
    ...copy,
    validityDays: '',
    validityMonth: '',
    productNote: '',
    footerNote: footerWithoutDates(copy.footerNote).trim()
  };
}

function readPeriod() {
  if (noPromotionDate.checked) return;
  const start = promotionStart.value;
  const end = promotionEnd.value;
  if (!start && !end && !promotionStart.required) return;
  if (!start || !end) throw new Error('Informe as datas de início e fim da promoção.');
  if (end < start) throw new Error('A data final deve ser igual ou posterior à inicial.');
  return { start, end };
}

function readSnapshot(snapshot) {
  if (!snapshot.exists()) return { content: view.initial, revision: 0 };
  const { content, revision } = snapshot.data();
  if (!Number.isSafeInteger(revision) || revision < 1) {
    throw new Error('A versão do conteúdo publicado é inválida.');
  }
  const saved = JSON.parse(content);
  const stores = view.listStores(saved).map(store =>
    validateStore({ ...store, copy: { ...view.initial.copy, ...store.copy } })
  );
  return {
    content: { ...packStores(stores), comparisonEnabled: saved.comparisonEnabled !== false },
    revision
  };
}

function packStores(stores) {
  const [primary, ...branches] = stores;
  return { ...(primary ?? { ...view.createStore(0), visible: false }), branches, storeCount: stores.length };
}

function labeledField(labelText, key, value, type, limit) {
  const label = document.createElement('label');
  label.textContent = labelText;
  const input = document.createElement(type === 'textarea' ? 'textarea' : 'input');
  input.name = key;
  input.value = value;
  if (type !== 'textarea') input.type = type;
  if (type === 'number') {
    input.min = '0';
    input.max = '999999';
    input.step = '0.01';
  } else {
    input.maxLength = limit;
  }
  label.append(input);
  return { label, input };
}

function addProduct(product = {}, focus = false) {
  if (productList.children.length >= maximumProducts) {
    editStatus.textContent = 'A vitrine aceita até 80 produtos.';
    return;
  }
  const card = document.createElement('fieldset');
  const offerId = product.offerId ?? 'oferta-' + crypto.randomUUID();
  const legend = document.createElement('legend');
  legend.textContent = product.name || 'Novo produto';
  const grid = document.createElement('div');
  grid.className = 'editor-grid';
  const inputs = {};
  for (const [key, [label, limit]] of Object.entries(productFields)) {
    const value = product[key] ?? (key === 'unit' ? 'unid.' : '');
    const field = labeledField(label, key, value, key === 'price' ? 'number' : 'text', limit);
    inputs[key] = field.input;
    field.input.required = key !== 'desc';
    grid.append(field.label);
  }
  inputs.category.setAttribute('list', categoryList.id);
  const featuredLabel = document.createElement('label');
  featuredLabel.className = 'featured-choice';
  const featured = document.createElement('input');
  featured.type = 'checkbox';
  featured.checked = product.featured === true;
  featuredLabel.append(featured, 'Destacar promoção');
  const sponsoredLabel = document.createElement('label');
  sponsoredLabel.className = 'featured-choice';
  const sponsored = document.createElement('input');
  sponsored.type = 'checkbox';
  sponsored.checked = product.sponsored === true;
  sponsoredLabel.append(sponsored, 'Marcar como patrocinada');
  const noDateLabel = document.createElement('label');
  noDateLabel.className = 'featured-choice';
  const noDate = document.createElement('input');
  noDate.type = 'checkbox';
  noDate.checked = product.noDate === true;
  noDateLabel.append(noDate, 'Sem data de validade para este produto');
  const source = labeledField('Cole o link HTTPS ou a imagem', 'img', '', 'text', 4000);
  source.input.inputMode = 'url';
  source.input.placeholder = 'https://…';
  let image = view.displayImage?.(product) ?? view.safeImage(product.img);
  if (image.startsWith('https://')) source.input.value = image;
  const fileLabel = document.createElement('label');
  fileLabel.textContent = 'Escolher arquivo';
  const file = document.createElement('input');
  file.type = 'file';
  file.accept = 'image/jpeg,image/png,image/webp';
  fileLabel.append(file);
  const preview = document.createElement('img');
  preview.className = 'editor-preview';
  preview.alt = 'Prévia da foto';
  const photoStatus = document.createElement('p');
  photoStatus.className = 'editor-help';
  photoStatus.setAttribute('role', 'status');
  const removeImage = document.createElement('button');
  removeImage.type = 'button';
  removeImage.textContent = 'Remover foto';
  function refreshPreview() {
    const url = view.safeImage(image);
    removeImage.hidden = !image;
    preview.hidden = !url;
    if (url) preview.src = url;
    else preview.removeAttribute('src');
  }
  source.input.addEventListener('input', () => {
    image = source.input.value.trim();
    photoStatus.textContent = '';
    refreshPreview();
  });
  preview.addEventListener('error', () => {
    preview.hidden = true;
    photoStatus.textContent = 'A foto não abriu. Confira o link ou envie um arquivo.';
  });
  let loading = false;
  async function loadPhoto(upload) {
    if (loading || publishing) return;
    loading = true;
    file.disabled = source.input.disabled = removeImage.disabled = true;
    photoStatus.textContent = 'Preparando foto…';
    try {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(upload.type) || upload.size > 10000000) {
        throw new Error('Envie uma foto JPG, PNG ou WebP com até 10 MB.');
      }
      const bitmap = await createImageBitmap(upload);
      const scale = Math.min(1, 560 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      image = canvas.toDataURL('image/webp', 0.76);
      if (!image.startsWith('data:image/webp;')) image = canvas.toDataURL('image/jpeg', 0.68);
      source.input.value = '';
      refreshPreview();
      photoStatus.textContent = 'Foto pronta para salvar.';
    } catch (error) {
      photoStatus.textContent = error.message || 'Não foi possível abrir a foto.';
    } finally {
      file.disabled = source.input.disabled = removeImage.disabled = publishing;
      file.value = '';
      loading = false;
    }
  }
  file.addEventListener('change', () => {
    if (file.files.length) loadPhoto(file.files[0]);
  });
  source.input.addEventListener('paste', event => {
    const upload = [...event.clipboardData.files].find(file => file.type.startsWith('image/'));
    if (!upload) return;
    event.preventDefault();
    loadPhoto(upload);
  });
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.textContent = 'Remover produto';
  remove.addEventListener('click', () => card.remove());
  removeImage.addEventListener('click', () => {
    image = '';
    source.input.value = '';
    photoStatus.textContent = '';
    refreshPreview();
  });
  const visibility = document.createElement('button');
  visibility.type = 'button';
  let hidden = product.hidden === true;
  function updateVisibility() {
    visibility.textContent = hidden ? 'Mostrar na vitrine' : 'Ocultar da vitrine';
    card.classList.toggle('offer-editor-hidden', hidden);
  }
  card.offerId = offerId;
  card.isOfferHidden = () => hidden;
  card.offerImage = () => view.safeImage(image);
  card.setOfferHidden = value => {
    hidden = value;
    updateVisibility();
  };
  visibility.addEventListener('click', () => card.setOfferHidden(!hidden));
  updateVisibility();
  const actions = document.createElement('div');
  actions.className = 'editor-actions';
  const photos = document.createElement('details');
  photos.className = 'offer-photos';
  const photoSummary = document.createElement('summary');
  photoSummary.textContent = 'Adicionar ou trocar foto';
  function updateProductName() {
    const name = inputs.name.value.trim();
    legend.textContent = name || 'Novo produto';
  }
  inputs.name.addEventListener('input', updateProductName);
  updateProductName();
  const photoFields = document.createElement('div');
  photoFields.className = 'editor-grid';
  photoFields.append(source.label, fileLabel);
  const ownImages = view.initial.products.map(example => ({
    title: example.name,
    url: view.safeImage(example.img)
  }));
  const imageSearch = createImageSearch(() => inputs.name.value, ownImages, result => {
    if (publishing || loading || !authorized) return false;
    image = result.url;
    source.input.value = image.startsWith('https://') ? image : '';
    refreshPreview();
    photoStatus.textContent = 'Foto pronta para salvar.';
    return true;
  });
  const photoActions = document.createElement('div');
  photoActions.className = 'editor-actions';
  photoActions.append(removeImage);
  actions.append(preview, imageSearch, visibility, remove);
  photos.append(photoSummary, photoFields, photoActions);
  card.append(legend, grid, noDateLabel, featuredLabel, sponsoredLabel, actions, photos, photoStatus);
  refreshPreview();
  card.readOffer = () => {
    if (loading) throw new Error('Aguarde o processamento das fotos.');
    if (image && !view.safeImage(image)) {
      photos.open = true;
      source.input.focus();
      throw new Error('Cole um link HTTPS direto para a foto de ' + inputs.name.value.trim() + '.');
    }
    const values = {};
    for (const key of Object.keys(productFields)) {
      const input = inputs[key];
      values[key] = key === 'price' ? input.valueAsNumber : input.value.trim();
    }
    return {
      ...values, offerId, img: image, featured: featured.checked, sponsored: sponsored.checked,
      ...(noDate.checked && { noDate: true }),
      ...(hidden && { hidden: true })
    };
  };
  productList.append(card);
  if (focus) inputs.name.focus();
  return card;
}

function storePeriod(store) {
  const defaultDates = dateCopyFields.every(key => store.copy[key] === view.initial.copy[key]);
  return store.period ?? (defaultDates ? view.initial.period : undefined);
}

function hasLegacyValidity(store) {
  return Boolean(store && !storePeriod(store) && dateCopyFields.some(key => store.copy[key]));
}

function syncPromotionDates() {
  const store = drafts[activeStore]?.content;
  const showDates = Boolean(store && !noPromotionDate.checked);
  const legacy = hasLegacyValidity(store);
  promotionDates.hidden = !showDates;
  promotionStart.disabled = promotionEnd.disabled = publishing || !showDates;
  promotionStart.required = promotionEnd.required = showDates && !legacy;
  previousValidity.hidden = !showDates || !legacy || !store.copy.productNote;
  previousValidity.textContent = previousValidity.hidden ? '' : store.copy.productNote;
}

function updateStoreTab() {
  const name = storeName.value.trim() || 'Loja ' + (activeStore + 1);
  labelStoreTab(storeTabs.children[activeStore], name, storeVisible.checked);
}

function labelStoreTab(tab, name, visible) {
  const [select, remove] = tab.children;
  select.textContent = name + (visible ? '' : ' · oculta');
  remove.setAttribute('aria-label', 'Excluir aba ' + name);
  remove.title = 'Excluir aba ' + name;
}

function buildStoreTab({ content, fields }, index) {
  const tab = document.createElement('div');
  tab.className = 'store-editor-tab';
  const select = document.createElement('button');
  select.type = 'button';
  select.className = 'store-editor-tab-select';
  select.addEventListener('click', () => selectStore(index));
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'remove-store';
  remove.textContent = '×';
  remove.addEventListener('click', () => removeStoreTab(index));
  tab.append(select, remove);
  const name = fields?.name ?? content.storeName;
  const visible = fields?.visible ?? content.visible;
  labelStoreTab(tab, name.trim() || 'Loja ' + (index + 1), visible);
  return tab;
}

function storeDraft() {
  if (activeStore < 0) return;
  drafts[activeStore].fields = {
    name: storeName.value,
    visible: storeVisible.checked,
    address: storeAddress.value,
    hours: storeHours.value,
    schedule: hoursEditor.draft(),
    hoursOpen: byId('store-weekly').parentElement.open,
    noDate: noPromotionDate.checked,
    start: promotionStart.value,
    end: promotionEnd.value,
    notesOpen: copyList.parentElement.open,
    copy: [...copyList.children],
    products: [...productList.children]
  };
}

function showEditorSection(showLists) {
  listsOpen = showLists;
  const hasStore = activeStore >= 0;
  editorSections.hidden = !hasStore;
  storeFields.hidden = addButton.hidden = !hasStore || listsOpen;
  listsPanel.hidden = !hasStore || !listsOpen;
  storeSection.setAttribute('aria-pressed', String(!listsOpen));
  listsSection.setAttribute('aria-pressed', String(listsOpen));
  if (hasStore && listsOpen) promotionLists.render();
}

storeSection.addEventListener('click', () => showEditorSection(false));
listsSection.addEventListener('click', () => showEditorSection(true));

function selectStore(index) {
  noStores.hidden = index >= 0;
  storeName.required = index >= 0;
  if (index < 0) {
    activeStore = -1;
    noPromotionDate.checked = true;
    promotionStart.value = promotionEnd.value = '';
    syncPromotionDates();
    copyList.replaceChildren();
    productList.replaceChildren();
    showEditorSection(false);
    return;
  }
  if (activeStore === index) return;
  storeDraft();
  activeStore = index;
  promotionLists.reset();
  const { content, fields } = drafts[index];
  const period = storePeriod(content);
  storeName.value = fields?.name ?? content.storeName;
  storeVisible.checked = fields?.visible ?? content.visible;
  storeAddress.value = fields?.address ?? content.address ?? '';
  storeHours.value = fields?.hours ?? content.hours ?? '';
  hoursEditor.load(fields?.schedule ?? content.schedule);
  byId('store-weekly').parentElement.open = fields?.hoursOpen ?? false;
  noPromotionDate.checked = fields?.noDate ?? (!period && !hasLegacyValidity(content));
  promotionStart.value = fields?.start ?? period?.start ?? '';
  promotionEnd.value = fields?.end ?? period?.end ?? '';
  syncPromotionDates();
  copyList.replaceChildren(...(fields?.copy ?? []));
  productList.replaceChildren(...(fields?.products ?? []));
  copyList.parentElement.open = fields?.notesOpen ?? false;
  if (!fields) {
    for (const [key, label] of Object.entries(view.fields)) {
      if (dateCopyFields.includes(key)) continue;
      const compact = ['mark', 'pageTitle', 'offerBadge', 'searchPlaceholder'].includes(key);
      const value = key === 'footerNote' && period ? footerWithoutDates(content.copy[key]) : content.copy[key];
      const field = labeledField(label, key, value, compact ? 'text' : 'textarea', key === 'mark' ? 3 : 500);
      field.input.required = key === 'mark' || key === 'pageTitle';
      copyList.append(field.label);
    }
    content.products.forEach(product => addProduct(product));
  }
  const categories = [...productList.querySelectorAll('[name="category"]')].map(input => input.value.trim()).filter(Boolean);
  categoryList.replaceChildren(...[...new Set(categories)].map(name => {
    const option = document.createElement('option');
    option.value = name;
    return option;
  }));
  for (const [position, tab] of [...storeTabs.children].entries()) {
    tab.firstElementChild.setAttribute('aria-pressed', String(position === index));
  }
  updateStoreTab();
  showEditorSection(listsOpen);
}

function readStoreDraft() {
  let copy = { ...drafts[activeStore].content.copy, ...Object.fromEntries([...copyList.querySelectorAll('input, textarea')].map(input =>
    [input.name, input.value.trim()]
  )) };
  const period = readPeriod();
  if (noPromotionDate.checked) copy = clearPromotionCopy(copy);
  else if (period) copy = updatePromotionCopy(copy, period.start, period.end);
  let schedule;
  try {
    schedule = hoursEditor.read();
  } catch (error) {
    byId('store-weekly').parentElement.open = true;
    throw error;
  }
  const products = [...productList.children].map(card => card.readOffer());
  const lists = promotionLists.read(drafts[activeStore], products);
  return validateStore({
    storeId: drafts[activeStore].content.storeId,
    storeName: storeName.value.trim(),
    visible: storeVisible.checked,
    address: storeAddress.value.trim(),
    hours: storeHours.value.trim(),
    copy,
    products,
    ...(lists.length && { promotionLists: lists }),
    ...(period && { period }),
    ...(schedule && { schedule })
  });
}

async function openEditor() {
  const attempt = ++editorAttempt;
  editButton.disabled = true;
  accountStatus.textContent = '';
  try {
    const { content, revision } = readSnapshot(await getDocFromServer(storefront));
    if (!authorized || attempt !== editorAttempt) return;
    draftRevision = revision;
    view.display(content, revision);
    listsOpen = false;
    activeStore = -1;
    drafts = view.listStores(content).map(store => ({ content: store }));
    storeTabs.replaceChildren(...drafts.map(buildStoreTab));
    selectStore(drafts.length ? 0 : -1);
    editor.hidden = false;
    editStatus.textContent = '';
    editor.scrollIntoView({ block: 'start' });
    (drafts.length ? noPromotionDate : addStore).focus({ preventScroll: true });
  } catch {
    if (authorized && attempt === editorAttempt) {
      accountStatus.textContent = 'Não foi possível carregar o editor. Tente novamente.';
    }
  } finally {
    if (attempt === editorAttempt) editButton.disabled = false;
  }
}

function closeEditor() {
  ++editorAttempt;
  editor.hidden = true;
  editButton.disabled = false;
  drafts = [];
  activeStore = -1;
  storeTabs.replaceChildren();
  copyList.replaceChildren();
  productList.replaceChildren();
  promotionLists.reset();
  showEditorSection(false);
  editStatus.textContent = '';
}

function setPublishing(value) {
  publishing = value;
  for (const field of form.querySelectorAll('button, input, textarea, select')) field.disabled = value;
  if (!value && listsOpen) promotionLists.render();
  syncPromotionDates();
  saveButton.textContent = value ? 'Salvando…' : 'Salvar e publicar';
  signOutButton.disabled = value;
  compareToggle.disabled = value || comparisonBusy;
  editButton.disabled = value;
}

form.addEventListener('invalid', event => {
  if (listsOpen && storeFields.contains(event.target)) showEditorSection(false);
  const section = event.target.closest('details');
  if (section) section.open = true;
}, true);

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!authorized || publishing || comparisonBusy || !form.reportValidity()) return;
  const attempt = editorAttempt;
  const revision = draftRevision;
  const selected = activeStore;
  try {
    const stores = [];
    for (const index of drafts.keys()) {
      selectStore(index);
      if (!form.reportValidity()) {
        editStatus.textContent = 'Confira os campos da aba ' + (storeName.value.trim() || 'Loja ' + (index + 1)) + '.';
        return;
      }
      stores.push(readStoreDraft());
    }
    selectStore(selected);
    const content = { ...packStores(stores), comparisonEnabled: view.comparisonEnabled !== false };
    const payload = JSON.stringify(content);
    if (new TextEncoder().encode(payload).length > contentLimit) {
      throw new Error('As fotos ultrapassaram o limite da vitrine. Remova algumas ou use links HTTPS.');
    }
    setPublishing(true);
    await runTransaction(database, async transaction => {
      const snapshot = await transaction.get(storefront);
      const currentRevision = snapshot.exists() ? snapshot.data().revision : 0;
      if (currentRevision !== revision) {
        throw new Error('A vitrine foi alterada em outra sessão. Reabra o editor antes de publicar.');
      }
      transaction.set(storefront, { content: payload, revision: revision + 1 });
    });
    draftRevision = revision + 1;
    view.display(content, draftRevision);
    if (attempt === editorAttempt) {
      for (const [index, store] of stores.entries()) {
        drafts[index].content = store;
        drafts[index].lists = store.promotionLists ?? [];
      }
      syncPromotionDates();
      editStatus.textContent = 'Alterações salvas e publicadas.';
    }
  } catch (error) {
    if (attempt === editorAttempt) {
      editStatus.textContent = error.code
        ? 'Não foi possível publicar. Confira sua conexão e sua conta Google.'
        : error.message;
    }
  } finally {
    if (publishing) setPublishing(false);
  }
});

noPromotionDate.addEventListener('change', syncPromotionDates);
promotionStart.addEventListener('change', () => {
  if (!promotionEnd.value) promotionEnd.value = promotionStart.value;
});
addButton.addEventListener('click', () => addProduct({}, true));
addStore.addEventListener('click', () => {
  if (!authorized || publishing || editor.hidden) return;
  const index = drafts.length;
  const names = new Set(drafts.map(({ content, fields }) => (fields?.name ?? content.storeName).trim().toLowerCase()));
  if (activeStore >= 0) names.add(storeName.value.trim().toLowerCase());
  let number = index + 1;
  while (names.has('loja ' + number)) number += 1;
  const draft = {
    content: { ...view.createStore(index), storeId: 'loja-' + crypto.randomUUID(), storeName: 'Loja ' + number, visible: false }
  };
  drafts.push(draft);
  storeTabs.append(buildStoreTab(draft, index));
  selectStore(index);
  showEditorSection(false);
  storeName.focus();
  storeName.select();
});
function removeStoreTab(index) {
  if (!authorized || publishing || editor.hidden) return;
  const draft = drafts[index];
  const label = index === activeStore ? storeName.value : draft.fields?.name ?? draft.content.storeName;
  const name = label.trim() || 'Loja ' + (index + 1);
  if (!window.confirm('Remover a aba “' + name + '” e suas ofertas ao publicar? Para só tirá-la da vitrine, desmarque “Mostrar aba na vitrine”.')) return;
  storeDraft();
  const previous = activeStore;
  drafts.splice(index, 1);
  activeStore = -1;
  storeTabs.replaceChildren(...drafts.map(buildStoreTab));
  const next = previous === index ? Math.min(index, drafts.length - 1) : previous - Number(index < previous);
  selectStore(next);
  (storeTabs.children[activeStore]?.firstElementChild ?? addStore).focus();
  editStatus.textContent = 'Aba removida do rascunho. Salve e publique para aplicar a remoção.';
}
storeName.addEventListener('input', updateStoreTab);
storeVisible.addEventListener('change', updateStoreTab);
closeButton.addEventListener('click', closeEditor);
editButton.addEventListener('click', () => {
  if (authorized && editor.hidden) openEditor();
  else if (authorized) editor.scrollIntoView({ block: 'start' });
});
signInButton.addEventListener('click', async () => {
  if (signInButton.disabled) return;
  signInButton.disabled = true;
  accountStatus.textContent = '';
  try {
    if (!await persistence) throw new Error('session-unavailable');
    await signInWithPopup(auth, provider);
  } catch (error) {
    accountStatus.textContent = error.code === 'auth/popup-closed-by-user'
      ? 'Login cancelado.'
      : 'Não foi possível entrar. Permita a janela de login e tente novamente.';
  } finally {
    signInButton.disabled = false;
  }
});
signOutButton.addEventListener('click', async () => {
  if (signOutButton.disabled) return;
  signOutButton.disabled = true;
  profileStatus.textContent = '';
  try {
    await view.stopOfferNotificationsForSignOut?.();
    await signOut(auth);
  } catch {
    profileStatus.textContent = 'Não foi possível sair. Tente novamente.';
  } finally {
    signOutButton.disabled = publishing;
  }
});
profileButton.addEventListener('click', () => {
  if (!auth.currentUser || profileDialog.open) return;
  profileStatus.textContent = '';
  compareStatus.textContent = '';
  profileDialog.showModal();
});
byId('profile-close').addEventListener('click', () => profileDialog.close());

compareToggle.addEventListener('change', async () => {
  const enabled = compareToggle.checked;
  if (!authorized || publishing || comparisonBusy) {
    compareToggle.checked = view.comparisonEnabled !== false;
    return;
  }
  comparisonBusy = compareToggle.disabled = saveButton.disabled = true;
  compareStatus.textContent = 'Salvando…';
  try {
    const { before, revision, published } = await runTransaction(database, async transaction => {
      const snapshot = await transaction.get(storefront);
      const { content, revision: before } = readSnapshot(snapshot);
      // Keep the live document intact apart from the profile setting.
      const raw = snapshot.exists() ? JSON.parse(snapshot.data().content) : content;
      const published = { ...raw, comparisonEnabled: enabled };
      const payload = JSON.stringify(published);
      if (new TextEncoder().encode(payload).length > contentLimit) throw new Error('content-too-large');
      transaction.set(storefront, { content: payload, revision: before + 1 });
      return { before, revision: before + 1, published };
    });
    if (!editor.hidden && draftRevision === before) draftRevision = revision;
    view.display(published, revision);
    compareStatus.textContent = enabled ? 'Comparação ativada.' : 'Comparação desativada.';
  } catch {
    compareToggle.checked = view.comparisonEnabled !== false;
    compareStatus.textContent = 'Não foi possível salvar a configuração.';
  } finally {
    comparisonBusy = false;
    compareToggle.disabled = saveButton.disabled = publishing;
  }
});

function displayEditorAccess(canEdit) {
  authorized = canEdit;
  view.analyticsCanRead = canEdit;
  window.dispatchEvent(new Event('soder-editor-access'));
  editButton.hidden = manageButton.hidden = comparePanel.hidden = !canEdit;
  if (!canEdit) {
    closePermissionPanel();
    closeEditor();
  }
  accountStatus.textContent = auth.currentUser && !canEdit ? 'Acesso de visualização.' : '';
}

function isCurrentOwner() {
  return Boolean(editorEmail && editorEmail === ownerEmail);
}

function closePermissionPanel() {
  stopPermissionList();
  stopPermissionList = () => {};
  permissionPanel.hidden = true;
  listedEditors = [];
  accessList.replaceChildren();
  accessStatus.textContent = '';
  permissionForm.reset();
  if (transferDialog.open) transferDialog.close();
}

function syncEditorAccess() {
  displayEditorAccess(activeGrant || isCurrentOwner());
  if (!isCurrentOwner() && transferDialog.open) transferDialog.close();
  if (!permissionPanel.hidden) renderPermissions();
}

function renderPermissions() {
  ownerStatus.hidden = !ownerEmail;
  ownerStatus.textContent = ownerEmail ? 'Proprietário: ' + ownerEmail : '';
  const entries = listedEditors.filter(email => email !== ownerEmail).map(email => {
    const item = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = email;
    const actions = document.createElement('div');
    actions.className = 'editor-actions';
    const revoke = document.createElement('button');
    revoke.type = 'button';
    revoke.textContent = 'Revogar acesso';
    revoke.setAttribute('aria-label', 'Revogar acesso de ' + email);
    revoke.addEventListener('click', () => changePermission(email, false));
    actions.append(revoke);
    if (isCurrentOwner()) {
      const transfer = document.createElement('button');
      transfer.type = 'button';
      transfer.textContent = 'Transferir propriedade';
      transfer.setAttribute('aria-label', 'Transferir propriedade para ' + email);
      transfer.addEventListener('click', () => {
        if (!isCurrentOwner() || permissionBusy) return;
        transferEmail = email;
        transferTarget.textContent = 'Novo proprietário: ' + email;
        transferDialog.showModal();
      });
      actions.append(transfer);
    }
    item.append(label, actions);
    return item;
  });
  if (!entries.length) {
    const item = document.createElement('li');
    item.textContent = 'Nenhum editor convidado.';
    entries.push(item);
  }
  accessList.replaceChildren(...entries);
}

function setPermissionBusy(busy) {
  permissionBusy = busy;
  grantButton.disabled = busy;
}

async function changePermission(email, active) {
  if (!authorized || permissionBusy || !ownerEmail || email === ownerEmail) return;
  const actor = editorEmail;
  setPermissionBusy(true);
  try {
    await setDoc(doc(members, email), { active });
    if (!authorized || permissionPanel.hidden || editorEmail !== actor) return;
    if (active) permissionForm.reset();
    accessStatus.textContent = active
      ? 'Acesso concedido a ' + email + '.'
      : 'Acesso revogado para ' + email + '.';
  } catch {
    if (authorized && !permissionPanel.hidden && editorEmail === actor) {
      accessStatus.textContent = 'Não foi possível alterar a permissão. Tente novamente.';
    }
  } finally {
    setPermissionBusy(false);
  }
}

manageButton.addEventListener('click', () => {
  if (!authorized || !permissionPanel.hidden) return;
  permissionPanel.hidden = false;
  permissionPanel.scrollIntoView({ block: 'start' });
  emailInput.focus({ preventScroll: true });
  renderPermissions();
  const activeMembers = query(members, where('active', '==', true));
  stopPermissionList = onSnapshot(activeMembers, snapshot => {
    if (!authorized || permissionPanel.hidden) return;
    listedEditors = snapshot.docs.map(member => member.id).sort((left, right) => left.localeCompare(right));
    renderPermissions();
  }, () => {
    if (!permissionPanel.hidden) accessStatus.textContent = 'Não foi possível carregar os editores.';
  });
});
byId('close-access').addEventListener('click', closePermissionPanel);
permissionForm.addEventListener('submit', event => {
  event.preventDefault();
  const email = emailInput.value.trim().toLowerCase();
  if (email === ownerEmail) {
    accessStatus.textContent = 'A conta proprietária já tem acesso.';
  } else if (!permissionForm.reportValidity() || !emailPattern.test(email)) {
    accessStatus.textContent = 'Informe um e-mail válido da conta Google.';
  } else {
    changePermission(email, true);
  }
});

byId('cancel-ownership-transfer').addEventListener('click', () => transferDialog.close());
transferDialog.addEventListener('close', () => { transferEmail = ''; });
transferForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (!isCurrentOwner() || permissionBusy || !transferEmail) return;
  const previous = editorEmail;
  const next = transferEmail;
  setPermissionBusy(true);
  transferDialog.close();
  try {
    await runTransaction(database, async tx => {
      const [current, candidate] = await Promise.all([tx.get(ownership), tx.get(doc(members, next))]);
      const actual = current.exists() ? current.data().email : owner;
      if (actual !== previous || next === actual || candidate.data()?.active !== true) {
        throw new Error('A propriedade ou o acesso dessa conta mudou. Confira a lista.');
      }
      tx.set(doc(members, previous), { active: true });
      tx.set(ownership, { email: next });
    });
    if (editorEmail === previous && !permissionPanel.hidden) {
      accessStatus.textContent = 'Propriedade transferida para ' + next + '.';
    }
  } catch (error) {
    if (editorEmail === previous && !permissionPanel.hidden) {
      accessStatus.textContent = error.code ? 'Não foi possível transferir a propriedade.' : error.message;
    }
  } finally {
    setPermissionBusy(false);
  }
});

function watchOwnership(email, attempt) {
  const canRead = activeGrant || email === owner;
  if (!canRead && ownershipListener) {
    ownershipListener();
    ownershipListener = undefined;
    ownerEmail = null;
  }
  if (canRead && !ownershipListener) {
    ownershipListener = onSnapshot(ownership, { includeMetadataChanges: true }, snapshot => {
      if (attempt !== loginAttempt || snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
      ownerEmail = snapshot.exists() ? snapshot.data().email : owner;
      syncEditorAccess();
    }, () => {
      if (attempt !== loginAttempt) return;
      ownerEmail = null;
      syncEditorAccess();
    });
  }
  syncEditorAccess();
}

onIdTokenChanged(auth, async user => {
  const attempt = ++loginAttempt;
  stopOwnPermission();
  stopOwnPermission = () => {};
  ownershipListener?.();
  ownershipListener = undefined;
  const email = user?.email?.trim().toLowerCase();
  if (!user || email !== editorEmail) {
    editorEmail = ownerEmail = null;
    activeGrant = false;
    syncEditorAccess();
  }
  signInButton.hidden = Boolean(user);
  profileButton.hidden = !user;
  if (!user && profileDialog.open) {
    profileDialog.close();
    signInButton.focus();
  }
  let verifiedGoogle = false;
  if (emailPattern.test(email ?? '') && user.emailVerified) {
    try {
      const token = await user.getIdTokenResult();
      verifiedGoogle = token.signInProvider === 'google.com';
    } catch {
      verifiedGoogle = false;
    }
  }
  if (attempt !== loginAttempt) return;

  view.offerAccount = verifiedGoogle ? user.uid : undefined;
  window.dispatchEvent(new Event('soder-offer-account'));
  editorEmail = verifiedGoogle ? email : null;
  if (!verifiedGoogle) {
    ownerEmail = null;
    activeGrant = false;
    syncEditorAccess();
    return;
  }
  watchOwnership(email, attempt);
  stopOwnPermission = onSnapshot(doc(members, email), { includeMetadataChanges: true }, snapshot => {
    if (attempt !== loginAttempt || snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
    activeGrant = snapshot.exists() && snapshot.data().active === true;
    watchOwnership(email, attempt);
  }, () => {
    if (attempt !== loginAttempt) return;
    activeGrant = false;
    watchOwnership(email, attempt);
  });
});

view.watchOffers = (update, onError) => onSnapshot(storefront, { includeMetadataChanges: true }, snapshot => {
  if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
  try {
    update(readSnapshot(snapshot));
  } catch (error) {
    onError(error);
  }
}, onError);
window.dispatchEvent(new Event('soder-offer-updates-ready'));

getDocFromServer(storefront).then(snapshot => {
  if (draftRevision === 0) {
    const { content, revision } = readSnapshot(snapshot);
    view.display(content, revision);
  }
}).catch(error => {
  if (draftRevision === 0 && editor.hidden) view.unavailable();
  console.warn('Não foi possível carregar a vitrine publicada.', error.code || error.message);
});
