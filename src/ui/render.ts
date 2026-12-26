import { connectionMessage, shell } from './layout';
import { displayPair, home, joinPanel, displayEntry, confirmPair } from './views/home';
import { hostLobby, hostGame } from './views/host';
import { results } from './views/results';
import { timeoutReason, finalTimeoutResults } from '../game-timeout';
import * as api from '../firebase';
import { playerView } from './views/player';
import { displayView } from './views/display';
import { type AppContext } from '../app/context';

/** Render the active route while preserving form focus and connection announcements. */
export function render(context: AppContext) {
  const appState = context.state;
  const status = appState.recovery.status(Date.now());
  if (appState.renderedConnection !== status) {
    appState.renderedConnection = status;
    context.announcement.textContent = connectionMessage(status);
  }
  // Preserve unsaved form text and focus during incoming realtime updates.
  const active = context.root.contains(document.activeElement) ? document.activeElement : null;
  const focusedName = active instanceof HTMLInputElement || active instanceof HTMLSelectElement ? active.name : '';
  const cursor =
    active instanceof HTMLInputElement && ['text', 'search', 'tel', 'url', 'password'].includes(active.type)
      ? active.selectionStart
      : null;
  let content = '';
  if (appState.role === 'display-pair') content = displayPair(context);
  else if (appState.loading) content = '<div class="loading" role="status">Connecting to Buzzer…</div>';
  else if (appState.role === 'home') content = home(context);
  else if (appState.role === 'join') content = joinPanel(context);
  else if (appState.role === 'display-entry') content = displayEntry(context);
  else if (appState.role === 'pair') content = confirmPair(context);
  else if (!appState.game)
    content =
      '<section class="panel narrow"><h1>Game unavailable</h1><a href="/" data-nav="/" class="button">Back to home</a></section>';
  else if (appState.role === 'host')
    content =
      appState.game.state.phase === 'lobby'
        ? hostLobby(context, appState.game)
        : appState.game.state.phase === 'ended'
          ? results(context, appState.game, true)
          : hostGame(context, appState.game);
  else if (appState.role === 'stats')
    content = results(
      context,
      timeoutReason(appState.game, api.now()) ? finalTimeoutResults(appState.game, api.now()) : appState.game,
      false,
    );
  else if (appState.role === 'player') content = playerView(context, appState.game);
  else content = displayView(context, appState.game);
  context.root.innerHTML = shell(
    context,
    content,
    appState.role === 'display' ? 'display-container' : appState.role === 'player' ? 'player-container' : '',
  );
  if (focusedName) {
    const el = [...context.root.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input,select')].find(
      (e) => e.name === focusedName,
    );
    if (el) {
      el.focus({ preventScroll: true });
      if (el instanceof HTMLInputElement && cursor !== null)
        try {
          el.setSelectionRange(cursor, cursor);
        } catch {
          /* non-text */
        }
    }
  }
}
