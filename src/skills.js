// Библиотека Skills. Файлы берутся у автора на GitHub, всегда одной и той же версии:
// в каталоге записан её номер и контрольная сумма каждого файла.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const MARK = '.foxswitcher.json';
const blobSha = (data) => createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex');
const fail = (code, message = code) => { const error = new Error(message); error.code = code; return error; };
const fileUrl = (skill, file) => `https://raw.githubusercontent.com/${skill.repo}/${skill.sha}/${[skill.dir, file].filter(Boolean).join('/').split('/').map(encodeURIComponent).join('/')}`;
const pageUrl = (skill) => `https://github.com/${skill.repo}/tree/${skill.sha}/${skill.dir}`;

// Имена, которые Windows понимает по-своему: потоки «файл:поток», устройства вроде CON, точка или пробел в конце.
const odd = (name) => /[<>:"|?*\x00-\x1f]|[. ]$/.test(name) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name);
function inside(root, relative) {
  if (String(relative).split(/[\\/]/).some(odd)) throw fail('path');
  const target = path.resolve(root, relative);
  if (target !== path.resolve(root) && !target.startsWith(path.resolve(root) + path.sep)) throw fail('path');
  return target;
}
function safeId(id) { if (typeof id !== 'string' || odd(id) || !/^[\p{L}\p{N}][\p{L}\p{N}._ -]*$/u.test(String(id)) || String(id).includes('..')) throw fail('path'); return id; }

async function download(skill, get = fetch) {
  const queue = [...skill.files], out = new Map();
  await Promise.all(Array.from({ length: Math.min(8, queue.length) }, async () => {
    while (queue.length) {
      const [file, sha] = queue.shift(); let data = null, last = null;
      for (let i = 0; i < 3 && !data; i++) {
        try { const r = await get(fileUrl(skill, file), { signal: AbortSignal.timeout(20000) }); if (r.ok) data = Buffer.from(await r.arrayBuffer()); else last = r.status; } catch (error) { last = error.message; }
        if (!data) await new Promise((r) => setTimeout(r, 300 * (i + 1)));
      }
      if (!data) { queue.length = 0; throw fail('offline', `${file}: ${last}`); }
      if (blobSha(data) !== sha) { queue.length = 0; throw fail('changed', file); }
      out.set(file, data);
    }
  }));
  return out;
}

const readMark = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, MARK), 'utf8')); } catch { return null; } };

// Ставит во все папки или ни в одну: сначала всё скачиваем и проверяем, потом пишем.
async function install(skill, roots, { get, trash } = {}) {
  safeId(skill.id);
  for (const root of roots) { const dir = path.join(root, skill.id); if (fs.existsSync(dir) && !readMark(dir)) throw fail('exists', dir); }
  const files = await download(skill, get);
  for (const root of roots) {
    const dir = path.join(root, skill.id), temp = path.join(root, `.${skill.id}.${process.pid}.tmp`);
    fs.rmSync(temp, { recursive: true, force: true });
    try {
      for (const [file, data] of files) { const target = inside(temp, file); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, data); }
      fs.writeFileSync(path.join(temp, MARK), JSON.stringify({ id: skill.id, repo: skill.repo, sha: skill.sha, installedAt: new Date().toISOString() }));
      if (fs.existsSync(dir)) { if (trash) await trash(dir); else fs.rmSync(dir, { recursive: true, force: true }); }
      fs.renameSync(temp, dir);
    } finally { fs.rmSync(temp, { recursive: true, force: true }); }
  }
  return { files: files.size };
}

async function remove(id, roots, trash) {
  let count = 0;
  for (const root of roots) { const dir = inside(root, safeId(id)); if (fs.existsSync(path.join(dir, 'SKILL.md'))) { await trash(dir); count++; } }
  if (!count) throw fail('missing');
  return count;
}

function describe(file) {
  let text; try { const handle = fs.openSync(file, 'r'); const buffer = Buffer.alloc(4096); const size = fs.readSync(handle, buffer, 0, 4096, 0); fs.closeSync(handle); text = buffer.toString('utf8', 0, size); } catch { return null; }
  const head = (text.match(/^\uFEFF?---\s*\r?\n([\s\S]*?)\r?\n---/) || [])[1] || '';
  const field = (key) => { const m = head.match(new RegExp(`^${key}:[ \\t]*(?:[>|][-+]?[ \\t]*\\r?\\n)?([\\s\\S]*?)(?=\\r?\\n[\\w-]+:|$(?![\\s\\S]))`, 'm')); return m ? m[1].replace(/\s+/g, ' ').trim().replace(/^['"]|['"]$/g, '') : ''; };
  return { name: field('name'), description: field('description'), old: /Ты работаешь как специализированный помощник по направлению/.test(text) };
}

function list(root) {
  let entries; try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return []; }
  return entries.filter((e) => (e.isDirectory() || e.isSymbolicLink()) && !e.name.startsWith('.')).map((e) => {
    const dir = path.join(root, e.name), info = describe(path.join(dir, 'SKILL.md')); if (!info) return null;
    const mark = readMark(dir); return { id: e.name, name: info.name || e.name, description: info.description, old: info.old, ours: Boolean(mark), sha: mark?.sha || null };
  }).filter(Boolean);
}

module.exports = { install, remove, list, download, blobSha, fileUrl, pageUrl, describe, MARK };
