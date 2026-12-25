import { describe, expect, it, vi } from 'vitest';
import { vibrateAcceptedBuzz } from '../src/buzz-feedback';

describe('accepted buzz vibration', () => {
  it('vibrates briefly on the winning player’s active screen', () => {
    const vibrate = vi.fn(() => true);
    vibrateAcceptedBuzz(true, true, { vibrate });
    expect(vibrate).toHaveBeenCalledExactlyOnceWith(80);
  });
  it('never vibrates for a rejected buzz or after leaving the player screen', () => {
    const vibrate = vi.fn(() => true);
    vibrateAcceptedBuzz(false, true, { vibrate });
    vibrateAcceptedBuzz(true, false, { vibrate });
    expect(vibrate).not.toHaveBeenCalled();
  });
  it('is harmless on unsupported or blocked devices', () => {
    expect(() => vibrateAcceptedBuzz(true, true, {})).not.toThrow();
    expect(() => vibrateAcceptedBuzz(true, true, { vibrate: () => false })).not.toThrow();
    expect(() =>
      vibrateAcceptedBuzz(true, true, {
        vibrate: () => {
          throw new Error('Not allowed');
        },
      }),
    ).not.toThrow();
  });
});
