import { wakeScreen } from './media';
import { type AppContext } from './context';

/** Reacquire the wake lock when the browser becomes visible. */
export function bindVisibilityEvents(context: AppContext) {
  document.addEventListener('visibilitychange', () => {
    void wakeScreen(context);
  });
}
