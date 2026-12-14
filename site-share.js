const website = 'https://lucasgabriel220v-svg.github.io/mercado-soder/';
const profile = document.getElementById('profile-toggle');
const qr = document.getElementById('site-qr');
const share = document.getElementById('share-site-qr');
const options = document.getElementById('site-share-options');
const status = document.getElementById('site-share-status');
const whatsapp = document.getElementById('site-url-whatsapp');
const text = 'Confira as ofertas do Mercado Soder.';
let imageFile;
let loading;

whatsapp.href = 'https://wa.me/?text=' + encodeURIComponent(text + '\n' + website);

function prepareImage() {
  if (!navigator.canShare || imageFile || loading) return;
  loading = fetch(qr.src).then(response => {
    if (!response.ok) throw new Error('download');
    return response.blob();
  }).then(image => {
    imageFile = new File([image], 'mercado-soder-qr.png', { type: 'image/png' });
  }).catch(() => {}).finally(() => { loading = undefined; });
}

profile.addEventListener('click', prepareImage);
share.addEventListener('click', async () => {
  const data = imageFile ? { title: 'Mercado Soder Ofertas', text, url: website, files: [imageFile] } : undefined;
  status.textContent = '';
  try {
    if (data && navigator.canShare?.(data)) {
      options.hidden = true;
      await navigator.share(data);
      window.dispatchEvent(new CustomEvent('soder-site-share', { detail: 'qr' }));
      return;
    }
  } catch (error) {
    if (error.name === 'AbortError') return;
  }
  options.hidden = false;
  status.textContent = 'Baixe o QR Code para anexá-lo à mensagem junto com o link.';
});

const view = window.soderStorefront;
const pageShare = document.getElementById('page-share');
const storeShareTools = document.getElementById('store-share-tools');
const shareCurrentStore = document.getElementById('share-current-store');
const profileDialog = document.getElementById('profile-dialog');
const pageStore = document.getElementById('page-share-store');
const pageOffer = document.getElementById('page-share-offer');
const pageQR = document.getElementById('page-share-qr');
const pageActions = document.getElementById('page-share-actions');
const pageNative = document.getElementById('page-share-native');
const pageCopy = document.getElementById('page-share-copy');
const pageLinks = document.getElementById('page-share-links');
const pageDownload = document.getElementById('page-share-download');
const pageWhatsApp = document.getElementById('page-share-whatsapp');
const pageStatus = document.getElementById('page-share-status');
let generation = 0;
let qrObjectURL;
let shareData;

function resetPageShare() {
  generation += 1;
  if (qrObjectURL) URL.revokeObjectURL(qrObjectURL);
  qrObjectURL = undefined;
  shareData = undefined;
  pageQR.hidden = pageNative.hidden = pageDownload.hidden = true;
  pageDownload.removeAttribute('href');
  pageActions.querySelector('.share-copy-field')?.remove();
  pageActions.querySelector('.share-copy-status').textContent = '';
  pageStatus.textContent = '';
}

function selectedStore() {
  return view.shareableStores?.find(store => store.id === pageStore.value);
}

function populateOffers() {
  const previous = pageOffer.value;
  const offers = selectedStore()?.offers ?? [];
  pageOffer.replaceChildren(new Option('Vitrine da loja', ''), ...offers.map(offer => new Option(offer.name, offer.id)));
  if (offers.some(offer => offer.id === previous)) pageOffer.value = previous;
}

function refreshPageShare() {
  pageShare.hidden = !view.analyticsCanRead;
  storeShareTools.hidden = !view.analyticsCanRead || !view.shareableStores?.length;
  if (pageShare.hidden || !pageShare.open) {
    resetPageShare();
    return;
  }
  const stores = view.shareableStores ?? [];
  const preferred = pageStore.value || view.shareStoreId();
  pageStore.replaceChildren(...stores.map(store => new Option(store.name, store.id)));
  if (stores.some(store => store.id === preferred)) pageStore.value = preferred;
  populateOffers();
  renderPageShare();
}

