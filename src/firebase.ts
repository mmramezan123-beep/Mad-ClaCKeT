import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

function createResilientFirestore(): Firestore {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch (err) {
    // Fallback gracefully in restricted iframes or private mode without IndexedDB
    console.warn('Firestore persistent cache unavailable, falling back to default cache:', err);
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = createResilientFirestore();
export const auth = getAuth(app);

export const GOOGLE_TASKS_SCOPES = [
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/tasks.readonly',
] as const;

export const googleProvider = new GoogleAuthProvider();
for (const scope of GOOGLE_TASKS_SCOPES) {
  googleProvider.addScope(scope);
}
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Strictly in-memory OAuth access token cache (never persisted to localStorage/sessionStorage)
let cachedGoogleAccessToken: string | null = null;
let isPopupSigningIn = false;

export function getGoogleAccessToken(): string | null {
  return cachedGoogleAccessToken;
}

export function setGoogleAccessToken(token: string | null): void {
  cachedGoogleAccessToken = token;
}

export function clearGoogleAccessToken(): void {
  cachedGoogleAccessToken = null;
}

export function isGooglePopupInFlight(): boolean {
  return isPopupSigningIn;
}

export async function signInWithGoogleAndCaptureToken(): Promise<{
  user: User;
  accessToken: string | null;
}> {
  isPopupSigningIn = true;
  try {
    const result = await signInWithPopup(auth, googleProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const token = credential?.accessToken ?? null;
    cachedGoogleAccessToken = token;
    return { user: result.user, accessToken: token };
  } finally {
    isPopupSigningIn = false;
  }
}

export async function reconnectGoogleTasks(): Promise<string> {
  isPopupSigningIn = true;
  try {
    const reconnectProvider = new GoogleAuthProvider();
    for (const scope of GOOGLE_TASKS_SCOPES) {
      reconnectProvider.addScope(scope);
    }
    if (auth.currentUser?.email) {
      reconnectProvider.setCustomParameters({
        login_hint: auth.currentUser.email,
        prompt: 'select_account',
      });
    } else {
      reconnectProvider.setCustomParameters({ prompt: 'select_account' });
    }
    const result = await signInWithPopup(auth, reconnectProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('توکن دسترسی Google Tasks دریافت نشد.');
    }
    cachedGoogleAccessToken = credential.accessToken;
    return credential.accessToken;
  } finally {
    isPopupSigningIn = false;
  }
}

export const PROJECT_ID = 'clacket_main';
export const BOOTSTRAPPED_ADMIN_EMAIL = 'm.m.ramezan123@gmail.com';

export async function getAuthHeaders(): Promise<Record<string, string>> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) {
    return { 'Content-Type': 'application/json' };
  }
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration (client is offline).');
      return false;
    }
    // Permission denied on /test/connection still proves server connectivity
    return true;
  }
}
