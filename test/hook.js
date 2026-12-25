// Подключается к программе только в тестах: окно не мешает работать, окна выбора файла отвечают сами, уведомления пишутся в файл.
const Module = require('node:module'), fs = require('node:fs'), path = require('node:path'), load = Module._load, dir = process.env.FAKE_DIR;
let fake = null;
Module._load = function (name, ...rest) {
  const real = load.call(this, name, ...rest); if (name !== 'electron' || !real.app) return real;
  if (fake) return fake;
  const pick = (kind) => { try { return fs.readFileSync(path.join(dir, `${kind}.txt`), 'utf8'); } catch { return ''; } };
  class Window extends real.BrowserWindow { show() { this.setPosition(-5000, 0); this.showInactive(); } focus() {} }
  class Notice { static isSupported() { return true; } constructor(o) { this.o = o; } on() {} show() { fs.appendFileSync(path.join(dir, 'notices.log'), `${this.o.title}|${this.o.body}\n`); } }
  const swap = {}; fake = new Proxy({}, { get: (_, key) => swap[key] ?? real[key] }); const set = (key, value) => { swap[key] = value; };
  set('BrowserWindow', Window); set('Notification', Notice);
  set('dialog', { showOpenDialog: async () => { const f = pick('open'); return { canceled: !f, filePaths: [f] }; }, showSaveDialog: async () => { const f = pick('save'); return { canceled: !f, filePath: f }; } });
  return fake;
};
