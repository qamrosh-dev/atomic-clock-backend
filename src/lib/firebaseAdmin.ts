import * as admin from 'firebase-admin';

// Initialize Firebase Admin
if (!admin.apps.length) {
  try {
    admin.initializeApp({
      credential: admin.credential.cert({
        projectId: process.env.FIREBASE_PROJECT_ID || 'dummy-project-id',
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL || 'dummy@example.com',
        privateKey: (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
      }),
    });
  } catch (error: any) {
    console.warn('Firebase admin initialization error', error.message);
  }
}

// Ignore errors during build time if credentials are dummy
let db: admin.firestore.Firestore;
let messaging: admin.messaging.Messaging;

try {
  db = admin.firestore();
  messaging = admin.messaging();
} catch (error: any) {
  console.warn('Firebase services initialization warning:', error.message);
}

export { db, messaging };
