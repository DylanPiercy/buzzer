import './style.css';
import { type AppContext, createAppState } from './app/context';
import { applyTheme } from './app/theme';
import { isDisplayFlow } from './app/media';
import { go, replaceRoute, loadRoute } from './app/navigation';
import { bindVisibilityEvents } from './app/visibility-events';
import { bindFormEvents } from './app/forms';
import { bindAudioEvents } from './app/audio-events';
import { bindClickEvents } from './app/clicks';
import { bindSessionEvents } from './app/session-events';
import { startTimers } from './app/intervals';
import { render } from './ui/render';

// Initialise the shared application context and accessibility live region.
const root = document.querySelector<HTMLDivElement>('#app')!;
const announcement = document.createElement('div');
announcement.className = 'sr-only';
announcement.setAttribute('role', 'status');
announcement.setAttribute('aria-live', 'polite');
announcement.setAttribute('aria-atomic', 'true');
document.body.append(announcement);

const context: AppContext = {
  root,
  announcement,
  state: createAppState(() => {
    if (isDisplayFlow(context)) context.render();
  }),
  render: () => render(context),
  go: (path) => go(context, path),
  replaceRoute: (path) => replaceRoute(context, path),
};

// Register long-lived browser listeners once, then load the current route.
applyTheme(context, context.state.theme);
bindVisibilityEvents(context);
bindFormEvents(context);
bindAudioEvents(context);
bindClickEvents(context);
bindSessionEvents(context);
startTimers(context);
void loadRoute(context);
