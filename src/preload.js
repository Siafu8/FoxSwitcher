'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const buttons = { minimize: () => ipcRenderer.send('window:minimize'), toggleMode: () => ipcRenderer.send('window:toggle-mode'), close: () => ipcRenderer.send('window:close') };
const call = (name) => (...args) => ipcRenderer.invoke(`fox:${name}`, ...args);
// В режиме показа мост не создаём: его заменяет demo.js с выдуманными аккаунтами.
if (process.argv.includes('--fox-demo')) contextBridge.exposeInMainWorld('foxWindow', buttons);
else contextBridge.exposeInMainWorld('codexSwitcher', {
  listProfiles: call('list'), history: call('history'), getSettings: call('settings'), setSettings: call('set-settings'), tools: call('tools'),
  createProfile: call('create'), setMeta: call('meta'), login: call('login'), refresh: call('refresh'), refreshAll: call('refresh-all'), switchProfile: call('switch'), open: call('open'), deleteProfile: call('remove'),
  importProfile: call('import'), exportProfiles: call('export'),
  skillCatalog: call('catalog'), skills: call('skills'), installSkills: call('skills-install'), removeSkill: call('skills-remove'), importSkills: call('skills-import'), openSkillsFolder: call('skills-folder'), openExternal: call('link'),
  onChange: (fn) => ipcRenderer.on('fox:change', () => fn()), onError: (fn) => ipcRenderer.on('fox:error', (_event, code) => fn(code)),
  window: buttons,
});
