import {
  freezeQuestionClock,
  resumeQuestionClock,
  recordQuestionTiming,
  clearQuestionTiming,
  questionTimeoutDue,
  type QuestionClock,
  type QuestionTiming,
} from './question-clock';
import type { DisplayConnection } from './display-presence';

export type Mode = 'teams' | 'individual';
export type Phase = 'lobby' | 'open' | 'final' | 'judged' | 'paused' | 'ended';
export interface Settings {
  mode: Mode;
  correctPoints: number;
  incorrectPoints: number;
  eliminateOnIncorrect?: boolean;
  answerTimeSeconds?: number;
  questionTimerEnabled?: boolean;
  questionTimeLimitSeconds?: number;
  skipFinalBuzz: boolean;
  midGameJoin: boolean;
  sound: boolean;
  displayAnimations?: boolean;
  gameSoundEffects?: boolean;
  countdownSoundEffects?: boolean;
}
export interface Player {
  name: string;
  nameKey?: string;
  teamId?: string;
  joinedAt: number;
}
export interface Team {
  name: string;
  nameKey?: string;
}
export type Players = Record<string, Player>;
export type Teams = Record<string, Team>;
export interface Competitor {
  name: string;
  id: string;
}
export interface Buzz {
  playerId: string;
  competitorId: string;
  generation: number;
  answerStartedAt?: number;
  answerDurationMs?: number;
  acceptedAt?: number;
}
export interface Attempt {
  question: number;
  competitorId: string;
  playerId?: string;
  result: 'correct' | 'incorrect' | 'dismissed';
  buzzed: boolean;
  points: number;
}
export interface StateCore {
  phase: Phase;
  question: number;
  completed: number;
  generation: number;
  competitors?: Record<string, Competitor>;
  excluded?: Record<string, true>;
  buzz?: Buzz;
  finalCompetitor?: string;
  resumePhase?: 'open' | 'final';
  attempts?: Record<string, Attempt>;
  pausedAnswerMs?: number;
  activityAt?: number;
  questionClock?: QuestionClock;
  questionTimedOut?: true;
  questionTimes?: Record<string, QuestionTiming>;
  judgement?: { competitorId: string; result: 'correct' | 'incorrect' };
}
export interface GameState extends StateCore {
  undo?: { before: StateCore; expectedBuzz?: string };
}
export interface Game {
  owner: string;
  code: string;
  createdAt: number;
  expiresAt: number;
  timeoutVersion?: 1;
  activityAt?: number;
  offlineAt?: number;
  nameIndexVersion?: 1;
  playerNames?: Record<string, string>;
  teamNameIndexVersion?: 1;
  teamNames?: Record<string, string>;
  settings: Settings;
  players?: Players;
  teams?: Teams;
  state: GameState;
  presence?: Record<string, Record<string, boolean>>;
  displays?: Record<string, DisplayConnection>;
}
export type Action =
  | 'start'
  | 'correct'
  | 'incorrect'
  | 'dismiss'
  | 'reopen'
  | 'next'
  | 'restart'
  | 'pause'
  | 'resume'
  | 'end'
  | 'undo'
  | 'question-timeout';
