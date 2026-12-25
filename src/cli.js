// Всё общение с Codex и Claude Code идёт через их собственные программы.
// Codex: официальный app-server. Claude: `claude auth` и отчёт `/usage`.
// Здесь нет ни Electron, ни чтения токенов, поэтому модуль проверяется отдельно.
'use strict';
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const WIN = process.platform === 'win32';

// ---------- Поиск программ ----------
const isFile = (file) => { try { return fs.statSync(file).isFile(); } catch { return false; } };
const newestFirst = (files) => files.map((file) => ({ file, time: fs.statSync(file).mtimeMs })).sort((a, b) => b.time - a.time).map((x) => x.file);
const subfolders = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name)); } catch { return []; } };

function onPath(name, env = process.env) {
  // Ярлыки из WindowsApps пропускаем: они открывают приложение, а не консольную программу.
  const dirs = (env.PATH || env.Path || '').split(path.delimiter).filter((dir) => dir && !/WindowsApps/i.test(dir));
  const names = WIN ? [`${name}.exe`, `${name}.cmd`] : [name];
  for (const wanted of names) for (const dir of dirs) { const file = path.join(dir.replace(/^"|"$/g, ''), wanted); if (isFile(file)) return file; }
  return null;
}

function findCodex(env = process.env) {
  if (env.CODEX_CLI_PATH && isFile(env.CODEX_CLI_PATH)) return env.CODEX_CLI_PATH;
  const bundled = subfolders(path.join(env.LOCALAPPDATA || '', 'OpenAI', 'Codex', 'bin')).map((dir) => path.join(dir, 'codex.exe')).filter(isFile);
  return newestFirst(bundled)[0] || onPath('codex', env);
}

function findClaude(env = process.env) {
  if (env.CLAUDE_CLI_PATH && isFile(env.CLAUDE_CLI_PATH)) return env.CLAUDE_CLI_PATH;
  const native = path.join(env.USERPROFILE || os.homedir(), '.local', 'bin', WIN ? 'claude.exe' : 'claude');
  const found = onPath('claude', env) || (isFile(native) ? native : null);
  if (found) return found;
  // Запасной вариант: Claude Code, который приходит вместе с приложением Claude.
  const bundled = subfolders(path.join(env.LOCALAPPDATA || '', 'Claude-Data')).flatMap((dir) => subfolders(path.join(dir, 'claude-code'))).flatMap((version) => [version, ...subfolders(version)]).map((dir) => path.join(dir, 'claude.exe')).filter(isFile);
  return newestFirst(bundled)[0] || null;
}

// ---------- Запуск ----------
// Чужие ключи и папки не должны попасть в проверяемый аккаунт.
function cleanEnv(extra = {}) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) if (!/^(CLAUDE|ANTHROPIC|CODEX|OPENAI)/i.test(key)) env[key] = value;
  return { ...env, ...extra };
}
const codexEnv = (home) => cleanEnv({ CODEX_HOME: home });
const claudeEnv = (home) => cleanEnv(home ? { CLAUDE_CONFIG_DIR: home } : {});

const quote = (value) => `"${String(value).replace(/"/g, '""')}"`;
function start(file, args, options) {
  if (WIN && /\.(cmd|bat)$/i.test(file)) return spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${[file, ...args].map(quote).join(' ')}"`], { ...options, windowsVerbatimArguments: true });
  return spawn(file, args, options);
}
function kill(child) {
  if (!child || child.exitCode !== null || child.signalCode) return;
  if (WIN) execFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
  else child.kill();
}

