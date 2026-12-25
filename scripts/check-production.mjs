import { loadEnv } from 'vite';
const env = loadEnv('production', process.cwd(), 'VITE_');
const keys = ['VITE_FIREBASE_API_KEY','VITE_FIREBASE_AUTH_DOMAIN','VITE_FIREBASE_DATABASE_URL','VITE_FIREBASE_PROJECT_ID','VITE_FIREBASE_APP_ID'];
if (env.VITE_USE_EMULATORS !== 'false' || keys.some(key => !env[key])) {
  console.error('Deployment blocked: configure .env.production.local with VITE_USE_EMULATORS=false and the Firebase Web SDK values.');
  process.exit(1);
}
