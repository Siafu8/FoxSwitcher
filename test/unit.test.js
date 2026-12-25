'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const cli = require('../src/cli'), skills = require('../src/skills'), tray = require('../src/tray');
const { Store, identity, matchProfile, packBackup, openBackup, events, writeAtomic } = require('../src/store');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fox тест ')), dir = (name) => { const d = path.join(tmp, name); fs.mkdirSync(d, { recursive: true }); return d; };
const FAKE = dir('fake'), codex = path.join(__dirname, 'fakes', 'codex.cmd'), claude = path.join(__dirname, 'fakes', 'claude.cmd');
const token = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
const login = (email, id = `acc-${email}`, plan = 'plus') => JSON.stringify({ OPENAI_API_KEY: null, tokens: { id_token: token({ email, 'https://api.openai.com/auth': { chatgpt_account_id: id, chatgpt_plan_type: plan } }), access_token: 'a', refresh_token: 'r1', account_id: id } });
const vault = { seal: (raw) => Buffer.from(raw).toString('base64'), open: (text) => Buffer.from(text, 'base64').toString() };
const accounts = (data) => fs.writeFileSync(path.join(FAKE, 'accounts.json'), JSON.stringify(data));
before(() => { process.env.FAKE_DIR = FAKE; });
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const home = (name, raw) => { const d = dir(`home ${name}`); if (raw) fs.writeFileSync(path.join(d, 'auth.json'), raw); return d; };

