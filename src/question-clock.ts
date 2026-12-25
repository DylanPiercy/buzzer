import type { Settings, StateCore } from './game';

export const minQuestionLimitSeconds = 10;
export const maxQuestionLimitSeconds = 120;
export const questionWarningMs = 5000;

export interface QuestionClock {
  elapsedMs: number;
  openedAt?: number;
  // Snapshot the limit for this question; settings edits apply to the next question or restart.
  limitMs?: number;
}
export interface QuestionTiming {
  question: number;
  elapsedMs: number;
  outcome: 'correct' | 'unanswered' | 'skipped' | 'timed-out';
  competitorName?: string;
}

/** Only count time during open buzzer windows; acceptedAt is a server timestamp. */
export function questionElapsedMs(state: StateCore, now: number): number | undefined {
  const clock = state.questionClock;
  if (!clock) return undefined;
  if (clock.openedAt === undefined) return clock.elapsedMs;
  // Older clients may have submitted an untimed buzz without an acceptance
  // timestamp. Never invent a response time for that question.
  const end = state.buzz ? state.buzz.acceptedAt : now;
  if (end === undefined) return undefined;
  const elapsed = clock.elapsedMs + Math.max(0, end - clock.openedAt);
  return clock.limitMs === undefined ? elapsed : Math.min(clock.limitMs, elapsed);
}
export function questionClockRunning(state: StateCore): boolean {
  return state.phase === 'open' && !state.buzz && state.questionClock?.openedAt !== undefined;
}
export function questionLimitMs(settings: Settings): number | undefined {
  const seconds = settings.questionTimeLimitSeconds ?? 0;
  if (
    !settings.questionTimerEnabled ||
    !Number.isInteger(seconds) ||
    seconds < minQuestionLimitSeconds ||
    seconds > maxQuestionLimitSeconds
  )
    return undefined;
  return seconds * 1000;
}
export function questionRemainingMs(state: StateCore, now: number): number | undefined {
  const limit = state.questionClock?.limitMs;
  const elapsed = questionElapsedMs(state, now);
  return limit === undefined || elapsed === undefined ? undefined : Math.max(0, limit - elapsed);
}
export function questionTimeoutDue(state: StateCore, now: number): boolean {
  return questionClockRunning(state) && questionRemainingMs(state, now) === 0;
}
export function questionClockText(state: StateCore, now: number): string {
  const remaining = questionRemainingMs(state, now);
  // Round a running countdown up so it never displays zero before expiry.
  return remaining === undefined
    ? formatQuestionTime(questionElapsedMs(state, now))
    : formatQuestionTime(Math.ceil(remaining / 100) * 100);
}
export function freezeQuestionClock(state: StateCore, now: number): void {
  const elapsed = questionElapsedMs(state, now);
  if (elapsed === undefined) delete state.questionClock;
  else {
    const limitMs = state.questionClock?.limitMs;
    state.questionClock = { elapsedMs: elapsed, ...(limitMs === undefined ? {} : { limitMs }) };
  }
}
export function resumeQuestionClock(state: StateCore, now: number): void {
  if (state.questionClock && state.phase === 'open' && !state.buzz) state.questionClock.openedAt = now;
}
export function recordQuestionTiming(
  state: StateCore,
  outcome: QuestionTiming['outcome'],
  competitorName?: string,
): void {
  const elapsedMs = state.questionClock?.elapsedMs;
  if (elapsedMs === undefined) return;
  state.questionTimes = {
    ...state.questionTimes,
    [`q${state.question}`]: {
      question: state.question,
      elapsedMs,
      outcome,
      ...(competitorName ? { competitorName } : {}),
    },
  };
}
export function clearQuestionTiming(state: StateCore, settings: Settings): void {
  if (state.questionTimes) delete state.questionTimes[`q${state.question}`];
  if (!settings.questionTimerEnabled) {
    delete state.questionClock;
    return;
  }
  const limitMs = questionLimitMs(settings);
  state.questionClock = { elapsedMs: 0, ...(limitMs === undefined ? {} : { limitMs }) };
}
export function timingStatistics(state: StateCore) {
  const questions = Object.values(state.questionTimes ?? {}).sort((a, b) => a.question - b.question);
  const correct = questions.filter((q) => q.outcome === 'correct');
  const sorted = [...correct].sort((a, b) => a.elapsedMs - b.elapsedMs || a.question - b.question);
  const average = (items: QuestionTiming[]) =>
    items.length ? items.reduce((sum, q) => sum + q.elapsedMs, 0) / items.length : undefined;
  return {
    questions,
    fastest: sorted[0],
    slowest: sorted.at(-1),
    averageCorrectMs: average(correct),
    averageQuestionMs: average(questions),
  };
}
export function formatQuestionTime(ms: number | undefined): string {
  if (ms === undefined) return '—';
  const tenths = Math.floor(Math.max(0, ms) / 100);
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')}.${tenths % 10}`;
}
