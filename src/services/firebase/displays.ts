import { ref, set, serverTimestamp, onDisconnect, remove, onValue, get } from 'firebase/database';
import { db, identity, now, roomRef, monitorConnection } from './client';
import { randomId } from '../../id';
import { type DisplayPair } from '../../models/display-pair';
import { type HostedGame } from '../../history';
import { saved, cleanupTimedOutGame } from './rooms';
import { type Game } from '../../game';
import { timeoutReason } from '../../game-timeout';
import { type DisplayConnection } from '../../display-presence';

/** Pairing tickets and independent display connections. */
// Pairing tickets are random, single-use and valid for five minutes.
export const pairLifetimeMs = 5 * 60 * 1000;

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
