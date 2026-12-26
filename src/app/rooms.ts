import * as api from '../firebase';
import { isHostLobby, wasGuestInLobby, canEditGameSettings } from './guards';
import { confirmDialog } from '../dialogs';
import { explain } from './operations';
import { type Game } from '../game';
import { timeoutReason, timeoutMessage } from '../game-timeout';
import { resetSettingsEdits, flushSettings } from './settings';
import { gameEffect } from '../game-effects';
import { leaderboardPositions, clearDisplayEffects, showDisplayEffect } from '../display-effects';
import { wakeScreen, playBuzz, activeAudio, resetEffects } from './media';
import { playGameSound } from '../game-sounds';
import { type AppContext } from './context';

/** Room subscriptions, presence, lobby closure and timeout handling. */
export function clearDisplayPresence(context: AppContext) {
  const appState = context.state;
  const previous = appState.displayConnection;
  appState.displayConnection = undefined;
  previous?.close();
}

export function exitDisplay(context: AppContext, removed = false) {
  const appState = context.state;
  if (document.fullscreenElement && document.exitFullscreen) void document.exitFullscreen().catch(() => {});
  context.replaceRoute('/');
  if (removed) {
    appState.notice = 'The host disconnected this display.';
    context.render();
  }
}

export function setDisplayPresence(context: AppContext) {
  const appState = context.state;
  if (appState.role !== 'display' || !appState.game) {
    clearDisplayPresence(context);
    return;
  }
  if (appState.displayConnection) return;
  const epoch = appState.routeEpoch;
  appState.displayConnection = api.trackDisplay(
    appState.id,
    appState.uid,
    () => {
      if (epoch === appState.routeEpoch && appState.role === 'display') exitDisplay(context, true);
    },
    () => {
      if (epoch === appState.routeEpoch && appState.role === 'display' && appState.game) {
        appState.notice = 'Display connection could not be registered. It may not appear on the host screen.';
        context.render();
      }
    },
  );
}

export function setPresence(context: AppContext) {
  const appState = context.state;
  setDisplayPresence(context);
  const key =
    appState.game &&
    ((appState.role === 'host' && appState.game.owner === appState.uid) ||
      (appState.role === 'player' && appState.game.players?.[appState.uid]))
      ? appState.id + ':' + appState.uid
      : '';
  if (key === appState.presenceKey) return;
  appState.unpresence?.();
  appState.unpresence = undefined;
  appState.presenceKey = key;
  if (key) appState.unpresence = api.presence(appState.id, appState.uid);
}

export async function leaveLobby(context: AppContext, destination = '/', replace = false) {
  const appState = context.state;
  if (!isHostLobby(context) || appState.lobbyExitPending || appState.busy) return;
  if (!appState.connected) {
    appState.error = 'Reconnect before closing the lobby so all players and displays can be disconnected.';
    context.render();
    return;
  }
  const epoch = appState.routeEpoch,
    roomId = appState.id,
    code = appState.game!.code;
  appState.lobbyExitPending = true;
  try {
    const confirmed = await confirmDialog({
      title: 'Close this game?',
      description:
        'This unstarted game will be deleted and everyone will return to the homepage. You can create a new game afterwards.',
      confirmLabel: 'Close game',
      danger: true,
    });
    if (!confirmed || epoch !== appState.routeEpoch) return;
    if (!isHostLobby(context)) {
      appState.error = 'The game has started. Use End game instead.';
      context.render();
      return;
    }
    if (!appState.connected || appState.busy) {
      appState.error = 'Wait until the connection and pending actions are ready before closing the game.';
      context.render();
      return;
    }
    if (appState.settingsTimer !== undefined) clearTimeout(appState.settingsTimer);
    appState.settingsTimer = undefined;
    appState.closingLobbyEpoch = epoch;
    appState.busy = true;
    appState.error = appState.notice = '';
    context.render();
    await api.closeLobby(roomId, code);
    if (epoch !== appState.routeEpoch) return;
    if (replace) context.replaceRoute(destination);
    else context.go(destination);
    if (appState.role === 'home') {
      appState.notice = 'Game closed. All players and displays were disconnected.';
      context.render();
    }
  } catch (e) {
    if (epoch === appState.routeEpoch) {
      appState.error = explain(e);
      context.render();
    }
  } finally {
    if (appState.closingLobbyEpoch === epoch) appState.closingLobbyEpoch = undefined;
    appState.lobbyExitPending = false;
    if (epoch === appState.routeEpoch) {
      appState.busy = false;
      // A failed local delete can transiently cancel the watcher. Reattach to
      // the current room before allowing more host controls.
      if (appState.roomToWatch && appState.recovery.transportUp && !appState.unwatch) {
        appState.recovery.waitForRoom();
        appState.connected = appState.recovery.ready;
        startRoomWatch(context);
      }
      context.render();
    }
  }
}

export function returnFromClosedLobby(context: AppContext) {
  const appState = context.state;
  if (appState.role === 'display' && document.fullscreenElement && document.exitFullscreen)
    void document.exitFullscreen().catch(() => {});
  context.replaceRoute('/');
  appState.notice = 'This lobby is no longer available. Ask the host for a new game code.';
  context.render();
}

