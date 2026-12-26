import { type Game, roster, questionResolved, canUndo, statistics, joiningOpen } from '../../game';
import { html, btn, esc } from '../html';
import { canStartGame, hostActionsBlocked } from '../../app/guards';
import { invite, playerList, displayConnections, availability } from '../components/roster';
import { copyRow, routeLink } from '../components/qr';
import { settings } from '../components/settings';
import { stage } from '../components/question';
import { scoreTable } from './results';
import { type AppContext } from '../../app/context';

/** Host lobby and live quiz controls. */
export function hostLobby(context: AppContext, g: Game) {
  const appState = context.state;
  const count = Object.keys(roster(g.players, g.teams, g.settings)).length;
  const unassigned =
    g.settings.mode === 'teams' && Object.values(g.players ?? {}).some((p) => !p.teamId || !g.teams?.[p.teamId]);
  return html`<div class="page-heading">
      <div>
        <span class="eyebrow">GAME LOBBY</span>
        <h1>Get everyone in.</h1>
      </div>
      <div class="toolbar">
        ${btn('Close game', 'close-lobby', 'danger-outline', appState.busy || !appState.connected)}${btn('Start game →', 'start', 'primary', !canStartGame(context, g))}
      </div>
    </div>
    <p class="muted">
      ${count} competing ${g.settings.mode === 'teams' ? 'teams' : 'players'} · At least two
      required.${unassigned ? ' Assign all players to teams before starting.' : ''}
    </p>
    <div class="columns">
      <div class="stack">${invite(context, g)}${playerList(context, g, true)}</div>
      <div class="stack">
        <section class="panel">
          <h2>Big screen</h2>
          <p>On the TV, choose Open a display to show the pairing QR code.</p>
          <div class="toolbar">
            ${btn('Scan display QR', 'scan-display', 'primary', appState.busy || !appState.connected)}<a
              class="button"
              target="_blank"
              rel="noopener"
              href="/display/${appState.id}"
              >Open display ↗</a
            >
          </div>
          ${copyRow(routeLink('display', appState.id), 'Copy URL')}
        </section>
        ${displayConnections(context, g)}${settings(context, g)}
      </div>
    </div>`;
}

export function hostGame(context: AppContext, g: Game) {
  const appState = context.state;
  const off = hostActionsBlocked(context);
  const judged = g.state.phase === 'judged';
  return html`<div class="page-heading">
      <div>
        <span class="eyebrow">LIVE GAME · ${esc(g.code)}</span>
        <h2>Host controls</h2>
      </div>
      <div class="toolbar host-display-actions">
        ${btn(appState.liveSettingsOpen ? 'Close settings' : 'Edit game settings', 'edit-game-settings', 'small', appState.busy || (appState.liveSettingsOpen && (appState.settingsSaving || appState.settingsEdits.pending)))}${btn('Scan display QR', 'scan-display', 'small', appState.busy || !appState.connected)}<a
          class="button small"
          target="_blank"
          rel="noopener"
          href="/display/${appState.id}"
          >Open display ↗</a
        >
      </div>
    </div>
    ${stage(context, g, true)}
    <section class="toolbar">
      ${judged ? (!questionResolved(g.state) ? btn('Skip to next question', 'next', '', off) : '') : btn('Next question', 'next', '', off)}${btn('Restart question', 'restart', '', off)}${btn(judged ? 'Undo judgement' : 'Undo last action', 'undo', '', off || !canUndo(g.state))}${judged ? '' : btn(g.state.phase === 'paused' ? 'Resume' : 'Pause', g.state.phase === 'paused' ? 'resume' : 'pause', '', off)}${btn('End game', 'end', 'danger-outline', off)}
    </section>
    ${appState.liveSettingsOpen ? settings(context, g) : ''}
    <div class="columns">${availability(context, g)}${scoreTable(statistics(g))}</div>
    ${joiningOpen(g) ? invite(context, g) : ''}${displayConnections(context, g)}`;
}
