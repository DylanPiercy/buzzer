import { describe, it, expect } from 'vitest';
import { defaults, initialState, transition, type Game } from '../src/game';
import { timeoutReason, finalTimeoutResults, inactivityMs, offlineMs } from '../src/game-timeout';
const t = 1_000_000_000;
const room = (): Game => ({
  owner: 'host',
  code: '123456',
  createdAt: t,
  expiresAt: t + 48 * 60 * 60 * 1000,
  timeoutVersion: 1,
  activityAt: t,
  offlineAt: t,
  settings: { ...defaults, mode: 'individual' },
  state: initialState(),
});
describe('game expiration', () => {
  it('expires after five minutes without a host or player connection, not before', () => {
    const g = room();
    expect(timeoutReason(g, t + offlineMs - 1)).toBeUndefined();
    expect(timeoutReason(g, t + offlineMs)).toBe('offline');
  });
  it('does not treat displays or empty maps as participants', () => {
    const g = room();
    g.presence = { host: {} };
    g.displays = { tv: { owner: 'viewer', joinedAt: t, online: true } };
    expect(timeoutReason(g, t + offlineMs)).toBe('offline');
  });
  it('allows a connected player to wait for a disconnected host, until inactivity', () => {
    const g = room();
    g.presence = { player: { tab: true } };
    expect(timeoutReason(g, t + offlineMs)).toBeUndefined();
    expect(timeoutReason(g, t + inactivityMs - 1)).toBeUndefined();
    expect(timeoutReason(g, t + inactivityMs)).toBe('inactive');
  });
  it('uses the last disconnect rather than creation time and supports reconnects', () => {
    const g = room();
    g.offlineAt = t + 10 * 60 * 1000;
    expect(timeoutReason(g, g.offlineAt + offlineMs - 1)).toBeUndefined();
    g.presence = { host: { a: true, b: true } };
    expect(timeoutReason(g, g.offlineAt + offlineMs)).toBeUndefined();
    delete g.presence;
    expect(timeoutReason(g, g.offlineAt + offlineMs)).toBe('offline');
  });
  it('resets the inactivity deadline on game settings, host actions and accepted buzzes', () => {
    const g = room();
    g.presence = { host: { tab: true } };
    g.activityAt = t + 1000;
    expect(timeoutReason(g, t + inactivityMs)).toBeUndefined();
    g.state.activityAt = t + 2000;
    g.state.buzz = { playerId: 'a', competitorId: 'a', generation: 1, acceptedAt: t + 3000 };
    expect(timeoutReason(g, t + inactivityMs + 2999)).toBeUndefined();
    expect(timeoutReason(g, t + inactivityMs + 3000)).toBe('inactive');
  });
  it('leaves legacy rooms on their original retention policy', () => {
    const g = room();
    delete g.timeoutVersion;
    expect(timeoutReason(g, t + inactivityMs * 2)).toBeUndefined();
  });
  it('preserves attempts and scores when finalising a timed-out game, without modifying the stored state', () => {
    const g = room();
    g.players = { a: { name: 'Alice', joinedAt: t }, b: { name: 'Bob', joinedAt: t } };
    g.state = transition(g.state, 'start', g, t);
    g.state.buzz = { playerId: 'a', competitorId: 'a', generation: g.state.generation, acceptedAt: t };
    g.state = transition(g.state, 'correct', g, t + 1000);
    const snapshot = structuredClone(g);
    const final = finalTimeoutResults(g, t + inactivityMs);
    expect(final.state.phase).toBe('ended');
    expect(final.state.attempts).toEqual(g.state.attempts);
    expect(final.state.completed).toBe(g.state.completed);
    expect(g).toEqual(snapshot);
  });
});
