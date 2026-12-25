// Интерфейс в настоящем движке: 21 экран на трёх языках в восьми размерах и 150 случайных наборов аккаунтов. npm run test:ui
'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict'), { spawn } = require('node:child_process'), fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const electron = path.join(__dirname, '..', 'node_modules', 'electron', 'dist', 'electron.exe');
test('интерфейс', { timeout: 150000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fox-ui-')), out = path.join(dir, 'result.json'), env = { ...process.env, FOX_UI_OUT: out }; delete env.ELECTRON_RUN_AS_NODE;
  await new Promise((done, no) => { const p = spawn(electron, [path.join(__dirname, 'ui-main.js')], { env, stdio: 'ignore', windowsHide: true }); p.on('close', done); p.on('error', no); t.signal.addEventListener('abort', () => p.kill()); });
  const results = JSON.parse(fs.readFileSync(out, 'utf8')); await new Promise((r) => setTimeout(r, 500)); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); assert.ok(results.length > 600, `экранов ${results.length}: ${results.at(-1)?.bad}`);
  for (const r of results) await t.test(r.name, () => assert.deepEqual(r.bad, []));
});
