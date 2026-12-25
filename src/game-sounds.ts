import type { GameEffect } from './game-effects';

// Original, short, synthesised game-show effects. No media files or external requests.
function tone(ctx: AudioContext, at: number, duration: number, from: number, to: number,
              level: number, type: OscillatorType = 'triangle', cutoff = 2500) {
  const osc = ctx.createOscillator(), gain = ctx.createGain(), filter = ctx.createBiquadFilter();
  osc.type = type;
  osc.frequency.setValueAtTime(from, at);
  osc.frequency.exponentialRampToValueAtTime(to, at + duration);
  filter.type = 'lowpass'; filter.frequency.value = cutoff;
  gain.gain.setValueAtTime(.001, at);
  gain.gain.linearRampToValueAtTime(level, at + Math.min(.025, duration / 4));
  gain.gain.exponentialRampToValueAtTime(.001, at + duration);
  osc.connect(filter).connect(gain).connect(ctx.destination);
  osc.start(at); osc.stop(at + duration);
  osc.onended = () => { osc.disconnect(); filter.disconnect(); gain.disconnect(); };
}
function noise(ctx: AudioContext, at: number, duration: number, level: number, frequency: number, type: BiquadFilterType = 'bandpass') {
  const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * duration), ctx.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  source.buffer = buffer;
  filter.type = type; filter.frequency.value = frequency; filter.Q.value = .7;
  gain.gain.setValueAtTime(.001, at);
  gain.gain.linearRampToValueAtTime(level, at + Math.min(.012, duration / 4));
  gain.gain.exponentialRampToValueAtTime(.001, at + duration);
  source.connect(filter).connect(gain).connect(ctx.destination);
  source.start(at); source.onended = () => { source.disconnect(); filter.disconnect(); gain.disconnect(); };
}
function cheer(ctx: AudioContext, at: number, duration: number) {
  // Overlapping, irregular handclaps and airy crowd-like whoops.
  for (let i = 0; i < duration * 23; i++) {
    const offset = i / 23 + Math.random() * .045;
    noise(ctx, at + offset, .065 + Math.random() * .035, .15, 1250 + Math.random() * 2200);
  }
  for (let i = 0; i < Math.ceil(duration * 3); i++) {
    const offset = i * .28 + Math.random() * .1;
    const f = 350 + Math.random() * 200;
    tone(ctx, at + offset, .38, f, f * 1.45, .028, 'triangle');
    tone(ctx, at + offset + .19, .32, f * 1.45, f * .85, .024, 'triangle');
    noise(ctx, at + offset, .45, .045, 900);
  }
}
function horn(ctx: AudioContext, at: number, final: boolean) {
  // Comic descending brass-like slides, not a sampled recording or existing melody.
  const notes = final ? [380, 305, 225] : [350, 245];
  notes.forEach((f, i) => {
    const duration = i === notes.length - 1 ? .55 : .21;
    tone(ctx, at + i * .23, duration, f, f * .63, .13, 'sawtooth', 1050);
    tone(ctx, at + i * .23, duration, f / 2, f * .315, .055, 'triangle');
  });
}
export function playGameSound(ctx: AudioContext | undefined, kind: GameEffect['kind']) {
  if (!ctx || ctx.state !== 'running') return;
  const at = ctx.currentTime + .01;
  if (kind === 'timeout') {
    // Cartoon bomb: sharp transient, falling bass and a short rumble.
    noise(ctx, at, .17, .42, 1800, 'lowpass');
    noise(ctx, at + .025, .85, .42, 250, 'lowpass');
    tone(ctx, at, .7, 125, 32, .29, 'sine');
    tone(ctx, at + .02, .24, 230, 55, .1, 'triangle');
  } else if (kind === 'correct' || kind === 'end') {
    cheer(ctx, at, kind === 'end' ? 3 : 1.5);
    [520, 690, 880].forEach((f,i) => tone(ctx, at + i * .09, .23, f, f, .065));
    if (kind === 'end') [0, .5, 1].forEach(offset => noise(ctx, at + offset, .32, .16, 650));
  } else if (kind === 'incorrect' || kind === 'all-incorrect') {
    horn(ctx, at, kind === 'all-incorrect');
  } else if (kind === 'start' || kind === 'reopened') {
    [420, 610, ...(kind === 'start' ? [820] : [])].forEach((f,i) =>
      tone(ctx, at + i * .12, .23, f, f * 1.04, .1));
  }
}
