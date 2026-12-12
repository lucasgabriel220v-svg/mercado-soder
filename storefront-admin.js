import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js';
import {
  browserLocalPersistence, browserSessionPersistence, getAuth, GoogleAuthProvider, onIdTokenChanged,
  setPersistence, signInWithPopup, signOut
} from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-auth.js';
import {
  collection, doc, getDocFromServer, getFirestore, onSnapshot, query, runTransaction, setDoc, where
} from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js';
import { createImageSearch } from './product-image-search.js';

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
const copyList = byId('editor-copy');
const editStatus = byId('editor-status');
const saveButton = byId('publish-storefront');
const addButton = byId('add-offer');
const closeButton = byId('close-editor');
const productFields = {
  name: ['Produto', 100],
  category: ['Categoria', 60],
  desc: ['Descrição ou medida', 160],
  price: ['Preço em R$', 12],
  unit: ['Unidade', 25]
};
const maximumProducts = 80;
const contentLimit = 850000;

let authorized = false;
let isOwner = false;
let editorEmail = null;
let permissionBusy = false;
let stopOwnPermission = () => {};
let stopPermissionList = () => {};
let draftRevision = 0;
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
      typeof product[key] !== 'string' || !product[key].trim()
      || product[key].length > productFields[key][1]
    ) || !Number.isFinite(product.price) || product.price < 0 || product.price > 999999
      || typeof product.img !== 'string' || (product.img && !view.safeImage(product.img))) {
      throw new Error('Confira o nome, a categoria, o preço, a unidade e a foto dos produtos.');
    }
  }
  return content;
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

function addProduct(product = {}) {
  if (productList.children.length >= maximumProducts) {
    editStatus.textContent = 'A vitrine aceita até 80 produtos.';
    return;
  }
  const card = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = product.name || 'Novo produto';
  const grid = document.createElement('div');
  grid.className = 'editor-grid';
  for (const [key, [label, limit]] of Object.entries(productFields)) {
    const field = labeledField(label, key, product[key] ?? '', key === 'price' ? 'number' : 'text', limit);
    field.input.required = true;
    grid.append(field.label);
  }
  const source = labeledField('Link HTTPS da foto (opcional)', 'img', '', 'url', 2000);
  let image = product.img || '';
  let imageCredit = product.imageCredit || null;
  if (image.startsWith('https://')) source.input.value = image;
  const fileLabel = document.createElement('label');
  fileLabel.textContent = 'Enviar foto';
  const file = document.createElement('input');
  file.type = 'file';
  file.accept = 'image/jpeg,image/png,image/webp';
  fileLabel.append(file);
  const preview = document.createElement('img');
  preview.className = 'editor-preview';
  preview.alt = 'Prévia da foto';
  function refreshPreview() {
    const url = view.safeImage(image);
    preview.hidden = !url;
    if (url) preview.src = url;
    else preview.removeAttribute('src');
  }
  source.input.addEventListener('input', () => {
    const value = source.input.value.trim();
    if (value !== image) imageCredit = null;
    image = value;
    refreshPreview();
  });
  let loading = false;
  file.addEventListener('change', async () => {
    if (!file.files.length) return;
    const upload = file.files[0];
    loading = true;
    file.disabled = true;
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
      image = canvas.toDataURL('image/jpeg', 0.68);
      imageCredit = null;
      source.input.value = '';
      refreshPreview();
      editStatus.textContent = '';
    } catch (error) {
      editStatus.textContent = error.message || 'Não foi possível abrir a foto.';
    } finally {
      file.disabled = publishing;
      file.value = '';
      loading = false;
    }
  });
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.textContent = 'Remover produto';
  remove.addEventListener('click', () => card.remove());
  const removeImage = document.createElement('button');
  removeImage.type = 'button';
  removeImage.textContent = 'Remover foto';
  removeImage.addEventListener('click', () => {
    image = '';
    imageCredit = null;
    source.input.value = '';
    refreshPreview();
  });
  const actions = document.createElement('div');
  actions.className = 'editor-actions';
  actions.append(preview, removeImage, remove);
  grid.append(source.label, fileLabel);
  const imageSearch = createImageSearch(() => card.querySelector('[name="name"]').value, result => {
    if (publishing || loading || !authorized) return false;
    image = result.url;
    imageCredit = result.credit;
    source.input.value = image;
    refreshPreview();
    editStatus.textContent = 'Foto selecionada. Publique a vitrine para exibi-la.';
    return true;
  });
  card.append(legend, grid, actions, imageSearch);
  refreshPreview();
  card.readOffer = () => {
    if (loading) throw new Error('Aguarde o processamento das fotos.');
    const values = {};
    for (const key of Object.keys(productFields)) {
      const input = card.querySelector('[name="' + key + '"]');
      values[key] = key === 'price' ? input.valueAsNumber : input.value.trim();
    }
    return imageCredit
      ? { ...values, img: image, imageCredit }
      : { ...values, img: image };
  };
  productList.append(card);
}

async function openEditor() {
  const attempt = ++editorAttempt;
  editButton.disabled = true;
  accountStatus.textContent = '';
  try {
    const { content, revision } = readSnapshot(await getDocFromServer(storefront));
    if (!authorized || attempt !== editorAttempt) return;
    draftRevision = revision;
    copyList.replaceChildren();
    for (const [key, label] of Object.entries(view.fields)) {
      const compact = ['mark', 'pageTitle', 'offerBadge', 'searchPlaceholder'].includes(key);
      const field = labeledField(label, key, content.copy[key], compact ? 'text' : 'textarea', key === 'mark' ? 3 : 500);
      field.input.required = key === 'mark' || key === 'pageTitle';
      copyList.append(field.label);
    }
    productList.replaceChildren();
    content.products.forEach(addProduct);
    editor.hidden = false;
    editStatus.textContent = '';
    editor.scrollIntoView({ block: 'start' });
    copyList.querySelector('input, textarea').focus({ preventScroll: true });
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
  copyList.replaceChildren();
  productList.replaceChildren();
  editStatus.textContent = '';
}

function setPublishing(value) {
  publishing = value;
  for (const field of form.querySelectorAll('button, input, textarea')) field.disabled = value;
  saveButton.textContent = value ? 'Publicando…' : 'Publicar alterações';
  signOutButton.disabled = value;
  editButton.disabled = value;
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!authorized || publishing || !form.reportValidity()) return;
  const attempt = editorAttempt;
  const revision = draftRevision;
  try {
    const copy = Object.fromEntries([...copyList.querySelectorAll('input, textarea')].map(input =>
      [input.name, input.value.trim()]
    ));
    const products = [...productList.children].map(card => card.readOffer());
    const content = validate({ copy, products });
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
    view.display(content);
    if (attempt === editorAttempt) editStatus.textContent = 'Alterações publicadas.';
  } catch (error) {
    if (attempt === editorAttempt) {
      editStatus.textContent = error.code
        ? 'Não foi possível publicar. Confira sua conexão e sua conta Google.'
        : error.message;
    }
  } finally {
    setPublishing(false);
  }
});

addButton.addEventListener('click', () => addProduct());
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
