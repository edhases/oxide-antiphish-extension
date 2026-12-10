/* Oxide Antiphish extension — shared core.
 * Classic script (no bundler): loaded by popup, options, background and
 * content bridge. Also requireable from Node for unit tests.
 * Deliberately tiny: no timers, no polling, no page injection outside the
 * Oxide site origin (token capture only). See README "Privacy / footprint".
 */
(function (global) {
  'use strict';

  const DEFAULT_API_BASE = 'https://antiphish.oxideteam.pp.ua';
  const SSO_PORTAL_URL = 'https://auth.oxideteam.pp.ua';
  const SSO_CLIENT_ID = 'oxide-antiphish';
  const THREAT_SOURCES = ['urlhaus', 'openphish', 'phishtank', 'ukraine'];
  const STORAGE_KEYS = { settings: 'oxide_settings_v1', token: 'oxide_token', pending: 'oxide_pending_check_v1' };

  const extApi = global.browser || global.chrome || null;
  const hasExtApi = !!extApi && !!extApi.storage && !!extApi.storage.local;

  function storageGet(keys) {
    if (!hasExtApi) {
      const out = {};
      try {
        const list = Array.isArray(keys) ? keys : [keys];
        for (const k of list) {
          const raw = global.localStorage && global.localStorage.getItem('oxide_ext_' + k);
          if (raw != null) { try { out[k] = JSON.parse(raw); } catch { out[k] = raw; } }
        }
      } catch { /* private mode */ }
      return Promise.resolve(out);
    }
    return new Promise((resolve) => {
      try {
        const p = extApi.storage.local.get(keys, (res) => resolve(res || {}));
        if (p && typeof p.then === 'function') p.then(resolve, () => resolve({}));
      } catch { resolve({}); }
    });
  }

  function storageSet(obj) {
    if (!hasExtApi) {
      try { for (const [k, v] of Object.entries(obj)) global.localStorage.setItem('oxide_ext_' + k, JSON.stringify(v)); } catch { /* ignore */ }
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      try {
        const p = extApi.storage.local.set(obj, () => resolve());
        if (p && typeof p.then === 'function') p.then(() => resolve(), () => resolve());
      } catch { resolve(); }
    });
  }

  function storageRemove(keys) {
    if (!hasExtApi) {
      try { for (const k of [].concat(keys)) global.localStorage.removeItem('oxide_ext_' + k); } catch { /* ignore */ }
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      try {
        const p = extApi.storage.local.remove(keys, () => resolve());
        if (p && typeof p.then === 'function') p.then(() => resolve(), () => resolve());
      } catch { resolve(); }
    });
  }

  function normalizeBase(url) {
    let u = String(url || '').trim().replace(/\/+$/, '');
    if (!u) return DEFAULT_API_BASE;
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    return u;
  }

  function originOf(url) {
    try { return new URL(url).origin; } catch { return DEFAULT_API_BASE; }
  }

  function randomState() {
    const c = global.crypto;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    if (c && c.getRandomValues) {
      const a = new Uint8Array(16); c.getRandomValues(a);
      return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
    }
    return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2);
  }

  /* Same SSO contract as the website (oxide-web/src/auth.rs):
   * portal ?client_id=oxide-antiphish&redirect_uri=<site origin>/&state=...
   * After login the site stores the PocketBase JWT in localStorage
   * "oxide_token"; the extension content bridge (site origin only)
   * forwards it to extension storage. No password ever touches the extension. */
  function buildSsoUrl(apiBase) {
    const redirect = originOf(normalizeBase(apiBase)) + '/';
    const q = new URLSearchParams({ client_id: SSO_CLIENT_ID, redirect_uri: redirect, state: randomState() });
    return SSO_PORTAL_URL + '/?' + q.toString();
  }

  function decodeJwtPayload(token) {
    if (!token || typeof token !== 'string') return null;
    const part = token.split('.')[1];
    if (!part) return null;
    try {
      const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
      const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
      let json;
      if (typeof atob === 'function') {
        const bin = atob(padded);
        const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
        json = new TextDecoder().decode(bytes);
      } else {
        json = Buffer.from(padded, 'base64').toString('utf8');
      }
      return JSON.parse(json);
    } catch { return null; }
  }

  function tokenInfo(token) {
    const claims = decodeJwtPayload(token);
    if (!claims) return { valid: false, email: '', expiresAt: null, expired: false };
    const exp = typeof claims.exp === 'number' ? claims.exp * 1000 : null;
    return {
      valid: true,
      email: String(claims.email || ''),
      userId: String(claims.id || claims.sub || ''),
      expiresAt: exp,
      expired: exp ? Date.now() > exp : false,
    };
  }

  async function getSettings() {
    const data = await storageGet([STORAGE_KEYS.settings, STORAGE_KEYS.token]);
    const s = data[STORAGE_KEYS.settings] || {};
    return {
      // Single production endpoint by design (no user-editable server URL).
      // Developers: change DEFAULT_API_BASE above for a local build.
      apiBase: DEFAULT_API_BASE,
      menus: s.menus !== false,
      badge: s.badge !== false,
      token: String(data[STORAGE_KEYS.token] || s.token || ''),
    };
  }

  async function saveSettings(patch) {
    const cur = await getSettings();
    const next = { menus: patch.menus ?? cur.menus, badge: patch.badge ?? cur.badge };
    await storageSet({ [STORAGE_KEYS.settings]: next });
    if (patch.token !== undefined) {
      if (patch.token) await storageSet({ [STORAGE_KEYS.token]: String(patch.token) });
      else await storageRemove(STORAGE_KEYS.token);
    }
    return getSettings();
  }

  function authHeaders(settings) {
    // SSO Bearer only — the extension intentionally has no API-key path.
    const h = { 'Content-Type': 'application/json' };
    if (settings.token) h.Authorization = 'Bearer ' + settings.token;
    return h;
  }

  async function requestJson(path, body, settings, timeoutMs) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs || 30000) : null;
    try {
      const res = await fetch(settings.apiBase + path, {
        method: 'POST', headers: authHeaders(settings),
        body: JSON.stringify(body), signal: ctrl ? ctrl.signal : undefined,
      });
      let data = null;
      try { data = await res.json(); } catch { data = null; }
      if (!res.ok) {
        const msg = (data && (data.error || data.message)) || ('HTTP ' + res.status);
        const err = new Error(msg); err.status = res.status; err.code = data && data.code; err.data = data;
        throw err;
      }
      return data;
    } finally { if (timer) clearTimeout(timer); }
  }

  function analyzePayload(inputText, imageBase64) {
    const p = { useRules: true, enabledThreatSources: THREAT_SOURCES.slice() };
    if (inputText && String(inputText).trim()) p.inputText = String(inputText).trim().slice(0, 10000);
    if (imageBase64) p.imageBase64 = imageBase64;
    return p;
  }

  async function analyze(inputText, opts) {
    opts = opts || {};
    const settings = opts.settings || await getSettings();
    const path = settings.token ? '/api/user/analyze' : '/api/analyze';
    return requestJson(path, analyzePayload(inputText, opts.imageBase64), settings, opts.timeoutMs);
  }

  async function siteScan(url, opts) {
    opts = opts || {};
    const settings = opts.settings || await getSettings();
    return requestJson('/api/site-scan', { url: String(url || '').trim() }, settings, opts.timeoutMs || 60000);
  }

  async function getSubscription(opts) {
    opts = opts || {};
    const settings = opts.settings || await getSettings();
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), opts.timeoutMs || 15000) : null;
    try {
      const res = await fetch(settings.apiBase + '/api/user/subscription', {
        method: 'GET', headers: authHeaders(settings), signal: ctrl ? ctrl.signal : undefined,
      });
      let data = null;
      try { data = await res.json(); } catch { data = null; }
      if (!res.ok) {
        const err = new Error((data && (data.error || data.message)) || ('HTTP ' + res.status));
        err.status = res.status; err.code = data && data.code; err.data = data;
        throw err;
      }
      return data;
    } finally { if (timer) clearTimeout(timer); }
  }

  async function feedback(analysisId, actualRisk, opts) {
    opts = opts || {};
    const settings = opts.settings || await getSettings();
    const path = settings.token ? '/api/user/feedback' : '/api/feedback';
    return requestJson(path, { analysisId, actualRisk }, settings, opts.timeoutMs);
  }

  function riskMeta(risk) {
    // Binary verdict product-wide: threat present or absent.
    // A legacy "medium" from the API collapses to threat-present.
    const r = String(risk || '').toLowerCase();
    if (r === 'high' || r === 'medium') return { risk: 'high', badgeText: '!', badgeColor: '#da3633', barColor: '#da3633' };
    if (r === 'low') return { risk: 'low', badgeText: 'OK', badgeColor: '#2da44e', barColor: '#2da44e' };
    // Unknown/missing verdict must never render as "safe" (fail-neutral).
    return { risk: 'unknown', badgeText: '?', badgeColor: '#6e7681', barColor: '#6e7681' };
  }

  /* Server reasoning is built from rule details with "[rule_name] detail"
   * tags joined by " | " (oxide-rules). When rule matches are shown
   * separately the reasoning would duplicate them verbatim — hide it.
   * Otherwise strip the tags and join into plain sentences. */
  function cleanReasoning(text, hasRules) {
    if (hasRules) return '';
    const t = String(text || '').trim();
    if (!t) return '';
    const parts = t.split(' | ').map((p) => p.replace(/^\[[^\]]+\]\s*/, '').trim()).filter(Boolean);
    const joined = parts.join('. ');
    return joined ? joined.replace(/\.\./g, '.') : '';
  }

  function normalizeResult(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const rawConf = raw.confidence;
    const conf = typeof rawConf === 'number' ? (rawConf > 1 ? rawConf / 100 : rawConf) : null;
    return {
      analysisId: raw.analysisId || raw.analysis_id || '',
      overallRisk: String(raw.overallRisk || raw.overall_risk || '').toLowerCase(),
      confidence: conf,
      analyzedText: raw.analyzedText || raw.analyzed_text || '',
      type: raw.type || '',
      reasoning: raw.reasoning || '',
      cached: !!raw.cached,
      source: raw.source || '',
      mlRisk: raw.mlRisk || raw.ml_risk || null,
      mlConfidence: typeof (raw.mlConfidence ?? raw.ml_confidence) === 'number' ? (raw.mlConfidence ?? raw.ml_confidence) : null,
      ruleMatches: Array.isArray(raw.ruleMatches || raw.rule_matches) ? (raw.ruleMatches || raw.rule_matches) : [],
      threatMatches: (Array.isArray(raw.threatMatches || raw.threat_matches) ? (raw.threatMatches || raw.threat_matches) : [])
        .map((t) => (t && typeof t === 'object' ? String(t.name || t.source || t.url || t.title || '') : String(t == null ? '' : t)))
        .filter(Boolean),
    };
  }

  /* Parse a PocketBase pb_auth cookie / oxide_token pair found on the site.
   * Returns token string or '' — pure function, unit-tested. */
  function extractTokenFromSiteView(view) {
    if (!view) return '';
    if (view.oxideToken && String(view.oxideToken).trim()) return String(view.oxideToken).trim();
    const cookie = String(view.cookie || '');
    for (const part of cookie.split(';')) {
      const t = part.trim();
      if (t.startsWith('pb_auth=')) {
        const val = t.slice('pb_auth='.length);
        try {
          const j = JSON.parse(decodeURIComponent(val));
          if (j && j.token) return String(j.token);
        } catch { /* fall through */ }
        try {
          const j = JSON.parse(val);
          if (j && j.token) return String(j.token);
        } catch { /* raw token value */ }
        if (val && !val.startsWith('{')) return val;
      }
    }
    return '';
  }

  const api = {
    DEFAULT_API_BASE, SSO_PORTAL_URL, SSO_CLIENT_ID, THREAT_SOURCES, STORAGE_KEYS,
    hasExtApi, extApi, storageGet, storageSet, storageRemove,
    normalizeBase, originOf, randomState, buildSsoUrl, decodeJwtPayload, tokenInfo,
    getSettings, saveSettings, authHeaders, analyzePayload, analyze, siteScan, feedback, getSubscription,
    riskMeta, normalizeResult, cleanReasoning, extractTokenFromSiteView,
  };

  global.OxideApi = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
