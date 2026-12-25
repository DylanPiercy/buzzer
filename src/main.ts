import {
  questionElapsedMs,
  questionClockRunning,
  questionClockText,
  questionRemainingMs,
  questionTimeoutDue,
  questionWarningMs,
  minQuestionLimitSeconds,
  maxQuestionLimitSeconds,
  timingStatistics,
  formatQuestionTime,
  type QuestionTiming,
} from './question-clock';
import { timeoutReason, timeoutMessage, finalTimeoutResults } from './game-timeout';
import './style.css';
import QRCode from 'qrcode';
import {
  defaults,
  joiningOpen,
  joiningClosedMessage,
  playerAdmission,
  canBuzz,
  canUndo,
  competitorId,
  eligible,
  roster,
  statistics,
  buzzAnswerDurationMs,
  answerRemainingMs,
  questionResolved,
  type Game,
  type GameState,
  type Action,
  type Stats,
} from './game';
import * as api from './firebase';
import { vibrateAcceptedBuzz } from './buzz-feedback';
import { ConnectionRecovery, connectionLabels, type ConnectionStatus } from './connection-recovery';
import { gameEffect, CountdownCues } from './game-effects';
import { playGameSound } from './game-sounds';
import { DisplayAudio } from './display-audio';
import { clearDisplayEffects, showDisplayEffect, leaderboardPositions } from './display-effects';
import { connectedDisplays } from './display-presence';
import { SettingsEdits, isSettingKey } from './settings-edits';
import { confirmDialog, nameDialog, copyDialog, dismissDialog, scanDisplayDialog } from './dialogs';

const app = document.querySelector<HTMLDivElement>('#app')!;
const esc = (value: unknown) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
const checked = (v: boolean) => (v ? 'checked' : '');
const selected = (v: boolean) => (v ? 'selected' : '');
const disabled = (v: boolean) => (v ? 'disabled' : '');
const btn = (label: string, action: string, style = '', off = false) =>
  `<button type="button" data-action="${action}" class="button ${style}" ${disabled(off)}>${label}</button>`;
