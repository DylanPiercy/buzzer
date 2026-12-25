import { describe, expect, it } from 'vitest';
import { defaults, initialState, transition, type Action, type Game } from '../src/game';
import { CountdownCues, gameEffect } from '../src/game-effects';

function fixture(): Game {
  return {
    owner: 'host',
    code: '123456',
    createdAt: 1,
    expiresAt: 9999999999999,
    settings: { ...defaults, mode: 'individual', correctPoints: 10, incorrectPoints: -2 },
    players: { a: { name: 'Alice', joinedAt: 1 }, b: { name: 'Bob', joinedAt: 1 } },
    state: initialState(),
  };
}
function action(g: Game, action: Action) {
  const previous = g.state;
  g.state = transition(previous, action, g);
  return gameEffect(previous, g.state);
}
function buzz(g: Game, playerId: string) {
  const previous = g.state;
  g.state = { ...previous, buzz: { playerId, competitorId: playerId, generation: previous.generation } };
  return gameEffect(previous, g.state);
}
describe('game effects', () => {
  it('defaults all three options to enabled', () => {
    expect(defaults).toMatchObject({ displayAnimations: true, gameSoundEffects: true, countdownSoundEffects: true });
  });
  it('celebrates start, accepted buzz, correct answers, next question and end once', () => {
    const g = fixture();
    expect(action(g, 'start')).toEqual({ kind: 'start' });
    expect(buzz(g, 'b')).toEqual({ kind: 'buzz', competitorId: 'b' });
    expect(action(g, 'correct')).toEqual({ kind: 'correct', competitorId: 'b', points: 10 });
    expect(gameEffect(g.state, structuredClone(g.state))).toBeUndefined();
    expect(action(g, 'next')).toEqual({ kind: 'reopened', final: false });
    expect(action(g, 'end')).toEqual({ kind: 'end' });
    expect(gameEffect(undefined, g.state)).toBeUndefined();
  });
  it('distinguishes an incorrect answer, final competitor and all incorrect', () => {
    const g = fixture();
    action(g, 'start');
    buzz(g, 'a');
    expect(action(g, 'incorrect')).toEqual({ kind: 'incorrect', competitorId: 'a', points: -2 });
    expect(action(g, 'reopen')).toEqual({ kind: 'reopened', final: true });
    expect(action(g, 'incorrect')).toEqual({ kind: 'all-incorrect', competitorId: 'b', points: -2 });
    expect(action(g, 'next')).toEqual({ kind: 'reopened', final: false });
  });
  it('reopens after dismissal and allows the same player to buzz again', () => {
    const g = fixture();
    action(g, 'start');
    buzz(g, 'a');
    expect(action(g, 'dismiss')).toEqual({ kind: 'reopened', final: false });
    expect(buzz(g, 'a')).toEqual({ kind: 'buzz', competitorId: 'a' });
  });
  it('does not claim everyone is wrong when elimination is disabled', () => {
    const g = fixture();
    g.settings.eliminateOnIncorrect = false;
    action(g, 'start');
    buzz(g, 'a');
    expect(action(g, 'incorrect')?.kind).toBe('incorrect');
    expect(action(g, 'reopen')).toEqual({ kind: 'reopened', final: false });
    buzz(g, 'b');
    expect(action(g, 'incorrect')?.kind).toBe('incorrect');
  });
  it('never replays after undo, pause/resume, snapshots or skipped generations', () => {
    const g = fixture();
    const lobby = g.state;
    action(g, 'start');
    buzz(g, 'a');
    expect(gameEffect(undefined, g.state)).toBeUndefined();
    expect(gameEffect(g.state, structuredClone(g.state))).toBeUndefined();
    expect(action(g, 'pause')).toBeUndefined();
    expect(action(g, 'resume')).toBeUndefined();
    expect(action(g, 'correct')?.kind).toBe('correct');
    expect(gameEffect(lobby, g.state)).toBeUndefined();
    expect(action(g, 'undo')).toBeUndefined();
    expect(action(g, 'incorrect')?.kind).toBe('incorrect');
  });
});
describe('countdown cues', () => {
  it('ticks progressively and emits only one timeout even if server time is adjusted', () => {
    const cues = new CountdownCues();
    expect(cues.update('1', 5000)).toBeUndefined();
    expect(cues.update('1', 4500)).toBeUndefined();
    expect(cues.update('1', 4000)).toBe('tick');
    expect(cues.update('1', 1000)).toBe('tick');
    expect(cues.update('1', 250)).toBe('tick');
    expect(cues.update('1', 0)).toBe('timeout');
    expect(cues.update('1', 0)).toBeUndefined();
    expect(cues.update('1', 250)).toBeUndefined();
    expect(cues.update('1', 0)).toBeUndefined();
  });
  it('never explodes on an expired snapshot, resume or reconnect', () => {
    const cues = new CountdownCues();
    expect(cues.update('1', 0)).toBeUndefined();
    expect(cues.update('1', 0)).toBeUndefined();
    expect(cues.update('2', 0)).toBeUndefined();
    cues.reset();
    expect(cues.update('2', 0)).toBeUndefined();
    expect(cues.update('3', 500)).toBeUndefined();
    expect(cues.update('3', 0)).toBe('timeout');
  });
});

it('emits the question timeout effect only on a newly accepted timeout', () => {
  const g = fixture();
  g.settings.questionTimerEnabled = true;
  g.settings.questionTimeLimitSeconds = 10;
  g.state = transition(g.state, 'start', g, 1000);
  const before = g.state;
  g.state = transition(g.state, 'question-timeout', g, 11000);
  expect(gameEffect(before, g.state)).toEqual({ kind: 'question-timeout' });
  expect(gameEffect(undefined, g.state)).toBeUndefined();
  expect(gameEffect(g.state, structuredClone(g.state))).toBeUndefined();
});
