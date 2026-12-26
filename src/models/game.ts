import { type QuestionClock, type QuestionTiming } from '../question-clock';
import { type DisplayConnection } from '../display-presence';

/** Shared game, roster, settings, attempts and statistics models stored in Firebase. */
export type Mode = 'teams' | 'individual';

export type Phase = 'lobby' | 'open' | 'final' | 'judged' | 'paused' | 'ended';

// Configuration shared by all devices in a room.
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

// Participant and competitor identities.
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

// Stored buzzes and scoring attempts.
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

// The authoritative state and its reversible snapshot.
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

// Realtime Database room document.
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

// Host actions understood by the pure state machine.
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

// Aggregates used on the leaderboard and results screen.
export interface Stats {
  id: string;
  name: string;
  points: number;
  buzzes: number;
  correct: number;
  incorrect: number;
  accuracy: number;
}
