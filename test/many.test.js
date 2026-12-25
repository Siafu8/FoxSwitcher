// Большой набор без окна: npm run test:many. Каждый скил каталога, каждая подпись и сотни случайных ответов программ.
// Сети нет, настоящие аккаунты и папки не читаются: всё лежит во временной папке.
'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), vm = require('node:vm');
const cli = require('../src/cli'), library = require('../src/skills'), { drawLevel } = require('../src/tray');
const { Store, identity, matchProfile, packBackup, openBackup, events } = require('../src/store');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fox много ')), dir = (name) => { const d = path.join(tmp, name); fs.mkdirSync(d, { recursive: true }); return d; };
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let seed = 20261225; const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, pick = (list) => list[Math.floor(rand() * list.length)], int = (a, b) => a + Math.floor(rand() * (b - a + 1));
const vault = { seal: (raw) => Buffer.from(raw).toString('base64'), open: (text) => Buffer.from(text, 'base64').toString() };

const BROKEN = /\uFFFD|undefined|\[object|<\/?[a-z]+>|Ð|Ñ.Ð/;
// ---------- Подписи ----------
const box = { window: {} }; vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'texts.js'), 'utf8'), box); const T = box.window.FOX_TEXTS, marks = (s) => (s.match(/\{\w\}/g) || []).sort().join();
const used = ['app.js', 'index.html'].map((f) => fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', f), 'utf8')).join('\n');
for (const key of new Set(Object.values(T).flatMap(Object.keys))) test(`подпись ${key}`, () => {
  for (const lang of ['ru', 'uk', 'en']) { const text = T[lang][key]; assert.ok(typeof text === 'string' && text.length, `нет в ${lang}`); assert.ok(!BROKEN.test(text) && text === text.trim() && !text.includes('  '), `${lang}: ${text}`); assert.equal(marks(text), marks(T.ru[key]), `${lang}: подстановки`); }
  assert.ok(!/[ыъэё]/i.test(T.uk[key]), T.uk[key]); assert.ok(!/[іїєґ]/i.test(T.ru[key]), T.ru[key]); assert.ok(!/[а-яіїєґ]/i.test(T.en[key]), T.en[key]);
  assert.ok(used.includes(`'${key}'`) || used.includes(`"${key}"`) || /^(cat_|pack_|e_)/.test(key), 'подпись нигде не используется');
});

// ---------- Ответы Codex ----------
for (let i = 0; i < 70; i++) test(`codex: случайный ответ ${i + 1}`, () => {
  const win = () => { const kind = int(0, 9); if (kind === 0) return null; return { usedPercent: pick([rand() * 100, 0, 100, 140, -5, '37.5', null, undefined, 'x', NaN]), windowDurationMins: pick([300, 10080, 60, null, '300', 0]), resetsAt: pick([1798000000 + int(0, 1e6), 1798000000000, null, 0, '1798000000', 'скоро', undefined]) }; };
  const bucket = () => ({ primary: win(), secondary: win(), limitName: pick([undefined, 'Spark']) }), codex = bucket(), other = bucket();
  const answer = pick([{ rateLimits: codex }, { rateLimits: bucket(), rateLimitsByLimitId: { codex, other } }, { rateLimitsByLimitId: { codex } }]), got = cli.codexWindows(answer), want = [codex.primary, codex.secondary].filter(Boolean);
  assert.equal(got.length, want.length); for (const w of got) { assert.ok(w.usedPercent >= 0 && w.usedPercent <= 100); assert.ok(w.resetAt === null || new Date(w.resetAt).getFullYear() >= 2026, String(w.resetAt)); }
  assert.deepEqual(got.map((w) => w.usedPercent).sort(), want.map((w) => Math.max(0, Math.min(100, Number(w.usedPercent) || 0))).sort()); if (got.length === 2) assert.ok((got[0].durationMinutes || 1e9) <= (got[1].durationMinutes || 1e9));
  for (const x of cli.codexExtra(answer)) { assert.ok(x.label === 'Spark' || x.label === 'other'); assert.ok(x.usedPercent >= 0 && x.usedPercent <= 100, `отдельный лимит ${x.usedPercent}`); }
});
[[undefined, 0], [null, 0], [{}, 0], [{ rateLimits: null }, 0], [{ rateLimitsByLimitId: {} }, 0], [{ rateLimitsByLimitId: { codex: null } }, 0], [{ rateLimits: { primary: {} } }, 1], ['текст', 0], [[], 0], [{ rateLimits: 5 }, 0]].forEach(([answer, n], i) => test(`codex: пустой или странный ответ ${i + 1}`, () => { assert.equal(cli.codexWindows(answer).length, n); assert.deepEqual(cli.codexExtra(answer), []); assert.equal(cli.codexStats(answer), null); }));
test('codex: отдельный лимит без данных не роняет разбор', () => assert.deepEqual(cli.codexExtra({ rateLimitsByLimitId: { spark: null, codex: {} } }), []));

// ---------- Ответы Claude ----------
for (let i = 0; i < 50; i++) test(`claude: случайный отчёт ${i + 1}`, () => {
  const rows = Array.from({ length: int(0, 6) }, () => ({ kind: pick(['session', 'weekly_all', 'weekly_model', 'новый']), group: pick(['session', 'weekly', undefined, 'other']), percent: pick([rand() * 100, 0, 130, -1, null, '40', 'x']), resets_at: pick(['2026-12-26T10:00:00Z', null]), scope: pick([undefined, null, { model: { display_name: 'Opus' } }, { surface: { display_name: 'Design' } }, {}]) }));
  const line = JSON.stringify({ usage_report: { rate_limits: { limits: rows } } }), junk = () => pick(['', '{"type":"system"}', 'usage_report {', '{"usage_report":', 'текст usage_report', '{"usage_report":null}']);
  const report = cli.usageReport([junk(), junk(), line, junk()].join(pick(['\n', '\r\n']))), { windows, extra } = cli.claudeWindows(report); assert.equal(windows.length + extra.length, rows.length);
  assert.equal(windows.length, rows.filter((r) => ['session', 'weekly_all'].includes(r.kind) && !r.scope?.model && !r.scope?.surface).length); for (const w of [...windows, ...extra]) { assert.ok(w.usedPercent >= 0 && w.usedPercent <= 100); assert.ok([300, 10080].includes(w.durationMinutes)); } for (const x of extra) assert.ok(x.label);
});
[undefined, null, {}, { rate_limits: {} }, { rate_limits: { limits: 'x' } }, { rate_limits: { limits: null } }, { rate_limits: { limits: [null] } }].forEach((r, i) => test(`claude: странный отчёт ${i + 1}`, () => assert.deepEqual(cli.claudeWindows(r), { windows: [], extra: [] })));

// ---------- Ошибки входа ----------
for (const text of ['Authentication required', 'Please sign in again', 'signed in again', 'log in again', 'login again', 'Your refresh token was already used', 'token expired', 'Token has been revoked', 'token is invalid', 'Unauthorized', 'HTTP 401', '401 Unauthorized', 'error: 401: no access', 'access token could not be refreshed: token_expired']) test(`ошибка входа: ${text}`, () => assert.ok(cli.isAuthError(text)));
for (const text of ['', undefined, null, 'network error', 'timeout after 4010 ms', 'HTTP 500', 'rate limit reached', 'port 14012', 'server overloaded', 'HTTP 403 region', 'connection reset']) test(`не ошибка входа: ${text}`, () => assert.ok(!cli.isAuthError(text)));

// ---------- Поиск приложения ----------
const store = (name, exe) => `C:\\Program Files\\WindowsApps\\OpenAI.${name}_26.12.1.0_x64__2p2nqsd0c76g0\\app\\${exe}`;
[[store('Codex', 'ChatGPT.exe'), 'OpenAI.Codex_2p2nqsd0c76g0!App'], [store('Codex', 'Codex.exe'), 'OpenAI.Codex_2p2nqsd0c76g0!App'], [store('ChatGPT-Desktop', 'ChatGPT.exe'), 'OpenAI.ChatGPT-Desktop_2p2nqsd0c76g0!App'], ['C:\\Users\\u\\AppData\\Local\\Programs\\Codex\\Codex.exe', null], ['D:\\Мои программы\\ChatGPT\\ChatGPT.exe', null],
  ['D:\\Games\\MyCodex\\Codex.exe'], ['C:\\Users\\u\\AppData\\Local\\OpenAI\\Codex\\bin\\1\\codex.exe'], ['C:\\Tools\\codex.exe'], ['C:\\x\\Codex\\bin\\Codex.exe'], ['C:\\ChatGPT\\ChatGPT.exe.bak'], [null], ['C:\\Users\\u\\Codex\\notes\\ChatGPT.exe'], [store('Codex', 'helper.exe')]].forEach(([file, appId], i) => test(`приложение ${i + 1}: ${file}`, () => {
  const got = cli.pickCodexApp([{ ProcessId: 9, ParentProcessId: 1, ExecutablePath: file }]); if (appId === undefined) assert.equal(got, null); else assert.deepEqual(got, { pid: 9, file, appId });
}));
for (let i = 0; i < 12; i++) test(`приложение: главный процесс среди ${i + 2}`, () => { const main = int(100, 999), list = [{ ProcessId: main, ParentProcessId: 4, ExecutablePath: store('Codex', 'ChatGPT.exe') }]; for (let k = 0; k <= i; k++) list.push({ ProcessId: 1000 + k, ParentProcessId: pick(list).ProcessId, ExecutablePath: store('Codex', 'ChatGPT.exe') }); list.sort(() => rand() - .5); assert.equal(cli.pickCodexApp(list).pid, main); });

// ---------- Кто вошёл ----------
const token = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
for (let i = 0; i < 40; i++) test(`вход: сочетание ${i + 1}`, () => {
  const email = pick(['a@x.y', 'Имя@почта.укр', null, 'very.long+tag@sub.domain.example']), id = pick(['acc-1', null]), inner = pick(['acc-2', null]), plan = pick(['plus', 'pro', 'team', null]), where = pick(['id_token', 'access_token']);
  const raw = `${pick(['', ' \n'])}${JSON.stringify({ tokens: { [where]: token({ ...(email ? { [pick(['email', 'preferred_username'])]: email } : {}), 'https://api.openai.com/auth': { chatgpt_account_id: inner, chatgpt_plan_type: plan } }), account_id: id }, extra: 1 })}`;
  assert.deepEqual(identity(raw), { type: 'chatgpt', email, accountId: id || inner, plan });
});
['', 'x', 'null', '[]', '5', '"строка"', '{}', '{"tokens":null}', '{"tokens":{}}', '{"OPENAI_API_KEY":null}', '{"OPENAI_API_KEY":""}', null, undefined].forEach((raw, i) => test(`вход: мусор ${i + 1}`, () => assert.equal(identity(raw), null)));
['{"tokens":{"id_token":"нет точек"}}', '{"tokens":{"id_token":"a.b.c"}}', '{"tokens":{"id_token":5}}', `{"tokens":{"id_token":"${token(null)}"}}`, `{"tokens":{"id_token":"${token([1])}"}}`].forEach((raw, i) => test(`вход: испорченный токен ${i + 1}`, () => { const who = identity(raw); assert.equal(who.type, 'chatgpt'); assert.equal(who.email, null); }));
for (let i = 0; i < 40; i++) test(`поиск своего аккаунта ${i + 1}`, () => {
  const list = Array.from({ length: int(1, 9) }, (_, k) => ({ id: k, provider: pick(['codex', undefined, 'claude']), email: pick(['a@x.y', 'B@x.y', null]), accountId: pick(['h', 't', null]) })), who = { email: pick(['A@x.y', 'b@x.y', null]), accountId: pick(['h', 't', null]) }, low = (s) => (s || '').toLowerCase(), got = matchProfile(list, who);
  if (!got) { assert.ok(!list.some((p) => p.provider !== 'claude' && who.accountId && p.accountId === who.accountId && low(p.email) === low(who.email))); return; }
  assert.notEqual(got.provider, 'claude'); if (got.accountId && who.accountId) assert.equal(got.accountId, who.accountId); if (got.email && who.email) assert.equal(low(got.email), low(who.email)); assert.ok((who.accountId && got.accountId === who.accountId) || (who.email && low(got.email) === low(who.email)));
});

// ---------- Уведомления и история ----------
for (let a = 0; a <= 100; a += 10) for (const b of [0, 35, 45, 89, 91, 100]) test(`уведомление: было ${a}% потрачено, стало ${b}%`, () => {
  const w = (usedPercent) => [{ durationMinutes: 300, usedPercent }, { durationMinutes: 10080, usedPercent: 50 }], got = events(w(a), w(b)).map((e) => e.kind), want = []; if (a <= 90 && b > 90) want.push('low'); if (a > 85 && b <= 40) want.push('reset'); assert.deepEqual(got, want);
});
for (let i = 0; i < 20; i++) test(`история: серия замеров ${i + 1}`, () => {
  const s = new Store(dir(`история ${i}`), vault); const save = s.saveHistory.bind(s); s.saveHistory = () => {}; let now = 1.79e12, used = 0; const all = [], step = pick([3, 10, 60, 600]) * 60000;
  for (let k = 0; k < 60; k++) { now += step; if (rand() < .4) used = rand() < .1 ? 0 : Math.min(100, used + int(0, 12)); s.record('p', [{ durationMinutes: 300, usedPercent: used }, { durationMinutes: 10080, usedPercent: 7 }], now); all.push({ t: now, s: used }); }
  save(); const list = s.history.p; assert.deepEqual(list.at(-1), { t: now, s: used, w: 7 }); assert.ok(list.every((x, k) => !k || x.t > list[k - 1].t)); assert.ok(list[0].t >= now - 15 * 864e5);
  for (const x of all.filter((y) => y.t >= list[0].t)) { const before = list.filter((y) => y.t <= x.t).at(-1), next = list.find((y) => y.t >= x.t); assert.ok(before.s === x.s || next.s === x.s, 'значение потеряно'); } assert.deepEqual(new Store(s.root, vault).history, s.history);
});

// ---------- Файлы ----------
for (const id of ['../x', '..', '.', '', 'a/b', 'a\\b', 'C:', 'x y', 'имя', 'a\0b', '%2e%2e', 'con.x']) test(`папка аккаунта: ${JSON.stringify(id)} не принимается`, () => assert.throws(() => new Store(tmp, vault).home(id)));
const BAD = ['../вышел.txt', '..\\вышел.txt', 'a/../../вышел.txt', 'a\\..\\..\\вышел.txt', 'C:/вышел.txt', 'C:\\вышел.txt', '/вышел.txt', '\\\\server\\share\\x', '\\\\?\\C:\\x', 'SKILL.md:поток', 'a/b:c', 'nul', 'a/CON', 'x. ', 'x.'];
BAD.forEach((file, i) => test(`установка: опасное имя файла ${JSON.stringify(file)}`, async () => {
  const outer = dir(`опасно ${i}`), root = path.join(outer, 'skills'); fs.mkdirSync(root); const data = Buffer.from('x'), skill = { id: 'bad', repo: 'a/b', sha: '0'.repeat(40), dir: '', files: [['SKILL.md', library.blobSha(data)], [file, library.blobSha(data)]] };
  await assert.rejects(library.install(skill, [root], { get: async () => ({ ok: true, arrayBuffer: async () => data }) }), { code: 'path' }); assert.deepEqual(fs.readdirSync(outer), ['skills']); assert.deepEqual(fs.readdirSync(root), []);
}));
['../x', '..', 'a/b', 'a\\b', '', '.git', ' x', 'C:x', 'a..b', null].forEach((id) => test(`установка: опасное имя скила ${JSON.stringify(id)}`, () => assert.rejects(library.install({ id, files: [] }, [tmp], {}), { code: 'path' })));
[['подменённый файл', async () => ({ ok: true, arrayBuffer: async () => Buffer.from('другое') }), 'changed'], ['нет файла', async () => ({ ok: false, status: 404 }), 'offline'], ['нет сети', async () => { throw new Error('ENOTFOUND'); }, 'offline']].forEach(([name, get, code], i) => test(`установка: ${name}, на диске ничего не меняется`, async () => {
  const root = dir(`сбой ${i}`); fs.mkdirSync(path.join(root, 's')); fs.writeFileSync(path.join(root, 's', 'SKILL.md'), 'старое'); fs.writeFileSync(path.join(root, 's', library.MARK), '{}'); const skill = { id: 's', repo: 'a/b', sha: '0'.repeat(40), dir: 'd', files: [['SKILL.md', library.blobSha(Buffer.from('x'))]] };
  await assert.rejects(library.install(skill, [root], { get }), { code }); assert.equal(fs.readFileSync(path.join(root, 's', 'SKILL.md'), 'utf8'), 'старое'); assert.equal(fs.readdirSync(root).length, 1);
}));
test('установка: чужой скил с тем же именем не перезаписывается', async () => { const root = dir('чужой'); fs.mkdirSync(path.join(root, 's')); await assert.rejects(library.install({ id: 's', files: [] }, [root], {}), { code: 'exists' }); });
[['---\nname: a\ndescription: b\n---', 'a', 'b'], ['---\r\nname: a\r\ndescription: b\r\n---\r\n', 'a', 'b'], ['\uFEFF---\nname: a\ndescription: b\n---', 'a', 'b'], ['---\nname: "a"\ndescription: \'b c\'\n---', 'a', 'b c'], ['---\nname: a\ndescription: >\n  один\n  два\n---', 'a', 'один два'], ['---\nname: a\ndescription: |-\n  один\n  два\nlicense: MIT\n---', 'a', 'один два'], ['---\ndescription: b: c\nname: a\n---', 'a', 'b: c'], ['---\nname: a\n---\ndescription: нет', 'a', ''], ['просто текст', '', ''], ['', '', ''], ['---\nname: a\ndescription: b', '', ''], ['---\nname: a\ndescription:\n  перенос\n---', 'a', 'перенос'], ['---\nname:   a  \ndescription:\n---', 'a', ''], ['---\nmy-name: x\nname: a\ndescription: b # c\n---', 'a', 'b # c']].forEach(([text, name, description], i) => test(`описание скила: вид ${i + 1}`, () => { const f = path.join(tmp, `описание ${i}.md`); fs.writeFileSync(f, text); assert.deepEqual(library.describe(f), { name, description, old: false }); }));

// ---------- Копия с паролем ----------
['12345678', 'пароль на русском', 'пробел в конце ', '🦊🦊🦊🦊', '"кавычки\'\\', 'x'.repeat(300)].forEach((password, i) => test(`копия: пароль ${i + 1}`, () => {
  const accounts = Array.from({ length: i * 3 }, (_, k) => ({ raw: `{"n":${k}}`, label: `Аккаунт ${k}`, color: '#ff8a1f' })), text = packBackup(accounts, password), file = JSON.parse(text); assert.deepEqual(openBackup(file, password), accounts); assert.ok(!text.includes('Аккаунт')); assert.throws(() => openBackup(file, `${password}x`));
  for (const key of [['salt', 'iv', 'tag', 'data'][i % 4]]) { const bytes = Buffer.from(file[key], 'base64'); bytes[0] ^= 1; if (bytes.length > 0) assert.throws(() => openBackup({ ...file, [key]: bytes.toString('base64') }, password), key); }
}));

// ---------- Полоска в трее ----------
for (const size of [16, 20, 24, 32, 48]) for (const left of [null, 0, 1, 7, 14, 15, 33, 50, 77, 99, 100, 130, -4]) test(`трей: ${size} точек, осталось ${left}`, () => {
  const base = Buffer.alloc(size * size * 4, 0x40), out = drawLevel(base, size, left); assert.equal(out.length, base.length); if (left === null) { assert.deepEqual(out, base); return; } assert.ok(base.every((v) => v === 0x40), 'исходную картинку менять нельзя');
  const row = (y) => Array.from({ length: size }, (_, x) => [...out.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)].join()), bottom = row(size - 1), grey = '105,93,85,255', full = bottom.filter((p) => p !== grey).length, want = Math.round(size * Math.max(0, Math.min(100, left)) / 100);
  assert.equal(full, left > 0 ? Math.max(1, want) : 0); assert.ok(bottom.slice(0, full).every((p) => p === (left < 15 ? '82,90,255,255' : '31,138,255,255'))); assert.deepEqual(row(0), Array(size).fill('64,64,64,64'));
});
