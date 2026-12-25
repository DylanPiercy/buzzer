/** Each display controls its own audio independently of the host and other displays. */
export class DisplayAudio {
  private audio?: AudioContext;
  private revision = 0;
  private attempts = 0;

  constructor(
    private readonly create = () => new AudioContext(),
    private readonly changed = () => {},
  ) {}
  // Report the actual AudioContext state, not an optimistic preference.
  get enabled() {
    return this.audio?.state === 'running';
  }
  get pending() {
    return this.attempts > 0 && !this.enabled;
  }
  get context(): AudioContext | undefined {
    return this.enabled ? this.audio : undefined;
  }

  async enable(): Promise<boolean> {
    if (this.enabled) return true;
    // A blocked autoplay resume may remain pending indefinitely. A later trusted
    // gesture must still be allowed to resume that same context.
    let context = this.audio;
    if (!context || context.state === 'closed') {
      try {
        context = this.create();
      } catch {
        return false;
      }
      this.audio = context;
      ++this.revision;
      this.attempts = 0;
      context.onstatechange = () => {
        if (this.audio === context) this.changed();
      };
    }
    const revision = this.revision;
    this.attempts++;
    try {
      await context.resume();
      return revision === this.revision && this.enabled;
    } catch {
      // Keep a suspended context available to retry from a user gesture.
      return false;
    } finally {
      if (revision === this.revision) this.attempts--;
    }
  }

  disable() {
    ++this.revision;
    this.attempts = 0;
    const previous = this.audio;
    this.audio = undefined;
    // Close rather than suspend, so queued cheers/ticks never replay on enable.
    if (previous) {
      previous.onstatechange = null;
      if (previous.state !== 'closed') {
        try {
          void previous.close().catch(() => {});
        } catch {
          /* optional audio */
        }
      }
    }
  }
}
