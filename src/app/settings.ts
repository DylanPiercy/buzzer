import { canEditGameSettings, isHostLobby, canStartGame, hostActionsBlocked } from './guards';
import * as api from '../firebase';
import { SettingsEdits, isSettingKey } from '../settings-edits';
import { canUndo } from '../game';
import { type AppContext } from './context';

/** Live settings editor: validate, debounce and reconcile changes with realtime snapshots. */
export function resetSettingsEdits(context: AppContext, saveBeforeLeaving = false) {
  const appState = context.state;
  if (appState.settingsTimer !== undefined) clearTimeout(appState.settingsTimer);
  appState.settingsTimer = undefined;
  if (saveBeforeLeaving && canEditGameSettings(context) && appState.connected && appState.settingsEdits.pending) {
    const { patch, entries } = appState.settingsEdits.batch();
    if (entries.size)
      void api.saveSettings(appState.id, patch).catch(() => {
        /* the room may already have closed */
      });
  }
  appState.settingsEdits = new SettingsEdits();
  appState.settingsSaving = false;
  appState.settingsFailed = false;
}

export function settingsStatus(context: AppContext): string {
  const appState = context.state;
  const validation = appState.settingsEdits.validationMessage;
  if (validation) return validation;
  if (appState.settingsFailed) return 'Could not save changes. Retry.';
  if (!appState.connected && appState.settingsEdits.pending) return 'Offline — waiting to save.';
  if (appState.settingsSaving || appState.settingsEdits.pending) return 'Saving changes…';
  return 'Changes saved automatically';
}

export function syncSettingsUi(context: AppContext) {
  const appState = context.state;
  const status = context.root.querySelector<HTMLElement>('[data-settings-status]');
  if (status) {
    status.textContent = settingsStatus(context);
    status.classList.toggle('settings-error', appState.settingsEdits.hasInvalid || appState.settingsFailed);
  }
  const retry = context.root.querySelector<HTMLElement>('[data-action="retry-settings"]');
  if (retry) retry.hidden = !appState.settingsFailed;
  for (const field of context.root.querySelectorAll<HTMLInputElement>(
    'form[data-form="settings"] input[type="number"]',
  )) {
    if (isSettingKey(field.name))
      field.setAttribute('aria-invalid', String(appState.settingsEdits.invalid(field.name)));
  }
  const start = context.root.querySelector<HTMLButtonElement>('[data-action="start"]');
  if (start && isHostLobby(context) && appState.game) start.disabled = !canStartGame(context, appState.game);
  const discard = context.root.querySelector<HTMLButtonElement>('[data-action="discard-settings"]');
  if (discard)
    discard.hidden =
      appState.settingsSaving ||
      !appState.settingsEdits.pending ||
      (!appState.settingsFailed && !appState.settingsEdits.hasInvalid);
  if (appState.game && canEditGameSettings(context) && !isHostLobby(context)) {
    for (const button of context.root.querySelectorAll<HTMLButtonElement>('[data-action]')) {
      const action = button.dataset.action;
      if (
        action &&
        ['correct', 'incorrect', 'dismiss', 'next', 'reopen', 'restart', 'pause', 'resume', 'end', 'undo'].includes(
          action,
        )
      )
        button.disabled = hostActionsBlocked(context) || (action === 'undo' && !canUndo(appState.game.state));
    }
    const toggle = context.root.querySelector<HTMLButtonElement>('[data-action="edit-game-settings"]');
    if (toggle && appState.liveSettingsOpen)
      toggle.disabled = appState.settingsSaving || appState.settingsEdits.pending;
  }
}

export async function flushSettings(context: AppContext) {
  const appState = context.state;
  if (appState.settingsTimer !== undefined) clearTimeout(appState.settingsTimer);
  appState.settingsTimer = undefined;
  if (
    appState.settingsSaving ||
    !appState.connected ||
    !canEditGameSettings(context) ||
    appState.closingLobbyEpoch === appState.routeEpoch
  ) {
    syncSettingsUi(context);
    return;
  }
  const edits = appState.settingsEdits,
    batch = edits.batch(),
    roomId = appState.id,
    epoch = appState.routeEpoch;
  if (!batch.entries.size) {
    syncSettingsUi(context);
    return;
  }
  appState.settingsSaving = true;
  appState.settingsFailed = false;
  syncSettingsUi(context);
  let saved = false;
  try {
    await api.saveSettings(roomId, batch.patch);
    if (epoch !== appState.routeEpoch || edits !== appState.settingsEdits) return;
    edits.acknowledge(batch);
    saved = true;
  } catch {
    if (epoch === appState.routeEpoch && edits === appState.settingsEdits) appState.settingsFailed = true;
  } finally {
    if (epoch === appState.routeEpoch && edits === appState.settingsEdits) {
      appState.settingsSaving = false;
      syncSettingsUi(context);
      if (saved && edits.batch().entries.size) void flushSettings(context);
    }
  }
}

export function editSetting(context: AppContext, el: HTMLInputElement | HTMLSelectElement) {
  const appState = context.state;
  if (
    !canEditGameSettings(context) ||
    appState.busy ||
    !isSettingKey(el.name) ||
    (el.name === 'mode' && !isHostLobby(context))
  )
    return;
  const numeric = el instanceof HTMLInputElement && el.type === 'number';
  const raw = el instanceof HTMLInputElement && el.type === 'checkbox' ? el.checked : el.value;
  appState.settingsEdits.edit(el.name, raw);
  appState.settingsFailed = false;
  syncSettingsUi(context);
  if (appState.settingsTimer !== undefined) clearTimeout(appState.settingsTimer);
  appState.settingsTimer = undefined;
  if (numeric) appState.settingsTimer = setTimeout(() => void flushSettings(context), 350);
  else void flushSettings(context);
}
