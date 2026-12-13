import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { newOffers, offerMessage, offerSnapshot } from './offer-changes.mjs';

initializeApp();
const firestore = getFirestore();
const messaging = getMessaging();
const topic = 'mercado-soder-web-offers-v1';
const site = 'https://lucasgabriel220v-svg.github.io/mercado-soder/';

export const setOfferNotifications = onCall({ region: 'us-central1' }, async request => {
  if (request.auth?.token.firebase?.sign_in_provider !== 'google.com' || request.auth.token.email_verified !== true) {
    throw new HttpsError('unauthenticated', 'Entre com sua conta Google.');
  }
  const { token, enabled } = request.data ?? {};
  if (typeof token !== 'string' || !/^[A-Za-z0-9:_-]{20,4096}$/.test(token) || typeof enabled !== 'boolean') {
    throw new HttpsError('invalid-argument', 'Inscrição de notificações inválida.');
  }
  const result = enabled ? await messaging.subscribeToTopic(token, topic) : await messaging.unsubscribeFromTopic(token, topic);
  if (result.failureCount && (enabled || result.errors[0]?.error.code !== 'messaging/registration-token-not-registered')) {
    throw new HttpsError('failed-precondition', 'Não foi possível atualizar a inscrição.');
  }
  return { enabled };
});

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

  const sent = firestore.doc('offerNotificationDispatch/' + revision);
  const claimed = await firestore.runTransaction(async transaction => {
    const snapshot = await transaction.get(sent);
    if (snapshot.exists) return false;
    transaction.create(sent, { createdAt: FieldValue.serverTimestamp() });
    return true;
  });
  if (!claimed) return;

  try {
    await messaging.send({
      topic,
      webpush: {
        headers: { TTL: '21600' },
        notification: {
          title: 'Ofertas do Mercado Soder',
          body: offerMessage(offers),
          tag: 'soder-offers-' + revision
        },
        fcmOptions: { link: site }
      }
    });
  } catch (error) {
    await sent.delete();
    throw error;
  }
});
