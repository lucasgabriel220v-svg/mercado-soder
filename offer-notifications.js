import { isStoreId, offerSnapshot, newOffers, offerMessage } from './functions/offer-changes.mjs?v=4';
import { offerVapidKey } from './offer-push-config.js?v=1';

const key = 'soder-offer-notifications-v1';
const view = window.soderStorefront;
const panel = document.getElementById('offer-notifications');
const toggle = document.getElementById('offer-notification-toggle');
const description = document.getElementById('offer-notification-description');
const status = document.getElementById('offer-notification-status');
const count = document.getElementById('offer-notification-count');
const history = document.getElementById('offer-notification-history');
const toast = document.getElementById('offer-notification-toast');
const favorite = document.getElementById('offer-notification-store');
const favoriteLabel = document.getElementById('offer-notification-store-label');
const emptyState = { enabled: false, baseline: null, recent: [], unread: 0 };
let uid;
let state = emptyState;
let stopWatching;
let connectionError = false;
let toastTimer;
let actionMessage = '';
let updateInFlight;

function restore() {
  if (!uid) return null;
  try {
    const stored = JSON.parse(localStorage.getItem(key + ':' + uid));
    if (stored && typeof stored.enabled === 'boolean' && Array.isArray(stored.recent)) return stored;
  } catch {}
  return null;
}

function save(next) {
  state = next;
  try {
    localStorage.setItem(key + ':' + uid, JSON.stringify(state));
  } catch {}
  render();
}

function nativeSupported() {
  return 'Notification' in window && 'serviceWorker' in navigator;
}

function render() {
  description.textContent = offerVapidKey && nativeSupported()
    ? 'Ative os avisos para receber notificações de novas ofertas, mesmo com o site fechado.'
    : 'Nesta versão, os avisos de novas ofertas aparecem com o site aberto.';
  toggle.textContent = !uid ? 'Entrar com Google'
    : state.enabled ? 'Desativar avisos de ofertas'
    : offerVapidKey && nativeSupported() ? 'Receber notificações de ofertas' : 'Receber avisos no site';
  favoriteLabel.hidden = !uid;
  const available = view.publicStores ?? [];
  const option = (value, name) => new Option(name, value);
  const options = [option('', 'Todas as lojas'), ...available.map(store => option(store.id, store.name))];
  if (state.storeId && !available.some(store => store.id === state.storeId)) {
    options.push(option(state.storeId, 'Loja favorita indisponível'));
  }
  if (JSON.stringify(options.map(item => [item.value, item.text]))
    !== JSON.stringify([...favorite.options].map(item => [item.value, item.text]))) {
    favorite.replaceChildren(...options);
  }
  favorite.value = state.storeId ?? '';
  count.hidden = !state.unread;
  count.textContent = state.unread > 99 ? '99+' : state.unread;
  status.textContent = actionMessage || (!uid ? ''
    : !state.enabled ? ''
    : connectionError ? 'Avisos indisponíveis. Recarregue a página para tentar novamente.'
    : state.pushToken ? 'Notificações em segundo plano ativadas neste navegador.'
    : !stopWatching ? 'Avisos ativados. Conectando à vitrine…'
    : 'Avisos ativados com o site aberto.');
  history.replaceChildren(...state.recent.map(offer => {
    const item = document.createElement('li');
    item.textContent = offer.product + ' · ' + offer.store;
    return item;
  }));
}

function notify(offers) {
  toast.textContent = offerMessage(offers);
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 7500);
}

async function pushClient() {
  const [messaging, functions] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/13.5.0/firebase-messaging.js'),
    import('https://www.gstatic.com/firebasejs/13.5.0/firebase-functions.js')
  ]);
  if (!await messaging.isSupported()) throw new Error('Este navegador não oferece notificações em segundo plano.');
  const instance = messaging.getMessaging();
  return {
    getToken: async () => {
      await navigator.serviceWorker.register('./offer-notification-worker.js');
      const serviceWorkerRegistration = await navigator.serviceWorker.ready;
      return messaging.getToken(instance, { vapidKey: offerVapidKey, serviceWorkerRegistration });
    },
    deleteToken: () => messaging.deleteToken(instance),
    setSubscription: functions.httpsCallable(functions.getFunctions(undefined, 'us-central1'), 'setOfferNotifications')
  };
}

async function unsubscribe() {
  if (!state.pushToken) return;
  const client = await pushClient();
  const token = state.pushToken;
  try {
    await client.setSubscription({ token, enabled: false, storeId: state.storeId || null });
  } catch (error) {
    if (!await client.deleteToken()) throw error;
    return;
  }
  await client.deleteToken().catch(() => {});
}

