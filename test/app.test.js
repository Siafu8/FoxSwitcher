// Проверка настоящего окна: npm run test:app. Всё идёт в отдельной папке с поддельными Codex и Claude.
// FOX_EXE=путь проверяет собранную программу вместо исходников.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const project = path.join(__dirname, '..'), electron = path.join(project, 'node_modules', 'electron', 'dist', 'electron.exe'), packed = process.env.FOX_EXE;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fox окно ')), at = (...p) => path.join(root, ...p), mk = (...p) => { fs.mkdirSync(at(...p), { recursive: true }); return at(...p); };
const token = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
const login = (email, id = `acc-${email}`) => JSON.stringify({ OPENAI_API_KEY: null, tokens: { id_token: token({ email, 'https://api.openai.com/auth': { chatgpt_account_id: id, chatgpt_plan_type: 'plus' } }), access_token: 'a', refresh_token: `first-${email}`, account_id: id } });
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8')), put = (name, value) => fs.writeFileSync(at('fake', name), typeof value === 'string' ? value : JSON.stringify(value));
const env = { ...process.env, USERPROFILE: mk('user'), FOXSWITCHER_DATA: mk('data'), CODEX_HOME: mk('codex'), FAKE_DIR: mk('fake'), CODEX_CLI_PATH: path.join(__dirname, 'fakes', 'codex.cmd'), CLAUDE_CLI_PATH: path.join(__dirname, 'fakes', 'claude.cmd') };
delete env.ELECTRON_RUN_AS_NODE; delete env.CLAUDE_CONFIG_DIR;
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), port = 9400 + Math.floor(Math.random() * 400);
const official = () => json(at('codex', 'auth.json')).tokens;
const loose = () => fs.readdirSync(at('data', 'profiles')).filter((id) => fs.existsSync(at('data', 'profiles', id, 'auth.json')));