export function handleGameTimeout(context: AppContext, g: Game): boolean {
  const appState = context.state;
  const reason = timeoutReason(g, api.now());
  if (!reason) return false;
  if (appState.timeoutCleanupRoom !== appState.id) {
    appState.timeoutCleanupRoom = appState.id;
    void api.cleanupTimedOutGame(appState.id, g).catch(() => {
      /* next access can retry */
    });
  }
  if (appState.role === 'stats' && g.state.phase !== 'lobby') {
    appState.notice = timeoutMessage(reason);
    return false;
  }
  if (appState.role === 'display' && document.fullscreenElement && document.exitFullscreen)
    void document.exitFullscreen().catch(() => {});
  const route = appState.role === 'host' && g.state.phase !== 'lobby' ? '/stats/' + appState.id : '/';
  context.replaceRoute(route);
  appState.notice = timeoutMessage(reason);
  context.render();
  return true;
}

export function stopRoomWatch(context: AppContext) {
  const appState = context.state;
  ++appState.roomWatchEpoch;
  appState.unwatch?.();
  appState.unwatch = undefined;
}

// Reattach a complete snapshot listener after every transport recovery.
export function startRoomWatch(context: AppContext) {
  const appState = context.state;
  const target = appState.roomToWatch;
  if (!target || !appState.recovery.transportUp || appState.unwatch) return;
  const watchEpoch = ++appState.roomWatchEpoch;
  const current = () =>
    appState.roomToWatch === target &&
    target.epoch === appState.routeEpoch &&
    watchEpoch === appState.roomWatchEpoch &&
    appState.recovery.transportUp;
  const stop = api.watchGame(
    target.id,
    (incoming) => {
      if (!current()) return;
      if (!incoming && appState.closingLobbyEpoch === appState.routeEpoch) return;
      if (!incoming && wasGuestInLobby(context)) {
        returnFromClosedLobby(context);
        return;
      }
      const initial = !appState.connected;
      appState.game = incoming;
      appState.loading = false;
      if (!incoming || incoming.expiresAt <= api.now()) {
        appState.game = null;
        appState.error = 'This game has expired or does not exist.';
      } else if ((appState.role === 'host' || appState.role === 'stats') && incoming.owner !== appState.uid) {
        appState.game = null;
        appState.error = 'This is a host-only link. Open it in the browser that created the game.';
      }
      // A newly attached room listener has delivered a complete snapshot.
      // Only now unlock controls, and do not replay effects missed during the outage.
      if (initial) {
        if (appState.game) appState.recovery.roomReady(Date.now());
        else appState.recovery.roomUnavailable();
        appState.connected = appState.recovery.ready;
      }
      if (appState.game && appState.connected && handleGameTimeout(context, appState.game)) return;
      if (!isHostLobby(context)) appState.settingsEdits.discard('mode');
      if (!canEditGameSettings(context) && (appState.settingsEdits.pending || appState.settingsSaving))
        resetSettingsEdits(context);
      if (
        !appState.game ||
        appState.game.state.phase !== 'lobby' ||
        appState.game.settings.mode !== 'teams' ||
        !appState.game.players?.[appState.uid]
      ) {
        appState.teamEditorOpen = false;
        appState.draftTeamChange = '';
      }
      if (appState.game && (appState.role === 'host' || appState.role === 'stats'))
        api.rememberParticipation(appState.id, appState.game, appState.uid);
      const event =
        appState.game && appState.connected ? gameEffect(appState.effectsBaseline, appState.game.state) : undefined;
      const ranks =
        appState.role === 'display' && event && 'points' in event ? leaderboardPositions(context.root) : undefined;
      if (
        !appState.game ||
        (appState.effectsBaseline && appState.game.state.generation !== appState.effectsBaseline.generation)
      )
        clearDisplayEffects();
      appState.effectsBaseline = appState.game && appState.connected ? appState.game.state : undefined;
      setPresence(context);
      context.render();
      void wakeScreen(context);
      if (initial && appState.connected && canEditGameSettings(context) && appState.settingsEdits.pending)
        void flushSettings(context);
      if (appState.game && event) {
        if (
          event.kind === 'buzz' &&
          appState.game.settings.sound &&
          (appState.role === 'host' || appState.role === 'display')
        )
          playBuzz(context);
        if (
          event.kind === 'question-timeout' &&
          appState.game.settings.countdownSoundEffects !== false &&
          (appState.role === 'host' || appState.role === 'display')
        )
          playGameSound(activeAudio(context), event.kind);
        if (appState.role === 'display') {
          if (appState.game.settings.displayAnimations !== false) showDisplayEffect(context.root, event, ranks);
          if (
            appState.game.settings.gameSoundEffects !== false &&
            event.kind !== 'buzz' &&
            event.kind !== 'question-timeout'
          )
            playGameSound(activeAudio(context), event.kind);
        }
      }
    },
    () => {
      if (!current()) return;
      if (appState.closingLobbyEpoch === appState.routeEpoch) {
        stopRoomWatch(context);
        return;
      }
      if (wasGuestInLobby(context)) {
        returnFromClosedLobby(context);
        return;
      }
      appState.roomToWatch = undefined;
      stopRoomWatch(context);
      appState.recovery.roomUnavailable();
      appState.connected = appState.recovery.ready;
      appState.game = null;
      resetEffects(context);
      appState.loading = false;
      appState.error = 'This game is unavailable or has expired.';
      setPresence(context);
      context.render();
    },
  );
  if (current()) appState.unwatch = stop;
  else stop();
}
