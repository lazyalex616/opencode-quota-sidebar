# OpenCode Quota Sidebar

See how much GitHub Copilot, Cursor and ChatGPT Codex usage you have left without leaving OpenCode. The same panel works in the terminal and in OpenCode Desktop.

```text
▼ Quota left                          14:32

  Copilot                             72.00%
  ━━━━━━━━━━━━━━━━━━━━━━━━━━──────────
  280 / 1,000 AI credits        Resets in 6d

  Cursor                              45.00%
  ━━━━━━━━━━━━━━━━────────────────────
  $11.00 / $20.00               Resets in 6d

  OpenAI · 5h                         84.00%
  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━──────
  Resets in 3h
  OpenAI · 7d                         39.00%
  ━━━━━━━━━━━━━━──────────────────────
  Resets in 4d
```

Example with illustrative numbers. Bars show **remaining** quota. Amounts below the bars show **used / total**. Collapse the panel to see one percentage per connected provider. For Codex this is the lowest remaining percentage across its windows.

## Install

Use OpenCode 2.6.4 or a compatible 2.x host. OpenCode 1.x is unsupported. The npm scope is part of the package name.

```sh
opencode plugin add @doomsday616/opencode-quota-sidebar@0.1.0
```

Open a new session view. On Desktop, review the plugin approval prompt for the server RPC capability. If you already have a local copy named `quota-sidebar`, use one copy at a time.

You can also download the [release archive](https://github.com/lazyalex616/opencode-quota-sidebar/releases), extract the package into a permanent folder and add that folder to the `plugins` list in your OpenCode configuration. Point to the folder containing `package.json`.

## Use

Connect an account in OpenCode. The panel hides providers without a saved OAuth connection. You can use any one of these providers on its own.

| Provider | What the panel reads |
| --- | --- |
| GitHub Copilot | GitHub.com premium interactions and AI credits |
| Cursor | The active account's personal allowance, including its selected team context when available. Team pools and on-demand spending are excluded. Requires a provider that registers the `cursor` integration. |
| OpenAI | ChatGPT Codex usage windows, separate from API billing |

Click **Quota left** to collapse or expand. Use `/quota` to refresh. Change accounts in OpenCode as usual. During a switch, only the affected card shows a loading indicator. Late replies for the previous login are discarded.

While a client is connected, the server checks once a minute for readings at least three minutes old. Copilot responses and Codex rate-limit events can update the panel sooner. Cursor gets a delayed refresh after model activity. A failed refresh may leave an older reading marked with its age when the account and reset window still match.

## Privacy and limitations

The server asks OpenCode for the active OAuth connection of each supported integration. It sends each login only to its corresponding usage endpoint on `api.github.com`, `cursor.com` or `chatgpt.com`. The clients receive display values over the `quota` RPC. The plugin has no analytics, account store or cross-device synchronization.

These services can change their usage responses. If a card is unavailable, check the active account and its plan, then run `/quota`. Please strip account information and tokens from bug reports.

## Development

Run `node --test` with Node.js 24 or newer. The tests use synthetic data and require no accounts. OpenCode supplies the terminal and Desktop UI modules. No install step is needed to run the tests.

## Credits

I built the Cursor card with help from [Oleksiy Akimov (@oakimov)](https://github.com/oakimov)'s [cursor-opencode-provider](https://github.com/oakimov/cursor-opencode-provider). In particular, I drew on his [Cursor dashboard request](https://github.com/oakimov/cursor-opencode-provider/blob/e31d05b1365d22e8965fec7ec4f7ded49d3dc086/src/usage-fetch.ts), [allowance calculations](https://github.com/oakimov/cursor-opencode-provider/blob/e31d05b1365d22e8965fec7ec4f7ded49d3dc086/src/usage-limits.ts) and [terminal sidebar](https://github.com/oakimov/cursor-opencode-provider/blob/e31d05b1365d22e8965fec7ec4f7ded49d3dc086/src/tui/index.ts). Thanks, Oleksiy, for making that work available.

This independent project brings Copilot, Cursor and Codex together in one panel. The [MIT license](LICENSE) retains the original copyright notice.