let app, socket, errors = [], startedIn = 0;
async function launch() {
  const args = [...(packed ? [] : ['-r', path.join(__dirname, 'hook.js'), project]), `--remote-debugging-port=${port}`, '--disable-features=CalculateNativeWinOcclusion'], began = Date.now();
  const log = fs.openSync(at('app.log'), 'a'); app = spawn(packed || electron, args, { env, stdio: ['ignore', log, log] });
  let page; for (let i = 0; i < 150 && !page; i++) { await wait(100); page = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).then((l) => l.find((x) => x.type === 'page' && x.url.includes('index.html')), () => null); }
  assert.ok(page, `окно не открылось: ${fs.readFileSync(at('app.log'), 'utf8').slice(0, 1500)}`); socket = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => { socket.onopen = r; });
  const waiting = new Map(); let id = 0;
  socket.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); } else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description); else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text); };
  socket.ask = (method, params = {}) => new Promise((r) => { waiting.set(++id, r); socket.send(JSON.stringify({ id, method, params })); });
  await socket.ask('Runtime.enable'); await socket.ask('Log.enable');
  await until("document.documentElement.dataset.ready === '1'"); startedIn = Date.now() - began;
}
async function js(expression) { const { result } = await socket.ask('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text); return result.result.value; }
async function until(expression, ms = 20000) { for (const end = Date.now() + ms; Date.now() < end; await wait(80)) { const v = await js(expression).catch(() => null); if (v) return v; } throw new Error(`не дождался: ${expression}`); }
const call = (name, ...args) => js(`codexSwitcher.${name}(${args.map((a) => JSON.stringify(a)).join(',')})`);
const find = async (email) => (await call('listProfiles')).find((p) => p.email === email);
const stop = async () => { if (!app) return; try { execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* уже закрыт */ } app = null; await wait(400); };

before(async () => {
  put('accounts.json', { 'a@x.y': { s: 40, w: 20, plan: 'pro', rotate: true }, 'b@x.y': { s: 10, w: 70, plan: 'plus', rotate: true }, 'c@x.y': { expired: true }, 'd@x.y': { s: null, w: 5, plan: 'free' }, 'n@x.y': { s: 0, w: 1, plan: 'plus' } });
  const old = (id, email) => ({ id, name: email, email, authStatus: 'connected', plan: 'plus', windows: [{ label: '5 hours', durationMinutes: 300, usedPercent: 95, resetAt: new Date(Date.now() + 9e6).toISOString() }], usageStatus: 'available', lastUpdatedAt: '2026-12-01T00:00:00.000Z', resetBank: {}, products: [], localStats: {}, raw: login(email) });
  put('old.json', [old('1766000000001-aaaa1111', 'a@x.y'), old('1766000000002-bbbb2222', 'b@x.y'), old('1766000000003-cccc3333', 'c@x.y')]);
  spawnSync(electron, [path.join(__dirname, 'old-data.js')], { env, timeout: 20000 }); assert.ok(fs.existsSync(at('data', 'profiles.json')), 'старые данные не созданы');
  fs.mkdirSync(at('data', 'profiles', '1766000000004-dddd4444')); fs.writeFileSync(at('data', 'profiles', '1766000000004-dddd4444', 'auth.json'), login('d@x.y'));
  fs.writeFileSync(at('codex', 'auth.json'), login('a@x.y')); fs.writeFileSync(at('codex', 'config.toml'), 'model = "x"\n');
  mk('user', '.claude', 'skills', 'mine'); fs.writeFileSync(at('user', '.claude', 'fake-login.json'), JSON.stringify({ email: 'main@x.y', org: 'o1', plan: 'max', s: 25, w: 35 })); fs.writeFileSync(at('user', '.claude', '.credentials.json'), 'SECRET'); fs.writeFileSync(at('user', '.claude', 'settings.json'), '{"a":1}'); fs.writeFileSync(at('user', '.claude', 'skills', 'mine', 'SKILL.md'), '---\nname: mine\ndescription: my\n---');
  await launch();
});
after(async () => { await stop(); if (process.env.FOX_LOG) fs.copyFileSync(at('app.log'), process.env.FOX_LOG); await wait(300); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); console.log(`запуск ${startedIn} мс`); });

test('данные 1.1.7 подхватились, потерянная папка нашлась', async () => { await until("codexSwitcher.listProfiles().then((l) => l.length === 4 && l.every((p) => p.checkedAt))"); const list = await call('listProfiles'); assert.deepEqual(list.map((p) => p.email).sort(), ['a@x.y', 'b@x.y', 'c@x.y', 'd@x.y']); assert.equal(list.find((p) => p.isActive).email, 'a@x.y'); });
test('лимиты пришли, отозванный вход просит войти', async () => { const a = await find('a@x.y'), c = await find('c@x.y'); assert.deepEqual(a.windows.map((w) => w.usedPercent), [40, 20]); assert.equal(a.plan, 'pro'); assert.equal(a.analytics.tokensTotal, 5e6); assert.equal(c.authStatus, 'reauth_required'); assert.equal(c.usageError, 'auth'); });
test('открытых входов в папках не осталось', () => assert.deepEqual(loose(), []));
test('в окно не уходят токены и пути', async () => { const text = JSON.stringify([await call('listProfiles'), await call('history'), await call('getSettings')]); assert.ok(!/refresh|first-|access_token|accountId|fox окно/.test(text)); });
test('переключение: вход сменился, копия сделана, свежий вход старого аккаунта сохранён', async () => {
  const b = await find('b@x.y'), before = official().refresh_token; assert.ok(before.startsWith('r-')); const r = await call('switchProfile', b.id); assert.equal(r.isActive, true); assert.equal(official().account_id, 'acc-b@x.y'); assert.equal(fs.readFileSync(at('data', 'active-profile'), 'utf8'), b.id); assert.equal(fs.readdirSync(at('data', 'backups')).length, 1); assert.equal(fs.readFileSync(at('codex', 'config.toml'), 'utf8'), 'model = "x"\n');
  await until(`codexSwitcher.listProfiles().then((l) => l.find((p) => p.id === '${b.id}').isActive)`); await call('switchProfile', (await find('a@x.y')).id); assert.equal(official().account_id, 'acc-a@x.y'); assert.equal(official().refresh_token, before);
});
test('много переключений и обновлений сразу: данные целы', { timeout: 60000 }, async () => {
  const [a, b, d] = await Promise.all(['a@x.y', 'b@x.y', 'd@x.y'].map(find)); await js(`Promise.all([${[a, b, a, d, b, a, b].flatMap((p) => [`codexSwitcher.switchProfile('${p.id}')`, `codexSwitcher.refresh('${p.id}')`]).join(',')}, codexSwitcher.refreshAll()])`);
  assert.equal(official().account_id, 'acc-b@x.y'); assert.equal((await find('b@x.y')).isActive, true); await until("codexSwitcher.refreshAll().then((l) => l.length)"); assert.deepEqual(loose(), []); for (const e of ['a@x.y', 'b@x.y', 'd@x.y']) assert.equal((await find(e)).authStatus, 'connected', e);
});
test('вход: новый аккаунт, повтор без дубля, отказ', async () => {
  put('next-login.json', login('n@x.y')); const p = await call('createProfile', { provider: 'codex', label: 'Новый', color: '#34d1a6' }); const r = await call('login', p.id); assert.equal(r.email, 'n@x.y'); assert.equal(r.label, 'Новый'); assert.equal(official().account_id, 'acc-b@x.y');
  const q = await call('createProfile', { provider: 'codex' }); assert.equal((await call('login', q.id)).id, p.id); assert.equal((await call('listProfiles')).length, 5);
  const c = await find('c@x.y'); put('accounts.json', { ...json(at('fake', 'accounts.json')), 'c@x.y': { s: 1, w: 1, plan: 'plus' } }); put('next-login.json', login('c@x.y')); assert.equal((await call('login', c.id)).authStatus, 'connected');
  fs.rmSync(at('fake', 'next-login.json')); await assert.rejects(call('login', c.id), /fox:login:/); assert.equal((await call('refresh', c.id)).authStatus, 'connected');
});
test('вход сменили в самом Codex: программа это замечает', async () => { fs.writeFileSync(at('codex', 'auth.json'), login('z@x.y')); const list = await call('listProfiles'); assert.equal(list.find((p) => p.isActive).email, 'z@x.y'); await call('switchProfile', (await find('b@x.y')).id); });
test('Claude: текущий вход, второй аккаунт, переключение', { timeout: 60000 }, async () => {
  assert.equal((await call('tools')).claudeMain, true); const main = await call('createProfile', { provider: 'claude', label: 'Основной', current: true }); const m = await call('refresh', main.id); assert.deepEqual([m.email, m.plan, m.windows.map((w) => w.usedPercent), m.extra[0].label], ['main@x.y', 'max', [25, 35], 'Opus']);
  await assert.rejects(call('createProfile', { provider: 'claude', current: true }), /fox:exists:/);
  put('next-claude.json', { email: 'two@x.y', org: 'o2', plan: 'pro', s: 5, w: 6 }); const two = await call('createProfile', { provider: 'claude', label: 'Второй', copySettings: true }), home = at('data', 'profiles', two.id, 'claude');
  assert.ok(fs.existsSync(path.join(home, 'settings.json')) && fs.existsSync(path.join(home, 'skills', 'mine', 'SKILL.md'))); assert.ok(!fs.existsSync(path.join(home, '.credentials.json')), 'вход Claude скопирован!');
  assert.equal((await call('login', two.id)).email, 'two@x.y'); const s = await call('switchProfile', two.id); assert.equal(s.terminal, true); const cli = require('../src/cli'); assert.equal(await cli.readUserVariable('FOXSWITCHER_TEST_DIR'), home); assert.equal((await find('b@x.y')).isActive, true);
  await call('switchProfile', main.id); assert.equal(await cli.readUserVariable('FOXSWITCHER_TEST_DIR'), null); assert.equal(fs.readFileSync(at('user', '.claude', '.credentials.json'), 'utf8'), 'SECRET');
});
test('удаление: активный нельзя, остальные можно', async () => { await assert.rejects(call('deleteProfile', (await find('b@x.y')).id), /fox:active:/); const z = await find('z@x.y'), folder = at('data', 'profiles', z.id); assert.ok(fs.existsSync(folder)); await call('deleteProfile', z.id); assert.ok(!fs.existsSync(folder)); assert.equal(await find('z@x.y'), undefined); await assert.rejects(call('deleteProfile', '../../x'), /fox:missing:/); });
test('копия с паролем: туда и обратно', { skip: Boolean(packed) }, async () => {
  put('save.txt', at('copy.json')); await assert.rejects(call('exportProfiles', '123'), /fox:short:/); assert.ok((await call('exportProfiles', 'пароль-123')).count >= 4); const n = await find('n@x.y'); await call('deleteProfile', n.id);
  put('open.txt', at('copy.json')); assert.equal((await call('importProfile', '')).needPassword, true); await assert.rejects(call('importProfile', 'не тот', true), /fox:password:/); await call('importProfile', ''); assert.equal((await call('importProfile', 'пароль-123', true)).added, 1); const again = await find('n@x.y'); assert.equal(again.label, 'Новый'); assert.equal((await call('refresh', again.id)).windows.length, 2);
  fs.writeFileSync(at('bad.json'), '{"x":1}'); put('open.txt', at('bad.json')); await assert.rejects(call('importProfile', ''), /fox:format:/);
});
test('skills: настоящая загрузка с GitHub, обе программы, удаление', { timeout: 60000 }, async () => {
  const c = await call('skillCatalog'); assert.ok(c.skills.length >= 200 && !c.skills[0].files); const r = await call('installSkills', ['systematic-debugging', 'frontend-design'], ['codex', 'claude']); assert.equal(r.done, 2);
  for (const f of ['.agents', '.claude']) assert.ok(fs.existsSync(at('user', f, 'skills', 'systematic-debugging', 'SKILL.md'))); assert.ok(r.state.claude.some((s) => s.id === 'mine' && !s.ours));
  const left = await call('removeSkill', 'frontend-design', ['codex', 'claude']); assert.ok(!left.codex.some((s) => s.id === 'frontend-design')); await assert.rejects(call('openExternal', 'https://evil.example/x'), /fox:path:/); await assert.rejects(call('installSkills', ['x'], []), /fox:target:/);
});
test('уведомление о малом остатке приходит один раз', { skip: Boolean(packed) }, async () => { const b = await find('b@x.y'); put('accounts.json', { ...json(at('fake', 'accounts.json')), 'b@x.y': { s: 95, w: 70, plan: 'plus' } }); await call('refresh', b.id); await call('refresh', b.id); const log = fs.readFileSync(at('fake', 'notices.log'), 'utf8').trim().split('\n').filter((l) => l.startsWith('b|') && l.includes('меньше')); assert.equal(log.length, 1); });
test('окно: всё нажимается на трёх языках без ошибок', { timeout: 60000 }, async () => {
  for (const lang of ['English', 'Українська', 'Русский']) {
    await js(`document.querySelector('#settings').click(); [...document.querySelectorAll('.menu button')].find((b) => b.textContent.includes('${lang}')).click()`); await wait(120);
    await js("document.querySelector('#add').click()"); await until("document.querySelector('#dialog').open"); await js("document.querySelector('[value=claude]').click(); document.querySelector('#dialog [data-close]').click()");
    await js("document.querySelector('.account [data-act=more]').click()"); assert.equal(await js("document.querySelectorAll('.menu button').length"), 6); await js("document.querySelectorAll('.menu button')[2].click()"); assert.ok(await js("document.querySelector('.stats') !== null")); await js("document.querySelector('#dialog [data-close]').click()");
    await js("document.querySelector('#skills').click()"); await until("document.querySelectorAll('.skill-card').length > 200"); await js("{ const s = document.querySelector('#skills-search'); s.value = 'postgres'; s.dispatchEvent(new Event('input')); }"); await until("document.querySelectorAll('.skill-card').length < 20"); await js("document.querySelector('.skill-card').click(); document.querySelector('#dialog [data-close]').click(); document.querySelector('#skills-back').click()");
    await js("document.dispatchEvent(new KeyboardEvent('keydown', { ctrlKey: true, code: 'KeyK', bubbles: true }))"); assert.ok(await js("document.querySelector('#palette').open")); await js("document.querySelector('#palette').close()"); assert.equal(await js("/undefined|NaN|\\[object/.test(document.body.innerText)"), false);
  }
  await js("document.querySelector('#privacy').click()"); assert.ok(await js("document.body.classList.contains('private')")); await js("document.querySelector('#privacy').click()");
});
test('защита окна: чужие адреса и скрипты не открываются', async () => { assert.equal(await js("window.open('https://example.com') === null"), true); assert.equal(await js("typeof require + typeof process"), 'undefinedundefined'); await js("(() => { const s = document.createElement('script'); s.textContent = 'window.evil = 1'; document.body.append(s); })()"); assert.equal(await js('window.evil === undefined'), true); errors = errors.filter((e) => !/Content Security Policy/.test(e)); await assert.rejects(call('switchProfile', '../x'), /fox:missing:/); });
test('второй запуск не открывает вторую программу', async () => { const second = spawn(packed || electron, packed ? [] : ['-r', path.join(__dirname, 'hook.js'), project], { env, stdio: 'ignore' }); const code = await Promise.race([new Promise((r) => second.on('exit', () => r('exit'))), wait(8000)]); assert.equal(code, 'exit'); });
test('после перезапуска всё на месте', { timeout: 40000 }, async () => { const names = (await call('listProfiles')).map((p) => p.email).sort(); await wait(300); await stop(); await launch(); assert.deepEqual((await call('listProfiles')).map((p) => p.email).sort(), names); assert.equal((await find('b@x.y')).isActive, true); assert.equal((await find('main@x.y')).main, true); });
test('в окне не было ошибок', () => assert.deepEqual(errors, []));
