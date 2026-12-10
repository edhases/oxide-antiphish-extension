/* Popup: check text/URL/screenshot, deep scan, feedback, SSO entry point.
 * Opened as action popup (364px) or as a full tab by the background
 * context-menu flow (body.tab-mode via ?tab=1). No network on open:
 * only the "current tab" URL is read locally when user asks for it. */
(function () {
  'use strict';
  const A = window.OxideApi;
  const $ = (id) => document.getElementById(id);
  const els = {
    input: $('input'), count: $('char-count'), error: $('error'), hint: $('hint'),
    result: $('result'), badge: $('risk-badge'), conf: $('confidence'), type: $('result-type'),
    bar: $('bar-fill'), reasoning: $('reasoning'), threatsWrap: $('threats-wrap'), threats: $('threats'),
    rules: $('rules'), rulesClean: $('rules-clean'), ml: $('ml-line'),
    authState: $('auth-state'), userLine: $('user-line'), fbStatus: $('fb-status'),
    btnCheck: $('btn-check'), btnScan: $('btn-scan'), btnShot: $('btn-shot'),
  };
  let lastResult = null;
  let settings = null;

  const i18n = (key, fallback) => {
    try {
      if (window.chrome && chrome.i18n && chrome.i18n.getMessage) {
        const m = chrome.i18n.getMessage(key);
        if (m) return m;
      }
    } catch { /* plain-page fallback */ }
    return fallback || key;
  };
  function applyI18n() {
    document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = i18n(el.dataset.i18n, el.textContent); });
    document.querySelectorAll('[data-i18n-ph]').forEach((el) => { el.placeholder = i18n(el.dataset.i18nPh, el.placeholder); });
    let uiLang = 'uk';
    try { if (window.chrome && chrome.i18n && typeof chrome.i18n.getUILanguage === 'function') uiLang = chrome.i18n.getUILanguage(); } catch { /* ignore */ }
    document.documentElement.lang = String(uiLang).slice(0, 2);
  }

  function showError(msg) {
    els.error.hidden = !msg;
    els.error.textContent = msg || '';
  }
  function setBusy(busy) {
    [els.btnCheck, els.btnScan, els.btnShot].forEach((b) => { b.disabled = busy; });
    els.input.disabled = busy;
    const cur = $('btn-current'); if (cur) cur.disabled = busy;
    const login = $('btn-login'); if (login) login.disabled = busy;
    if (busy) { els.btnCheck.dataset.label = els.btnCheck.textContent; els.btnCheck.textContent = i18n('checking', 'Перевіряємо…'); }
    else if (els.btnCheck.dataset.label) { els.btnCheck.textContent = els.btnCheck.dataset.label; }
  }
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function renderAuth() {
    const info = A.tokenInfo(settings && settings.token);
    const signedIn = info.valid && !info.expired;
    const expired = info.valid && info.expired;
    // Header pill: short status only (identity lives in the footer profile card).
    if (signedIn) {
      els.authState.textContent = i18n('signedIn', 'Увійшли');
      els.authState.className = 'Label Label--success';
    } else if (expired) {
      els.authState.textContent = i18n('sessionExpiredShort', 'Сесія прострочена');
      els.authState.className = 'Label Label--warning';
    } else {
      els.authState.textContent = i18n('guest', 'Гість');
      els.authState.className = 'Label Label--secondary';
    }
    const card = $('profile-card');
    const spacer = $('foot-spacer');
    if (spacer) spacer.hidden = signedIn || expired;
    if (card) {
      card.hidden = !(signedIn || expired);
      $('avatar').textContent = (info.email.charAt(0) || 'U').toUpperCase();
      $('user-email').textContent = info.email || i18n('accountSso', 'Oxide SSO');
      $('user-status').textContent = signedIn
        ? i18n('signedInViaSso', 'Увійшли через Oxide SSO')
        : i18n('sessionExpired', 'SSO-сесія прострочена — увійдіть ще раз.');
    }
    $('btn-login').hidden = signedIn;
  }

  async function doLogout() {
    await A.saveSettings({ token: '' });
    settings = await A.getSettings();
    renderAuth();
    showHint(i18n('loggedOut', 'Сесію плагіна очищено (на сайті ви лишаєтесь увійденими).'));
  }

  function setBadge(result) {
    if (!settings || !settings.badge) return;
    const api = A.extApi;
    if (!api || !api.action && !api.browserAction) return;
    const action = api.action || api.browserAction;
    try {
      const meta = A.riskMeta(result.overallRisk);
      if (action.setBadgeText) action.setBadgeText({ text: meta.badgeText });
      if (action.setBadgeBackgroundColor) action.setBadgeBackgroundColor({ color: meta.badgeColor });
    } catch { /* badge is cosmetic */ }
  }

  function renderResult(raw) {
    const res = typeof raw === 'object' && raw && raw.overallRisk !== undefined ? A.normalizeResult(raw) : A.normalizeResult(raw);
    if (!res) return;
    lastResult = res;
    const meta = A.riskMeta(res.overallRisk);
    els.badge.textContent = i18n('risk_' + meta.risk, meta.risk === 'unknown' ? 'Не вдалося визначити' : meta.risk);
    els.badge.className = 'Label ' + (meta.risk === 'high' ? 'Label--danger' : meta.risk === 'low' ? 'Label--success' : 'Label--secondary');
    els.conf.textContent = res.confidence != null
      ? i18n('confidence', 'Впевненість') + ': ' + (res.confidence * 100).toFixed(1) + '%'
      : '';
    const typeKey = { url: 'typeUrl', text: 'typeText', message: 'typeText', image: 'typeImage' }[String(res.type || '').toLowerCase()];
    els.type.textContent = typeKey ? i18n(typeKey, res.type) : (res.type || '');
    els.type.hidden = !res.type;
    const pct = res.confidence != null ? Math.round(Math.min(1, Math.max(0, res.confidence)) * 100) : 0;
    els.bar.style.width = pct + '%';
    els.bar.style.background = meta.barColor;
    const barBox = els.bar.parentElement;
    if (barBox) { barBox.setAttribute('aria-valuenow', String(pct)); barBox.setAttribute('aria-label', i18n('confidence', 'Впевненість') + ': ' + pct + '%'); }
    const reasoning = A.cleanReasoning(res.reasoning, res.ruleMatches.length > 0);
    els.reasoning.textContent = reasoning;
    els.reasoning.hidden = !reasoning;
    els.threatsWrap.hidden = res.threatMatches.length === 0;
    els.threats.replaceChildren(...res.threatMatches.map((t) => el('li', null, String(t))));
    const sevKey = { high: 'sevHigh', medium: 'sevMedium', low: 'sevLow' };
    els.rules.replaceChildren(...res.ruleMatches.map((m) => {
      const li = el('li');
      const name = typeof m === 'object' ? (m.name || '') : String(m);
      const sevRaw = typeof m === 'object' && m.severity ? String(m.severity).toLowerCase() : '';
      const sev = sevRaw ? ' (' + i18n(sevKey[sevRaw] || '', sevRaw) + ')' : '';
      const det = typeof m === 'object' && m.detail ? ': ' + m.detail : '';
      li.appendChild(el('strong', null, name));
      li.appendChild(document.createTextNode(sev + det));
      return li;
    }));
    const rulesWrap = $('rules-wrap');
    if (rulesWrap) rulesWrap.hidden = res.ruleMatches.length === 0;
    els.rulesClean.hidden = res.ruleMatches.length !== 0;
    els.rulesClean.textContent = i18n('rulesClean', 'Порушень правил не знайдено');
    const showMl = !!(res.mlRisk && res.mlConfidence != null);
    els.ml.hidden = !showMl;
    els.ml.textContent = showMl
      ? i18n('mlClassifier', 'Нейронний класифікатор ModernBERT') + ': ' + res.mlRisk + ' (' + i18n('confidence', 'Впевненість') + ': ' + (res.mlConfidence * 100).toFixed(1) + '%)'
      : '';
    els.fbStatus.hidden = true;
    const fbRow = $('fb-row');
    if (fbRow) fbRow.hidden = !res.analysisId;
    $('fb-safe').disabled = $('fb-threat').disabled = !res.analysisId;
    els.result.hidden = false;
    setBadge(res);
  }

  async function runCheck(kind) {
    showError('');
    els.hint.hidden = true;
    const text = els.input.value.trim();
    setBusy(true);
    try {
      let data;
      if (kind === 'scan') {
        if (!/^https?:\/\//i.test(text)) throw new Error(i18n('needUrl', 'Для глибокого скану потрібен URL'));
        data = await A.siteScan(text, { settings });
        renderScan(data);
      } else if (kind === 'shot') {
        const dataUrl = await captureTab();
        if (!dataUrl) throw new Error(i18n('screenshotUnavailable', 'Не вдалося зробити скріншот цієї сторінки'));
        const b64 = dataUrl.includes(',') ? dataUrl.split(',', 2)[1] : dataUrl;
        data = await A.analyze('', { settings, imageBase64: b64 });
        renderResult(data);
      } else {
        if (!text) throw new Error(i18n('emptyInput', 'Введіть текст або посилання'));
        data = await A.analyze(text, { settings });
        renderResult(data);
      }
    } catch (e) {
      // Keep the previous verdict visible — a transient error must not erase it.
      showError(friendlyError(e));
    } finally { setBusy(false); }
  }

  function renderScan(data) {
    const res = A.normalizeResult({
      overallRisk: data.overallRisk, confidence: data.confidence, type: 'site-scan',
      threatMatches: data.threatMatches || [],
      reasoning: scanReasoning(data),
      ruleMatches: (data.scanResult && Array.isArray(data.scanResult.signals))
        ? data.scanResult.signals.map((s) => ({ name: String((s && (s.name || s.title)) || s), severity: '', detail: String((s && (s.detail || s.description)) || '') }))
        : [],
      mlRisk: data.pageRisk || data.urlRisk, cached: false,
    });
    renderResult(res);
  }
  function scanReasoning(d) {
    const parts = [];
    const sr = d.scanResult || {};
    if (sr.sslValid === true) parts.push('SSL ✓' + (sr.issuer ? ' (' + sr.issuer + ')' : ''));
    else if (sr.sslValid === false) parts.push('SSL ✗');
    if (d.pageRisk) parts.push('pageRisk: ' + d.pageRisk);
    if (d.urlRisk) parts.push('urlRisk: ' + d.urlRisk);
    return parts.join(' · ');
  }

  function friendlyError(e) {
    if (e && e.code === 'UPGRADE_REQUIRED') return i18n('upgradeRequired', 'Глибокий скан доступний на тарифах Start і Pro.');
    if (e && e.status === 401) return i18n('unauthorized', 'Сесія недійсна. Увійдіть через SSO ще раз.');
    if (e && e.name === 'AbortError') return i18n('timeout', 'Сервер не відповів вчасно. Спробуйте ще раз.');
    if (e && e.message === 'Failed to fetch') return i18n('networkError', 'Немає зв’язку із сервером Oxide. Перевірте мережу.');
    return (e && e.message) || String(e);
  }

  function captureTab() {
    const api = A.extApi;
    if (!api || !api.tabs || !api.tabs.captureVisibleTab) return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        const p = api.tabs.captureVisibleTab({ format: 'jpeg', quality: 80 }, (url) => resolve(url || null));
        if (p && typeof p.then === 'function') p.then(resolve, () => resolve(null));
      } catch { resolve(null); }
    });
  }

  async function fillCurrentTab() {
    const api = A.extApi;
    if (!api || !api.tabs || !api.tabs.query) return;
    try {
      const tabs = await new Promise((res) => {
        const p = api.tabs.query({ active: true, currentWindow: true }, (t) => res(t || []));
        if (p && typeof p.then === 'function') p.then(res, () => res([]));
      });
      const url = tabs && tabs[0] && tabs[0].url;
      if (url && /^https?:\/\//i.test(url)) { els.input.value = url; updateCount(); }
    } catch { /* restricted page */ }
  }

  function updateCount() { els.count.textContent = els.input.value.length + ' / 10000 ' + i18n('chars', 'символів'); }

  async function openSso() {
    const info = A.tokenInfo(settings.token);
    if (info.valid && info.expired) {
      // Expired session: clear and go straight to SSO in the same click.
      await A.saveSettings({ token: '' });
      settings = await A.getSettings();
      renderAuth();
    }
    const url = A.buildSsoUrl(settings.apiBase);
    const api = A.extApi;
    if (api && api.tabs && api.tabs.create) {
      api.tabs.create({ url });
      showHint(i18n('ssoHint', 'Увійдіть у SSO — токен сам підхопиться у плагін, цю вкладку можна закрити.'));
    } else {
      window.open(url, '_blank');
    }
  }

  function showHint(msg) { els.hint.hidden = false; els.hint.textContent = msg; }

  async function doFeedback(risk) {
    if (!lastResult || !lastResult.analysisId) return;
    try {
      await A.feedback(lastResult.analysisId, risk, { settings });
      els.fbStatus.hidden = false;
      els.fbStatus.textContent = i18n('feedbackThanks', 'Дякуємо! Відгук надіслано.');
      $('fb-safe').disabled = $('fb-threat').disabled = true;
    } catch (e) { showError(friendlyError(e)); }
  }

  async function init() {
    applyI18n();
    settings = await A.getSettings();
    renderAuth();
    updateCount();
    els.input.addEventListener('input', updateCount);
    els.btnCheck.addEventListener('click', () => runCheck('analyze'));
    els.btnScan.addEventListener('click', () => runCheck('scan'));
    els.btnShot.addEventListener('click', () => runCheck('shot'));
    $('btn-current').addEventListener('click', fillCurrentTab);
    $('btn-login').addEventListener('click', openSso);
    const btnLogout = $('btn-logout');
    if (btnLogout) btnLogout.addEventListener('click', doLogout);
    els.input.addEventListener('keydown', (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') runCheck('analyze');
    });
    $('fb-safe').addEventListener('click', () => doFeedback('low'));
    $('fb-threat').addEventListener('click', () => doFeedback('high'));
    $('btn-open-site').addEventListener('click', () => {
      const url = settings.apiBase + '/';
      if (A.extApi && A.extApi.tabs) A.extApi.tabs.create({ url }); else window.open(url, '_blank');
    });
    $('btn-options').addEventListener('click', () => {
      const api = A.extApi;
      if (api && api.runtime && api.runtime.openOptionsPage) api.runtime.openOptionsPage();
      else if (api && api.tabs) api.tabs.create({ url: api.runtime.getURL('src/options/options.html') });
    });
    const params = new URLSearchParams(location.search);
    if (params.get('tab') === '1') document.body.classList.add('tab-mode');
    const pending = await A.storageGet(A.STORAGE_KEYS.pending);
    const p = pending[A.STORAGE_KEYS.pending];
    if (p) {
      if (p.text && !els.input.value) els.input.value = String(p.text).slice(0, 10000);
      if (p.result) renderResult(p.result);
      else if (p.error) showError(p.error);
      else if (p.text) runCheck('analyze');
      updateCount();
      await A.storageRemove(A.STORAGE_KEYS.pending);
    }
    // Live auth sync: content bridge stores token while popup is open.
    const api = A.extApi;
    if (api && api.storage && api.storage.onChanged) {
      api.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes[A.STORAGE_KEYS.token]) {
          settings = Object.assign({}, settings, { token: changes[A.STORAGE_KEYS.token].newValue || '' });
          renderAuth();
          if (settings.token) showHint(i18n('ssoCaptured', 'SSO-сесію підключено.'));
        }
      });
    }
    els.input.focus();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
