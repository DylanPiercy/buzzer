import { randomId } from './id';
import { timeoutReason } from './game-timeout';
import { questionTimeoutDue } from './question-clock';
import type { DisplayConnection } from './display-presence';
import {
  hasGuest,
  recentGames,
  markParticipated,
  hideGame,
  lobbyCandidates,
  forgetGame,
  type HostedGame,
} from './history';
import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInAnonymously, onAuthStateChanged, type User } from 'firebase/auth';
import {
  getDatabase,
  connectDatabaseEmulator,
  ref,
  get,
  set,
  update,
  remove,
  onValue,
  onDisconnect,
  runTransaction,
  serverTimestamp,
  type Unsubscribe,
} from 'firebase/database';
import {
  defaults,
  joiningClosedMessage,
  playerAdmission,
  initialState,
  transition,
  canBuzz,
  competitorId,
  playerNameKey,
  teamNameKey,
  answerDurationMs,
  type Game,
  type GameState,
  type Action,
  type Settings,
} from './game';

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
const db = getDatabase(app);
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
const roomRef = (id: string, path = '') => ref(db, `games/${id}${path ? '/' + path : ''}`);
const codeRef = (code: string) => ref(db, `codes/${code}`);
export const monitorConnection = (cb: (connected: boolean) => void) =>
  onValue(ref(db, '.info/connected'), (s) => cb(s.val() === true));
let timeOffset = 0;
onValue(ref(db, '.info/serverTimeOffset'), (s) => {
  timeOffset = Number(s.val()) || 0;
});
export const now = () => Date.now() + timeOffset;

export const hostedHistoryKey = 'buzzer-hosted';
function saved(): HostedGame[] {
  try {
    return JSON.parse(localStorage.getItem(hostedHistoryKey) ?? '[]');
  } catch {
    return [];
  }
}
function store(entries: HostedGame[]): boolean {
  try {
    localStorage.setItem(hostedHistoryKey, JSON.stringify(entries));
    return true;
  } catch {
    return false;
  }
}
export function hostedRooms(uid: string): HostedGame[] {
  return recentGames(saved(), uid, now());
}
export function rememberParticipation(id: string, game: Game, uid: string) {
  if (game.owner !== uid || !hasGuest(game)) return;
  const entries = saved();
  if (entries.some((r) => r.id === id && r.owner === uid && !r.participated)) {
    store(markParticipated(entries, id, uid));
  }
}
export function hideHostedRoom(id: string, uid: string) {
  if (!store(hideGame(saved(), id, uid))) throw new Error('Could not update recent games in this browser.');
}
// Safe to call from any connected client: rules independently check expiry.
// Delete only unstarted lobbies; keep started games for the existing history window.
export async function cleanupTimedOutGame(id: string, game: Game): Promise<void> {
  if (!timeoutReason(game, now())) return;
  if (game.state.phase === 'lobby') {
    await remove(roomRef(id));
    const user = await identity();
    if (game.owner === user.uid) store(forgetGame(saved(), id, user.uid));
  }
  const mapping = (await get(codeRef(game.code))).val();
  if (mapping?.gameId === id)
    await runTransaction(codeRef(game.code), (value) => (value == null || value.gameId === id ? null : undefined), {
      applyLocally: false,
    });
}
export async function refreshHostedRooms(uid: string) {
  // Also remove abandoned lobbies from recent history if another device cleaned them up.
  await Promise.all(
    saved()
      .filter((r) => r.owner === uid && r.expiresAt > now())
      .map(async (r) => {
        try {
          const game = (await get(roomRef(r.id))).val() as Game | null;
          if (game) {
            if (timeoutReason(game, now())) await cleanupTimedOutGame(r.id, game).catch(() => {});
            if (game.state.phase !== 'lobby' || !timeoutReason(game, now())) rememberParticipation(r.id, game, uid);
          }
        } catch (e) {
          // Only unreadable/deleted rooms are removed; network failures do not erase history.
          if (/permission.denied/i.test(String(e))) store(forgetGame(saved(), r.id, uid));
        }
      }),
  );
}
async function cleanExpired(uid: string) {
  const removed = new Set<string>();
  for (const r of saved()) {
    if (r.owner !== uid || r.expiresAt > now()) continue;
    try {
      await remove(roomRef(r.id));
      const existing = (await get(codeRef(r.code))).val();
      if (existing?.gameId === r.id && existing.owner === uid) {
        await runTransaction(
          codeRef(r.code),
          (value) => (value?.gameId === r.id && value.owner === uid ? null : undefined),
          { applyLocally: false },
        );
      }
      removed.add(r.id);
    } catch {
      /* retain for a later cleanup attempt */
    }
  }
  if (removed.size) store(saved().filter((r) => r.owner !== uid || !removed.has(r.id)));
}
// Explicit host navigation closes only an unstarted lobby. The server rules
// re-check its phase at commit time, so a concurrently started game is safe.
export async function closeLobby(id: string, code: string): Promise<void> {
  const user = await identity();
  const game = (await get(roomRef(id))).val() as Game | null;
  if (!game || game.owner !== user.uid || game.state.phase !== 'lobby' || game.code !== code)
    throw new Error('This lobby is no longer available to close.');
  const mapping = (await get(codeRef(code))).val();
  const changes: Record<string, null> = { ['games/' + id]: null };
  if (mapping?.gameId === id && mapping.owner === user.uid) changes['codes/' + code] = null;
  // Deletion of the room and its PIN is atomic. A reclaimed PIN is never deleted.
  await update(ref(db), changes);
  store(forgetGame(saved(), id, user.uid));
}

