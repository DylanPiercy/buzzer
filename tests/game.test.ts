import { describe, expect, it } from 'vitest';
import {
  defaults,
  joiningOpen,
  playerAdmission,
  joiningClosedMessage,
  initialState,
  transition,
  canBuzz,
  canUndo,
  statistics,
  playerNameKey,
  teamNameKey,
  answerDurationMs,
  answerRemainingMs,
  questionResolved,
  type Game,
  type GameState,
} from '../src/game';
const fixture = (): Game => ({
  owner: 'host',
  code: '123456',
  createdAt: 1,
  expiresAt: 9999999999999,
  settings: { ...defaults },
  teams: { red: { name: 'Red' }, blue: { name: 'Blue' }, green: { name: 'Green' } },
  players: {
    a: { name: 'Alice', teamId: 'red', joinedAt: 1 },
    b: { name: 'Bob', teamId: 'red', joinedAt: 1 },
    c: { name: 'Carol', teamId: 'blue', joinedAt: 1 },
    d: { name: 'Dan', teamId: 'green', joinedAt: 1 },
  },
  state: initialState(),
});
function start(g: Game) {
  g.state = transition(g.state, 'start', g);
  return g;
}
function buz(g: Game, playerId: string, competitorId: string) {
  g.state = { ...g.state, buzz: { playerId, competitorId, generation: g.state.generation } };
}
function action(g: Game, a: Parameters<typeof transition>[1]) {
  g.state = transition(g.state, a, g);
}
describe('player admission and invite visibility', () => {
  it('allows new players and invites in the lobby regardless of mid-game setting', () => {
    const g = fixture();
    for (const enabled of [false, true]) {
      g.settings.midGameJoin = enabled;
      expect(joiningOpen(g)).toBe(true);
      expect(playerAdmission(g, 'new')).toBe('open');
    }
  });
  it('closes registration and hides invites in every live phase when disabled', () => {
    const g = start(fixture());
    g.settings.midGameJoin = false;
    for (const phase of ['open', 'final', 'judged', 'paused', 'ended'] as const) {
      g.state.phase = phase;
      expect(joiningOpen(g)).toBe(false);
      expect(playerAdmission(g, 'new')).toBe('closed');
      expect(playerAdmission(g, 'a')).toBe('existing');
      expect(playerAdmission(g, 'host')).toBe('host');
    }
    expect(joiningClosedMessage(g)).toContain('ended');
  });
  it('allows joining only in known live phases when enabled, never after the end', () => {
    const g = start(fixture());
    g.settings.midGameJoin = true;
    for (const phase of ['open', 'final', 'judged', 'paused'] as const) {
      g.state.phase = phase;
      expect(joiningOpen(g)).toBe(true);
      expect(playerAdmission(g, 'new')).toBe('open');
    }
    g.state.phase = 'ended';
    expect(joiningOpen(g)).toBe(false);
    expect(playerAdmission(g, 'new')).toBe('closed');
  });
  it('does not interpret a missing or malformed setting as enabled', () => {
    const g = start(fixture());
    for (const value of [undefined, 'false', 'true', 1]) {
      g.settings.midGameJoin = value as unknown as boolean;
      expect(joiningOpen(g)).toBe(false);
      expect(playerAdmission(g, 'new')).toBe('closed');
    }
    expect(joiningClosedMessage(g)).toContain('disabled joining');
  });
});
describe('player name keys', () => {
  it('normalises case and surrounding spaces', () => {
    expect(playerNameKey(' Alice ')).toBe(playerNameKey('ALICE'));
  });
  it('preserves punctuation and avoids escape aliases', () => {
    expect(playerNameKey('Dr. A/B[#]$')).toBe('n:dr%2e a%2fb%5b%23%5d%24');
    expect(playerNameKey('Dr%2e')).not.toBe(playerNameKey('Dr.'));
    expect(playerNameKey('A.A.')).toBe('n:a%2ea%2e');
  });
  it('rejects unusable names', () => {
    for (const name of [' ', 'a'.repeat(33), 'A\nB']) expect(() => playerNameKey(name)).toThrow();
  });
});
describe('team name keys', () => {
  it('uses the same case, whitespace and punctuation normalization as player names', () => {
    expect(teamNameKey('  Red  ')).toBe(teamNameKey('rED'));
    expect(teamNameKey('A/B.#')).toBe(playerNameKey('A/B.#'));
    expect(teamNameKey('A/B')).not.toBe(teamNameKey('A%2fB'));
    expect(() => teamNameKey(' ')).toThrow();
  });
});
describe('game engine', () => {
  it('defaults to teams and creates one competitor per team', () => {
    const g = start(fixture());
    expect(Object.keys(g.state.competitors!)).toHaveLength(3);
    expect(g.state.question).toBe(1);
    expect(canBuzz(g.state, 'b', g.players!.b, g.settings)).toBe(true);
  });
  it('incorrect eliminates a whole team and bypasses the final buzz', () => {
    const g = start(fixture());
    buz(g, 'a', 'red');
    expect(canBuzz(g.state, 'c', g.players!.c, g.settings)).toBe(false);
    action(g, 'incorrect');
    expect(canBuzz(g.state, 'b', g.players!.b, g.settings)).toBe(false);
    expect(canBuzz(g.state, 'c', g.players!.c, g.settings)).toBe(false);
    action(g, 'reopen');
    buz(g, 'c', 'blue');
    action(g, 'incorrect');
    action(g, 'reopen');
    expect(g.state.phase).toBe('final');
    expect(g.state.finalCompetitor).toBe('green');
    action(g, 'correct');
    action(g, 'next');
    expect(g.state.question).toBe(2);
    expect(g.state.excluded).toBeUndefined();
    expect(statistics(g)[0]).toMatchObject({ id: 'green', points: 1, buzzes: 0, correct: 1 });
  });
  it('elimination defaults to enabled, including legacy settings', () => {
    expect(defaults.eliminateOnIncorrect).toBe(true);
    const g = fixture();
    delete g.settings.eliminateOnIncorrect;
    start(g);
    buz(g, 'a', 'red');
    action(g, 'incorrect');
    expect(g.state.excluded?.red).toBe(true);
  });
  it('with elimination disabled, incorrect team answers reopen all buzzers and retain penalties', () => {
    const g = fixture();
    g.settings.eliminateOnIncorrect = false;
    g.settings.incorrectPoints = -1;
    start(g);
    buz(g, 'a', 'red');
    const generation = g.state.generation;
    action(g, 'incorrect');
    expect(g.state.phase).toBe('judged');
    action(g, 'reopen');
    expect(g.state.phase).toBe('open');
    expect(g.state.question).toBe(1);
    expect(g.state.completed).toBe(0);
    expect(g.state.generation).toBeGreaterThan(generation);
    expect(g.state.buzz).toBeUndefined();
    expect(g.state.excluded).toBeUndefined();
    for (const [uid, p] of Object.entries(g.players!)) expect(canBuzz(g.state, uid, p, g.settings)).toBe(true);
    expect(statistics(g).find((s) => s.id === 'red')).toMatchObject({ points: -1, buzzes: 1, incorrect: 1 });
    buz(g, 'b', 'red');
    action(g, 'incorrect');
    action(g, 'reopen');
    buz(g, 'c', 'blue');
    action(g, 'incorrect');
    action(g, 'reopen');
    buz(g, 'd', 'green');
    action(g, 'incorrect');
    action(g, 'reopen');
    expect(g.state.question).toBe(1);
    expect(g.state.phase).toBe('open');
    expect(statistics(g).find((s) => s.id === 'red')).toMatchObject({ points: -2, buzzes: 2, incorrect: 2 });
    buz(g, 'a', 'red');
    action(g, 'correct');
    action(g, 'next');
    expect(g.state.question).toBe(2);
  });
  it('allows an individual to retry and undo an incorrect answer without elimination', () => {
    const g = fixture();
    g.settings = { ...g.settings, mode: 'individual', eliminateOnIncorrect: false, incorrectPoints: -2 };
    start(g);
    buz(g, 'a', 'a');
    action(g, 'incorrect');
    action(g, 'reopen');
    expect(canBuzz(g.state, 'a', g.players!.a, g.settings)).toBe(true);
    expect(statistics(g).find((s) => s.id === 'a')).toMatchObject({ points: -2, incorrect: 1 });
    action(g, 'undo');
    expect(g.state.buzz?.playerId).toBe('a');
    expect(statistics(g).find((s) => s.id === 'a')).toMatchObject({ points: 0, incorrect: 0 });
    action(g, 'incorrect');
    action(g, 'next');
    expect(g.state.question).toBe(2);
  });
  it('dismisses without eliminating or scoring, while counting an accepted buzz', () => {
    const g = start(fixture());
    buz(g, 'a', 'red');
    action(g, 'dismiss');
    expect(g.state.excluded).toBeUndefined();
    expect(g.state.question).toBe(1);
    expect(statistics(g).find((s) => s.id === 'red')).toMatchObject({
      points: 0,
      buzzes: 1,
      correct: 0,
      incorrect: 0,
    });
  });
  it('undo restores a judged buzz and score with a fresh generation', () => {
    const g = start(fixture());
    buz(g, 'a', 'red');
    action(g, 'correct');
    const generation = g.state.generation;
    expect(statistics(g)[0].points).toBe(1);
    action(g, 'undo');
    expect(g.state.question).toBe(1);
    expect(g.state.generation).toBeGreaterThan(generation);
    expect(g.state.buzz?.playerId).toBe('a');
    expect(statistics(g).every((s) => s.points === 0)).toBe(true);
    action(g, 'incorrect');
    expect(g.state.excluded?.red).toBe(true);
  });
  it('blocks undo after another accepted buzz', () => {
    const g = start(fixture());
    buz(g, 'a', 'red');
    action(g, 'correct');
    action(g, 'next');
    buz(g, 'c', 'blue');
    expect(canUndo(g.state)).toBe(false);
    expect(() => action(g, 'undo')).toThrow();
  });
  it('restarts question without retaining its attempts', () => {
    const g = start(fixture());
    buz(g, 'a', 'red');
    action(g, 'incorrect');
    action(g, 'restart');
    expect(Object.values(g.state.attempts ?? {})).toHaveLength(0);
    expect(g.state.excluded).toBeUndefined();
  });
  it('handles everyone being wrong', () => {
    const g = start(fixture());
    buz(g, 'a', 'red');
    action(g, 'incorrect');
    action(g, 'reopen');
    buz(g, 'c', 'blue');
    action(g, 'incorrect');
    action(g, 'reopen');
    action(g, 'incorrect');
    expect(questionResolved(g.state)).toBe(true);
    action(g, 'next');
    expect(g.state.question).toBe(2);
    expect(g.state.completed).toBe(1);
  });
  it('supports individual games and disables final bypass', () => {
    const g = fixture();
    g.settings = { ...g.settings, mode: 'individual', skipFinalBuzz: false };
    start(g);
    expect(Object.keys(g.state.competitors!)).toHaveLength(4);
    for (const id of ['a', 'b', 'c']) {
      buz(g, id, id);
      action(g, 'incorrect');
      action(g, 'reopen');
    }
    expect(g.state.phase).toBe('open');
    expect(canBuzz(g.state, 'd', g.players!.d, g.settings)).toBe(true);
  });
  it('pauses and resumes an already accepted buzz', () => {
    const g = start(fixture());
    buz(g, 'a', 'red');
    action(g, 'pause');
    expect(g.state.phase).toBe('paused');
    action(g, 'resume');
    expect(g.state.buzz?.playerId).toBe('a');
    action(g, 'correct');
    expect(g.state.completed).toBe(1);
  });
  it('ends without counting a fresh untouched question and can undo', () => {
    const g = start(fixture());
    buz(g, 'a', 'red');
    action(g, 'correct');
    action(g, 'next');
    action(g, 'end');
    expect(g.state.completed).toBe(1);
    expect(g.state.phase).toBe('ended');
    action(g, 'undo');
    expect(g.state.phase).toBe('open');
  });
  it('mid-game individual joins become eligible next question', () => {
    const g = fixture();
    g.settings.mode = 'individual';
    start(g);
    g.players!.e = { name: 'Eve', joinedAt: 2 };
    expect(canBuzz(g.state, 'e', g.players!.e, g.settings)).toBe(false);
    action(g, 'next');
    expect(canBuzz(g.state, 'e', g.players!.e, g.settings)).toBe(true);
  });
  it('keeps individual scores and shows the new name after renaming during a question', () => {
    const g = fixture();
    g.settings.mode = 'individual';
    start(g);
    buz(g, 'a', 'a');
    action(g, 'correct');
    expect(g.state.competitors?.a.name).toBe('Alice');
    g.players!.a.name = 'Alicia';
    expect(statistics(g).find((r) => r.id === 'a')).toMatchObject({
      name: 'Alicia',
      points: 1,
      correct: 1,
      buzzes: 1,
    });
    action(g, 'next');
    expect(canBuzz(g.state, 'a', g.players!.a, g.settings)).toBe(true);
  });
  it('survives database round-trip omission of empty maps', () => {
    const g = start(fixture());
    const s: GameState = JSON.parse(JSON.stringify(g.state));
    expect(canBuzz(s, 'a', g.players!.a, g.settings)).toBe(true);
  });
});

