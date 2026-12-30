# Pi Extensions

Personal extensions for the [Pi coding agent](https://pi.dev/).

## Installation

Install this repository as a Pi package:

```sh
pi install git:github.com/vimsucks/pi-extensions
```

For local development, install the checkout instead:

```sh
cd /path/to/pi-extensions
npm install --omit=dev --legacy-peer-deps
pi install "$PWD"
```

Do not load both installations at the same time. Run `/reload` in Pi after changing a local checkout.

Install [dcg](https://github.com/Dicklesworthstone/destructive_command_guard) to use the command guard. Run `/dcg` to inspect protection, change session settings, or review branch statistics. Do not enable a second copy of pi-dcg. The guard fails open on bridge errors unless you set `PI_DCG_ON_ERROR=block`.

## Language

Install `npm:@juicesharp/rpiv-i18n` as a Pi extension for `/languages`. Select Chinese or English. Menus and notifications use the current language; reload Pi to refresh cached command descriptions. Without the SDK, the interface uses English. The extensions do not translate commands, model input, external diagnostics or user text.

## Extensions

- [pi-dcg](packages/pi-dcg/README.md): review shell commands in a terminal menu, with optional [Eco advice and limited automatic approval](packages/pi-dcg/README.md#eco-review). Based on [jvm/pi-mono at pi-dcg 0.5.1](https://github.com/jvm/pi-mono/tree/f1087d2595a5b9cf224421191289134e83561f9f/packages/pi-dcg) under its [MIT license](packages/pi-dcg/LICENSE).

- [Copy code](#copy-code): search and copy code blocks from assistant replies.
- [Herdr session title](#herdr-session-title): synchronize a Pi session name with its Herdr App tab.
- [pi-goon](packages/pi-goon/README.md): continue a session without a new model prompt.
- [pi-user-message-box](packages/pi-user-message-box/README.md): render user messages in a bordered box.
- [pi-inline-skills](packages/pi-inline-skills/README.md): invoke skills with inline mentions.

The last three extensions were migrated from their respective standalone repositories. Those archived repositories retain their original commit histories. Their individual licenses and attribution notices remain in `packages/`.

## Copy code

Run `/copy-code` to browse Markdown code blocks in assistant replies on the current branch. The newest replies appear first. Blocks within a reply stay in source order. The picker excludes inline code, user messages, thinking, and tool calls and results.

Type to filter by language or code. Use Up and Down to select a block and Page Up and Page Down to scroll its preview. Press Enter to copy the code without Markdown fences using Pi's clipboard support. Press Esc to cancel.

The picker opens even for a single block. If there are no blocks, the command leaves the clipboard unchanged.

## Herdr session title

In a local Herdr App terminal, this extension synchronizes a named interactive Pi session with its tab name. It restores the prior name when Pi exits normally or the session name is cleared. It stops managing the name when it detects a manual rename or more than one terminal in the tab.

It requires `hc` and a running `herdr-app` on `PATH`. It does not handle remote machines, abnormal exits, or tab changes made while the app is unavailable. A name equal to the tab's position is treated as an unnamed tab. Manual changes are checked only when the session starts, changes name, switches, or exits; a change reverted between checks cannot be detected.

## Test

```sh
npm test
```

For each migrated extension, run the development checks in its README. The TypeScript extensions use their own lockfiles and development dependencies.
