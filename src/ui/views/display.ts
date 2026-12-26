import { type Game, statistics, joiningOpen } from '../../game';
import { html, esc, btn } from '../html';
import { online, invite, playerList, availability, presenceIndicator } from '../components/roster';
import { connectedDisplays } from '../../display-presence';
import { results, scoreTable } from './results';
import { stage } from '../components/question';
import { type AppContext } from '../../app/context';

/** Read-only big-screen game and lobby views. */
export function displayLobbyTeams(context: AppContext, g: Game) {
  const players = Object.entries(g.players ?? {}),
    teams = Object.entries(g.teams ?? {});
  const group = (name: string, members: typeof players) =>
    html`<section class="lobby-team">
      <div class="section-heading">
        <h3>${esc(name)}</h3>
        <span class="count">${members.length} ${members.length === 1 ? 'player' : 'players'}</span>
      </div>
      <ul class="people">
        ${members.map(([pid, p]) => html`<li class="person">${presenceIndicator(context, pid)}<span>${esc(p.name)}</span></li>`).join('') || '<li class="muted">No players yet</li>'}
      </ul>
    </section>`;
  const unassigned = players.filter(([, p]) => !p.teamId || !g.teams?.[p.teamId]);
  const groups = teams.map(([tid, t]) =>
    group(
      t.name,
      players.filter(([, p]) => p.teamId === tid),
    ),
  );
  if (unassigned.length) groups.push(group('Unassigned', unassigned));
  return html`<section class="panel">
    <div class="section-heading">
      <h2>Teams</h2>
      <span class="count"
        >${players.length} joined · ${players.filter(([pid]) => online(context, pid)).length} online</span
      >
    </div>
    ${groups.length ? html`<div class="lobby-team-grid">${groups.join('')}</div>` : '<p>Waiting for the host to create teams.</p>'}
  </section>`;
}

export function displaySoundButton(context: AppContext) {
  const appState = context.state;
  const label = appState.displayAudio.enabled ? 'Disable sound' : 'Enable sound';
  return html`<button
    type="button"
    class="button small"
    data-action="sound"
    aria-pressed="${appState.displayAudio.enabled}"
  >
    ${label}
  </button>`;
}

export function displayView(context: AppContext, g: Game) {
  const appState = context.state;
  const name = connectedDisplays(g.displays).find((d) => d.id === appState.displayConnection?.id)?.name;
  if (g.state.phase === 'ended')
    return html`<div class="page-heading">
        <span class="eyebrow">${esc(name ?? 'Quiz display')}</span>
        <div class="toolbar">${displaySoundButton(context)}${btn('Leave display', 'leave-display', 'small')}</div>
      </div>
      ${results(context, g, false)}`;
  const lobby = g.state.phase === 'lobby';
  const content = lobby
    ? html`<div class="columns${g.settings.mode === 'teams' ? ' display-lobby' : ''}">
        ${invite(context, g, true)}
        ${g.settings.mode === 'teams' ? displayLobbyTeams(context, g) : playerList(context, g, false)}
      </div>`
    : html`<div class="columns">${availability(context, g, true)} ${scoreTable(statistics(g))}</div>`;
  return html`<div class="page-heading">
      <div>
        <span class="eyebrow">${esc(name ?? 'Quiz display')}</span>
        <h2>${g.state.phase === 'lobby' ? 'Join the game' : `Game ${esc(g.code)}`}</h2>
      </div>
      <div class="toolbar">
        ${displaySoundButton(context)}${btn('Full screen', 'fullscreen', 'small')}${btn('Leave display', 'leave-display', 'small')}
      </div>
    </div>
    ${lobby ? '' : stage(context, g)} ${content} ${!lobby && joiningOpen(g) ? invite(context, g, true) : ''}`;
}