describe('answer countdown', () => {
  const timed = (seconds = 5, eliminate = true) => {
    const g = fixture();
    g.settings.answerTimeSeconds = seconds;
    g.settings.eliminateOnIncorrect = eliminate;
    g.settings.incorrectPoints = -1;
    start(g);
    buz(g, 'a', 'red');
    g.state.buzz!.answerStartedAt = 10000;
    g.state.buzz!.answerDurationMs = seconds * 1000;
    return g;
  };
  it('defaults to off and accepts only integer durations between 3 and 15 seconds', () => {
    expect(defaults.answerTimeSeconds).toBe(0);
    for (const seconds of [undefined, 0, 2, 16, 3.5, -1])
      expect(answerDurationMs({ ...defaults, answerTimeSeconds: seconds })).toBe(0);
    expect(answerDurationMs({ ...defaults, answerTimeSeconds: 3 })).toBe(3000);
    expect(answerDurationMs({ ...defaults, answerTimeSeconds: 15 })).toBe(15000);
  });
  it('counts from the accepted buzz, clamps to zero and leaves the answer pending', () => {
    const g = timed();
    expect(answerRemainingMs(g.state, g.settings, 9000)).toBe(5000);
    expect(answerRemainingMs(g.state, g.settings, 12500)).toBe(2500);
    expect(answerRemainingMs(g.state, g.settings, 15000)).toBe(0);
    expect(answerRemainingMs(g.state, g.settings, 90000)).toBe(0);
    expect(g.state.buzz?.playerId).toBe('a');
    expect(canBuzz(g.state, 'c', g.players!.c, g.settings)).toBe(false);
    expect(statistics(g).find((r) => r.id === 'red')).toMatchObject({ incorrect: 0, points: 0 });
  });
  it('allows every judgement before and after the countdown expires', () => {
    for (const time of [12000, 16000]) {
      const correct = timed();
      correct.state = transition(correct.state, 'correct', correct, time);
      expect(correct.state.question).toBe(1);
      expect(correct.state.phase).toBe('judged');
      expect(answerRemainingMs(correct.state, correct.settings, time)).toBeUndefined();
      expect(statistics(correct).find((r) => r.id === 'red')).toMatchObject({ correct: 1, points: 1 });
      const incorrect = timed();
      incorrect.state = transition(incorrect.state, 'incorrect', incorrect, time);
      expect(incorrect.state.excluded?.red).toBe(true);
      expect(statistics(incorrect).find((r) => r.id === 'red')).toMatchObject({ incorrect: 1, points: -1 });
      const dismissed = timed();
      dismissed.state = transition(dismissed.state, 'dismiss', dismissed, time);
      expect(canBuzz(dismissed.state, 'a', dismissed.players!.a, dismissed.settings)).toBe(true);
      expect(statistics(dismissed).find((r) => r.id === 'red')).toMatchObject({ incorrect: 0, points: 0, buzzes: 1 });
    }
  });
  it('reopens all eligible buzzers on a host incorrect judgement if elimination is disabled', () => {
    const g = timed(3, false);
    g.state = transition(g.state, 'incorrect', g, 13000);
    expect(g.state.phase).toBe('judged');
    action(g, 'reopen');
    expect(canBuzz(g.state, 'a', g.players!.a, g.settings)).toBe(true);
    expect(g.state.excluded).toBeUndefined();
    expect(statistics(g).find((r) => r.id === 'red')).toMatchObject({ incorrect: 1, points: -1 });
  });
  it('freezes a paused countdown and continues from the remaining time on resume', () => {
    const g = timed();
    g.state = transition(g.state, 'pause', g, 12000);
    expect(answerRemainingMs(g.state, g.settings, 30000)).toBe(3000);
    g.state = transition(g.state, 'resume', g, 30000);
    expect(answerRemainingMs(g.state, g.settings, 30000)).toBe(3000);
    expect(answerRemainingMs(g.state, g.settings, 32999)).toBe(1);
    expect(answerRemainingMs(g.state, g.settings, 33000)).toBe(0);
  });
  it('undoes a late judgement and restores the pending buzz without restarting its timer', () => {
    const g = timed();
    g.state = transition(g.state, 'incorrect', g, 15000);
    g.state = transition(g.state, 'undo', g, 30000);
    expect(g.state.buzz?.playerId).toBe('a');
    expect(answerRemainingMs(g.state, g.settings, 30000)).toBe(0);
    expect(statistics(g).find((r) => r.id === 'red')).toMatchObject({ incorrect: 0, points: 0 });
    g.state = transition(g.state, 'correct', g, 32000);
    expect(answerRemainingMs(g.state, g.settings, 32000)).toBeUndefined();
  });
  it('does not count down for disabled or legacy settings or a final competitor without a buzz', () => {
    const g = timed();
    delete g.settings.answerTimeSeconds;
    delete g.state.buzz!.answerDurationMs;
    expect(answerRemainingMs(g.state, g.settings, 20000)).toBeUndefined();
    g.settings.answerTimeSeconds = 5;
    action(g, 'incorrect');
    action(g, 'reopen');
    buz(g, 'c', 'blue');
    action(g, 'incorrect');
    action(g, 'reopen');
    expect(g.state.phase).toBe('final');
    expect(answerRemainingMs(g.state, g.settings, 20000)).toBeUndefined();
  });
  it('keeps an accepted countdown duration on live settings changes, pause, resume and undo', () => {
    const g = timed();
    g.settings.answerTimeSeconds = 15;
    expect(answerRemainingMs(g.state, g.settings, 12000)).toBe(3000);
    g.state = transition(g.state, 'pause', g, 12000);
    g.settings.answerTimeSeconds = 0;
    expect(answerRemainingMs(g.state, g.settings, 30000)).toBe(3000);
    const resumed = transition(g.state, 'resume', g, 30000);
    expect(answerRemainingMs(resumed, g.settings, 31000)).toBe(2000);
    g.state = transition(g.state, 'undo', g, 30000);
    expect(answerRemainingMs(g.state, g.settings, 31000)).toBe(2000);
    g.state = transition(g.state, 'correct', g, 31000);
    g.state = transition(g.state, 'undo', g, 32000);
    expect(answerRemainingMs(g.state, g.settings, 32000)).toBe(1000);
  });
  it('does not start a countdown on an existing untimed buzz when enabled', () => {
    const g = fixture();
    start(g);
    buz(g, 'a', 'red');
    g.settings.answerTimeSeconds = 10;
    expect(answerRemainingMs(g.state, g.settings, 12000)).toBeUndefined();
  });
  it('uses new scoring and elimination settings only for subsequent judgements', () => {
    const g = fixture();
    start(g);
    buz(g, 'a', 'red');
    action(g, 'correct');
    action(g, 'next');
    g.settings.correctPoints = 5;
    g.settings.incorrectPoints = -2;
    g.settings.eliminateOnIncorrect = false;
    buz(g, 'a', 'red');
    action(g, 'incorrect');
    action(g, 'reopen');
    expect(g.state.excluded?.red).toBeUndefined();
    buz(g, 'a', 'red');
    action(g, 'correct');
    expect(statistics(g).find((r) => r.id === 'red')).toMatchObject({ correct: 2, incorrect: 1, points: 4 });
  });
  it('clears timer state on dismiss, restart, next question and end', () => {
    for (const a of ['dismiss', 'restart', 'next', 'end'] as const) {
      const g = timed();
      g.state = transition(g.state, a, g, 12000);
      expect(answerRemainingMs(g.state, g.settings, 12000)).toBeUndefined();
      expect(g.state.pausedAnswerMs).toBeUndefined();
    }
  });
});

