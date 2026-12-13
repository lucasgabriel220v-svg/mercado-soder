import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js';
import {
  browserLocalPersistence, browserSessionPersistence, getAuth, GoogleAuthProvider, onIdTokenChanged,
  setPersistence, signInWithPopup, signOut
} from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-auth.js';
import {
  collection, doc, getDocFromServer, getFirestore, onSnapshot, query, runTransaction, setDoc, where
} from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js';
import { createImageSearch } from './product-image-search.js?v=4';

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
const form = byId('editor-form');
const productList = byId('editor-products');
const categoryList = byId('offer-categories');
const promotionStart = byId('promotion-start');
const promotionEnd = byId('promotion-end');
const previousValidity = byId('previous-validity');
const copyList = byId('editor-copy');
const editStatus = byId('editor-status');
const saveButton = byId('publish-storefront');
const addButton = byId('add-offer');
const closeButton = byId('close-editor');
const importButton = byId('import-poster');
let posterImport;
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
let isOwner = false;
let editorEmail = null;
let permissionBusy = false;
let stopOwnPermission = () => {};
let stopPermissionList = () => {};
let draftRevision = 0;
let previousCopy = view.initial.copy;
let loginAttempt = 0;
let editorAttempt = 0;
let publishing = false;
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

function readPeriod() {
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
  return {
    content: validate({ ...saved, copy: { ...view.initial.copy, ...saved.copy } }),
    revision
  };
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
  actions.append(preview, imageSearch, remove);
  photos.append(photoSummary, photoFields, photoActions);
  card.append(legend, grid, actions, photos, photoStatus);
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
    return { ...values, img: image };
  };
  productList.append(card);
  if (focus) inputs.name.focus();
}

async function openEditor() {
  const attempt = ++editorAttempt;
  editButton.disabled = true;
  accountStatus.textContent = '';
  try {
    const { content, revision } = readSnapshot(await getDocFromServer(storefront));
    if (!authorized || attempt !== editorAttempt) return;
    draftRevision = revision;
    previousCopy = content.copy;
    const defaultDates = dateCopyFields.every(key => content.copy[key] === view.initial.copy[key]);
    const period = content.period ?? (defaultDates ? view.initial.period : undefined);
    promotionStart.value = period?.start ?? '';
    promotionEnd.value = period?.end ?? '';
    promotionStart.required = promotionEnd.required = Boolean(period);
    previousValidity.hidden = Boolean(period) || !content.copy.productNote;
    previousValidity.textContent = content.copy.productNote;
    categoryList.replaceChildren(...[...new Set(content.products.map(product => product.category))].map(name => {
      const option = document.createElement('option');
      option.value = name;
      return option;
    }));
    copyList.replaceChildren();
    copyList.parentElement.open = false;
    for (const [key, label] of Object.entries(view.fields)) {
      if (dateCopyFields.includes(key)) continue;
      const compact = ['mark', 'pageTitle', 'offerBadge', 'searchPlaceholder'].includes(key);
      const value = key === 'footerNote' && period
        ? footerWithoutDates(content.copy[key])
        : content.copy[key];
      const field = labeledField(label, key, value, compact ? 'text' : 'textarea', key === 'mark' ? 3 : 500);
      field.input.required = key === 'mark' || key === 'pageTitle';
      copyList.append(field.label);
    }
    productList.replaceChildren();
    content.products.forEach(product => addProduct(product));
    editor.hidden = false;
    editStatus.textContent = '';
    editor.scrollIntoView({ block: 'start' });
    promotionStart.focus({ preventScroll: true });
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
  posterImport?.close();
  editor.hidden = true;
  editButton.disabled = false;
  copyList.replaceChildren();
  productList.replaceChildren();
  editStatus.textContent = '';
}

function setPublishing(value) {
  publishing = value;
  for (const field of form.querySelectorAll('button, input, textarea')) field.disabled = value;
  saveButton.textContent = value ? 'Salvando…' : 'Salvar e publicar';
  signOutButton.disabled = value;
  editButton.disabled = value;
}

form.addEventListener('invalid', event => {
  const section = event.target.closest('details');
  if (section) section.open = true;
}, true);

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!authorized || publishing || !form.reportValidity()) return;
  const attempt = editorAttempt;
  const revision = draftRevision;
  try {
    let copy = { ...previousCopy, ...Object.fromEntries([...copyList.querySelectorAll('input, textarea')].map(input =>
      [input.name, input.value.trim()]
    )) };
    const period = readPeriod();
    if (period) copy = updatePromotionCopy(copy, period.start, period.end);
    const products = [...productList.children].map(card => card.readOffer());
    const content = validate({ copy, products, ...(period && { period }) });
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
    previousCopy = copy;
    view.display(content);
    if (attempt === editorAttempt) {
      if (period) {
        promotionStart.required = promotionEnd.required = true;
        previousValidity.hidden = true;
      }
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

promotionStart.addEventListener('change', () => {
  if (!promotionEnd.value) promotionEnd.value = promotionStart.value;
});
addButton.addEventListener('click', () => addProduct({}, true));
importButton.addEventListener('click', async () => {
  if (!authorized || publishing || importButton.disabled) return;
  const attempt = editorAttempt;
  importButton.disabled = true;
  try {
    if (!posterImport) {
      const { setupPosterImport } = await import('./poster-import.js?v=1');
      posterImport = setupPosterImport(byId('poster-dialog'), (offers, period) => {
        if (!authorized || publishing || editor.hidden) return 'Abra o editor novamente para importar.';
        if (productList.children.length + offers.length > maximumProducts) {
          return 'A vitrine aceita até 80 produtos. Desmarque alguns itens antes de confirmar.';
        }
        offers.forEach(offer => addProduct(offer));
        if (period) {
          promotionStart.value = period.start;
          promotionEnd.value = period.end;
        }
        editStatus.textContent = offers.length + ' itens adicionados ao rascunho. Use Salvar e publicar para exibir as ofertas.';
      });
    }
    if (authorized && !publishing && attempt === editorAttempt && !editor.hidden) {
      importButton.disabled = false;
      posterImport.open();
    }
  } catch {
    if (attempt === editorAttempt) editStatus.textContent = 'Não foi possível abrir a importação. Tente novamente.';
  } finally {
    importButton.disabled = publishing;
  }
});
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
  try {
    await signOut(auth);
  } catch {
    accountStatus.textContent = 'Não foi possível sair. Tente novamente.';
  }
});

