/** Each display controls its own audio independently of the host and other displays. */
export class DisplayAudio {
  private audio?: AudioContext;
  private revision = 0;
  private on = false;
  private enabling = false;

  constructor(private readonly create = () => new AudioContext()) {}
  get enabled() { return this.on; }
  get pending() { return this.enabling; }
  get context(): AudioContext | undefined { return this.on ? this.audio : undefined; }

  async enable(): Promise<boolean> {
    if (this.on) return true;
    if (this.enabling) return false;
    const revision = ++this.revision;
    this.enabling = true;
    try {
      const context = this.create();
      this.audio = context;
      await context.resume();
      if (revision !== this.revision) return false;
      if (context.state !== 'running') throw new Error('Sound is unavailable.');
      this.on = true;
      return true;
    } catch {
      if (revision === this.revision) this.disable();
      return false;
    } finally {
      if (revision === this.revision) this.enabling = false;
    }
  }

  disable() {
    ++this.revision;
    this.on = this.enabling = false;
    const previous = this.audio;
    this.audio = undefined;
    // Close rather than suspend, so queued cheers/ticks never replay on enable.
    if (previous && previous.state !== 'closed') {
      try { void previous.close().catch(() => {}); } catch { /* optional audio */ }
    }
  }
}
