import { unlockDisplayOnInteraction } from './media';
import type { AppContext } from './context';

/** Unlock audio from trusted interactions on browsers that require it. */
export function bindAudioEvents(context: AppContext) {
  const unlock = (event: Event) => unlockDisplayOnInteraction(context, event);
  document.addEventListener('click', unlock, true);
  document.addEventListener('keydown', unlock, true);
}
