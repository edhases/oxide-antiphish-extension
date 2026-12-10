// Manifest/structure validation for all four variants. No dependencies.
// Checks: JSON parses, every referenced file exists, MV2/MV3 shape rules,
// permissions are minimal (no <all_urls>, no tabs/webRequest/history),
// locales cover every __MSG_*__ key used, gecko id present for Firefox.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const VARIANTS = ['chrome-mv3', 'chrome-mv2', 'firefox-mv2', 'firefox-mv3'];
let failures = 0;
const fail = (m) => { failures++; console.error('FAIL:', m); };
const ok = (m) => console.log('ok:', m);

function collectReferenced(manifest, dir) {
  const refs = new Set();
  const add = (p) => { if (typeof p === 'string') refs.add(p); };
  Object.values(manifest.icons || {}).forEach(add);
  const action = manifest.action || manifest.browser_action || {};
  add(action.default_popup);
  Object.values(action.default_icon || {}).forEach(add);
  add(manifest.options_page);
  add(manifest.background && manifest.background.service_worker);
  (manifest.background && manifest.background.scripts || []).forEach(add);
  for (const cs of manifest.content_scripts || []) (cs.js || []).forEach(add);
  for (const p of refs) if (!existsSync(join(dir, p))) fail(`missing file: ${p}`);
  return refs;
}

const uk = JSON.parse(readFileSync(join(root, '_locales/uk/messages.json'), 'utf8'));
const en = JSON.parse(readFileSync(join(root, '_locales/en/messages.json'), 'utf8'));
for (const [loc, dict] of [['uk', uk], ['en', en]]) {
  for (const k of Object.keys(uk)) if (!dict[k]) fail(`locale ${loc} missing key ${k}`);
  for (const k of Object.keys(dict)) if (!dict[k].message) fail(`locale ${loc} key ${k} has no message`);
}

for (const variant of VARIANTS) {
  const isFF = variant.startsWith('firefox');
  const mv = variant.endsWith('mv3') ? 3 : 2;
  const manifest = JSON.parse(readFileSync(join(root, 'manifests', variant + '.json'), 'utf8'));
  if (manifest.manifest_version !== mv) fail(`${variant}: manifest_version=${manifest.manifest_version}, want ${mv}`);
  if (!manifest.name || !manifest.description) fail(`${variant}: name/description missing`);
  for (const key of [manifest.name, manifest.description].concat(Object.values(manifest.icons || {}))) void key;
  const allText = JSON.stringify(manifest);
  for (const m of allText.matchAll(/__MSG_([A-Za-z0-9_]+)__/g)) if (!uk[m[1]]) fail(`${variant}: unknown i18n key ${m[1]}`);
  const perms = [...(manifest.permissions || []), ...(manifest.host_permissions || [])];
  for (const bad of ['<all_urls>', 'tabs', 'webRequest', 'history', 'bookmarks', '*://*/*']) {
    if (perms.includes(bad)) fail(`${variant}: forbidden permission ${bad}`);
  }
  for (const need of ['storage', 'contextMenus', 'activeTab']) if (!perms.includes(need)) fail(`${variant}: missing permission ${need}`);
  if (mv === 3) {
    if (!manifest.action) fail(`${variant}: MV3 needs "action"`);
    if (manifest.browser_action) fail(`${variant}: MV3 must not use browser_action`);
    if (!manifest.host_permissions) fail(`${variant}: MV3 needs host_permissions`);
    if (isFF && manifest.background && manifest.background.service_worker) fail(`${variant}: Firefox MV3 background must be scripts, not service_worker`);
  } else {
    if (!manifest.browser_action) fail(`${variant}: MV2 needs browser_action`);
    if (manifest.host_permissions) fail(`${variant}: MV2 must not use host_permissions`);
    if (manifest.background && manifest.background.service_worker) fail(`${variant}: MV2 must not use service_worker`);
    if (manifest.background && manifest.background.persistent !== false) fail(`${variant}: MV2 background should be non-persistent`);
  }
  if (isFF) {
    const id = manifest.browser_specific_settings && manifest.browser_specific_settings.gecko && manifest.browser_specific_settings.gecko.id;
    if (!id || !id.includes('@')) fail(`${variant}: Firefox needs gecko.id with @`);
  } else if (manifest.browser_specific_settings) {
    fail(`${variant}: Chrome build must not carry browser_specific_settings`);
  }
  // Content script must be the site bridge only, on the site origin only.
  const cs = manifest.content_scripts || [];
  if (cs.length !== 1 || !(cs[0].js || []).includes('src/content/site-bridge.js')) fail(`${variant}: content_scripts must be exactly the site bridge`);
  for (const m of (cs[0] && cs[0].matches) || []) {
    if (!/oxideteam\.pp\.ua|localhost|127\.0\.0\.1/.test(m)) fail(`${variant}: content script matches unexpected origin ${m}`);
  }
  // Referenced files exist in the source tree.
  collectReferenced(manifest, root);
  ok(`${variant} (MV${mv})`);
}

// Hygiene: no eval / remote code / innerHTML with user data in shipped JS.
for (const dir of ['src/popup', 'src/options', 'src/background', 'src/content', 'src/shared']) {
  for (const f of readdirSync(join(root, dir)).filter((x) => x.endsWith('.js'))) {
    const code = readFileSync(join(root, dir, f), 'utf8');
    if (/\beval\s*\(/.test(code)) fail(`${dir}/${f}: eval() found`);
    if (/\.innerHTML\s*=/.test(code)) fail(`${dir}/${f}: innerHTML assignment found (use textContent)`);
    if (/https?:\/\/[^\s"']*\.js/.test(code) && !/antiphish|oxideteam/.test(code)) fail(`${dir}/${f}: possible remote script`);
  }
}

if (failures) { console.error(`\nvalidate: ${failures} failure(s)`); process.exit(1); }
console.log('\nvalidate: all 4 variants OK');
