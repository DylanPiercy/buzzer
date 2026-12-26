import { tickQuestionClock, tickAnswerTimer } from './timers';
import * as api from '../firebase';
import { disposePair } from './navigation';
import { timeoutReason } from '../game-timeout';
import { handleGameTimeout, stopRoomWatch, setPresence } from './rooms';
import { resetEffects } from './media';
import { type AppContext } from './context';

/** Update countdowns, pairing expiry and game lifetimes. */
export function startTimers(context: AppContext) {
  const appState = context.state;
  setInterval(() => {
    tickQuestionClock(context);
    tickAnswerTimer(context);
  }, 100);

  // Pairing tickets expire independently of the game.
  setInterval(() => {
    if (
      appState.role === 'display-pair' &&
      !appState.pairExpired &&
      appState.pairExpiresAt &&
      api.now() >= appState.pairExpiresAt
    ) {
      appState.pairExpired = true;
      appState.unwatch?.();
      disposePair(context);
      context.render();
    }
  }, 1000);

  // Apply logical inactivity/offline timeouts and the absolute room lifetime.
  setInterval(() => {
    if (
      appState.game &&
      appState.connected &&
      timeoutReason(appState.game, api.now()) &&
      (appState.role !== 'stats' ||
        appState.game.state.phase === 'lobby' ||
        appState.timeoutCleanupRoom !== appState.id)
    ) {
      if (handleGameTimeout(context, appState.game)) return;
      context.render();
    }
    if (appState.game && appState.game.expiresAt <= api.now()) {
      appState.game = null;
      resetEffects(context);
      appState.error = 'This game has expired.';
      appState.roomToWatch = undefined;
      stopRoomWatch(context);
      appState.recovery.roomUnavailable();
      appState.connected = appState.recovery.ready;
      setPresence(context);
      context.render();
    }
  }, 1000);
}
