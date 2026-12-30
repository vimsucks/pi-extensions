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
- [Task Models bridge](#task-models-bridge): use configured Task Models profiles as Pi virtual models.
- [pi-goon](packages/pi-goon/README.md): continue a session without a new model prompt.
- [pi-user-message-box](packages/pi-user-message-box/README.md): render user messages in a bordered box.
- [pi-inline-skills](packages/pi-inline-skills/README.md): invoke skills with inline mentions.

The last three extensions were migrated from their respective standalone repositories. Those archived repositories retain their original commit histories. Their individual licenses and attribution notices remain in `packages/`.

## Task Models bridge

Install `npm:@henryqw/pi-task-models` in Pi to manage profiles with `/task-models`. The bridge registers only configured profiles as `task/fast`, `task/balanced`, `task/frontier`, `task/ultra` or `task/fav`. Select an alias in `/model` or use it in an extension that supports Pi virtual models. Run `/reload` after adding or deleting a profile.

New turns and direct requests read the current shared profile. Each profile supplies the physical model and thinking level. Only an explicitly configured fallback is considered. Tool continuations and retries stay on the previous physical route if it remains available. Missing or unusable routes fail instead of using the main model.

The runtime making the request must load the bridge and the physical provider. A parent session's virtual models are not automatically inherited by separate runtimes. The bridge honors Pi's scoped models, rejects virtual targets and does not modify other extensions' settings. An external tool's own model allowlist may only check the alias, not the route behind it. Verify its policy before allowing an alias.

## Copy code

Run `/copy-code` to browse Markdown code blocks in assistant replies on the current branch. The newest replies appear first. Blocks within a reply stay in source order. The picker excludes inline code, user messages, thinking, and tool calls and results.

Type to filter by language or code. Use Up and Down to select a block and Page Up and Page Down to scroll its preview. Press Enter to copy the code without Markdown fences using Pi's clipboard support. Press Esc to cancel.

The picker opens even for a single block. If there are no blocks, the command leaves the clipboard unchanged.

## Test

```sh
npm test
```

For each migrated extension, run the development checks in its README. The TypeScript extensions use their own lockfiles and development dependencies.
