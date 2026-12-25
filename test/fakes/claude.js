// Поддельный Claude Code для тестов: формат ответов взят из документации.
const fs = require('node:fs'), path = require('node:path');
const dir = process.env.FAKE_DIR, home = process.env.CLAUDE_CONFIG_DIR || path.join(process.env.USERPROFILE, '.claude'), file = path.join(home, 'fake-login.json'), args = process.argv.slice(2);
const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
fs.appendFileSync(path.join(dir, 'claude.log'), `${args.join(' ')} @ ${home}\n`);
const me = read(file);
if (args[0] === 'auth' && args[1] === 'login') { const next = read(path.join(dir, 'next-claude.json')); if (!next) process.exit(1); fs.mkdirSync(home, { recursive: true }); fs.writeFileSync(file, JSON.stringify(next)); process.exit(0); }
if (args[0] === 'auth' && args[1] === 'status') { console.log(JSON.stringify(me ? { loggedIn: true, authMethod: 'claude.ai', email: me.email, orgId: me.org, orgName: 'Org', subscriptionType: me.plan, configDirectory: home } : { loggedIn: false, authMethod: 'none', configDirectory: home }, null, 2)); process.exit(me ? 0 : 1); }
if (args[0] === '-p' && args[1] === '/usage') {
  console.log(JSON.stringify({ type: 'system', subtype: 'init' }));
  const at = (h) => new Date(Date.now() + h * 36e5).toISOString(), row = (kind, group, percent, h, scope = null) => ({ kind, group, percent, resets_at: at(h), severity: 'normal', is_active: true, scope });
  if (me && !me.noReport) console.log(JSON.stringify({ type: 'system', subtype: 'local_command_output', usage_report: { rate_limits: { limits: [row('session', 'session', me.s, 3), row('weekly_all', 'weekly', me.w, 90), row('weekly_scoped', 'weekly', 44, 90, { model: { display_name: 'Opus' } })], extra_usage: { is_enabled: true, used_credits: 250, monthly_limit: 5000, currency: 'USD' } } } }));
  console.log(JSON.stringify({ type: 'result', result: 'ok' })); process.exit(0);
}
process.exit(2);
