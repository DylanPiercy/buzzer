import { eligible, type GameState } from './game';

export type GameEffect =
  | { kind: 'start' | 'end' | 'timeout' | 'question-timeout' }
  | { kind: 'buzz'; competitorId: string }
  | { kind: 'correct' | 'incorrect' | 'all-incorrect'; competitorId: string; points: number }
  | { kind: 'reopened'; final: boolean };

/** Only animate newly observed transitions, never initial snapshots, undo or presence updates. */
export function gameEffect(previous: GameState | undefined, next: GameState): GameEffect | undefined {
  if (!previous) return;
  if (next.generation === previous.generation) {
    if (
      previous.phase === 'open' &&
      next.phase === 'open' &&
      !previous.buzz &&
      next.buzz &&
      next.buzz.generation === next.generation
    ) {
      return { kind: 'buzz', competitorId: next.buzz.competitorId };
    }
    return;
  }
  // Undo intentionally has no undo record; a skipped generation is not a live transition.
  if (next.generation !== previous.generation + 1 || !next.undo) return;
  if (previous.phase === 'lobby' && next.phase === 'open') return { kind: 'start' };
  if (previous.phase !== 'ended' && next.phase === 'ended') return { kind: 'end' };
  if (previous.questionTimedOut !== true && next.phase === 'judged' && next.questionTimedOut === true)
    return { kind: 'question-timeout' };
  const key = String(previous.generation).padStart(10, '0');
  const attempt = next.attempts?.[key];
  if (
    next.phase === 'judged' &&
    next.judgement &&
    attempt &&
    !previous.attempts?.[key] &&
    attempt.result !== 'dismissed' &&
    attempt.result === next.judgement.result
  ) {
    return {
      kind: attempt.result === 'correct' ? 'correct' : eligible(next).length === 0 ? 'all-incorrect' : 'incorrect',
      competitorId: attempt.competitorId,
      points: attempt.points,
    };
  }
  if (
    (next.phase === 'open' || next.phase === 'final') &&
    !next.buzz &&
    (previous.phase === 'judged' ||
      next.question > previous.question ||
      (previous.buzz && attempt?.result === 'dismissed'))
  ) {
    return { kind: 'reopened', final: next.phase === 'final' };
  }
}

/** An already expired timer must not explode on initial load, resume or reconnect. */
export class CountdownCues {
  private key = '';
  private slot = '';
  private expired = false;
  reset() {
    this.key = this.slot = '';
    this.expired = false;
  }
  update(key: string, remaining: number): 'tick' | 'timeout' | undefined {
    const interval = remaining <= 1000 ? 250 : remaining <= 3000 ? 500 : 1000;
    const slot = remaining === 0 ? 'expired' : interval + ':' + Math.ceil(remaining / interval);
    if (key !== this.key) {
      this.key = key;
      this.slot = slot;
      this.expired = remaining === 0;
      return;
    }
    if (this.expired || slot === this.slot) return;
    this.slot = slot;
    if (remaining === 0) {
      this.expired = true;
      return 'timeout';
    }
    return 'tick';
  }
}
