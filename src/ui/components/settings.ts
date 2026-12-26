import { type Game, defaults } from '../../game';
import { html, esc, disabled, selected, checked } from '../html';
import { settingsStatus } from '../../app/settings';
import { maxQuestionLimitSeconds, minQuestionLimitSeconds } from '../../question-clock';
import { type AppContext } from '../../app/context';

/** Game settings form, used both in the lobby and during play. */
export function settings(context: AppContext, g: Game) {
  const appState = context.state;
  const s = g.settings,
    locked = g.state.phase !== 'lobby',
    mode = locked ? s.mode : appState.settingsEdits.value('mode', s.mode);
  const correct = appState.settingsEdits.value('correctPoints', String(s.correctPoints));
  const incorrect = appState.settingsEdits.value('incorrectPoints', String(s.incorrectPoints));
  const countdown = Number(appState.settingsEdits.value('answerTimeSeconds', String(s.answerTimeSeconds ?? 0)));
  const questionEnabled =
    appState.settingsEdits.value('questionTimerEnabled', s.questionTimerEnabled ?? false) === true;
  const questionLimit = appState.settingsEdits.value(
    'questionTimeLimitSeconds',
    String(s.questionTimeLimitSeconds ?? 0),
  );
  return html`<section class="panel">
    <div class="section-heading">
      <h2>Game settings</h2>
      <span
        class="settings-status ${appState.settingsEdits.hasInvalid || appState.settingsFailed ? 'settings-error' : ''}"
        data-settings-status
        role="status"
        >${esc(settingsStatus(context))}</span
      >
    </div>
    <form data-form="settings" class="settings">
      <label
        >Game mode<select name="mode" ${disabled(locked || appState.busy)}>
          <option value="teams" ${selected(mode === 'teams')}>Teams</option>
          <option value="individual" ${selected(mode === 'individual')}>Individual</option></select
        >${locked ? '<small>Game mode is locked after the quiz starts.</small>' : ''}</label
      >
      <div class="setting-points">
        <label
          >Correct answer points<input
            name="correctPoints"
            ${disabled(appState.busy)}
            type="number"
            min="0"
            max="100"
            step="1"
            value="${esc(correct)}"
            aria-invalid="${appState.settingsEdits.invalid('correctPoints')}"
            required /></label
        ><label
          >Incorrect answer points<input
            name="incorrectPoints"
            ${disabled(appState.busy)}
            type="number"
            min="-100"
            max="0"
            step="1"
            value="${esc(incorrect)}"
            aria-invalid="${appState.settingsEdits.invalid('incorrectPoints')}"
            required
        /></label>
      </div>
      <label
        >Answer countdown<select name="answerTimeSeconds" ${disabled(appState.busy)}>
          <option value="0" ${selected(countdown === 0)}>Off</option>
          ${Array.from({ length: 13 }, (_, i) => i + 3)
            .map(
              (seconds) =>
                html`<option value="${seconds}" ${selected(countdown === seconds)}>${seconds} seconds</option>`,
            )
            .join('')}</select
        ><small
          >Changes apply to the next buzz, not a countdown already in progress. The host still decides the
          answer.</small
        ></label
      ><label class="check-row"
        ><input
          name="questionTimerEnabled"
          type="checkbox"
          ${disabled(appState.busy)}
          ${checked(questionEnabled)}
        /><span>Enable question timer</span></label
      ><label
        >Maximum question time (seconds)<input
          name="questionTimeLimitSeconds"
          type="number"
          min="0"
          max="${maxQuestionLimitSeconds}"
          step="1"
          value="${esc(questionLimit)}"
          aria-invalid="${appState.settingsEdits.invalid('questionTimeLimitSeconds')}"
          ${disabled(appState.busy)}
          required
        /><small
          >When the question timer is enabled: 0 = stopwatch, ${minQuestionLimitSeconds}–${maxQuestionLimitSeconds} =
          countdown. Changes apply to the next question or a restart.</small
        ></label
      >${(
        [
          ['eliminateOnIncorrect', 'Eliminate on incorrect answer'],
          ['skipFinalBuzz', 'Skip final competitor’s buzz'],
          ['midGameJoin', 'Allow new players to join during the game'],
          ['sound', 'Buzzer sound (host and display)'],
          ['countdownSoundEffects', 'Countdown sound effects (host and display)'],
          ['gameSoundEffects', 'Game sound effects (display)'],
          ['displayAnimations', 'Display animations'],
        ] as const
      )
        .map(
          ([key, label]) =>
            html`<label class="check-row"
              ><input
                name="${key}"
                type="checkbox"
                ${disabled(appState.busy)}
                ${checked(appState.settingsEdits.value(key, s[key] ?? defaults[key] ?? false) === true)}
              /><span>${label}</span></label
            >`,
        )
        .join('')}<button
        type="button"
        class="button small"
        data-action="retry-settings"
        ${appState.settingsFailed ? '' : 'hidden'}
      >
        Retry</button
      >${locked ? html`<button type="button" class="button small" data-action="discard-settings" ${!appState.settingsSaving && appState.settingsEdits.pending && (appState.settingsFailed || appState.settingsEdits.hasInvalid) ? '' : 'hidden'}>Discard unsaved changes</button>` : ''}
    </form>
  </section>`;
}
