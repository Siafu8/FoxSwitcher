// Делает облегчённый каталог для режима показа: node tools/demo-skills.js
const fs = require('node:fs'), path = require('node:path'), src = path.join(__dirname, '..', 'src');
const c = JSON.parse(fs.readFileSync(path.join(src, 'skills.json'), 'utf8'));
c.skills = c.skills.map(({ files, ...s }) => ({ ...s, count: files.length, scripts: files.filter(([f]) => /\.(sh|ps1|py|js|mjs|cjs|ts|rb|bat|cmd|exe)$/i.test(f)).length }));
fs.writeFileSync(path.join(src, 'ui', 'demo-skills.js'), `window.FOX_SKILLS=${JSON.stringify(c)};\n`);
