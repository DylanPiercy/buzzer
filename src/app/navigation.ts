import * as api from '../firebase';
import { isDisplayFlow, resetEffects, requestDisplaySound, wakeScreen } from './media';
import { resetSettingsEdits } from './settings';
import { clearDisplayPresence, stopRoomWatch, startRoomWatch } from './rooms';
import { dismissDialog } from '../dialogs';
import { explain } from './operations';
import { type AppContext } from './context';

/** Route transitions, display pairing and recovery of room subscriptions. */
export function go(context: AppContext, path: string) {
  history.pushState(null, '', path);
  void loadRoute(context);
}

export function replaceRoute(context: AppContext, path: string) {
  history.replaceState(null, '', path);
  void loadRoute(context);
}

export function disposePair(context: AppContext) {
  const appState = context.state;
  const close = appState.closePair;
  appState.closePair = undefined;
  if (close) void close();
}

export async function openPairTicket(context: AppContext, epoch: number) {
  const appState = context.state;
  const ticket = await api.createDisplayPair();
  if (epoch !== appState.routeEpoch) {
    void ticket.close();
    return;
  }
  appState.closePair = ticket.close;
  appState.pairToken = ticket.token;
  appState.unwatch = api.watchDisplayPair(
    ticket.token,
    (incoming) => {
      if (epoch !== appState.routeEpoch) return;
      appState.loading = false;
      if (!incoming || incoming.createdAt + api.pairLifetimeMs <= api.now()) {
        appState.pairExpired = true;
        appState.unwatch?.();
        disposePair(context);
        context.render();
        return;
      }
      if (incoming.gameId) {
        context.replaceRoute('/display/' + incoming.gameId);
        return;
      }
      appState.pairExpiresAt = incoming.createdAt + api.pairLifetimeMs;
      context.render();
    },
    () => {
      if (epoch !== appState.routeEpoch) return;
      appState.loading = false;
      appState.pairExpired = true;
      disposePair(context);
      appState.error = 'The display pairing is unavailable. Generate a new QR code.';
      context.render();
    },
  );
}

export async function loadRoute(context: AppContext) {
  const appState = context.state;
  const wasDisplayFlow = isDisplayFlow(context);
  resetSettingsEdits(context, appState.closingLobbyEpoch !== appState.routeEpoch);
  appState.liveSettingsOpen = false;
  appState.timeoutCleanupRoom = '';
  const epoch = ++appState.routeEpoch;
  clearDisplayPresence(context);
  dismissDialog();
  appState.roomToWatch = undefined;
  stopRoomWatch(context);
  disposePair(context);
  appState.pairToken = appState.pairGameId = '';
  appState.pairExpiresAt = 0;
  appState.pairExpired = false;
  appState.pairGames = [];
  appState.unpresence?.();
  appState.unwatch = appState.unpresence = undefined;
  appState.presenceKey = '';
  appState.game = null;
  appState.error = appState.notice = '';
  appState.busy = false;
  appState.loading = true;
  resetEffects(context);
  appState.draftName = appState.draftTeam = appState.draftTeamName = appState.draftTeamChange = '';
  appState.teamEditorOpen = false;
  const [, path = '', gameId = ''] = location.pathname.split('/');
  appState.role =
    path === 'join'
      ? 'join'
      : path === 'display-code'
        ? 'display-entry'
        : (path === 'display' && !gameId) || path === 'pair-display'
          ? 'display-pair'
          : path === 'pair'
            ? 'pair'
            : ['host', 'player', 'display', 'stats'].includes(path)
              ? (path as typeof appState.role)
              : 'home';
  if (isDisplayFlow(context)) {
    if (!wasDisplayFlow) appState.displayWantsSound = true;
    // Preserve the context unlocked while opening/pairing the display.
    requestDisplaySound(context);
  } else if (wasDisplayFlow) {
    appState.displayAudio.disable();
    appState.displayWantsSound = true;
  }
  if (['host', 'player', 'display', 'stats'].includes(appState.role)) appState.recovery.waitForRoom();
  else appState.recovery.roomReady(Date.now());
  appState.connected = appState.recovery.ready;
  appState.id = gameId;
  appState.draftCode = new URLSearchParams(location.search).get('code') ?? '';
  void wakeScreen(context);
  context.render();
  try {
    appState.uid = (await api.identity()).uid;
    if (epoch !== appState.routeEpoch) return;
    if (appState.role === 'join' && /^\d{6}$/.test(appState.draftCode)) {
      const found = await api.findPlayerGame(appState.draftCode);
      if (epoch === appState.routeEpoch) context.go('/player/' + found);
      return;
    }
    if (appState.role === 'display-pair') {
      await openPairTicket(context, epoch);
      return;
    }
    if (appState.role === 'pair') {
      if (!/^[a-f0-9]{32}$/.test(appState.id)) throw new Error('Invalid display pairing link.');
      const games = await api.pairableGames();
      if (epoch !== appState.routeEpoch) return;
      appState.pairGames = games;
      appState.pairGameId = games[0]?.id ?? '';
      appState.loading = false;
      context.render();
      return;
    }
    if (appState.role === 'home' || appState.role === 'join' || appState.role === 'display-entry') {
      appState.loading = false;
      context.render();
      if (appState.role === 'home') void refreshHistory(context);
      return;
    }
    if (!/^[a-f0-9-]{20,40}$/.test(appState.id)) throw new Error('Invalid game link.');
    appState.roomToWatch = { id: appState.id, epoch };
    startRoomWatch(context);
  } catch (e) {
    if (epoch !== appState.routeEpoch) return;
    appState.recovery.roomUnavailable();
    appState.connected = appState.recovery.ready;
    appState.loading = false;
    appState.error = explain(e);
    context.render();
  }
}

export async function refreshHistory(context: AppContext) {
  const appState = context.state;
  const epoch = appState.routeEpoch;
  if (!appState.uid || appState.role !== 'home') return;
  await api.refreshHostedRooms(appState.uid);
  if (epoch === appState.routeEpoch) context.render();
}
