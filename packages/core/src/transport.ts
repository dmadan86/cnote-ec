/**
 * Transport security switches shared by every app. Dependency-free so the proxy bundle can import it.
 *
 * Production builds always mark cookies `Secure` (and use `__Host-` auth cookie names) and send
 * `upgrade-insecure-requests`, except when APP_URL is plain-http loopback: that only happens for the e2e suite,
 * which runs production builds on http://localhost. WebKit (iOS Safari engine) refuses `Secure` cookies and applies
 * the upgrade on http://localhost, where Chromium treats loopback as secure. A real deployment never has an http
 * loopback APP_URL, and an unset or invalid APP_URL keeps the secure behaviour.
 */
type Env = Record<string, string | undefined>;

export function isHttpLoopback(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]");
  } catch {
    return false;
  }
}

/** True when cookies must carry `Secure` (and auth cookies the `__Host-` prefix). */
export function secureCookies(env: Env = process.env): boolean {
  return env.NODE_ENV === "production" && !isHttpLoopback(env.APP_URL);
}
