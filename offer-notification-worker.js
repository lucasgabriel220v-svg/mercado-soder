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
