'use strict';
const { app, BrowserWindow, ipcMain, dialog, safeStorage, Tray, Menu, nativeImage, screen, shell, Notification } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const cli = require('./cli');
const library = require('./skills');
const { trayImage, dotImage } = require('./tray');
const { Store, writeAtomic, readText, identity, matchProfile, packBackup, openBackup, events } = require('./store');

const DEMO = process.argv.includes('--demo');
const HIDDEN = process.argv.includes('--hidden');
const VERSION = app.getVersion();
// Отдельная папка данных нужна для проверок: настоящий Codex, переменные Windows и корзину такой запуск не трогает.
const ISOLATED = Boolean(process.env.FOXSWITCHER_DATA);
const CLAUDE_VARIABLE = ISOLATED ? 'FOXSWITCHER_TEST_DIR' : 'CLAUDE_CONFIG_DIR';
const trash = (dir) => (ISOLATED ? fs.promises.rm(dir, { recursive: true, force: true }) : shell.trashItem(dir));
const COLORS = ['#ff8a1f', '#34d1a6', '#b48bff', '#ffd45c', '#ff7fa8', '#8fdc5a', '#5fd0e8'];
if (process.env.FOXSWITCHER_DATA) app.setPath('userData', path.resolve(process.env.FOXSWITCHER_DATA));
else if (DEMO) app.setPath('userData', path.join(app.getPath('temp'), 'foxswitcher-demo'));
app.setAppUserModelId('com.codexswitcher.app');

const codexHome = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const codexAuth = () => path.join(codexHome(), 'auth.json');
const claudeHome = () => path.join(os.homedir(), '.claude');
const agentSkills = () => path.join(os.homedir(), '.agents', 'skills');
const fail = cli.fail;

let store = null, win = null, tray = null, quitting = false, demo = null, loginRun = null, officialStamp = -1;
const terminals = new Set(); // аккаунты, у которых сейчас открыта консоль Codex

// ---------- Очередь: программы Codex и Claude запускаются по одной ----------
let tail = Promise.resolve();
const queue = (work) => { const next = tail.then(work, work); tail = next.catch(() => {}); return next; };

// ---------- Codex ----------
function prepareHome(id) {
  const home = store.home(id), config = path.join(home, 'config.toml');
  fs.mkdirSync(home, { recursive: true });
  if (!fs.existsSync(config)) writeAtomic(config, 'cli_auth_credentials_store = "file"\n');
  return home;
}
// Вход мог поменять сам Codex: сохраняем свежую копию и отмечаем, кто сейчас активен.
function syncCodex(force = false) {
  let stamp = -1; try { stamp = fs.statSync(codexAuth()).mtimeMs; } catch { /* входа нет */ }
  if (!force && stamp === officialStamp) return;
  officialStamp = stamp;
  const raw = readText(codexAuth()), who = raw && identity(raw); if (!who) return;
  const key = who.accountId || who.email; let p = matchProfile(store.profiles, who);
  if (!p) { if (store.settings.ignored === key) return; p = store.add({ provider: 'codex', name: who.email, email: who.email, accountId: who.accountId, plan: who.plan, authType: who.type, authStatus: 'connected' }); }
  if (store.readAuth(p.id) !== raw) { fs.rmSync(store.plain(p.id), { force: true }); store.saveAuth(p.id, raw); }
  if (!p.email || !p.accountId) store.patch(p.id, { email: p.email || who.email, accountId: p.accountId || who.accountId });
  store.setActive('codex', p.id);
}
function officialAuthMode() { const mode = (readText(path.join(codexHome(), 'config.toml')) || '').match(/^\s*cli_auth_credentials_store\s*=\s*"(\w+)"/m); return mode ? mode[1] : 'file'; }

