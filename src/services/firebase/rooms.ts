import {
  type HostedGame,
  recentGames,
  hasGuest,
  markParticipated,
  hideGame,
  forgetGame,
  lobbyCandidates,
} from '../../history';
import { now, roomRef, identity, codeRef, db } from './client';
import { type Game, defaults, initialState, playerAdmission, joiningClosedMessage } from '../../game';
import { timeoutReason } from '../../game-timeout';
import { remove, get, runTransaction, update, ref, set, serverTimestamp, onValue } from 'firebase/database';
import { randomId } from '../../id';

/** Room creation, PIN reservation, expiry, subscriptions and hosted-game history. */
export const hostedHistoryKey = 'buzzer-hosted';

export function saved(): HostedGame[] {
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

export function checkPlayerAdmission(g: Game, uid: string): 'open' | 'existing' {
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

export function watchGame(id: string, cb: (game: Game | null) => void, fail: (error: Error) => void) {
  return onValue(roomRef(id), (s) => cb(s.val()), fail);
}
