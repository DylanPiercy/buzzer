import { questionTimeoutDue } from '../question-clock';
import * as api from '../firebase';
import { type Game, roster } from '../game';
import { type AppContext } from './context';

/** Read-only session checks shared by event handlers and UI controls. */
export function isHostLobby(context: AppContext): boolean {
  const appState = context.state;
  return (
    appState.role === 'host' &&
    !!appState.game &&
    appState.game.owner === appState.uid &&
    appState.game.state.phase === 'lobby'
  );
}

export function wasGuestInLobby(context: AppContext): boolean {
  const appState = context.state;
  return (
    !!appState.game &&
    appState.game.state.phase === 'lobby' &&
    (appState.role === 'player' || appState.role === 'display')
  );
}

export function canEditGameSettings(context: AppContext): boolean {
  const appState = context.state;
  return (
    appState.role === 'host' &&
    !!appState.game &&
    appState.game.owner === appState.uid &&
    appState.game.state.phase !== 'ended'
  );
}

export function hostActionsBlocked(context: AppContext): boolean {
  const appState = context.state;
  return (
    appState.busy ||
    !appState.connected ||
    appState.settingsSaving ||
    appState.settingsEdits.pending ||
    (!!appState.game && questionTimeoutDue(appState.game.state, api.now()))
  );
}

export function canStartGame(context: AppContext, g: Game): boolean {
  const appState = context.state;
  const count = Object.keys(roster(g.players, g.teams, g.settings)).length;
  const unassigned =
    g.settings.mode === 'teams' && Object.values(g.players ?? {}).some((p) => !p.teamId || !g.teams?.[p.teamId]);
  return (
    !appState.busy &&
    appState.connected &&
    !appState.settingsSaving &&
    !appState.settingsEdits.pending &&
    count >= 2 &&
    !unassigned
  );
}
