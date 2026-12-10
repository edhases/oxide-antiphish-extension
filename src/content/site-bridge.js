/* Site-origin bridge — the ONLY content script in this extension.
 * Matches (declared per-manifest): the Oxide site origin (+ localhost dev).
 * It never reads page content, never touches the DOM, never runs elsewhere.
 * On load and on storage changes it forwards the existing Oxide SSO token
 * (localStorage "oxide_token" / pb_auth cookie) to the background, so a
 * user who logs in through the extension's SSO button lands back on the
 * site and the extension picks the session up automatically.
 * Logout on the site (token removed) clears the extension copy too. */
(function () {
  'use strict';
  const KEY = 'oxide_token';
  let lastSent = null;

  function readToken() {
    let oxideToken = '';
    try { oxideToken = window.localStorage.getItem(KEY) || ''; } catch { /* sandboxed */ }
    let cookie = '';
    try { cookie = document.cookie || ''; } catch { /* sandboxed */ }
    // Inline copy of the pure parser (content scripts get api.js? No —
    // keep this file dependency-free so it stays tiny on the site origin).
    if (oxideToken && oxideToken.trim()) return oxideToken.trim();
    for (const part of cookie.split(';')) {
      const t = part.trim();
      if (t.startsWith('pb_auth=')) {
        const val = t.slice('pb_auth='.length);
        try { const j = JSON.parse(decodeURIComponent(val)); if (j && j.token) return String(j.token); } catch { /* raw */ }
        try { const j = JSON.parse(val); if (j && j.token) return String(j.token); } catch { /* raw */ }
        if (val && !val.startsWith('{')) return val;
      }
    }
    return '';
  }

  function report() {
    const token = readToken();
    if (token === lastSent) return;
    lastSent = token;
    const api = window.browser || window.chrome;
    if (!api || !api.runtime || !api.runtime.sendMessage) return;
    try {
      const p = api.runtime.sendMessage({ type: 'oxide_auth_token', token });
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch { /* extension reloaded; next navigation retries */ }
  }

  function reportLogout() {
    lastSent = '';
    const api = window.browser || window.chrome;
    if (!api || !api.runtime || !api.runtime.sendMessage) return;
    try {
      const p = api.runtime.sendMessage({ type: 'oxide_auth_token', token: '', logout: true });
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch { /* extension reloaded */ }
  }

  report();
  window.addEventListener('storage', (e) => {
    if (e.key === KEY && !e.newValue) reportLogout();
    else if (!e.key || e.key === KEY) report();
  });
  // The SPA sets oxide_token without a reload (SSO callback): re-check
  // on focus/hashchange, still zero timers and zero DOM observation.
  window.addEventListener('focus', report);
  window.addEventListener('hashchange', report);
})();