// ---------- Codex ----------
test('codex: лимиты, статистика, запас сбросов', async () => {
  accounts({ 'a@x.y': { s: 30, w: 55.5, plan: 'pro', resets: 2, extra: 'spark' } });
  const r = await cli.codexStatus(home('a', login('a@x.y')), { file: codex });
  assert.deepEqual(r.windows.map((w) => [w.durationMinutes, w.usedPercent]), [[300, 30], [10080, 55.5]]);
  assert.equal(r.plan, 'pro'); assert.equal(r.resets, 2); assert.equal(r.stats.tokensTotal, 5e6); assert.equal(r.extra[0].label, 'spark');
  assert.ok(new Date(r.windows[0].resetAt) > new Date());
});
test('codex: только недельное окно', async () => { accounts({ 'a@x.y': { s: null, w: 10, plan: 'free' } }); const r = await cli.codexStatus(home('a2', login('a@x.y')), { file: codex }); assert.equal(r.windows.length, 1); });
test('codex: без входа ошибка auth', () => assert.rejects(cli.codexStatus(home('empty'), { file: codex }), { code: 'auth' }));
test('codex: вход истёк, один раз продлевается', async () => { accounts({ 'a@x.y': { s: 1, w: 2, plan: 'plus', expired: 'once' } }); const r = await cli.codexStatus(home('a3', login('a@x.y')), { file: codex }); assert.equal(r.windows.length, 2); });
test('codex: отозванный вход ошибка auth', async () => { accounts({ 'a@x.y': { s: 1, w: 2, plan: 'plus', expired: true } }); await assert.rejects(cli.codexStatus(home('a4', login('a@x.y')), { file: codex }), { code: 'auth' }); });
test('codex: зависшая программа снимается по времени', async () => { accounts({ 'a@x.y': { hang: true } }); await assert.rejects(cli.codexStatus(home('a5', login('a@x.y')), { file: codex, timeout: 1500 }), { code: 'timeout' }); });
test('codex: ключ API без лимитов', async () => { const r = await cli.codexStatus(home('key', '{"OPENAI_API_KEY":"sk-test"}'), { file: codex }); assert.equal(r.account.type, 'apiKey'); assert.deepEqual(r.windows, []); });
test('codex: нет программы', () => assert.rejects(cli.codexStatus(tmp, { file: null }), { code: 'no-codex' }));
test('codex: вход пишет auth.json, отказ даёт login', async () => {
  const h = home('login'); fs.writeFileSync(path.join(FAKE, 'next-login.json'), login('n@x.y')); await cli.codexLogin(h, { file: codex }); assert.equal(identity(fs.readFileSync(path.join(h, 'auth.json'), 'utf8')).email, 'n@x.y');
  fs.rmSync(path.join(FAKE, 'next-login.json')); await assert.rejects(cli.codexLogin(h, { file: codex }), { code: 'login' });
});
test('чужие ключи не попадают в программу', () => {
  Object.assign(process.env, { OPENAI_API_KEY: 'x', ANTHROPIC_API_KEY: 'x', CLAUDE_CONFIG_DIR: 'x' });
  const env = cli.codexEnv('H'); assert.equal(env.CODEX_HOME, 'H'); assert.ok(!('OPENAI_API_KEY' in env) && !('ANTHROPIC_API_KEY' in env)); assert.ok(!('CLAUDE_CONFIG_DIR' in cli.claudeEnv(null)));
  for (const k of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR']) delete process.env[k];
});

// ---------- Claude ----------
test('claude: лимиты, отдельная модель, доплата', async () => {
  const h = dir('claude a'); fs.writeFileSync(path.join(h, 'fake-login.json'), JSON.stringify({ email: 'c@x.y', org: 'o1', plan: 'max', s: 20, w: 60 }));
  const r = await cli.claudeStatus(h, { file: claude }); assert.deepEqual(r.windows.map((w) => [w.durationMinutes, w.usedPercent]), [[300, 20], [10080, 60]]); assert.equal(r.extra[0].label, 'Opus'); assert.equal(r.account.email, 'c@x.y'); assert.equal(r.plan, 'max'); assert.equal(r.credits.used, 250);
});
test('claude: нет отчёта, вход остаётся рабочим', async () => { const h = dir('claude b'); fs.writeFileSync(path.join(h, 'fake-login.json'), JSON.stringify({ email: 'c@x.y', noReport: true })); const r = await cli.claudeStatus(h, { file: claude }); assert.deepEqual(r.windows, []); });
test('claude: без входа ошибка auth', () => assert.rejects(cli.claudeStatus(dir('claude c'), { file: claude }), { code: 'auth' }));
test('claude: вход в окне закрывается сам', { timeout: 20000 }, async () => { const h = dir('claude d'); fs.writeFileSync(path.join(FAKE, 'next-claude.json'), '{"email":"z@x.y","s":1,"w":1}'); await cli.claudeLogin(h, { file: claude }); assert.ok(fs.existsSync(path.join(h, 'fake-login.json'))); });
test('claude: мусор в отчёте не ломает разбор', () => { assert.equal(cli.usageReport('x\n{"usage_report":\n'), null); assert.deepEqual(cli.claudeWindows({ rate_limits: null }), { windows: [], extra: [] }); });

// ---------- Поиск приложения ----------
const P = 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1218.1.0_x64__2p2nqsd0c76g0\\app\\';
test('приложение: ChatGPT.exe из магазина', () => assert.deepEqual(cli.pickCodexApp([{ ProcessId: 5, ParentProcessId: 4, ExecutablePath: `${P}ChatGPT.exe` }, { ProcessId: 4, ParentProcessId: 1, ExecutablePath: `${P}ChatGPT.exe` }]), { pid: 4, file: `${P}ChatGPT.exe`, appId: 'OpenAI.Codex_2p2nqsd0c76g0!App' }));
test('приложение: консольный codex.exe не трогаем', () => assert.equal(cli.pickCodexApp([{ ProcessId: 7, ParentProcessId: 1, ExecutablePath: 'C:\\Users\\u\\AppData\\Local\\OpenAI\\Codex\\bin\\ab12\\codex.exe' }, { ProcessId: 8, ParentProcessId: 1, ExecutablePath: null }]), null));
test('приложение: чужая программа с похожим именем', () => assert.equal(cli.pickCodexApp([{ ProcessId: 7, ParentProcessId: 1, ExecutablePath: 'D:\\Games\\MyCodex\\Game\\Codex.exe' }]), null));
test('переменная Windows ставится и убирается', { skip: process.platform !== 'win32' }, async () => {
  const name = 'FOXSWITCHER_TEST_VAR', value = 'C:\\Папка с пробелом & $x "q"'; await cli.setUserVariable(name, value); assert.equal(await cli.readUserVariable(name), value); await cli.setUserVariable(name, null); assert.equal(await cli.readUserVariable(name), null); await assert.rejects(cli.setUserVariable('a b', 'x'), { code: 'name' });
});

// ---------- Аккаунты на диске ----------
test('вход: почта, номер, тариф, ключ, мусор', () => { assert.deepEqual(identity(login('a@x.y', 'id1', 'team')), { type: 'chatgpt', email: 'a@x.y', accountId: 'id1', plan: 'team' }); assert.equal(identity('{"OPENAI_API_KEY":"sk-1"}').type, 'api_key'); for (const bad of ['', '{', '{}', 'null', '[]', '{"tokens":{}}']) assert.equal(identity(bad), null); });
test('одна почта, два пространства: разные аккаунты', () => { const list = [{ id: 1, email: 'a@x.y', accountId: 'home' }, { id: 2, email: 'A@x.y', accountId: 'team' }, { id: 3, provider: 'claude', email: 'a@x.y' }]; assert.equal(matchProfile(list, { email: 'a@x.y', accountId: 'team' }).id, 2); assert.equal(matchProfile(list, { email: 'a@x.y', accountId: 'new' }), null); assert.equal(matchProfile([{ id: 9, email: 'a@x.y' }], { email: 'a@x.y', accountId: 'q' }).id, 9); });
test('хранилище: запись, копия, битый файл', () => {
  const root = dir('store'), s = new Store(root, vault), p = s.add({ email: 'a@x.y' }); s.patch(p.id, { label: 'Работа' }); s.setActive('codex', p.id);
  fs.writeFileSync(path.join(root, 'profiles.json'), '{битый'); const again = new Store(root, vault); assert.equal(again.profiles.length, 1); assert.equal(again.active.codex, p.id); assert.throws(() => s.home('../x'));
  assert.equal(fs.readdirSync(root).filter((f) => f.includes('.tmp')).length, 0);
});
test('хранилище: открытый вход прячется, папки без записи находятся', () => {
  const root = dir('recover'), s = new Store(root, vault); fs.mkdirSync(path.join(root, 'profiles', '111-aaaa'), { recursive: true }); fs.writeFileSync(path.join(root, 'profiles', '111-aaaa', 'auth.json'), login('lost@x.y'));
  assert.equal(s.recover(), 1); assert.equal(s.profiles[0].email, 'lost@x.y'); assert.ok(!fs.existsSync(s.plain('111-aaaa'))); assert.equal(identity(s.readAuth('111-aaaa')).email, 'lost@x.y'); assert.equal(s.recover(), 0);
});
test('копии входов: не больше десяти', () => { const s = new Store(dir('backups'), vault); for (let i = 0; i < 14; i++) { s.backup('x'); fs.renameSync(path.join(s.root, 'backups', fs.readdirSync(path.join(s.root, 'backups')).filter((f) => !f.includes('-n')).at(-1)), path.join(s.root, 'backups', `auth-before-switch-0-n${String(i).padStart(2, '0')}.dpapi`)); } s.backup('y'); assert.equal(fs.readdirSync(path.join(s.root, 'backups')).length, 10); });
test('история: ровные участки сжимаются, старое уходит', () => {
  const s = new Store(dir('history'), vault), now = Date.now(), w = (a) => [{ durationMinutes: 300, usedPercent: a }, { durationMinutes: 10080, usedPercent: 5 }];
  s.record('p', w(9), now - 20 * 864e5); for (let i = 0; i < 100; i++) s.record('p', w(10), now - (100 - i) * 6e4); s.record('p', w(11), now); assert.ok(s.history.p.length < 10, String(s.history.p.length)); assert.equal(s.history.p.at(-1).s, 11); assert.ok(s.history.p[0].t > now - 16 * 864e5);
});
test('копия с паролем: открывается только своим', () => { const text = packBackup([{ raw: login('a@x.y'), label: 'Дом' }], 'пароль-123'); assert.ok(!text.includes('refresh') && !text.includes('a@x.y')); const file = JSON.parse(text); assert.equal(openBackup(file, 'пароль-123')[0].label, 'Дом'); assert.throws(() => openBackup(file, 'другой')); file.data = `A${file.data.slice(1)}`; assert.throws(() => openBackup(file, 'пароль-123')); });
test('уведомления: мало осталось, лимит вернулся, без повторов', () => { const w = (u) => [{ durationMinutes: 300, usedPercent: u }]; assert.equal(events(w(80), w(93))[0].kind, 'low'); assert.equal(events(w(93), w(95)).length, 0); assert.equal(events(w(97), w(2))[0].kind, 'reset'); assert.equal(events([], w(95)).length, 0); assert.equal(events(w(50), w(2)).length, 0); });
test('запись файла целиком', () => { const f = path.join(dir('atomic'), 'sub', 'f.txt'); writeAtomic(f, '1'); writeAtomic(f, '2'); assert.equal(fs.readFileSync(f, 'utf8'), '2'); assert.deepEqual(fs.readdirSync(path.dirname(f)), ['f.txt']); });

// ---------- Skills ----------
const files = { 'SKILL.md': '---\nname: demo-skill\ndescription: >-\n  First line\n  second line\n---\nBody', 'scripts/a b.js': 'run()' };
const skill = (over = {}) => ({ id: 'demo-skill', repo: 'o/r', sha: 'c0', dir: 'skills/demo', files: Object.entries(files).map(([f, t]) => [f, skills.blobSha(Buffer.from(t)), t.length]), ...over });
const net = (change = {}) => async (url) => { const f = decodeURIComponent(url.split('/skills/demo/')[1]); return new Response({ ...files, ...change }[f] ?? '', { status: f in files ? 200 : 404 }); };
const rm = async (d) => fs.rmSync(d, { recursive: true });
test('skills: ставится в обе папки, читается, удаляется', async () => {
  const roots = [path.join(tmp, 's1'), path.join(tmp, 's2')]; await skills.install(skill(), roots, { get: net() });
  for (const r of roots) { assert.equal(fs.readFileSync(path.join(r, 'demo-skill', 'scripts', 'a b.js'), 'utf8'), 'run()'); const [s] = skills.list(r); assert.equal(s.name, 'demo-skill'); assert.equal(s.description, 'First line second line'); assert.equal(s.ours, true); assert.equal(fs.readdirSync(r).length, 1); }
  await skills.install(skill(), roots, { get: net() }); assert.equal(await skills.remove('demo-skill', roots, rm), 2); await assert.rejects(skills.remove('demo-skill', roots, rm), { code: 'missing' });
});
test('skills: подмена файла не проходит', async () => { const r = path.join(tmp, 's3'); await assert.rejects(skills.install(skill(), [r], { get: net({ 'scripts/a b.js': 'evil()' }) }), { code: 'changed' }); assert.ok(!fs.existsSync(path.join(r, 'demo-skill'))); });
test('skills: нет сети, папка чистая', async () => { const r = path.join(tmp, 's4'); await assert.rejects(skills.install(skill(), [r], { get: async () => { throw new Error('net'); } }), { code: 'offline' }); assert.ok(!fs.existsSync(path.join(r, 'demo-skill'))); });
test('skills: чужую папку не перезаписываем', async () => { const r = path.join(tmp, 's5'); fs.mkdirSync(path.join(r, 'demo-skill'), { recursive: true }); fs.writeFileSync(path.join(r, 'demo-skill', 'SKILL.md'), 'mine'); await assert.rejects(skills.install(skill(), [r], { get: net() }), { code: 'exists' }); assert.equal(fs.readFileSync(path.join(r, 'demo-skill', 'SKILL.md'), 'utf8'), 'mine'); });
test('skills: выход за папку запрещён', async () => { const bad = '../../evil.txt', get = async () => new Response('x'); await assert.rejects(skills.install(skill({ files: [[bad, skills.blobSha(Buffer.from('x')), 1]] }), [path.join(tmp, 's6')], { get }), { code: 'path' }); await assert.rejects(skills.install(skill({ id: '..\\x' }), [tmp], { get }), { code: 'path' }); await assert.rejects(skills.remove('..', [tmp], rm), { code: 'path' }); });

// ---------- Каталог ----------
const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'skills.json'), 'utf8'));
test('каталог: 200+ разных, поля на месте', () => {
  assert.ok(catalog.skills.length >= 200); assert.equal(new Set(catalog.skills.map((s) => s.id)).size, catalog.skills.length);
  for (const s of catalog.skills) { assert.match(s.id, /^[a-z0-9][a-z0-9._-]*$/i, s.id); assert.match(s.sha, /^[0-9a-f]{40}$/, s.id); for (const k of ['ru', 'uk', 'en', 'title', 'cat', 'repo', 'dir']) assert.ok(s[k] || (k === 'dir' && s[k] === ''), `${s.id}.${k}`); assert.ok(s.files.some(([f]) => f === 'SKILL.md'), s.id); for (const [f, sha] of s.files) { assert.match(sha, /^[0-9a-f]{40}$/); assert.ok(!f.split('/').includes('..') && !path.isAbsolute(f) && !/[<>:"|?*\\]/.test(f), `${s.id}/${f}`); assert.ok(`C:/Users/user-name/.agents/skills/${s.id}/${f}`.length < 250, `${s.id}/${f}`); } }
  for (const p of catalog.packs) for (const id of p.ids) assert.ok(catalog.skills.some((s) => s.id === id), id);
});

// ---------- Тексты и трей ----------
test('тексты: три языка, одинаковые ключи и подстановки', () => { global.window = {}; require('../src/ui/texts.js'); const T = global.window.FOX_TEXTS; for (const l of ['uk', 'en']) { assert.deepEqual(Object.keys(T[l]).sort(), Object.keys(T.ru).sort()); for (const k of Object.keys(T.ru)) assert.deepEqual((T[l][k].match(/\{\w\}/g) || []).sort(), (T.ru[k].match(/\{\w\}/g) || []).sort(), `${l}.${k}`); } });
test('тексты: все ключи из интерфейса есть', () => { const T = global.window.FOX_TEXTS.ru, code = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'app.js'), 'utf8'), html = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'index.html'), 'utf8'); const used = [...code.matchAll(/\bt\('([\w-]+)'/g), ...html.matchAll(/data-(?:t|tip)="([\w-]+)"/g)].map((m) => m[1]); assert.ok(used.length > 80); assert.deepEqual([...new Set(used.filter((k) => !(k in T)))], []); });
test('трей: полоска показывает остаток и краснеет', () => { const size = 16, base = Buffer.alloc(size * size * 4, 9), px = (b, x, y) => [...b.subarray((y * size + x) * 4, (y * size + x) * 4 + 3)]; const half = tray.drawLevel(base, size, 50); assert.deepEqual(px(half, 2, 15), [0x1f, 0x8a, 0xff]); assert.deepEqual(px(half, 12, 15), [0x69, 0x5d, 0x55]); assert.deepEqual(px(tray.drawLevel(base, size, 5), 0, 15), [0x52, 0x5a, 0xff]); assert.equal(tray.drawLevel(base, size, null), base); });
