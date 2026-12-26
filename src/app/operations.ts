import { type AppContext } from './context';

/** Consistent error reporting and busy-state handling for asynchronous actions. */
export function explain(e: unknown): string {
  const s = e instanceof Error ? e.message : String(e);
  if (/permission.denied/i.test(s))
    return 'This action was not permitted. The game may have changed, closed or expired.';
  if (/network|failed to fetch/i.test(s))
    return 'Unable to connect. Check your internet connection or Firebase emulators.';
  return s;
}

export async function perform(context: AppContext, fn: () => Promise<unknown>, success = '') {
  const appState = context.state;
  if (appState.busy || !appState.connected) return;
  const epoch = appState.routeEpoch;
  appState.busy = true;
  appState.error = appState.notice = '';
  context.render();
  try {
    await fn();
    if (epoch === appState.routeEpoch) appState.notice = success;
  } catch (e) {
    if (epoch === appState.routeEpoch) appState.error = explain(e);
  } finally {
    if (epoch === appState.routeEpoch) {
      appState.busy = false;
      context.render();
    }
  }
}
