import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAppState, type AppContext } from '../src/app/context';
import { defaults, initialState, transition, type Game } from '../src/game';
import { settings } from '../src/ui/components/settings';
import { stage } from '../src/ui/components/question';
import { hostGame, hostLobby } from '../src/ui/views/host';
import { displaySoundButton, displayView } from '../src/ui/views/display';
import { playerView } from '../src/ui/views/player';
import { esc, html } from '../src/ui/html';

// Views should be testable without initialising Firebase or opening a browser.
vi.mock('../src/firebase', () => ({ now: () => 1000 }));

function fixture(): { context: AppContext; game: Game } {
  const game: Game = {
    owner: 'host',
    code: '123456',
    createdAt: 0,
    expiresAt: 100000,
    settings: { ...defaults },
    players: {
      a: { name: 'Alice <player>', joinedAt: 0, teamId: 'red' },
      b: { name: 'Bob', joinedAt: 0, teamId: 'blue' },
    },
    teams: { red: { name: 'Red & Co' }, blue: { name: 'Blue' } },
    state: initialState(),
    presence: { a: { device: true }, b: { device: true } },
  };
  const state = createAppState(() => {});
  Object.assign(state, { game, uid: 'host', role: 'host', connected: true, loading: false, id: 'room' });
  vi.stubGlobal('location', { origin: 'https://example.test' });
  state.qrCache.set('https://example.test/join?code=123456', 'data:image/png;base64,fixture');
  const context: AppContext = {
    state,
    root: {} as HTMLDivElement,
    announcement: {} as HTMLElement,
    render: vi.fn(),
    go: vi.fn(),
    replaceRoute: vi.fn(),
  };
  return { context, game };
}

afterEach(() => vi.unstubAllGlobals());

describe('shared view rendering', () => {
  it('escapes user content without escaping composed markup', () => {
    expect(html`<p>${esc('<script>&"\'')}</p>`).toBe('<p>&lt;script&gt;&amp;&quot;&#39;</p>');
  });

  it('renders the host lobby with player membership, join code and settings', () => {
    const { context, game } = fixture();
    const markup = hostLobby(context, game);
    expect(markup).toContain('Alice &lt;player&gt;');
    expect(markup).toContain('Red &amp; Co');
    expect(markup).toContain('123456');
    expect(markup).toContain('data-action="start"');
    expect(markup).toContain('data-form="settings"');
  });

  it('shows the active competitor on the stage but not on other players’ buzzers', () => {
    const { context, game } = fixture();
    game.state = transition(game.state, 'start', game, 1000);
    game.state.buzz = { playerId: 'a', competitorId: 'red', generation: game.state.generation };
    expect(stage(context, game, true)).toContain('Red &amp; Co');
    expect(stage(context, game, true)).toContain('data-action="correct"');
    context.state.uid = 'b';
    context.state.role = 'player';
    const markup = playerView(context, game);
    expect(markup).toContain('LOCKED');
    expect(markup).not.toContain('Alice');
    expect(markup).not.toContain('Red &amp; Co');
  });

  it('hides joining cards once a closed-admission game starts', () => {
    const { context, game } = fixture();
    game.state = transition(game.state, 'start', game, 1000);
    expect(hostGame(context, game)).not.toContain('class="panel invite"');
    expect(displayView(context, game)).not.toContain('class="panel invite"');
    game.settings.midGameJoin = true;
    expect(hostGame(context, game)).toContain('class="panel invite"');
    expect(displayView(context, game)).toContain('class="panel invite"');
  });

  it('uses the actual audio state for the display sound control', () => {
    const { context } = fixture();
    expect(displaySoundButton(context)).toContain('Enable sound');
    expect(displaySoundButton(context)).toContain('aria-pressed="false"');
    vi.spyOn(context.state.displayAudio, 'enabled', 'get').mockReturnValue(true);
    expect(displaySoundButton(context)).toContain('Disable sound');
    expect(displaySoundButton(context)).toContain('aria-pressed="true"');
  });

  it('locks game mode after starting while keeping the timer settings available', () => {
    const { context, game } = fixture();
    expect(settings(context, game)).toMatch(/<select name="mode"\s*>/);
    game.state = transition(game.state, 'start', game, 1000);
    const markup = settings(context, game);
    expect(markup).toMatch(/<select name="mode"\s+disabled>/);
    expect(markup).toContain('name="questionTimerEnabled"');
    expect(markup).toContain('name="questionTimeLimitSeconds"');
  });
});
