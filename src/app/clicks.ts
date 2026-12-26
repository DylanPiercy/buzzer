import { applyTheme } from './theme';
import { enableAudio, wakeScreen, requestDisplaySound } from './media';
import { isHostLobby, canEditGameSettings, hostActionsBlocked, canStartGame } from './guards';
import { leaveLobby, exitDisplay } from './rooms';
import { confirmDialog, copyDialog, nameDialog, scanDisplayDialog } from '../dialogs';
import { connectedDisplays } from '../display-presence';
import { perform, explain } from './operations';
import * as api from '../firebase';
import { resetSettingsEdits, flushSettings } from './settings';
import { vibrateAcceptedBuzz } from '../buzz-feedback';
import { type Action } from '../game';
import { type AppContext } from './context';

/** Dispatch click actions, keeping asynchronous confirmations scoped to the current route. */
export function bindClickEvents(context: AppContext) {
  const appState = context.state;
  context.root.addEventListener('click', async (e) => {
    const target = (e.target as HTMLElement).closest<HTMLElement>(
      '[data-action],[data-copy],[data-nav],[data-remove-player],[data-remove-team],[data-rename-team],[data-remove-display]',
    );
    if (!target) return;
    if (target.dataset.action === 'theme') {
      applyTheme(context, appState.theme === 'dark' ? 'light' : 'dark', true);
      return;
    }
    enableAudio(context);
    void wakeScreen(context);
    // Navigation can close an unstarted lobby or disconnect a display.
    if (target.dataset.nav) {
      e.preventDefault();
      if (isHostLobby(context)) {
        void leaveLobby(context, target.dataset.nav);
        return;
      }
      if (appState.role === 'display' && appState.game && target.dataset.nav === '/') {
        const epoch = appState.routeEpoch;
        if (
          (await confirmDialog({
            title: 'Leave display?',
            description: 'Return this screen to the homepage. The quiz will continue.',
            confirmLabel: 'Leave display',
          })) &&
          epoch === appState.routeEpoch
        )
          exitDisplay(context);
      } else context.go(target.dataset.nav);
      return;
    }
    // A confirmation must not act on a different room after an awaited dialog.
    const epoch = appState.routeEpoch,
      roomId = appState.id;
    const stillHere = () => epoch === appState.routeEpoch;
    if (target.dataset.copy) {
      const url = target.dataset.copy;
      try {
        await navigator.clipboard.writeText(url);
        if (stillHere()) {
          appState.notice = 'Link copied.';
          context.render();
        }
      } catch {
        if (stillHere()) await copyDialog(url);
      }
      return;
    }
    // Host roster and connected-display management.
    if (target.dataset.removeDisplay && appState.role === 'host' && appState.game?.owner === appState.uid) {
      const display = connectedDisplays(appState.game.displays).find((d) => d.id === target.dataset.removeDisplay);
      if (
        display &&
        (await confirmDialog({
          title: 'Remove display?',
          description: `${display.name} will return to the homepage. This does not affect the game.`,
          confirmLabel: 'Remove display',
          danger: true,
        })) &&
        stillHere()
      )
        void perform(context, () => api.removeDisplay(roomId, display.id), 'Display removed.');
      return;
    }
    if (target.dataset.removePlayer && appState.game) {
      const pid = target.dataset.removePlayer,
        name = appState.game.players?.[pid]?.name;
      if (
        name &&
        (await confirmDialog({
          title: 'Remove player?',
          description: `${name} will be removed from this game.`,
          confirmLabel: 'Remove player',
          danger: true,
        })) &&
        stillHere()
      )
        void perform(context, () => api.removePlayer(roomId, pid));
      return;
    }
    if (target.dataset.removeTeam && appState.game) {
      const tid = target.dataset.removeTeam,
        name = appState.game.teams?.[tid]?.name;
      if (
        name &&
        (await confirmDialog({
          title: 'Remove team?',
          description: `${name} will be removed from this game.`,
          confirmLabel: 'Remove team',
          danger: true,
        })) &&
        stillHere()
      )
        void perform(context, () => api.removeTeam(roomId, tid));
      return;
    }
    if (target.dataset.renameTeam && appState.game) {
      const tid = target.dataset.renameTeam,
        team = appState.game.teams?.[tid];
      if (!team) return;
      const name = await nameDialog('Rename team', 'Team name', team.name);
      if (name !== null && stillHere() && appState.game?.state.phase === 'lobby')
        void perform(context, () => api.addTeam(roomId, name, tid));
      return;
    }
    const action = target.dataset.action;
    if (action === 'leave-display' && appState.role === 'display') {
      if (
        (await confirmDialog({
          title: 'Leave display?',
          description: 'Return this screen to the homepage. The quiz will continue.',
          confirmLabel: 'Leave display',
        })) &&
        stillHere()
      )
        exitDisplay(context);
      return;
    }
    // Live settings and display pairing.
    if (action === 'edit-game-settings' && canEditGameSettings(context) && !isHostLobby(context)) {
      if (appState.busy || (appState.liveSettingsOpen && (appState.settingsSaving || appState.settingsEdits.pending)))
        return;
      appState.liveSettingsOpen = !appState.liveSettingsOpen;
      context.render();
      if (appState.liveSettingsOpen)
        context.root.querySelector('[data-form="settings"]')?.closest('section')?.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (action === 'discard-settings' && canEditGameSettings(context) && !appState.settingsSaving) {
      resetSettingsEdits(context);
      context.render();
      return;
    }
    if (action === 'retry-settings') {
      if (canEditGameSettings(context)) void flushSettings(context);
      return;
    }
    if (action === 'scan-display') {
      const canPair = () =>
        appState.role === 'host' &&
        !!appState.game &&
        appState.game.owner === appState.uid &&
        appState.game.state.phase !== 'ended';
      if (!canPair() || appState.busy || !appState.connected) return;
      const token = await scanDisplayDialog(location.origin);
      if (token && stillHere()) {
        if (!canPair() || !appState.connected) {
          appState.error = 'The host game is no longer available or you are offline.';
          context.render();
        } else void perform(context, () => api.connectDisplay(token, roomId), 'Display connected.');
      }
      return;
    }

    // Recent game history and player-side actions.
    if (action === 'delete-history' && appState.role === 'home' && target.dataset.room) {
      const room = api.hostedRooms(appState.uid).find((r) => r.id === target.dataset.room);
      if (
        room &&
        (await confirmDialog({
          title: 'Remove recent game?',
          description: `Game ${room.code} will be removed from your recent games. The game itself will not be deleted.`,
          confirmLabel: 'Remove',
          danger: true,
        })) &&
        stillHere()
      ) {
        try {
          api.hideHostedRoom(room.id, appState.uid);
          appState.error = '';
          appState.notice = 'Game removed from recent games.';
        } catch (e) {
          appState.error = explain(e);
        }
        context.render();
      }
      return;
    }
    if (
      action === 'change-name' &&
      appState.role === 'player' &&
      appState.game?.players?.[appState.uid] &&
      appState.game.nameIndexVersion === 1 &&
      appState.game.state.phase === 'lobby'
    ) {
      const name = await nameDialog('Change your name', 'Player name', appState.game.players[appState.uid].name);
      if (name !== null && stillHere() && appState.game?.state.phase === 'lobby')
        void perform(context, () => api.changePlayerName(roomId, name), 'Name updated.');
      return;
    }
    if (
      action === 'change-team' &&
      appState.role === 'player' &&
      appState.game?.players?.[appState.uid] &&
      appState.game.state.phase === 'lobby' &&
      appState.game.settings.mode === 'teams'
    ) {
      appState.teamEditorOpen = true;
      appState.draftTeamChange = appState.game.players[appState.uid].teamId ?? '';
      context.render();
      context.root.querySelector<HTMLSelectElement>('select[name="newTeam"]')?.focus();
      return;
    }
    if (action === 'cancel-team' && appState.role === 'player') {
      appState.teamEditorOpen = false;
      appState.draftTeamChange = '';
      context.render();
      return;
    }
    if (action === 'leave-game' && appState.role === 'player' && appState.game?.players?.[appState.uid]) {
      if (
        (await confirmDialog({
          title: 'Leave game?',
          description:
            'Your player and scores will be saved. You can rejoin using the same game code on this browser.',
          confirmLabel: 'Leave game',
          danger: true,
        })) &&
        stillHere()
      )
        context.go('/');
      return;
    }
    if (action === 'clear') {
      appState.error = appState.notice = '';
      context.render();
      return;
    }
    // Display-only audio, fullscreen and pairing controls.
    if (action === 'sound' && appState.role === 'display') {
      if (appState.displayAudio.enabled) {
        appState.displayWantsSound = false;
        appState.displayAudio.disable();
        appState.notice = 'Sound disabled on this display.';
        context.render();
      } else {
        appState.displayWantsSound = true;
        requestDisplaySound(context, true);
      }
      return;
    }
    if (action === 'fullscreen') {
      if (!document.documentElement.requestFullscreen) {
        appState.notice = 'Full screen is unavailable in this browser.';
        context.render();
        return;
      }
      void (
        document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
      ).catch(() => {
        appState.notice = 'Full screen is unavailable in this browser.';
        context.render();
      });
      return;
    }
    if (action === 'new-pair' && appState.role === 'display-pair') {
      context.replaceRoute('/display');
      return;
    }
    if (action === 'close-lobby') {
      void leaveLobby(context);
      return;
    }
    // Room creation and buzz submission.
    if (action === 'create') {
      void perform(context, async () => {
        const result = await api.createOrResumeGame();
        if (!stillHere()) return;
        context.go('/host/' + result.id);
        if (result.resumed) {
          appState.notice = 'Resumed your existing lobby.';
          context.render();
        }
      });
      return;
    }
    if (action === 'buzz' && appState.role === 'player' && appState.game) {
      const g = appState.game,
        playerId = appState.uid;
      void perform(context, async () => {
        const accepted = await api.buzz(roomId, g, playerId);
        vibrateAcceptedBuzz(
          accepted,
          stillHere() &&
            appState.role === 'player' &&
            appState.uid === playerId &&
            document.visibilityState === 'visible',
        );
      });
      return;
    }
    // Host judgement and question controls. Re-check state after confirmations.
    if (appState.game && appState.role === 'host' && action) {
      if (hostActionsBlocked(context) || (action === 'start' && !canStartGame(context, appState.game))) return;
      const question = appState.game.state.question,
        generation = appState.game.state.generation;
      if (
        action === 'end' &&
        !(await confirmDialog({
          title: 'End game?',
          description: 'The quiz will end and the final scores and statistics will be displayed.',
          confirmLabel: 'End game',
          danger: true,
        }))
      )
        return;
      if (
        action === 'restart' &&
        !(await confirmDialog({
          title: 'Restart question?',
          description: 'All attempts and scoring changes for the current question will be discarded.',
          confirmLabel: 'Restart question',
          danger: true,
        }))
      )
        return;
      if (!stillHere() || !appState.game || appState.game.owner !== appState.uid || hostActionsBlocked(context))
        return;
      if (
        action === 'restart' &&
        (question !== appState.game.state.question || generation !== appState.game.state.generation)
      ) {
        appState.error = 'The question has changed. Please select Restart question again.';
        context.render();
        return;
      }
      const g = appState.game;
      void perform(context, () => api.hostAction(roomId, g, action as Action));
    }
  });
}