function displayEditorAccess(canEdit) {
  authorized = canEdit;
  editButton.hidden = !canEdit;
  if (!canEdit) closeEditor();
  accountStatus.textContent = auth.currentUser && !canEdit ? 'Acesso de visualização.' : '';
}

function closePermissionPanel() {
  if (!permissionPanel) return;
  stopPermissionList();
  stopPermissionList = () => {};
  permissionPanel.hidden = true;
  accessList.replaceChildren();
  accessStatus.textContent = '';
  permissionForm.reset();
}

async function changePermission(email, active) {
  if (!isOwner || permissionBusy) return;
  permissionBusy = true;
  grantButton.disabled = true;
  try {
    await setDoc(doc(members, email), { active });
    if (!isOwner || permissionPanel.hidden) return;
    if (active) permissionForm.reset();
    accessStatus.textContent = active
      ? 'Acesso concedido a ' + email + '.'
      : 'Acesso revogado para ' + email + '.';
  } catch {
    if (isOwner && !permissionPanel.hidden) {
      accessStatus.textContent = 'Não foi possível alterar a permissão. Tente novamente.';
    }
  } finally {
    grantButton.disabled = false;
    permissionBusy = false;
  }
}

if (permissionPanel) {
  manageButton.addEventListener('click', () => {
    if (!isOwner || !permissionPanel.hidden) return;
    permissionPanel.hidden = false;
    permissionPanel.scrollIntoView({ block: 'start' });
    emailInput.focus({ preventScroll: true });
    const activeMembers = query(members, where('active', '==', true));
    stopPermissionList = onSnapshot(activeMembers, snapshot => {
      if (!isOwner || permissionPanel.hidden) return;
      const entries = snapshot.docs
        .sort((left, right) => left.id.localeCompare(right.id))
        .map(member => {
          const item = document.createElement('li');
          const label = document.createElement('span');
          label.textContent = member.id;
          const revoke = document.createElement('button');
          revoke.type = 'button';
          revoke.textContent = 'Revogar acesso';
          revoke.setAttribute('aria-label', 'Revogar acesso de ' + member.id);
          revoke.addEventListener('click', () => changePermission(member.id, false));
          item.append(label, revoke);
          return item;
        });
      if (!entries.length) {
        const item = document.createElement('li');
        item.textContent = 'Nenhum editor convidado.';
        entries.push(item);
      }
      accessList.replaceChildren(...entries);
    }, () => {
      accessStatus.textContent = 'Não foi possível carregar os editores.';
    });
  });
  byId('close-access').addEventListener('click', closePermissionPanel);
  permissionForm.addEventListener('submit', event => {
    event.preventDefault();
    const email = emailInput.value.trim().toLowerCase();
    if (email === owner) {
      accessStatus.textContent = 'A conta proprietária já pode editar a vitrine.';
      return;
    }
    if (!permissionForm.reportValidity() || !/^[^ @/]+@[^ @/]+[.][^ @/]+$/.test(email)) {
      accessStatus.textContent = 'Informe um e-mail válido da conta Google.';
      return;
    }
    changePermission(email, true);
  });
}

onIdTokenChanged(auth, async user => {
  const attempt = ++loginAttempt;
  stopOwnPermission();
  stopOwnPermission = () => {};
  signInButton.hidden = Boolean(user);
  signOutButton.hidden = !user;
  const email = user?.email?.toLowerCase();
  let verifiedGoogle = false;
  if (email && user.emailVerified) {
    try {
      const token = await user.getIdTokenResult();
      verifiedGoogle = token.signInProvider === 'google.com';
    } catch {
      verifiedGoogle = false;
    }
  }
  if (attempt !== loginAttempt) return;

  const previousEmail = editorEmail;
  editorEmail = verifiedGoogle ? email : null;
  isOwner = verifiedGoogle && email === owner;
  if (manageButton) manageButton.hidden = !isOwner;
  if (!isOwner) closePermissionPanel();
  if (isOwner) {
    displayEditorAccess(true);
  } else if (verifiedGoogle && /^[^ @/]+@[^ @/]+[.][^ @/]+$/.test(email)) {
    if (previousEmail !== email) displayEditorAccess(false);
    stopOwnPermission = onSnapshot(doc(members, email), { includeMetadataChanges: true }, snapshot => {
      if (attempt === loginAttempt && !snapshot.metadata.fromCache) {
        displayEditorAccess(snapshot.exists() && snapshot.data().active === true);
      }
    }, () => {
      if (attempt === loginAttempt) displayEditorAccess(false);
    });
  } else {
    displayEditorAccess(false);
  }
});

getDocFromServer(storefront).then(snapshot => {
  if (snapshot.exists() && draftRevision === 0) view.display(readSnapshot(snapshot).content);
}).catch(error => console.warn('Não foi possível carregar a vitrine publicada.', error.code || error.message));
