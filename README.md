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

- [pi-dcg](packages/pi-dcg/README.md): review shell commands in a terminal menu, with optional [AI advice and limited automatic approval](packages/pi-dcg/README.md#ai-review). Based on [jvm/pi-mono at pi-dcg 0.5.1](https://github.com/jvm/pi-mono/tree/f1087d2595a5b9cf224421191289134e83561f9f/packages/pi-dcg) under its [MIT license](packages/pi-dcg/LICENSE).

- [Copy code](#copy-code): search and copy code blocks from assistant replies.
- [pi-goon](packages/pi-goon/README.md): continue a session without a new model prompt.
- [pi-user-message-box](packages/pi-user-message-box/README.md): render user messages in a bordered box.
- [pi-inline-skills](packages/pi-inline-skills/README.md): invoke skills with inline mentions.

The last three extensions were migrated from their respective standalone repositories. Those archived repositories retain their original commit histories. Their individual licenses and attribution notices remain in `packages/`.

## Task Models

Install `npm:@hcflabs/pi-task-models` in Pi 1.12 or newer to configure profiles with `/task-models`. HCF Labs registers the virtual models itself. Do not load a second alias provider or the HenryQW extension alongside it. Use physical models for each profile.

For child runtimes that do not inherit virtual models, load the HCF Labs `extensions/task-profile-models.ts` entry point. The SDK exports its path as `TASK_PROFILE_MODELS_EXTENSION`. Virtual routes can use physical models outside the session's model scope. Check your provider and fallback choices before enabling them.

## Copy code

Run `/copy-code` to browse Markdown code blocks in assistant replies on the current branch. The newest replies appear first. Blocks within a reply stay in source order. The picker excludes inline code, user messages, thinking, and tool calls and results.

Type to filter by language or code. Use Up and Down to select a block and Page Up and Page Down to scroll its preview. Press Enter to copy the code without Markdown fences using Pi's clipboard support. Press Esc to cancel.

The picker opens even for a single block. If there are no blocks, the command leaves the clipboard unchanged.

## Test

```sh
npm test
```

For each migrated extension, run the development checks in its README. The TypeScript extensions use their own lockfiles and development dependencies.
