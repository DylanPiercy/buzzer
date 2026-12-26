import { type Game, type Team, type Player, roster, joiningOpen } from '../../game';
import { html, esc, disabled, selected } from '../html';
import { copyRow, joinLink, qr } from './qr';
import { connectedDisplays } from '../../display-presence';
import { type AppContext } from '../../app/context';

/** Reusable invitations, player lists, connected displays and competitor availability. */
export const online = (context: AppContext, playerId: string) =>
  !!Object.keys(context.state.game?.presence?.[playerId] ?? {}).length;

export const names = (g: Game) => ({ ...g.state.competitors, ...roster(g.players, g.teams, g.settings) });

export function invite(context: AppContext, g: Game, display = false) {
  if (!joiningOpen(g)) return '';
  return html`<section class="panel invite">
    <div>
      <h2>Join the quiz</h2>
      <div class="join-code">${esc(g.code)}</div>
      <p>Enter this code or scan the QR code.</p>
      ${!display ? copyRow(joinLink(g.code), 'Copy link') : ''}
    </div>
    ${qr(context, g.code)}
  </section>`;
}

/** The same membership controls and indicators appear across lobby screens. */
export function teamOptions(teams: [string, Team][], selectedId?: string) {
  return teams
    .map(([id, team]) => html`<option value="${esc(id)}" ${selected(id === selectedId)}>${esc(team.name)}</option>`)
    .join('');
}

export function presenceIndicator(context: AppContext, playerId: string) {
  const present = online(context, playerId);
  return html`<span
    class="presence ${present ? 'present' : ''}"
    title="${present ? 'Connected' : 'Disconnected'}"
  ></span>`;
}

export function playerList(context: AppContext, g: Game, editable: boolean) {
  const appState = context.state;
  const teams = Object.entries(g.teams ?? {});
  const players = Object.entries(g.players ?? {});
  const off = appState.busy || !appState.connected;
  const teamMode = g.settings.mode === 'teams';

  const playerRow = ([pid, player]: [string, Player]) => {
    const missingTeam = !player.teamId || !g.teams?.[player.teamId];
    const assignment =
      editable && teamMode && teams.length
        ? html`<select aria-label="Team for ${esc(player.name)}" data-move="${esc(pid)}" ${disabled(off)}>
            ${missingTeam ? '<option value="" disabled selected>Assign team</option>' : ''}
            ${teamOptions(teams, player.teamId)}
          </select>`
        : '';
    const teamLabel =
      !editable && teamMode
        ? html`<span class="muted">${esc(g.teams?.[player.teamId ?? '']?.name ?? 'Unassigned')}</span>`
        : '';
    const remove = editable
      ? html`<button
          type="button"
          class="text-button"
          data-remove-player="${esc(pid)}"
          aria-label="Remove ${esc(player.name)}"
          ${disabled(off)}
        >
          Remove
        </button>`
      : '';
    return html`<li class="person">
      ${presenceIndicator(context, pid)}
      <span>${esc(player.name)}</span>
      ${assignment}${teamLabel}${remove}
    </li>`;
  };

  const teamRow = ([tid, team]: [string, Team]) => {
    const members = players.filter(([, player]) => player.teamId === tid);
    return html`<li class="person">
      <span>${esc(team.name)}</span>
      <span class="muted">${members.length} members</span>
      <button type="button" class="text-button" data-rename-team="${esc(tid)}" ${disabled(off)}>Rename</button>
      <button type="button" class="text-button" data-remove-team="${esc(tid)}" ${disabled(off || members.length > 0)}>
        Remove
      </button>
    </li>`;
  };

  const teamEditor =
    editable && teamMode
      ? html`<h3>Teams</h3>
          <ul class="people">
            ${teams.map(teamRow).join('') || '<li class="muted">Create at least two teams.</li>'}
          </ul>
          <form data-form="team" class="inline-form">
            <input
              name="teamName"
              aria-label="Team name"
              maxlength="32"
              placeholder="New team name"
              value="${esc(appState.draftTeamName)}"
              required
            />
            <button class="button" ${disabled(off)}>Add team</button>
          </form>`
      : '';

  return html`<section class="panel">
    <div class="section-heading">
      <h2>Players</h2>
      <span class="count"
        >${players.length} joined · ${players.filter(([pid]) => online(context, pid)).length} online</span
      >
    </div>
    <ul class="people">
      ${players.map(playerRow).join('') || '<li class="muted empty">No players yet</li>'}
    </ul>
    ${teamEditor}
  </section>`;
}

export function displayConnections(context: AppContext, g: Game) {
  const appState = context.state;
  const displays = connectedDisplays(g.displays);
  const rows = displays
    .map(
      (display) =>
        html`<li class="person">
          <span class="presence present" aria-label="Connected"></span>
          <span>${esc(display.name)}</span>
          <button
            type="button"
            class="button small danger-outline"
            data-remove-display="${esc(display.id)}"
            aria-label="Remove ${esc(display.name)}"
            ${disabled(appState.busy || !appState.connected)}
          >
            Remove
          </button>
        </li>`,
    )
    .join('');

  return html`<section class="panel display-connections">
    <div class="section-heading">
      <h2>Connected displays</h2>
      <span class="count">${displays.length} connected</span>
    </div>
    ${
      displays.length
        ? html`<ul class="people">
            ${rows}
          </ul>`
        : '<p class="muted">No displays connected.</p>'
    }
  </section>`;
}

export function availability(context: AppContext, g: Game, showMembers = false) {
  const rows = Object.values(names(g));
  return html`<section class="panel">
    <h2>${g.settings.mode === 'teams' ? 'Teams' : 'Players'}</h2>
    <ul class="status-list">
      ${
        rows
          .map((c) => {
            const out = !!g.state.excluded?.[c.id],
              active = g.state.buzz?.competitorId === c.id || g.state.finalCompetitor === c.id;
            const pending = !g.state.competitors?.[c.id];
            const judgement =
              g.state.phase === 'judged' && g.state.judgement?.competitorId === c.id
                ? g.state.judgement.result
                : undefined;
            const waiting = g.state.phase === 'judged' && !out && !judgement;
            const members =
              g.settings.mode === 'teams' ? Object.entries(g.players ?? {}).filter(([, p]) => p.teamId === c.id) : [];
            const present =
              g.settings.mode === 'teams' ? members.some(([pid]) => online(context, pid)) : online(context, c.id);
            const memberNames =
              showMembers && g.settings.mode === 'teams' && members.length
                ? html`<small class="team-members">${members.map(([, p]) => esc(p.name)).join(' · ')}</small>`
                : '';
            return html`<li data-display-competitor="${esc(c.id)}">
              <span>${esc(c.name)}${!present ? ' <small class="muted">· Offline</small>' : ''}${memberNames}</span
              ><span
                class="pill ${judgement === 'correct' ? 'ready' : judgement === 'incorrect' || out ? 'out' : active ? 'active' : pending || waiting ? 'pending' : 'ready'}"
                >${judgement === 'correct' ? 'Correct' : judgement === 'incorrect' ? 'Incorrect' : out ? 'Eliminated' : active ? 'Answering' : pending ? 'Next question' : waiting ? 'Waiting' : 'Eligible'}</span
              >
            </li>`;
          })
          .join('') || '<li class="muted">No competitors yet</li>'
      }
    </ul>
  </section>`;
}
