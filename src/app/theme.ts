import { type AppContext } from './context';

/** Theme preference and synchronisation with browser chrome. */
export type Theme = 'dark' | 'light';

export const themeKey = 'buzzer-theme';

export function initialTheme(): Theme {
  try {
    return localStorage.getItem(themeKey) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function applyTheme(context: AppContext, next: Theme, persist = false) {
  const appState = context.state;
  appState.theme = next;
  document.documentElement.dataset.theme = next;
  const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (themeColor) themeColor.content = next === 'light' ? '#f7f8fb' : '#0b0d12';
  const toggle = context.root.querySelector<HTMLButtonElement>('[data-action="theme"]');
  if (toggle) {
    const label = next === 'dark' ? 'Light' : 'Dark';
    toggle.textContent = label;
    toggle.setAttribute('aria-label', 'Switch to ' + label.toLowerCase() + ' mode');
    toggle.title = 'Switch to ' + label.toLowerCase() + ' mode';
  }
  if (persist)
    try {
      localStorage.setItem(themeKey, next);
    } catch {
      /* optional preference */
    }
}
