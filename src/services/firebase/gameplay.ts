import {
  type Settings,
  type Game,
  canBuzz,
  answerDurationMs,
  competitorId,
  type Action,
  type GameState,
  transition,
} from '../../game';
import { update, serverTimestamp, runTransaction, get } from 'firebase/database';
import { roomRef, now } from './client';
import { questionTimeoutDue } from '../../question-clock';

/** Authoritative settings, buzz transactions and host game-state transitions. */
export async function saveSettings(id: string, settings: Partial<Settings>) {
  await update(roomRef(id), {
    ...Object.fromEntries(Object.entries(settings).map(([k, v]) => ['settings/' + k, v])),
    activityAt: serverTimestamp(),
  });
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