export async function createOrResumeGame(): Promise<{ id: string; resumed: boolean }> {
  const user = await identity();
  // Closing a browser/tab cannot reliably send a Firebase write. Returning to
  // Create game recovers that lobby rather than marooning its players/displays.
  for (const candidate of lobbyCandidates(saved(), user.uid, now())) {
    try {
      const game = (await get(roomRef(candidate.id))).val() as Game | null;
      if (game && timeoutReason(game, now())) {
        await cleanupTimedOutGame(candidate.id, game);
        continue;
      }
      if (game?.owner === user.uid && game.expiresAt > now() && game.state.phase === 'lobby') {
        return { id: candidate.id, resumed: true };
      }
    } catch (e) {
      // A deleted room is unreadable; continue. Do not create another room when
      // the network itself failed and we could not check the existing one.
      if (!/permission.denied/i.test(String(e))) throw e;
    }
  }
  return { id: await createGame(), resumed: false };
}
export async function createGame(): Promise<string> {
  const user = await identity();
  await cleanExpired(user.uid);
  for (let i = 0; i < 8; i++) {
    const id = randomId();
    const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
    const createdAt = now(),
      expiresAt = createdAt + 48 * 60 * 60 * 1000;
    const game: Game = {
      owner: user.uid,
      code,
      createdAt,
      expiresAt,
      timeoutVersion: 1,
      nameIndexVersion: 1,
      teamNameIndexVersion: 1,
      settings: { ...defaults },
      state: initialState(),
    };
    await set(roomRef(id), { ...game, activityAt: serverTimestamp(), offlineAt: serverTimestamp() });
    try {
      // Reclaim an expired room even if its owner never comes back.
      const previous = (await get(codeRef(code))).val();
      let reclaimId: string | undefined;
      if (previous?.gameId && previous.expiresAt > now()) {
        try {
          const old = (await get(roomRef(previous.gameId))).val() as Game | null;
          if (old && timeoutReason(old, now())) {
            await cleanupTimedOutGame(previous.gameId, old);
            reclaimId = previous.gameId;
          } else if (!old) reclaimId = previous.gameId;
        } catch (e) {
          if (/permission.denied/i.test(String(e))) reclaimId = previous.gameId;
          else throw e;
        }
      }
      const claim = await runTransaction(
        codeRef(code),
        (value) =>
          !value || value.expiresAt <= now() || (reclaimId && value.gameId === reclaimId)
            ? { gameId: id, owner: user.uid, expiresAt }
            : undefined,
        { applyLocally: false },
      );
      if (claim.committed) {
        store([...saved(), { id, code, expiresAt, owner: user.uid, participated: false }]);
        return id;
      }
    } catch (e) {
      await remove(roomRef(id));
      throw e;
    }
    await remove(roomRef(id));
  }
  throw new Error('Could not reserve a join code. Try again.');
}
export async function findGame(code: string): Promise<string> {
  await identity();
  if (!/^\d{6}$/.test(code)) throw new Error('Enter a six-digit game code.');
  const value = (await get(codeRef(code))).val();
  if (!value || value.expiresAt <= now()) throw new Error('Game not found or expired.');
  let game: Game | null;
  try {
    game = (await get(roomRef(value.gameId))).val() as Game | null;
  } catch (e) {
    if (/permission.denied/i.test(String(e))) throw new Error('Game not found or expired.');
    throw e;
  }
  if (!game) throw new Error('Game not found or expired.');
  if (timeoutReason(game, now())) {
    await cleanupTimedOutGame(value.gameId, game).catch(() => {});
    throw new Error('Game closed or expired.');
  }
  return value.gameId;
}
function checkPlayerAdmission(g: Game, uid: string): 'open' | 'existing' {
  if (g.expiresAt <= now() || timeoutReason(g, now())) throw new Error('This game has expired.');
  const admission = playerAdmission(g, uid);
  if (admission === 'host')
    throw new Error('You are the host. Use another browser profile or device to join as a player.');
  if (admission === 'closed') throw new Error(joiningClosedMessage(g));
  return admission;
}
// A game code may still identify a room for its display. Only player entry enforces
// admission; existing players retain their identity and can recover a connection.
export async function findPlayerGame(code: string): Promise<string> {
  const id = await findGame(code);
  const user = await identity();
  const game = (await get(roomRef(id))).val() as Game | null;
  if (!game) throw new Error('Game not found or expired.');
  checkPlayerAdmission(game, user.uid);
  return id;
}
// Pairing tickets are random, single-use and valid for five minutes.
export const pairLifetimeMs = 5 * 60 * 1000;
export interface DisplayPair {
  owner: string;
  createdAt: number;
  gameId?: string;
}
const pairRef = (token: string, path = '') => ref(db, `displayPairs/${token}${path ? '/' + path : ''}`);
export async function createDisplayPair() {
  const user = await identity(),
    token = randomId(),
    ticket = pairRef(token);
  await set(ticket, { owner: user.uid, createdAt: serverTimestamp() });
  const disconnect = onDisconnect(ticket);
  const close = async () => {
    await remove(ticket).catch(() => {});
    await disconnect.cancel().catch(() => {});
  };
  try {
    await disconnect.remove();
  } catch (e) {
    await close();
    throw e;
  }
  return { token, close };
}
export function watchDisplayPair(token: string, cb: (pair: DisplayPair | null) => void, fail: (error: Error) => void) {
  return onValue(pairRef(token), (snapshot) => cb(snapshot.val()), fail);
}
export async function pairableGames(): Promise<HostedGame[]> {
  const user = await identity();
  // Include empty lobbies, even though they are intentionally hidden from recent games.
  const entries = saved().filter((r) => r.owner === user.uid && r.expiresAt > now());
  const available = await Promise.all(
    entries.map(async (r) => {
      try {
        const g = (await get(roomRef(r.id))).val() as Game | null;
        if (g && timeoutReason(g, now())) {
          await cleanupTimedOutGame(r.id, g);
          return undefined;
        }
        return g?.owner === user.uid && g.expiresAt > now() && g.state.phase !== 'ended' ? r : undefined;
      } catch {
        return undefined;
      }
    }),
  );
  return available.filter((r): r is HostedGame => !!r).reverse();
}
export async function connectDisplay(token: string, gameId: string) {
  if (!/^[a-f0-9]{32}$/.test(token)) throw new Error('Invalid display pairing link.');
  const user = await identity();
  const g = (await get(roomRef(gameId))).val() as Game | null;
  if (!g || g.owner !== user.uid || g.expiresAt <= now() || timeoutReason(g, now()) || g.state.phase === 'ended') {
    throw new Error('Only the host of an active game can pair a display.');
  }
  try {
    await set(pairRef(token, 'gameId'), gameId);
  } catch (e) {
    if (/permission.denied/i.test(String(e)))
      throw new Error('This pairing code has expired or has already been used. Generate a new QR code on the TV.');
    throw e;
  }
}
export function watchGame(id: string, cb: (game: Game | null) => void, fail: (error: Error) => void) {
  return onValue(roomRef(id), (s) => cb(s.val()), fail);
}
export async function join(id: string, name: string, teamId?: string) {
  const user = await identity();
  const game = (await get(roomRef(id))).val() as Game | null;
  if (!game) throw new Error('Game not found.');
  if (checkPlayerAdmission(game, user.uid) === 'existing') return;
  name = name.trim();
  const nameKey = playerNameKey(name);
  if (game.nameIndexVersion !== 1)
    throw new Error(
      'This game was created before unique player names were introduced. Ask the host to create a new game.',
    );
  if (game.playerNames?.[nameKey]) throw new Error('That name is already in use. Please choose another.');
  try {
    // Both records are committed together; Firebase rules prevent concurrent duplicate claims.
    await update(roomRef(id), {
      [`players/${user.uid}`]: { name, nameKey, joinedAt: now(), ...(teamId ? { teamId } : {}) },
      [`playerNames/${nameKey}`]: user.uid,
      activityAt: serverTimestamp(),
    });
  } catch (error) {
    // A concurrent join may have won after our initial read.
    if (/permission.denied/i.test(String(error))) {
      const current = (await get(roomRef(id))).val() as Game | null;
      if (current && checkPlayerAdmission(current, user.uid) === 'existing') return;
      if (current?.playerNames?.[nameKey]) throw new Error('That name is already in use. Please choose another.');
    }
    throw error;
  }
}
export async function changePlayerName(id: string, name: string) {
  const user = await identity();
  name = name.trim();
  const nameKey = playerNameKey(name);
  const game = (await get(roomRef(id))).val() as Game | null;
  const player = game?.players?.[user.uid];
  if (!game || !player) throw new Error('You are no longer in this game.');
  if (game.state.phase !== 'lobby') throw new Error('Names can only be changed before the game starts.');
  if (game.nameIndexVersion !== 1 || !player.nameKey)
    throw new Error('Name changes are not supported for this older game.');
  const owner = game.playerNames?.[nameKey];
  if (owner && owner !== user.uid) throw new Error('That name is already in use. Please choose another.');
  if (player.name === name) return;
  const changes: Record<string, string | null | ReturnType<typeof serverTimestamp>> = {
    activityAt: serverTimestamp(),
    [`players/${user.uid}/name`]: name,
    [`players/${user.uid}/nameKey`]: nameKey,
  };
  if (player.nameKey !== nameKey) {
    changes[`playerNames/${player.nameKey}`] = null;
    changes[`playerNames/${nameKey}`] = user.uid;
  }
  try {
    // Release the old name and claim the new one in the same atomic operation.
    await update(roomRef(id), changes);
  } catch (error) {
    if (/permission.denied/i.test(String(error))) {
      const current = (await get(roomRef(id))).val() as Game | null;
      if (current?.playerNames?.[nameKey] && current.playerNames[nameKey] !== user.uid)
        throw new Error('That name is already in use. Please choose another.');
    }
    throw error;
  }
}
export async function changePlayerTeam(id: string, teamId: string) {
  const user = await identity();
  const game = (await get(roomRef(id))).val() as Game | null;
  const player = game?.players?.[user.uid];
  if (!game || !player || game.owner === user.uid) throw new Error('You are no longer in this game.');
  if (game.state.phase !== 'lobby') throw new Error('Teams can only be changed before the game starts.');
  if (game.settings.mode !== 'teams' || !teamId || !game.teams?.[teamId]) throw new Error('Choose an existing team.');
  if (player.teamId === teamId) return;
  await update(roomRef(id), { [`players/${user.uid}/teamId`]: teamId, activityAt: serverTimestamp() });
}
const presenceSessions = new Map<string, symbol>();
export function presence(id: string, uid: string): () => void {
  const key = `presence/${uid}/${randomId()}`,
    connection = roomRef(id, key),
    room = roomRef(id);
  const disconnect = onDisconnect(room);
  const offline = () => ({ [key]: null, offlineAt: serverTimestamp() });
  const session = Symbol();
  presenceSessions.set(id, session);
  let stopped = false,
    registered = false,
    epoch = 0,
    transportUp = false;
  async function leaveAndCancel() {
    await update(room, offline());
    await onDisconnect(connection).cancel();
    if (!presenceSessions.has(id)) await onDisconnect(roomRef(id, 'offlineAt')).cancel();
  }
  const unsubscribe = monitorConnection(async (online) => {
    const current = ++epoch;
    transportUp = online;
    if (!online || stopped) return;
    try {
      // Register the atomic disconnect before writing the online marker.
      await disconnect.update(offline());
      if (stopped || current !== epoch) {
        if (stopped && transportUp) await leaveAndCancel().catch(() => {});
        return;
      }
      registered = true;
      await set(connection, true);
    } catch {
      /* room may have closed or membership may have been removed */
    }
  });
  return () => {
    stopped = true;
    epoch++;
    unsubscribe();
    if (presenceSessions.get(id) === session) presenceSessions.delete(id);
    if (registered && transportUp) {
      // Keep the onDisconnect fallback until the explicit leave is acknowledged.
      void leaveAndCancel().catch(() => {});
    }
  };
}
// Each read-only display gets its own game-scoped connection, even if tabs share an auth UID.
export function trackDisplay(id: string, uid: string, onRemoved: () => void, onError: () => void) {
  const displayId = randomId(),
    record = roomRef(id, `displays/${displayId}`),
    onlineRef = roomRef(id, `displays/${displayId}/online`);
  let stopped = false,
    connectionEpoch = 0;
  const stopListening = onValue(
    record,
    (snapshot) => {
      if (!stopped && snapshot.child('removed').val() === true) onRemoved();
    },
    () => {
      if (!stopped) onError();
    },
  );
  const stopConnection = monitorConnection(async (connected) => {
    const epoch = ++connectionEpoch;
    const current = () => !stopped && epoch === connectionEpoch;
    if (!connected || stopped) return;
    try {
      const existing = await get(record);
      if (!current()) return;
      const value = existing.val() as DisplayConnection | null;
      if (value?.removed) {
        onRemoved();
        return;
      }
      if (!value) await set(record, { owner: uid, joinedAt: serverTimestamp() });
      if (!current()) return;
      // A disconnect clears only the online marker, not the display identity or removal flag.
      await onDisconnect(onlineRef).remove();
      if (current()) await set(onlineRef, true);
    } catch {
      if (current()) onError();
    }
  });
  return {
    id: displayId,
    close: () => {
      if (stopped) return;
      stopped = true;
      connectionEpoch++;
      stopListening();
      stopConnection();
      void remove(onlineRef).catch(() => {});
    },
  };
}
export async function removeDisplay(id: string, displayId: string) {
  if (!/^[a-f0-9]{32}$/.test(displayId)) throw new Error('Invalid display.');
  await set(roomRef(id, `displays/${displayId}/removed`), true);
}
export async function saveSettings(id: string, settings: Partial<Settings>) {
  await update(roomRef(id), {
    ...Object.fromEntries(Object.entries(settings).map(([k, v]) => ['settings/' + k, v])),
    activityAt: serverTimestamp(),
  });
}
export async function addTeam(id: string, name: string, teamId?: string) {
  name = name.trim();
  const nameKey = teamNameKey(name);
  const game = (await get(roomRef(id))).val() as Game | null;
  if (!game) throw new Error('Game not found.');
  if (game.state.phase !== 'lobby') throw new Error('Teams can only be changed before the game starts.');
  if (game.teamNameIndexVersion !== 1)
    throw new Error(
      'This game was created before unique team names were introduced. Create a new game to manage teams.',
    );
  const previous = teamId ? game.teams?.[teamId] : undefined;
  if (teamId && !previous?.nameKey) throw new Error('This team no longer exists.');
  const tid = teamId ?? randomId();
  const owner = game.teamNames?.[nameKey];
  if (owner && owner !== tid) throw new Error('That team name is already in use. Please choose another.');
  if (previous?.name === name) return;
  const changes: Record<
    string,
    string | { name: string; nameKey: string } | null | ReturnType<typeof serverTimestamp>
  > = {
    activityAt: serverTimestamp(),
    [`teams/${tid}`]: { name, nameKey },
  };
  if (previous?.nameKey !== nameKey) {
    if (previous?.nameKey) changes[`teamNames/${previous.nameKey}`] = null;
    changes[`teamNames/${nameKey}`] = tid;
  }
  try {
    // A team and its unique name are created or renamed in one atomic operation.
    await update(roomRef(id), changes);
  } catch (error) {
    if (/permission.denied/i.test(String(error))) {
      const current = (await get(roomRef(id))).val() as Game | null;
      if (current?.teamNames?.[nameKey] && current.teamNames[nameKey] !== tid)
        throw new Error('That team name is already in use. Please choose another.');
    }
    throw error;
  }
}
export async function removeTeam(id: string, teamId: string) {
  const game = (await get(roomRef(id))).val() as Game | null;
  const team = game?.teams?.[teamId];
  if (!game || !team) return;
  if (game.teamNameIndexVersion !== 1 || !team.nameKey)
    throw new Error(
      'This game was created before unique team names were introduced. Create a new game to manage teams.',
    );
  if (game.state.phase !== 'lobby') throw new Error('Teams can only be changed before the game starts.');
  await update(roomRef(id), {
    [`teams/${teamId}`]: null,
    [`teamNames/${team.nameKey}`]: null,
    activityAt: serverTimestamp(),
  });
}
export async function removePlayer(id: string, uid: string) {
  const player = (await get(roomRef(id, `players/${uid}`))).val() as { nameKey?: string } | null;
  if (!player) return;
  await update(roomRef(id), {
    [`players/${uid}`]: null,
    [`presence/${uid}`]: null,
    offlineAt: serverTimestamp(),
    activityAt: serverTimestamp(),
    ...(player.nameKey ? { [`playerNames/${player.nameKey}`]: null } : {}),
  });
}
export async function movePlayer(
  id: string,
  uid: string,
  _player: { name: string; joinedAt: number },
  teamId: string,
) {
  await update(roomRef(id), { [`players/${uid}/teamId`]: teamId, activityAt: serverTimestamp() });
}
export async function buzz(id: string, game: Game, uid: string, retrySettingsChange = true): Promise<boolean> {
  const player = game.players?.[uid];
  if (!canBuzz(game.state, uid, player, game.settings, now())) return false;
  const duration = answerDurationMs(game.settings);
  const value = {
    playerId: uid,
    competitorId: competitorId(uid, player!, game.settings)!,
    generation: game.state.generation,
    acceptedAt: serverTimestamp(),
    ...(duration ? { answerStartedAt: serverTimestamp(), answerDurationMs: duration } : {}),
  };
  try {
    const result = await runTransaction(
      roomRef(id, 'state/buzz'),
      (current) => (current == null ? value : undefined),
      { applyLocally: false },
    );
    return result.committed;
  } catch (e) {
    if (
      String(e).toLowerCase().includes('permission_denied') ||
      String(e).toLowerCase().includes('permission denied')
    ) {
      if (retrySettingsChange) {
        const latest = (await get(roomRef(id))).val() as Game | null;
        if (
          latest &&
          latest.state.generation === game.state.generation &&
          answerDurationMs(latest.settings) !== duration
        )
          return buzz(id, latest, uid, false);
      }
      return false;
    }
    throw e;
  }
}
export async function hostAction(id: string, game: Game, action: Action) {
  let failure: unknown;
  const result = await runTransaction(
    roomRef(id, 'state'),
    (current: GameState | null) => {
      if (!current) return undefined;
      // A retry may only operate on the exact state the host saw.
      if (current.generation !== game.state.generation || current.buzz?.playerId !== game.state.buzz?.playerId)
        return undefined;
      const time = now();
      try {
        // Once the open window has expired, settle it before a late manual action.
        const next = transition(current, questionTimeoutDue(current, time) ? 'question-timeout' : action, game, time);
        // Opening timestamps are set by Firebase at commit, not by the host device.
        return {
          ...next,
          activityAt: serverTimestamp(),
          ...(next.questionClock?.openedAt !== undefined
            ? { questionClock: { ...next.questionClock, openedAt: serverTimestamp() } }
            : {}),
        };
      } catch (e) {
        failure = e;
        return undefined;
      }
    },
    { applyLocally: false },
  );
  if (failure) throw failure;
  if (!result.committed) throw new Error('The game changed. Review the current state and try again.');
}
