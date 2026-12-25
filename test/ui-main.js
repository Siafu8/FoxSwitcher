// Запускается самим Electron из ui.test.js. Открывает только страницу интерфейса с выдуманными аккаунтами: ни Codex, ни диск не трогает.
'use strict';
const { app, BrowserWindow } = require('electron'), fs = require('node:fs'), path = require('node:path');
const out = process.env.FOX_UI_OUT, page = path.join(__dirname, '..', 'src', 'ui', 'index.html'), results = [];
app.setPath('userData', path.join(path.dirname(out), 'fox-ui-data')); app.disableHardwareAcceleration(); app.commandLine.appendSwitch('force-prefers-reduced-motion'); app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

// Работает внутри страницы и возвращает список того, что некрасиво или сломано.
function look() {
  const bad = [], W = innerWidth, H = innerHeight, name = (n) => `${n.tagName.toLowerCase()}${n.className && typeof n.className === 'string' ? `.${n.className.trim().split(/\s+/)[0]}` : ''} «${(n.textContent || n.getAttribute('aria-label') || '').trim().slice(0, 40)}»`;
  if (document.scrollingElement.scrollWidth > W) { const wide = [...document.querySelectorAll('body *:not(svg *)')].filter((n) => n.getBoundingClientRect().right > W + 1).at(-1); bad.push(`страница шире окна: ${document.scrollingElement.scrollWidth}, ${wide ? name(wide) : ''} ${wide?.id} ${wide?.parentElement.className}`); }
  const top = document.querySelector('dialog[open]'), root = top || document.body, seen = (n) => { const s = getComputedStyle(n), r = n.getBoundingClientRect(); return s.visibility !== 'hidden' && s.display !== 'none' && r.width > 0 && r.height > 0; };
  if (top) { const r = top.getBoundingClientRect(); if (r.left < 0 || r.right > W + 1 || r.top < 0 || r.bottom > H + 1) bad.push(`окно за краем: ${[r.left, r.top, r.right, r.bottom].map(Math.round)}`); }
  const holds = new Map(), hold = (p) => { if (!p || p === document.body || p === document.documentElement) return false; if (!holds.has(p)) holds.set(p, /(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflowX) || hold(p.parentElement)); return holds.get(p); };
  for (const n of root.querySelectorAll('*:not(svg *, .skills-list > li:nth-child(n+25) *)')) {
    if (!seen(n)) continue; const own = [...n.childNodes].some((c) => c.nodeType === 3 && c.data.trim()), s = getComputedStyle(n), r = n.getBoundingClientRect();
    if (own) {
      const text = n.textContent; if (/undefined|NaN|\[object|\{[a-z]\}|Infinity|Invalid Date/.test(text)) bad.push(`мусор в тексте: ${name(n)}`);
      const scrolls = hold(n);
      if (!scrolls && (r.left < -1 || r.right > W + 1)) bad.push(`текст за краем: ${name(n)} ${Math.round(r.left)}..${Math.round(r.right)}`);
      if (n.scrollWidth > n.clientWidth + 1 && n.clientWidth && s.display !== 'inline' && s.overflowX === 'visible' && !scrolls) bad.push(`текст шире своего места: ${name(n)} ${n.scrollWidth} > ${n.clientWidth}`);
      if (parseFloat(s.fontSize) < 10.5) bad.push(`мелкий текст ${s.fontSize}: ${name(n)}`);
    }
    if (n.matches('button, a, input, select')) { const label = n.getAttribute('aria-label') || n.textContent.trim() || n.placeholder || n.labels?.[0]?.textContent.trim() || n.title; if (!label) bad.push(`нет названия: ${n.outerHTML.slice(0, 90)}`); if (n.matches('button') && r.width < 20 | r.height < 20) bad.push(`мелкая кнопка: ${name(n)} ${Math.round(r.width)}x${Math.round(r.height)}`); }
  }
  const boxes = [...root.querySelectorAll('.top button, .who-tools button, .actions button, .account-side button, .switch:not(.skills-list .switch)')].filter(seen).filter((n) => !top || top.contains(n)).map((n) => [n, n.getBoundingClientRect()]);
  for (let i = 0; i < boxes.length; i++) for (let k = i + 1; k < boxes.length; k++) { const a = boxes[i][1], b = boxes[k][1]; if (!boxes[i][0].contains(boxes[k][0]) && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) bad.push(`кнопки накрыли друг друга: ${name(boxes[i][0])} и ${name(boxes[k][0])}`); }
  return [...new Set(bad)].slice(0, 6);
}
const HELP = `window.$$ = (s) => document.querySelector(s); window.tap = (s) => { const n = $$(s); if (!n) throw new Error('нет ' + s); n.click(); }; window.nap = (ms) => new Promise((r) => setTimeout(r, ms));
  // Правила @media браузер применяет только со следующим кадром, поэтому после смены размера ждём два.
  window.sized = async (w) => { for (let i = 0; i < 100 && innerWidth !== w; i++) await nap(10); for (let i = 0; i < 2; i++) await new Promise((r) => { requestAnimationFrame(r); setTimeout(r, 1500); }); for (let i = 0; i < 60 && document.scrollingElement.scrollWidth > innerWidth; i++) await nap(16); };
  window.home = async () => { document.querySelectorAll('dialog[open]').forEach((d) => d.close()); $$('#menu').hidden = true; document.querySelectorAll('[aria-expanded]').forEach((n) => n.removeAttribute('aria-expanded')); if (!$$('#skills-page').hidden) $$('#skills-back').click(); await nap(5); };
  window.typeIn = (s, v) => { const n = $$(s); n.value = v; n.dispatchEvent(new Event('input', { bubbles: true })); };`;
const SCREENS = {
  'главный экран': '', 'неделя на ленте и графике': `tap('[data-span="168"]'); $$('[data-chart="w"]')?.click();`, 'второй аккаунт': `tap('.account[data-view="study"] .open-card')`, 'аккаунт Claude': `tap('.account[data-view="games"] .open-card')`,
  'новый аккаунт Codex': `tap('#add'); await nap(20)`, 'новый аккаунт Claude': `tap('#add'); await nap(20); tap('input[value="claude"]')`, 'имя и цвет': `tap('.who-tools [data-act="edit"]')`, 'подробности': `tap('.who-tools [data-act="details"]')`,
  'меню аккаунта': `tap('.account [data-act="more"]')`, 'настройки': `tap('#settings')`, 'импорт и экспорт': `tap('#transfer')`, 'пароль копии': `tap('#transfer'); $$('#menu [data-i="1"]').click(); await nap(5)`, 'удаление': `tap('.account:last-child [data-act="more"]'); $$('#menu [data-i="5"]').click(); await nap(5)`,
  'быстрый поиск': `tap('#find')`, 'быстрый поиск, ничего нет': `tap('#find'); typeIn('#palette input', 'ъъъ')`, 'скилы': `tap('#skills'); for (let i = 0; i < 100 && !$$('#skills-list li'); i++) await nap(10)`, 'скилы: раздел': `tap('#skills'); for (let i = 0; i < 100 && !$$('#skills-list li'); i++) await nap(10); tap('[data-tab="design"]')`, 'скилы: мои': `tap('#skills'); for (let i = 0; i < 100 && !$$('#skills-list li'); i++) await nap(10); tap('[data-tab="mine"]')`,
  'скилы: поиск': `tap('#skills'); for (let i = 0; i < 100 && !$$('#skills-list li'); i++) await nap(10); typeIn('#skills-search', 'react'); await nap(120)`, 'скилы: пусто': `tap('#skills'); for (let i = 0; i < 100 && !$$('#skills-list li'); i++) await nap(10); typeIn('#skills-search', 'щщщ'); await nap(120)`, 'скил подробно': `tap('#skills'); for (let i = 0; i < 100 && !$$('#skills-list li'); i++) await nap(10); tap('#skills-list li:nth-child(7) .open-card')`,
};
const SIZES = [[360, 740], [420, 800], [600, 760], [768, 900], [900, 620], [1024, 700], [1320, 800], [1920, 1040]];
async function open(query, preload) {
  const win = new BrowserWindow({ show: false, useContentSize: true, width: 1320, height: 800, webPreferences: { backgroundThrottling: false, offscreen: true, partition: `t${Math.random()}`, ...(preload ? { preload, contextIsolation: false, sandbox: false } : {}) } }), errors = []; win.webContents.setFrameRate(20);
  win.webContents.on('console-message', (e) => { if (e.level === 'error') errors.push(e.message); }); await win.loadFile(page, { query });
  const js = (code) => win.webContents.executeJavaScript(`(async () => { ${code} })()`, true);
  await js(`for (let i = 0; i < 200 && document.documentElement.dataset.ready !== '1'; i++) await new Promise((r) => setTimeout(r, 20)); ${HELP}`); return { win, js, errors };
}
async function matrix(lang) {
  let { win, js, errors } = await open({ demo: '1' }); await js(`localStorage.setItem('fox-lang', '${lang}')`); errors.length = 0; win.reload(); await new Promise((r) => win.webContents.once('did-finish-load', r)); await js(`for (let i = 0; i < 200 && document.documentElement.dataset.ready !== '1'; i++) await new Promise((r) => setTimeout(r, 20)); ${HELP}`);
  for (const [w, h] of SIZES) {
    win.setContentSize(w, h); await js(`await sized(${w})`);
    for (const [name, code] of Object.entries(SCREENS)) { const was = errors.length, began = Date.now(); let bad; try { bad = await js(`await home(); ${code}; await nap(15); return [innerWidth === ${w} ? '' : 'окно не того размера ' + innerWidth, ...(${look})()].filter(Boolean);`); } catch (e) { bad = [`не открылось: ${e.message}`]; } results.push({ ms: Date.now() - began, name: `${name}, ${lang}, ${w}x${h}`, bad: [...bad, ...errors.slice(was)] }); }
  }
  win.destroy();
}

// Случайные аккаунты: числа на экране сверяем с подсчётом отсюда.
let seed = 7; const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, pick = (l) => l[Math.floor(rand() * l.length)], int = (a, b) => a + Math.floor(rand() * (b - a + 1));
const NAMES = ['Работа', 'Очень-очень длинное имя аккаунта на 40 зн', '<img src=x onerror=alert(1)>', '"кавычки" & \'апострофы\'', '🦊', 'Їжак', 'x', '   ', 'Work', '$& $1', '</script>'];
function people() {
  const now = Date.now(); return Array.from({ length: int(0, 14) }, (_, i) => {
    const window = (minutes) => ({ durationMinutes: minutes, usedPercent: pick([0, 100, rand() * 100, rand() * 100, 99.6, .4]), resetAt: pick([new Date(now + int(5, 6 * 1440) * 6e4).toISOString(), new Date(now + int(5, 280) * 6e4).toISOString(), new Date(now - 6e4).toISOString(), null]) });
    return { id: `id${i}`, provider: pick(['codex', 'claude']), label: pick([...NAMES, null, null]), email: pick([`u${i}@site.test`, null, `очень.длинная.почта.для.проверки.переноса${i}@поддомен.пример.test`]), name: null, plan: pick(['plus', 'pro', 'team', 'free', 'unknown', null, 'self_serve_business']), color: pick([null, '#34d1a6', 'красный', 'red;}*{display:none']), authStatus: pick(['connected', 'connected', 'connected', 'connected', 'reauth_required', 'not_connected', undefined]), windows: pick([[window(300), window(10080)], [window(300), window(10080)], [window(10080)], [], undefined]), extra: pick([undefined, [], [{ label: 'Opus', durationMinutes: 10080, usedPercent: rand() * 100, resetAt: null }]]), analytics: pick([null, { tokensTotal: 5e9 * rand(), maximumTokens: 1, longestTaskSeconds: int(0, 9e4) }]), credits: pick([null, { used: int(0, 9999), currency: 'USD' }]), usageError: pick([null, null, 'timeout', 'незнакомая']), lastUpdatedAt: pick([new Date(now - int(0, 9e8)).toISOString(), null, 'вчера']), isActive: false, resets: pick([0, 2]) };
  });
}
async function random(count) {
  const preload = path.join(__dirname, 'ui-preload.js'), { win, js, errors } = await open({}, preload);
  for (let i = 0; i < count; i++) {
    const now = Date.now(), list = people(), was = errors.length, [w, h] = pick(SIZES); const history = {}; for (const p of list) if (rand() < .7) { let t = now - int(0, 9 * 1440) * 6e4; history[p.id] = []; while (t < now) { history[p.id].push({ t, s: pick([null, rand() * 100]), w: rand() * 100 }); t += int(3, 400) * 6e4; } }
    for (const kind of ['codex', 'claude']) { const own = list.filter((p) => p.provider === kind); if (own.length && rand() < .8) pick(own).isActive = true; }
    const left = (x) => (x ? Math.max(0, Math.min(100, Math.round(100 - (x.resetAt && new Date(x.resetAt) <= now ? 0 : x.usedPercent)))) : null), off = (p) => p.authStatus !== 'connected', short = (p) => (p.windows || []).find((x) => x.durationMinutes <= 1440), long = (p) => (p.windows || []).find((x) => x !== short(p));
    win.setContentSize(w, h); let bad; try {
      const got = await js(`await home(); await fill(${JSON.stringify(list)}, ${JSON.stringify(history)}); await sized(${w});
        const cards = [...document.querySelectorAll('.account')].map((n) => ({ id: n.dataset.view, minis: [...n.querySelectorAll('.mini b')].map((b) => parseInt(b.textContent, 10)), on: n.classList.contains('on') }));
        return { cards, count: +$$('#count').textContent, empty: !$$('#empty').hidden, injected: document.querySelectorAll('#main img[src="x"], #main script').length, bad: (${look})() };`);
      bad = got.bad; if (got.injected) bad.push('имя аккаунта стало кодом страницы'); if (got.count !== list.length || got.cards.length !== list.length) bad.push(`аккаунтов ${got.cards.length}, а надо ${list.length}`); if (got.empty !== !list.length) bad.push('подсказка для пустого списка');
      for (const c of got.cards) { const p = list.find((x) => x.id === c.id), want = off(p) ? [] : [left(short(p)), left(long(p))].filter((v) => v != null); if (JSON.stringify(c.minis) !== JSON.stringify(want)) bad.push(`${c.id}: на экране ${c.minis}, а надо ${want}`); if (c.on !== p.isActive) bad.push(`${c.id}: отметка активного`); }
      const rank = got.cards.map((c) => { const p = list.find((x) => x.id === c.id), v = [left(short(p)), left(long(p))].filter((x) => x != null); return [p.provider === 'claude' ? 1 : 0, off(p) || !v.length ? -1 : Math.min(...v)]; }); for (let k = 1; k < rank.length; k++) if (rank[k - 1][0] > rank[k][0] || (rank[k - 1][0] === rank[k][0] && rank[k - 1][1] < rank[k][1])) bad.push('порядок в списке');
      if (list.length) bad.push(...await js(`tap('.account:nth-of-type(${int(1, 2)}) .open-card') ; $$('.who-tools [data-act="details"]').click(); await nap(10); return (${look})().map((x) => 'подробности: ' + x);`).catch((e) => [/нет \.account/.test(e.message) ? '' : e.message]));
    } catch (e) { bad = [`упало: ${e.message}`]; }
    results.push({ name: `случайные аккаунты ${i + 1}: ${list.length} шт., ${w}x${h}`, bad: [...bad.filter(Boolean), ...errors.slice(was)].slice(0, 6) });
  }
  win.destroy();
}
app.on('window-all-closed', () => {});
if (process.env.FOX_UI_LOG) setInterval(() => fs.writeFileSync(process.env.FOX_UI_LOG, `${results.length} ${results.at(-1)?.name} ${results.at(-1)?.ms}`), 1000);
app.whenReady().then(() => Promise.all([matrix('ru'), matrix('uk'), matrix('en'), random(150)])).then(() => fs.writeFileSync(out, JSON.stringify(results)), (e) => fs.writeFileSync(out, JSON.stringify([{ name: 'запуск', bad: [String(e.stack)] }]))).finally(() => app.exit(0));
