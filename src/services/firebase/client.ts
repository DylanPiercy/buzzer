import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, type User, onAuthStateChanged, signInAnonymously } from 'firebase/auth';
import { getDatabase, connectDatabaseEmulator, type Unsubscribe, ref, onValue } from 'firebase/database';

/** Firebase initialisation, anonymous authentication, shared references and server clock. */
const env = import.meta.env;

const emulated = env.VITE_USE_EMULATORS !== 'false';

const config = emulated
  ? {
      apiKey: 'demo-buzzer-key',
      authDomain: 'demo-buzzer.firebaseapp.com',
      projectId: 'demo-buzzer',
      databaseURL: 'https://demo-buzzer-default-rtdb.firebaseio.com',
      appId: 'demo-buzzer',
    }
  : {
      apiKey: env.VITE_FIREBASE_API_KEY,
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: env.VITE_FIREBASE_PROJECT_ID,
      databaseURL: env.VITE_FIREBASE_DATABASE_URL,
      appId: env.VITE_FIREBASE_APP_ID,
    };

if (!emulated && Object.values(config).some((v) => !v))
  throw new Error('Firebase production configuration is incomplete. See README.md.');

const app = initializeApp(config);

const auth = getAuth(app);

export const db = getDatabase(app);

if (emulated) {
  const host = env.VITE_EMULATOR_HOST || window.location.hostname;
  connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
  connectDatabaseEmulator(db, host, 9000);
}

let userPromise: Promise<User> | undefined;

export const identity = (): Promise<User> =>
  (userPromise ??= new Promise((resolve, reject) => {
    let unsubscribe: Unsubscribe = () => {};
    unsubscribe = onAuthStateChanged(
      auth,
      async (user) => {
        unsubscribe();
        try {
          resolve(user ?? (await signInAnonymously(auth)).user);
        } catch (e) {
          userPromise = undefined;
          reject(e);
        }
      },
      reject,
    );
  }));

export const roomRef = (id: string, path = '') => ref(db, `games/${id}${path ? '/' + path : ''}`);

export const codeRef = (code: string) => ref(db, `codes/${code}`);

export const monitorConnection = (cb: (connected: boolean) => void) =>
  onValue(ref(db, '.info/connected'), (s) => cb(s.val() === true));

let timeOffset = 0;

onValue(ref(db, '.info/serverTimeOffset'), (s) => {
  timeOffset = Number(s.val()) || 0;
});

export const now = () => Date.now() + timeOffset;
