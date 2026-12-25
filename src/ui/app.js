// Интерфейс FoxSwitcher 2. Данные и действия приходят из window.codexSwitcher (preload.js или demo.js).
(async () => {
  'use strict';
  const isDemo = new URLSearchParams(location.search).has('demo') || location.protocol.startsWith('http');
  if (!window.codexSwitcher) {
    if (!isDemo) return;
    await new Promise((done) => { const s = document.createElement('script'); s.src = 'demo.js'; s.onload = s.onerror = done; document.body.append(s); });
  }

  const T = window.FOX_TEXTS, LANGS = { ru: 'Русский', uk: 'Українська', en: 'English' };
  const COLORS = ['#ff8a1f', '#34d1a6', '#b48bff', '#ffd45c', '#ff7fa8', '#8fdc5a', '#5fd0e8'];
  const CATS = ['work', 'front', 'design', 'mobile', 'back', 'ops', 'test', 'lang', 'ai', 'docs', 'text', 'media'];
  const NAMES = { codex: 'Codex', claude: 'Claude' };
  const api = window.codexSwitcher;
  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const use = (name) => `<svg aria-hidden="true"><use href="#i-${name}" /></svg>`;
  const store = { get: (key, fallback) => { try { return localStorage.getItem(`fox-${key}`) ?? fallback; } catch { return fallback; } }, set: (key, value) => { try { localStorage.setItem(`fox-${key}`, value); } catch { /* приватный режим */ } } };

  let lang = T[store.get('lang', 'ru')] ? store.get('lang', 'ru') : 'ru', profiles = [], history = {}, sort = store.get('sort', 'left'), span = 24, chartKey = 's', viewId = null, settings = { notifyReset: true, notifyLow: true, restartCodex: true, autostart: false };
  const t = (key, values = {}) => (T[lang][key] ?? T.en[key] ?? key).replace(/\{(\w)\}/g, (_, k) => values[k] ?? '');
  const errorText = (code) => (T[lang][`e_${code}`] ? t(`e_${code}`) : t('e_server'));
  const codeOf = (error) => (String(error?.message || error).match(/fox:([a-z-]+):/) || [])[1] || 'server';

  // ---------- Время и числа ----------
  const HOUR = 36e5, DAY = 864e5;
  const locale = () => ({ ru: 'ru-RU', uk: 'uk-UA', en: 'en-GB' })[lang];
  const formats = {};
  const format = (key, options) => (formats[lang + key] ||= new Intl.DateTimeFormat(locale(), options));
  const clock = (ms) => format('c', { hour: '2-digit', minute: '2-digit' }).format(ms);
  const weekday = (ms) => format('w', { weekday: 'short' }).format(ms);
  const when = (ms) => (new Date(ms).toDateString() === new Date().toDateString() ? `${t('at')} ${clock(ms)}` : `${weekday(ms)} ${clock(ms)}`);
  const lasts = (ms) => {
    const sec = Math.max(0, Math.round(ms / 1000)), d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
    if (d) return `${d} ${t('d')} ${h} ${t('h')}`;
    if (h) return `${h} ${t('h')} ${m} ${t('m')}`;
    return m >= 5 ? `${m} ${t('m')}` : `${m}:${String(sec % 60).padStart(2, '0')}`;
  };
  const agoText = (iso) => { const ms = Date.now() - new Date(iso).getTime(); return !iso || Number.isNaN(ms) ? '' : ms < 6e4 ? t('justNow') : `${ms < HOUR ? `${Math.floor(ms / 6e4)} ${t('m')}` : lasts(ms)} ${t('ago')}`; };
  const compact = (n) => (n == null ? '—' : new Intl.NumberFormat(locale(), { notation: 'compact', maximumFractionDigits: 1 }).format(n));
  const bytes = (n) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} КБ` : `${(n / 1048576).toFixed(1).replace('.', lang === 'en' ? '.' : ',')} МБ`).replace('КБ', lang === 'en' ? 'KB' : 'КБ').replace('МБ', lang === 'en' ? 'MB' : 'МБ');

  // ---------- Лимиты ----------
  // Короткое окно (5 часов) и длинное (неделя). У некоторых тарифов есть только одно.
  function limits(p) {
    const now = Date.now();
    const read = (w) => { const reset = w.resetAt ? new Date(w.resetAt).getTime() : null, passed = reset && reset <= now; return { label: w.label, minutes: w.durationMinutes || 0, left: Math.max(0, Math.min(100, Math.round(100 - (passed ? 0 : w.usedPercent || 0)))), reset: passed ? null : reset }; };
    const list = (p.windows || []).map(read), short = list.find((w) => w.minutes && w.minutes <= 1440) || null, long = list.find((w) => w !== short) || null;
    return { s: short, w: long, extra: (p.extra || []).map(read), tight: [short, long].filter(Boolean).sort((a, b) => a.left - b.left)[0] || null };
  }
  const kindOf = (p) => (p.provider === 'claude' ? 'claude' : 'codex');
  const needsLogin = (p) => p.authStatus === 'reauth_required' || p.authStatus === 'not_connected' || !p.authStatus;
  const nameOf = (p) => p.label || (p.name && p.name !== p.email ? p.name : (p.email || '').split('@')[0]) || NAMES[kindOf(p)];
  const colorOf = (p) => (/^#[0-9a-f]{6}$/i.test(p.color || '') ? p.color : COLORS[Math.max(0, profiles.findIndex((x) => x.id === p.id)) % COLORS.length]);
  const initials = (p) => [...nameOf(p).trim()].slice(0, 2).join('').toUpperCase();
  const planOf = (p) => (p.plan && p.plan !== 'unknown' ? String(p.plan).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : '');
  const byId = (id) => profiles.find((p) => p.id === id);
  const current = () => byId(viewId) || profiles.find((p) => p.isActive && kindOf(p) === 'codex') || profiles.find((p) => p.isActive) || profiles[0];

  // Прогноз: берём темп с последнего сброса и продлеваем его вперёд.
  function forecast(p, key, limit) {
    if (!limit) return null;
    if (limit.left <= 0) return { kind: 'out', text: t('spent') };
    const now = Date.now(), reach = key === 's' ? 90 * 6e4 : 2 * DAY;
    const points = (history[p.id] || []).filter((x) => x[key] != null && x.t > now - reach);
    let from = points.length - 1;
    while (from > 0 && points[from - 1][key] <= points[from][key] + .5) from--;
    const a = points[from], b = points.at(-1);
    if (!a || b.t - a.t < 10 * 6e4) return { kind: 'none', text: t('soonForecast') };
    const speed = (b[key] - a[key]) / (b.t - a.t);
    if (speed * HOUR < (key === 's' ? .5 : .05)) return { kind: 'safe', text: t('idle'), speed: 0 };
    const end = now + limit.left / speed;
    if (!limit.reset || end >= limit.reset) return { kind: 'safe', speed, text: t('safe', { p: Math.max(1, Math.round(limit.left - speed * ((limit.reset || now) - now))) }) };
    return { kind: 'out', speed, end, text: t('out', { t: when(end), d: lasts(limit.reset - end) }) };
  }

  // ---------- Большая карточка ----------
  const ring = (cls, r, left) => `<circle class="${cls}" cx="108" cy="108" r="${r}" /><circle class="val ${cls} ${left < 15 ? 'low' : ''}" cx="108" cy="108" r="${r}" stroke-dasharray="${2 * Math.PI * r}" stroke-dashoffset="${2 * Math.PI * r * (1 - left / 100)}" ${left ? '' : 'opacity="0"'} />`;
  function limitRow(p, key, limit) {
    if (!limit) return '';
    const f = forecast(p, key, limit);
    return `<div class="limit ${limit.left < 15 ? 'low' : ''}"><div class="limit-top"><b>${t(key === 's' ? 'window5h' : 'windowWeek')}: ${limit.left}%</b><span>${limit.reset ? `${t('reset')} ${t('in')} <b data-until="${limit.reset}">${lasts(limit.reset - Date.now())}</b>` : ''}</span></div>
      <div class="bar"><i style="width:${limit.left}%"></i></div><p class="forecast ${f.kind}">${esc(f.text)}</p></div>`;
  }
  const extras = (l, p) => { const list = l.extra.map((x) => `<span>${esc(t('weekOf', { n: x.label }))} <b>${x.left}%</b></span>`); if (p.resets) list.push(`<span>${esc(t('bank', { n: p.resets }))}</span>`); return list.length ? `<p class="extras">${list.join('')}</p>` : ''; };

  let heroKey = '';
  function drawHero(force) {
    const p = current(), box = $('hero'); if (!p) return;
    const l = limits(p), key = JSON.stringify([p, lang, chartKey, l, history[p.id]?.length, Math.floor(Date.now() / 6e4)]);
    if (!force && key === heroKey) return; heroKey = key;
    box.style.setProperty('--c', colorOf(p));
    const act = (name, icon, tip) => `<button class="ghost" type="button" data-act="${name}" data-id="${esc(p.id)}" data-tip="${tip}" aria-label="${t(tip)}">${use(icon)}</button>`;
    const go = !p.isActive && !needsLogin(p) ? `<button class="switch" type="button" data-act="switch" data-id="${esc(p.id)}">${t('switch')}</button>` : '';
    const head = `<div class="who"><span class="face">${esc(initials(p))}</span><div class="who-name"><h2><span>${esc(nameOf(p))}</span><span class="plan">${NAMES[kindOf(p)]}${planOf(p) ? ` ${esc(planOf(p))}` : ''}</span></h2><p class="mail">${esc(p.email || '')}</p></div>
      <div class="who-tools"><span class="fresh">${p.lastUpdatedAt ? `${t('fresh')} ${agoText(p.lastUpdatedAt)}` : ''}</span>${go}${act('refresh', 'refresh', 'refresh')}${act('edit', 'pen', 'edit')}${act('details', 'info', 'details')}</div></div>`;
    if (needsLogin(p)) { box.innerHTML = `${head}<div class="sign-in"><h2>${t('needLogin')}</h2><p>${t(p.authStatus === 'reauth_required' ? 'expired' : kindOf(p) === 'claude' ? 'claudeVia' : 'needLoginText')}</p><button class="primary" type="button" data-act="login" data-id="${esc(p.id)}">${use('login')}${t('login')}</button></div>`; return; }
    if (!l.tight) { box.innerHTML = `${head}<div class="sign-in"><p>${esc(p.usageError ? errorText(p.usageError) : t('noLimits'))}</p><button class="plain" type="button" data-act="refresh" data-id="${esc(p.id)}">${t('refresh')}</button></div>`; return; }
    if (!l[chartKey]) chartKey = l.s ? 's' : 'w';
    const tabs = l.s && l.w ? `<div class="seg">${['s', 'w'].map((k) => `<button type="button" data-chart="${k}" aria-pressed="${k === chartKey}">${t(k === 's' ? 'window5h' : 'windowWeek')}</button>`).join('')}</div>` : '';
    box.innerHTML = `${head}<div class="gauge-row"><div class="gauge" role="img" aria-label="${t('left')} ${(l.s || l.w).left}%"><svg viewBox="0 0 216 216" aria-hidden="true">${l.s && l.w ? ring('outer', 97, l.w.left) : ''}${ring('inner', 78, (l.s || l.w).left)}</svg><div class="gauge-mid"><strong>${(l.s || l.w).left}<small>%</small></strong><span>${t('left')}</span></div></div>
      <div class="limits">${limitRow(p, 's', l.s)}${limitRow(p, 'w', l.w)}${extras(l, p)}</div></div>
      <div class="chart"><div class="chart-head"><span>${t('history')}</span>${tabs}</div><div class="chart-box"><canvas id="chart"></canvas></div></div>`;
    chartSize.disconnect(); chartSize.observe($('chart').parentElement); // рисует сразу и при любом изменении места
  }

  const chartSize = new ResizeObserver(() => { const p = current(); if (p) drawChart(p, limits(p)); });
  function drawChart(p, l) {
    const canvas = $('chart'); if (!canvas) return;
    const w = canvas.parentElement.clientWidth, h = canvas.parentElement.clientHeight, ratio = window.devicePixelRatio || 1;
    if (w < 40 || h < 40) return;
    canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio);
    const g = canvas.getContext('2d'), now = Date.now(), limit = l[chartKey], back = chartKey === 's' ? 16 * HOUR : 9 * DAY, end = Math.max(limit?.reset || 0, now + back * .14), start = now - back;
    g.scale(ratio, ratio); g.font = '12px "Segoe UI", system-ui, sans-serif';
    const pad = { l: 34, r: 12, t: 8, b: 20 }, X = (ms) => pad.l + (ms - start) / (end - start) * (w - pad.l - pad.r), Y = (v) => pad.t + (1 - v / 100) * (h - pad.t - pad.b);
    g.textBaseline = 'middle';
    for (const v of [0, 50, 100]) { g.strokeStyle = v ? 'rgb(255 255 255 / 5%)' : 'rgb(255 255 255 / 12%)'; g.beginPath(); g.moveTo(pad.l, Y(v)); g.lineTo(w - pad.r, Y(v)); g.stroke(); g.fillStyle = '#7d8795'; g.textAlign = 'right'; g.fillText(`${v}`, pad.l - 8, Y(v)); }
    g.textAlign = 'center';
    const step = chartKey === 's' ? (w < 460 ? 6 : 3) * HOUR : (w < 460 ? 3 : 1) * DAY, first = new Date(start); if (chartKey === 's') first.setMinutes(0, 0, 0); else first.setHours(0, 0, 0, 0);
    for (let ms = first.getTime(); ms < end; ms += step) if (X(ms) > pad.l + 12 && X(ms) < w - 24) g.fillText(chartKey === 's' ? clock(ms) : weekday(ms), X(ms), h - 7);
    const points = (history[p.id] || []).filter((x) => x[chartKey] != null && x.t > start).map((x) => ({ t: x.t, v: 100 - x[chartKey] }));
    if (points.length < 2) { g.fillStyle = '#99a2af'; g.fillText(t('noHistory'), w / 2, (h - pad.b) / 2 + 4); return; }
    points.push({ t: now, v: limit.left });
    // Скачок вверх на графике означает сброс, поэтому рисуем его отвесно.
    const line = () => { g.beginPath(); points.forEach((pt, i) => { if (!i) return g.moveTo(X(pt.t), Y(pt.v)); if (pt.v > points[i - 1].v + 8) g.lineTo(X(pt.t), Y(points[i - 1].v)); g.lineTo(X(pt.t), Y(pt.v)); }); };
    const fill = g.createLinearGradient(0, pad.t, 0, h - pad.b); fill.addColorStop(0, 'rgb(255 138 31 / 34%)'); fill.addColorStop(1, 'rgb(255 138 31 / 0%)');
    line(); g.lineTo(X(now), Y(0)); g.lineTo(X(points[0].t), Y(0)); g.closePath(); g.fillStyle = fill; g.fill();
    line(); g.strokeStyle = '#ff9d42'; g.lineWidth = 2.2; g.lineJoin = 'round'; g.stroke();
    const f = forecast(p, chartKey, limit);
    if (f?.speed !== undefined && limit.reset) {
      const stop = f.kind === 'out' && f.end ? f.end : limit.reset, value = f.kind === 'out' ? 0 : limit.left - f.speed * (limit.reset - now);
      g.setLineDash([5, 5]); g.strokeStyle = g.fillStyle = f.kind === 'out' ? '#ff5a52' : '#45cf8d'; g.beginPath(); g.moveTo(X(now), Y(limit.left)); g.lineTo(X(stop), Y(value)); g.stroke(); g.setLineDash([]); g.beginPath(); g.arc(X(stop), Y(value), 4, 0, 7); g.fill();
    }
    g.fillStyle = '#fff'; g.beginPath(); g.arc(X(now), Y(limit.left), 5, 0, 7); g.fill(); g.fillStyle = '#ff7900'; g.beginPath(); g.arc(X(now), Y(limit.left), 3, 0, 7); g.fill();
  }

  // ---------- Список ----------
  function mini(key, limit) {
    if (!limit) return '';
    return `<div class="mini"><div><span>${t(key)} <b>${limit.left}%</b></span><span ${limit.reset ? `data-until="${limit.reset}"` : ''}>${limit.reset ? lasts(limit.reset - Date.now()) : ''}</span></div><div class="bar ${limit.left < 15 ? 'low' : ''}"><i style="width:${limit.left}%"></i></div></div>`;
  }
  const leftOf = (p) => (needsLogin(p) ? -1 : limits(p).tight?.left ?? -1);
  const soonOf = (p) => { const l = limits(p); return Math.min(l.s?.reset || Infinity, l.w?.reset || Infinity); };
  const byOrder = (a, b) => (sort === 'name' ? 0 : sort === 'soon' ? soonOf(a) - soonOf(b) || 0 : leftOf(b) - leftOf(a)) || nameOf(a).localeCompare(nameOf(b));
  const ordered = () => [...profiles].sort((a, b) => (kindOf(a) === kindOf(b) ? byOrder(a, b) : kindOf(a) === 'codex' ? -1 : 1));

  function card(p) {
    const l = limits(p), bad = needsLogin(p), shown = current()?.id === p.id;
    const main = bad ? `<button class="switch" type="button" data-act="login" data-id="${esc(p.id)}">${t(p.authStatus === 'reauth_required' ? 'relogin' : 'login')}</button>` : p.isActive ? `<span class="on-now">${t('active')}</span>` : `<button class="switch" type="button" data-act="switch" data-id="${esc(p.id)}">${t('switch')}</button>`;
    return `<li class="account ${p.isActive ? 'on' : ''} ${shown ? 'shown' : ''}" data-view="${esc(p.id)}" style="--c:${colorOf(p)}"><button class="open-card" type="button" data-view="${esc(p.id)}" aria-label="${t('view')} ${esc(nameOf(p))}" aria-pressed="${shown}"></button><span class="face">${esc(initials(p))}</span><div class="account-name"><strong>${esc(nameOf(p))}</strong><p class="mail">${esc(p.email || '')}</p></div>
      <div class="account-side">${main}<button class="ghost" type="button" data-act="more" data-id="${esc(p.id)}" aria-label="${t('details')}">${use('more')}</button></div>
      ${bad ? `<p class="note">${t(p.authStatus === 'reauth_required' ? 'expired' : 'needLogin')}</p>` : l.tight ? `<div class="minis">${mini('window5h', l.s)}${mini('windowWeek', l.w)}</div>` : `<p class="note">${esc(p.usageError ? errorText(p.usageError) : t('noLimits'))}</p>`}</li>`;
  }
  function drawList() {
    const list = ordered(), kinds = new Set(profiles.map(kindOf)); let last = '';
    $('count').textContent = profiles.length;
    $('accounts').innerHTML = list.map((p) => { const kind = kindOf(p), head = kinds.size > 1 && kind !== last ? `<li class="group">${NAMES[kind]}</li>` : ''; last = kind; return head + card(p); }).join('');
  }

  // ---------- Лента сбросов ----------
  function drawLanes() {
    const now = Date.now(), length = span * HOUR, pos = (ms) => (ms - now) / length * 100;
    const rows = ordered().filter((p) => !needsLogin(p) && limits(p).tight).sort((a, b) => soonOf(a) - soonOf(b)).slice(0, 4).map((p) => {
      const l = limits(p);
      const pin = (limit, cls) => { if (!limit?.reset || limit.reset > now + length) return ''; const x = pos(limit.reset); return `<i class="run" style="width:${x}%"></i><i class="pin ${cls} ${x > 88 ? 'flip' : ''}" style="left:${x}%"><em>${when(limit.reset)}</em></i>`; };
      const pins = pin(l.w, 'weekly') + (span === 24 ? pin(l.s, '') : '');
      return pins ? `<div class="lane" style="--c:${colorOf(p)}"><span>${esc(nameOf(p))}</span><div class="track">${pins}</div></div>` : '';
    }).join('');
    const gap = 7200 / Math.max(120, $('lanes').clientWidth - 124); let ticks = `<span style="left:0">${t('now')}</span>`; const base = new Date(now);
    if (span === 24) { base.setMinutes(0, 0, 0); for (let i = 1; i <= 24; i++) { const ms = base.getTime() + i * HOUR; if (new Date(ms).getHours() % (innerWidth < 860 ? 6 : 3) === 0 && pos(ms) > gap && pos(ms) < 97) ticks += `<span style="left:${pos(ms)}%">${clock(ms)}</span>`; } }
    else { for (let i = 1; i <= 7; i++) { const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + i); if (pos(d) > gap && pos(d) < 98) ticks += `<span style="left:${pos(d)}%">${weekday(d)}</span>`; } }
    $('lanes').innerHTML = `${rows}<div class="ticks">${ticks}</div>`;
  }

  function draw() {
    const page = !$('skills-page').hidden;
    $('main').hidden = page; $('main').classList.toggle('is-empty', !profiles.length); $('empty').hidden = profiles.length > 0;
    if (page) return;
    drawList(); drawLanes(); drawHero();
  }
  function words() {
    document.documentElement.lang = lang;
    $('skills-search').placeholder = t('searchSkills');
    document.querySelectorAll('[data-t]').forEach((node) => { node.textContent = t(node.dataset.t); });
    document.querySelectorAll('.icon[data-tip], .skills-page [data-tip]').forEach((node) => node.setAttribute('aria-label', t(node.dataset.tip)));
    $('find').setAttribute('aria-label', t('find'));
    const select = $('sort'); select.options[0].text = t('byLeft'); select.options[1].text = t('bySoon'); select.options[2].text = t('byName'); select.value = sort;
  }

  // ---------- Данные ----------
  let loading = null;
  function load() {
    loading ||= (async () => { const [list, past] = await Promise.all([api.listProfiles(), api.history?.()]); profiles = list || []; history = past || {}; draw(); })().finally(() => { loading = null; });
    return loading;
  }
  function toast(text, bad = false) {
    const node = document.createElement('div');
    node.className = `toast ${bad ? 'error' : ''}`; node.innerHTML = `${use(bad ? 'warn' : 'check')}<span></span>`; node.lastChild.textContent = text;
    // Поверх модального окна видно только то, что лежит внутри него.
    const host = dialog.open ? dialog : document.body, box = $('toasts'); if (box.parentElement !== host) host.append(box);
    box.append(node); while (box.children.length > 3) box.firstChild.remove(); setTimeout(() => node.remove(), bad ? 6500 : 3800);
  }
  const attempt = async (work, done) => { try { const result = await work(); if (done && result !== null) toast(typeof done === 'function' ? done(result) : done); return result; } catch (error) { toast(errorText(codeOf(error)), true); return undefined; } };
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const smooth = (change) => (document.startViewTransition && !calm.matches && !document.hidden ? document.startViewTransition(change).finished.catch(() => {}) : change());

  let turns = 0;
  async function switchTo(id, button) {
    const p = byId(id); if (!p || p.isActive) return;
    if (kindOf(p) === 'claude' && !store.get('claude-known', '')) { if (!(await confirmBox(t('claudeFirst', { n: nameOf(p) }), t('claudeFirstText'), t('switch')))) return; store.set('claude-known', '1'); }
    if (button) { button.disabled = true; button.textContent = t('switching'); }
    $('fox').style.transform = `rotate(${turns += 360}deg)`;
    const ok = await attempt(() => api.switchProfile(id), (r) => t(r?.terminal ? 'claudeSwitched' : r?.appRestarted ? 'switched' : 'switchedManual', { n: nameOf(p) }));
    if (ok) viewId = id;
    const [list, past] = await Promise.all([api.listProfiles(), api.history?.()]); profiles = list || profiles; history = past || history;
    smooth(draw);
  }

  const actions = {
    switch: (id, button) => switchTo(id, button),
    refresh: async (id, button) => { button?.classList.add('spin'); const p = await attempt(() => api.refresh(id)); if (p) toast(p.usageError ? errorText(p.usageError) : t('refreshed'), Boolean(p.usageError)); await load(); button?.classList.remove('spin'); },
    login: async (id) => { const p = byId(id); viewId = id; toast(t(p && kindOf(p) === 'claude' ? 'loginTerminal' : 'loginStarted')); const r = await attempt(() => api.login(id)); await load(); if (r && !needsLogin(r)) toast(t('readyTitle', { n: nameOf(r) })); else if (r) toast(errorText('login'), true); },
    open: (id) => attempt(() => api.open(id)),
    edit: (id) => editDialog(byId(id)),
    details: (id) => detailsDialog(id),
    remove: (id) => removeDialog(byId(id)),
    more: (id, button) => showMenu(button, [['refresh', 'refresh', 'refresh'], ['edit', 'pen', 'edit'], ['details', 'info', 'details'], ['open', 'open', 'openTerminal'], ['login', 'login', 'relogin'], ['remove', 'trash', 'remove']].map(([a, icon, text]) => ({ icon, text: t(text), danger: a === 'remove', run: () => actions[a](id) }))),
  };

  // ---------- Меню ----------
  function hideMenu() { $('menu').hidden = true; document.querySelectorAll('[aria-expanded]').forEach((n) => n.removeAttribute('aria-expanded')); }
  function showMenu(anchor, items) {
    const menu = $('menu'), again = anchor.hasAttribute('aria-expanded'); hideMenu(); if (again) return;
    menu.innerHTML = items.map((item, i) => (item.foot ? `<p>${esc(item.foot)}</p>` : item.title ? `<h3>${esc(item.title)}</h3>` : `<button type="button" role="${item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}" ${item.checked === undefined ? '' : `aria-checked="${item.checked}"`} class="${item.danger ? 'danger' : ''}" data-i="${i}">${item.icon ? use(item.icon) : ''}<span>${esc(item.text)}</span>${item.toggle ? '<i class="toggle"></i>' : item.checked ? use('check') : ''}</button>`)).join('');
    menu.hidden = false; anchor.setAttribute('aria-expanded', 'true');
    const r = anchor.getBoundingClientRect(), m = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(innerWidth - m.width - 8, r.right - m.width))}px`;
    menu.style.top = `${r.bottom + 6 + m.height > innerHeight ? Math.max(8, r.top - m.height - 6) : r.bottom + 6}px`;
    menu.onclick = (e) => { const b = e.target.closest('[data-i]'); if (!b) return; const item = items[b.dataset.i]; if (!item.toggle) { hideMenu(); anchor.focus({ preventScroll: true }); } item.run(b); };
    menu.onkeydown = (e) => { const all = [...menu.querySelectorAll('button')], at = all.indexOf(document.activeElement), to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[e.key]; if (to !== undefined) { e.preventDefault(); all.at(to % all.length).focus(); } if (e.key === 'Tab') hideMenu(); };
    menu.querySelector('button')?.focus({ preventScroll: true });
  }

  // ---------- Окна ----------
  const dialog = $('dialog');
  function openBox(html, small = false) { if (dialog.open) dialog.close(); dialog.innerHTML = `<div class="box ${small ? 'small' : ''}">${html}</div>`; dialog.showModal(); return dialog.firstChild; }
  const boxHead = (title, text = '') => `<div class="box-head"><div><h2>${esc(title)}</h2>${text ? `<p>${esc(text)}</p>` : ''}</div><button class="ghost" type="button" data-close aria-label="${t('close')}">${use('close')}</button></div>`;
  const swatches = (chosen) => `<div class="field"><span>${t('color')}</span><div class="colors">${COLORS.map((c, i) => `<button type="button" style="--c:${c}" data-color="${c}" aria-label="${t('color')} ${i + 1}" aria-pressed="${c === chosen}"></button>`).join('')}</div></div>`;
  const pickColor = (box) => box.addEventListener('click', (e) => { const b = e.target.closest('[data-color]'); if (b) box.querySelectorAll('[data-color]').forEach((x) => x.setAttribute('aria-pressed', x === b)); });
  const chosenColor = (box) => box.querySelector('[data-color][aria-pressed="true"]')?.dataset.color;
  const confirmBox = (title, text, yes, danger = false) => new Promise((done) => {
    const box = openBox(`${boxHead(title, text)}<div class="actions"><button class="plain" type="button" data-close>${t('cancel')}</button><button class="primary flat ${danger ? 'danger' : ''}" type="button" data-yes>${esc(yes)}</button></div>`, true);
    box.querySelector('[data-yes]').addEventListener('click', () => { done(true); dialog.close(); }); dialog.addEventListener('close', () => done(false), { once: true });
  });
  const askPassword = (title, text, fresh) => new Promise((done) => {
    const box = openBox(`${boxHead(title, text)}<form><label class="field">${t(fresh ? 'passwordNew' : 'password')}<input type="password" name="password" minlength="${fresh ? 8 : 1}" required autocomplete="off" /></label><div class="actions"><button class="plain" type="button" data-close>${t('cancel')}</button><button class="primary flat">${t('next')}</button></div></form>`, true);
    box.querySelector('input').focus(); box.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); done(e.target.elements.password.value); dialog.close(); }); dialog.addEventListener('close', () => done(null), { once: true });
  });

  async function addDialog() {
    const tools = await api.tools?.() || { codex: true, claude: true };
    const radio = (kind) => `<label class="kind"><input type="radio" name="provider" value="${kind}" ${kind === 'codex' ? 'checked' : ''} /><span><b>${NAMES[kind]}</b><small>${t(kind === 'codex' ? 'codexVia' : 'claudeVia')}</small></span></label>`;
    const box = openBox(`${boxHead(t('newTitle'), t('newText'))}<form><div class="kinds">${radio('codex')}${radio('claude')}</div><label class="field">${t('name')}<input name="name" maxlength="40" autocomplete="off" placeholder="${t('namePlaceholder')}" /></label>${swatches(COLORS[profiles.length % COLORS.length])}
      <div class="claude-only" hidden>${tools.claudeMain ? `<label class="check"><input type="checkbox" name="current" checked />${t('useCurrent')}</label>` : ''}<label class="check"><input type="checkbox" name="copy" checked />${t('copySettings')}</label></div><p class="missing" hidden></p>
      <div class="actions"><button class="plain" type="button" data-close>${t('cancel')}</button><button class="primary" data-go>${use('login')}${t('create')}</button></div></form>`, true);
    pickColor(box); const form = box.querySelector('form'), el = form.elements, missing = box.querySelector('.missing');
    const sync = () => {
      const kind = el.provider.value, mine = Boolean(el.current?.checked); box.querySelector('.claude-only').hidden = kind !== 'claude'; el.copy.closest('label').hidden = mine; missing.hidden = tools[kind];
      missing.innerHTML = `${esc(t('noTool', { n: kind === 'claude' ? 'Claude Code' : 'Codex' }))}. <button class="link" type="button" data-link="${kind === 'claude' ? 'https://code.claude.com/docs/en/setup' : 'https://learn.chatgpt.com/docs/cli'}">${t('howInstall')}</button>`; box.querySelector('[data-go]').disabled = !tools[kind];
    };
    form.addEventListener('change', sync); sync(); el.name.focus();
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); const data = { provider: el.provider.value, label: el.name.value.trim(), color: chosenColor(box), current: el.provider.value === 'claude' && Boolean(el.current?.checked), copySettings: el.copy.checked }; dialog.close();
      const p = await attempt(() => api.createProfile(data)); if (!p) return; await load();
      if (data.current) { viewId = p.id; await actions.refresh(p.id); } else actions.login(p.id);
    });
  }
  function editDialog(p) {
    if (!p) return;
    const box = openBox(`${boxHead(t('edit'))}<form><label class="field">${t('name')}<input name="name" maxlength="40" autocomplete="off" value="${esc(nameOf(p))}" /></label>${swatches(colorOf(p))}<div class="actions"><button class="plain" type="button" data-close>${t('cancel')}</button><button class="primary flat">${t('save')}</button></div></form>`, true);
    pickColor(box); box.querySelector('input').select();
    box.querySelector('form').addEventListener('submit', async (e) => { e.preventDefault(); const meta = { label: e.target.elements.name.value.trim(), color: chosenColor(box) }; dialog.close(); await attempt(() => api.setMeta(p.id, meta)); await load(); });
  }
  async function removeDialog(p) { if (p && await confirmBox(t('deleteTitle', { n: nameOf(p) }), t('deleteText'), t('remove'), true)) { if (await attempt(() => api.deleteProfile(p.id), t('deleted')) !== undefined && viewId === p.id) viewId = null; await load(); } }
  function detailsDialog(id) {
    const p = byId(id); if (!p) return; const a = p.analytics || {}, l = limits(p), rows = [];
    if (kindOf(p) === 'codex') rows.push(['tokens', compact(a.tokensTotal)], ['peak', compact(a.maximumTokens)], ['longest', a.longestTaskSeconds ? lasts(a.longestTaskSeconds * 1000) : '—'], ['streak', a.currentStreak ?? '—'], ['best', a.longestStreak ?? '—']);
    const facts = [...rows.map(([k, v]) => [t(k), v]), ...[l.s && [t('window5h'), `${l.s.left}%`], l.w && [t('windowWeek'), `${l.w.left}%`]].filter(kindOf(p) === 'claude' ? Boolean : () => false), ...l.extra.map((x) => [t('weekOf', { n: x.label }), `${x.left}%`])];
    if (p.credits) facts.push([t('credits', { n: '' }).replace(/[:\s]+$/, ''), new Intl.NumberFormat(locale(), { style: 'currency', currency: p.credits.currency || 'USD' }).format((p.credits.used || 0) / 100)]);
    openBox(`${boxHead(nameOf(p), [NAMES[kindOf(p)], planOf(p), document.body.classList.contains('private') ? '' : p.email].filter(Boolean).join(', '))}<dl class="stats">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl><div class="actions"><button class="plain" type="button" data-act="open" data-id="${esc(p.id)}">${t('openTerminal')}</button></div>`);
  }
  dialog.addEventListener('click', (e) => { if (e.target === dialog || e.target.closest('[data-close]')) dialog.close(); });
  dialog.addEventListener('close', () => document.body.append($('toasts')));

  // ---------- Skills ----------
  const skills = { catalog: null, state: { codex: [], claude: [] }, tab: 'all', query: '', to: store.get('skills-to', 'both'), busy: new Set() };
  const OWNERS = { openai: 'OpenAI', anthropics: 'Anthropic', vercel: 'Vercel', 'vercel-labs': 'Vercel', github: 'GitHub', cloudflare: 'Cloudflare', stripe: 'Stripe', supabase: 'Supabase', expo: 'Expo', android: 'Google Android', flutter: 'Google Flutter', firebase: 'Google Firebase', angular: 'Google Angular', 'google-gemini': 'Google Gemini', microsoft: 'Microsoft', dotnet: 'Microsoft .NET', huggingface: 'Hugging Face', getsentry: 'Sentry', trailofbits: 'Trail of Bits', hashicorp: 'HashiCorp', grafana: 'Grafana', docker: 'Docker', greensock: 'GSAP', figma: 'Figma', 'shadcn-ui': 'shadcn/ui', obra: 'Superpowers', addyosmani: 'Addy Osmani', mattpocock: 'Matt Pocock', emilkowalski: 'Emil Kowalski', coreyhaines31: 'Corey Haines', antfu: 'Anthony Fu', wordpress: 'WordPress', 'unity-technologies': 'Unity', 'remotion-dev': 'Remotion', elevenlabs: 'ElevenLabs', mongodb: 'MongoDB', redis: 'Redis', clickhouse: 'ClickHouse', duckdb: 'DuckDB', planetscale: 'PlanetScale', prisma: 'Prisma', neondatabase: 'Neon', netlify: 'Netlify', 'render-oss': 'Render', railwayapp: 'Railway', 'n8n-io': 'n8n', 'langchain-ai': 'LangChain', semgrep: 'Semgrep', 'astral-sh': 'Astral', apollographql: 'Apollo GraphQL', obsidianmd: 'Obsidian', laravel: 'Laravel', resend: 'Resend', clerk: 'Clerk', 'better-auth': 'Better Auth', mapbox: 'Mapbox', 'sanity-io': 'Sanity', sveltejs: 'Svelte', 'vuejs-ai': 'Vue', callstackincubator: 'Callstack', 'cloudai-x': 'CloudAI-X', twostraws: 'Paul Hudson', pbakaus: 'Paul Bakaus', blader: 'Siqi Chen' };
  const owner = (s) => OWNERS[s.repo.split('/')[0].toLowerCase()] || s.repo.split('/')[0];
  const pretty = (s) => { const n = s.title.replace(/-official$/, '').replace(/-/g, ' '); return n[0].toUpperCase() + n.slice(1); };
  const kindsTo = () => (skills.to === 'both' ? ['codex', 'claude'] : [skills.to]);
  const has = (id, kinds = kindsTo()) => kinds.every((k) => skills.state[k].some((s) => s.id === id));
  const about = (s) => s[lang] || s.en;

  async function openSkills(tab) {
    if (dialog.open) dialog.close();
    if (!skills.catalog) skills.catalog = await attempt(() => api.skillCatalog()); if (!skills.catalog) return;
    skills.state = await attempt(() => api.skills()) || skills.state;
    skills.tab = tab || 'all'; skills.query = $('skills-search').value = '';
    $('skills-page').hidden = false; $('main').hidden = true; $('skills').setAttribute('aria-pressed', 'true'); drawSkills(); $('skills-search').focus({ preventScroll: true });
  }
  function closeSkills() { $('skills-page').hidden = true; $('skills').setAttribute('aria-pressed', 'false'); heroKey = ''; draw(); }

  function drawSkills() {
    const { catalog, state, tab } = skills, q = skills.query.trim().toLowerCase(), all = catalog.skills, mine = new Map();
    for (const kind of ['codex', 'claude']) for (const s of state[kind]) { const x = mine.get(s.id) || { ...s, kinds: [] }; x.kinds.push(kind); mine.set(s.id, x); }
    $('skills-tabs').innerHTML = [['all', t('allSkills'), all.length], ...CATS.map((c) => [c, t(`cat_${c}`), all.filter((s) => s.cat === c).length]), ['mine', t('mySkills'), mine.size]].map(([key, name, n]) => `<button type="button" data-tab="${key}" aria-pressed="${key === tab && !q}">${key === 'mine' ? use('check') : ''}<span>${esc(name)}</span><small>${n}</small></button>`).join('');
    document.querySelectorAll('[data-to]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.to === skills.to));
    const packs = $('skills-packs'); packs.hidden = tab !== 'all' || Boolean(q);
    packs.innerHTML = catalog.packs.map((p) => { const left = p.ids.filter((id) => !has(id)), busy = skills.busy.has(`pack-${p.key}`); return `<div class="pack" title="${esc(p.ids.map((id) => pretty(all.find((s) => s.id === id))).join(", "))}"><b>${t(`pack_${p.key}`)}</b><p>${esc(p.ids.map((id) => pretty(all.find((s) => s.id === id))).join(', '))}</p><button class="switch" type="button" data-pack="${p.key}" ${left.length && !busy ? '' : 'disabled'}>${busy ? t('installing') : left.length ? t('installAll') : t('packInstalled')}</button></div>`; }).join('');
    const note = $('skills-note'); note.hidden = !(tab === 'mine' && mine.size > 40); note.textContent = t('tooMany', { n: mine.size });
    if (tab === 'mine' && !q) {
      const list = [...mine.values()].sort((a, b) => a.name.localeCompare(b.name));
      $('skills-list').innerHTML = list.map((s) => `<li class="skill-card"><div><b>${esc(s.name)}</b><p>${esc(s.old ? t('oldTemplate') : s.description)}</p><small>${s.kinds.map((k) => NAMES[k]).join(', ')}</small></div><button class="ghost" type="button" data-drop="${esc(s.id)}" data-kinds="${s.kinds}" aria-label="${t('remove')} ${esc(s.name)}">${use('trash')}</button></li>`).join('') || `<li class="nothing">${t('emptySkills')}</li>`;
      return;
    }
    const score = (s) => { const name = `${s.title} ${s.id}`.toLowerCase().replace(/-/g, ' '), words = q.split(/\s+/), text = `${name} ${s.ru} ${s.uk} ${s.en} ${owner(s)} ${s.need || ''}`.toLowerCase(); return words.every((x) => text.includes(x)) ? (name.startsWith(q) ? 3 : name.includes(q) ? 2 : 1) : 0; };
    const found = q ? all.map((s) => [score(s), s]).filter(([n]) => n).sort((a, b) => b[0] - a[0]).map(([, s]) => s) : tab === 'all' ? all : all.filter((s) => s.cat === tab);
    $('skills-list').innerHTML = found.map((s) => { const done = has(s.id), busy = skills.busy.has(s.id); return `<li class="skill-card" data-skill="${esc(s.id)}"><button class="open-card" type="button" data-skill="${esc(s.id)}" aria-label="${t('details')}: ${esc(pretty(s))}"></button><div><b>${esc(pretty(s))}</b><p>${esc(about(s))}</p><small>${esc(owner(s))}${s.need ? `<i>${esc(t('needs', { n: s.need }))}</i>` : ''}</small></div><button class="switch ${done ? 'done' : ''}" type="button" data-install="${esc(s.id)}" ${done || busy ? 'disabled' : ''}>${busy ? t('installing') : done ? `${use('check')}${t('installed')}` : t('install')}</button></li>`; }).join('') || `<li class="nothing">${t('nothing')}</li>`;
  }
  async function installSkills(ids, key) {
    if (skills.busy.has(key)) return; skills.busy.add(key); ids.forEach((id) => skills.busy.add(id)); drawKeep();
    const r = await attempt(() => api.installSkills(ids, kindsTo())); skills.busy.delete(key); ids.forEach((id) => skills.busy.delete(id));
    if (r) { skills.state = r.state; toast(ids.length === 1 ? t('skillDone', { n: pretty(skills.catalog.skills.find((s) => s.id === ids[0])) }) : t('packDone', { n: r.done })); }
    drawKeep();
  }
  function drawKeep() { const box = $('skills-scroll'), top = box.scrollTop; drawSkills(); box.scrollTop = top; }
  function skillDialog(id) {
    const s = skills.catalog.skills.find((x) => x.id === id); if (!s) return;
    const facts = [[t('files'), s.scripts ? `${s.count}, ${t('scripts')} ${s.scripts}` : s.count], [t('size'), bytes(s.bytes)], [t('license'), s.license && s.license !== 'LICENSE' ? s.license : t('licenseAsk')]];
    const box = openBox(`${boxHead(pretty(s), about(s))}<p class="skill-en">${lang === 'en' ? '' : esc(s.en)}</p><dl class="stats small">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl><p class="pinned">${esc(s.repo)}, ${s.sha.slice(0, 7)}. ${t('versionPinned')}</p><div class="actions"><button class="plain" type="button" data-link="https://github.com/${esc(s.repo)}/tree/${esc(s.sha)}/${esc(s.dir)}">${t('source')}</button>${has(id) ? '' : `<button class="primary flat" type="button" data-yes>${t('install')}</button>`}</div>`);
    box.querySelector('[data-yes]')?.addEventListener('click', () => { dialog.close(); installSkills([id], id); });
  }
  $('skills-page').addEventListener('click', async (e) => {
    const on = (name) => e.target.closest(`[data-${name}]`); let b;
    if ((b = on('tab'))) { skills.tab = b.dataset.tab; skills.query = $('skills-search').value = ''; drawSkills(); $('skills-scroll').scrollTop = 0; }
    else if ((b = on('to'))) { skills.to = b.dataset.to; store.set('skills-to', skills.to); drawKeep(); }
    else if ((b = on('pack'))) installSkills(skills.catalog.packs.find((p) => p.key === b.dataset.pack).ids.filter((id) => !has(id)), `pack-${b.dataset.pack}`);
    else if ((b = on('install'))) installSkills([b.dataset.install], b.dataset.install);
    else if ((b = on('drop'))) { if (await confirmBox(t('deleteTitle', { n: b.dataset.drop }), b.dataset.kinds.split(',').map((k) => NAMES[k]).join(', '), t('remove'), true)) { const r = await attempt(() => api.removeSkill(b.dataset.drop, b.dataset.kinds.split(',')), t('saved')); if (r) skills.state = r; drawKeep(); } }
    else if ((b = on('skill'))) skillDialog(b.dataset.skill);
  });
  let typing = 0; $('skills-search').oninput = (e) => { clearTimeout(typing); typing = setTimeout(() => { skills.query = e.target.value; drawSkills(); $('skills-scroll').scrollTop = 0; }, 90); };
  $('skills-back').onclick = closeSkills;
  $('skills-add').onclick = async () => { const r = await attempt(() => api.importSkills(kindsTo()), t('saved')); if (r) { skills.state = r.state; skills.tab = 'mine'; drawSkills(); } };
  $('skills-open').onclick = () => attempt(() => api.openSkillsFolder(kindsTo()[0]));

  // ---------- Быстрый поиск ----------
  const palette = $('palette');
  function openPalette() {
    palette.innerHTML = `<input type="text" role="combobox" aria-expanded="true" aria-controls="palette-list" autocomplete="off" spellcheck="false" placeholder="${t('find')}" aria-label="${t('find')}" /><ul role="listbox" id="palette-list"></ul>`;
    const input = palette.firstChild, list = palette.lastChild; let items = [], at = 0;
    const commands = [['plus', 'add', addDialog], ['refresh', 'refresh', refreshAll], ['spark', 'skillsLibrary', () => openSkills()], ['eye', 'privacy', togglePrivacy], ['transfer', 'exportLogin', exportLogins]];
    const paint = () => {
      const q = input.value.trim().toLowerCase();
      items = [...ordered().filter((p) => `${nameOf(p)} ${p.email} ${NAMES[kindOf(p)]}`.toLowerCase().includes(q)).map((p) => ({ p, run: () => (p.isActive || needsLogin(p) ? view(p.id) : switchTo(p.id)) })), ...commands.filter(([, key]) => t(key).toLowerCase().includes(q)).map(([icon, key, run]) => ({ icon, text: t(key), run }))];
      at = Math.min(at, Math.max(0, items.length - 1));
      list.innerHTML = items.map((x, i) => `<li role="option" id="option-${i}" data-i="${i}" aria-selected="${i === at}" ${x.p ? `style="--c:${colorOf(x.p)}"` : ''}>${x.p ? `<span class="face">${esc(initials(x.p))}</span><div><b>${esc(nameOf(x.p))}</b><span class="mail">${esc(x.p.email || '')}</span></div><em>${NAMES[kindOf(x.p)]}${x.p.isActive ? `, ${t('active').toLowerCase()}` : leftOf(x.p) >= 0 ? ` ${leftOf(x.p)}%` : ''}</em>` : `${use(x.icon)}<div><b>${esc(x.text)}</b></div>`}</li>`).join('') || `<li class="nothing">${t('nothing')}</li>`;
      if (items.length) input.setAttribute('aria-activedescendant', `option-${at}`); list.children[at]?.scrollIntoView({ block: 'nearest' });
    };
    const go = (i) => { palette.close(); items[i]?.run(); };
    input.oninput = () => { at = 0; paint(); };
    input.onkeydown = (e) => { if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length) { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; paint(); } if (e.key === 'Enter') { e.preventDefault(); if (items.length) go(at); } };
    list.onclick = (e) => { const li = e.target.closest('[data-i]'); if (li) go(+li.dataset.i); };
    paint(); palette.showModal(); input.focus();
  }
  palette.addEventListener('click', (e) => { if (e.target === palette) palette.close(); });
  function view(id) { viewId = id; if (!$('skills-page').hidden) closeSkills(); smooth(() => { drawHero(true); drawList(); }); }

  // ---------- Верхние кнопки ----------
  function togglePrivacy() { const on = document.body.classList.toggle('private'); $('privacy').setAttribute('aria-pressed', on); $('privacy').innerHTML = use(on ? 'eye-off' : 'eye'); store.set('private', on ? '1' : ''); }
  async function refreshAll() { await attempt(() => api.refreshAll(), t('refreshed')); await load(); }
  async function exportLogins() { const password = await askPassword(t('exportTitle'), t('exportText'), true); if (password) await attempt(() => api.exportProfiles(password), t('exported')); }
  async function importLogin() {
    let r = await attempt(() => api.importProfile('')); if (!r) return;
    if (r.needPassword) { const password = await askPassword(t('importTitle'), '', false); if (!password) return; r = await attempt(() => api.importProfile(password, true)); if (!r) return; }
    toast(t('imported')); load();
  }
  const setLang = (next) => { lang = next; store.set('lang', next); api.setSettings?.({ lang: next }); heroKey = ''; words(); draw(); if (!$('skills-page').hidden) drawKeep(); };

  $('add').onclick = $('empty-add').onclick = addDialog;
  $('find').onclick = openPalette;
  $('skills').onclick = () => ($('skills-page').hidden ? openSkills() : closeSkills());
  $('privacy').onclick = togglePrivacy;
  $('transfer').onclick = (e) => showMenu(e.currentTarget, [{ icon: 'login', text: t('importLogin'), run: importLogin }, { icon: 'transfer', text: t('exportLogin'), run: exportLogins }]);
  $('settings').onclick = (e) => {
    const flag = (icon, key) => ({ icon, text: t(key), toggle: true, checked: Boolean(settings[key]), run: async (b) => { settings[key] = !settings[key]; b.setAttribute('aria-checked', settings[key]); await api.setSettings?.({ [key]: settings[key] }); } });
    showMenu(e.currentTarget, [{ title: t('notifications') }, flag('bell', 'notifyReset'), flag('bell', 'notifyLow'), { title: t('behaviour') }, flag('swap', 'restartCodex'), flag('open', 'autostart'), { title: t('language') }, ...Object.entries(LANGS).map(([k, text]) => ({ text, checked: k === lang, run: () => setLang(k) })), { foot: `FoxSwitcher ${settings.version || ''}. ${t('madeBy')}` }]);
  };
  $('sort').onchange = (e) => { sort = e.target.value; store.set('sort', sort); smooth(drawList); };
  $('span').onclick = (e) => { const b = e.target.closest('[data-span]'); if (!b) return; span = +b.dataset.span; document.querySelectorAll('[data-span]').forEach((x) => x.setAttribute('aria-pressed', x === b)); drawLanes(); };
  $('w-min').onclick = () => api.window.minimize(); $('w-max').onclick = () => api.window.toggleMode(); $('w-close').onclick = () => api.window.close();

  document.addEventListener('click', (e) => {
    const link = e.target.closest('[data-link]'); if (link) { attempt(() => api.openExternal(link.dataset.link)); return; }
    const act = e.target.closest('[data-act]'); if (act) { actions[act.dataset.act](act.dataset.id, act); return; }
    const chart = e.target.closest('[data-chart]'); if (chart) { chartKey = chart.dataset.chart; drawHero(true); return; }
    const card = e.target.closest('[data-view]'); if (card) view(card.dataset.view);
  });
  document.addEventListener('pointerdown', (e) => { if (!$('menu').hidden && !e.target.closest('.menu, [aria-expanded]')) hideMenu(); });
  document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.code === 'KeyK') { e.preventDefault(); if (!palette.open && !dialog.open) openPalette(); } if (e.key === 'Escape') { if (!$('menu').hidden) hideMenu(); else if (!$('skills-page').hidden && !dialog.open && !palette.open) closeSkills(); } });
  const tipFor = (node) => { const tip = $('tip'); tip.hidden = !node; if (!node) return; tip.textContent = t(node.dataset.tip); const r = node.getBoundingClientRect(); tip.style.left = `${Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, r.left + r.width / 2 - tip.offsetWidth / 2))}px`; tip.style.top = `${r.bottom + 7}px`; };
  document.addEventListener('pointerover', (e) => tipFor(e.pointerType === 'touch' ? null : e.target.closest?.('[data-tip]')));
  document.addEventListener('focusin', (e) => tipFor(e.target.matches?.(':focus-visible') ? e.target.closest('[data-tip]') : null));
  let sizing = 0; addEventListener('resize', () => { cancelAnimationFrame(sizing); sizing = requestAnimationFrame(() => { if ($('skills-page').hidden) drawLanes(); }); });

  // Раз в секунду тикают только цифры, раз в минуту вся картина. Пока окно спрятано, ничего не рисуем.
  setInterval(() => { if (!document.hidden) document.querySelectorAll('[data-until]').forEach((n) => { const text = lasts(n.dataset.until - Date.now()); if (n.textContent !== text) n.textContent = text; }); }, 1000);
  setInterval(() => { if (!document.hidden) draw(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  api.onChange?.(() => { if (!document.hidden) load(); }); api.onError?.((code) => toast(errorText(code), true));

  if (store.get('private', '')) togglePrivacy();
  words();
  const saved = await Promise.resolve(api.getSettings?.()).catch(() => null); if (saved) settings = { ...settings, ...saved };
  await load(); document.documentElement.dataset.ready = '1';
})();