async function readCodex(p) {
  const active = store.active.codex === p.id;
  if (active) { syncCodex(true); try { return await cli.codexStatus(codexHome(), { version: VERSION }); } finally { syncCodex(true); } }
  const raw = store.readAuth(p.id); if (!raw) throw fail('auth', 'not signed in');
  const home = prepareHome(p.id); if (!terminals.has(p.id)) writeAtomic(store.plain(p.id), raw);
  try { return await cli.codexStatus(home, { version: VERSION }); } finally { if (!terminals.has(p.id)) store.collect(p.id); }
}

// ---------- Claude ----------
const claudeDir = (p) => p.home || claudeHome();
const readClaude = (p) => cli.claudeStatus(p.home || null, { cwd: app.getPath('userData') });

// ---------- Обновление ----------
function refresh(id) {
  return queue(async () => {
    const p = store.get(id); if (!p) throw fail('missing');
    const now = new Date().toISOString();
    try {
      const r = p.provider === 'claude' ? await readClaude(p) : await readCodex(p);
      const fresh = store.get(id); if (!fresh) return null;
      const windows = r.windows.length ? r.windows : fresh.windows || [], news = r.windows.length ? events(fresh.windows, r.windows) : [];
      store.patch(id, { email: r.account.email || fresh.email || null, accountId: r.account.id || fresh.accountId || null, plan: r.plan || fresh.plan || null, windows, extra: r.extra || [], analytics: r.stats || fresh.analytics || null, resets: r.resets || 0, credits: r.credits || null, authStatus: 'connected', usageError: r.windows.length || r.account.type === 'apiKey' ? null : 'limits', lastUpdatedAt: r.windows.length ? now : fresh.lastUpdatedAt || null, checkedAt: now });
      store.record(id, r.windows); news.forEach((n) => tell(store.get(id), n));
    } catch (error) {
      const auth = error.code === 'auth', known = p.lastUpdatedAt || p.authStatus === 'connected';
      store.patch(id, { ...(auth ? { authStatus: known ? 'reauth_required' : 'not_connected' } : {}), usageError: error.code && /^[a-z-]+$/.test(error.code) ? error.code : 'server', checkedAt: now });
    }
    changed(); return shown(store.get(id));
  });
}
async function refreshAll() { for (const p of [...store.profiles].sort((a, b) => isActive(b) - isActive(a))) if (store.get(p.id)) await refresh(p.id); }
const isActive = (p) => (p.provider === 'claude' ? store.active.claude : store.active.codex) === p.id;

// Активные обновляем чаще, остальные реже. Claude сам ограничивает частоту запросов отчёта.
let lastRound = 0;
function tick() {
  const now = Date.now(), visible = win?.isVisible() && !win.isMinimized(), due = (p, minutes) => now - new Date(p.checkedAt || 0).getTime() > minutes * 60000;
  if (now - lastRound < 20000) return; lastRound = now;
  syncCodex();
  // Пустой лимит вернулся по часам: говорим сразу, не дожидаясь проверки.
  for (const p of store.profiles) for (const w of p.windows || []) if (w.resetAt && w.usedPercent > 85 && new Date(w.resetAt).getTime() <= now && !w.told) { w.told = true; tell(p, { kind: 'reset', window: w }); refresh(p.id).catch(() => {}); return; }
  const next = store.profiles.filter((p) => p.authStatus === 'connected').find((p) => due(p, isActive(p) ? (p.provider === 'claude' ? 10 : visible ? 3 : 10) : visible ? 20 : 60));
  if (next) refresh(next.id).catch(() => {}); else drawTray();
}

// ---------- Переключение ----------
function switchTo(id) {
  return queue(async () => {
    const p = store.get(id); if (!p) throw fail('missing');
    if (p.provider === 'claude') { await cli.setUserVariable(CLAUDE_VARIABLE, p.home || null); store.setActive('claude', id); return { ...shown(p), terminal: true }; }
    if (officialAuthMode() === 'keyring') throw fail('keyring');
    syncCodex(true);
    if (!store.readAuth(id)) throw fail('auth', 'not signed in');
    const running = store.settings.restartCodex && !ISOLATED ? await cli.findCodexApp().catch(() => null) : null;
    if (running) await cli.closeApp(running);
    try {
      syncCodex(true); // Codex мог продлить вход, пока закрывался
      const raw = store.readAuth(id), current = readText(codexAuth());
      if (current) store.backup(current);
      writeAtomic(codexAuth(), raw); store.setSettings({ ignored: null }); store.setActive('codex', id); syncCodex(true);
    } finally { if (running) cli.openApp(running); }
    return { ...shown(store.get(id)), appRestarted: Boolean(running) };
  }).then((result) => { changed(); refresh(id).catch(() => {}); return result; });
}

