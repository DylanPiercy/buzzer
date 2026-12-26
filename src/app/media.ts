import { clearDisplayEffects } from '../display-effects';
import { type AppContext } from './context';

/** Display audio, sound cues and wake-lock management. */
export function resetEffects(context: AppContext) {
  const appState = context.state;
  appState.effectsBaseline = undefined;
  appState.countdownCues.reset();
  appState.questionCountdownCues.reset();
  appState.shownExpiredQuestion = '';
  clearDisplayEffects();
}

export function requestDisplaySound(context: AppContext, explicit = false) {
  const appState = context.state;
  if (!isDisplayFlow(context) || !appState.displayWantsSound || appState.displayAudio.enabled) return;
  const epoch = appState.routeEpoch,
    request = ++appState.displaySoundRequest;
  // Invoke resume synchronously, before the first await, to retain any user activation.
  void appState.displayAudio.enable().then((enabled) => {
    if (
      epoch !== appState.routeEpoch ||
      request !== appState.displaySoundRequest ||
      !isDisplayFlow(context) ||
      !appState.displayWantsSound
    )
      return;
    if (explicit)
      appState.notice = enabled ? 'Sound enabled on this display.' : 'Sound could not be enabled on this display.';
    context.render();
  });
}

export const activeAudio = (context: AppContext) =>
  context.state.role === 'display' ? context.state.displayAudio.context : context.state.audioContext;

export const isDisplayFlow = (context: AppContext) =>
  context.state.role === 'display' || context.state.role === 'display-pair' || context.state.role === 'display-entry';

export function playBuzz(context: AppContext) {
  const ctx = activeAudio(context);
  if (!ctx || ctx.state !== 'running') return;
  const t = ctx.currentTime;
  const body = ctx.createOscillator(),
    accent = ctx.createOscillator();
  const bodyLevel = ctx.createGain(),
    accentLevel = ctx.createGain();
  const filter = ctx.createBiquadFilter(),
    envelope = ctx.createGain();

  // A punchy two-part arcade buzzer: raspy low tone plus a bright, playful chirp.
  body.type = 'sawtooth';
  body.frequency.setValueAtTime(310, t);
  body.frequency.exponentialRampToValueAtTime(215, t + 0.09);
  body.frequency.setValueAtTime(365, t + 0.105);
  body.frequency.exponentialRampToValueAtTime(155, t + 0.32);
  bodyLevel.gain.value = 0.32;

  accent.type = 'square';
  accent.frequency.setValueAtTime(590, t);
  accent.frequency.exponentialRampToValueAtTime(430, t + 0.09);
  accent.frequency.setValueAtTime(810, t + 0.105);
  accent.frequency.exponentialRampToValueAtTime(390, t + 0.32);
  accentLevel.gain.value = 0.13;

  // Tame the harshest harmonics, with a snappy attack and a smooth tail.
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(2100, t);
  filter.frequency.exponentialRampToValueAtTime(1150, t + 0.34);
  filter.Q.value = 0.7;
  envelope.gain.setValueAtTime(0.001, t);
  envelope.gain.linearRampToValueAtTime(0.76, t + 0.006);
  envelope.gain.exponentialRampToValueAtTime(0.008, t + 0.095);
  envelope.gain.setValueAtTime(0.008, t + 0.105);
  envelope.gain.linearRampToValueAtTime(0.88, t + 0.112);
  envelope.gain.exponentialRampToValueAtTime(0.001, t + 0.34);

  body.connect(bodyLevel).connect(filter);
  accent.connect(accentLevel).connect(filter);
  filter.connect(envelope).connect(ctx.destination);
  body.start(t);
  accent.start(t);
  body.stop(t + 0.35);
  accent.stop(t + 0.35);
  body.onended = () => {
    body.disconnect();
    accent.disconnect();
    bodyLevel.disconnect();
    accentLevel.disconnect();
    filter.disconnect();
    envelope.disconnect();
  };
}

export function enableAudio(context: AppContext) {
  const appState = context.state;
  if (isDisplayFlow(context)) return; // Displays use their own AudioContext.
  try {
    appState.audioContext ??= new AudioContext();
    void appState.audioContext.resume().catch(() => {});
  } catch {
    /* optional audio */
  }
}

export function wantsWake(context: AppContext): boolean {
  const appState = context.state;
  return (
    !!appState.game &&
    appState.game.state.phase !== 'ended' &&
    (appState.role === 'display' || (appState.role === 'player' && !!appState.game.players?.[appState.uid]))
  );
}

export async function wakeScreen(context: AppContext) {
  const appState = context.state;
  if (appState.wake && !wantsWake(context)) {
    const previous = appState.wake;
    appState.wake = undefined;
    await previous.release().catch(() => {});
  }
  if (
    !('wakeLock' in navigator) ||
    document.visibilityState !== 'visible' ||
    !wantsWake(context) ||
    appState.wakePending ||
    (appState.wake && !appState.wake.released)
  )
    return;
  appState.wakePending = true;
  try {
    const requested = await navigator.wakeLock.request('screen');
    if (wantsWake(context)) appState.wake = requested;
    else await requested.release();
  } catch {
    /* optional, requires HTTPS or localhost */
  } finally {
    appState.wakePending = false;
  }
}

export function unlockDisplayOnInteraction(context: AppContext, event: Event) {
  const appState = context.state;
  if (!event.isTrusted || !isDisplayFlow(context) || !appState.displayWantsSound || appState.displayAudio.enabled)
    return;
  if (event.target instanceof Element && event.target.closest('[data-action="sound"]')) return;
  requestDisplaySound(context);
}

// Repaint only the countdown, so a ticking clock never steals focus or rebuilds buttons.
export function playCountdownCue(context: AppContext, remaining: number) {
  const ctx = activeAudio(context);
  if (!ctx || ctx.state !== 'running') return;
  const t = ctx.currentTime;
  const oscillator = ctx.createOscillator(),
    gain = ctx.createGain();
  const urgency = Math.max(0, 1 - remaining / 3000);
  const length = 0.07 + urgency * 0.025;
  oscillator.type = 'triangle';
  oscillator.frequency.setValueAtTime(570 + urgency * 530, t);
  oscillator.frequency.exponentialRampToValueAtTime(450 + urgency * 430, t + length);
  gain.gain.setValueAtTime(0.001, t);
  gain.gain.linearRampToValueAtTime(0.065 + urgency * 0.075, t + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.001, t + length);
  oscillator.connect(gain).connect(ctx.destination);
  oscillator.start(t);
  oscillator.stop(t + length + 0.005);
  oscillator.onended = () => {
    oscillator.disconnect();
    gain.disconnect();
  };
}
