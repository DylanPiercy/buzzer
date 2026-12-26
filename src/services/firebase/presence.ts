import { randomId } from '../../id';
import { roomRef, monitorConnection } from './client';
import { onDisconnect, serverTimestamp, update, set } from 'firebase/database';

/** Player and host presence, with disconnect handling. */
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