function drawQRCode(qr) {
  const count = qr.getModuleCount();
  const scale = 8;
  const border = 4;
  pageQR.width = pageQR.height = (count + 2 * border) * scale;
  const context = pageQR.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, pageQR.width, pageQR.height);
  context.fillStyle = '#000';
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col)) context.fillRect((col + border) * scale, (row + border) * scale, scale, scale);
    }
  }
}

async function renderPageShare() {
  resetPageShare();
  const current = generation;
  const store = selectedStore();
  pageActions.hidden = pageLinks.hidden = !store;
  pageStore.disabled = pageOffer.disabled = !store;
  if (!store) {
    pageStatus.textContent = 'Nenhuma loja publicada está disponível para compartilhar.';
    return;
  }
  const offer = store.offers.find(item => item.id === pageOffer.value);
  const url = offer
    ? new URL('ofertas/' + store.id + '/' + offer.id + '/', website)
    : new URL('?loja=' + encodeURIComponent(store.id), website);
  const title = (offer?.name ?? store.name) + ' · Mercado Soder Ofertas';
  const text = offer ? 'Confira a oferta de ' + offer.name + '.' : 'Confira as ofertas de ' + store.name + '.';
  pageCopy.dataset.url = url.href;
  pageWhatsApp.href = 'https://wa.me/?text=' + encodeURIComponent(text + '\n' + url.href);
  pageStatus.textContent = 'Gerando QR Code…';
  try {
    const { default: makeQR } = await import('./vendor/qrcode-generator.mjs');
    if (current !== generation || !view.analyticsCanRead) return;
    const qr = makeQR(0, 'M');
    qr.addData(url.href);
    qr.make();
    drawQRCode(qr);
    const image = await new Promise(resolve => pageQR.toBlob(resolve, 'image/png'));
    if (current !== generation || !view.analyticsCanRead) return;
    if (!image) throw new Error('empty-image');
    const name = 'mercado-soder-' + (offer?.id ?? store.id) + '-qr.png';
    qrObjectURL = URL.createObjectURL(image);
    pageQR.setAttribute('aria-label', 'QR Code de ' + title);
    pageQR.hidden = false;
    pageDownload.href = qrObjectURL;
    pageDownload.download = name;
    pageDownload.hidden = false;
    shareData = { title, text, url: url.href, files: [new File([image], name, { type: image.type })] };
    pageNative.hidden = !navigator.canShare?.(shareData);
    pageStatus.textContent = '';
  } catch {
    if (current === generation) pageStatus.textContent = 'O QR Code não pôde ser gerado. O link está disponível.';
  }
}

pageShare.addEventListener('toggle', refreshPageShare);
pageStore.addEventListener('change', () => {
  pageOffer.value = '';
  populateOffers();
  renderPageShare();
});
pageOffer.addEventListener('change', renderPageShare);
window.addEventListener('soder-editor-access', refreshPageShare);
window.addEventListener('soder-public-stores', () => {
  refreshPageShare();
});
pageNative.addEventListener('click', async () => {
  if (!view.analyticsCanRead || !shareData) return;
  try {
    await navigator.share(shareData);
    window.dispatchEvent(new CustomEvent('soder-site-share', { detail: 'qr' }));
  } catch (error) {
    if (error.name !== 'AbortError') pageStatus.textContent = 'Baixe o QR Code para anexá-lo à mensagem junto com o link.';
  }
});

shareCurrentStore.addEventListener('click', () => {
  if (!view.analyticsCanRead || !view.shareableStores?.length) return;
  const id = view.shareStoreId();
  pageShare.open = true;
  refreshPageShare();
  if ([...pageStore.options].some(option => option.value === id)) pageStore.value = id;
  pageOffer.value = '';
  populateOffers();
  renderPageShare();
  if (!profileDialog.open) profileDialog.showModal();
  pageShare.querySelector('summary').focus();
});
