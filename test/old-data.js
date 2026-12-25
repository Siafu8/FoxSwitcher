// Делает папку данных в том виде, в каком её оставляла версия 1.1.7.
const { app, safeStorage } = require('electron'), fs = require('node:fs'), path = require('node:path');
app.setPath('userData', process.env.FOXSWITCHER_DATA);
app.whenReady().then(() => {
  const root = process.env.FOXSWITCHER_DATA, list = JSON.parse(fs.readFileSync(path.join(process.env.FAKE_DIR, 'old.json'), 'utf8'));
  for (const { id, raw } of list) { const home = path.join(root, 'profiles', id); fs.mkdirSync(home, { recursive: true }); fs.writeFileSync(path.join(home, 'auth.dpapi'), safeStorage.encryptString(raw).toString('base64')); }
  fs.writeFileSync(path.join(root, 'profiles.json'), JSON.stringify(list.map(({ raw, ...p }) => p), null, 2)); fs.writeFileSync(path.join(root, 'active-profile'), list[0].id); app.quit();
});
