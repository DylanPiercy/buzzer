import type { Game } from './game';

export interface HostedGame {
  id: string;
  code: string;
  expiresAt: number;
  owner: string;
  participated?: boolean;
  hidden?: boolean;
}

export function hasGuest(game: Game): boolean {
  return Object.keys(game.players ?? {}).some((uid) => uid !== game.owner) || game.state.question > 0;
}

export function recentGames(entries: HostedGame[], owner: string, now: number): HostedGame[] {
  return entries.filter((r) => r.owner === owner && r.expiresAt > now && r.participated && !r.hidden).reverse();
}

// Missing flags are intentional for games saved by older versions.
export function pendingGames(entries: HostedGame[], owner: string, now: number): HostedGame[] {
  return entries.filter((r) => r.owner === owner && r.expiresAt > now && !r.participated && !r.hidden);
}

export function markParticipated(entries: HostedGame[], id: string, owner: string): HostedGame[] {
  return entries.map((r) => (r.id === id && r.owner === owner && !r.participated ? { ...r, participated: true } : r));
}

// Keep the underlying room registration for expiry cleanup. The game itself is not deleted.
export function hideGame(entries: HostedGame[], id: string, owner: string): HostedGame[] {
  return entries.map((r) => (r.id === id && r.owner === owner ? { ...r, hidden: true } : r));
}

// Include hidden and unused entries: a browser closed without leaving may still own a lobby.
export function lobbyCandidates(entries: HostedGame[], owner: string, now: number): HostedGame[] {
  return entries.filter((r) => r.owner === owner && r.expiresAt > now).reverse();
}

export function forgetGame(entries: HostedGame[], id: string, owner: string): HostedGame[] {
  return entries.filter((r) => r.id !== id || r.owner !== owner);
}
