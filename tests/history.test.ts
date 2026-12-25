import { describe, expect, it } from 'vitest';
import { defaults, initialState, type Game } from '../src/game';
import {
  hasGuest,
  recentGames,
  pendingGames,
  markParticipated,
  hideGame,
  lobbyCandidates,
  forgetGame,
  type HostedGame,
} from '../src/history';

const owner = 'host';
const now = 100;
const entry = (id: string, extras: Partial<HostedGame> = {}): HostedGame => ({
  id,
  code: '123456',
  owner,
  expiresAt: 200,
  ...extras,
});
const game = (extras: Partial<Game> = {}): Game => ({
  code: '123456',
  owner,
  createdAt: 0,
  expiresAt: 200,
  settings: defaults,
  state: initialState(),
  ...extras,
});

describe('recent games', () => {
  it('excludes freshly created empty games and legacy entries until verified', () => {
    const entries = [entry('new', { participated: false }), entry('legacy')];
    expect(recentGames(entries, owner, now)).toEqual([]);
    expect(pendingGames(entries, owner, now)).toEqual(entries);
    expect(hasGuest(game())).toBe(false);
    expect(hasGuest(game({ teams: { t: { name: 'Team' } } }))).toBe(false);
    expect(hasGuest(game({ players: { host: { name: 'Host', joinedAt: 10 } } }))).toBe(false);
  });
  it('recognises a guest in an unstarted lobby, even if disconnected', () => {
    expect(hasGuest(game({ players: { guest: { name: 'Guest', joinedAt: 10 } } }))).toBe(true);
  });
  it('recognises games that have started', () => {
    expect(hasGuest(game({ state: { ...initialState(), phase: 'open', question: 1 } }))).toBe(true);
  });
  it('retains participation after a guest is removed and does not modify other entries', () => {
    const entries = [entry('used'), entry('unused')];
    const updated = markParticipated(entries, 'used', owner);
    expect(recentGames(updated, owner, now).map((g) => g.id)).toEqual(['used']);
    expect(pendingGames(updated, owner, now)).toEqual([entries[1]]);
    expect(hasGuest(game())).toBe(false);
    expect(recentGames(updated, owner, now)).toHaveLength(1);
    expect(entries[0].participated).toBeUndefined();
  });
  it('hides a deleted entry permanently while retaining its registration for cleanup', () => {
    const entries = [entry('used', { participated: true }), entry('other', { participated: true })];
    const hidden = hideGame(entries, 'used', owner);
    expect(hidden[0]).toMatchObject({ id: 'used', hidden: true, participated: true });
    expect(recentGames(markParticipated(hidden, 'used', owner), owner, now).map((g) => g.id)).toEqual(['other']);
    expect(pendingGames(hidden, owner, now)).toEqual([]);
  });
  it('filters expired rooms and other hosts, returning newest entries first', () => {
    const entries = [
      entry('old', { participated: true }),
      entry('expired', { expiresAt: now, participated: true }),
      entry('foreign', { owner: 'another', participated: true }),
      entry('new', { participated: true }),
    ];
    expect(recentGames(entries, owner, now).map((g) => g.id)).toEqual(['new', 'old']);
    expect(hideGame(entries, 'foreign', owner)).toEqual(entries);
    expect(markParticipated(entries, 'foreign', owner)).toEqual(entries);
  });
});

describe('unstarted lobby recovery', () => {
  it('considers hidden, empty and participated rooms without including other owners or expired rooms', () => {
    const entries = [
      entry('used', { participated: true }),
      entry('hidden', { hidden: true }),
      entry('empty'),
      entry('expired', { expiresAt: now }),
      entry('foreign', { owner: 'other' }),
    ];
    expect(lobbyCandidates(entries, owner, now).map((r) => r.id)).toEqual(['empty', 'hidden', 'used']);
  });
  it('forgets only the successfully closed room', () => {
    const entries = [
      entry('closed', { participated: true }),
      entry('other', { participated: true }),
      entry('closed', { owner: 'other' }),
    ];
    expect(forgetGame(entries, 'closed', owner)).toEqual(entries.slice(1));
    expect(recentGames(forgetGame(entries, 'closed', owner), owner, now).map((r) => r.id)).toEqual(['other']);
  });
});
