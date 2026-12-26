import { editSetting, flushSettings } from './settings';
import { perform } from './operations';
import * as api from '../firebase';
import { enableAudio } from './media';
import { type AppContext } from './context';

/** Keep input drafts and handle form submissions centrally. */
export function bindFormEvents(context: AppContext) {
  const appState = context.state;
  // Track drafts so a realtime render does not erase what the user is typing.
  context.root.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.type === 'number' && el.closest('form[data-form="settings"]')) {
      editSetting(context, el);
      return;
    }
    if (el.name === 'code') appState.draftCode = el.value.replace(/\D/g, '').slice(0, 6);
    if (el.name === 'playerName') appState.draftName = el.value;
    if (el.name === 'teamName') appState.draftTeamName = el.value;
  });

  context.root.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    if (el.closest('form[data-form="settings"]')) {
      if (!(el instanceof HTMLInputElement && el.type === 'number')) editSetting(context, el);
      return;
    }
    if (el.name === 'playerTeam') appState.draftTeam = el.value;
    if (el.name === 'pairGame') appState.pairGameId = el.value;
    if (el.name === 'newTeam') {
      appState.draftTeamChange = el.value;
      context.render();
      return;
    }
    if (el.dataset.move && appState.game) {
      const p = appState.game.players?.[el.dataset.move];
      if (p) void perform(context, () => api.movePlayer(appState.id, el.dataset.move!, p, el.value));
    }
  });

  // Route form submissions through the common busy/error handling.
  context.root.addEventListener('submit', (e) => {
    e.preventDefault();
    enableAudio(context);
    const f = e.target as HTMLFormElement,
      d = new FormData(f);
    if (f.dataset.form === 'join-code')
      void perform(context, async () => context.go('/player/' + (await api.findPlayerGame(String(d.get('code'))))));
    if (f.dataset.form === 'display-code')
      void perform(context, async () => context.go('/display/' + (await api.findGame(String(d.get('code'))))));
    if (f.dataset.form === 'pair-game' && appState.role === 'pair') {
      const gameId = String(d.get('pairGame')),
        token = appState.id,
        epoch = appState.routeEpoch;
      if (appState.pairGames.some((g) => g.id === gameId))
        void perform(context, async () => {
          await api.connectDisplay(token, gameId);
          if (epoch === appState.routeEpoch) context.replaceRoute('/host/' + gameId);
        });
    }
    if (f.dataset.form === 'player')
      void perform(context, () =>
        api.join(appState.id, String(d.get('playerName')), String(d.get('playerTeam') ?? '') || undefined),
      );
    if (f.dataset.form === 'team')
      void perform(context, async () => {
        await api.addTeam(appState.id, String(d.get('teamName')));
        appState.draftTeamName = '';
      });
    if (
      f.dataset.form === 'change-team' &&
      appState.role === 'player' &&
      appState.game?.state.phase === 'lobby' &&
      appState.game.settings.mode === 'teams' &&
      appState.game.players?.[appState.uid]
    ) {
      const roomId = appState.id,
        teamId = String(d.get('newTeam') ?? ''),
        epoch = appState.routeEpoch;
      void perform(
        context,
        async () => {
          await api.changePlayerTeam(roomId, teamId);
          if (epoch === appState.routeEpoch) {
            appState.teamEditorOpen = false;
            appState.draftTeamChange = '';
          }
        },
        'Team updated.',
      );
    }
    if (f.dataset.form === 'settings') void flushSettings(context);
  });
}
