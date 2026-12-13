self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const storefront = self.registration.scope;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find(window => window.url === storefront || window.url.startsWith(storefront + '?'));
    if (existing) await existing.focus();
    else await self.clients.openWindow(storefront);
  })());
});

// Keep the click handler above Firebase so the notification opens the storefront.
importScripts(
  'https://www.gstatic.com/firebasejs/13.5.0/firebase-app-compat.js',
  'https://www.gstatic.com/firebasejs/13.5.0/firebase-messaging-compat.js'
);
firebase.initializeApp({
  apiKey: 'AIzaSyCbJmUTWTTEurzWSopTu0Z67pUHfWHvBQI',
  authDomain: 'mercado-soder.firebaseapp.com',
  projectId: 'mercado-soder',
  messagingSenderId: '658089294447',
  appId: '1:658089294447:web:eb03efbbd6b9f0cff86b9a'
});
firebase.messaging();
