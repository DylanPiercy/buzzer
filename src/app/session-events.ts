import * as api from '../firebase';
import { themeKey, applyTheme } from './theme';
import { isHostLobby, canEditGameSettings } from './guards';
import { leaveLobby, stopRoomWatch, startRoomWatch } from './rooms';
import { loadRoute, refreshHistory } from './navigation';
import { resetEffects } from './media';
import { flushSettings } from './settings';
import { type AppContext } from './context';

/** Handle browser navigation, shared preferences and reconnecting room snapshots. */
export function bindSessionEvents(context: AppContext) {
  const appState = context.state;
  window.addEventListener('storage', (event) => {
    if (event.key === api.hostedHistoryKey && appState.role === 'home') context.render();
    if (event.key === themeKey && (event.newValue === 'light' || event.newValue === 'dark'))
      applyTheme(context, event.newValue);
  });

  window.addEventListener('popstate', () => {
    if (isHostLobby(context)) {
      const destination = location.pathname + location.search + location.hash;
      const hostPath = '/host/' + appState.id;
      if (destination === hostPath) return;
      // Browser Back has already changed the address. Restore the lobby while
      // confirmation is open, then move to the original destination on success.
      history.pushState(null, '', hostPath);
      void leaveLobby(context, destination, true);
    } else void loadRoute(context);
  });

  api.monitorConnection((value) => {
    if (!value) {
      resetEffects(context);
      if (appState.roomToWatch) {
        // Detaching the complete-room listener discards its active cached snapshot.
        // A new listener after reconnection needs a complete room snapshot, even
        // when nothing changed during the outage.
        appState.recovery.waitForRoom();
        stopRoomWatch(context);
      }
    }
    appState.recovery.transport(value, Date.now());
    appState.connected = appState.recovery.ready;
    context.render();
    if (value) startRoomWatch(context);
    if (appState.connected && !appState.loading && appState.role === 'home') void refreshHistory(context);
    if (appState.connected && canEditGameSettings(context) && appState.settingsEdits.pending)
      void flushSettings(context);
  });

  setInterval(() => {
    if (appState.renderedConnection !== appState.recovery.status(Date.now())) context.render();
  }, 250);
}