async function login(id) {
  const p = store.get(id); if (!p) throw fail('missing');
  loginRun?.abort(); const run = (loginRun = new AbortController());
  if (p.provider === 'claude') { fs.mkdirSync(claudeDir(p), { recursive: true }); await cli.claudeLogin(p.home || null); return refresh(id); }
  const home = prepareHome(id); fs.rmSync(store.plain(id), { force: true });
  await cli.codexLogin(home, { signal: run.signal });
  const raw = readText(store.plain(id)), who = raw && identity(raw); if (!who) throw fail('login');
  store.setSettings({ ignored: null });
  const twin = matchProfile(store.profiles.filter((x) => x.id !== id), who), target = twin || p;
  store.saveAuth(target.id, raw); fs.rmSync(store.plain(id), { force: true });
  if (twin) { store.patch(twin.id, { authStatus: 'connected' }); if (p.label && !twin.label) store.patch(twin.id, { label: p.label, color: p.color }); if (!p.email) { fs.rmSync(store.home(id), { recursive: true, force: true }); store.drop(id); } }
  else store.patch(id, { email: who.email, name: who.email, accountId: who.accountId, plan: who.plan || p.plan, authType: who.type, authStatus: 'connected' });
  if (store.active.codex === target.id) writeAtomic(codexAuth(), raw);
  changed(); return refresh(target.id);
}

async function openTerminal(id) {
  const p = store.get(id); if (!p) throw fail('missing');
  if (p.provider === 'claude') { const file = cli.findClaude(); if (!file) throw fail('no-claude'); cli.terminal(file, [], cli.claudeEnv(p.home || null)).then(() => refresh(id)).catch(() => {}); return true; }
  const file = cli.findCodex(); if (!file) throw fail('no-codex');
  if (store.active.codex === id) { cli.terminal(file, [], cli.codexEnv(codexHome())).catch(() => {}); return true; }
  if (terminals.has(id)) throw fail('open');
  await queue(async () => { const raw = store.readAuth(id); if (!raw) throw fail('auth', 'not signed in'); prepareHome(id); writeAtomic(store.plain(id), raw); terminals.add(id); });
  cli.terminal(file, [], cli.codexEnv(store.home(id))).catch(() => {}).finally(() => { terminals.delete(id); store.collect(id); refresh(id).catch(() => {}); });
  return true;
}

// Настройки основной папки Claude можно взять с собой. Вход и история не копируются.
const CLAUDE_SETTINGS = ['settings.json', 'CLAUDE.md', 'keybindings.json', 'skills', 'agents', 'commands', 'rules'];
// fs.cpSync роняет программу на путях с кириллицей, поэтому копируем через fs.promises.
const copy = (from, to) => fs.promises.cp(from, to, { recursive: true, dereference: true });
async function create({ provider = 'codex', label = '', color, current = false, copySettings = false } = {}) {
  const clean = String(label).trim().slice(0, 40), tint = COLORS.includes(color) ? color : COLORS[store.profiles.length % COLORS.length];
  if (provider !== 'claude') return shown(store.add({ provider: 'codex', name: clean || null, label: clean || null, color: tint, authStatus: 'not_connected' }));
  if (current && store.profiles.some((p) => p.provider === 'claude' && !p.home)) throw fail('exists');
  const p = store.add({ provider: 'claude', label: clean || null, color: tint, home: null, authStatus: 'not_connected' });
  if (!current) {
    const home = path.join(store.home(p.id), 'claude'); fs.mkdirSync(home, { recursive: true });
    if (copySettings) for (const name of CLAUDE_SETTINGS) { const from = path.join(claudeHome(), name); if (fs.existsSync(from)) try { await copy(from, path.join(home, name)); } catch { /* занятый файл не мешает аккаунту */ } }
    store.patch(p.id, { home });
  }
  return shown(store.get(p.id));
}

