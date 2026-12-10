/* Popup: text/URL check, deep scan, OCR (tab screenshot or file), SSO.
 * Bitwarden-style layout: tabs + one primary action per pane, compact top
 * bar with an account chip, thin footer. Network is only touched on an
 * explicit user action (check/scan/feedback) or when the account panel is
 * opened while signed in. Opened as a full tab by the context-menu flow
 * (?tab=1). */
(function () {
  'use strict';
  const A = window.OxideApi;
  const $ = (id) => document.getElementById(id);
  let settings = null;
  let lastResult = null;
  let imageB64 = '';
  let planLoaded = false;

  const els = {
    input: $('input'), count: $('char-count'), scanInput: $('scan-input'),
    ocrState: $('ocr-state'), fileInput: $('file-input'),
    error: $('error'), hint: $('hint'),
    result: $('result'), badge: $('risk-badge'), conf: $('confidence'), type: $('result-type'),
    bar: $('bar-fill'), reasoning: $('reasoning'), threatsWrap: $('threats-wrap'), threats: $('threats'),
    rules: $('rules'), rulesClean: $('rules-clean'), rulesWrap: $('rules-wrap'), ml: $('ml-line'),
    fbRow: $('fb-row'), fbStatus: $('fb-status'), fbSafe: $('fb-safe'), fbThreat: $('fb-threat'),
    btnCheck: $('btn-check'), btnScan: $('btn-scan'), btnOcr: $('btn-ocr-run'),
  };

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

  function showError(msg) { els.error.hidden = !msg; els.error.textContent = msg || ''; }
  function showHint(msg) { els.hint.hidden = !msg; els.hint.textContent = msg || ''; }

  function setBusy(busy, which) {
    [els.btnCheck, els.btnScan, els.btnOcr].forEach((b) => { b.disabled = busy; });
    els.input.disabled = busy;
    els.scanInput.disabled = busy;
    const btn = which === 'scan' ? els.btnScan : which === 'ocr' ? els.btnOcr : which === 'analyze' ? els.btnCheck : null;
    if (btn) {
      if (busy) { btn.dataset.label = btn.textContent; btn.textContent = i18n('checking', 'Перевіряємо…'); }
      else if (btn.dataset.label) { btn.textContent = btn.dataset.label; }
    }
  }

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  /* ── Auth ─────────────────────────────────────────────────────────── */
  function renderAuth() {
    const info = A.tokenInfo(settings && settings.token);
    const signedIn = info.valid && !info.expired;
    const expired = info.valid && info.expired;
    const name = info.email || '';
    $('chip-avatar').textContent = signedIn || expired ? (name.charAt(0) || 'O').toUpperCase() : '?';
    $('chip-label').textContent = signedIn ? (name || i18n('signedIn', 'Увійшли')) : expired ? i18n('sessionExpiredShort', 'Сесія прострочена') : i18n('guest', 'Гість');
    $('avatar').textContent = (name.charAt(0) || 'U').toUpperCase();
    $('user-email').textContent = name || (signedIn || expired ? 'Oxide SSO' : i18n('guest', 'Гість'));
    $('user-status').textContent = signedIn
      ? i18n('signedInViaSso', 'Увійшли через Oxide SSO')
      : expired ? i18n('sessionExpired', 'SSO-сесія прострочена — увійдіть ще раз.')
      : i18n('guestHint', 'Перевірки доступні без входу');
    $('btn-login').hidden = signedIn;
    $('btn-logout').hidden = !(signedIn || expired);
    $('link-account').hidden = !(signedIn || expired);
    if (!(signedIn || expired)) { $('plan-row').hidden = true; planLoaded = false; }
  }

  async function loadPlan() {
    if (planLoaded || !settings.token) return;
    planLoaded = true;
    try {
      const s = await A.getSubscription({ settings });
      const plan = String(s.plan || '').trim();
      const limit = Number(s.dailyLimit) || 0;
      const used = Number(s.usedToday) || 0;
      const remaining = Number(s.remainingToday);
      $('plan-name').textContent = plan || 'Free';
      const parts = [];
      if (limit > 0) parts.push((Number.isFinite(remaining) ? remaining : Math.max(0, limit - used)) + '/' + limit + ' ' + i18n('today', 'сьогодні'));
      if (Number(s.ocrLimit) > 0) parts.push('OCR ' + (Number(s.ocrUsedToday) || 0) + '/' + s.ocrLimit);
      $('plan-usage').textContent = parts.join(' · ');
      $('plan-row').hidden = !plan;
    } catch { planLoaded = false; }
  }

  function toggleAccountPanel(force) {
    const panel = $('account-panel');
    const chip = $('btn-account');
    const open = typeof force === 'boolean' ? force : panel.hidden;
    panel.hidden = !open;
    chip.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) loadPlan();
  }

  async function openSso() {
    const info = A.tokenInfo(settings.token);
    if (info.valid && info.expired) {
      await A.saveSettings({ token: '' });
      settings = await A.getSettings();
      renderAuth();
    }
    const url = A.buildSsoUrl(settings.apiBase);
    const api = A.extApi;
    if (api && api.tabs && api.tabs.create) {
      api.tabs.create({ url });
      showHint(i18n('ssoHint', 'Увійдіть у SSO — токен сам підхопиться у плагін, цю вкладку можна закрити.'));
    } else { window.open(url, '_blank'); }
  }

  async function doLogout() {
    await A.saveSettings({ token: '' });
    settings = await A.getSettings();
    renderAuth();
    toggleAccountPanel(false);
    showHint(i18n('loggedOut', 'Сесію плагіна очищено.'));
  }

  /* ── Result ───────────────────────────────────────────────────────── */
  function setBadge(result) {
    if (!settings || !settings.badge) return;
    const api = A.extApi;
    const action = api && (api.action || api.browserAction);
    if (!action || !action.setBadgeText) return;
    try {
      const meta = A.riskMeta(result.overallRisk);
      action.setBadgeText({ text: meta.badgeText });
      action.setBadgeBackgroundColor({ color: meta.badgeColor });
    } catch { /* cosmetic */ }
  }

  function renderResult(raw) {
    const res = A.normalizeResult(raw);
    if (!res) return;
    lastResult = res;
    const meta = A.riskMeta(res.overallRisk);
    els.badge.textContent = i18n('risk_' + meta.risk, meta.risk === 'unknown' ? 'Не вдалося визначити' : meta.risk);
    els.badge.className = 'Label ' + (meta.risk === 'high' ? 'Label--danger' : meta.risk === 'low' ? 'Label--success' : 'Label--secondary');
    els.conf.textContent = res.confidence != null ? i18n('confidence', 'Впевненість') + ': ' + (res.confidence * 100).toFixed(1) + '%' : '';
    const typeKey = { url: 'typeUrl', text: 'typeText', message: 'typeText', image: 'typeImage' }[String(res.type || '').toLowerCase()];
    els.type.textContent = typeKey ? i18n(typeKey, res.type) : (res.type || '');
    els.type.hidden = !res.type;
    const pct = res.confidence != null ? Math.round(Math.min(1, Math.max(0, res.confidence)) * 100) : 0;
    els.bar.style.width = pct + '%';
    els.bar.style.background = meta.barColor;
    const bar = els.bar.parentElement;
    if (bar) { bar.setAttribute('aria-valuenow', String(pct)); bar.setAttribute('aria-label', i18n('confidence', 'Впевненість') + ': ' + pct + '%'); }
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
    els.rulesWrap.hidden = res.ruleMatches.length === 0;
    els.rulesClean.hidden = res.ruleMatches.length !== 0;
    els.rulesClean.textContent = i18n('rulesClean', 'Порушень правил не знайдено');
    const showMl = !!(res.mlRisk && res.mlConfidence != null);
    els.ml.hidden = !showMl;
    els.ml.textContent = showMl
      ? i18n('mlClassifier', 'Нейронний класифікатор ModernBERT') + ': ' + res.mlRisk + ' (' + i18n('confidence', 'Впевненість') + ': ' + (res.mlConfidence * 100).toFixed(1) + '%)'
      : '';
    els.fbStatus.hidden = true;
    els.fbRow.hidden = !res.analysisId;
    els.fbSafe.disabled = els.fbThreat.disabled = !res.analysisId;
    els.result.hidden = false;
    setBadge(res);
  }

  function renderScan(data) {
    renderResult({
      overallRisk: data.overallRisk, confidence: data.confidence, type: 'site-scan',
      threatMatches: data.threatMatches || [],
      ruleMatches: (data.scanResult && Array.isArray(data.scanResult.signals))
        ? data.scanResult.signals.map((s) => ({ name: String((s && (s.name || s.title)) || s), severity: '', detail: String((s && (s.detail || s.description)) || '') }))
        : [],
      mlRisk: data.pageRisk || data.urlRisk, cached: false,
    });
  }

  function friendlyError(e) {
    if (e && e.code === 'UPGRADE_REQUIRED') return i18n('upgradeRequired', 'Глибокий скан доступний на тарифах Start і Pro.');
    if (e && e.status === 401) return i18n('unauthorized', 'Сесія недійсна. Увійдіть через SSO ще раз.');
    if (e && e.status === 429) return i18n('rateLimited', 'Перевищено денний ліміт перевірок. Спробуйте завтра або змініть тариф.');
    if (e && e.name === 'AbortError') return i18n('timeout', 'Сервер не відповів вчасно. Спробуйте ще раз.');
    if (e && e.message === 'Failed to fetch') return i18n('networkError', 'Немає зв’язку із сервером Oxide. Перевірте мережу.');
    return (e && e.message) || String(e);
  }

  /* ── Actions ──────────────────────────────────────────────────────── */
  async function runAnalyze() {
    const text = els.input.value.trim();
    if (!text) { showError(i18n('emptyInput', 'Введіть текст або посилання')); return; }
    showError(''); showHint('');
    setBusy(true, 'analyze');
    try {
      renderResult(await A.analyze(text, { settings }));
    } catch (e) { showError(friendlyError(e)); } finally { setBusy(false, 'analyze'); }
  }

  async function runScan() {
    const url = els.scanInput.value.trim();
    if (!/^https?:\/\//i.test(url)) { showError(i18n('needUrl', 'Для глибокого скану потрібен URL')); return; }
    showError(''); showHint('');
    setBusy(true, 'scan');
    try {
      renderScan(await A.siteScan(url, { settings }));
    } catch (e) { showError(friendlyError(e)); } finally { setBusy(false, 'scan'); }
  }

  async function runOcr() {
    if (!imageB64) { showError(i18n('ocrNeedsImage', 'Спочатку зробіть скріншот або оберіть файл')); return; }
    showError(''); showHint('');
    setBusy(true, 'ocr');
    try {
      renderResult(await A.analyze('', { settings, imageBase64: imageB64 }));
    } catch (e) { showError(friendlyError(e)); } finally { setBusy(false, 'ocr'); }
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

  function setOcrState(label) { els.ocrState.textContent = label; }

  async function takeScreenshot() {
    showError('');
    const dataUrl = await captureTab();
    if (!dataUrl) { showError(i18n('screenshotUnavailable', 'Не вдалося зробити скріншот цієї сторінки')); return; }
    imageB64 = dataUrl.includes(',') ? dataUrl.split(',', 2)[1] : dataUrl;
    setOcrState(i18n('ocrShotReady', 'Скріншот вкладки готовий — натисніть «Перевірити зображення»'));
    els.btnOcr.disabled = false;
  }

  function pickFile(file) {
    if (!file) return;
    showError('');
    if (file.size > 6 * 1024 * 1024) { showError(i18n('fileTooBig', 'Файл завеликий (максимум 6 МБ)')); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result || '');
      imageB64 = s.includes(',') ? s.split(',', 2)[1] : s;
      setOcrState(file.name + ' — ' + i18n('ocrFileReady', 'готово до перевірки'));
      els.btnOcr.disabled = false;
    };
    reader.onerror = () => showError(i18n('fileReadError', 'Не вдалося прочитати файл'));
    reader.readAsDataURL(file);
  }

  async function fillCurrentTab(target) {
    const api = A.extApi;
    if (!api || !api.tabs || !api.tabs.query) return;
    try {
      const tabs = await new Promise((res) => {
        const p = api.tabs.query({ active: true, currentWindow: true }, (t) => res(t || []));
        if (p && typeof p.then === 'function') p.then(res, () => res([]));
      });
      const url = tabs && tabs[0] && tabs[0].url;
      if (url && /^https?:\/\//i.test(url)) {
        if (target === 'scan') els.scanInput.value = url; else { els.input.value = url; updateCount(); }
      } else {
        showError(i18n('restrictedPage', 'Ця сторінка недоступна для читання адреси (внутрішня сторінка браузера)'));
      }
    } catch { /* restricted page */ }
  }

  function updateCount() { els.count.textContent = els.input.value.length + ' / 10000 ' + i18n('chars', 'символів'); }

  function switchTab(name) {
    ['text', 'scan', 'ocr'].forEach((t) => {
      $('tab-' + t).setAttribute('aria-selected', t === name ? 'true' : 'false');
      $('pane-' + t).hidden = t !== name;
    });
    const focus = name === 'scan' ? els.scanInput : name === 'ocr' ? els.btnOcr : els.input;
    if (focus) focus.focus();
  }

  async function doFeedback(risk) {
    if (!lastResult || !lastResult.analysisId) return;
    try {
      await A.feedback(lastResult.analysisId, risk, { settings });
      els.fbStatus.hidden = false;
      els.fbStatus.textContent = i18n('feedbackThanks', 'Дякуємо! Відгук надіслано.');
      els.fbSafe.disabled = els.fbThreat.disabled = true;
    } catch (e) { showError(friendlyError(e)); }
  }

  async function init() {
    applyI18n();
    settings = await A.getSettings();
    renderAuth();
    updateCount();
    setOcrState(i18n('ocrNone', 'Нічого не вибрано'));
    els.btnOcr.disabled = true;

    els.input.addEventListener('input', updateCount);
    $('tab-text').addEventListener('click', () => switchTab('text'));
    $('tab-scan').addEventListener('click', () => switchTab('scan'));
    $('tab-ocr').addEventListener('click', () => switchTab('ocr'));
    els.btnCheck.addEventListener('click', runAnalyze);
    els.btnScan.addEventListener('click', runScan);
    els.btnOcr.addEventListener('click', runOcr);
    $('btn-shot').addEventListener('click', takeScreenshot);
    $('btn-file').addEventListener('click', () => els.fileInput.click());
    els.fileInput.addEventListener('change', () => pickFile(els.fileInput.files && els.fileInput.files[0]));
    $('btn-current').addEventListener('click', () => fillCurrentTab('text'));
    $('btn-scan-current').addEventListener('click', () => fillCurrentTab('scan'));
    $('btn-account').addEventListener('click', () => toggleAccountPanel());
    $('btn-login').addEventListener('click', openSso);
    $('btn-logout').addEventListener('click', doLogout);
    els.fbSafe.addEventListener('click', () => doFeedback('low'));
    els.fbThreat.addEventListener('click', () => doFeedback('high'));
    $('btn-open-site').addEventListener('click', () => {
      const url = settings.apiBase + '/';
      if (A.extApi && A.extApi.tabs) A.extApi.tabs.create({ url }); else window.open(url, '_blank');
    });
    $('btn-options').addEventListener('click', () => {
      const api = A.extApi;
      if (api && api.runtime && api.runtime.openOptionsPage) api.runtime.openOptionsPage();
      else if (api && api.tabs) api.tabs.create({ url: api.runtime.getURL('src/options/options.html') });
    });
    els.input.addEventListener('keydown', (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') runAnalyze();
    });
    els.scanInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') runScan(); });
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') toggleAccountPanel(false); });

    if (new URLSearchParams(location.search).get('tab') === '1') document.body.classList.add('tab-mode');

    const pending = await A.storageGet(A.STORAGE_KEYS.pending);
    const p = pending[A.STORAGE_KEYS.pending];
    if (p) {
      if (p.text) { els.input.value = String(p.text).slice(0, 10000); updateCount(); }
      if (p.result) renderResult(p.result);
      else if (p.error) showError(p.error);
      else if (p.text) runAnalyze();
      await A.storageRemove(A.STORAGE_KEYS.pending);
    }

    const api = A.extApi;
    if (api && api.storage && api.storage.onChanged) {
      api.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes[A.STORAGE_KEYS.token]) {
          settings = Object.assign({}, settings, { token: changes[A.STORAGE_KEYS.token].newValue || '' });
          planLoaded = false;
          renderAuth();
          if (settings.token) showHint(i18n('ssoCaptured', 'SSO-сесію підключено.'));
        }
      });
    }
    els.input.focus();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