describe('explicit judgement continuation', () => {
  it('locks every buzzer after a correct answer, retains the question and counts it once', () => {
    const g = start(fixture());
    buz(g, 'a', 'red');
    action(g, 'correct');
    expect(g.state).toMatchObject({
      phase: 'judged',
      question: 1,
      completed: 1,
      judgement: { competitorId: 'red', result: 'correct' },
    });
    expect(g.state.buzz).toBeUndefined();
    expect(questionResolved(g.state)).toBe(true);
    for (const [uid, p] of Object.entries(g.players!)) expect(canBuzz(g.state, uid, p, g.settings)).toBe(false);
    expect(() => action(g, 'correct')).toThrow();
    expect(() => action(g, 'reopen')).toThrow();
    action(g, 'next');
    expect(g.state).toMatchObject({ phase: 'open', question: 2, completed: 1 });
    expect(g.state.judgement).toBeUndefined();
    expect(canBuzz(g.state, 'a', g.players!.a, g.settings)).toBe(true);
  });
  it('locks all players after an incorrect answer until the host reopens', () => {
    const g = start(fixture());
    buz(g, 'a', 'red');
    action(g, 'incorrect');
    expect(g.state).toMatchObject({
      phase: 'judged',
      question: 1,
      completed: 0,
      judgement: { competitorId: 'red', result: 'incorrect' },
    });
    expect(questionResolved(g.state)).toBe(false);
    for (const [uid, p] of Object.entries(g.players!)) expect(canBuzz(g.state, uid, p, g.settings)).toBe(false);
    action(g, 'reopen');
    expect(g.state.phase).toBe('open');
    expect(g.state.judgement).toBeUndefined();
    expect(canBuzz(g.state, 'a', g.players!.a, g.settings)).toBe(false);
    expect(canBuzz(g.state, 'c', g.players!.c, g.settings)).toBe(true);
  });
  it('ends without double counting a judged question, and restart removes its score and completion', () => {
    const g = start(fixture());
    buz(g, 'a', 'red');
    action(g, 'correct');
    action(g, 'end');
    expect(g.state.completed).toBe(1);
    action(g, 'undo');
    expect(g.state.phase).toBe('judged');
    action(g, 'restart');
    expect(g.state.completed).toBe(0);
    expect(g.state.question).toBe(1);
    expect(statistics(g).find((r) => r.id === 'red')).toMatchObject({ correct: 0, points: 0 });
    const wrong = start(fixture());
    buz(wrong, 'a', 'red');
    action(wrong, 'incorrect');
    action(wrong, 'end');
    expect(wrong.state.completed).toBe(1);
  });
  it('undoes a verdict after continuing, restoring the original pending answer', () => {
    for (const [verdict, advance] of [
      ['correct', 'next'],
      ['incorrect', 'reopen'],
    ] as const) {
      const g = start(fixture());
      buz(g, 'a', 'red');
      action(g, verdict);
      action(g, advance);
      action(g, 'undo');
      expect(g.state).toMatchObject({ phase: 'open', question: 1, completed: 0, buzz: { playerId: 'a' } });
      expect(g.state.excluded).toBeUndefined();
      expect(g.state.judgement).toBeUndefined();
      expect(statistics(g).find((r) => r.id === 'red')).toMatchObject({ correct: 0, incorrect: 0, points: 0 });
    }
  });
  it('all wrong waits for next question and never reopens excluded competitors', () => {
    const g = start(fixture());
    buz(g, 'a', 'red');
    action(g, 'incorrect');
    action(g, 'reopen');
    buz(g, 'c', 'blue');
    action(g, 'incorrect');
    action(g, 'reopen');
    expect(g.state.phase).toBe('final');
    action(g, 'incorrect');
    expect(g.state.phase).toBe('judged');
    expect(questionResolved(g.state)).toBe(true);
    expect(g.state.completed).toBe(1);
    expect(() => action(g, 'reopen')).toThrow();
    action(g, 'next');
    expect(g.state.completed).toBe(1);
    expect(g.state.question).toBe(2);
  });
});