async function removeProfile(id) {
  const p = store.get(id); if (!p) throw fail('missing');
  const kind = p.provider === 'claude' ? 'claude' : 'codex', others = store.profiles.some((x) => x.id !== id && (x.provider === 'claude' ? 'claude' : 'codex') === kind);
  if (terminals.has(id)) throw fail('open');
  if (isActive(p) && others && p.home !== null) throw fail('active');
  if (kind === 'claude' && isActive(p) && p.home) await cli.setUserVariable(CLAUDE_VARIABLE, null);
  if (kind === 'codex' && isActive(p)) store.setSettings({ ignored: p.accountId || p.email });
  if (fs.existsSync(store.home(id))) await trash(store.home(id));
  if (isActive(p)) store.setActive(kind, null);
  store.drop(id); changed(); return true;
}

// ---------- Импорт и копия ----------
let pendingImport = null; // файл, который ждёт пароля
async function importLogin(password, again) {
  let file = again ? pendingImport : null; pendingImport = null;
  if (!file) { const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'dontAddToRecent'], filters: [{ name: 'auth.json, копия FoxSwitcher', extensions: ['json'] }] }); if (r.canceled) return null; file = r.filePaths[0]; }
  if (fs.statSync(file).size > 20e6) throw fail('format');
  const text = readText(file); let json; try { json = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw fail('format'); }
  let entries;
  if (json.format === 'foxswitcher-backup') { if (!password) { pendingImport = file; return { needPassword: true }; } try { entries = openBackup(json, password); } catch { throw fail('password'); } }
  else if (json.format === 'codex-switcher-backup') entries = (json.accounts || []).map((a) => { try { return { raw: safeStorage.decryptString(Buffer.from(a.auth, 'base64')), label: a.metadata?.label }; } catch { return null; } }).filter(Boolean);
  else entries = [{ raw: text }];
  let added = 0;
  for (const e of entries) { const who = identity(e.raw); if (!who || matchProfile(store.profiles, who)) continue; const p = store.add({ provider: 'codex', name: who.email, label: e.label || null, color: e.color || COLORS[store.profiles.length % COLORS.length], email: who.email, accountId: who.accountId, plan: who.plan, authType: who.type, authStatus: 'connected' }); store.saveAuth(p.id, e.raw); added++; }
  if (!added) throw fail(entries.some((e) => identity(e.raw)) ? 'exists' : 'format');
  changed(); refreshAll().catch(() => {}); return { added };
}
async function exportLogins(password) {
  if (String(password || '').length < 8) throw fail('short');
  const accounts = store.profiles.filter((p) => p.provider !== 'claude').map((p) => ({ raw: store.readAuth(p.id), label: p.label, color: p.color })).filter((a) => a.raw); if (!accounts.length) throw fail('missing');
  const r = await dialog.showSaveDialog(win, { defaultPath: `foxswitcher-${new Date().toISOString().slice(0, 10)}.json`, filters: [{ name: 'FoxSwitcher', extensions: ['json'] }] }); if (r.canceled) return null;
  writeAtomic(r.filePath, packBackup(accounts, password)); return { count: accounts.length };
}

