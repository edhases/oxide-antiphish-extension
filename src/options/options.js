(function () {
  'use strict';
  const A = window.OxideApi;
  const $ = (id) => document.getElementById(id);
  let settings = null;

  function i18n(key, fallback) {
    try { const m = window.chrome && chrome.i18n && chrome.i18n.getMessage(key); if (m) return m; } catch { /* plain page */ }
    return fallback || key;
  }
  function applyI18n() {
    document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = i18n(el.dataset.i18n, el.textContent); });
  }
  function renderAccount() {
    const info = A.tokenInfo(settings.token);
    const state = $('account-state');
    if (info.valid && !info.expired) {
      state.textContent = i18n('signedInAs', 'Увійшли') + ': ' + (info.email || info.userId || 'SSO');
      $('btn-login').disabled = true; $('btn-logout').disabled = false;
    } else if (info.valid && info.expired) {
      state.textContent = i18n('sessionExpired', 'SSO-сесія прострочена — увійдіть ще раз.');
      $('btn-login').disabled = false; $('btn-logout').disabled = false;
    } else if (settings.apiKey) {
      state.textContent = i18n('apiKeyAuth', 'API-ключ збережено');
      $('btn-login').disabled = false; $('btn-logout').disabled = true;
    } else {
      state.textContent = i18n('guestLong', 'Гість: перевірки працюють без входу, вхід потрібен для синхронізації та глибокого скану.');
      $('btn-login').disabled = false; $('btn-logout').disabled = true;
    }
    $('token-input').value = settings.token || '';
    $('apikey-input').value = settings.apiKey || '';
  }

  async function save() {
    settings = await A.saveSettings({
      apiBase: $('api-base').value,
      apiKey: $('apikey-input').value.trim(),
      token: $('token-input').value.trim(),
      menus: $('opt-menus').checked,
      badge: $('opt-badge').checked,
    });
    $('api-base').value = settings.apiBase;
    renderAccount();
    const saved = $('saved'); saved.hidden = false; saved.textContent = i18n('saved', 'Збережено');
    setTimeout(() => { saved.hidden = true; }, 2500);
  }

  async function init() {
    applyI18n();
    settings = await A.getSettings();
    $('api-base').value = settings.apiBase;
    $('opt-menus').checked = settings.menus;
    $('opt-badge').checked = settings.badge;
    $('link-site').href = settings.apiBase + '/';
    renderAccount();
    $('btn-save').addEventListener('click', save);
    $('btn-login').addEventListener('click', () => {
      const url = A.buildSsoUrl($('api-base').value || settings.apiBase);
      if (A.extApi && A.extApi.tabs) A.extApi.tabs.create({ url }); else window.open(url, '_blank');
    });
    $('btn-logout').addEventListener('click', async () => {
      settings = await A.saveSettings({ token: '' });
      renderAccount();
    });
    const api = A.extApi;
    if (api && api.storage && api.storage.onChanged) {
      api.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes[A.STORAGE_KEYS.token]) {
          settings = Object.assign({}, settings, { token: changes[A.STORAGE_KEYS.token].newValue || '' });
          renderAccount();
        }
      });
    }
  }
  document.addEventListener('DOMContentLoaded', init);
})();
