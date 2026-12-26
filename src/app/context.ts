import type { Game, GameState } from '../game';
import type * as api from '../firebase';
import { ConnectionRecovery, type ConnectionStatus } from '../connection-recovery';
import { CountdownCues } from '../game-effects';
import { DisplayAudio } from '../display-audio';
import { SettingsEdits } from '../settings-edits';
import { initialTheme, type Theme } from './theme';

export type Route =
  'home' | 'join' | 'host' | 'player' | 'display' | 'stats' | 'display-entry' | 'display-pair' | 'pair';

/** Browser-local state. The authoritative game state still lives in Firebase. */
export interface AppState {
  // Identity, current route and latest room snapshot.
  theme: Theme;
  uid: string;
  id: string;
  role: Route;
  game: Game | null;
  connected: boolean;
  busy: boolean;
  error: string;
  notice: string;
  loading: boolean;
  recovery: ConnectionRecovery;
  renderedConnection?: ConnectionStatus;

  // Subscription and presence lifetimes. Epochs guard callbacks from stale routes.
  roomToWatch?: { id: string; epoch: number };
  roomWatchEpoch: number;
  unwatch?: () => void;
  unpresence?: () => void;
  presenceKey: string;
  routeEpoch: number;
  closingLobbyEpoch?: number;
  lobbyExitPending: boolean;
  timeoutCleanupRoom: string;
  displayConnection?: ReturnType<typeof api.trackDisplay>;

  // Settings autosave and form drafts.
  liveSettingsOpen: boolean;
  settingsEdits: SettingsEdits;
  settingsSaving: boolean;
  settingsFailed: boolean;
  settingsTimer?: ReturnType<typeof setTimeout>;
  draftName: string;
  draftTeam: string;
  draftCode: string;
  draftTeamName: string;
  teamEditorOpen: boolean;
  draftTeamChange: string;

  // Media and countdown effects.
  effectsBaseline?: GameState;
  countdownCues: CountdownCues;
  questionCountdownCues: CountdownCues;
  shownExpiredQuestion: string;
  questionTimeoutAttempt?: { key: string; pending: boolean; retryAt: number };
  wake?: WakeLockSentinel;
  wakePending: boolean;
  audioContext?: AudioContext;
  displayWantsSound: boolean;
  displaySoundRequest: number;
  displayAudio: DisplayAudio;

  // Display pairing and QR image cache.
  closePair?: () => Promise<void>;
  pairToken: string;
  pairExpiresAt: number;
  pairExpired: boolean;
  pairGameId: string;
  pairGames: Awaited<ReturnType<typeof api.pairableGames>>;
  qrCache: Map<string, string>;
  qrPending: Set<string>;
}

/** Explicit shared dependencies for controllers and views, avoiding module-level mutable globals. */
export interface AppContext {
  root: HTMLDivElement;
  announcement: HTMLElement;
  state: AppState;
  render(): void;
  go(path: string): void;
  replaceRoute(path: string): void;
}

export function createAppState(onDisplayAudioChange: () => void): AppState {
  return {
    theme: initialTheme(),
    uid: '',
    id: '',
    role: 'home',
    game: null,
    connected: false,
    busy: false,
    error: '',
    notice: '',
    loading: true,
    recovery: new ConnectionRecovery(),
    roomWatchEpoch: 0,
    presenceKey: '',
    routeEpoch: 0,
    lobbyExitPending: false,
    timeoutCleanupRoom: '',
    liveSettingsOpen: false,
    settingsEdits: new SettingsEdits(),
    settingsSaving: false,
    settingsFailed: false,
    draftName: '',
    draftTeam: '',
    draftCode: '',
    draftTeamName: '',
    teamEditorOpen: false,
    draftTeamChange: '',
    countdownCues: new CountdownCues(),
    questionCountdownCues: new CountdownCues(),
    shownExpiredQuestion: '',
    wakePending: false,
    displayWantsSound: true,
    displaySoundRequest: 0,
    displayAudio: new DisplayAudio(undefined, onDisplayAudioChange),
    pairToken: '',
    pairExpiresAt: 0,
    pairExpired: false,
    pairGameId: '',
    pairGames: [],
    qrCache: new Map(),
    qrPending: new Set(),
  };
}