// ---------- Skills ----------
let catalog = null;
const skillCatalog = () => (catalog ||= JSON.parse(fs.readFileSync(path.join(__dirname, 'skills.json'), 'utf8')));
const claudeSkillRoots = () => [...new Set([claudeHome(), ...store.profiles.filter((p) => p.provider === 'claude').map(claudeDir)])].map((dir) => path.join(dir, 'skills'));
const roots = { codex: () => [agentSkills()], claude: claudeSkillRoots };
const allRoots = { codex: () => [agentSkills(), path.join(codexHome(), 'skills')], claude: claudeSkillRoots };
const targets = (list) => [...new Set(list)].filter((t) => roots[t]);
function skillState() {
  const out = {};
  for (const kind of ['codex', 'claude']) { const seen = new Map(); for (const root of allRoots[kind]()) for (const s of library.list(root)) if (!seen.has(s.id)) seen.set(s.id, s); out[kind] = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name)); }
  return out;
}
const publicCatalog = () => ({ built: skillCatalog().built, packs: skillCatalog().packs, skills: skillCatalog().skills.map(({ files, ...s }) => ({ ...s, count: files.length, scripts: files.filter(([f]) => /\.(sh|ps1|py|js|mjs|cjs|ts|rb|bat|cmd|exe)$/i.test(f)).length })) });
async function installSkills(ids, to) {
  const kinds = targets(to); if (!kinds.length) throw fail('target');
  let done = 0, error = null;
  for (const id of ids.slice(0, 40)) { const skill = skillCatalog().skills.find((s) => s.id === id); if (!skill) continue; try { await library.install(skill, kinds.flatMap((k) => roots[k]()), { trash }); done++; } catch (e) { error = e; if (e.code === 'offline') break; } }
  if (!done && error) throw error;
  return { done, failed: ids.length - done, state: skillState() };
}
async function importSkillFolder(to) {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'dontAddToRecent'] }); if (r.canceled) return null;
  const from = r.filePaths[0], list = fs.existsSync(path.join(from, 'SKILL.md')) ? [from] : fs.readdirSync(from, { withFileTypes: true }).filter((e) => e.isDirectory() && fs.existsSync(path.join(from, e.name, 'SKILL.md'))).map((e) => path.join(from, e.name));
  if (!list.length) throw fail('format'); let done = 0;
  for (const dir of list) for (const root of targets(to).flatMap((k) => roots[k]())) { const target = path.join(root, path.basename(dir)); if (fs.existsSync(target)) continue; await copy(dir, target); done++; }
  if (!done) throw fail('exists'); return { done: list.length, state: skillState() };
}

// ---------- Уведомления и трей ----------
const WORDS = {
  ru: { low: 'осталось меньше 10%', reset: 'лимит вернулся', short: '5 часов', long: 'неделя', open: 'Открыть FoxSwitcher', update: 'Обновить лимиты', quit: 'Выйти', left: 'осталось', empty: 'Аккаунтов пока нет' },
  uk: { low: 'лишилося менше 10%', reset: 'ліміт повернувся', short: '5 годин', long: 'тиждень', open: 'Відкрити FoxSwitcher', update: 'Оновити ліміти', quit: 'Вийти', left: 'лишилося', empty: 'Акаунтів поки немає' },
  en: { low: 'less than 10% left', reset: 'the limit is back', short: '5 hours', long: 'week', open: 'Open FoxSwitcher', update: 'Refresh limits', quit: 'Quit', left: 'left', empty: 'No accounts yet' },
};
const w = (key) => (WORDS[store?.settings.lang] || WORDS.ru)[key];
const title = (p) => p.label || (p.email || p.name || '').split('@')[0] || (p.provider === 'claude' ? 'Claude' : 'Codex');
const leftNow = (p) => { const list = (p.windows || []).map((x) => (x.resetAt && new Date(x.resetAt).getTime() <= Date.now() ? 100 : 100 - x.usedPercent)); return list.length ? Math.round(Math.min(...list)) : null; };
function tell(p, { kind, window: limit }) {
  if (!p || !Notification.isSupported() || !store.settings[kind === 'low' ? 'notifyLow' : 'notifyReset']) return;
  const note = new Notification({ title: title(p), body: `${limit.durationMinutes && limit.durationMinutes <= 1440 ? w('short') : w('long')}: ${w(kind)}`, icon: path.join(__dirname, '..', 'assets', 'foxswitch.png') });
  note.on('click', showWindow); note.show();
}
function showWindow() { if (!win || win.isDestroyed()) createWindow(); if (win.isMinimized()) win.restore(); win.show(); win.focus(); }

