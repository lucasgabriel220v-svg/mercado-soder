import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { isStoreId, newOffers, offerMessage, offerSnapshot } from './offer-changes.mjs';

initializeApp();
const firestore = getFirestore();
const messaging = getMessaging();
const topicFor = storeId => 'mercado-soder-web-offers-v1' + (storeId ? '-' + storeId : '');
const site = 'https://lucasgabriel220v-svg.github.io/mercado-soder/';

export const setOfferNotifications = onCall({ region: 'us-central1' }, async request => {
  if (request.auth?.token.firebase?.sign_in_provider !== 'google.com' || request.auth.token.email_verified !== true) {
    throw new HttpsError('unauthenticated', 'Entre com sua conta Google.');
  }
  const { token, enabled, storeId = null, previousStoreId } = request.data ?? {};
  if (typeof token !== 'string' || !/^[A-Za-z0-9:_-]{20,4096}$/.test(token) || typeof enabled !== 'boolean'
    || (storeId !== null && !isStoreId(storeId))
    || (previousStoreId !== undefined && previousStoreId !== null && !isStoreId(previousStoreId))) {
    throw new HttpsError('invalid-argument', 'Inscrição de notificações inválida.');
  }
  const topic = topicFor(storeId);
  const result = enabled ? await messaging.subscribeToTopic(token, topic) : await messaging.unsubscribeFromTopic(token, topic);
  checkSubscription(result, enabled);
  if (enabled && previousStoreId !== undefined && previousStoreId !== storeId) {
    try {
      checkSubscription(await messaging.unsubscribeFromTopic(token, topicFor(previousStoreId)), false);
    } catch (error) {
      await messaging.unsubscribeFromTopic(token, topic).catch(() => {});
      throw error;
    }
  }
  return { enabled };
});

function checkSubscription(result, subscribing) {
  if (result.failureCount && (subscribing || result.errors[0]?.error.code !== 'messaging/registration-token-not-registered')) {
    throw new HttpsError('failed-precondition', 'Não foi possível atualizar a inscrição.');
  }
}

function parseStorefront(snapshot) {
  const content = snapshot?.data()?.content;
  return typeof content === 'string' ? JSON.parse(content) : undefined;
}

export const sendNewOfferNotifications = onDocumentWritten({
  document: 'site/storefront', region: 'us-central1', retry: true
}, async event => {
  const after = event.data?.after;
  if (!after?.exists) return;
  const revision = after.data().revision;
  if (!Number.isSafeInteger(revision) || revision < 1) return;
  const before = parseStorefront(event.data.before);
  const offers = newOffers(offerSnapshot(before), offerSnapshot(parseStorefront(after)));
  if (!offers.length) return;

  const groups = new Map();
  for (const offer of offers) {
    const group = groups.get(offer.storeId) ?? [];
    group.push(offer);
    groups.set(offer.storeId, group);
  }
  await Promise.all([sendOffers(revision, null, offers),
    ...[...groups].map(([storeId, group]) => sendOffers(revision, storeId, group))]);
});

async function sendOffers(revision, storeId, offers) {
  const sent = firestore.doc('offerNotificationDispatch/' + revision + (storeId ? '-' + storeId : ''));
  const claimed = await firestore.runTransaction(async transaction => {
    const snapshot = await transaction.get(sent);
    if (snapshot.exists) return false;
    transaction.create(sent, { createdAt: FieldValue.serverTimestamp() });
    return true;
  });
  if (!claimed) return;

  const link = new URL(site);
  if (offers.length === 1) {
    link.searchParams.set('loja', offers[0].storeId);
    link.searchParams.set('oferta', offers[0].offerId);
  } else if (storeId) link.searchParams.set('loja', storeId);
  try {
    await messaging.send({
      topic: topicFor(storeId),
      webpush: {
        headers: { TTL: '21600' },
        notification: {
          title: 'Ofertas do Mercado Soder',
          body: offerMessage(offers),
          tag: 'soder-offers-' + revision
        },
        fcmOptions: { link: link.href }
      }
    });
  } catch (error) {
    await sent.delete();
    throw error;
  }
}

export { recordStorefrontMetric, readStorefrontAnalytics, resetStorefrontAnalytics } from './site-analytics.js';
export { draftStorefrontPromotions } from './openai-promotions.js';