function run(file, args, { env, cwd, timeout = 30000, signal } = {}) {
  return new Promise((resolve, reject) => {
    const child = start(file, args, { env, cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', late = null;
    const stop = (code) => { late = late || code; kill(child); };
    const timer = setTimeout(stop, timeout, 'timeout');
    signal?.addEventListener('abort', () => stop('cancelled'), { once: true });
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (code) => { clearTimeout(timer); if (late) reject(fail(late)); else resolve({ code, stdout, stderr }); });
  });
}
function fail(code, message = code) { const error = new Error(message); error.code = code; return error; }

// Открывает отдельное окно консоли и ждёт, пока его закроют.
function terminal(file, args, env, cwd = os.homedir()) {
  // Файл .cmd сам по себе оставил бы окно открытым навсегда, поэтому ему нужен свой cmd /c.
  const line = [file, ...args].map(quote).join(' '), command = /\.(cmd|bat)$/i.test(file) ? `cmd /d /s /c "${line}"` : line;
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"start "FoxSwitcher" /wait ${command}"`], { env, cwd, windowsHide: true, windowsVerbatimArguments: true, stdio: 'ignore' });
    child.on('error', reject); child.on('close', (code) => resolve(code));
  });
}

// ---------- Codex ----------
const iso = (seconds) => { const n = Number(seconds); if (!seconds || !Number.isFinite(n)) return null; return new Date(n < 1e11 ? n * 1000 : n).toISOString(); };

const percent = (value) => Math.max(0, Math.min(100, Number(value) || 0));

function codexWindows(result) {
  const bucket = result?.rateLimitsByLimitId?.codex || result?.rateLimits || {};
  return [bucket.primary, bucket.secondary].filter(Boolean).map((w) => ({
    durationMinutes: Number(w.windowDurationMins) || null,
    usedPercent: percent(w.usedPercent),
    resetAt: iso(w.resetsAt),
  })).sort((a, b) => (a.durationMinutes || 1e9) - (b.durationMinutes || 1e9));
}
function codexExtra(result) {
  return Object.entries(result?.rateLimitsByLimitId || {}).filter(([key, bucket]) => key !== 'codex' && bucket).flatMap(([key, bucket]) => [bucket.primary, bucket.secondary].filter(Boolean).map((w) => ({ label: bucket.limitName || key, usedPercent: percent(w.usedPercent), resetAt: iso(w.resetsAt), durationMinutes: Number(w.windowDurationMins) || null })));
}
function codexStats(result) {
  const s = result?.summary || {}; const pick = (...keys) => { for (const k of keys) if (s[k] != null) return Number(s[k]); return null; };
  const stats = { tokensTotal: pick('lifetimeTokens'), maximumTokens: pick('peakDailyTokens'), longestTaskSeconds: pick('longestRunningTurnSec'), currentStreak: pick('currentStreakDays'), longestStreak: pick('longestStreakDays') };
  return Object.values(stats).some((v) => v != null) ? stats : null;
}
const isAuthError = (message) => /authentication required|sign(ed)? in again|log ?in again|refresh token|token.*(expired|revoked|invalid)|unauthorized|\b401\b/i.test(message || '');

// Один короткий сеанс app-server: кто вошёл, лимиты, статистика.
function codexStatus(home, { file = findCodex(), timeout = 25000, version = '2.0.0' } = {}) {
  if (!file) return Promise.reject(fail('no-codex'));
  return new Promise((resolve, reject) => {
    const child = start(file, ['app-server'], { env: codexEnv(home), cwd: home, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const waiting = new Map(); let next = 0, buffer = '', done = false;
    const finish = (action, value) => { if (done) return; done = true; clearTimeout(timer); try { child.stdin.end(); } catch { /* уже закрыт */ } setTimeout(() => kill(child), 400); action(value); };
    const timer = setTimeout(() => finish(reject, fail('timeout')), timeout);
    const ask = (method, params) => new Promise((ok, no) => { const id = next++; waiting.set(id, { ok, no }); child.stdin.write(`${JSON.stringify({ id, method, params })}\n`); });
    child.stdin.on('error', () => {});
    child.on('error', (error) => finish(reject, error));
    child.on('close', () => finish(reject, fail('closed')));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffer += chunk; let cut;
      while ((cut = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, cut); buffer = buffer.slice(cut + 1);
        let message; try { message = JSON.parse(line); } catch { continue; }
        const wait = message.method ? null : waiting.get(message.id); if (!wait) continue;
        waiting.delete(message.id);
        if (message.error) wait.no(fail(isAuthError(message.error.message) ? 'auth' : 'server', message.error.message)); else wait.ok(message.result);
      }
    });
    (async () => {
      await ask('initialize', { clientInfo: { name: 'foxswitcher', title: 'FoxSwitcher', version } });
      child.stdin.write('{"method":"initialized"}\n');
      const { account } = await ask('account/read', { refreshToken: false });
      if (!account) throw fail('auth', 'not signed in');
      if (account.type !== 'chatgpt') return { account, windows: [], extra: [], stats: null };
      const stats = ask('account/usage/read', undefined).then(codexStats, () => null);
      const limits = await ask('account/rateLimits/read', undefined).catch(async (error) => {
        if (error.code !== 'auth') throw error;
        await ask('account/read', { refreshToken: true }); // один раз пробуем продлить вход
        return ask('account/rateLimits/read', undefined);
      });
      return { account, plan: account.planType || limits.rateLimits?.planType || null, windows: codexWindows(limits), extra: codexExtra(limits), resets: Number(limits.rateLimitResetCredits?.availableCount) || 0, stats: await stats };
    })().then((value) => finish(resolve, value), (error) => finish(reject, error));
  });
}

// `codex login` сам открывает браузер и завершается, когда вход готов.
function codexLogin(home, { file = findCodex(), timeout = 10 * 60000, signal } = {}) {
  if (!file) return Promise.reject(fail('no-codex'));
  return run(file, ['login'], { env: codexEnv(home), cwd: home, timeout, signal }).then((r) => { if (r.code !== 0) throw fail('login', r.stderr.trim().split(/\r?\n/).pop() || 'login failed'); });
}

// ---------- Claude ----------
const WINDOW_MINUTES = { session: 300, weekly: 10080 };
function claudeWindows(report) {
  const rows = report?.rate_limits?.limits; if (!Array.isArray(rows)) return { windows: [], extra: [] };
  const windows = [], extra = [];
  for (const row of rows.filter(Boolean)) {
    const item = { usedPercent: percent(row.percent), resetAt: row.resets_at || null, durationMinutes: WINDOW_MINUTES[row.group] || (row.kind === 'session' ? 300 : 10080) };
    const label = row.scope?.model?.display_name || row.scope?.surface?.display_name;
    if (label || !['session', 'weekly_all'].includes(row.kind)) extra.push({ ...item, label: label || row.kind }); else windows.push(item);
  }
  return { windows, extra };
}
function usageReport(stdout) {
  for (const line of stdout.split(/\r?\n/)) { if (!line.includes('usage_report')) continue; try { const item = JSON.parse(line); if (item.usage_report) return item.usage_report; } catch { /* не JSON */ } }
  return null;
}

async function claudeStatus(home, { file = findClaude(), cwd = os.tmpdir(), timeout = 45000 } = {}) {
  if (!file) throw fail('no-claude');
  const env = claudeEnv(home), auth = await run(file, ['auth', 'status', '--json'], { env, cwd, timeout: 20000 });
  let who; try { who = JSON.parse(auth.stdout.slice(auth.stdout.indexOf('{'))); } catch { throw fail('server', 'claude auth status'); }
  if (!who.loggedIn) throw fail('auth', 'not signed in');
  // Отчёт /usage считается на месте и не тратит сообщения.
  const report = await run(file, ['-p', '/usage', '--output-format', 'stream-json', '--verbose', '--no-session-persistence'], { env, cwd, timeout }).then((r) => usageReport(r.stdout), () => null);
  const extraUsage = report?.rate_limits?.extra_usage;
  return { account: { email: who.email || null, id: who.orgId || null, name: who.orgName || null }, plan: who.subscriptionType || null, method: who.authMethod, ...claudeWindows(report), credits: extraUsage?.is_enabled ? { used: extraUsage.used_credits, limit: extraUsage.monthly_limit, currency: extraUsage.currency || 'USD' } : null };
}
async function claudeLogin(home, { file = findClaude() } = {}) {
  if (!file) throw fail('no-claude');
  await terminal(file, ['auth', 'login'], claudeEnv(home));
}

// ---------- Windows ----------
// Без UTF-8 пути с кириллицей приходят искажёнными.
const powershell = (script, env) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${script}`], { env: env || process.env, timeout: 20000 });