let trayKey = '';
async function drawTray() {
  if (!tray) return;
  const list = demo ? await demo.listProfiles() : store.profiles.map(shown), main = list.find((p) => p.isActive && p.provider !== 'claude') || list.find((p) => p.isActive), left = main ? leftNow(main) : null;
  const key = JSON.stringify([left, store.settings.lang, list.map((p) => [p.id, title(p), p.isActive, leftNow(p), p.color, p.authStatus])]); if (key === trayKey) return; trayKey = key;
  tray.setImage(trayImage(nativeImage, left)); tray.setToolTip(main ? `${title(main)}: ${left == null ? '—' : `${w('left')} ${left}%`}` : 'FoxSwitcher');
  const item = (p) => ({ label: `${title(p)}${leftNow(p) == null ? '' : `   ${leftNow(p)}%`}`, icon: dotImage(nativeImage, /^#[0-9a-f]{6}$/i.test(p.color || '') ? p.color : COLORS[0]), type: 'normal', enabled: !p.isActive && p.authStatus === 'connected', click: () => (demo ? demo.switchProfile(p.id).then(changed) : switchTo(p.id)).catch((e) => { showWindow(); win.webContents.send('fox:error', e.code || 'server'); }) });
  const group = (name, items) => (items.length ? [{ label: name, enabled: false }, ...items.map(item), { type: 'separator' }] : []);
  const menu = [...group('Codex', list.filter((p) => p.provider !== 'claude')), ...group('Claude', list.filter((p) => p.provider === 'claude'))];
  tray.setContextMenu(Menu.buildFromTemplate([...(menu.length ? menu : [{ label: w('empty'), enabled: false }, { type: 'separator' }]), { label: w('open'), click: showWindow }, { label: w('update'), click: () => !demo && refreshAll().catch(() => {}) }, { type: 'separator' }, { label: w('quit'), click: () => { quitting = true; app.quit(); } }]));
}

// ---------- Связь с окном ----------
function shown(p) { if (!p) return null; const { accountId, home, localStats, resetBank, products, accessToken, ...rest } = p; return { ...rest, provider: p.provider || 'codex', main: p.provider === 'claude' && !p.home, isActive: isActive(p) }; }
let changeTimer = null;
function changed() { clearTimeout(changeTimer); changeTimer = setTimeout(() => { if (win && !win.isDestroyed()) win.webContents.send('fox:change'); drawTray(); }, 60); }

const handlers = {
  list: () => { syncCodex(); return store.profiles.map(shown); },
  history: () => store.history,
  settings: () => ({ ...store.settings, version: VERSION }),
  'set-settings': (patch) => { const next = {}; for (const key of ['notifyReset', 'notifyLow', 'restartCodex', 'autostart']) if (typeof patch?.[key] === 'boolean') next[key] = patch[key]; if (WORDS[patch?.lang]) next.lang = patch.lang; if ('autostart' in next && app.isPackaged && !ISOLATED) app.setLoginItemSettings({ openAtLogin: next.autostart, args: ['--hidden'] }); store.setSettings(next); drawTray(); return { ...store.settings, version: VERSION }; },
  meta: (id, meta) => { const p = store.patch(id, { label: String(meta?.label || '').trim().slice(0, 40) || null, ...(COLORS.includes(meta?.color) ? { color: meta.color } : {}) }); changed(); return shown(p); },
  tools: () => ({ codex: Boolean(cli.findCodex()), claude: Boolean(cli.findClaude()), claudeMain: fs.existsSync(path.join(claudeHome(), '.credentials.json')) && !store.profiles.some((p) => p.provider === 'claude' && !p.home) }),
  create, login, refresh, switch: switchTo, open: openTerminal, remove: removeProfile,
  'refresh-all': async () => { await refreshAll(); return store.profiles.map(shown); },
  import: importLogin, export: exportLogins,
  catalog: publicCatalog, skills: skillState, 'skills-install': installSkills,
  'skills-remove': async (id, to) => { await library.remove(id, targets(to).flatMap((k) => allRoots[k]()), trash); return skillState(); },
  'skills-import': importSkillFolder,
  'skills-folder': async (kind) => { const dir = (roots[kind] || roots.codex)()[0]; fs.mkdirSync(dir, { recursive: true }); await shell.openPath(dir); return true; },
  link: async (url) => { const u = new URL(url); if (u.protocol !== 'https:' || !['github.com', 'claude.com', 'code.claude.com', 'learn.chatgpt.com'].includes(u.hostname)) throw fail('path'); await shell.openExternal(u.href); return true; },
};
for (const [name, work] of Object.entries(handlers)) ipcMain.handle(`fox:${name}`, async (event, ...args) => {
  if (!win || event.sender !== win.webContents) throw new Error('fox:path:');
  try { return await work(...args); } catch (error) { throw new Error(`fox:${/^[a-z-]+$/.test(error.code || '') ? error.code : 'server'}:${error.message}`); }
});
ipcMain.on('window:minimize', () => win?.minimize());
ipcMain.on('window:toggle-mode', () => (win?.isMaximized() ? win.unmaximize() : win?.maximize()));
ipcMain.on('window:close', () => win?.close());

function createWindow() {
  const area = screen.getPrimaryDisplay().workAreaSize, saved = store.settings.bounds, fits = saved && screen.getAllDisplays().some((d) => saved.x + 80 < d.workArea.x + d.workArea.width && saved.x + saved.width - 80 > d.workArea.x && saved.y >= d.workArea.y - 8 && saved.y + 60 < d.workArea.y + d.workArea.height);
  win = new BrowserWindow({
    width: Math.min(area.width - 40, 1320), height: Math.min(area.height - 40, 800), ...(fits ? saved : {}), minWidth: 900, minHeight: 620, title: 'FoxSwitcher', icon: path.join(__dirname, '..', 'assets', 'foxswitch.ico'),
    backgroundColor: '#0f1216', show: false, frame: false, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, additionalArguments: DEMO ? ['--fox-demo'] : [] },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.once('ready-to-show', () => { if (!HIDDEN || !tray) win.show(); });
  win.on('close', (event) => { if (!DEMO && !win.isMaximized() && !win.isMinimized()) store.setSettings({ bounds: win.getNormalBounds() }); if (!quitting && tray && !DEMO) { event.preventDefault(); win.hide(); } });
  win.on('show', () => { if (!DEMO) tick(); });
  win.loadFile(path.join(__dirname, 'ui', 'index.html'), DEMO ? { query: { demo: '1' } } : {});
}

if (!DEMO && !app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', showWindow);
  app.on('before-quit', () => { quitting = true; });
  app.on('window-all-closed', () => { if (!tray || DEMO) app.quit(); });
  app.whenReady().then(() => {
    store = new Store(app.getPath('userData'), { seal: (raw) => { if (!safeStorage.isEncryptionAvailable()) throw fail('vault'); return safeStorage.encryptString(raw).toString('base64'); }, open: (text) => safeStorage.decryptString(Buffer.from(text, 'base64')) });
    if (DEMO) demo = require('./ui/demo');
    createWindow();
    setImmediate(async () => {
      tray = new Tray(trayImage(nativeImage, null)); tray.setToolTip('FoxSwitcher'); tray.on('click', showWindow);
      if (demo) return drawTray();
      store.recover(); syncCodex(true);
      const claude = store.profiles.filter((p) => p.provider === 'claude');
      if (claude.length) { const dir = await cli.readUserVariable(CLAUDE_VARIABLE).catch(() => null); store.setActive('claude', claude.find((p) => (dir ? p.home === dir : !p.home))?.id || null); }
      changed(); refreshAll().catch(() => {}); setInterval(tick, 30000);
    });
  });
}
