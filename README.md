# OpenCode Quota Sidebar

Check your remaining GitHub Copilot, Cursor and ChatGPT Codex usage in the OpenCode terminal or Desktop sidebar. Switch a Copilot or Cursor account without losing sight of the other balances.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/lazyalex616/opencode-quota-sidebar/main/docs/sidebar-dark.png">
    <img src="https://raw.githubusercontent.com/lazyalex616/opencode-quota-sidebar/main/docs/sidebar-light.png" width="322" alt="OpenCode Desktop quota sidebar showing 72% of Copilot credits and 45% of Cursor usage left, plus separate five-hour and seven-day Codex limits">
  </picture>
  <br>
  <em>OpenCode Desktop 2.6.4, captured with sample balances.</em>
</p>

The bars show **what’s left**. The amounts below them show **used / total**. In the example above, the five-hour Codex window has 84% left, but the weekly window has just 39%. Collapse the panel and you’ll see 39%, the tighter limit.

## Install

Use OpenCode 2.6.4 or a compatible 2.x host. Include the npm scope in the package name.

```sh
opencode plugin add @doomsday616/opencode-quota-sidebar@0.2.0
```

If you pinned an older version, replace that entry in your OpenCode configuration. Keep only one copy of the sidebar enabled. Open a session and approve the Desktop plugin’s server RPC capability if prompted.

You can also download the [release archive](https://github.com/lazyalex616/opencode-quota-sidebar/releases/latest), extract it and add the folder containing `package.json` to the `plugins` list.

## Language

Desktop follows the app language, including changes made while a window is open. The terminal follows the system locale. Chinese locales use Simplified Chinese. Other locales use English.

| Command | Effect |
| --- | --- |
| `/quota-language en` | Use English |
| `/quota-language zh` | Use Simplified Chinese |
| `/quota-language auto` | Follow the app or system again |

Desktop and the terminal remember their choices separately. Switching languages uses the current readings and leaves your accounts alone.

## Accounts and usage

Connect any of the following accounts in OpenCode. The sidebar shows only supported OAuth connections.

| Provider | What the panel shows |
| --- | --- |
| GitHub Copilot | Premium interactions and AI credits for GitHub.com accounts |
| Cursor | Your personal allowance in the selected team context, excluding team pools and on-demand spending. Requires a provider that registers the `cursor` integration. |
| OpenAI | Each Codex usage window on your ChatGPT plan, with its own reset countdown |

Click **Quota left** to collapse the panel. Use `/quota` to refresh. While the sidebar has a client, the server checks once a minute for readings at least three minutes old. Copilot replies and Codex rate-limit events can update the display sooner. Cursor gets a delayed refresh after model activity.

Click **Copilot** or **Cursor**, or run `/quota-copilot` or `/quota-cursor`, to compare saved accounts. Selecting a different row changes OpenCode’s active connection on this device. Only that card shows a loading indicator. Late responses for the previous account are discarded.

Right-click a Copilot row on Desktop to give it a local alias or pause checks for an inactive account. In the terminal, use **Ctrl+E** to rename, **Ctrl+T** to pause or resume and **Ctrl+R** to refresh. An alias changes the sidebar label only. Use `/quota-names` to show or hide account names on the cards.

## Privacy and troubleshooting

The plugin asks OpenCode to resolve saved OAuth connections. The sidebar reads the active accounts. Opening a picker also checks eligible, unpaused accounts for that provider. Requests go to the corresponding usage endpoint on `api.github.com`, `cursor.com` or `chatgpt.com`. The plugin stores aliases and pause preferences in OpenCode’s local plugin storage.

Account labels and balances can travel to connected clients over the quota RPC even when names are hidden on screen. Credentials stay out of RPC responses. Close account pickers and check screenshots for personal information before sharing them.

If a refresh fails, a previous balance may remain visible with its age while the account and reset window still match. Check the active sign-in and run `/quota` to retry.

## Development

Run `node --test` with Node.js 24 or newer. To exercise the terminal language commands, run `bun test ./checks/terminal.bun.ts`. Tests use synthetic accounts. OpenCode supplies the UI modules.

## Credits

I built the Cursor card with help from [Oleksiy Akimov (@oakimov)](https://github.com/oakimov)'s [cursor-opencode-provider](https://github.com/oakimov/cursor-opencode-provider). In particular, I drew on his [Cursor dashboard request](https://github.com/oakimov/cursor-opencode-provider/blob/e31d05b1365d22e8965fec7ec4f7ded49d3dc086/src/usage-fetch.ts), [allowance calculations](https://github.com/oakimov/cursor-opencode-provider/blob/e31d05b1365d22e8965fec7ec4f7ded49d3dc086/src/usage-limits.ts) and [terminal sidebar](https://github.com/oakimov/cursor-opencode-provider/blob/e31d05b1365d22e8965fec7ec4f7ded49d3dc086/src/tui/index.ts). Thanks, Oleksiy, for making that work available.

This independent project brings Copilot, Cursor and Codex together in one panel. The [MIT license](LICENSE) retains the original copyright notice.
