// src/lib/firebase.ts
import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { getFirestore, initializeFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
  measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID,
};

const app = !getApps().length ? initializeApp(firebaseConfig) : getApp();

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const auth = getAuth(app);
type TransportSettings = Parameters<typeof initializeFirestore>[1] & {
  experimentalAutoDetectLongPolling?: boolean;
  useFetchStreams?: boolean;
};
// Fix for Vercel + Firestore WebChannel offline bug — auto-detect long-polling
let db: ReturnType<typeof getFirestore>;
try {
  const settings: TransportSettings = {
    experimentalAutoDetectLongPolling: true,
    useFetchStreams: false,
  };
  db = initializeFirestore(app, settings);
} catch {
  try {
    const settings: TransportSettings = {
      experimentalForceLongPolling: true,
      useFetchStreams: false,
    };
    db = initializeFirestore(app, settings);
  } catch {
    db = getFirestore(app);
  }
}
export { db };
export const storage = getStorage(app);
