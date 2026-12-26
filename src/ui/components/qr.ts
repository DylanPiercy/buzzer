import { html, esc } from '../html';
import QRCode from 'qrcode';
import { type AppContext } from '../../app/context';

/** QR generation and shareable room links. Cache images between realtime renders. */
export function routeLink(kind: string, gameId: string) {
  return new URL(`/${kind}/${gameId}`, location.origin).href;
}

export function joinLink(code: string) {
  return new URL(`/join?code=${code}`, location.origin).href;
}

export function copyRow(url: string, label: string) {
  return html`<div class="copy-row">
    <span class="url">${esc(url)}</span
    ><button type="button" class="button small" data-copy="${esc(url)}">${label}</button>
  </div>`;
}

export function qr(context: AppContext, code: string) {
  return qrImage(context, joinLink(code), 'Scan to join game ' + code);
}

export function qrImage(context: AppContext, url: string, alt: string) {
  const appState = context.state;
  if (!appState.qrCache.has(url) && !appState.qrPending.has(url)) {
    appState.qrPending.add(url);
    void QRCode.toDataURL(url, { width: 420, margin: 4, color: { dark: '#101b28', light: '#ffffff' } })
      .then((data) => {
        appState.qrCache.set(url, data);
        appState.qrPending.delete(url);
        context.render();
      })
      .catch(() => {
        appState.qrPending.delete(url);
      });
  }
  return appState.qrCache.has(url)
    ? html`<img class="qr" src="${appState.qrCache.get(url)}" alt="${esc(alt)}" />`
    : '<div class="qr placeholder">QR</div>';
}
