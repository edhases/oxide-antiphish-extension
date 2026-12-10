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
    const signedIn = info.valid && !info.expired;
    const expired = info.valid && info.expired;
    const name = info.email || '';
    $('user-email').textContent = name || (signedIn || expired ? i18n('signedIn', 'Увійшли') : i18n('guest', 'Гість'));
    $('user-status').textContent = signedIn
      ? i18n('signedInViaSso', 'Увійшли через Oxide SSO')
      : expired ? i18n('sessionExpired', 'SSO-сесія прострочена — увійдіть ще раз.')
      : i18n('guestHint', 'Перевірки працюють без входу; вхід — для синхронізації та глибокого скану.');
    $('avatar').textContent = (name.charAt(0) || (signedIn ? 'O' : 'U')).toUpperCase();
    // Exactly one primary action at a time.
    $('btn-login').hidden = signedIn;
    $('btn-logout').hidden = !(signedIn || expired);
  }

  async function save() {
    settings = await A.saveSettings({
      menus: $('opt-menus').checked,
      badge: $('opt-badge').checked,
    });
    renderAccount();
    const saved = $('saved'); saved.hidden = false; saved.textContent = i18n('saved', 'Збережено');
    setTimeout(() => { saved.hidden = true; }, 2500);
  }

  async function init() {
    applyI18n();
    settings = await A.getSettings();
    $('opt-menus').checked = settings.menus;
    $('opt-badge').checked = settings.badge;
    renderAccount();
    $('btn-save').addEventListener('click', save);
    $('btn-login').addEventListener('click', () => {
      const url = A.buildSsoUrl(settings.apiBase);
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
