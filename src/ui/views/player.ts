import { type Game, playerAdmission, joiningClosedMessage, competitorId, canBuzz, questionResolved } from '../../game';
import { html, esc, disabled, btn } from '../html';
import { results } from './results';
import * as api from '../../firebase';
import { questionTimeoutDue } from '../../question-clock';
import { answerTimer } from '../components/question';
import { teamOptions } from '../components/roster';
import { type AppContext } from '../../app/context';

/** Player registration, lobby controls and buzzer screen. */
export function joinPlayer(context: AppContext, g: Game) {
  const appState = context.state;
  const teams = Object.entries(g.teams ?? {});
  const admission = playerAdmission(g, appState.uid);
  if (admission === 'host')
    return '<section class="panel narrow"><h1>You are the host</h1><p>Use a different browser profile or device to join as a player.</p></section>';
  if (admission === 'closed')
    return html`<section class="panel narrow">
      <h1>Joining closed</h1>
      <p>${esc(joiningClosedMessage(g))}</p>
      <a class="button" href="/" data-nav="/">Back to home</a>
    </section>`;
  return html`<section class="panel narrow">
    <span class="eyebrow">GAME ${esc(g.code)}</span>
    <h1>${g.state.phase === 'lobby' ? 'Join Lobby' : 'Join Quiz'}</h1>
    <form data-form="player">
      <label
        >Your name<input
          name="playerName"
          maxlength="32"
          autocomplete="nickname"
          value="${esc(appState.draftName)}"
          required /></label
      >${
        g.settings.mode === 'teams'
          ? html`<label
              >Your team<select name="playerTeam" required>
                <option value="">Choose a team</option>
                ${teamOptions(teams, appState.draftTeam)}
              </select></label
            >`
          : ''
      }<button
        class="button primary"
        ${disabled(appState.busy || !appState.connected || (g.settings.mode === 'teams' && !teams.length))}
      >
        Join game →
      </button>
    </form>
    ${g.settings.mode === 'teams' && !teams.length ? '<p class="muted">Waiting for the host to create teams.</p>' : ''}
  </section>`;
}

export function playerLobbyControls(context: AppContext, g: Game) {
  const appState = context.state;
  const p = g.players?.[appState.uid];
  const lobby = g.state.phase === 'lobby';
  const teams = lobby && g.settings.mode === 'teams' ? Object.entries(g.teams ?? {}) : [];
  const off = appState.busy || !appState.connected;
  const canChangeTeam = teams.some(([tid]) => tid !== p?.teamId);
  return html`<div class="toolbar">
      ${lobby && g.nameIndexVersion === 1 ? btn('Change name', 'change-name', 'small', off) : ''}${teams.length ? btn('Change team', 'change-team', 'small', off || !canChangeTeam) : ''}${btn('Leave game', 'leave-game', 'small')}
    </div>
    ${
      appState.teamEditorOpen && lobby && teams.length
        ? html`<form data-form="change-team" class="panel team-editor">
            <label
              >Choose your team<select name="newTeam" required ${disabled(off)}>
                <option value="">Choose a team</option>
                ${teamOptions(teams, appState.draftTeamChange)}
              </select></label
            >
            <div class="toolbar">
              <button
                class="button primary small"
                ${disabled(off || !teams.some(([tid]) => tid === appState.draftTeamChange && tid !== p?.teamId))}
              >
                Save team</button
              >${btn('Cancel', 'cancel-team', 'small', appState.busy)}
            </div>
          </form>`
        : ''
    }`;
}

export function playerView(context: AppContext, g: Game) {
  const appState = context.state;
  const p = g.players?.[appState.uid];
  if (!p) return joinPlayer(context, g);
  const s = g.state,
    cid = competitorId(appState.uid, p, g.settings);
  if (s.phase === 'ended') return results(context, g, false);
  let label = 'WAITING',
    description = 'Waiting for the host to start.',
    style = 'waiting';
  const ready = appState.connected && !appState.busy && canBuzz(s, appState.uid, p, g.settings, api.now());
  if (!appState.connected) {
    const status = appState.recovery.status(Date.now());
    label = status === 'lost' ? 'OFFLINE' : status === 'syncing' ? 'SYNCING' : 'RECONNECTING';
    description = 'Your place in the game is saved. Please wait for the connection to recover.';
    style = 'waiting';
  } else if (s.phase === 'paused') {
    label = 'PAUSED';
    description = 'Waiting for the host to resume.';
  } else if (questionTimeoutDue(s, api.now())) {
    label = 'TIME’S UP';
    description = 'The question time has expired. Waiting for the next question.';
    style = 'eliminated';
  } else if (cid && s.excluded?.[cid]) {
    label = 'ELIMINATED';
    description = 'You can try again on the next question.';
    style = 'eliminated';
  } else if (s.phase === 'judged') {
    label = 'WAITING';
    description = questionResolved(s) ? 'Waiting for the next question.' : 'Waiting for the host to continue.';
  } else if (s.phase === 'final' && s.finalCompetitor === cid) {
    label = 'YOUR TURN';
    description = 'Give your answer to the host. No buzz needed.';
    style = 'answering';
  } else if (s.buzz && s.buzz.playerId === appState.uid) {
    label = 'YOU BUZZED';
    description = 'Give your answer to the host.';
    style = 'answering';
  } else if (s.buzz && s.buzz.competitorId === cid) {
    label = 'YOUR TEAM';
    description = 'Your team is answering.';
    style = 'answering';
  } else if (s.phase === 'open' && cid && !s.competitors?.[cid]) {
    label = 'WAITING';
    description = 'You will be eligible from the next question.';
  } else if (ready) {
    label = 'BUZZ';
    description = 'Tap when you know the answer.';
    style = 'ready';
  } else if (appState.busy) {
    label = 'SENDING';
    description = 'Waiting for confirmation…';
  } else if (s.phase !== 'lobby') {
    label = 'LOCKED';
    description = 'Waiting for the current answer.';
  }
  return html`<section class="player-view">
    <div class="player-heading">
      <span class="eyebrow">${s.phase === 'lobby' ? 'LOBBY' : `QUESTION ${s.question}`}</span>
      <h1>${esc(p.name)}</h1>
      ${g.settings.mode === 'teams' ? html`<p>${esc(g.teams?.[p.teamId ?? '']?.name ?? 'No team')}</p>` : ''}
    </div>
    <button type="button" data-action="buzz" class="buzzer ${style}" ${disabled(!ready)}>
      <span class="buzzer-label">${label}</span>
    </button>
    <p class="player-status" role="status">${description}</p>
    ${s.buzz && (s.buzz.playerId === appState.uid || s.buzz.competitorId === cid) ? answerTimer(g) : ''}${playerLobbyControls(context, g)}
  </section>`;
}
