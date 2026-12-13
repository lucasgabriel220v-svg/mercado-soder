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
