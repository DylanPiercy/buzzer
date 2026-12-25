const canonicalHost = 'buzzer.dylanpiercy.co.uk';
const redirectHosts = new Set([
  'buzzer-webapp.web.app',
  'buzzer-webapp.firebaseapp.com'
]);

/** Redirect only the known Firebase Hosting aliases, preserving the entire route. */
export function canonicalRedirect(href: string): string | undefined {
  const target = new URL(href);
  if (!redirectHosts.has(target.hostname.toLowerCase())) return undefined;
  target.protocol = 'https:';
  target.hostname = canonicalHost;
  target.port = '';
  return target.href;
}
