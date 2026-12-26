import { type ConnectionStatus, connectionLabels } from '../connection-recovery';
import { html, esc } from './html';
import { type AppContext } from '../app/context';

/** Shared page shell, header and connection notices. */
export function connectionMessage(status: ConnectionStatus): string {
  if (status === 'lost') return 'Connection lost. Game controls are unavailable. Reconnecting automatically.';
  if (status === 'reconnecting') return 'Trying to reconnect automatically. Check your internet connection.';
  if (status === 'syncing') return 'Connected to Firebase. Synchronising the latest game state…';
  if (status === 'restored') return 'Connection restored. You can continue.';
  return connectionLabels[status];
}

export function recoveryBanner(context: AppContext) {
  const appState = context.state;
  const status = appState.recovery.status(Date.now());
  if (status === 'connected' || status === 'connecting' || status === 'restored') return '';
  // Keep the last screen visible, but clearly mark it as not live until recovered.
  const detail = !appState.connected && appState.game ? ' Last known game state is shown.' : '';
  const description =
    status === 'lost'
      ? 'Reconnecting automatically. Game controls are unavailable.'
      : status === 'reconnecting'
        ? 'Check your internet connection. Reconnection is automatic.'
        : 'Getting the latest game state. Please wait.';
  return html`<div class="connection-banner ${status}">
    <strong>${connectionLabels[status]}</strong><span>${esc(description + detail)}</span>
  </div>`;
}

export function header(context: AppContext) {
  const appState = context.state;
  const status = appState.recovery.status(Date.now());
  return html`<header class="topbar">
    <a class="brand" href="/" data-nav="/">Buzzer</a>
    <div class="header-right">
      ${appState.role !== 'home' && appState.role !== 'join' ? html`<span class="role-tag">${appState.role}</span>` : ''}<span
        class="connection ${status}"
        ><span aria-hidden="true"></span>${connectionLabels[status]}</span
      ><button
        type="button"
        class="theme-toggle"
        data-action="theme"
        aria-label="Switch to ${appState.theme === 'dark' ? 'light' : 'dark'} mode"
        title="Switch to ${appState.theme === 'dark' ? 'light' : 'dark'} mode"
      >
        ${appState.theme === 'dark' ? 'Light' : 'Dark'}
      </button>
    </div>
  </header>`;
}

/** Status feedback shared by every route. */
function alert(message: string, kind: 'error' | 'notice') {
  if (!message) return '';
  return html`<div class="alert ${kind}" role="${kind === 'error' ? 'alert' : 'status'}">
    ${esc(message)} <button type="button" data-action="clear" aria-label="Dismiss message">×</button>
  </div>`;
}

export function shell(context: AppContext, content: string, css = '') {
  const { error, notice } = context.state;
  const main = html`<main class="container ${css}">
    ${recoveryBanner(context)} ${alert(error, 'error')} ${alert(notice, 'notice')} ${content}
  </main>`;
  return header(context) + main;
}
