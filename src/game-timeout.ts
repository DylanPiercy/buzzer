import { transition, type Game } from './game';
import { questionTimeoutDue } from './question-clock';

export const inactivityMs = 30 * 60 * 1000;
export const offlineMs = 5 * 60 * 1000;
export type TimeoutReason = 'inactive' | 'offline';

// Keep the matching deadline predicates in database.rules.json in sync.
// Connection registration and displays are deliberately not gameplay activity.
// Existing rooms without timeoutVersion keep their original 48-hour lifetime.
export function timeoutReason(game: Game, now: number): TimeoutReason | undefined {
  if (game.timeoutVersion !== 1) return undefined;
  const lastActivity = Math.max(
    game.createdAt,
    game.activityAt ?? 0,
    game.state.activityAt ?? 0,
    game.state.buzz?.acceptedAt ?? 0,
  );
  if (now - lastActivity >= inactivityMs) return 'inactive';
  const present = Object.values(game.presence ?? {}).some((connections) => Object.keys(connections).length > 0);
  if (!present && now - Math.max(game.createdAt, game.offlineAt ?? 0) >= offlineMs) return 'offline';
  return undefined;
}

export function timeoutMessage(reason: TimeoutReason): string {
  return reason === 'inactive'
    ? 'Game closed after 30 minutes without activity.'
    : 'Game closed after the host and all players were offline for 5 minutes.';
}

// A logically expired active game is immutable. Compute the same final results
// as End game without writing or allowing a later reconnect to revive the room.
export function finalTimeoutResults(game: Game, now: number): Game {
  if (game.state.phase === 'lobby' || game.state.phase === 'ended') return game;
  // Final timing cannot grow each time someone looks at an already expired game.
  const lastActivity = Math.max(
    game.createdAt,
    game.activityAt ?? 0,
    game.state.activityAt ?? 0,
    game.state.buzz?.acceptedAt ?? 0,
  );
  const present = Object.values(game.presence ?? {}).some((c) => Object.keys(c).length > 0);
  const offlineDeadline = present ? Infinity : Math.max(game.createdAt, game.offlineAt ?? 0) + offlineMs;
  const deadline = game.timeoutVersion === 1 ? Math.min(lastActivity + inactivityMs, offlineDeadline, now) : now;
  const state = questionTimeoutDue(game.state, deadline)
    ? transition(game.state, 'question-timeout', game, deadline)
    : game.state;
  return { ...game, state: transition(state, 'end', game, deadline) };
}