function receive({ content, revision }) {
  const stored = restore();
  if (stored) state = stored;
  if (!uid || !state.enabled) return;
  connectionError = false;
  const previous = state.baseline;
  if (previous && previous.revision >= revision) {
    render();
    return;
  }
  view.display(content, revision);
  const stores = offerSnapshot(content);
  const offers = previous ? newOffers(previous.stores, stores).filter(offer =>
    !state.storeId || offer.storeId === state.storeId
  ) : [];
  save({
    ...state,
    baseline: { revision, stores },
    unread: panel.open ? 0 : state.unread + offers.length,
    recent: [...offers, ...state.recent].slice(0, 20)
  });
  if (offers.length) notify(offers);
}

function syncWatch() {
  if (uid && state.enabled && !stopWatching && view.watchOffers) {
    stopWatching = view.watchOffers(receive, () => {
      connectionError = true;
      stopWatching?.();
      stopWatching = undefined;
      render();
    });
  } else if ((!uid || !state.enabled) && stopWatching) {
    stopWatching();
    stopWatching = undefined;
  }
  render();
}

async function toggleSubscription() {
  if (!uid) {
    document.getElementById('google-sign-in').click();
    return;
  }
  toggle.disabled = true;
  const account = uid;
  actionMessage = '';
  try {
    if (state.enabled) {
      await unsubscribe();
      if (uid !== account) return;
      save({ ...state, enabled: false, pushToken: undefined, baseline: null, unread: 0 });
    } else {
      let pushToken;
      if (offerVapidKey && nativeSupported()) {
        const permission = Notification.permission === 'default'
          ? await Notification.requestPermission()
          : Notification.permission;
        if (uid !== account) return;
        if (permission === 'granted') {
          const client = await pushClient();
          const token = await client.getToken();
          if (uid !== account) return;
          await client.setSubscription({ token, enabled: true, storeId: state.storeId || null });
          if (uid !== account) return;
          pushToken = token;
        } else {
          actionMessage = 'O navegador não autorizou notificações. Os avisos foram ativados só no site.';
        }
      }
      connectionError = false;
      save({ ...state, enabled: true, pushToken, baseline: null });
    }
    syncWatch();
  } catch {
    actionMessage = 'Não foi possível alterar os avisos. Tente novamente.';
    render();
  } finally {
    toggle.disabled = false;
  }
}

function queueSettingsChange(action) {
  if (updateInFlight) return;
  favorite.disabled = true;
  updateInFlight = action().finally(() => {
    favorite.disabled = false;
    updateInFlight = undefined;
  });
}

toggle.addEventListener('click', () => queueSettingsChange(toggleSubscription));
favorite.addEventListener('change', () => {
  const storeId = isStoreId(favorite.value) ? favorite.value : '';
  if (!uid || storeId === (state.storeId ?? '')) return;
  const account = uid;
  queueSettingsChange(async () => {
    toggle.disabled = true;
    actionMessage = '';
    try {
      if (state.pushToken) {
        const client = await pushClient();
        await client.setSubscription({
          token: state.pushToken, enabled: true, storeId: storeId || null, previousStoreId: state.storeId || null
        });
      }
      if (uid === account) save({ ...state, storeId, unread: 0, recent: [] });
    } catch {
      actionMessage = 'Não foi possível salvar a loja favorita. Tente novamente.';
      render();
    } finally {
      toggle.disabled = false;
    }
  });
});

view.stopOfferNotificationsForSignOut = async () => {
  await updateInFlight;
  if (!uid || !state.enabled) return;
  await unsubscribe();
  save({ ...state, enabled: false, pushToken: undefined, baseline: null, unread: 0 });
  syncWatch();
};

function updateAccount() {
  const next = view.offerAccount;
  if (uid !== next) {
    stopWatching?.();
    stopWatching = undefined;
    uid = next;
    state = restore() ?? emptyState;
    actionMessage = '';
    connectionError = false;
    toast.hidden = true;
  }
  syncWatch();
}

panel.addEventListener('toggle', () => {
  if (panel.open && state.unread) save({ ...state, unread: 0 });
});
document.addEventListener('click', event => {
  if (event.isTrusted && panel.open && !panel.contains(event.target)) panel.open = false;
});
panel.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !panel.open) return;
  panel.open = false;
  panel.querySelector('summary').focus();
});

window.addEventListener('soder-offer-updates-ready', syncWatch);
window.addEventListener('soder-offer-account', updateAccount);
window.addEventListener('soder-public-stores', render);
window.addEventListener('online', syncWatch);
window.addEventListener('storage', event => {
  if (!uid || event.key !== key + ':' + uid) return;
  state = restore() ?? emptyState;
  syncWatch();
});
updateAccount();
