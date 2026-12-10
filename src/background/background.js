/* Background: event-driven only. No timers, no polling, no websockets.
 * MV3: service worker (importScripts). MV2: non-persistent background page.
 * Responsibilities: context menus on install, run a check from a menu click,
 * store the outcome and open the popup UI as a tab, capture the SSO token
 * forwarded by the site-origin content bridge. */
(function () {
  'use strict';
  if (typeof importScripts === 'function') { try { importScripts('../shared/api.js'); } catch (e) { /* api.js may already be loaded (MV2 page) */ } }
  const A = globalThis.OxideApi;
  const api = globalThis.browser || globalThis.chrome;
  if (!A || !api) return;

  const MENU = { root: 'oxide-check-root', text: 'oxide-check-text', link: 'oxide-check-link', page: 'oxide-check-page', open: 'oxide-open-site' };

  function msg(key, fallback) {
    try { const m = api.i18n.getMessage(key); if (m) return m; } catch { /* node */ }
    return fallback;
  }

  function createMenus() {
    if (!api.contextMenus) return;
    const done = () => {
      try { api.contextMenus.removeAll(() => {
        api.contextMenus.create({ id: MENU.root, title: msg('menuRoot', 'Перевірити в Oxide'), contexts: ['selection', 'link', 'page'] });
        api.contextMenus.create({ id: MENU.text, parentId: MENU.root, title: msg('menuSelection', 'Виділений текст'), contexts: ['selection'] });
        api.contextMenus.create({ id: MENU.link, parentId: MENU.root, title: msg('menuLink', 'Посилання'), contexts: ['link'] });
        api.contextMenus.create({ id: MENU.page, parentId: MENU.root, title: msg('menuPage', 'Цю сторінку'), contexts: ['page'] });
        api.contextMenus.create({ id: MENU.open, parentId: MENU.root, title: msg('menuOpenSite', 'Відкрити сайт Oxide'), contexts: ['page', 'selection', 'link'] });
      }); } catch { /* menus are optional */ }
    };
    done();
  }

  function setBadge(result, useBadge) {
    const action = api.action || api.browserAction;
    if (!action || !useBadge) return;
    try {
      const meta = A.riskMeta(result.overallRisk);
      if (action.setBadgeText) action.setBadgeText({ text: meta.badgeText });
      if (action.setBadgeBackgroundColor) action.setBadgeBackgroundColor({ color: meta.badgeColor });
    } catch { /* cosmetic */ }
  }

  async function openResultTab(payload) {
    await A.storageSet({ [A.STORAGE_KEYS.pending]: payload });
    const url = api.runtime.getURL('src/popup/popup.html?tab=1');
    if (api.tabs && api.tabs.create) api.tabs.create({ url });
  }

  async function checkFromMenu(text) {
    const settings = await A.getSettings();
    try {
      const raw = await A.analyze(text, { settings });
      const result = A.normalizeResult(raw);
      setBadge(result, settings.badge);
      await openResultTab({ text, result });
    } catch (e) {
      await openResultTab({ text, error: (e && e.message) || String(e) });
    }
  }

  function clearBadge() {
    const action = api.action || api.browserAction;
    if (!action || !action.setBadgeText) return;
    try { action.setBadgeText({ text: '' }); } catch { /* cosmetic */ }
  }

  if (api.runtime && api.runtime.onInstalled) {
    api.runtime.onInstalled.addListener((details) => {
      // Respect a previously disabled menus option across updates.
      A.getSettings().then((s) => { if (s.menus) createMenus(); });
      if (details.reason === 'install') {
        // First run: open options so the user sees SSO/api base explicitly.
        try { if (api.runtime.openOptionsPage) api.runtime.openOptionsPage(); } catch { /* ignore */ }
      }
    });
  }
  if (api.runtime && api.runtime.onStartup) api.runtime.onStartup.addListener(() => { /* menus persist; stay idle otherwise */ });

  if (api.contextMenus && api.contextMenus.onClicked) {
    api.contextMenus.onClicked.addListener((info, tab) => {
      if (info.menuItemId === MENU.text && info.selectionText) checkFromMenu(info.selectionText);
      else if (info.menuItemId === MENU.link && info.linkUrl) checkFromMenu(info.linkUrl);
      else if (info.menuItemId === MENU.page) checkFromMenu((tab && tab.url) || info.pageUrl || '');
      else if (info.menuItemId === MENU.open) {
        A.getSettings().then((s) => { if (api.tabs) api.tabs.create({ url: s.apiBase + '/' }); });
      }
    });
  }

  // SSO token forwarded by the site-origin content bridge (and nothing else).
  if (api.runtime && api.runtime.onMessage) {
    api.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (!message || message.type !== 'oxide_auth_token') return undefined;
      const fromSite = sender && sender.tab && sender.tab.url && /^https:\/\/antiphish\.oxideteam\.pp\.ua([:/]|$)/.test(sender.tab.url);
      if (!fromSite) return undefined;
      const token = String(message.token || '').trim();
      if (!token) {
        // Explicit site logout (bridge storage event) clears the extension copy.
        // A plain page load without a token sends no logout flag and is ignored,
        // so simply visiting the site as a guest never wipes a valid session.
        if (message.logout === true) {
          A.storageRemove(A.STORAGE_KEYS.token).then(() => clearBadge());
        }
        return undefined;
      }
      A.storageSet({ [A.STORAGE_KEYS.token]: token }).then(() => {
        try { sendResponse({ ok: true }); } catch { /* port closed */ }
      });
      return true; // async response (MV2)
    });
  }

  // Keep menus in sync when the user toggles them in options.
  if (api.storage && api.storage.onChanged) {
    api.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes[A.STORAGE_KEYS.token] && !changes[A.STORAGE_KEYS.token].newValue) clearBadge();
      if (!changes[A.STORAGE_KEYS.settings]) return;
      const next = changes[A.STORAGE_KEYS.settings].newValue || {};
      if (next.badge === false) clearBadge();
      if (next.menus === false) { try { api.contextMenus && api.contextMenus.removeAll(() => {}); } catch { /* ignore */ } }
      else createMenus();
    });
  }
})();
