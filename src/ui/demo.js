// Режим показа: выдуманные аккаунты вместо настоящих. Работает в браузере и по ключу --demo.
// Ничего не читает с диска, не ходит в сеть и не трогает Codex.
(() => {
  'use strict';
  const HOUR = 36e5, DAY = 864e5, MIN = 6e4, start = Date.now();
  let seed = 11; const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // used5 и usedW: сколько уже потрачено, speed: сколько процентов короткого окна уходит за час.
  const MADE = [
    { id: 'work', provider: 'codex', label: 'Работа', email: 'work@siafu.demo', plan: 'pro', color: '#ff8a1f', used5: 57, usedW: 41, reset5: 2.62, resetW: 3.35, speed: 22, tokens: 184.6e6, streak: 23, resets: 1 },
    { id: 'study', provider: 'codex', label: 'Учёба', email: 'study@siafu.demo', plan: 'plus', color: '#b48bff', used5: 92, usedW: 63, reset5: .78, resetW: 1.4, speed: 0, tokens: 67.9e6, streak: 2 },
    { id: 'games', provider: 'claude', label: 'Игры', email: 'games@siafu.demo', plan: 'max', color: '#34d1a6', used5: 24, usedW: 38, reset5: 3.7, resetW: 4.6, speed: 9, extra: [{ label: 'Opus', usedPercent: 52 }], main: true },
    { id: 'texts', provider: 'claude', label: 'Тексты', email: 'texts@siafu.demo', plan: 'pro', color: '#ff7fa8', used5: 6, usedW: 71, reset5: 4.4, resetW: 2.2, speed: 0 },
  ];
  // История за девять дней: рабочие часы, сбросы каждые пять часов и раз в неделю.
  const history = {};
  for (const p of MADE) {
    const points = [], last5 = start + p.reset5 * HOUR - 5 * HOUR, lastW = start + p.resetW * DAY - 7 * DAY;
    for (let t = start - 9 * DAY; t < start; t += t > start - 20 * HOUR ? 8 * MIN : 45 * MIN) {
      const cycle = Math.floor((t - last5) / (5 * HOUR)), into = (t - last5 - cycle * 5 * HOUR) / (5 * HOUR), hour = new Date(t).getHours();
      let s = null;
      if (p.used5 != null) {
        if (cycle >= 0) s = p.speed ? Math.max(0, p.used5 - p.speed * (start - t) / HOUR) : p.used5 * Math.min(1, into * 5 / Math.max(.4, 5 - p.reset5) * 1.35);
        else { const peak = hour < 8 ? 4 : 30 + ((cycle * 37 % 60) + 60) % 60; s = peak * Math.min(1, Math.max(0, into * 1.25 - .06)) ** 1.15; }
      }
      const days = (t - lastW) / DAY; let w;
      if (days >= 0) { const total = (start - lastW) / DAY, stairs = (x) => { const d = Math.floor(x), f = x - d; return d + Math.min(1, Math.max(0, f * 1.9 - .45)); }; w = p.usedW * Math.min(1, stairs(days) / Math.max(.01, stairs(total))); } else w = 38 + (7 + days) * 7;
      points.push({ t, s: s == null ? null : Math.round(s * 10) / 10, w: Math.round(Math.max(0, w) * 10) / 10 });
    }
    history[p.id] = points;
  }

  const active = { codex: 'work', claude: 'games' }; let settings = { notifyReset: true, notifyLow: true, restartCodex: true, autostart: false, version: '2.0.0' };
  const listeners = [], change = () => listeners.forEach((fn) => fn());
  const mark = (id) => { const s = catalog?.skills.find((x) => x.id === id); return { id, name: s?.title || id, description: s?.ru || '', ours: true }; };
  const installed = { codex: ['systematic-debugging', 'frontend-design', 'postgres'], claude: ['systematic-debugging', 'humanizer', 'gsap-core'] };
  let catalog = null;
  const loadCatalog = () => (catalog ? Promise.resolve(catalog) : new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'demo-skills.js'; s.onload = () => ok((catalog = window.FOX_SKILLS)); s.onerror = () => no(new Error('fox:offline:')); document.head.append(s); }));
  const state = () => ({ codex: installed.codex.map(mark), claude: installed.claude.map(mark) });

  function profile(p) {
    const hours = (Date.now() - start) / HOUR, windows = [], isActive = active[p.provider] === p.id;
    if (p.fresh) return { id: p.id, provider: p.provider, label: p.label, email: null, color: p.color, authStatus: 'not_connected', windows: [], isActive };
    const resetW = new Date(start + p.resetW * DAY).toISOString();
    if (p.used5 != null) windows.push({ durationMinutes: 300, usedPercent: Math.min(100, p.used5 + p.speed * hours), resetAt: new Date(start + p.reset5 * HOUR).toISOString() });
    windows.push({ durationMinutes: 10080, usedPercent: p.usedW, resetAt: resetW });
    return { id: p.id, provider: p.provider, main: p.main, label: p.label, color: p.color, email: p.email, plan: p.plan, authStatus: 'connected', windows, extra: (p.extra || []).map((x) => ({ ...x, durationMinutes: 10080, resetAt: resetW })), resets: p.resets || 0, isActive, lastUpdatedAt: new Date(p.seen || start - 4e4).toISOString(), analytics: p.tokens ? { tokensTotal: p.tokens, maximumTokens: p.tokens * .07, longestTaskSeconds: 2600 + p.tokens / 5e4, currentStreak: p.streak, longestStreak: Math.max(9, p.streak + 4) } : null };
  }
  const find = (id) => MADE.find((p) => p.id === id);

  const bridge = {
    listProfiles: async () => MADE.map(profile), history: async () => history, tools: async () => ({ codex: true, claude: true, claudeMain: false }),
    getSettings: async () => settings, setSettings: async (next) => (settings = { ...settings, ...next }), setMeta: async (id, meta) => { Object.assign(find(id), meta); change(); return profile(find(id)); },
    createProfile: async ({ provider, label, color }) => { const p = { id: `new-${Date.now()}`, provider, label: label || (provider === 'claude' ? 'Claude' : 'Codex'), fresh: true, color }; MADE.push(p); return profile(p); },
    login: async (id) => { await wait(1500); const p = find(id); if (p?.fresh) { Object.assign(p, { fresh: false, email: `new${MADE.length}@siafu.demo`, plan: 'plus', used5: 0, usedW: 3, reset5: 5, resetW: 7, speed: 0, tokens: p.provider === 'codex' ? 1200 : 0, streak: 1 }); history[id] = []; } return p && profile(p); },
    refresh: async (id) => { await wait(500); const p = find(id); if (p) p.seen = Date.now(); return p ? profile(p) : null; },
    refreshAll: async () => { await wait(600); MADE.forEach((p) => { p.seen = Date.now(); }); return MADE.map(profile); },
    switchProfile: async (id) => { await wait(650); const p = find(id); active[p.provider] = id; return { ...profile(p), appRestarted: p.provider === 'codex', terminal: p.provider === 'claude' }; },
    deleteProfile: async (id) => { const p = find(id); if (active[p.provider] === id && MADE.some((x) => x.id !== id && x.provider === p.provider)) throw new Error('fox:active:'); MADE.splice(MADE.indexOf(p), 1); return true; },
    open: async () => null, importProfile: async () => null, exportProfiles: async () => null, importSkills: async () => null, openSkillsFolder: async () => null,
    openExternal: async (url) => { if (typeof window !== 'undefined' && location.protocol.startsWith('http')) window.open(url, '_blank', 'noopener'); return null; },
    skillCatalog: loadCatalog, skills: async () => { await loadCatalog(); return state(); },
    installSkills: async (ids, to) => { await wait(500 + ids.length * 60); for (const k of to) for (const id of ids) if (!installed[k].includes(id)) installed[k].push(id); return { done: ids.length, failed: 0, state: state() }; },
    removeSkill: async (id, to) => { for (const k of to) installed[k] = installed[k].filter((x) => x !== id); return state(); },
    onChange: (fn) => listeners.push(fn),
    window: (typeof window !== 'undefined' && window.foxWindow) || { minimize() {}, toggleMode() {}, close() {} },
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = bridge;
  else window.codexSwitcher = bridge;
})();
