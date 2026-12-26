import { type Game, answerRemainingMs, buzzAnswerDurationMs, questionResolved, eligible } from '../../game';
import * as api from '../../firebase';
import { html, btn, esc } from '../html';
import {
  questionElapsedMs,
  questionRemainingMs,
  questionClockRunning,
  questionWarningMs,
  questionTimeoutDue,
  questionClockText,
} from '../../question-clock';
import { hostActionsBlocked } from '../../app/guards';
import { names } from './roster';
import { type AppContext } from '../../app/context';

/** Shared question stage, stopwatch and answer countdown. */
export function answerTimer(g: Game) {
  const remaining = answerRemainingMs(g.state, g.settings, api.now());
  if (remaining === undefined) return '';
  const seconds = Math.ceil(remaining / 1000);
  return html`<div class="answer-timer ${seconds <= 3 ? 'urgent' : ''}" data-answer-timer role="timer">
    <span data-answer-label
      >${g.state.phase === 'paused' ? 'Timer paused' : seconds === 0 ? 'Time is up' : 'Time to answer'}</span
    ><strong data-answer-seconds>${seconds}s</strong
    ><progress
      aria-label="Answer time remaining"
      max="${buzzAnswerDurationMs(g.state, g.settings)}"
      value="${remaining}"
    ></progress>
  </div>`;
}

export function questionClock(context: AppContext, g: Game) {
  const appState = context.state;
  const time = api.now(),
    elapsed = questionElapsedMs(g.state, time);
  if (elapsed === undefined) return '';
  const remaining = questionRemainingMs(g.state, time);
  const running = appState.connected && questionClockRunning(g.state) && remaining !== 0;
  const urgent = remaining !== undefined && remaining <= questionWarningMs;
  const status = !appState.connected
    ? 'Syncing'
    : g.state.questionTimedOut || questionTimeoutDue(g.state, time)
      ? 'Time is up'
      : questionResolved(g.state)
        ? 'Complete'
        : running
          ? 'Running'
          : 'Paused';
  const label = remaining === undefined ? 'Question time' : 'Question time remaining';
  return html`<div
    class="question-clock ${running ? 'running' : ''} ${urgent ? 'urgent' : ''}"
    data-question-clock
    role="timer"
    aria-label="${label}"
    aria-live="off"
  >
    <div><span>${label}</span><small data-question-status>${status}</small></div>
    <strong data-question-time>${questionClockText(g.state, time)}</strong>
  </div>`;
}

export function stage(context: AppContext, g: Game, host = false) {
  const appState = context.state;
  const s = g.state,
    b = s.buzz;
  if (s.questionTimedOut || (appState.connected && questionTimeoutDue(s, api.now()))) {
    const committed = s.questionTimedOut === true;
    return html`<section class="stage stage-judged stage-incorrect">
      <span class="eyebrow">QUESTION ${s.question}</span>${questionClock(context, g)}
      <h1>Time’s up!</h1>
      <p class="judgement-result">
        ${committed ? 'All remaining competitors eliminated' : 'Buzzers closed · resolving question'}
      </p>
      <p>
        ${committed ? (host ? 'Read the next question, then open the buzzers.' : 'Waiting for the next question') : 'Waiting for the host to confirm the timeout.'}
      </p>
      ${host && committed ? html`<div class="decision">${btn('Next question →', 'next', 'primary', hostActionsBlocked(context))}</div>` : ''}
    </section>`;
  }
  if (s.phase === 'judged' && s.judgement) {
    const correct = s.judgement.result === 'correct',
      resolved = questionResolved(s);
    const final = !resolved && g.settings.skipFinalBuzz && eligible(s).length === 1;
    const name = names(g)[s.judgement.competitorId]?.name ?? 'Competitor';
    const guidance = resolved
      ? correct
        ? 'Read the next question, then open the buzzers.'
        : 'No competitors remain. Read the next question, then open the buzzers.'
      : final
        ? 'One competitor remains. Continue to their answer without a buzz.'
        : 'When ready, reopen the buzzers for eligible competitors.';
    const label = resolved ? 'Next question →' : final ? 'Continue to final competitor →' : 'Reopen buzzers';
    return html`<section class="stage stage-judged ${correct ? 'stage-correct' : 'stage-incorrect'}">
      <span class="eyebrow">QUESTION ${s.question}</span>${questionClock(context, g)}
      <h1>${esc(name)}</h1>
      <p class="judgement-result">
        ${correct ? '✓ Correct answer' : !host && resolved ? '✕ Question unanswered' : '✕ Incorrect answer'}
      </p>
      <p>
        ${host ? guidance : resolved ? 'Waiting for the next question' : final ? 'Waiting for the final competitor' : 'Waiting for the host to reopen buzzers'}
      </p>
      ${host ? html`<div class="decision">${btn(label, resolved ? 'next' : 'reopen', 'primary', hostActionsBlocked(context))}</div>` : ''}
    </section>`;
  }
  let headline = 'Buzzers open',
    detail = 'Waiting for a buzz',
    cls = 'stage-ready';
  if (s.phase === 'paused') {
    headline = 'Game paused';
    detail = 'Waiting for the host';
    cls = 'stage-paused';
  } else if (b) {
    headline = names(g)[b.competitorId]?.name ?? 'Competitor';
    detail = g.settings.mode === 'teams' ? `${g.players?.[b.playerId]?.name ?? 'Player'} buzzed in` : 'Buzzed in';
    cls = 'stage-buzzed';
  } else if (s.phase === 'final') {
    headline = names(g)[s.finalCompetitor!]?.name ?? 'Final competitor';
    detail = 'Final competitor · no buzz needed';
    cls = 'stage-buzzed';
  }
  const decision =
    host && s.phase !== 'paused' && (b || s.phase === 'final')
      ? html`<div class="decision">
          ${btn('✓ Correct', 'correct', 'success', hostActionsBlocked(context))}
          ${btn('✕ Incorrect', 'incorrect', 'danger', hostActionsBlocked(context))}
          ${b ? btn('Dismiss buzz', 'dismiss', 'secondary', hostActionsBlocked(context)) : ''}
        </div>`
      : '';
  return html`<section class="stage ${cls}">
    <span class="eyebrow">QUESTION ${s.question}</span>${questionClock(context, g)}
    <h1>${esc(headline)}</h1>
    <p>${esc(detail)}</p>
    ${answerTimer(g)} ${decision}
  </section>`;
}