// Приложение Codex сейчас называется ChatGPT.exe, раньше называлось Codex.exe.
const APP_PATH = /[\\/](OpenAI\.(?:Codex|ChatGPT)[^\\/]*)[\\/].*[\\/](?:ChatGPT|Codex)\.exe$|[\\/](?:Programs[\\/])?(?:Codex|ChatGPT)[\\/](?:Codex|ChatGPT)\.exe$/;
function pickCodexApp(list) {
  const ours = list.filter((p) => p.ExecutablePath && APP_PATH.test(p.ExecutablePath) && !/[\\/]bin[\\/]/i.test(p.ExecutablePath));
  if (!ours.length) return null;
  const ids = new Set(ours.map((p) => p.ProcessId)), main = ours.find((p) => !ids.has(p.ParentProcessId)) || ours[0];
  const folder = main.ExecutablePath.match(/WindowsApps[\\/]([^\\/_]+)_[^\\/]*__([a-z0-9]+)[\\/]/i);
  return { pid: main.ProcessId, file: main.ExecutablePath, appId: folder ? `${folder[1]}_${folder[2]}!App` : null };
}
async function findCodexApp() {
  if (!WIN) return null;
  const { stdout } = await powershell("Get-CimInstance Win32_Process -Filter \"Name='ChatGPT.exe' OR Name='Codex.exe'\" | Select-Object ProcessId,ParentProcessId,ExecutablePath | ConvertTo-Json -Compress");
  if (!stdout.trim()) return null;
  const parsed = JSON.parse(stdout); return pickCodexApp(Array.isArray(parsed) ? parsed : [parsed]);
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function closeApp(app) {
  await run('taskkill.exe', ['/PID', String(app.pid)], { timeout: 8000 }).catch(() => {});
  for (let i = 0; i < 15 && alive(app.pid); i++) await pause(200);
  if (alive(app.pid)) await run('taskkill.exe', ['/PID', String(app.pid), '/T', '/F'], { timeout: 8000 }).catch(() => {});
  for (let i = 0; i < 25 && alive(app.pid); i++) await pause(200);
  if (alive(app.pid)) throw fail('busy');
}
function openApp(app) {
  const child = app.appId ? spawn('explorer.exe', [`shell:AppsFolder\\${app.appId}`], { detached: true, stdio: 'ignore' }) : spawn(app.file, [], { detached: true, stdio: 'ignore', env: cleanEnv() });
  child.on('error', () => {}); child.unref();
}

// Переменная пользователя: её увидят новые терминалы и VS Code. null убирает её.
async function setUserVariable(name, value) {
  if (!/^[A-Z_][A-Z0-9_]*$/i.test(name)) throw fail('name');
  const r = await powershell("[Environment]::SetEnvironmentVariable($env:FOX_NAME, $(if ($env:FOX_VALUE) { $env:FOX_VALUE } else { $null }), 'User')", { ...process.env, FOX_NAME: name, FOX_VALUE: value || '' });
  if (r.code !== 0) throw fail('server', r.stderr.trim());
}
async function readUserVariable(name) {
  const r = await powershell("[Console]::Out.Write([Environment]::GetEnvironmentVariable($env:FOX_NAME, 'User'))", { ...process.env, FOX_NAME: name });
  return r.stdout || null;
}

module.exports = { findCodex, findClaude, cleanEnv, codexEnv, claudeEnv, run, terminal, codexStatus, codexLogin, codexWindows, codexExtra, codexStats, claudeStatus, claudeLogin, claudeWindows, usageReport, isAuthError, pickCodexApp, findCodexApp, closeApp, openApp, setUserVariable, readUserVariable, fail };
