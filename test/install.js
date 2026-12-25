// Установка и удаление каждого скила во временной папке. Файлы install-1..4 делят каталог, чтобы идти одновременно. Сети нет, содержимое файлов поддельное.
'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const library = require('../src/skills'), catalog = require('../src/skills.json');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fox скилы ')), dir = (name) => { const d = path.join(tmp, name); fs.mkdirSync(d, { recursive: true }); return d; };
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
module.exports = (from, step) => { for (let i = from; i < catalog.skills.length; i += step) one(catalog.skills[i]); };
const one = (s) => test(`скил ${s.id}: ставится, виден в списке, удаляется`, async () => {
  const roots = [dir(`ставим ${s.id}/один`), dir(`ставим ${s.id}/два`)], body = (f) => Buffer.from(f === 'SKILL.md' ? `---\nname: ${s.id}\ndescription: ${s.ru}\n---\nтекст` : `файл ${f}`), byUrl = new Map(s.files.map(([f]) => [library.fileUrl(s, f), body(f)]));
  const get = async (url) => { const data = byUrl.get(url); return { ok: Boolean(data), status: 404, arrayBuffer: async () => data }; };
  const made = { ...s, files: s.files.map(([f]) => [f, library.blobSha(body(f)), body(f).length]) }; assert.equal((await library.install(made, roots, { get })).files, s.files.length);
  for (const root of roots) { for (const [f] of s.files) assert.deepEqual(fs.readFileSync(path.join(root, s.id, f)), body(f)); const [seen] = library.list(root); assert.equal(seen.id, s.id); assert.equal(seen.description, s.ru); assert.ok(seen.ours); assert.equal(fs.readdirSync(root).length, 1); }
  assert.equal(await library.remove(s.id, roots, async (d) => fs.rmSync(d, { recursive: true })), 2); assert.equal(library.list(roots[0]).length, 0); await assert.rejects(library.remove(s.id, roots, async () => {}), { code: 'missing' });
});