export const defaults: Settings = {
  mode: 'teams',
  correctPoints: 1,
  incorrectPoints: 0,
  eliminateOnIncorrect: true,
  answerTimeSeconds: 0,
  questionTimerEnabled: false,
  questionTimeLimitSeconds: 0,
  skipFinalBuzz: true,
  midGameJoin: false,
  sound: true,
  displayAnimations: true,
  gameSoundEffects: true,
  countdownSoundEffects: true,
};
// Encode RTDB-forbidden key characters without losing punctuation or introducing aliases.
// Keep this in sync with the player and team nameKey validation in database.rules.json.
export function playerNameKey(name: string): string {
  name = name.trim();
  if (!name || name.length > 32 || /[\u0000-\u001f\u007f]/.test(name))
    throw new Error('Enter a name between 1 and 32 characters without control characters.');
  return (
    'n:' +
    name
      .toLowerCase()
      .replaceAll('%', '%25')
      .replaceAll('.', '%2e')
      .replaceAll('#', '%23')
      .replaceAll('$', '%24')
      .replaceAll('[', '%5b')
      .replaceAll(']', '%5d')
      .replaceAll('/', '%2f')
  );
}
export const teamNameKey = playerNameKey;
export const initialState = (): GameState => ({ phase: 'lobby', question: 0, completed: 0, generation: 0 });
// A closed lobby blocks new memberships, not reconnecting registered players.
export function joiningOpen(g: Pick<Game, 'state' | 'settings'>): boolean {
  return (
    g.state.phase === 'lobby' ||
    (g.settings.midGameJoin === true && ['open', 'final', 'judged', 'paused'].includes(g.state.phase))
  );
}
export function playerAdmission(g: Game, uid: string): 'host' | 'existing' | 'open' | 'closed' {
  if (g.owner === uid) return 'host';
  if (g.players?.[uid]) return 'existing';
  return joiningOpen(g) ? 'open' : 'closed';
}
export function joiningClosedMessage(g: Game): string {
  return g.state.phase === 'ended'
    ? 'This game has ended. New players cannot join.'
    : 'This game has already started and the host has disabled joining during the game.';
}
export function competitorId(uid: string, player: Player, settings: Settings): string | undefined {
  return settings.mode === 'teams' ? player.teamId : uid;
}
export function roster(players: Players = {}, teams: Teams = {}, settings: Settings): Record<string, Competitor> {
  const result: Record<string, Competitor> = {};
  for (const [uid, player] of Object.entries(players)) {
    const id = competitorId(uid, player, settings);
    if (id && (settings.mode === 'individual' || teams[id]))
      result[id] = { id, name: settings.mode === 'teams' ? teams[id].name : player.name };
  }
  return result;
}
export function eligible(state: StateCore): string[] {
  return Object.keys(state.competitors ?? {}).filter((id) => !state.excluded?.[id]);
}
export function questionResolved(state: StateCore): boolean {
  return (
    state.phase === 'judged' &&
    (state.questionTimedOut === true ||
      (!!state.judgement && (state.judgement.result === 'correct' || eligible(state).length === 0)))
  );
}
export function canBuzz(
  state: GameState,
  uid: string,
  player: Player | undefined,
  settings: Settings,
  now = Date.now(),
): boolean {
  if (!player || state.phase !== 'open' || state.buzz || questionTimeoutDue(state, now)) return false;
  const id = competitorId(uid, player, settings);
  return !!id && eligible(state).includes(id);
}
const core = (state: GameState): StateCore => {
  const { undo: _undo, ...rest } = state;
  return structuredClone(rest);
};
const signature = (buzz?: Buzz) => (buzz ? `${buzz.playerId}:${buzz.generation}` : undefined);
export function canUndo(state: GameState): boolean {
  return state.questionTimedOut !== true && !!state.undo && signature(state.buzz) === state.undo.expectedBuzz;
}
export function answerDurationMs(settings: Settings): number {
  const seconds = settings.answerTimeSeconds ?? 0;
  return Number.isInteger(seconds) && seconds >= 3 && seconds <= 15 ? seconds * 1000 : 0;
}
// The timer duration belongs to the accepted buzz, not the editable game settings.
export function buzzAnswerDurationMs(state: StateCore, settings: Settings): number {
  if (state.buzz?.answerStartedAt === undefined) return 0;
  return state.buzz.answerDurationMs ?? answerDurationMs(settings);
}
export function answerRemainingMs(state: StateCore, settings: Settings, time: number): number | undefined {
  const duration = buzzAnswerDurationMs(state, settings),
    started = state.buzz?.answerStartedAt;
  if (
    !duration ||
    started === undefined ||
    !Number.isFinite(started) ||
    (state.phase !== 'open' && state.phase !== 'paused')
  )
    return undefined;
  const remaining = state.phase === 'paused' ? state.pausedAnswerMs : duration - (time - started);
  return remaining === undefined ? undefined : Math.max(0, Math.min(duration, remaining));
}
function configureOpen(state: StateCore, settings: Settings) {
  delete state.buzz;
  delete state.finalCompetitor;
  delete state.resumePhase;
  delete state.pausedAnswerMs;
  delete state.judgement;
  delete state.questionTimedOut;
  const remaining = eligible(state);
  if (settings.skipFinalBuzz && remaining.length === 1) {
    state.phase = 'final';
    state.finalCompetitor = remaining[0];
  } else state.phase = 'open';
}
function nextQuestion(state: StateCore, game: Game) {
  if (!questionResolved(state)) state.completed++;
  state.question++;
  clearQuestionTiming(state, game.settings);
  state.competitors = roster(game.players, game.teams, game.settings);
  delete state.excluded;
  configureOpen(state, game.settings);
}
function record(state: StateCore, result: Attempt['result'], game: Game) {
  const buzz = state.buzz;
  const id = buzz?.competitorId ?? state.finalCompetitor;
  if (!id) throw new Error('No competitor is awaiting a decision.');
  const attempt: Attempt = {
    question: state.question,
    competitorId: id,
    result,
    buzzed: !!buzz,
    points:
      result === 'correct' ? game.settings.correctPoints : result === 'incorrect' ? game.settings.incorrectPoints : 0,
    ...(buzz ? { playerId: buzz.playerId } : {}),
  };
  state.attempts = { ...state.attempts, [String(state.generation).padStart(10, '0')]: attempt };
}
// Pure state transition. Every new window has a strictly increasing generation.
export function transition(current: GameState, action: Action, game: Game, time = Date.now()): GameState {
  if (action === 'undo') {
    if (!canUndo(current)) throw new Error('This action can no longer be undone.');
    const restored = structuredClone(current.undo!.before);
    restored.generation = current.generation + 1;
    if (restored.buzz) {
      restored.buzz.generation = restored.generation;
      // Undoing a pause resumes the frozen countdown; other restores retain the original timer.
      if (
        restored.phase === 'open' &&
        current.phase === 'paused' &&
        current.pausedAnswerMs !== undefined &&
        buzzAnswerDurationMs(restored, game.settings)
      ) {
        restored.buzz.answerStartedAt =
          time - (buzzAnswerDurationMs(restored, game.settings) - current.pausedAnswerMs);
      }
    }
    // Undo restores the earlier accumulated time, not time spent waiting to undo.
    resumeQuestionClock(restored, time);
    return restored;
  }
  const previous = core(current);
  freezeQuestionClock(previous, time);
  const state = structuredClone(previous);
  const active = state.phase === 'open' || state.phase === 'final';
  if (action === 'question-timeout') {
    if (!questionTimeoutDue(current, time)) throw new Error('The question time has not expired.');
    state.phase = 'judged';
    state.questionTimedOut = true;
    state.excluded = Object.fromEntries(Object.keys(state.competitors ?? {}).map((id) => [id, true]));
    delete state.judgement;
    state.completed++;
    recordQuestionTiming(state, 'timed-out');
  } else if (action === 'start') {
    if (state.phase !== 'lobby') throw new Error('Game already started.');
    const competitors = roster(game.players, game.teams, game.settings);
    if (Object.keys(competitors).length < 2) throw new Error('At least two competing players or teams are required.');
    state.question = 1;
    state.competitors = competitors;
    clearQuestionTiming(state, game.settings);
    configureOpen(state, game.settings);
  } else if (action === 'correct' || action === 'incorrect' || action === 'dismiss') {
    if (!active || (!state.buzz && state.phase !== 'final')) throw new Error('No answer is pending.');
    if (action === 'dismiss' && !state.buzz) throw new Error('There is no buzz to dismiss.');
    record(state, action === 'dismiss' ? 'dismissed' : action, game);
    if (action === 'dismiss') configureOpen(state, game.settings);
    else {
      const id = (state.buzz?.competitorId ?? state.finalCompetitor)!;
      if (action === 'incorrect' && game.settings.eliminateOnIncorrect !== false) {
        state.excluded = { ...state.excluded, [id]: true };
      }
      state.phase = 'judged';
      state.judgement = { competitorId: id, result: action };
      // A judged question is locked until the host explicitly continues.
      delete state.buzz;
      delete state.finalCompetitor;
      delete state.resumePhase;
      delete state.pausedAnswerMs;
      if (questionResolved(state)) {
        state.completed++;
        recordQuestionTiming(
          state,
          action === 'correct' ? 'correct' : 'unanswered',
          action === 'correct' ? state.competitors?.[id]?.name : undefined,
        );
      }
    }
  } else if (action === 'reopen') {
    if (state.phase !== 'judged' || !state.judgement || questionResolved(state))
      throw new Error('There are no buzzers to reopen. Move to the next question.');
    configureOpen(state, game.settings);
  } else if (action === 'next' || action === 'restart') {
    if (!active && state.phase !== 'paused' && state.phase !== 'judged') throw new Error('Game is not active.');
    if (action === 'next') {
      if (state.buzz) record(state, 'dismissed', game);
      if (!questionResolved(state)) recordQuestionTiming(state, 'skipped');
      nextQuestion(state, game);
    } else {
      if (questionResolved(state)) state.completed--;
      clearQuestionTiming(state, game.settings);
      state.attempts = Object.fromEntries(
        Object.entries(state.attempts ?? {}).filter(([, a]) => a.question !== state.question),
      );
      state.competitors = roster(game.players, game.teams, game.settings);
      delete state.excluded;
      configureOpen(state, game.settings);
    }
  } else if (action === 'pause') {
    if (!active) throw new Error('Game cannot be paused.');
    const remaining = answerRemainingMs(state, game.settings, time);
    if (remaining !== undefined) state.pausedAnswerMs = remaining;
    else delete state.pausedAnswerMs;
    state.resumePhase = state.phase as 'open' | 'final';
    state.phase = 'paused';
  } else if (action === 'resume') {
    if (state.phase !== 'paused' || !state.resumePhase) throw new Error('Game is not paused.');
    if (state.buzz && state.pausedAnswerMs !== undefined && buzzAnswerDurationMs(state, game.settings)) {
      state.buzz.answerStartedAt = time - (buzzAnswerDurationMs(state, game.settings) - state.pausedAnswerMs);
    }
    state.phase = state.resumePhase;
    delete state.resumePhase;
    delete state.pausedAnswerMs;
  } else if (action === 'end') {
    if (!active && state.phase !== 'paused' && state.phase !== 'judged') throw new Error('Game is not active.');
    if (state.buzz) record(state, 'dismissed', game);
    // Count the unfinished question only if at least one attempt was made.
    if (!questionResolved(state) && Object.values(state.attempts ?? {}).some((a) => a.question === state.question)) {
      state.completed++;
      recordQuestionTiming(state, 'skipped');
    }
    state.phase = 'ended';
    delete state.buzz;
    delete state.finalCompetitor;
    delete state.resumePhase;
    delete state.pausedAnswerMs;
    delete state.judgement;
    delete state.questionTimedOut;
  }
  resumeQuestionClock(state, time);
  state.generation = current.generation + 1;
  if (state.buzz) state.buzz.generation = state.generation;
  // Continuing a judgement is part of that judgement for Undo purposes.
  // Until another buzz is accepted, Undo can still reverse the verdict and restore its answer.
  const undoBefore =
    current.phase === 'judged' && (action === 'next' || action === 'reopen') && current.undo && canUndo(current)
      ? current.undo.before
      : previous;
  return { ...state, undo: { before: undoBefore, ...(state.buzz ? { expectedBuzz: signature(state.buzz) } : {}) } };
}
export interface Stats {
  id: string;
  name: string;
  points: number;
  buzzes: number;
  correct: number;
  incorrect: number;
  accuracy: number;
}
export function statistics(game: Game, individual = false): Stats[] {
  const rows = new Map<string, Stats>();
  const add = (id: string, name: string): Stats => {
    if (!rows.has(id)) rows.set(id, { id, name, points: 0, buzzes: 0, correct: 0, incorrect: 0, accuracy: 0 });
    return rows.get(id)!;
  };
  const source = individual
    ? Object.fromEntries(Object.entries(game.players ?? {}).map(([id, p]) => [id, { id, name: p.name }]))
    : { ...game.state.competitors, ...roster(game.players, game.teams, game.settings) };
  Object.values(source).forEach((c) => add(c.id, c.name));
  for (const a of Object.values(game.state.attempts ?? {})) {
    const id = individual ? a.playerId : a.competitorId;
    if (!id) continue;
    const row = add(id, game.players?.[id]?.name ?? game.teams?.[id]?.name ?? id);
    if (a.buzzed) row.buzzes++;
    if (a.result === 'correct') row.correct++;
    if (a.result === 'incorrect') row.incorrect++;
    row.points += a.points;
  }
  for (const row of rows.values())
    row.accuracy = row.correct + row.incorrect ? Math.round((100 * row.correct) / (row.correct + row.incorrect)) : 0;
  return [...rows.values()].sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
}
