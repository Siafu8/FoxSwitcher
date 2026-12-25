// Мост для проверки случайных аккаунтов: список и историю задаёт сама проверка.
'use strict';
let list = [], history = {}, tell = () => {}; const none = async () => null;
window.codexSwitcher = { listProfiles: async () => list, history: async () => history, getSettings: async () => ({ version: '2.0.0' }), setSettings: none, tools: async () => ({ codex: true, claude: true }), onChange: (f) => { tell = f; }, window: { minimize() {}, toggleMode() {}, close() {} }, refresh: none, switchProfile: none, login: none, open: none };
window.fill = async (people, past) => { list = people; history = past; tell(); await new Promise((r) => setTimeout(r, 25)); };
