// Аккаунты, настройки и история на диске. Входы Codex лежат зашифрованными средствами Windows.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomBytes, scryptSync, createCipheriv, createDecipheriv } = require('node:crypto');

function writeAtomic(target, content) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.tmp-${process.pid}-${randomBytes(3).toString('hex')}`, handle = fs.openSync(temp, 'w');
  try { fs.writeFileSync(handle, content); fs.fsyncSync(handle); } finally { fs.closeSync(handle); }
  for (let i = 0; ; i++) try { fs.renameSync(temp, target); return; } catch (error) { if (i > 4) { fs.rmSync(temp, { force: true }); throw error; } Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40); } // антивирус держит файл
}
const readJson = (file, valid = () => true) => { try { const value = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); return valid(value) ? value : null; } catch { return null; } };
const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };

// Кто хозяин входа. Нужны только почта, номер и тариф, сами токены дальше не идут.
function identity(raw) {
  let auth; try { auth = JSON.parse(raw); } catch { return null; }
  const claims = (token) => { try { return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) || {}; } catch { return {}; } };
  const tokens = auth?.tokens || {};
  if (tokens.access_token || tokens.id_token) {
    const info = claims(tokens.id_token || tokens.access_token), more = info['https://api.openai.com/auth'] || {};
    return { type: 'chatgpt', email: info.email || info.preferred_username || null, accountId: tokens.account_id || more.chatgpt_account_id || null, plan: more.chatgpt_plan_type || info.plan_type || null };
  }
  const key = auth?.OPENAI_API_KEY || auth?.openai_api_key;
  return key ? { type: 'api_key', email: null, accountId: `key-${createHash('sha256').update(key).digest('hex').slice(0, 12)}`, plan: null } : null;
}
const same = (a, b) => (a || '').toLowerCase() === (b || '').toLowerCase();
// Одна почта может быть и в личном, и в рабочем пространстве, поэтому сначала сверяем номер.
function matchProfile(profiles, who) {
  const codex = profiles.filter((p) => p.provider !== 'claude');
  return codex.find((p) => who.accountId && p.accountId === who.accountId && (!who.email || !p.email || same(p.email, who.email)))
    || codex.find((p) => who.email && same(p.email, who.email) && (!p.accountId || !who.accountId)) || null;
}

const newId = () => `${Date.now()}-${randomBytes(4).toString('hex')}`;

class Store {
  constructor(root, vault) {
    this.root = root; this.vault = vault;
    this.profiles = readJson(this.file('profiles.json'), Array.isArray) || readJson(this.file('profiles.json.bak'), Array.isArray) || [];
    this.settings = { notifyReset: true, notifyLow: true, restartCodex: true, autostart: false, lang: 'ru', ...readJson(this.file('settings.json')) };
    this.history = readJson(this.file('history.json')) || {};
    this.active = { codex: readText(this.file('active-profile'))?.trim() || null, claude: readText(this.file('active-claude'))?.trim() || null };
  }
  file(...parts) { return path.join(this.root, ...parts); }
  home(id) { if (!/^[\w-]+$/.test(id)) throw new Error('bad id'); return this.file('profiles', id); }
  get(id) { return this.profiles.find((p) => p.id === id) || null; }

  save() {
    const target = this.file('profiles.json');
    if (fs.existsSync(target)) try { fs.copyFileSync(target, `${target}.bak`); } catch { /* копия не обязательна */ }
    writeAtomic(target, JSON.stringify(this.profiles, null, 2));
  }
  add(profile) { const next = { id: newId(), createdAt: new Date().toISOString(), windows: [], extra: [], ...profile }; this.profiles.push(next); fs.mkdirSync(this.home(next.id), { recursive: true }); this.save(); return next; }
  patch(id, patch) { const p = this.get(id); if (!p) return null; Object.assign(p, patch); this.save(); return p; }
  drop(id) { this.profiles = this.profiles.filter((p) => p.id !== id); delete this.history[id]; this.save(); this.saveHistory(); }
  setActive(kind, id) { if (this.active[kind] === id) return; this.active[kind] = id; writeAtomic(this.file(kind === 'codex' ? 'active-profile' : 'active-claude'), id || ''); }
  setSettings(patch) { this.settings = { ...this.settings, ...patch }; writeAtomic(this.file('settings.json'), JSON.stringify(this.settings, null, 2)); }

  // ---------- Входы Codex ----------
  sealed(id) { return path.join(this.home(id), 'auth.dpapi'); }
  plain(id) { return path.join(this.home(id), 'auth.json'); }
  saveAuth(id, raw) { writeAtomic(this.sealed(id), this.vault.seal(raw)); }
  // Открытый файл остаётся только пока с ним работает сам Codex. Если он свежее, верим ему.
  collect(id) {
    const raw = readText(this.plain(id)); if (raw === null) return false;
    if (identity(raw)) this.saveAuth(id, raw);
    fs.rmSync(this.plain(id), { force: true }); return true;
  }
  readAuth(id) {
    const raw = readText(this.plain(id)); if (raw && identity(raw)) return raw;
    const sealed = readText(this.sealed(id)); if (!sealed) return null;
    try { return this.vault.open(sealed); } catch { return null; }
  }
  backup(raw) {
    const dir = this.file('backups'); writeAtomic(path.join(dir, `auth-before-switch-${new Date().toISOString().replace(/[:.]/g, '-')}.dpapi`), this.vault.seal(raw));
    const old = fs.readdirSync(dir).filter((f) => /^auth-before-switch-.*\.dpapi$/.test(f)).sort().slice(0, -10); for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
  }
  // Папки, которые остались от прошлых версий без записи в списке.
  recover() {
    let count = 0, folders = []; try { folders = fs.readdirSync(this.file('profiles'), { withFileTypes: true }).filter((e) => e.isDirectory() && /^[\w-]+$/.test(e.name)); } catch { return 0; }
    for (const { name } of folders) {
      this.collect(name); if (this.get(name)) continue;
      const raw = this.readAuth(name), who = raw && identity(raw); if (!who || (!who.email && !who.accountId) || matchProfile(this.profiles, who)) continue;
      this.profiles.push({ id: name, provider: 'codex', name: who.email, email: who.email, accountId: who.accountId, plan: who.plan, authStatus: 'connected', windows: [], createdAt: new Date().toISOString() }); count++;
    }
    if (count) this.save(); return count;
  }

  // ---------- История лимитов ----------
  record(id, windows, now = Date.now()) {
    if (!windows?.length) return;
    const short = windows.find((w) => w.durationMinutes && w.durationMinutes <= 1440), long = windows.find((w) => w !== short), list = (this.history[id] ||= []), point = { t: now, s: short ? short.usedPercent : null, w: long ? long.usedPercent : null };
    const last = list.at(-1), before = list.at(-2), equal = (a, b) => a && b && a.s === b.s && a.w === b.w;
    if (equal(last, point) && equal(before, point) && now - before.t < 45 * 60000) last.t = now; else list.push(point); // ровные участки не копим
    while (list.length && list[0].t < now - 15 * 864e5) list.shift();
    this.saveHistory();
  }
  saveHistory() { writeAtomic(this.file('history.json'), JSON.stringify(this.history)); }
}

// ---------- Копия входов с паролем ----------
function packBackup(accounts, password) {
  const salt = randomBytes(16), iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', scryptSync(password, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(accounts), 'utf8'), cipher.final()]);
  return JSON.stringify({ format: 'foxswitcher-backup', version: 2, createdAt: new Date().toISOString(), salt: salt.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') }, null, 2);
}
function openBackup(file, password) {
  const b = (key) => Buffer.from(file[key], 'base64'), d = createDecipheriv('aes-256-gcm', scryptSync(password, b('salt'), 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }), b('iv'));
  d.setAuthTag(b('tag')); return JSON.parse(Buffer.concat([d.update(b('data')), d.final()]).toString('utf8'));
}

// ---------- Уведомления ----------
// Возвращает, о чём сказать: остаток упал ниже 10% или почти пустой лимит вернулся.
function events(before = [], after = []) {
  const out = [], left = (w) => 100 - (w?.usedPercent || 0);
  for (const w of after) { const old = before.find((x) => x.durationMinutes === w.durationMinutes); if (!old) continue; if (left(old) >= 10 && left(w) < 10) out.push({ kind: 'low', window: w }); if (left(old) < 15 && left(w) >= 60) out.push({ kind: 'reset', window: w }); }
  return out;
}

module.exports = { Store, writeAtomic, readJson, readText, identity, matchProfile, packBackup, openBackup, events, newId };
