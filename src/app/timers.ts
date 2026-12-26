import { type Game, answerRemainingMs } from '../game';
import * as api from '../firebase';
import {
  questionClockRunning,
  questionRemainingMs,
  questionTimeoutDue,
  questionClockText,
  questionWarningMs,
} from '../question-clock';
import { playCountdownCue, activeAudio } from './media';
import { playGameSound } from '../game-sounds';
import { showDisplayEffect } from '../display-effects';
import { type AppContext } from './context';

/** Update clocks without rebuilding the current screen, and commit question timeouts. */
// The host commits a single timeout transaction. Generation and server-side buzz
// validation settle races with the last accepted buzz, even across host tabs.
export function resolveQuestionTimeout(context: AppContext, g: Game, key: string) {
  const appState = context.state;
  if (appState.role !== 'host' || g.owner !== appState.uid || appState.busy || !appState.connected) return;
  const existing = appState.questionTimeoutAttempt;
  if (existing?.key === key && (existing.pending || Date.now() < existing.retryAt)) return;
  const attempt = { key, pending: true, retryAt: 0 };
  appState.questionTimeoutAttempt = attempt;
  void api
    .hostAction(appState.id, g, 'question-timeout')
    .catch(() => {
      /* A last-second buzz, clock offset or disconnect can win. Retry on a fresh snapshot. */
    })
    .finally(() => {
      attempt.pending = false;
      attempt.retryAt = Date.now() + 500;
    });
}

export function tickQuestionClock(context: AppContext) {
  const appState = context.state;
  const g = appState.game,
    time = api.now();
  if (!g || !appState.connected || !questionClockRunning(g.state) || g.expiresAt <= time) {
    appState.questionCountdownCues.reset();
    appState.shownExpiredQuestion = '';
    return;
  }
  const remaining = questionRemainingMs(g.state, time);
  const key = appState.routeEpoch + ':' + appState.id + ':' + g.state.generation;
  if (questionTimeoutDue(g.state, time)) {
    appState.questionCountdownCues.reset();
    if (appState.shownExpiredQuestion !== key) {
      appState.shownExpiredQuestion = key;
      if (appState.role === 'host' || appState.role === 'display' || appState.role === 'player') context.render();
    }
    resolveQuestionTimeout(context, g, key);
    return;
  }
  if (appState.shownExpiredQuestion === key) {
    appState.shownExpiredQuestion = '';
    context.render();
  }
  const clock = context.root.querySelector<HTMLElement>('[data-question-clock]');
  if (clock) {
    const value = clock.querySelector<HTMLElement>('[data-question-time]');
    const text = questionClockText(g.state, time);
    if (value && value.textContent !== text) value.textContent = text;
    clock.classList.toggle('urgent', remaining !== undefined && remaining <= questionWarningMs);
  }
  if (
    (appState.role === 'host' || appState.role === 'display') &&
    appState.effectsBaseline &&
    remaining !== undefined &&
    remaining <= questionWarningMs
  ) {
    const cue = appState.questionCountdownCues.update(key, remaining);
    if (cue === 'tick' && g.settings.countdownSoundEffects !== false) playCountdownCue(context, remaining);
  } else appState.questionCountdownCues.reset();
}

export function tickAnswerTimer(context: AppContext) {
  const appState = context.state;
  const g = appState.game;
  if (!g) {
    appState.countdownCues.reset();
    return;
  }
  const time = api.now(),
    remaining = answerRemainingMs(g.state, g.settings, time);
  if (remaining === undefined) {
    appState.countdownCues.reset();
    return;
  }
  const seconds = Math.ceil(remaining / 1000);
  const timer = context.root.querySelector<HTMLElement>('[data-answer-timer]');
  if (timer) {
    timer.classList.toggle('urgent', seconds <= 3);
    const label = timer.querySelector<HTMLElement>('[data-answer-label]');
    const value = timer.querySelector<HTMLElement>('[data-answer-seconds]');
    const progress = timer.querySelector<HTMLProgressElement>('progress');
    const text = g.state.phase === 'paused' ? 'Timer paused' : seconds === 0 ? 'Time is up' : 'Time to answer';
    if (label && label.textContent !== text) label.textContent = text;
    if (value && value.textContent !== seconds + 's') value.textContent = seconds + 's';
    if (progress) progress.value = remaining;
  }
  // Only host/display audio plays, avoiding simultaneous ticking on every player's phone.
  if (
    (appState.role !== 'host' && appState.role !== 'display') ||
    !appState.connected ||
    !appState.effectsBaseline ||
    g.state.phase !== 'open' ||
    g.expiresAt <= time
  ) {
    appState.countdownCues.reset();
    return;
  }
  const cue = appState.countdownCues.update(appState.id + ':' + g.state.generation, remaining);
  if (cue === 'timeout') {
    if (g.settings.countdownSoundEffects !== false) playGameSound(activeAudio(context), 'timeout');
    if (appState.role === 'display' && g.settings.displayAnimations !== false)
      showDisplayEffect(context.root, { kind: 'timeout' });
  } else if (cue === 'tick' && g.settings.countdownSoundEffects !== false) playCountdownCue(context, remaining);
}
