import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const A = require('../src/shared/api.js');

function fakeJwt(payload) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.sig`;
}

test('normalizeBase: empty falls back, trailing slashes trimmed, scheme added', () => {
  assert.equal(A.normalizeBase(''), A.DEFAULT_API_BASE);
  assert.equal(A.normalizeBase('  https://antiphish.oxideteam.pp.ua///  '), 'https://antiphish.oxideteam.pp.ua');
  assert.equal(A.normalizeBase('localhost:8080'), 'https://localhost:8080');
  assert.equal(A.normalizeBase('http://localhost:8080/'), 'http://localhost:8080');
});

test('buildSsoUrl matches the website SSO contract (auth.rs)', () => {
  const url = new URL(A.buildSsoUrl('https://antiphish.oxideteam.pp.ua'));
  assert.equal(url.origin + url.pathname, 'https://auth.oxideteam.pp.ua/');
  assert.equal(url.searchParams.get('client_id'), 'oxide-antiphish');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://antiphish.oxideteam.pp.ua/');
  assert.ok(url.searchParams.get('state') && url.searchParams.get('state').length >= 8);
  const local = new URL(A.buildSsoUrl('http://localhost:8080'));
  assert.equal(local.searchParams.get('redirect_uri'), 'http://localhost:8080/');
});

test('tokenInfo decodes email/id/exp without verification (display only)', () => {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const info = A.tokenInfo(fakeJwt({ id: 'u1', email: 'a@b.ua', exp }));
  assert.equal(info.valid, true);
  assert.equal(info.email, 'a@b.ua');
  assert.equal(info.userId, 'u1');
  assert.equal(info.expired, false);
  const old = A.tokenInfo(fakeJwt({ sub: 'u2', exp: 1 }));
  assert.equal(old.expired, true);
  assert.equal(old.userId, 'u2');
  assert.deepEqual(A.tokenInfo('not-a-jwt'), { valid: false, email: '', expiresAt: null, expired: false });
  assert.equal(A.tokenInfo('').valid, false);
});

test('analyzePayload mirrors the site payload and caps length', () => {
  const p = A.analyzePayload('  https://example.com  ');
  assert.equal(p.inputText, 'https://example.com');
  assert.equal(p.useRules, true);
  assert.deepEqual(p.enabledThreatSources, ['urlhaus', 'openphish', 'phishtank', 'ukraine']);
  assert.equal(A.analyzePayload('x'.repeat(20000)).inputText.length, 10000);
  assert.equal(A.analyzePayload('', 'QUJD').imageBase64, 'QUJD');
  assert.equal('inputText' in A.analyzePayload('', 'QUJD'), false);
});

test('authHeaders: SSO bearer only, no api-key path', () => {
  assert.equal(A.authHeaders({ token: 'T' }).Authorization, 'Bearer T');
  assert.equal(A.authHeaders({ token: '', apiKey: 'K' }).Authorization, undefined);
  assert.equal(A.authHeaders({ token: '', apiKey: 'K' })['X-API-Key'], undefined);
  assert.equal(A.authHeaders({}).Authorization, undefined);
});

test('cleanReasoning strips [rule] tags and hides when rules are listed separately', () => {
  assert.equal(A.cleanReasoning('[data_request] Текст запитує дані | [pressure] Тиск', true), '');
  assert.equal(A.cleanReasoning('[data_request] Текст запитує дані | [pressure] Тиск', false), 'Текст запитує дані. Тиск');
  assert.equal(A.cleanReasoning('Звичайне пояснення', false), 'Звичайне пояснення');
  assert.equal(A.cleanReasoning('', false), '');
});

test('unknown/missing risk is neutral, never rendered as safe', () => {
  assert.equal(A.riskMeta('').risk, 'unknown');
  assert.equal(A.riskMeta(undefined).risk, 'unknown');
  assert.equal(A.riskMeta('weird').risk, 'unknown');
  assert.equal(A.riskMeta('low').risk, 'low');
  const r = A.normalizeResult({ overallRisk: '', confidence: undefined });
  assert.equal(r.overallRisk, '');
  assert.equal(r.confidence, null);
});

test('riskMeta + normalizeResult handle site response shapes (camel + snake)', () => {
  assert.equal(A.riskMeta('high').badgeText, '!');
  assert.equal(A.riskMeta('medium').risk, 'high'); // binary verdict: medium collapses to threat-present
  assert.equal(A.riskMeta(undefined).risk, 'unknown');
  const r = A.normalizeResult({ analysisId: '1', overallRisk: 'HIGH', confidence: 98.5, ruleMatches: [{ name: 'r' }], threatMatches: ['URLhaus'] });
  assert.equal(r.overallRisk, 'high');
  assert.equal(r.confidence, 0.985);
  assert.equal(r.ruleMatches[0].name, 'r');
  const s = A.normalizeResult({ analysis_id: '2', overall_risk: 'low', confidence: 0.5, ml_risk: 'low', ml_confidence: 0.4 });
  assert.equal(s.analysisId, '2');
  assert.equal(s.mlConfidence, 0.4);
  assert.equal(A.normalizeResult(null), null);
});

test('extractTokenFromSiteView: oxide_token wins, pb_auth cookie parsed, junk ignored', () => {
  assert.equal(A.extractTokenFromSiteView({ oxideToken: ' TOK ' }), 'TOK');
  const cookie = 'pb_auth=' + encodeURIComponent(JSON.stringify({ token: 'CT', model: { email: 'e@x.ua' } }));
  assert.equal(A.extractTokenFromSiteView({ cookie }), 'CT');
  assert.equal(A.extractTokenFromSiteView({ cookie: 'pb_auth={"token":"RT"}' }), 'RT');
  assert.equal(A.extractTokenFromSiteView({ cookie: 'pb_auth=rawtoken123' }), 'rawtoken123');
  assert.equal(A.extractTokenFromSiteView({ cookie: 'other=1' }), '');
  assert.equal(A.extractTokenFromSiteView(null), '');
  assert.equal(A.extractTokenFromSiteView({}), '');
});

test('analyze() picks user endpoint with auth, public without; sends contract payload', async () => {
  const calls = [];
  global.fetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, json: async () => ({ overallRisk: 'low', confidence: 0.9, analysisId: 'x' }) };
  };
  await A.analyze('https://example.com', { settings: { apiBase: 'https://api.test', token: 'T', apiKey: '' } });
  assert.equal(calls[0].url, 'https://api.test/api/user/analyze');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer T');
  assert.equal(JSON.parse(calls[0].init.body).inputText, 'https://example.com');
  await A.analyze('hi', { settings: { apiBase: 'https://api.test', token: '', apiKey: '' } });
  assert.equal(calls[1].url, 'https://api.test/api/analyze');
  await A.siteScan('https://example.com', { settings: { apiBase: 'https://api.test', token: 'T', apiKey: '' } });
  assert.equal(calls[2].url, 'https://api.test/api/site-scan');
  assert.deepEqual(JSON.parse(calls[2].init.body), { url: 'https://example.com' });
});

test('request errors surface server message + code (403 upgrade path)', async () => {
  global.fetch = async () => ({
    ok: false, status: 403,
    json: async () => ({ error: 'Upgrade required', code: 'UPGRADE_REQUIRED' }),
  });
  await assert.rejects(
    A.siteScan('https://example.com', { settings: { apiBase: 'https://api.test', token: 'T', apiKey: '' } }),
    (e) => e.status === 403 && e.code === 'UPGRADE_REQUIRED' && /Upgrade/.test(e.message),
  );
});

test('settings round-trip via fallback storage (no extension API in Node)', async () => {
  global.localStorage = (() => {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  })();
  await A.saveSettings({ apiBase: 'http://localhost:8080/', token: 'T1', menus: false });
  const s = await A.getSettings();
  // API base is a fixed production endpoint — a stored custom value is ignored.
  assert.equal(s.apiBase, A.DEFAULT_API_BASE);
  assert.equal(s.apiKey, undefined);
  assert.equal(s.token, 'T1');
  assert.equal(s.menus, false);
  assert.equal(s.badge, true);
  await A.saveSettings({ token: '' });
  assert.equal((await A.getSettings()).token, '');
});
