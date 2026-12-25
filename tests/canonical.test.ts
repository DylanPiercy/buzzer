import { describe, expect, it } from 'vitest';
import { canonicalRedirect } from '../src/canonical';

describe('canonical-domain redirect', () => {
  it.each(['buzzer-webapp.web.app', 'buzzer-webapp.firebaseapp.com'])(
    'redirects %s to the custom domain over HTTPS',
    (host) => {
      expect(canonicalRedirect(`https://${host}/`)).toBe('https://buzzer.dylanpiercy.co.uk/');
      expect(canonicalRedirect(`http://${host}:8080/`)).toBe('https://buzzer.dylanpiercy.co.uk/');
    },
  );
  it.each([
    '/join?code=123456',
    '/host/abcdef123456',
    '/player/abcdef123456',
    '/display/abcdef123456',
    '/stats/abcdef123456',
    '/pair/abcdef123456',
    '/pair-display',
    '/display-code',
  ])('preserves the route %s', (path) => {
    expect(canonicalRedirect('https://buzzer-webapp.web.app' + path)).toBe('https://buzzer.dylanpiercy.co.uk' + path);
  });
  it('preserves query parameters and fragments', () => {
    expect(canonicalRedirect('https://buzzer-webapp.firebaseapp.com/join?code=123456&name=A%20B#game')).toBe(
      'https://buzzer.dylanpiercy.co.uk/join?code=123456&name=A%20B#game',
    );
  });
  it.each([
    'https://buzzer.dylanpiercy.co.uk/',
    'http://localhost:5173/',
    'http://127.0.0.1:5173/',
    'http://192.168.1.2:5173/',
    'https://buzzer-webapp.web.app.example.com/',
    'https://unrelated.web.app/',
  ])('leaves %s unchanged', (url) => {
    expect(canonicalRedirect(url)).toBeUndefined();
  });
});
