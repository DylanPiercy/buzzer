import { describe, expect, it } from 'vitest';
import { connectedDisplays, type DisplayConnection } from '../src/display-presence';

describe('connected displays', () => {
  it('lists connected screens in join order and distinguishes devices with the same identity', () => {
    const displays: Record<string, DisplayConnection> = {
      b: { owner: 'same-user', joinedAt: 200, online: true },
      a: { owner: 'same-user', joinedAt: 100, online: true },
    };
    expect(connectedDisplays(displays)).toEqual([
      { id: 'a', name: 'Display 1' },
      { id: 'b', name: 'Display 2' },
    ]);
  });
  it('hides disconnected and removed screens without renumbering remaining screens', () => {
    const displays: Record<string, DisplayConnection> = {
      a: { owner: 'a', joinedAt: 100 },
      b: { owner: 'b', joinedAt: 200, online: true, removed: true },
      c: { owner: 'c', joinedAt: 300, online: true },
    };
    expect(connectedDisplays(displays)).toEqual([{ id: 'c', name: 'Display 3' }]);
    displays.a.online = true;
    expect(connectedDisplays(displays)).toEqual([
      { id: 'a', name: 'Display 1' },
      { id: 'c', name: 'Display 3' },
    ]);
  });
  it('supports existing games without display registrations', () => {
    expect(connectedDisplays()).toEqual([]);
  });
});
