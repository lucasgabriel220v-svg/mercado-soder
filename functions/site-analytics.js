import { createHash } from 'node:crypto';
import { FieldPath, FieldValue, getFirestore } from 'firebase-admin/firestore';
import { defineString } from 'firebase-functions/params';
import { HttpsError, onCall } from 'firebase-functions/v2/https';

const ownerUid = defineString('SODER_OWNER_UID', { default: '' });
const region = 'us-central1';
const origins = ['https://lucasgabriel220v-svg.github.io'];
const counters = ['visits', 'visitors', 'shares', 'product', 'site', 'qr'];
const sources = new Set(['product', 'site', 'qr']);
const dateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit'
});

function hash(value) {
  return createHash('sha256').update(value).digest('hex').slice(0, 40);
}

export function analyticsDate(date = new Date()) {
  const parts = Object.fromEntries(dateFormatter.formatToParts(date).map(({ type, value }) => [type, value]));
  const month = parts.year + '-' + parts.month;
  return { month, day: month + '-' + parts.day };
}

function zeroed(data) {
  return Object.fromEntries(counters.map(key => [key, Math.max(0, Number(data?.[key]) || 0)]));
}

function subtract(data, initial) {
  const start = zeroed(initial);
  const values = zeroed(data);
  return Object.fromEntries(counters.map(key => [key, Math.max(0, values[key] - start[key])]));
}

export function previousMonths(month) {
  const end = new Date(month + '-01T12:00:00Z');
  return Array.from({ length: 12 }, (_, index) =>
    new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - index, 1)).toISOString().slice(0, 7));
}

async function requireEditor(request, database) {
  const { uid, token } = request.auth ?? {};
  if (!uid || token?.firebase?.sign_in_provider !== 'google.com' || token.email_verified !== true) {
    throw new HttpsError('unauthenticated', 'Entre com Google para ver as métricas.');
  }
  const email = token.email?.trim().toLowerCase();
  const ownership = await database.doc('site/ownership').get();
  if (ownership.exists ? email === ownership.data().email : uid === ownerUid.value()) return;
  if (!email || email.includes('/') || (await database.doc('editors/' + email).get()).data()?.active !== true) {
    throw new HttpsError('permission-denied', 'Apenas editores podem ver as métricas.');
  }
}

export const recordStorefrontMetric = onCall({ region, cors: origins, maxInstances: 2 }, async request => {
  const { browser, event, source } = request.data ?? {};
  if (typeof browser !== 'string' || !/^[a-f0-9-]{36}$/i.test(browser)
    || (event !== 'visit' && !(event === 'share' && sources.has(source)))) {
    throw new HttpsError('invalid-argument', 'Evento inválido.');
  }

  const now = new Date();
  const { month, day } = analyticsDate(now);
  const database = getFirestore();
  const monthDoc = database.doc('storefrontAnalytics/' + month);
  const dailyDoc = monthDoc.collection('days').doc(day);
  const browserKey = hash(month + ':' + browser);
  const bucketSize = event === 'visit' ? 30 * 60 * 1000 : 1500;
  const bucket = Math.floor(+now / bucketSize);
  const eventDoc = monthDoc.collection('events').doc(hash([browserKey, event, source, bucket].join(':')));
  const seen = monthDoc.collection('visitors').doc(browserKey);

  await database.runTransaction(async transaction => {
    const prior = await transaction.get(eventDoc);
    if (prior.exists) return;
    const visitor = event === 'visit' ? await transaction.get(seen) : null;
    const expireAt = new Date(+now + 65 * 86400 * 1000);
    transaction.create(eventDoc, { expiresAt: expireAt });
    const increment = event === 'visit'
      ? { visits: FieldValue.increment(1) }
      : { shares: FieldValue.increment(1), [source]: FieldValue.increment(1) };
    const firstVisit = visitor && !visitor.exists;
    if (firstVisit) transaction.create(seen, { expiresAt: expireAt });
    transaction.set(dailyDoc, increment, { merge: true });
    transaction.set(monthDoc, firstVisit ? { ...increment, visitors: FieldValue.increment(1) } : increment, { merge: true });
  });
  return { received: true };
});

export const readStorefrontAnalytics = onCall({ region, cors: origins }, async request => {
  const database = getFirestore();
  await requireEditor(request, database);
  const { month } = analyticsDate();
  const keys = previousMonths(month);
  const collection = database.collection('storefrontAnalytics');
  const [months, days] = await Promise.all([
    database.getAll(...keys.map(key => collection.doc(key))),
    collection.doc(month).collection('days').orderBy(FieldPath.documentId()).get()
  ]);
  const current = months[0].data();
  return {
    month,
    current: subtract(current, current?.displayBaseline),
    resetAt: current?.resetAt?.toDate().toISOString() ?? null,
    history: months.map((snapshot, index) => ({ month: keys[index], ...zeroed(snapshot.data()) })),
    days: days.docs.map(snapshot => ({ day: snapshot.id, ...zeroed(snapshot.data()) }))
  };
});

export const resetStorefrontAnalytics = onCall({ region, cors: origins }, async request => {
  const database = getFirestore();
  await requireEditor(request, database);
  const { month } = analyticsDate();
  const ref = database.doc('storefrontAnalytics/' + month);
  await database.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref);
    transaction.set(ref, { displayBaseline: zeroed(snapshot.data()), resetAt: FieldValue.serverTimestamp() }, { merge: true });
  });
  return { reset: true };
});
