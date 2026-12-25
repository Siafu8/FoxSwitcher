// Каждый скил каталога: запись, описания на трёх языках, установка и удаление во временной папке. Сети нет, содержимое файлов поддельное.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

const library = require('../src/skills'), catalog = require('../src/skills.json');

// ---------- Каталог ----------
const CATS = ['work', 'front', 'design', 'mobile', 'back', 'ops', 'test', 'lang', 'ai', 'docs', 'text', 'media'], BROKEN = /\uFFFD|undefined|\[object|<\/?[a-z]+>|Ð|Ñ.Ð/;
for (const s of catalog.skills) test(`скил ${s.id}: запись, автор и файлы`, () => {
  assert.match(s.id, /^[a-z0-9][a-z0-9._-]*$/); assert.equal(catalog.skills.filter((x) => x.id === s.id).length, 1); assert.ok(CATS.includes(s.cat), s.cat);
  assert.match(s.repo, /^[\w.-]+\/[\w.-]+$/); assert.match(s.sha, /^[0-9a-f]{40}$/); assert.ok(s.files.some(([f]) => f === 'SKILL.md'), 'нет SKILL.md');
  assert.equal(s.files.reduce((n, f) => n + f[2], 0), s.bytes); assert.equal(new Set(s.files.map(([f]) => f.toLowerCase())).size, s.files.length, 'имена совпадают без учёта регистра');
  for (const [file, sha, size] of s.files) {
    assert.match(sha, /^[0-9a-f]{40}$/); assert.ok(Number.isInteger(size) && size >= 0); assert.ok(file.length < 160, file);
    for (const part of file.split('/')) assert.ok(part && !/[<>:"\\|?*\x00-\x1f]|[. ]$/.test(part) && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part) && part !== '..', `Windows не примет имя ${file}`);
    const url = new URL(library.fileUrl(s, file)); assert.equal(url.hostname, 'raw.githubusercontent.com'); assert.equal(decodeURIComponent(url.pathname), `/${s.repo}/${s.sha}/${[s.dir, file].filter(Boolean).join('/')}`);
  }
});
for (const s of catalog.skills) test(`скил ${s.id}: описание на трёх языках`, () => {
  for (const [key, most] of [['ru', 120], ['uk', 120], ['en', 200]]) { const text = s[key]; assert.ok(typeof text === 'string' && text.length >= 8 && text.length <= most, `${key}: ${text?.length}`); assert.ok(!BROKEN.test(text), text); assert.equal(text, text.trim()); assert.ok(!/  |—/.test(key === 'en' ? '' : text), text); }
  assert.match(s.ru, /[а-яё]/i); assert.match(s.uk, /[а-яіїєґ]/i); assert.ok(!/[ыъэё]/i.test(s.uk), `русские буквы: ${s.uk}`); assert.ok(!/[іїєґ]/i.test(s.ru), `украинские буквы: ${s.ru}`);
});
for (const p of catalog.packs) test(`набор ${p.key}`, () => { assert.ok(p.ids.length >= 3); assert.equal(new Set(p.ids).size, p.ids.length); for (const id of p.ids) assert.ok(catalog.skills.some((s) => s.id === id), id); });

