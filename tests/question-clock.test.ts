import { describe, it, expect } from 'vitest';
import {
  defaults,
  initialState,
  transition,
  canBuzz,
  canUndo,
  eligible,
  questionResolved,
  statistics,
  type Action,
  type Game,
} from '../src/game';
import {
  questionElapsedMs,
  questionClockRunning,
  timingStatistics,
  formatQuestionTime,
  questionRemainingMs,
  questionTimeoutDue,
  questionClockText,
} from '../src/question-clock';
import { finalTimeoutResults, inactivityMs } from '../src/game-timeout';

const t = 1_000_000;
const fixture = (teams = false): Game => ({
  owner: 'host',
  code: '123456',
  createdAt: t,
  expiresAt: t + 48 * 60 * 60 * 1000,
  settings: { ...defaults, questionTimerEnabled: true, mode: teams ? 'teams' : 'individual' },
  players: {
    a: { name: 'Alice', teamId: 'red', joinedAt: t },
    b: { name: 'Bob', teamId: 'blue', joinedAt: t },
    c: { name: 'Carol', teamId: 'green', joinedAt: t },
  },
  teams: { red: { name: 'Red' }, blue: { name: 'Blue' }, green: { name: 'Green' } },
  state: initialState(),
});
const act = (g: Game, a: Action, offset: number) => {
  g.state = transition(g.state, a, g, t + offset);
};
const buzz = (g: Game, id: 'a' | 'b' | 'c', offset: number) => {
  g.state.buzz = {
    playerId: id,
    competitorId: g.settings.mode === 'teams' ? g.players![id].teamId! : id,
    generation: g.state.generation,
    acceptedAt: t + offset,
  };
};
const elapsed = (g: Game, offset: number) => questionElapsedMs(g.state, t + offset);
describe('question stopwatch', () => {
  it('starts when buzzers open, freezes at the server accepted buzz and records the correct team', () => {
    const g = fixture(true);
    act(g, 'start', 1000);
    expect(questionClockRunning(g.state)).toBe(true);
    expect(elapsed(g, 2500)).toBe(1500);
    buzz(g, 'a', 3200);
    expect(questionClockRunning(g.state)).toBe(false);
    expect(elapsed(g, 10000)).toBe(2200);
    act(g, 'correct', 12000);
    expect(elapsed(g, 20000)).toBe(2200);
    expect(g.state.questionTimes?.q1).toEqual({
      question: 1,
      elapsedMs: 2200,
      outcome: 'correct',
      competitorName: 'Red',
    });
    act(g, 'next', 30000);
    expect(elapsed(g, 31000)).toBe(1000);
    expect(g.state.questionTimes?.q1.elapsedMs).toBe(2200);
  });
  it('sums reopened windows, not time answering or waiting for host judgement', () => {
    const g = fixture();
    act(g, 'start', 0);
    buzz(g, 'a', 2000);
    act(g, 'incorrect', 8000);
    expect(elapsed(g, 20000)).toBe(2000);
    expect(g.state.questionTimes).toBeUndefined();
    act(g, 'reopen', 25000);
    expect(elapsed(g, 27000)).toBe(4000);
    buzz(g, 'b', 29000);
    act(g, 'correct', 40000);
    expect(g.state.questionTimes?.q1).toMatchObject({ elapsedMs: 6000, outcome: 'correct', competitorName: 'Bob' });
  });
  it('records the final wrong result without requiring a final buzz', () => {
    const g = fixture();
    act(g, 'start', 0);
    buzz(g, 'a', 1000);
    act(g, 'incorrect', 5000);
    act(g, 'reopen', 7000);
    buzz(g, 'b', 9000);
    act(g, 'incorrect', 12000);
    act(g, 'reopen', 15000);
    expect(g.state.phase).toBe('final');
    expect(elapsed(g, 20000)).toBe(3000);
    act(g, 'incorrect', 30000);
    expect(g.state.questionTimes?.q1).toEqual({ question: 1, outcome: 'unanswered', elapsedMs: 3000 });
  });
  it('records a correct final competitor at the accumulated time, without a buzz', () => {
    const g = fixture(true);
    act(g, 'start', 0);
    buzz(g, 'a', 1000);
    act(g, 'incorrect', 2000);
    act(g, 'reopen', 3000);
    buzz(g, 'b', 4000);
    act(g, 'incorrect', 5000);
    act(g, 'reopen', 6000);
    act(g, 'correct', 10000);
    expect(g.state.questionTimes?.q1).toMatchObject({ outcome: 'correct', elapsedMs: 2000, competitorName: 'Green' });
  });
  it('supports manual pause, resume and dismiss without counting frozen time', () => {
    const g = fixture();
    act(g, 'start', 0);
    act(g, 'pause', 2000);
    expect(elapsed(g, 10000)).toBe(2000);
    act(g, 'resume', 12000);
    buzz(g, 'a', 14000);
    act(g, 'pause', 18000);
    act(g, 'resume', 25000);
    expect(elapsed(g, 30000)).toBe(4000);
    act(g, 'dismiss', 35000);
    expect(elapsed(g, 36000)).toBe(5000);
    act(g, 'next', 37000);
    expect(g.state.questionTimes?.q1).toEqual({ question: 1, outcome: 'skipped', elapsedMs: 6000 });
  });
  it('records a skip while answering at the time of the accepted buzz', () => {
    const g = fixture();
    act(g, 'start', 0);
    buzz(g, 'a', 1500);
    act(g, 'next', 10000);
    expect(g.state.questionTimes?.q1).toMatchObject({ elapsedMs: 1500, outcome: 'skipped' });
  });
  it('undoes a judgement after continuing and removes the result without extending the original clock', () => {
    const g = fixture();
    act(g, 'start', 0);
    buzz(g, 'a', 3400);
    act(g, 'correct', 8000);
    act(g, 'next', 10000);
    act(g, 'undo', 15000);
    expect(g.state.question).toBe(1);
    expect(g.state.questionTimes).toBeUndefined();
    expect(elapsed(g, 17000)).toBe(3400);
    act(g, 'incorrect', 18000);
    act(g, 'reopen', 22000);
    buzz(g, 'b', 23000);
    act(g, 'correct', 25000);
    expect(g.state.questionTimes?.q1).toMatchObject({ elapsedMs: 4400, competitorName: 'Bob' });
  });
  it('undoes an incorrect judgement after reopening without retaining discarded open-window time', () => {
    const g = fixture();
    act(g, 'start', 0);
    buzz(g, 'a', 2000);
    act(g, 'incorrect', 5000);
    act(g, 'reopen', 7000);
    expect(elapsed(g, 10000)).toBe(5000);
    act(g, 'undo', 12000);
    expect(elapsed(g, 15000)).toBe(2000);
    act(g, 'correct', 17000);
    expect(g.state.questionTimes?.q1.elapsedMs).toBe(2000);
  });
  it('undoes pause and skip by resuming the previously accumulated stopwatch', () => {
    const g = fixture();
    act(g, 'start', 0);
    act(g, 'pause', 2000);
    act(g, 'undo', 10000);
    expect(elapsed(g, 11000)).toBe(3000);
    act(g, 'next', 12000);
    expect(g.state.questionTimes?.q1.elapsedMs).toBe(4000);
    act(g, 'undo', 20000);
    expect(elapsed(g, 23000)).toBe(7000);
    expect(g.state.questionTimes).toBeUndefined();
  });
  it('restarts the clock and removes the previous result; undo restores it', () => {
    const g = fixture();
    act(g, 'start', 0);
    buzz(g, 'a', 5000);
    act(g, 'correct', 8000);
    act(g, 'restart', 12000);
    expect(elapsed(g, 13000)).toBe(1000);
    expect(g.state.questionTimes?.q1).toBeUndefined();
    act(g, 'undo', 15000);
    expect(g.state.questionTimes?.q1.elapsedMs).toBe(5000);
    expect(elapsed(g, 50000)).toBe(5000);
  });
  it('does not invent times for games already in progress or older untimestamped buzzes', () => {
    const g = fixture();
    act(g, 'start', 0);
    delete g.state.questionClock;
    buzz(g, 'a', 1000);
    act(g, 'correct', 2500);
    expect(g.state.questionTimes).toBeUndefined();
    act(g, 'next', 5000);
    expect(elapsed(g, 6000)).toBe(1000);
    buzz(g, 'b', 7000);
    delete g.state.buzz!.acceptedAt;
    expect(elapsed(g, 12000)).toBeUndefined();
    act(g, 'correct', 15000);
    expect(g.state.questionTimes).toBeUndefined();
  });
  it('counts only a played unfinished question when the host ends the game', () => {
    const g = fixture();
    act(g, 'start', 0);
    act(g, 'end', 10000);
    expect(g.state.questionTimes).toBeUndefined();
    act(g, 'undo', 15000);
    buzz(g, 'a', 16000);
    act(g, 'end', 25000);
    expect(g.state.questionTimes?.q1).toMatchObject({ elapsedMs: 11000, outcome: 'skipped' });
  });
  it('finalises an expired question at its deadline rather than the time stats were opened', () => {
    const g = fixture();
    g.timeoutVersion = 1;
    g.presence = { host: { tab: true } };
    act(g, 'start', 0);
    buzz(g, 'a', 1000);
    act(g, 'dismiss', 2000);
    g.state.activityAt = t + 2000;
    const a = finalTimeoutResults(g, t + inactivityMs + 100000);
    const b = finalTimeoutResults(g, t + inactivityMs + 200000);
    expect(a.state.questionTimes?.q1.elapsedMs).toBe(inactivityMs + 1000);
    expect(b.state.questionTimes).toEqual(a.state.questionTimes);
    expect(g.state.phase).toBe('open');
  });
  it('reports fastest, slowest and average correct times, and average all completed times', () => {
    const g = fixture();
    act(g, 'start', 0);
    buzz(g, 'a', 1000);
    act(g, 'correct', 3000);
    act(g, 'next', 4000);
    buzz(g, 'b', 7000);
    act(g, 'correct', 8000);
    act(g, 'next', 9000);
    act(g, 'next', 15000);
    const stats = timingStatistics(g.state);
    expect(stats.fastest).toMatchObject({ question: 1, elapsedMs: 1000 });
    expect(stats.slowest).toMatchObject({ question: 2, elapsedMs: 3000 });
    expect(stats.averageCorrectMs).toBe(2000);
    expect(stats.averageQuestionMs).toBeCloseTo(10000 / 3);
    expect(stats.questions.map((q) => q.question)).toEqual([1, 2, 3]);
    expect(formatQuestionTime(65200)).toBe('1:05.2');
    expect(formatQuestionTime(0)).toBe('0:00.0');
    expect(formatQuestionTime(undefined)).toBe('—');
  });
});

