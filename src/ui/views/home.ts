import * as api from '../../firebase';
import { html, btn, esc, disabled, selected } from '../html';
import { qrImage, routeLink } from '../components/qr';
import { type AppContext } from '../../app/context';

/** Home, join and display-pairing screens. */
export function home(context: AppContext) {
  const appState = context.state;
  const sessions = api.hostedRooms(appState.uid);
  return html`<section class="hero">
      <h1>Ready to <em>buzz in?</em></h1>
      <p>The live buzzer for your next quiz night.</p>
    </section>
    <div class="home-grid">
      <section class="panel home-card">
        <h2>Host a game</h2>
        <p>Create a room, invite players and run the quiz.</p>
        ${btn('Create game →', 'create', 'primary', appState.busy || !appState.connected)}
      </section>
      <section class="panel home-card">
        <h2>Join a game</h2>
        <p>Enter the six-digit code from your quiz host.</p>
        <form data-form="join-code">
          <label class="sr-only" for="code">Game code</label
          ><input
            id="code"
            name="code"
            type="text"
            inputmode="numeric"
            pattern="[0-9]{6}"
            maxlength="6"
            placeholder="000000"
            value="${esc(appState.draftCode)}"
            required
            autocomplete="off"
            class="code-input"
          /><button class="button primary" ${disabled(appState.busy || !appState.connected)}>Join game →</button>
        </form>
      </section>
      <section class="panel home-card display-home">
        <h2>Open a display</h2>
        <p>Show the live game on a TV or projector without joining as a player.</p>
        <a class="button" href="/display" data-nav="/display">Open display →</a>
      </section>
    </div>
    ${
      sessions.length
        ? html`<section class="panel resume">
            <h2>Your recent games</h2>
            ${sessions
              .map(
                (r) =>
                  html`<div class="session">
                    <span>Game ${esc(r.code)}</span>
                    <div class="session-actions">
                      <a class="button small" href="/stats/${esc(r.id)}" data-nav="/stats/${esc(r.id)}">View stats</a
                      ><button
                        type="button"
                        class="button small danger-outline"
                        data-action="delete-history"
                        data-room="${esc(r.id)}"
                        aria-label="Delete game ${esc(r.code)} from recent games"
                      >
                        Delete
                      </button>
                    </div>
                  </div>`,
              )
              .join('')}
          </section>`
        : ''
    }`;
}

export function joinPanel(context: AppContext) {
  const appState = context.state;
  return html`<section class="panel narrow">
    <h1>Join a game</h1>
    <form data-form="join-code">
      <label for="code">Game code</label
      ><input
        id="code"
        name="code"
        inputmode="numeric"
        pattern="[0-9]{6}"
        maxlength="6"
        value="${esc(appState.draftCode)}"
        required
      /><button class="button primary" ${disabled(appState.busy || !appState.connected)}>Find game</button>
    </form>
  </section>`;
}

export function displayEntry(context: AppContext) {
  const appState = context.state;
  return html`<section class="panel narrow">
    <h1>Open a display</h1>
    <form data-form="display-code">
      <label for="code">Game code</label
      ><input
        id="code"
        name="code"
        inputmode="numeric"
        pattern="[0-9]{6}"
        maxlength="6"
        value="${esc(appState.draftCode)}"
        required
        autocomplete="off"
        class="code-input"
      /><button class="button primary" ${disabled(appState.busy || !appState.connected)}>Open display</button>
    </form>
    <div class="pair-option"><a class="button" data-nav="/display" href="/display">Back to QR pairing</a></div>
  </section>`;
}

export function displayPair(context: AppContext) {
  const appState = context.state;
  const alternatives =
    '<div class="toolbar pair-actions"><a class="button" data-nav="/display-code" href="/display-code">Enter game code instead</a><a class="button" data-nav="/" href="/">Cancel</a></div>';
  if (appState.loading)
    return html`<section class="panel pair-screen">
      <h1>Pair your display</h1>
      <p role="status">Generating QR code…</p>
      ${alternatives}
    </section>`;
  if (appState.pairExpired || !appState.pairToken)
    return html`<section class="panel narrow">
      <h1>Pair your display</h1>
      <p>This pairing code is no longer available.</p>
      ${btn('Generate new QR code', 'new-pair', 'primary', !appState.connected)}${alternatives}
    </section>`;
  return html`<section class="panel pair-screen">
    <h1>Pair your display</h1>
    <p>On your host screen, select Scan display QR and point the camera at this code.</p>
    <div class="pair-qr">${qrImage(context, routeLink('pair', appState.pairToken), 'Scan to pair this display')}</div>
    <p role="status">${appState.connected ? 'Waiting for the host to connect…' : 'Waiting for connection…'}</p>
    <p class="muted">The QR code is valid for five minutes and can only be used once.</p>
    ${alternatives}
  </section>`;
}

export function confirmPair(context: AppContext) {
  const appState = context.state;
  if (appState.error && !/^[a-f0-9]{32}$/.test(appState.id))
    return '<section class="panel narrow"><h1>Invalid pairing link</h1><a class="button" data-nav="/" href="/">Back to home</a></section>';
  if (!appState.pairGames.length)
    return '<section class="panel narrow"><h1>Host required</h1><p>Only the host of an active game can pair this display. Open this QR link in the same browser that created the game.</p><a class="button" data-nav="/" href="/">Back to home</a></section>';
  return html`<section class="panel narrow">
    <h1>Connect a display</h1>
    <p>Choose your game to show on the TV.</p>
    <form data-form="pair-game">
      <label
        >Game<select name="pairGame">
          ${appState.pairGames.map((g) => html`<option value="${esc(g.id)}" ${selected(g.id === appState.pairGameId)}>Game ${esc(g.code)}</option>`).join('')}
        </select></label
      ><button class="button primary" ${disabled(appState.busy || !appState.connected)}>Connect display</button
      ><a class="button" data-nav="/" href="/">Cancel</a>
    </form>
  </section>`;
}
