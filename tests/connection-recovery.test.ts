import { describe, it, expect } from 'vitest';
import { ConnectionRecovery } from '../src/connection-recovery';

describe('connection recovery', () => {
  it('distinguishes first connection from recovery', () => {
    const c = new ConnectionRecovery();
    expect(c.status(0)).toBe('connecting');
    expect(c.ready).toBe(false);
    c.transport(true, 100);
    expect(c.status(100)).toBe('connected');
    expect(c.ready).toBe(true);
  });
  it('shows loss then reconnection, then a temporary restored status', () => {
    const c = new ConnectionRecovery();
    c.transport(true, 0);
    c.transport(false, 100);
    expect(c.status(100)).toBe('lost');
    expect(c.status(1900)).toBe('reconnecting');
    expect(c.ready).toBe(false);
    c.transport(true, 2000);
    expect(c.status(2000)).toBe('restored');
    expect(c.ready).toBe(true);
    expect(c.status(6000)).toBe('connected');
  });
  it('does not unlock a game just because the transport reconnected', () => {
    const c = new ConnectionRecovery();
    c.transport(true, 0);
    c.waitForRoom();
    expect(c.status(0)).toBe('syncing');
    c.roomReady(10);
    expect(c.status(10)).toBe('connected');
    c.waitForRoom();
    c.transport(false, 100);
    c.transport(true, 200);
    expect(c.transportUp).toBe(true);
    expect(c.ready).toBe(false);
    expect(c.status(5000)).toBe('syncing');
    c.roomReady(5100);
    expect(c.ready).toBe(true);
    expect(c.status(5100)).toBe('restored');
    expect(c.status(9100)).toBe('connected');
  });
  it('handles repeated disconnects during synchronisation or restoration', () => {
    const c = new ConnectionRecovery();
    c.transport(true, 0);
    c.waitForRoom();
    c.transport(false, 10);
    c.transport(true, 20);
    c.transport(false, 30);
    expect(c.status(30)).toBe('lost');
    c.transport(true, 40);
    expect(c.ready).toBe(false);
    c.roomReady(50);
    expect(c.status(50)).toBe('restored');
    c.waitForRoom();
    c.transport(false, 60);
    expect(c.status(60)).toBe('lost');
    expect(c.ready).toBe(false);
  });
  it('does not claim game recovery when the room is unavailable', () => {
    const c = new ConnectionRecovery();
    c.transport(true, 0);
    c.waitForRoom();
    c.transport(false, 10);
    c.transport(true, 20);
    c.roomUnavailable();
    expect(c.status(20)).toBe('connected');
  });
  it('does not restart the timers on duplicate transport events', () => {
    const c = new ConnectionRecovery();
    c.transport(true, 0);
    c.transport(false, 10);
    c.transport(false, 1000);
    expect(c.status(1810)).toBe('reconnecting');
    c.transport(true, 2000);
    c.transport(true, 3000);
    expect(c.status(6000)).toBe('connected');
  });
});
