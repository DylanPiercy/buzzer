import { canonicalRedirect } from './canonical';

const target = canonicalRedirect(window.location.href);
if (target) {
  window.location.replace(target);
} else {
  // Initialise Firebase and the application only on the intended origin.
  void import('./main');
}
