<p align="center"><img src="docs/icon.webp" width="128" alt="" /></p>
<h1 align="center">FoxSwitcher</h1>
<p align="center">Your Codex and Claude Code accounts in one window: how much of the limit is left, when it comes back and whether it lasts until the reset.<br />For Windows 10 and 11.</p>
<p align="center"><a href="README.md">Русский</a> · <a href="README.uk.md">Українська</a> · <b>English</b></p>

![Main window](docs/main.webp)

All screenshots show made-up accounts.

## Features

- **Limits.** The 5-hour window, the week and separate model limits. A chart shows how the limit was used.
- **Forecast.** Works out from your pace whether the limit lasts until the reset and when it runs out.
- **One-click switching.** Codex restarts with the right login. Claude opens in new terminals and VS Code.
- **Reset timeline.** See which account gets its limit back first.
- **Notifications.** When less than 10% is left and when a limit is back.
- **Tray.** The bar under the fox shows what the active account has left, and you can switch right from the menu.
- **Skills library.** 253 skills from 68 repositories and 7 ready-made packs, installed into Codex, Claude or both at once.
- **Password-protected copy of Codex logins** that you can move to another computer.
- **Three languages:** English, Ukrainian, Russian.

<table><tr>
<td><img src="docs/skills.webp" alt="Skills library" /></td>
<td><img src="docs/add.webp" alt="New account" /></td>
<td><img src="docs/settings.webp" alt="Settings" /></td>
</tr></table>

## Getting started

You need Windows, [Node.js](https://nodejs.org/) 22 or newer and at least one of these:

- for Codex: the ChatGPT app with Codex, or the `codex` command line tool;
- for Claude: [Claude Code](https://code.claude.com/docs/en/setup).

```powershell
git clone https://github.com/Siafu8/FoxSwitcher.git
cd FoxSwitcher
npm install
npm start
```

To look around without your own accounts, run `npm run demo`. `npm run build` makes your own installer, there is no ready-made download yet. The first start is in Russian: change the language in the settings menu, the last button at the top.

## How to use it

**Codex**
1. "Add account", a name, "Create and sign in". The regular ChatGPT sign-in page opens.
2. Limits appear right after you sign in.
3. Press "Switch" on the card you need. If Codex is open, it closes and opens again with the new login, so let the current task finish first.

**Claude**
1. "Add account", choose Claude. You can take the current login as it is. For a second one the Claude Code console opens.
2. Press "Switch". New terminals and VS Code windows use the new account. The ones already open keep the old one.

**Skills:** the button with a star. Choose where to install first, then press "Install" on a skill or a pack.

`Ctrl+K` finds an account or an action. The eye button hides e-mail addresses, which is handy for screenshots.

## What happens to my logins

- Codex logins are kept in `%APPDATA%\FoxSwitcher`, encrypted by Windows. Only your Windows account can open them. A plain login file exists in the account folder only while a request is running or its terminal is open.
- The previous Codex login is saved before every switch, and the 10 latest copies are kept.
- FoxSwitcher never reads or copies a Claude login. Each account has its own folder, and Claude Code itself signs in there.
- Limits come from the official programs: `codex app-server` and `/usage` in Claude Code. No third-party servers.
- Skills are downloaded from their authors' pages on GitHub. The version is pinned and every file is checked against its checksum.
- FoxSwitcher never changes accounts on its own, even when a limit runs out. This is on purpose: a person decides.

## Tests

| Command | What it checks | Count |
|---|---|---|
| `npm test` | Codex, Claude, storage, backups, with fake programs instead of real ones | 37 |
| `npm run test:many` | Every skill, every label in three languages, random program answers | 1440 |
| `npm run test:ui` | 21 screens, 3 languages, 8 window sizes and 150 random sets of accounts | 654 |
| `npm run test:app` | The real window in a separate folder: sign-in, switching, import | 18 |

Real accounts take no part in the tests. `FOXSWITCHER_DATA=folder` starts the program with separate data, and then it does not restart Codex or change `CLAUDE_CONFIG_DIR`.

## If something goes wrong

- **"Codex was not found".** Install the ChatGPT app with Codex or set the path in `CODEX_CLI_PATH`. For Claude it is `CLAUDE_CLI_PATH`.
- **"The login expired".** Press "Sign in again". The card and its history stay.
- **Codex keeps its login in the Windows vault.** Set `cli_auth_credentials_store = "file"` in `~/.codex/config.toml` to make switching work.
- **No Claude limits.** The format of `/usage` in Claude Code may change. FoxSwitcher shows the last known numbers.
- **The Claude app did not switch.** It has its own login. FoxSwitcher only changes Claude Code.
- **The blue SmartScreen window** on an installer you built: it is not code-signed.

FoxSwitcher is not affiliated with OpenAI or Anthropic. Skills belong to their authors, and each card shows the license. Check the rules of your own subscriptions yourself.

Made by [Siafu](https://github.com/Siafu8).