describe('optional question countdown', () => {
  const timed = (teams = false, limit = 10) => {
    const g = fixture(teams);
    g.settings.questionTimeLimitSeconds = limit;
    return g;
  };
  it('defaults to disabled, including legacy settings and a saved limit while disabled', () => {
    expect(defaults.questionTimerEnabled).toBe(false);
    expect(defaults.questionTimeLimitSeconds).toBe(0);
    const g = timed();
    g.settings.questionTimerEnabled = false;
    act(g, 'start', 0);
    expect(g.state.questionClock).toBeUndefined();
    expect(questionRemainingMs(g.state, t + 20000)).toBeUndefined();
    expect(canBuzz(g.state, 'a', g.players!.a, g.settings, t + 20000)).toBe(true);
    act(g, 'next', 20000);
    expect(g.state.questionTimes).toBeUndefined();
    delete g.settings.questionTimerEnabled;
    act(g, 'restart', 21000);
    expect(g.state.questionClock).toBeUndefined();
  });
  it('counts down from the selected limit without showing zero early, and does not change during the question', () => {
    const g = timed(false, 60);
    act(g, 'start', 0);
    expect(questionRemainingMs(g.state, t)).toBe(60000);
    expect(questionClockText(g.state, t)).toBe('1:00.0');
    expect(questionClockText(g.state, t + 59999)).toBe('0:00.1');
    expect(questionTimeoutDue(g.state, t + 59999)).toBe(false);
    expect(questionTimeoutDue(g.state, t + 60000)).toBe(true);
    g.settings.questionTimeLimitSeconds = 120;
    expect(questionRemainingMs(g.state, t + 5000)).toBe(55000);
    act(g, 'restart', 7000);
    expect(questionRemainingMs(g.state, t + 7000)).toBe(120000);
    g.settings.questionTimerEnabled = false;
    act(g, 'next', 8000);
    expect(g.state.questionClock).toBeUndefined();
    expect(g.state.questionTimes?.q1.elapsedMs).toBe(1000);
  });
  it('pauses during an accepted answer and manual pause, then resumes the remaining open-window time', () => {
    const g = timed();
    act(g, 'start', 0);
    act(g, 'pause', 1000);
    expect(questionRemainingMs(g.state, t + 100000)).toBe(9000);
    expect(questionTimeoutDue(g.state, t + 100000)).toBe(false);
    act(g, 'resume', 20000);
    buzz(g, 'a', 24000);
    expect(questionRemainingMs(g.state, t + 50000)).toBe(5000);
    expect(questionTimeoutDue(g.state, t + 50000)).toBe(false);
    act(g, 'incorrect', 50000);
    act(g, 'reopen', 60000);
    expect(questionRemainingMs(g.state, t + 64999)).toBe(1);
    expect(questionTimeoutDue(g.state, t + 65000)).toBe(true);
  });
  it('eliminates all remaining competitors exactly once, without fabricating answers or penalties', () => {
    const g = timed(true);
    g.settings.eliminateOnIncorrect = false;
    g.settings.incorrectPoints = -5;
    act(g, 'start', 0);
    expect(() => transition(g.state, 'question-timeout', g, t + 9999)).toThrow();
    expect(canBuzz(g.state, 'a', g.players!.a, g.settings, t + 9999)).toBe(true);
    expect(canBuzz(g.state, 'a', g.players!.a, g.settings, t + 10000)).toBe(false);
    act(g, 'question-timeout', 18000);
    expect(g.state.phase).toBe('judged');
    expect(g.state.questionTimedOut).toBe(true);
    expect(g.state.completed).toBe(1);
    expect(g.state.excluded).toEqual({ red: true, blue: true, green: true });
    expect(eligible(g.state)).toEqual([]);
    expect(questionResolved(g.state)).toBe(true);
    expect(questionElapsedMs(g.state, t + 40000)).toBe(10000);
    expect(g.state.questionTimes?.q1).toEqual({ question: 1, elapsedMs: 10000, outcome: 'timed-out' });
    expect(statistics(g).every((row) => row.points === 0 && row.incorrect === 0 && row.buzzes === 0)).toBe(true);
    expect(canUndo(g.state)).toBe(false);
    expect(() => transition(g.state, 'question-timeout', g, t + 20000)).toThrow();
    expect(() => transition(g.state, 'reopen', g, t + 20000)).toThrow();
    act(g, 'next', 25000);
    expect(g.state.question).toBe(2);
    expect(g.state.completed).toBe(1);
    expect(g.state.questionTimedOut).toBeUndefined();
    expect(eligible(g.state)).toHaveLength(3);
    act(g, 'undo', 27000);
    expect(g.state.questionTimedOut).toBe(true);
    expect(g.state.completed).toBe(1);
    act(g, 'restart', 28000);
    expect(g.state.questionTimedOut).toBeUndefined();
    expect(g.state.completed).toBe(0);
    expect(g.state.questionTimes?.q1).toBeUndefined();
  });
  it('lets an accepted last-millisecond buzz be judged after the deadline', () => {
    const g = timed();
    act(g, 'start', 0);
    buzz(g, 'a', 9999);
    expect(questionRemainingMs(g.state, t + 20000)).toBe(1);
    expect(() => transition(g.state, 'question-timeout', g, t + 20000)).toThrow();
    act(g, 'correct', 20000);
    expect(g.state.questionTimes?.q1).toMatchObject({ outcome: 'correct', elapsedMs: 9999 });
  });
  it('preserves actual wrong answers and scores when a later buzzer window expires', () => {
    const g = timed();
    g.settings.incorrectPoints = -3;
    act(g, 'start', 0);
    buzz(g, 'a', 2000);
    act(g, 'incorrect', 3000);
    act(g, 'reopen', 4000);
    act(g, 'question-timeout', 12000);
    expect(statistics(g).find((row) => row.id === 'a')).toMatchObject({ points: -3, incorrect: 1, buzzes: 1 });
    expect(statistics(g).find((row) => row.id === 'b')).toMatchObject({ points: 0, incorrect: 0, buzzes: 0 });
  });
  it('finalises expired games with a timed-out question even if the host was disconnected', () => {
    const g = timed();
    g.timeoutVersion = 1;
    act(g, 'start', 0);
    const final = finalTimeoutResults(g, t + inactivityMs);
    expect(final.state.phase).toBe('ended');
    expect(final.state.completed).toBe(1);
    expect(final.state.questionTimes?.q1).toMatchObject({ outcome: 'timed-out', elapsedMs: 10000 });
  });
});
