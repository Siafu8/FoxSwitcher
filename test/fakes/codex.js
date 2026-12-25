// Поддельный Codex для тестов: отвечает так же, как настоящий app-server, и пишет вход в CODEX_HOME.
const fs = require('node:fs'), path = require('node:path');
const dir = process.env.FAKE_DIR, home = process.env.CODEX_HOME, authFile = path.join(home, 'auth.json');
const log = (text) => fs.appendFileSync(path.join(dir, 'codex.log'), `${text}\n`);
const read = (file, or = null) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return or; } };
const token = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
const claims = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url'));

if (process.argv[2] === 'login') {
  const next = read(path.join(dir, 'next-login.json')); if (!next) { console.error('login cancelled'); process.exit(1); }
  fs.writeFileSync(authFile, JSON.stringify(next)); log(`login ${path.basename(home)}`); process.exit(0);
}
if (process.argv[2] !== 'app-server') process.exit(2);
log(`start ${path.basename(home)} ${Object.keys(process.env).filter((k) => /^(OPENAI|ANTHROPIC|CLAUDE)/i.test(k)).length}`);
const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
let buffer = '';
process.stdin.on('data', (d) => {
  buffer += d; let cut;
  while ((cut = buffer.indexOf('\n')) >= 0) {
    const m = JSON.parse(buffer.slice(0, cut)); buffer = buffer.slice(cut + 1); if (m.id === undefined) continue;
    const auth = read(authFile), email = auth?.tokens && claims(auth.tokens.id_token).email, a = email && read(path.join(dir, 'accounts.json'), {})[email];
    if (a?.hang) return;
    const answers = {
      initialize: () => { send({ method: 'notice', params: {} }); return { userAgent: 'fake' }; },
      'account/read': () => { if (m.params?.refreshToken && a?.expired === 'once') { const all = read(path.join(dir, 'accounts.json')); all[email].expired = false; fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify(all)); } return { account: email ? { type: 'chatgpt', email, planType: a.plan } : auth?.OPENAI_API_KEY ? { type: 'apiKey' } : null, requiresOpenaiAuth: true }; },
      'account/rateLimits/read': () => {
        if (a.expired) throw new Error('Your session has expired. Please sign in again (refresh token was revoked)');
        if (a.rotate) { auth.tokens.refresh_token = `r-${Date.now()}`; auth.last_refresh = new Date().toISOString(); fs.writeFileSync(authFile, JSON.stringify(auth)); log(`rotate ${auth.tokens.refresh_token}`); }
        const w = (used, mins, inHours) => ({ usedPercent: used, windowDurationMins: mins, resetsAt: Math.round(Date.now() / 1000 + inHours * 3600) });
        const codex = { limitId: 'codex', primary: a.s == null ? null : w(a.s, 300, 2), secondary: w(a.w, 10080, 70), planType: a.plan };
        return { rateLimits: codex, rateLimitsByLimitId: { codex, ...(a.extra ? { [a.extra]: { limitName: a.extra, primary: w(12, 10080, 50), secondary: null } } : {}) }, rateLimitResetCredits: { availableCount: a.resets || 0 } };
      },
      'account/usage/read': () => ({ summary: { lifetimeTokens: 5e6, peakDailyTokens: 4e5, longestRunningTurnSec: 321, currentStreakDays: 3, longestStreakDays: 8 }, dailyUsageBuckets: [] }),
    };
    try { const result = answers[m.method](); setTimeout(() => send({ id: m.id, result }), 10); } catch (error) { send({ id: m.id, error: { code: -32600, message: error.message } }); }
  }
});
process.stdin.on('end', () => { log(`end ${path.basename(home)}`); process.exit(0); });
module.exports = { token };