type Theme = 'dark' | 'light';
const themeKey = 'buzzer-theme';
function initialTheme(): Theme {
  try {
    return localStorage.getItem(themeKey) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}
let theme: Theme = initialTheme();
function applyTheme(next: Theme, persist = false) {
  theme = next;
  document.documentElement.dataset.theme = next;
  const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (themeColor) themeColor.content = next === 'light' ? '#f7f8fb' : '#0b0d12';
  const toggle = app.querySelector<HTMLButtonElement>('[data-action="theme"]');
  if (toggle) {
    const label = next === 'dark' ? 'Light' : 'Dark';
    toggle.textContent = label;
    toggle.setAttribute('aria-label', 'Switch to ' + label.toLowerCase() + ' mode');
    toggle.title = 'Switch to ' + label.toLowerCase() + ' mode';
  }
  if (persist)
    try {
      localStorage.setItem(themeKey, next);
    } catch {
      /* optional preference */
    }
}
applyTheme(theme);
let uid = '',
  id = '',
  role: 'home' | 'join' | 'host' | 'player' | 'display' | 'stats' | 'display-entry' | 'display-pair' | 'pair' = 'home';
let game: Game | null = null,
  connected = false,
  busy = false,
  error = '',
  notice = '',
  loading = true;
const recovery = new ConnectionRecovery();
let renderedConnection: ConnectionStatus | undefined;
let roomToWatch: { id: string; epoch: number } | undefined;
let roomWatchEpoch = 0;
const connectionAnnouncement = document.createElement('div');
connectionAnnouncement.className = 'sr-only';
connectionAnnouncement.setAttribute('role', 'status');
connectionAnnouncement.setAttribute('aria-live', 'polite');
connectionAnnouncement.setAttribute('aria-atomic', 'true');
document.body.append(connectionAnnouncement);
let liveSettingsOpen = false;
let settingsEdits = new SettingsEdits(),
  settingsSaving = false,
  settingsFailed = false;
let settingsTimer: ReturnType<typeof setTimeout> | undefined;
let unwatch: (() => void) | undefined,
  unpresence: (() => void) | undefined,
  presenceKey = '';
let routeEpoch = 0;
let closingLobbyEpoch: number | undefined;
let lobbyExitPending = false;
let displayConnection: ReturnType<typeof api.trackDisplay> | undefined;
let effectsBaseline: GameState | undefined;
const countdownCues = new CountdownCues();
const questionCountdownCues = new CountdownCues();
let shownExpiredQuestion = '';
let questionTimeoutAttempt: { key: string; pending: boolean; retryAt: number } | undefined;
function resetEffects() {
  effectsBaseline = undefined;
  countdownCues.reset();
  questionCountdownCues.reset();
  shownExpiredQuestion = '';
  clearDisplayEffects();
}
let draftName = '',
  draftTeam = '',
  draftCode = '',
  draftTeamName = '';
let teamEditorOpen = false,
  draftTeamChange = '';
let wake: WakeLockSentinel | undefined;
let audioContext: AudioContext | undefined;
const isDisplayFlow = () => role === 'display' || role === 'display-pair' || role === 'display-entry';
let displayWantsSound = true;
let displaySoundRequest = 0;
const displayAudio = new DisplayAudio(undefined, () => {
  if (isDisplayFlow()) render();
});
function requestDisplaySound(explicit = false) {
  if (!isDisplayFlow() || !displayWantsSound || displayAudio.enabled) return;
  const epoch = routeEpoch,
    request = ++displaySoundRequest;
  // Invoke resume synchronously, before the first await, to retain any user activation.
  void displayAudio.enable().then((enabled) => {
    if (epoch !== routeEpoch || request !== displaySoundRequest || !isDisplayFlow() || !displayWantsSound) return;
    if (explicit) notice = enabled ? 'Sound enabled on this display.' : 'Sound could not be enabled on this display.';
    render();
  });
}
const activeAudio = () => (role === 'display' ? displayAudio.context : audioContext);
let closePair: (() => Promise<void>) | undefined;
let pairToken = '',
  pairExpiresAt = 0,
  pairExpired = false,
  pairGameId = '';
let pairGames: Awaited<ReturnType<typeof api.pairableGames>> = [];
const qrCache = new Map<string, string>();
const qrPending = new Set<string>();
function routeLink(kind: string, gameId: string) {
  return new URL(`/${kind}/${gameId}`, location.origin).href;
}
function joinLink(code: string) {
  return new URL(`/join?code=${code}`, location.origin).href;
}
function copyRow(url: string, label: string) {
  return `<div class="copy-row"><span class="url">${esc(url)}</span><button type="button" class="button small" data-copy="${esc(url)}">${label}</button></div>`;
}
function qr(code: string) {
  return qrImage(joinLink(code), 'Scan to join game ' + code);
}
function qrImage(url: string, alt: string) {
  if (!qrCache.has(url) && !qrPending.has(url)) {
    qrPending.add(url);
    void QRCode.toDataURL(url, { width: 420, margin: 4, color: { dark: '#101b28', light: '#ffffff' } })
      .then((data) => {
        qrCache.set(url, data);
        qrPending.delete(url);
        render();
      })
      .catch(() => {
        qrPending.delete(url);
      });
  }
  return qrCache.has(url)
    ? `<img class="qr" src="${qrCache.get(url)}" alt="${esc(alt)}">`
    : '<div class="qr placeholder">QR</div>';
}
function go(path: string) {
  history.pushState(null, '', path);
  void loadRoute();
}
function replaceRoute(path: string) {
  history.replaceState(null, '', path);
  void loadRoute();
}
function disposePair() {
  const close = closePair;
  closePair = undefined;
  if (close) void close();
}
async function openPairTicket(epoch: number) {
  const ticket = await api.createDisplayPair();
  if (epoch !== routeEpoch) {
    void ticket.close();
    return;
  }
  closePair = ticket.close;
  pairToken = ticket.token;
  unwatch = api.watchDisplayPair(
    ticket.token,
    (incoming) => {
      if (epoch !== routeEpoch) return;
      loading = false;
      if (!incoming || incoming.createdAt + api.pairLifetimeMs <= api.now()) {
        pairExpired = true;
        unwatch?.();
        disposePair();
        render();
        return;
      }
      if (incoming.gameId) {
        replaceRoute('/display/' + incoming.gameId);
        return;
      }
      pairExpiresAt = incoming.createdAt + api.pairLifetimeMs;
      render();
    },
    () => {
      if (epoch !== routeEpoch) return;
      loading = false;
      pairExpired = true;
      disposePair();
      error = 'The display pairing is unavailable. Generate a new QR code.';
      render();
    },
  );
}
function playBuzz() {
  const ctx = activeAudio();
  if (!ctx || ctx.state !== 'running') return;
  const t = ctx.currentTime;
  const body = ctx.createOscillator(),
    accent = ctx.createOscillator();
  const bodyLevel = ctx.createGain(),
    accentLevel = ctx.createGain();
  const filter = ctx.createBiquadFilter(),
    envelope = ctx.createGain();

  // A punchy two-part arcade buzzer: raspy low tone plus a bright, playful chirp.
  body.type = 'sawtooth';
  body.frequency.setValueAtTime(310, t);
  body.frequency.exponentialRampToValueAtTime(215, t + 0.09);
  body.frequency.setValueAtTime(365, t + 0.105);
  body.frequency.exponentialRampToValueAtTime(155, t + 0.32);
  bodyLevel.gain.value = 0.32;

  accent.type = 'square';
  accent.frequency.setValueAtTime(590, t);
  accent.frequency.exponentialRampToValueAtTime(430, t + 0.09);
  accent.frequency.setValueAtTime(810, t + 0.105);
  accent.frequency.exponentialRampToValueAtTime(390, t + 0.32);
  accentLevel.gain.value = 0.13;

  // Tame the harshest harmonics, with a snappy attack and a smooth tail.
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(2100, t);
  filter.frequency.exponentialRampToValueAtTime(1150, t + 0.34);
  filter.Q.value = 0.7;
  envelope.gain.setValueAtTime(0.001, t);
  envelope.gain.linearRampToValueAtTime(0.76, t + 0.006);
  envelope.gain.exponentialRampToValueAtTime(0.008, t + 0.095);
  envelope.gain.setValueAtTime(0.008, t + 0.105);
  envelope.gain.linearRampToValueAtTime(0.88, t + 0.112);
  envelope.gain.exponentialRampToValueAtTime(0.001, t + 0.34);

  body.connect(bodyLevel).connect(filter);
  accent.connect(accentLevel).connect(filter);
  filter.connect(envelope).connect(ctx.destination);
  body.start(t);
  accent.start(t);
  body.stop(t + 0.35);
  accent.stop(t + 0.35);
  body.onended = () => {
    body.disconnect();
    accent.disconnect();
    bodyLevel.disconnect();
    accentLevel.disconnect();
    filter.disconnect();
    envelope.disconnect();
  };
}
function enableAudio() {
  if (isDisplayFlow()) return; // Displays use their own AudioContext.
  try {
    audioContext ??= new AudioContext();
    void audioContext.resume().catch(() => {});
  } catch {
    /* optional audio */
  }
}
let wakePending = false;
function wantsWake(): boolean {
  return (
    !!game && game.state.phase !== 'ended' && (role === 'display' || (role === 'player' && !!game.players?.[uid]))
  );
}
async function wakeScreen() {
  if (wake && !wantsWake()) {
    const previous = wake;
    wake = undefined;
    await previous.release().catch(() => {});
  }
  if (
    !('wakeLock' in navigator) ||
    document.visibilityState !== 'visible' ||
    !wantsWake() ||
    wakePending ||
    (wake && !wake.released)
  )
    return;
  wakePending = true;
  try {
    const requested = await navigator.wakeLock.request('screen');
    if (wantsWake()) wake = requested;
    else await requested.release();
  } catch {
    /* optional, requires HTTPS or localhost */
  } finally {
    wakePending = false;
  }
}
document.addEventListener('visibilitychange', () => {
  void wakeScreen();
});
const online = (playerId: string) => !!Object.keys(game?.presence?.[playerId] ?? {}).length;
const names = (g: Game) => ({ ...g.state.competitors, ...roster(g.players, g.teams, g.settings) });
function clearDisplayPresence() {
  const previous = displayConnection;
  displayConnection = undefined;
  previous?.close();
}
function exitDisplay(removed = false) {
  if (document.fullscreenElement && document.exitFullscreen) void document.exitFullscreen().catch(() => {});
  replaceRoute('/');
  if (removed) {
    notice = 'The host disconnected this display.';
    render();
  }
}
function setDisplayPresence() {
  if (role !== 'display' || !game) {
    clearDisplayPresence();
    return;
  }
  if (displayConnection) return;
  const epoch = routeEpoch;
  displayConnection = api.trackDisplay(
    id,
    uid,
    () => {
      if (epoch === routeEpoch && role === 'display') exitDisplay(true);
    },
    () => {
      if (epoch === routeEpoch && role === 'display' && game) {
        notice = 'Display connection could not be registered. It may not appear on the host screen.';
        render();
      }
    },
  );
}
function setPresence() {
  setDisplayPresence();
  const key =
    game && ((role === 'host' && game.owner === uid) || (role === 'player' && game.players?.[uid]))
      ? id + ':' + uid
      : '';
  if (key === presenceKey) return;
  unpresence?.();
  unpresence = undefined;
  presenceKey = key;
  if (key) unpresence = api.presence(id, uid);
}
function isHostLobby(): boolean {
  return role === 'host' && !!game && game.owner === uid && game.state.phase === 'lobby';
}
async function leaveLobby(destination = '/', replace = false) {
  if (!isHostLobby() || lobbyExitPending || busy) return;
  if (!connected) {
    error = 'Reconnect before closing the lobby so all players and displays can be disconnected.';
    render();
    return;
  }
  const epoch = routeEpoch,
    roomId = id,
    code = game!.code;
  lobbyExitPending = true;
  try {
    const confirmed = await confirmDialog({
      title: 'Close this game?',
      description:
        'This unstarted game will be deleted and everyone will return to the homepage. You can create a new game afterwards.',
      confirmLabel: 'Close game',
      danger: true,
    });
    if (!confirmed || epoch !== routeEpoch) return;
    if (!isHostLobby()) {
      error = 'The game has started. Use End game instead.';
      render();
      return;
    }
    if (!connected || busy) {
      error = 'Wait until the connection and pending actions are ready before closing the game.';
      render();
      return;
    }
    if (settingsTimer !== undefined) clearTimeout(settingsTimer);
    settingsTimer = undefined;
    closingLobbyEpoch = epoch;
    busy = true;
    error = notice = '';
    render();
    await api.closeLobby(roomId, code);
    if (epoch !== routeEpoch) return;
    if (replace) replaceRoute(destination);
    else go(destination);
    if (role === 'home') {
      notice = 'Game closed. All players and displays were disconnected.';
      render();
    }
  } catch (e) {
    if (epoch === routeEpoch) {
      error = explain(e);
      render();
    }
  } finally {
    if (closingLobbyEpoch === epoch) closingLobbyEpoch = undefined;
    lobbyExitPending = false;
    if (epoch === routeEpoch) {
      busy = false;
      // A failed local delete can transiently cancel the watcher. Reattach to
      // the current room before allowing more host controls.
      if (roomToWatch && recovery.transportUp && !unwatch) {
        recovery.waitForRoom();
        connected = recovery.ready;
        startRoomWatch();
      }
      render();
    }
  }
}

function returnFromClosedLobby() {
  if (role === 'display' && document.fullscreenElement && document.exitFullscreen)
    void document.exitFullscreen().catch(() => {});
  replaceRoute('/');
  notice = 'This lobby is no longer available. Ask the host for a new game code.';
  render();
}
let timeoutCleanupRoom = '';
function handleGameTimeout(g: Game): boolean {
  const reason = timeoutReason(g, api.now());
  if (!reason) return false;
  if (timeoutCleanupRoom !== id) {
    timeoutCleanupRoom = id;
    void api.cleanupTimedOutGame(id, g).catch(() => {
      /* next access can retry */
    });
  }
  if (role === 'stats' && g.state.phase !== 'lobby') {
    notice = timeoutMessage(reason);
    return false;
  }
  if (role === 'display' && document.fullscreenElement && document.exitFullscreen)
    void document.exitFullscreen().catch(() => {});
  const route = role === 'host' && g.state.phase !== 'lobby' ? '/stats/' + id : '/';
  replaceRoute(route);
  notice = timeoutMessage(reason);
  render();
  return true;
}
function wasGuestInLobby(): boolean {
  return !!game && game.state.phase === 'lobby' && (role === 'player' || role === 'display');
}
function canEditGameSettings(): boolean {
  return role === 'host' && !!game && game.owner === uid && game.state.phase !== 'ended';
}
function hostActionsBlocked(): boolean {
  return (
    busy ||
    !connected ||
    settingsSaving ||
    settingsEdits.pending ||
    (!!game && questionTimeoutDue(game.state, api.now()))
  );
}
function resetSettingsEdits(saveBeforeLeaving = false) {
  if (settingsTimer !== undefined) clearTimeout(settingsTimer);
  settingsTimer = undefined;
  if (saveBeforeLeaving && canEditGameSettings() && connected && settingsEdits.pending) {
    const { patch, entries } = settingsEdits.batch();
    if (entries.size)
      void api.saveSettings(id, patch).catch(() => {
        /* the room may already have closed */
      });
  }
  settingsEdits = new SettingsEdits();
  settingsSaving = false;
  settingsFailed = false;
}
function canStartGame(g: Game): boolean {
  const count = Object.keys(roster(g.players, g.teams, g.settings)).length;
  const unassigned =
    g.settings.mode === 'teams' && Object.values(g.players ?? {}).some((p) => !p.teamId || !g.teams?.[p.teamId]);
  return !busy && connected && !settingsSaving && !settingsEdits.pending && count >= 2 && !unassigned;
}
function settingsStatus(): string {
  const validation = settingsEdits.validationMessage;
  if (validation) return validation;
  if (settingsFailed) return 'Could not save changes. Retry.';
  if (!connected && settingsEdits.pending) return 'Offline — waiting to save.';
  if (settingsSaving || settingsEdits.pending) return 'Saving changes…';
  return 'Changes saved automatically';
}
function syncSettingsUi() {
  const status = app.querySelector<HTMLElement>('[data-settings-status]');
  if (status) {
    status.textContent = settingsStatus();
    status.classList.toggle('settings-error', settingsEdits.hasInvalid || settingsFailed);
  }
  const retry = app.querySelector<HTMLElement>('[data-action="retry-settings"]');
  if (retry) retry.hidden = !settingsFailed;
  for (const field of app.querySelectorAll<HTMLInputElement>('form[data-form="settings"] input[type="number"]')) {
    if (isSettingKey(field.name)) field.setAttribute('aria-invalid', String(settingsEdits.invalid(field.name)));
  }
  const start = app.querySelector<HTMLButtonElement>('[data-action="start"]');
  if (start && isHostLobby() && game) start.disabled = !canStartGame(game);
  const discard = app.querySelector<HTMLButtonElement>('[data-action="discard-settings"]');
  if (discard)
    discard.hidden = settingsSaving || !settingsEdits.pending || (!settingsFailed && !settingsEdits.hasInvalid);
  if (game && canEditGameSettings() && !isHostLobby()) {
    for (const button of app.querySelectorAll<HTMLButtonElement>('[data-action]')) {
      const action = button.dataset.action;
      if (
        action &&
        ['correct', 'incorrect', 'dismiss', 'next', 'reopen', 'restart', 'pause', 'resume', 'end', 'undo'].includes(
          action,
        )
      )
        button.disabled = hostActionsBlocked() || (action === 'undo' && !canUndo(game.state));
    }
    const toggle = app.querySelector<HTMLButtonElement>('[data-action="edit-game-settings"]');
    if (toggle && liveSettingsOpen) toggle.disabled = settingsSaving || settingsEdits.pending;
  }
}
async function flushSettings() {
  if (settingsTimer !== undefined) clearTimeout(settingsTimer);
  settingsTimer = undefined;
  if (settingsSaving || !connected || !canEditGameSettings() || closingLobbyEpoch === routeEpoch) {
    syncSettingsUi();
    return;
  }
  const edits = settingsEdits,
    batch = edits.batch(),
    roomId = id,
    epoch = routeEpoch;
  if (!batch.entries.size) {
    syncSettingsUi();
    return;
  }
  settingsSaving = true;
  settingsFailed = false;
  syncSettingsUi();
  let saved = false;
  try {
    await api.saveSettings(roomId, batch.patch);
    if (epoch !== routeEpoch || edits !== settingsEdits) return;
    edits.acknowledge(batch);
    saved = true;
  } catch {
    if (epoch === routeEpoch && edits === settingsEdits) settingsFailed = true;
  } finally {
    if (epoch === routeEpoch && edits === settingsEdits) {
      settingsSaving = false;
      syncSettingsUi();
      if (saved && edits.batch().entries.size) void flushSettings();
    }
  }
}
function editSetting(el: HTMLInputElement | HTMLSelectElement) {
  if (!canEditGameSettings() || busy || !isSettingKey(el.name) || (el.name === 'mode' && !isHostLobby())) return;
  const numeric = el instanceof HTMLInputElement && el.type === 'number';
  const raw = el instanceof HTMLInputElement && el.type === 'checkbox' ? el.checked : el.value;
  settingsEdits.edit(el.name, raw);
  settingsFailed = false;
  syncSettingsUi();
  if (settingsTimer !== undefined) clearTimeout(settingsTimer);
  settingsTimer = undefined;
  if (numeric) settingsTimer = setTimeout(() => void flushSettings(), 350);
  else void flushSettings();
}
function stopRoomWatch() {
  ++roomWatchEpoch;
  unwatch?.();
  unwatch = undefined;
}
function startRoomWatch() {
  const target = roomToWatch;
  if (!target || !recovery.transportUp || unwatch) return;
  const watchEpoch = ++roomWatchEpoch;
  const current = () =>
    roomToWatch === target && target.epoch === routeEpoch && watchEpoch === roomWatchEpoch && recovery.transportUp;
  const stop = api.watchGame(
    target.id,
    (incoming) => {
      if (!current()) return;
      if (!incoming && closingLobbyEpoch === routeEpoch) return;
      if (!incoming && wasGuestInLobby()) {
        returnFromClosedLobby();
        return;
      }
      const initial = !connected;
      game = incoming;
      loading = false;
      if (!incoming || incoming.expiresAt <= api.now()) {
        game = null;
        error = 'This game has expired or does not exist.';
      } else if ((role === 'host' || role === 'stats') && incoming.owner !== uid) {
        game = null;
        error = 'This is a host-only link. Open it in the browser that created the game.';
      }
      // A newly attached room listener has delivered a complete snapshot.
      // Only now unlock controls, and do not replay effects missed during the outage.
      if (initial) {
        if (game) recovery.roomReady(Date.now());
        else recovery.roomUnavailable();
        connected = recovery.ready;
      }
      if (game && connected && handleGameTimeout(game)) return;
      if (!isHostLobby()) settingsEdits.discard('mode');
      if (!canEditGameSettings() && (settingsEdits.pending || settingsSaving)) resetSettingsEdits();
      if (!game || game.state.phase !== 'lobby' || game.settings.mode !== 'teams' || !game.players?.[uid]) {
        teamEditorOpen = false;
        draftTeamChange = '';
      }
      if (game && (role === 'host' || role === 'stats')) api.rememberParticipation(id, game, uid);
      const event = game && connected ? gameEffect(effectsBaseline, game.state) : undefined;
      const ranks = role === 'display' && event && 'points' in event ? leaderboardPositions(app) : undefined;
      if (!game || (effectsBaseline && game.state.generation !== effectsBaseline.generation)) clearDisplayEffects();
      effectsBaseline = game && connected ? game.state : undefined;
      setPresence();
      render();
      void wakeScreen();
      if (initial && connected && canEditGameSettings() && settingsEdits.pending) void flushSettings();
      if (game && event) {
        if (event.kind === 'buzz' && game.settings.sound && (role === 'host' || role === 'display')) playBuzz();
        if (
          event.kind === 'question-timeout' &&
          game.settings.countdownSoundEffects !== false &&
          (role === 'host' || role === 'display')
        )
          playGameSound(activeAudio(), event.kind);
        if (role === 'display') {
          if (game.settings.displayAnimations !== false) showDisplayEffect(app, event, ranks);
          if (game.settings.gameSoundEffects !== false && event.kind !== 'buzz' && event.kind !== 'question-timeout')
            playGameSound(activeAudio(), event.kind);
        }
      }
    },
    () => {
      if (!current()) return;
      if (closingLobbyEpoch === routeEpoch) {
        stopRoomWatch();
        return;
      }
      if (wasGuestInLobby()) {
        returnFromClosedLobby();
        return;
      }
      roomToWatch = undefined;
      stopRoomWatch();
      recovery.roomUnavailable();
      connected = recovery.ready;
      game = null;
      resetEffects();
      loading = false;
      error = 'This game is unavailable or has expired.';
      setPresence();
      render();
    },
  );
  if (current()) unwatch = stop;
  else stop();
}
async function loadRoute() {
  const wasDisplayFlow = isDisplayFlow();
  resetSettingsEdits(closingLobbyEpoch !== routeEpoch);
  liveSettingsOpen = false;
  timeoutCleanupRoom = '';
  const epoch = ++routeEpoch;
  clearDisplayPresence();
  dismissDialog();
  roomToWatch = undefined;
  stopRoomWatch();
  disposePair();
  pairToken = pairGameId = '';
  pairExpiresAt = 0;
  pairExpired = false;
  pairGames = [];
  unpresence?.();
  unwatch = unpresence = undefined;
  presenceKey = '';
  game = null;
  error = notice = '';
  busy = false;
  loading = true;
  resetEffects();
  draftName = draftTeam = draftTeamName = draftTeamChange = '';
  teamEditorOpen = false;
  const [, path = '', gameId = ''] = location.pathname.split('/');
  role =
    path === 'join'
      ? 'join'
      : path === 'display-code'
        ? 'display-entry'
        : (path === 'display' && !gameId) || path === 'pair-display'
          ? 'display-pair'
          : path === 'pair'
            ? 'pair'
            : ['host', 'player', 'display', 'stats'].includes(path)
              ? (path as typeof role)
              : 'home';
  if (isDisplayFlow()) {
    if (!wasDisplayFlow) displayWantsSound = true;
    // Preserve the context unlocked while opening/pairing the display.
    requestDisplaySound();
  } else if (wasDisplayFlow) {
    displayAudio.disable();
    displayWantsSound = true;
  }
  if (['host', 'player', 'display', 'stats'].includes(role)) recovery.waitForRoom();
  else recovery.roomReady(Date.now());
  connected = recovery.ready;
  id = gameId;
  draftCode = new URLSearchParams(location.search).get('code') ?? '';
  void wakeScreen();
  render();
  try {
    uid = (await api.identity()).uid;
    if (epoch !== routeEpoch) return;
    if (role === 'join' && /^\d{6}$/.test(draftCode)) {
      const found = await api.findPlayerGame(draftCode);
      if (epoch === routeEpoch) go('/player/' + found);
      return;
    }
    if (role === 'display-pair') {
      await openPairTicket(epoch);
      return;
    }
    if (role === 'pair') {
      if (!/^[a-f0-9]{32}$/.test(id)) throw new Error('Invalid display pairing link.');
      const games = await api.pairableGames();
      if (epoch !== routeEpoch) return;
      pairGames = games;
      pairGameId = games[0]?.id ?? '';
      loading = false;
      render();
      return;
    }
    if (role === 'home' || role === 'join' || role === 'display-entry') {
      loading = false;
      render();
      if (role === 'home') void refreshHistory();
      return;
    }
    if (!/^[a-f0-9-]{20,40}$/.test(id)) throw new Error('Invalid game link.');
    roomToWatch = { id, epoch };
    startRoomWatch();
  } catch (e) {
    if (epoch !== routeEpoch) return;
    recovery.roomUnavailable();
    connected = recovery.ready;
    loading = false;
    error = explain(e);
    render();
  }
}
function explain(e: unknown): string {
  const s = e instanceof Error ? e.message : String(e);
  if (/permission.denied/i.test(s))
    return 'This action was not permitted. The game may have changed, closed or expired.';
  if (/network|failed to fetch/i.test(s))
    return 'Unable to connect. Check your internet connection or Firebase emulators.';
  return s;
}
function connectionMessage(status: ConnectionStatus): string {
  if (status === 'lost') return 'Connection lost. Game controls are unavailable. Reconnecting automatically.';
  if (status === 'reconnecting') return 'Trying to reconnect automatically. Check your internet connection.';
  if (status === 'syncing') return 'Connected to Firebase. Synchronising the latest game state…';
  if (status === 'restored') return 'Connection restored. You can continue.';
  return connectionLabels[status];
}
function recoveryBanner() {
  const status = recovery.status(Date.now());
  if (status === 'connected' || status === 'connecting' || status === 'restored') return '';
  // Keep the last screen visible, but clearly mark it as not live until recovered.
  const detail = !connected && game ? ' Last known game state is shown.' : '';
  const description =
    status === 'lost'
      ? 'Reconnecting automatically. Game controls are unavailable.'
      : status === 'reconnecting'
        ? 'Check your internet connection. Reconnection is automatic.'
        : 'Getting the latest game state. Please wait.';
  return `<div class="connection-banner ${status}"><strong>${connectionLabels[status]}</strong><span>${esc(description + detail)}</span></div>`;
}
function header() {
  const status = recovery.status(Date.now());
  return `<header class="topbar"><a class="brand" href="/" data-nav="/">Buzzer</a><div class="header-right">${role !== 'home' && role !== 'join' ? `<span class="role-tag">${role}</span>` : ''}<span class="connection ${status}"><span aria-hidden="true"></span>${connectionLabels[status]}</span><button type="button" class="theme-toggle" data-action="theme" aria-label="Switch to ${theme === 'dark' ? 'light' : 'dark'} mode" title="Switch to ${theme === 'dark' ? 'light' : 'dark'} mode">${theme === 'dark' ? 'Light' : 'Dark'}</button></div></header>`;
}
function shell(content: string, css = '') {
  return `${header()}<main class="container ${css}">${recoveryBanner()}${error ? `<div class="alert error" role="alert">${esc(error)} <button type="button" data-action="clear" aria-label="Dismiss message">×</button></div>` : ''}${notice ? `<div class="alert notice" role="status">${esc(notice)} <button type="button" data-action="clear" aria-label="Dismiss message">×</button></div>` : ''}${content}</main>`;
}
async function refreshHistory() {
  const epoch = routeEpoch;
  if (!uid || role !== 'home') return;
  await api.refreshHostedRooms(uid);
  if (epoch === routeEpoch) render();
}
function home() {
  const sessions = api.hostedRooms(uid);
  return `<section class="hero"><h1>Ready to <em>buzz in?</em></h1><p>The live buzzer for your next quiz night.</p></section><div class="home-grid"><section class="panel home-card"><h2>Host a game</h2><p>Create a room, invite players and run the quiz.</p>${btn('Create game →', 'create', 'primary', busy || !connected)}</section><section class="panel home-card"><h2>Join a game</h2><p>Enter the six-digit code from your quiz host.</p><form data-form="join-code"><label class="sr-only" for="code">Game code</label><input id="code" name="code" type="text" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="000000" value="${esc(draftCode)}" required autocomplete="off" class="code-input"><button class="button primary" ${disabled(busy || !connected)}>Join game →</button></form></section><section class="panel home-card display-home"><h2>Open a display</h2><p>Show the live game on a TV or projector without joining as a player.</p><a class="button" href="/display" data-nav="/display">Open display →</a></section></div>${sessions.length ? `<section class="panel resume"><h2>Your recent games</h2>${sessions.map((r) => `<div class="session"><span>Game ${esc(r.code)}</span><div class="session-actions"><a class="button small" href="/stats/${esc(r.id)}" data-nav="/stats/${esc(r.id)}">View stats</a><button type="button" class="button small danger-outline" data-action="delete-history" data-room="${esc(r.id)}" aria-label="Delete game ${esc(r.code)} from recent games">Delete</button></div></div>`).join('')}</section>` : ''}`;
}
function joinPanel() {
  return `<section class="panel narrow"><h1>Join a game</h1><form data-form="join-code"><label for="code">Game code</label><input id="code" name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" value="${esc(draftCode)}" required><button class="button primary" ${disabled(busy || !connected)}>Find game</button></form></section>`;
}
function displayEntry() {
  return `<section class="panel narrow"><h1>Open a display</h1><form data-form="display-code"><label for="code">Game code</label><input id="code" name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" value="${esc(draftCode)}" required autocomplete="off" class="code-input"><button class="button primary" ${disabled(busy || !connected)}>Open display</button></form><div class="pair-option"><a class="button" data-nav="/display" href="/display">Back to QR pairing</a></div></section>`;
}
function displayPair() {
  const alternatives =
    '<div class="toolbar pair-actions"><a class="button" data-nav="/display-code" href="/display-code">Enter game code instead</a><a class="button" data-nav="/" href="/">Cancel</a></div>';
  if (loading)
    return `<section class="panel pair-screen"><h1>Pair your display</h1><p role="status">Generating QR code…</p>${alternatives}</section>`;
  if (pairExpired || !pairToken)
    return `<section class="panel narrow"><h1>Pair your display</h1><p>This pairing code is no longer available.</p>${btn('Generate new QR code', 'new-pair', 'primary', !connected)}${alternatives}</section>`;
  return `<section class="panel pair-screen"><h1>Pair your display</h1><p>On your host screen, select Scan display QR and point the camera at this code.</p><div class="pair-qr">${qrImage(routeLink('pair', pairToken), 'Scan to pair this display')}</div><p role="status">${connected ? 'Waiting for the host to connect…' : 'Waiting for connection…'}</p><p class="muted">The QR code is valid for five minutes and can only be used once.</p>${alternatives}</section>`;
}
function confirmPair() {
  if (error && !/^[a-f0-9]{32}$/.test(id))
    return '<section class="panel narrow"><h1>Invalid pairing link</h1><a class="button" data-nav="/" href="/">Back to home</a></section>';
  if (!pairGames.length)
    return '<section class="panel narrow"><h1>Host required</h1><p>Only the host of an active game can pair this display. Open this QR link in the same browser that created the game.</p><a class="button" data-nav="/" href="/">Back to home</a></section>';
  return `<section class="panel narrow"><h1>Connect a display</h1><p>Choose your game to show on the TV.</p><form data-form="pair-game"><label>Game<select name="pairGame">${pairGames.map((g) => `<option value="${esc(g.id)}" ${selected(g.id === pairGameId)}>Game ${esc(g.code)}</option>`).join('')}</select></label><button class="button primary" ${disabled(busy || !connected)}>Connect display</button><a class="button" data-nav="/" href="/">Cancel</a></form></section>`;
}
function invite(g: Game, display = false) {
  if (!joiningOpen(g)) return '';
  return `<section class="panel invite"><div><h2>Join the quiz</h2><div class="join-code">${esc(g.code)}</div><p>Enter this code or scan the QR code.</p>${!display ? copyRow(joinLink(g.code), 'Copy link') : ''}</div>${qr(g.code)}</section>`;
}
function playerList(g: Game, editable: boolean) {
  const teams = Object.entries(g.teams ?? {});
  const players = Object.entries(g.players ?? {});
  const list = (items: typeof players) =>
    items.length
      ? items
          .map(
            ([pid, p]) =>
              `<li class="person"><span class="presence ${online(pid) ? 'present' : ''}" title="${online(pid) ? 'Connected' : 'Disconnected'}"></span><span>${esc(p.name)}</span>${editable && g.settings.mode === 'teams' && teams.length ? `<select aria-label="Team for ${esc(p.name)}" data-move="${esc(pid)}" ${disabled(busy || !connected)}>${!p.teamId || !g.teams?.[p.teamId] ? '<option value="" disabled selected>Assign team</option>' : ''}${teams.map(([tid, t]) => `<option value="${esc(tid)}" ${selected(p.teamId === tid)}>${esc(t.name)}</option>`).join('')}</select>` : ''}${!editable && g.settings.mode === 'teams' ? `<span class="muted">${esc(g.teams?.[p.teamId ?? '']?.name ?? 'Unassigned')}</span>` : ''}${editable ? `<button type="button" class="text-button" data-remove-player="${esc(pid)}" aria-label="Remove ${esc(p.name)}" ${disabled(busy || !connected)}>Remove</button>` : ''}</li>`,
          )
          .join('')
      : '<li class="muted empty">No players yet</li>';
  return `<section class="panel"><div class="section-heading"><h2>Players</h2><span class="count">${players.length} joined · ${players.filter(([pid]) => online(pid)).length} online</span></div><ul class="people">${list(players)}</ul>${editable && g.settings.mode === 'teams' ? `<h3>Teams</h3><ul class="people">${teams.map(([tid, t]) => `<li class="person"><span>${esc(t.name)}</span><span class="muted">${players.filter(([, p]) => p.teamId === tid).length} members</span><button type="button" class="text-button" data-rename-team="${esc(tid)}" ${disabled(busy || !connected)}>Rename</button><button type="button" class="text-button" data-remove-team="${esc(tid)}" ${disabled(busy || !connected || players.some(([, p]) => p.teamId === tid))}>Remove</button></li>`).join('') || '<li class="muted">Create at least two teams.</li>'}</ul><form data-form="team" class="inline-form"><input name="teamName" aria-label="Team name" maxlength="32" placeholder="New team name" value="${esc(draftTeamName)}" required><button class="button" ${disabled(busy || !connected)}>Add team</button></form>` : ''}</section>`;
}
function settings(g: Game) {
  const s = g.settings,
    locked = g.state.phase !== 'lobby',
    mode = locked ? s.mode : settingsEdits.value('mode', s.mode);
  const correct = settingsEdits.value('correctPoints', String(s.correctPoints));
  const incorrect = settingsEdits.value('incorrectPoints', String(s.incorrectPoints));
  const countdown = Number(settingsEdits.value('answerTimeSeconds', String(s.answerTimeSeconds ?? 0)));
  const questionEnabled = settingsEdits.value('questionTimerEnabled', s.questionTimerEnabled ?? false) === true;
  const questionLimit = settingsEdits.value('questionTimeLimitSeconds', String(s.questionTimeLimitSeconds ?? 0));
  return `<section class="panel"><div class="section-heading"><h2>Game settings</h2><span class="settings-status ${settingsEdits.hasInvalid || settingsFailed ? 'settings-error' : ''}" data-settings-status role="status">${esc(settingsStatus())}</span></div><form data-form="settings" class="settings"><label>Game mode<select name="mode" ${disabled(locked || busy)}><option value="teams" ${selected(mode === 'teams')}>Teams</option><option value="individual" ${selected(mode === 'individual')}>Individual</option></select>${locked ? '<small>Game mode is locked after the quiz starts.</small>' : ''}</label><div class="setting-points"><label>Correct answer points<input name="correctPoints" ${disabled(busy)} type="number" min="0" max="100" step="1" value="${esc(correct)}" aria-invalid="${settingsEdits.invalid('correctPoints')}" required></label><label>Incorrect answer points<input name="incorrectPoints" ${disabled(busy)} type="number" min="-100" max="0" step="1" value="${esc(incorrect)}" aria-invalid="${settingsEdits.invalid('incorrectPoints')}" required></label></div><label>Answer countdown<select name="answerTimeSeconds" ${disabled(busy)}><option value="0" ${selected(countdown === 0)}>Off</option>${Array.from(
    { length: 13 },
    (_, i) => i + 3,
  )
    .map((seconds) => `<option value="${seconds}" ${selected(countdown === seconds)}>${seconds} seconds</option>`)
    .join(
      '',
    )}</select><small>Changes apply to the next buzz, not a countdown already in progress. The host still decides the answer.</small></label><label class="check-row"><input name="questionTimerEnabled" type="checkbox" ${disabled(busy)} ${checked(questionEnabled)}><span>Enable question timer</span></label><label>Maximum question time (seconds)<input name="questionTimeLimitSeconds" type="number" min="0" max="${maxQuestionLimitSeconds}" step="1" value="${esc(questionLimit)}" aria-invalid="${settingsEdits.invalid('questionTimeLimitSeconds')}" ${disabled(busy)} required><small>When the question timer is enabled: 0 = stopwatch, ${minQuestionLimitSeconds}–${maxQuestionLimitSeconds} = countdown. Changes apply to the next question or a restart.</small></label>${(
    [
      ['eliminateOnIncorrect', 'Eliminate on incorrect answer'],
      ['skipFinalBuzz', 'Skip final competitor’s buzz'],
      ['midGameJoin', 'Allow new players to join during the game'],
      ['sound', 'Buzzer sound (host and display)'],
      ['countdownSoundEffects', 'Countdown sound effects (host and display)'],
      ['gameSoundEffects', 'Game sound effects (display)'],
      ['displayAnimations', 'Display animations'],
    ] as const
  )
    .map(
      ([key, label]) =>
        `<label class="check-row"><input name="${key}" type="checkbox" ${disabled(busy)} ${checked(settingsEdits.value(key, s[key] ?? defaults[key] ?? false) === true)}><span>${label}</span></label>`,
    )
    .join(
      '',
    )}<button type="button" class="button small" data-action="retry-settings" ${settingsFailed ? '' : 'hidden'}>Retry</button>${locked ? `<button type="button" class="button small" data-action="discard-settings" ${!settingsSaving && settingsEdits.pending && (settingsFailed || settingsEdits.hasInvalid) ? '' : 'hidden'}>Discard unsaved changes</button>` : ''}</form></section>`;
}
function displayConnections(g: Game) {
  const displays = connectedDisplays(g.displays);
  return `<section class="panel display-connections"><div class="section-heading"><h2>Connected displays</h2><span class="count">${displays.length} connected</span></div>${displays.length ? `<ul class="people">${displays.map((d) => `<li class="person"><span class="presence present" aria-label="Connected"></span><span>${esc(d.name)}</span><button type="button" class="button small danger-outline" data-remove-display="${esc(d.id)}" aria-label="Remove ${esc(d.name)}" ${disabled(busy || !connected)}>Remove</button></li>`).join('')}</ul>` : '<p class="muted">No displays connected.</p>'}</section>`;
}
function hostLobby(g: Game) {
  const count = Object.keys(roster(g.players, g.teams, g.settings)).length;
  const unassigned =
    g.settings.mode === 'teams' && Object.values(g.players ?? {}).some((p) => !p.teamId || !g.teams?.[p.teamId]);
  return `<div class="page-heading"><div><span class="eyebrow">GAME LOBBY</span><h1>Get everyone in.</h1></div><div class="toolbar">${btn('Close game', 'close-lobby', 'danger-outline', busy || !connected)}${btn('Start game →', 'start', 'primary', !canStartGame(g))}</div></div><p class="muted">${count} competing ${g.settings.mode === 'teams' ? 'teams' : 'players'} · At least two required.${unassigned ? ' Assign all players to teams before starting.' : ''}</p><div class="columns"><div class="stack">${invite(g)}${playerList(g, true)}</div><div class="stack"><section class="panel"><h2>Big screen</h2><p>On the TV, choose Open a display to show the pairing QR code.</p><div class="toolbar">${btn('Scan display QR', 'scan-display', 'primary', busy || !connected)}<a class="button" target="_blank" rel="noopener" href="/display/${id}">Open display ↗</a></div>${copyRow(routeLink('display', id), 'Copy URL')}</section>${displayConnections(g)}${settings(g)}</div></div>`;
}
function scoreTable(rows: Stats[], title = 'Leaderboard', full = false) {
  return `<section class="panel leaderboard"><h2>${title}</h2><div class="table-scroll"><table><thead><tr><th>Competitor</th><th>Points</th>${full ? '<th>Buzzes</th><th>Correct</th><th>Wrong</th><th>Accuracy</th>' : ''}</tr></thead><tbody>${rows.map((r, i) => `<tr data-score-id="${esc(r.id)}"><td><span class="rank">${i + 1}</span> ${esc(r.name)}</td><td class="score">${r.points}</td>${full ? `<td>${r.buzzes}</td><td>${r.correct}</td><td>${r.incorrect}</td><td>${r.accuracy}%</td>` : ''}</tr>`).join('') || '<tr><td colspan="6" class="muted">No competitors yet</td></tr>'}</tbody></table></div></section>`;
}
function availability(g: Game, showMembers = false) {
  const rows = Object.values(names(g));
  return `<section class="panel"><h2>${g.settings.mode === 'teams' ? 'Teams' : 'Players'}</h2><ul class="status-list">${
    rows
      .map((c) => {
        const out = !!g.state.excluded?.[c.id],
          active = g.state.buzz?.competitorId === c.id || g.state.finalCompetitor === c.id;
        const pending = !g.state.competitors?.[c.id];
        const judgement =
          g.state.phase === 'judged' && g.state.judgement?.competitorId === c.id
            ? g.state.judgement.result
            : undefined;
        const waiting = g.state.phase === 'judged' && !out && !judgement;
        const members =
          g.settings.mode === 'teams' ? Object.entries(g.players ?? {}).filter(([, p]) => p.teamId === c.id) : [];
        const present = g.settings.mode === 'teams' ? members.some(([pid]) => online(pid)) : online(c.id);
        const memberNames =
          showMembers && g.settings.mode === 'teams' && members.length
            ? `<small class="team-members">${members.map(([, p]) => esc(p.name)).join(' · ')}</small>`
            : '';
        return `<li data-display-competitor="${esc(c.id)}"><span>${esc(c.name)}${!present ? ' <small class="muted">· Offline</small>' : ''}${memberNames}</span><span class="pill ${judgement === 'correct' ? 'ready' : judgement === 'incorrect' || out ? 'out' : active ? 'active' : pending || waiting ? 'pending' : 'ready'}">${judgement === 'correct' ? 'Correct' : judgement === 'incorrect' ? 'Incorrect' : out ? 'Eliminated' : active ? 'Answering' : pending ? 'Next question' : waiting ? 'Waiting' : 'Eligible'}</span></li>`;
      })
      .join('') || '<li class="muted">No competitors yet</li>'
  }</ul></section>`;
}
function answerTimer(g: Game) {
  const remaining = answerRemainingMs(g.state, g.settings, api.now());
  if (remaining === undefined) return '';
  const seconds = Math.ceil(remaining / 1000);
  return `<div class="answer-timer ${seconds <= 3 ? 'urgent' : ''}" data-answer-timer role="timer"><span data-answer-label>${g.state.phase === 'paused' ? 'Timer paused' : seconds === 0 ? 'Time is up' : 'Time to answer'}</span><strong data-answer-seconds>${seconds}s</strong><progress aria-label="Answer time remaining" max="${buzzAnswerDurationMs(g.state, g.settings)}" value="${remaining}"></progress></div>`;
}
function questionClock(g: Game) {
  const time = api.now(),
    elapsed = questionElapsedMs(g.state, time);
  if (elapsed === undefined) return '';
  const remaining = questionRemainingMs(g.state, time);
  const running = connected && questionClockRunning(g.state) && remaining !== 0;
  const urgent = remaining !== undefined && remaining <= questionWarningMs;
  const status = !connected
    ? 'Syncing'
    : g.state.questionTimedOut || questionTimeoutDue(g.state, time)
      ? 'Time is up'
      : questionResolved(g.state)
        ? 'Complete'
        : running
          ? 'Running'
          : 'Paused';
  const label = remaining === undefined ? 'Question time' : 'Question time remaining';
  return `<div class="question-clock ${running ? 'running' : ''} ${urgent ? 'urgent' : ''}" data-question-clock role="timer" aria-label="${label}" aria-live="off"><div><span>${label}</span><small data-question-status>${status}</small></div><strong data-question-time>${questionClockText(g.state, time)}</strong></div>`;
}
function stage(g: Game, host = false) {
  const s = g.state,
    b = s.buzz;
  if (s.questionTimedOut || (connected && questionTimeoutDue(s, api.now()))) {
    const committed = s.questionTimedOut === true;
    return `<section class="stage stage-judged stage-incorrect"><span class="eyebrow">QUESTION ${s.question}</span>${questionClock(g)}<h1>Time’s up!</h1><p class="judgement-result">${committed ? 'All remaining competitors eliminated' : 'Buzzers closed · resolving question'}</p><p>${committed ? (host ? 'Read the next question, then open the buzzers.' : 'Waiting for the next question') : 'Waiting for the host to confirm the timeout.'}</p>${host && committed ? `<div class="decision">${btn('Next question →', 'next', 'primary', hostActionsBlocked())}</div>` : ''}</section>`;
  }
  if (s.phase === 'judged' && s.judgement) {
    const correct = s.judgement.result === 'correct',
      resolved = questionResolved(s);
    const final = !resolved && g.settings.skipFinalBuzz && eligible(s).length === 1;
    const name = names(g)[s.judgement.competitorId]?.name ?? 'Competitor';
    const guidance = resolved
      ? correct
        ? 'Read the next question, then open the buzzers.'
        : 'No competitors remain. Read the next question, then open the buzzers.'
      : final
        ? 'One competitor remains. Continue to their answer without a buzz.'
        : 'When ready, reopen the buzzers for eligible competitors.';
    const label = resolved ? 'Next question →' : final ? 'Continue to final competitor →' : 'Reopen buzzers';
    return `<section class="stage stage-judged ${correct ? 'stage-correct' : 'stage-incorrect'}"><span class="eyebrow">QUESTION ${s.question}</span>${questionClock(g)}<h1>${esc(name)}</h1><p class="judgement-result">${correct ? '✓ Correct answer' : !host && resolved ? '✕ Question unanswered' : '✕ Incorrect answer'}</p><p>${host ? guidance : resolved ? 'Waiting for the next question' : final ? 'Waiting for the final competitor' : 'Waiting for the host to reopen buzzers'}</p>${host ? `<div class="decision">${btn(label, resolved ? 'next' : 'reopen', 'primary', hostActionsBlocked())}</div>` : ''}</section>`;
  }
  let headline = 'Buzzers open',
    detail = 'Waiting for a buzz',
    cls = 'stage-ready';
  if (s.phase === 'paused') {
    headline = 'Game paused';
    detail = 'Waiting for the host';
    cls = 'stage-paused';
  } else if (b) {
    headline = names(g)[b.competitorId]?.name ?? 'Competitor';
    detail = g.settings.mode === 'teams' ? `${g.players?.[b.playerId]?.name ?? 'Player'} buzzed in` : 'Buzzed in';
    cls = 'stage-buzzed';
  } else if (s.phase === 'final') {
    headline = names(g)[s.finalCompetitor!]?.name ?? 'Final competitor';
    detail = 'Final competitor · no buzz needed';
    cls = 'stage-buzzed';
  }
  return `<section class="stage ${cls}"><span class="eyebrow">QUESTION ${s.question}</span>${questionClock(g)}<h1>${esc(headline)}</h1><p>${esc(detail)}</p>${answerTimer(g)}${host && s.phase !== 'paused' && (b || s.phase === 'final') ? `<div class="decision">${btn('✓ Correct', 'correct', 'success', hostActionsBlocked())}${btn('✕ Incorrect', 'incorrect', 'danger', hostActionsBlocked())}${b ? btn('Dismiss buzz', 'dismiss', 'secondary', hostActionsBlocked()) : ''}</div>` : ''}</section>`;
}
function hostGame(g: Game) {
  const off = hostActionsBlocked();
  const judged = g.state.phase === 'judged';
  return `<div class="page-heading"><div><span class="eyebrow">LIVE GAME · ${esc(g.code)}</span><h2>Host controls</h2></div><div class="toolbar host-display-actions">${btn(liveSettingsOpen ? 'Close settings' : 'Edit game settings', 'edit-game-settings', 'small', busy || (liveSettingsOpen && (settingsSaving || settingsEdits.pending)))}${btn('Scan display QR', 'scan-display', 'small', busy || !connected)}<a class="button small" target="_blank" rel="noopener" href="/display/${id}">Open display ↗</a></div></div>${stage(g, true)}<section class="toolbar">${judged ? (!questionResolved(g.state) ? btn('Skip to next question', 'next', '', off) : '') : btn('Next question', 'next', '', off)}${btn('Restart question', 'restart', '', off)}${btn(judged ? 'Undo judgement' : 'Undo last action', 'undo', '', off || !canUndo(g.state))}${judged ? '' : btn(g.state.phase === 'paused' ? 'Resume' : 'Pause', g.state.phase === 'paused' ? 'resume' : 'pause', '', off)}${btn('End game', 'end', 'danger-outline', off)}</section>${liveSettingsOpen ? settings(g) : ''}<div class="columns">${availability(g)}${scoreTable(statistics(g))}</div>${joiningOpen(g) ? invite(g) : ''}${displayConnections(g)}`;
}
function joinPlayer(g: Game) {
  const teams = Object.entries(g.teams ?? {});
  const admission = playerAdmission(g, uid);
  if (admission === 'host')
    return '<section class="panel narrow"><h1>You are the host</h1><p>Use a different browser profile or device to join as a player.</p></section>';
  if (admission === 'closed')
    return `<section class="panel narrow"><h1>Joining closed</h1><p>${esc(joiningClosedMessage(g))}</p><a class="button" href="/" data-nav="/">Back to home</a></section>`;
  return `<section class="panel narrow"><span class="eyebrow">GAME ${esc(g.code)}</span><h1>${g.state.phase === 'lobby' ? 'Join Lobby' : 'Join Quiz'}</h1><form data-form="player"><label>Your name<input name="playerName" maxlength="32" autocomplete="nickname" value="${esc(draftName)}" required></label>${g.settings.mode === 'teams' ? `<label>Your team<select name="playerTeam" required><option value="">Choose a team</option>${teams.map(([tid, t]) => `<option value="${esc(tid)}" ${selected(draftTeam === tid)}>${esc(t.name)}</option>`).join('')}</select></label>` : ''}<button class="button primary" ${disabled(busy || !connected || (g.settings.mode === 'teams' && !teams.length))}>Join game →</button></form>${g.settings.mode === 'teams' && !teams.length ? '<p class="muted">Waiting for the host to create teams.</p>' : ''}</section>`;
}
function playerLobbyControls(g: Game) {
  const p = g.players?.[uid];
  const lobby = g.state.phase === 'lobby';
  const teams = lobby && g.settings.mode === 'teams' ? Object.entries(g.teams ?? {}) : [];
  const off = busy || !connected;
  const canChangeTeam = teams.some(([tid]) => tid !== p?.teamId);
  return `<div class="toolbar">${lobby && g.nameIndexVersion === 1 ? btn('Change name', 'change-name', 'small', off) : ''}${teams.length ? btn('Change team', 'change-team', 'small', off || !canChangeTeam) : ''}${btn('Leave game', 'leave-game', 'small')}</div>${teamEditorOpen && lobby && teams.length ? `<form data-form="change-team" class="panel team-editor"><label>Choose your team<select name="newTeam" required ${disabled(off)}><option value="">Choose a team</option>${teams.map(([tid, t]) => `<option value="${esc(tid)}" ${selected(tid === draftTeamChange)}>${esc(t.name)}</option>`).join('')}</select></label><div class="toolbar"><button class="button primary small" ${disabled(off || !teams.some(([tid]) => tid === draftTeamChange && tid !== p?.teamId))}>Save team</button>${btn('Cancel', 'cancel-team', 'small', busy)}</div></form>` : ''}`;
}
function playerView(g: Game) {
  const p = g.players?.[uid];
  if (!p) return joinPlayer(g);
  const s = g.state,
    cid = competitorId(uid, p, g.settings);
  if (s.phase === 'ended') return results(g, false);
  let label = 'WAITING',
    description = 'Waiting for the host to start.',
    style = 'waiting';
  const ready = connected && !busy && canBuzz(s, uid, p, g.settings, api.now());
  if (!connected) {
    const status = recovery.status(Date.now());
    label = status === 'lost' ? 'OFFLINE' : status === 'syncing' ? 'SYNCING' : 'RECONNECTING';
    description = 'Your place in the game is saved. Please wait for the connection to recover.';
    style = 'waiting';
  } else if (s.phase === 'paused') {
    label = 'PAUSED';
    description = 'Waiting for the host to resume.';
  } else if (questionTimeoutDue(s, api.now())) {
    label = 'TIME’S UP';
    description = 'The question time has expired. Waiting for the next question.';
    style = 'eliminated';
  } else if (cid && s.excluded?.[cid]) {
    label = 'ELIMINATED';
    description = 'You can try again on the next question.';
    style = 'eliminated';
  } else if (s.phase === 'judged') {
    label = 'WAITING';
    description = questionResolved(s) ? 'Waiting for the next question.' : 'Waiting for the host to continue.';
  } else if (s.phase === 'final' && s.finalCompetitor === cid) {
    label = 'YOUR TURN';
    description = 'Give your answer to the host. No buzz needed.';
    style = 'answering';
  } else if (s.buzz && s.buzz.playerId === uid) {
    label = 'YOU BUZZED';
    description = 'Give your answer to the host.';
    style = 'answering';
  } else if (s.buzz && s.buzz.competitorId === cid) {
    label = 'YOUR TEAM';
    description = 'Your team is answering.';
    style = 'answering';
  } else if (s.phase === 'open' && cid && !s.competitors?.[cid]) {
    label = 'WAITING';
    description = 'You will be eligible from the next question.';
  } else if (ready) {
    label = 'BUZZ';
    description = 'Tap when you know the answer.';
    style = 'ready';
  } else if (busy) {
    label = 'SENDING';
    description = 'Waiting for confirmation…';
  } else if (s.phase !== 'lobby') {
    label = 'LOCKED';
    description = 'Waiting for the current answer.';
  }
  return `<section class="player-view"><div class="player-heading"><span class="eyebrow">${s.phase === 'lobby' ? 'LOBBY' : `QUESTION ${s.question}`}</span><h1>${esc(p.name)}</h1>${g.settings.mode === 'teams' ? `<p>${esc(g.teams?.[p.teamId ?? '']?.name ?? 'No team')}</p>` : ''}</div><button type="button" data-action="buzz" class="buzzer ${style}" ${disabled(!ready)}><span class="buzzer-label">${label}</span></button><p class="player-status" role="status">${description}</p>${s.buzz && (s.buzz.playerId === uid || s.buzz.competitorId === cid) ? answerTimer(g) : ''}${playerLobbyControls(g)}</section>`;
}
function displayLobbyTeams(g: Game) {
  const players = Object.entries(g.players ?? {}),
    teams = Object.entries(g.teams ?? {});
  const group = (name: string, members: typeof players) =>
    `<section class="lobby-team"><div class="section-heading"><h3>${esc(name)}</h3><span class="count">${members.length} ${members.length === 1 ? 'player' : 'players'}</span></div><ul class="people">${members.map(([pid, p]) => `<li class="person"><span class="presence ${online(pid) ? 'present' : ''}" title="${online(pid) ? 'Connected' : 'Disconnected'}"></span><span>${esc(p.name)}</span></li>`).join('') || '<li class="muted">No players yet</li>'}</ul></section>`;
  const unassigned = players.filter(([, p]) => !p.teamId || !g.teams?.[p.teamId]);
  const groups = teams.map(([tid, t]) =>
    group(
      t.name,
      players.filter(([, p]) => p.teamId === tid),
    ),
  );
  if (unassigned.length) groups.push(group('Unassigned', unassigned));
  return `<section class="panel"><div class="section-heading"><h2>Teams</h2><span class="count">${players.length} joined · ${players.filter(([pid]) => online(pid)).length} online</span></div>${groups.length ? `<div class="lobby-team-grid">${groups.join('')}</div>` : '<p>Waiting for the host to create teams.</p>'}</section>`;
}
function displaySoundButton() {
  const label = displayAudio.enabled ? 'Disable sound' : 'Enable sound';
  return `<button type="button" class="button small" data-action="sound" aria-pressed="${displayAudio.enabled}">${label}</button>`;
}
function displayView(g: Game) {
  const name = connectedDisplays(g.displays).find((d) => d.id === displayConnection?.id)?.name;
  if (g.state.phase === 'ended')
    return `<div class="page-heading"><span class="eyebrow">${esc(name ?? 'Quiz display')}</span><div class="toolbar">${displaySoundButton()}${btn('Leave display', 'leave-display', 'small')}</div></div>${results(g, false)}`;
  return `<div class="page-heading"><div><span class="eyebrow">${esc(name ?? 'Quiz display')}</span><h2>${g.state.phase === 'lobby' ? 'Join the game' : `Game ${esc(g.code)}`}</h2></div><div class="toolbar">${displaySoundButton()}${btn('Full screen', 'fullscreen', 'small')}${btn('Leave display', 'leave-display', 'small')}</div></div>${g.state.phase === 'lobby' ? `<div class="columns${g.settings.mode === 'teams' ? ' display-lobby' : ''}">${invite(g, true)}${g.settings.mode === 'teams' ? displayLobbyTeams(g) : playerList(g, false)}</div>` : `${stage(g)}<div class="columns">${availability(g, true)}${scoreTable(statistics(g))}</div>${joiningOpen(g) ? invite(g, true) : ''}`}`;
}
function questionTimingResults(g: Game) {
  const stats = timingStatistics(g.state);
  if (!stats.questions.length) return '';
  const who = (q: QuestionTiming | undefined) =>
    q ? `Question ${q.question}${q.competitorName ? ' · ' + q.competitorName : ''}` : 'No timed correct answers';
  const labels = { correct: 'Correct', unanswered: 'Unanswered', skipped: 'Skipped', 'timed-out': 'Timed out' };
  return `<section class="question-timing-results"><h2>Question timings</h2><div class="metric-grid"><section class="panel metric"><span>Fastest correct answer</span><strong>${formatQuestionTime(stats.fastest?.elapsedMs)}</strong><p>${esc(who(stats.fastest))}</p></section><section class="panel metric"><span>Slowest correct answer</span><strong>${formatQuestionTime(stats.slowest?.elapsedMs)}</strong><p>${esc(who(stats.slowest))}</p></section><section class="panel metric"><span>Average correct answer time</span><strong>${formatQuestionTime(stats.averageCorrectMs)}</strong><p>Correctly answered questions</p></section></div><section class="panel"><div class="section-heading"><h2>Time by question</h2><span class="muted">Average: ${formatQuestionTime(stats.averageQuestionMs)}</span></div><p class="muted timing-hint">Only time with buzzers open is counted.</p><div class="table-scroll"><table><thead><tr><th>Question</th><th>Result</th><th>Answered by</th><th>Time</th></tr></thead><tbody>${stats.questions.map((q) => `<tr><td>${q.question}</td><td>${labels[q.outcome]}</td><td>${esc(q.competitorName ?? '—')}</td><td class="question-time-cell">${formatQuestionTime(q.elapsedMs)}</td></tr>`).join('')}</tbody></table></div></section></section>`;
}
function results(g: Game, host: boolean) {
  const rows = statistics(g),
    winners = rows.filter((r) => r.points === rows[0]?.points);
  const ended = g.state.phase === 'ended';
  const metrics = [
    ['Most buzzes', 'buzzes'],
    ['Most correct', 'correct'],
    ['Most incorrect', 'incorrect'],
  ] as const;
  return `<section class="results-hero"><span class="eyebrow">${ended ? 'FINAL RESULTS' : 'GAME STATISTICS'} · ${g.state.completed} QUESTIONS</span><h1>${esc(ended ? winners.map((r) => r.name).join(' & ') || 'No winner' : 'Game ' + g.code)}</h1><p>${ended ? (winners.length > 1 ? 'Joint winners' : winners.length ? 'Winner' : 'No competitors') + ' · ' + (rows[0]?.points ?? 0) + (rows[0]?.points === 1 ? ' point' : ' points') : g.state.phase === 'lobby' ? 'Game not started' : 'Game has not ended · statistics so far'}</p></section><div class="metric-grid">${metrics
    .map(([label, key]) => {
      const highest = Math.max(0, ...rows.map((r) => r[key]));
      return `<section class="panel metric"><span>${label}</span><strong>${highest}</strong><p>${esc(
        highest
          ? rows
              .filter((r) => r[key] === highest)
              .map((r) => r.name)
              .join(', ')
          : '—',
      )}</p></section>`;
    })
    .join(
      '',
    )}</div>${scoreTable(rows, ended ? 'Final leaderboard' : 'Leaderboard', true)}${g.settings.mode === 'teams' ? scoreTable(statistics(g, true), 'Individual contributions', true) : ''}${questionTimingResults(g)}<div class="toolbar">${host ? btn('Undo end game', 'undo', '', busy || !connected || !canUndo(g.state)) : ''}${role === 'display' ? '' : '<a class="button primary" href="/" data-nav="/">Back to home</a>'}</div>${host ? displayConnections(g) : ''}`;
}
function render() {
  const status = recovery.status(Date.now());
  if (renderedConnection !== status) {
    renderedConnection = status;
    connectionAnnouncement.textContent = connectionMessage(status);
  }
  // Preserve unsaved form text and focus during incoming realtime updates.
  const active = app.contains(document.activeElement) ? document.activeElement : null;
  const focusedName = active instanceof HTMLInputElement || active instanceof HTMLSelectElement ? active.name : '';
  const cursor =
    active instanceof HTMLInputElement && ['text', 'search', 'tel', 'url', 'password'].includes(active.type)
      ? active.selectionStart
      : null;
  let content = '';
  if (role === 'display-pair') content = displayPair();
  else if (loading) content = '<div class="loading" role="status">Connecting to Buzzer…</div>';
  else if (role === 'home') content = home();
  else if (role === 'join') content = joinPanel();
  else if (role === 'display-entry') content = displayEntry();
  else if (role === 'pair') content = confirmPair();
  else if (!game)
    content =
      '<section class="panel narrow"><h1>Game unavailable</h1><a href="/" data-nav="/" class="button">Back to home</a></section>';
  else if (role === 'host')
    content =
      game.state.phase === 'lobby'
        ? hostLobby(game)
        : game.state.phase === 'ended'
          ? results(game, true)
          : hostGame(game);
  else if (role === 'stats')
    content = results(timeoutReason(game, api.now()) ? finalTimeoutResults(game, api.now()) : game, false);
  else if (role === 'player') content = playerView(game);
  else content = displayView(game);
  app.innerHTML = shell(
    content,
    role === 'display' ? 'display-container' : role === 'player' ? 'player-container' : '',
  );
  if (focusedName) {
    const el = [...app.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input,select')].find(
      (e) => e.name === focusedName,
    );
    if (el) {
      el.focus({ preventScroll: true });
      if (el instanceof HTMLInputElement && cursor !== null)
        try {
          el.setSelectionRange(cursor, cursor);
        } catch {
          /* non-text */
        }
    }
  }
}
async function perform(fn: () => Promise<unknown>, success = '') {
  if (busy || !connected) return;
  const epoch = routeEpoch;
  busy = true;
  error = notice = '';
  render();
  try {
    await fn();
    if (epoch === routeEpoch) notice = success;
  } catch (e) {
    if (epoch === routeEpoch) error = explain(e);
  } finally {
    if (epoch === routeEpoch) {
      busy = false;
      render();
    }
  }
}
app.addEventListener('input', (e) => {
  const el = e.target as HTMLInputElement;
  if (el.type === 'number' && el.closest('form[data-form="settings"]')) {
    editSetting(el);
    return;
  }
  if (el.name === 'code') draftCode = el.value.replace(/\D/g, '').slice(0, 6);
  if (el.name === 'playerName') draftName = el.value;
  if (el.name === 'teamName') draftTeamName = el.value;
});
app.addEventListener('change', (e) => {
  const el = e.target as HTMLInputElement | HTMLSelectElement;
  if (el.closest('form[data-form="settings"]')) {
    if (!(el instanceof HTMLInputElement && el.type === 'number')) editSetting(el);
    return;
  }
  if (el.name === 'playerTeam') draftTeam = el.value;
  if (el.name === 'pairGame') pairGameId = el.value;
  if (el.name === 'newTeam') {
    draftTeamChange = el.value;
    render();
    return;
  }
  if (el.dataset.move && game) {
    const p = game.players?.[el.dataset.move];
    if (p) void perform(() => api.movePlayer(id, el.dataset.move!, p, el.value));
  }
});
app.addEventListener('submit', (e) => {
  e.preventDefault();
  enableAudio();
  const f = e.target as HTMLFormElement,
    d = new FormData(f);
  if (f.dataset.form === 'join-code')
    void perform(async () => go('/player/' + (await api.findPlayerGame(String(d.get('code'))))));
  if (f.dataset.form === 'display-code')
    void perform(async () => go('/display/' + (await api.findGame(String(d.get('code'))))));
  if (f.dataset.form === 'pair-game' && role === 'pair') {
    const gameId = String(d.get('pairGame')),
      token = id,
      epoch = routeEpoch;
    if (pairGames.some((g) => g.id === gameId))
      void perform(async () => {
        await api.connectDisplay(token, gameId);
        if (epoch === routeEpoch) replaceRoute('/host/' + gameId);
      });
  }
  if (f.dataset.form === 'player')
    void perform(() => api.join(id, String(d.get('playerName')), String(d.get('playerTeam') ?? '') || undefined));
  if (f.dataset.form === 'team')
    void perform(async () => {
      await api.addTeam(id, String(d.get('teamName')));
      draftTeamName = '';
    });
  if (
    f.dataset.form === 'change-team' &&
    role === 'player' &&
    game?.state.phase === 'lobby' &&
    game.settings.mode === 'teams' &&
    game.players?.[uid]
  ) {
    const roomId = id,
      teamId = String(d.get('newTeam') ?? ''),
      epoch = routeEpoch;
    void perform(async () => {
      await api.changePlayerTeam(roomId, teamId);
      if (epoch === routeEpoch) {
        teamEditorOpen = false;
        draftTeamChange = '';
      }
    }, 'Team updated.');
  }
  if (f.dataset.form === 'settings') void flushSettings();
});
function unlockDisplayOnInteraction(event: Event) {
  if (!event.isTrusted || !isDisplayFlow() || !displayWantsSound || displayAudio.enabled) return;
  if (event.target instanceof Element && event.target.closest('[data-action="sound"]')) return;
  requestDisplaySound();
}
document.addEventListener('click', unlockDisplayOnInteraction, true);
document.addEventListener('keydown', unlockDisplayOnInteraction, true);
app.addEventListener('click', async (e) => {
  const target = (e.target as HTMLElement).closest<HTMLElement>(
    '[data-action],[data-copy],[data-nav],[data-remove-player],[data-remove-team],[data-rename-team],[data-remove-display]',
  );
  if (!target) return;
  if (target.dataset.action === 'theme') {
    applyTheme(theme === 'dark' ? 'light' : 'dark', true);
    return;
  }
  enableAudio();
  void wakeScreen();
  if (target.dataset.nav) {
    e.preventDefault();
    if (isHostLobby()) {
      void leaveLobby(target.dataset.nav);
      return;
    }
    if (role === 'display' && game && target.dataset.nav === '/') {
      const epoch = routeEpoch;
      if (
        (await confirmDialog({
          title: 'Leave display?',
          description: 'Return this screen to the homepage. The quiz will continue.',
          confirmLabel: 'Leave display',
        })) &&
        epoch === routeEpoch
      )
        exitDisplay();
    } else go(target.dataset.nav);
    return;
  }
  const epoch = routeEpoch,
    roomId = id;
  const stillHere = () => epoch === routeEpoch;
  if (target.dataset.copy) {
    const url = target.dataset.copy;
    try {
      await navigator.clipboard.writeText(url);
      if (stillHere()) {
        notice = 'Link copied.';
        render();
      }
    } catch {
      if (stillHere()) await copyDialog(url);
    }
    return;
  }
  if (target.dataset.removeDisplay && role === 'host' && game?.owner === uid) {
    const display = connectedDisplays(game.displays).find((d) => d.id === target.dataset.removeDisplay);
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
      void perform(() => api.removeDisplay(roomId, display.id), 'Display removed.');
    return;
  }
  if (target.dataset.removePlayer && game) {
    const pid = target.dataset.removePlayer,
      name = game.players?.[pid]?.name;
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
      void perform(() => api.removePlayer(roomId, pid));
    return;
  }
  if (target.dataset.removeTeam && game) {
    const tid = target.dataset.removeTeam,
      name = game.teams?.[tid]?.name;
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
      void perform(() => api.removeTeam(roomId, tid));
    return;
  }
  if (target.dataset.renameTeam && game) {
    const tid = target.dataset.renameTeam,
      team = game.teams?.[tid];
    if (!team) return;
    const name = await nameDialog('Rename team', 'Team name', team.name);
    if (name !== null && stillHere() && game?.state.phase === 'lobby')
      void perform(() => api.addTeam(roomId, name, tid));
    return;
  }
  const action = target.dataset.action;
  if (action === 'leave-display' && role === 'display') {
    if (
      (await confirmDialog({
        title: 'Leave display?',
        description: 'Return this screen to the homepage. The quiz will continue.',
        confirmLabel: 'Leave display',
      })) &&
      stillHere()
    )
      exitDisplay();
    return;
  }
  if (action === 'edit-game-settings' && canEditGameSettings() && !isHostLobby()) {
    if (busy || (liveSettingsOpen && (settingsSaving || settingsEdits.pending))) return;
    liveSettingsOpen = !liveSettingsOpen;
    render();
    if (liveSettingsOpen)
      app.querySelector('[data-form="settings"]')?.closest('section')?.scrollIntoView({ block: 'nearest' });
    return;
  }
  if (action === 'discard-settings' && canEditGameSettings() && !settingsSaving) {
    resetSettingsEdits();
    render();
    return;
  }
  if (action === 'retry-settings') {
    if (canEditGameSettings()) void flushSettings();
    return;
  }
  if (action === 'scan-display') {
    const canPair = () => role === 'host' && !!game && game.owner === uid && game.state.phase !== 'ended';
    if (!canPair() || busy || !connected) return;
    const token = await scanDisplayDialog(location.origin);
    if (token && stillHere()) {
      if (!canPair() || !connected) {
        error = 'The host game is no longer available or you are offline.';
        render();
      } else void perform(() => api.connectDisplay(token, roomId), 'Display connected.');
    }
    return;
  }

  if (action === 'delete-history' && role === 'home' && target.dataset.room) {
    const room = api.hostedRooms(uid).find((r) => r.id === target.dataset.room);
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
        api.hideHostedRoom(room.id, uid);
        error = '';
        notice = 'Game removed from recent games.';
      } catch (e) {
        error = explain(e);
      }
      render();
    }
    return;
  }
  if (
    action === 'change-name' &&
    role === 'player' &&
    game?.players?.[uid] &&
    game.nameIndexVersion === 1 &&
    game.state.phase === 'lobby'
  ) {
    const name = await nameDialog('Change your name', 'Player name', game.players[uid].name);
    if (name !== null && stillHere() && game?.state.phase === 'lobby')
      void perform(() => api.changePlayerName(roomId, name), 'Name updated.');
    return;
  }
  if (
    action === 'change-team' &&
    role === 'player' &&
    game?.players?.[uid] &&
    game.state.phase === 'lobby' &&
    game.settings.mode === 'teams'
  ) {
    teamEditorOpen = true;
    draftTeamChange = game.players[uid].teamId ?? '';
    render();
    app.querySelector<HTMLSelectElement>('select[name="newTeam"]')?.focus();
    return;
  }
  if (action === 'cancel-team' && role === 'player') {
    teamEditorOpen = false;
    draftTeamChange = '';
    render();
    return;
  }
  if (action === 'leave-game' && role === 'player' && game?.players?.[uid]) {
    if (
      (await confirmDialog({
        title: 'Leave game?',
        description: 'Your player and scores will be saved. You can rejoin using the same game code on this browser.',
        confirmLabel: 'Leave game',
        danger: true,
      })) &&
      stillHere()
    )
      go('/');
    return;
  }
  if (action === 'clear') {
    error = notice = '';
    render();
    return;
  }
  if (action === 'sound' && role === 'display') {
    if (displayAudio.enabled) {
      displayWantsSound = false;
      displayAudio.disable();
      notice = 'Sound disabled on this display.';
      render();
    } else {
      displayWantsSound = true;
      requestDisplaySound(true);
    }
    return;
  }
  if (action === 'fullscreen') {
    if (!document.documentElement.requestFullscreen) {
      notice = 'Full screen is unavailable in this browser.';
      render();
      return;
    }
    void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(
      () => {
        notice = 'Full screen is unavailable in this browser.';
        render();
      },
    );
    return;
  }
  if (action === 'new-pair' && role === 'display-pair') {
    replaceRoute('/display');
    return;
  }
  if (action === 'close-lobby') {
    void leaveLobby();
    return;
  }
  if (action === 'create') {
    void perform(async () => {
      const result = await api.createOrResumeGame();
      if (!stillHere()) return;
      go('/host/' + result.id);
      if (result.resumed) {
        notice = 'Resumed your existing lobby.';
        render();
      }
    });
    return;
  }
  if (action === 'buzz' && role === 'player' && game) {
    const g = game,
      playerId = uid;
    void perform(async () => {
      const accepted = await api.buzz(roomId, g, playerId);
      vibrateAcceptedBuzz(
        accepted,
        stillHere() && role === 'player' && uid === playerId && document.visibilityState === 'visible',
      );
    });
    return;
  }
  if (game && role === 'host' && action) {
    if (hostActionsBlocked() || (action === 'start' && !canStartGame(game))) return;
    const question = game.state.question,
      generation = game.state.generation;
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
    if (!stillHere() || !game || game.owner !== uid || hostActionsBlocked()) return;
    if (action === 'restart' && (question !== game.state.question || generation !== game.state.generation)) {
      error = 'The question has changed. Please select Restart question again.';
      render();
      return;
    }
    const g = game;
    void perform(() => api.hostAction(roomId, g, action as Action));
  }
});
window.addEventListener('storage', (event) => {
  if (event.key === api.hostedHistoryKey && role === 'home') render();
  if (event.key === themeKey && (event.newValue === 'light' || event.newValue === 'dark')) applyTheme(event.newValue);
});
window.addEventListener('popstate', () => {
  if (isHostLobby()) {
    const destination = location.pathname + location.search + location.hash;
    const hostPath = '/host/' + id;
    if (destination === hostPath) return;
    // Browser Back has already changed the address. Restore the lobby while
    // confirmation is open, then move to the original destination on success.
    history.pushState(null, '', hostPath);
    void leaveLobby(destination, true);
  } else void loadRoute();
});
api.monitorConnection((value) => {
  if (!value) {
    resetEffects();
    if (roomToWatch) {
      // Detaching the complete-room listener discards its active cached snapshot.
      // A new listener after reconnection needs a complete room snapshot, even
      // when nothing changed during the outage.
      recovery.waitForRoom();
      stopRoomWatch();
    }
  }
  recovery.transport(value, Date.now());
  connected = recovery.ready;
  render();
  if (value) startRoomWatch();
  if (connected && !loading && role === 'home') void refreshHistory();
  if (connected && canEditGameSettings() && settingsEdits.pending) void flushSettings();
});
setInterval(() => {
  if (renderedConnection !== recovery.status(Date.now())) render();
}, 250);
// Repaint only the countdown, so a ticking clock never steals focus or rebuilds buttons.
function playCountdownCue(remaining: number) {
  const ctx = activeAudio();
  if (!ctx || ctx.state !== 'running') return;
  const t = ctx.currentTime;
  const oscillator = ctx.createOscillator(),
    gain = ctx.createGain();
  const urgency = Math.max(0, 1 - remaining / 3000);
  const length = 0.07 + urgency * 0.025;
  oscillator.type = 'triangle';
  oscillator.frequency.setValueAtTime(570 + urgency * 530, t);
  oscillator.frequency.exponentialRampToValueAtTime(450 + urgency * 430, t + length);
  gain.gain.setValueAtTime(0.001, t);
  gain.gain.linearRampToValueAtTime(0.065 + urgency * 0.075, t + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.001, t + length);
  oscillator.connect(gain).connect(ctx.destination);
  oscillator.start(t);
  oscillator.stop(t + length + 0.005);
  oscillator.onended = () => {
    oscillator.disconnect();
    gain.disconnect();
  };
}
// The host commits a single timeout transaction. Generation and server-side buzz
// validation settle races with the last accepted buzz, even across host tabs.
function resolveQuestionTimeout(g: Game, key: string) {
  if (role !== 'host' || g.owner !== uid || busy || !connected) return;
  const existing = questionTimeoutAttempt;
  if (existing?.key === key && (existing.pending || Date.now() < existing.retryAt)) return;
  const attempt = { key, pending: true, retryAt: 0 };
  questionTimeoutAttempt = attempt;
  void api
    .hostAction(id, g, 'question-timeout')
    .catch(() => {
      /* A last-second buzz, clock offset or disconnect can win. Retry on a fresh snapshot. */
    })
    .finally(() => {
      attempt.pending = false;
      attempt.retryAt = Date.now() + 500;
    });
}
function tickQuestionClock() {
  const g = game,
    time = api.now();
  if (!g || !connected || !questionClockRunning(g.state) || g.expiresAt <= time) {
    questionCountdownCues.reset();
    shownExpiredQuestion = '';
    return;
  }
  const remaining = questionRemainingMs(g.state, time);
  const key = routeEpoch + ':' + id + ':' + g.state.generation;
  if (questionTimeoutDue(g.state, time)) {
    questionCountdownCues.reset();
    if (shownExpiredQuestion !== key) {
      shownExpiredQuestion = key;
      if (role === 'host' || role === 'display' || role === 'player') render();
    }
    resolveQuestionTimeout(g, key);
    return;
  }
  if (shownExpiredQuestion === key) {
    shownExpiredQuestion = '';
    render();
  }
  const clock = app.querySelector<HTMLElement>('[data-question-clock]');
  if (clock) {
    const value = clock.querySelector<HTMLElement>('[data-question-time]');
    const text = questionClockText(g.state, time);
    if (value && value.textContent !== text) value.textContent = text;
    clock.classList.toggle('urgent', remaining !== undefined && remaining <= questionWarningMs);
  }
  if (
    (role === 'host' || role === 'display') &&
    effectsBaseline &&
    remaining !== undefined &&
    remaining <= questionWarningMs
  ) {
    const cue = questionCountdownCues.update(key, remaining);
    if (cue === 'tick' && g.settings.countdownSoundEffects !== false) playCountdownCue(remaining);
  } else questionCountdownCues.reset();
}
function tickAnswerTimer() {
  const g = game;
  if (!g) {
    countdownCues.reset();
    return;
  }
  const time = api.now(),
    remaining = answerRemainingMs(g.state, g.settings, time);
  if (remaining === undefined) {
    countdownCues.reset();
    return;
  }
  const seconds = Math.ceil(remaining / 1000);
  const timer = app.querySelector<HTMLElement>('[data-answer-timer]');
  if (timer) {
    timer.classList.toggle('urgent', seconds <= 3);
    const label = timer.querySelector<HTMLElement>('[data-answer-label]');
    const value = timer.querySelector<HTMLElement>('[data-answer-seconds]');
    const progress = timer.querySelector<HTMLProgressElement>('progress');
    const text = g.state.phase === 'paused' ? 'Timer paused' : seconds === 0 ? 'Time is up' : 'Time to answer';
    if (label && label.textContent !== text) label.textContent = text;
    if (value && value.textContent !== seconds + 's') value.textContent = seconds + 's';
    if (progress) progress.value = remaining;
  }
  // Only host/display audio plays, avoiding simultaneous ticking on every player's phone.
  if (
    (role !== 'host' && role !== 'display') ||
    !connected ||
    !effectsBaseline ||
    g.state.phase !== 'open' ||
    g.expiresAt <= time
  ) {
    countdownCues.reset();
    return;
  }
  const cue = countdownCues.update(id + ':' + g.state.generation, remaining);
  if (cue === 'timeout') {
    if (g.settings.countdownSoundEffects !== false) playGameSound(activeAudio(), 'timeout');
    if (role === 'display' && g.settings.displayAnimations !== false) showDisplayEffect(app, { kind: 'timeout' });
  } else if (cue === 'tick' && g.settings.countdownSoundEffects !== false) playCountdownCue(remaining);
}
setInterval(() => {
  tickQuestionClock();
  tickAnswerTimer();
}, 100);
setInterval(() => {
  if (role === 'display-pair' && !pairExpired && pairExpiresAt && api.now() >= pairExpiresAt) {
    pairExpired = true;
    unwatch?.();
    disposePair();
    render();
  }
}, 1000);
setInterval(() => {
  if (
    game &&
    connected &&
    timeoutReason(game, api.now()) &&
    (role !== 'stats' || game.state.phase === 'lobby' || timeoutCleanupRoom !== id)
  ) {
    if (handleGameTimeout(game)) return;
    render();
  }
  if (game && game.expiresAt <= api.now()) {
    game = null;
    resetEffects();
    error = 'This game has expired.';
    roomToWatch = undefined;
    stopRoomWatch();
    recovery.roomUnavailable();
    connected = recovery.ready;
    setPresence();
    render();
  }
}, 1000);
void loadRoute();
