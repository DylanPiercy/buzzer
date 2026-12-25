import { describe, expect, it, vi } from 'vitest';
import { DisplayAudio } from '../src/display-audio';

function fakeContext() {
  const context = {
    state: 'suspended',
    resume: vi.fn(async () => {
      context.state = 'running';
    }),
    close: vi.fn(async () => {
      context.state = 'closed';
    }),
  };
  return { context, audio: context as unknown as AudioContext };
}
describe('local display audio', () => {
  it('reports actual state, enables, disables and enables with a fresh context', async () => {
    const first = fakeContext(),
      second = fakeContext();
    const create = vi.fn().mockReturnValueOnce(first.audio).mockReturnValueOnce(second.audio);
    const sound = new DisplayAudio(create);
    expect(sound.enabled).toBe(false);
    expect(sound.context).toBeUndefined();
    expect(await sound.enable()).toBe(true);
    expect(sound.context).toBe(first.audio);
    sound.disable();
    expect(sound.enabled).toBe(false);
    expect(sound.context).toBeUndefined();
    expect(first.context.close).toHaveBeenCalledOnce();
    expect(await sound.enable()).toBe(true);
    expect(sound.context).toBe(second.audio);
  });
  it('remains muted when audio is blocked or unavailable', async () => {
    const fake = fakeContext();
    fake.context.resume.mockRejectedValueOnce(new Error('Blocked'));
    const blocked = new DisplayAudio(() => fake.audio);
    expect(await blocked.enable()).toBe(false);
    expect(blocked.enabled).toBe(false);
    expect(blocked.pending).toBe(false);
    expect(fake.context.close).not.toHaveBeenCalled();
    expect(await blocked.enable()).toBe(true);
    expect(blocked.context).toBe(fake.audio);
    const unsupported = new DisplayAudio(() => {
      throw new Error('Unsupported');
    });
    expect(await unsupported.enable()).toBe(false);
    expect(unsupported.context).toBeUndefined();
  });
  it('can unlock a pending autoplay request on a later interaction without a second context', async () => {
    const fake = fakeContext();
    let finish!: () => void;
    fake.context.resume.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const create = vi.fn(() => fake.audio);
    const sound = new DisplayAudio(create);
    const autoplay = sound.enable();
    expect(sound.pending).toBe(true);
    expect(sound.enabled).toBe(false);
    expect(await sound.enable()).toBe(true);
    expect(sound.enabled).toBe(true);
    expect(create).toHaveBeenCalledOnce();
    finish();
    expect(await autoplay).toBe(true);
  });
  it('does not claim audio is active after the context suspends', async () => {
    const fake = fakeContext();
    const sound = new DisplayAudio(() => fake.audio);
    expect(await sound.enable()).toBe(true);
    fake.context.state = 'suspended';
    expect(sound.enabled).toBe(false);
    expect(sound.context).toBeUndefined();
    expect(await sound.enable()).toBe(true);
  });
  it('ignores late enable completion after leaving or disabling the display', async () => {
    const fake = fakeContext();
    let finish!: () => void;
    fake.context.resume.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const sound = new DisplayAudio(() => fake.audio);
    const request = sound.enable();
    expect(sound.pending).toBe(true);
    sound.disable();
    finish();
    expect(await request).toBe(false);
    expect(sound.enabled).toBe(false);
    expect(sound.context).toBeUndefined();
    expect(fake.context.close).toHaveBeenCalledOnce();
  });
});
