import type { GameEffect } from './game-effects';

const colours = ['#facc15', '#34d399', '#a78bfa', '#fb7185', '#38bdf8', '#ffffff'];
let layer: HTMLElement | undefined, removal: ReturnType<typeof setTimeout> | undefined;
let animations: Animation[] = [];
export function clearDisplayEffects() {
  if (removal !== undefined) clearTimeout(removal);
  removal = undefined;
  layer?.remove();
  layer = undefined;
  animations.forEach((a) => a.cancel());
  animations = [];
}
function motionAllowed() {
  return !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}
function animate(el: Element | null | undefined, frames: Keyframe[], duration: number) {
  if (el && typeof el.animate === 'function') animations.push(el.animate(frames, { duration, easing: 'ease-out' }));
}
function scoreRows(app: HTMLElement) {
  return Array.from(app.querySelector('.leaderboard')?.querySelectorAll<HTMLElement>('[data-score-id]') ?? []);
}
export function leaderboardPositions(app: HTMLElement): Map<string, number> {
  return new Map(scoreRows(app).map((row) => [row.dataset.scoreId!, row.getBoundingClientRect().top]));
}
function particles(container: HTMLElement, fireworks: boolean) {
  const count = fireworks ? 84 : 48;
  for (let i = 0; i < count; i++) {
    const particle = document.createElement('i');
    const burst = Math.floor(i / (count / 3));
    const angle = Math.random() * Math.PI * 2;
    const distance = 12 + Math.random() * 22;
    particle.className = fireworks ? 'fx-firework' : 'fx-confetti';
    particle.style.setProperty('--colour', colours[i % colours.length]);
    particle.style.setProperty('--rotation', Math.random() * 1200 - 600 + 'deg');
    if (fireworks) {
      particle.style.left = [24, 75, 50][burst] + '%';
      particle.style.top = [28, 34, 20][burst] + '%';
      particle.style.setProperty('--x', Math.cos(angle) * distance + 'vmin');
      particle.style.setProperty('--y', Math.sin(angle) * distance + 'vmin');
      particle.style.animationDelay = burst * 0.46 + Math.random() * 0.1 + 's';
    } else {
      const left = i % 2 === 0;
      particle.style.left = left ? '0%' : '100%';
      particle.style.top = 30 + Math.random() * 25 + '%';
      particle.style.setProperty('--x', (left ? 1 : -1) * (18 + Math.random() * 45) + 'vw');
      particle.style.setProperty('--y', -12 - Math.random() * 45 + 'vh');
      particle.style.animationDelay = Math.random() * 0.25 + 's';
    }
    container.append(particle);
  }
}
export function showDisplayEffect(app: HTMLElement, event: GameEffect, oldRanks = new Map<string, number>()) {
  clearDisplayEffects();
  if (!motionAllowed()) return;
  const stage = app.querySelector('.stage');
  const card =
    'competitorId' in event
      ? Array.from(app.querySelectorAll<HTMLElement>('[data-display-competitor]')).find(
          (el) => el.dataset.displayCompetitor === event.competitorId,
        )
      : undefined;
  const pulse = (el: Element | null | undefined, colour: string) =>
    animate(
      el,
      [
        { boxShadow: '0 0 0 0 transparent' },
        { boxShadow: '0 0 0 5px ' + colour + ', 0 0 26px ' + colour },
        { boxShadow: '0 0 0 0 transparent' },
      ],
      850,
    );
  const grow = [
    { transform: 'scale(.92)', opacity: 0.75 },
    { transform: 'scale(1.05)', opacity: 1 },
    { transform: 'scale(1)', opacity: 1 },
  ];
  const shake = [
    { transform: 'translateX(0)' },
    { transform: 'translateX(-7px)' },
    { transform: 'translateX(7px)' },
    { transform: 'translateX(-4px)' },
    { transform: 'translateX(0)' },
  ];
  let label = '',
    variant =
      event.kind === 'correct' || event.kind === 'end' || event.kind === 'reopened' || event.kind === 'start'
        ? 'positive'
        : 'negative';
  if (event.kind === 'buzz') {
    pulse(card, 'var(--brand)');
    pulse(stage, 'var(--brand)');
    animate(stage?.querySelector('h1'), grow, 450);
    return;
  } else if (event.kind === 'correct') {
    label =
      '✓ Correct!' + (event.points > 0 ? '  +' + event.points + (event.points === 1 ? ' point' : ' points') : '');
    pulse(card, 'var(--success)');
    pulse(stage, 'var(--success)');
    animate(stage?.querySelector('h1'), grow, 650);
    animate(stage?.querySelector('.judgement-result'), grow, 650);
  } else if (event.kind === 'incorrect' || event.kind === 'all-incorrect') {
    label =
      (event.kind === 'all-incorrect' ? '😢 Question unanswered' : '😞 Incorrect') +
      (event.points < 0 ? '  −' + Math.abs(event.points) + (event.points === -1 ? ' point' : ' points') : '');
    animate(stage, shake, 460);
    pulse(card, 'var(--danger)');
    animate(stage?.querySelector('.judgement-result'), grow, 470);
  } else if (event.kind === 'question-timeout') {
    label = 'Question time’s up!';
    pulse(stage, 'var(--danger)');
    pulse(app.querySelector('[data-question-clock]'), 'var(--danger)');
    animate(app.querySelector('[data-question-time]'), grow, 450);
  } else if (event.kind === 'timeout') {
    label = 'Time’s up!';
    pulse(app.querySelector('[data-answer-timer]'), 'var(--danger)');
    animate(app.querySelector('[data-answer-seconds]'), grow, 450);
  } else if (event.kind === 'start') {
    label = 'Quiz started!';
    pulse(stage, 'var(--success)');
    animate(stage?.querySelector('h1'), grow, 650);
  } else if (event.kind === 'reopened') {
    label = event.final ? 'Final competitor' : 'Buzzers open!';
    pulse(stage, 'var(--success)');
    animate(stage?.querySelector('h1'), grow, 500);
  } else if (event.kind === 'end') {
    label = '🏆 Game complete!';
    animate(app.querySelector('.results-hero h1'), grow, 1000);
  }
  if ('points' in event) {
    for (const row of scoreRows(app)) {
      const previous = oldRanks.get(row.dataset.scoreId!);
      if (previous !== undefined) {
        const delta = previous - row.getBoundingClientRect().top;
        if (delta) animate(row, [{ transform: 'translateY(' + delta + 'px)' }, { transform: 'translateY(0)' }], 550);
      }
      if (row.dataset.scoreId === event.competitorId && event.points !== 0)
        animate(row.querySelector('.score'), grow, 600);
    }
  }
  layer = document.createElement('div');
  layer.className = 'display-fx-layer';
  layer.setAttribute('aria-hidden', 'true');
  if (event.kind === 'correct' || event.kind === 'end') particles(layer, event.kind === 'end');
  const banner = document.createElement('div');
  banner.className = 'fx-banner ' + variant;
  banner.textContent = label;
  layer.append(banner);
  document.body.append(layer);
  removal = setTimeout(clearDisplayEffects, event.kind === 'end' ? 3500 : 1800);
}
