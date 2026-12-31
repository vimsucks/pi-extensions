# pi-dcg

Check shell commands against your [Destructive Command Guard (dcg)](https://github.com/Dicklesworthstone/destructive_command_guard) policy before Pi runs them. This covers agent commands and your own `!` and `!!` commands.

This local variant is based on [jvm/pi-mono, pi-dcg 0.5.1](https://github.com/jvm/pi-mono/tree/f1087d2595a5b9cf224421191289134e83561f9f/packages/pi-dcg). It retains the [MIT license](LICENSE) and uses a local, bilingual approval menu instead of forwarding short reviews to native confirmation dialogs.

## Install

Install the separate `dcg` executable first. See [Requirements](#requirements) for installation and license details.

Install [the parent package](../../README.md#installation). Do not enable the npm copy of pi-dcg at the same time.

Run `/dcg` in Pi to check availability. **By default, commands can run if the check fails.** Start Pi with `PI_DCG_ON_ERROR=block` to block commands on bridge errors instead.

[Security and telemetry](./SECURITY.md) · [Changelog](./CHANGELOG.md)

## Features

![pi-dcg](./banner.png)

- **Policy enforcement** — block commands that dcg denies.
- **Guard agent and user commands** — cover `bash` and `exec_command` startup calls plus `!command` and `!!command` invocations.
- **Recover from a block** — use `/dcg blocked` to see a safer alternative, grant one future check or change one rule to ask every time.
- **Redirect the agent** — deny a request and tell the agent what to do instead.
- **Your policy stays yours** — honor dcg's Pi-specific profiles, packs, allowlists, exceptions, and audit history.
- **Configurable failure posture** — choose fail-open convenience or fail-closed protection when dcg is unavailable.

`pi-dcg` is a Pi extension bridge. It does not bundle dcg, replace dcg policy, or provide a sandbox.

The TUI footer uses palette-neutral shield icons, with the configured
`blocking`/`fail-open` policy kept in text when unavailable. It does not retain
colors from an old theme. RPC confirmations and notifications remain separate
from this terminal-only status.

### Session dashboard

Open `/dcg` in the terminal. Use Up/Down or j/k to move, Space or Page Down to scroll, Enter to select, and Esc to return. The panel shows the bridge version, health, coverage, available review model, branch statistics and recent policy blocks. Use **Check DCG again** to retry the health probe. RPC clients retain the text status report.

- **Command protection** starts on. Only an idle, trusted terminal session can disable it after a separate confirmation. OFF skips the DCG hook and AI review, including for user shell commands. Re-enable it in the same panel. Reloading, starting or resuming a session, or forking restores protection.
- **AI review** and **Bridge errors** follow the current session branch. Manual means DCG still checks commands without consulting AI. Save as defaults writes only `piDcg.aiReview` and `piDcg.onError` in your user settings. An explicit `PI_DCG_ON_ERROR` takes precedence over the saved default. Branch settings take precedence over defaults.
- **Rules and policy** shows enabled packs, the default policy, rule overrides and rules encountered on this branch. Choose `ask` or `deny` for the default or an individual rule. Confirm the change separately. This edits your DCG user policy across clients and projects, not a Pi session default. The panel does not toggle packs or run blocked commands.
- **Recent blocks** and **Send guidance after denial** use the same flows as `/dcg blocked` and `/dcg redirect`.

Counts cover checks made since this version was installed, not successful command executions. The panel counts AI attempts, including failed requests. Token and estimated cost totals exclude unreported amounts, marked with an asterisk. Cache hit rate uses the total cache reads divided by total input. Pi restores counters from the current branch on resume and tree navigation. Forks inherit only their shared history. Temporary sessions have no persistent file.

### Footer icons

| Display | State | Nerd Font glyph |
| --- | --- | --- |
| 󰕥 auto / assist / manual | DCG is available; the label shows the selected AI mode | `nf-md-shield_check` (`U+F0565`) |
| 󰶚 | Startup health probe is pending | `nf-md-shield_search` (`U+F0D9A`) |
| 󰦞 OFF | Command protection is disabled in this session | `nf-md-shield_off` (`U+F099E`) |
| 󰦞 fail-open | DCG is unavailable; bridge failures allow commands | `nf-md-shield_off` (`U+F099E`) |
| 󰦞 blocking | DCG is unavailable; bridge failures block commands | `nf-md-shield_off` (`U+F099E`) |

The version remains available through `/dcg`. Degraded states always retain the failure policy in
text, rather than relying on shape or color alone. Health is not a guarantee
that a specific command is safe or that dcg provides a sandbox.

Configure the terminal to use **Nerd Font 3 or later**, preferably its **Mono**
variant. There is no text fallback for icons and Pi cannot detect missing glyphs;
an unsupported font may display boxes. Guard decisions do not depend on the
terminal font.

## Requirements

- Node.js 22.19.0 or newer
- Pi with the `tool_call` and `user_bash` hooks
- A separately installed `dcg` executable; dcg 0.6.8 or newer is recommended

Install dcg using its [upstream installation instructions](https://github.com/Dicklesworthstone/destructive_command_guard#installation), review its release-verification guidance, and confirm that the binary is visible in the same environment as Pi:

```bash
dcg --version
```

> **Separate license:** dcg is external software with its own nonstandard license, including an OpenAI/Anthropic rider. It is not included in this package. Review the [dcg license](https://github.com/Dicklesworthstone/destructive_command_guard/blob/main/LICENSE) before installing or using it.

## What it guards

By default, the extension checks both Pi shell events available to extensions:

- agent calls to Pi's `bash` tool, including the managed modes from `pi-processes` and nested calls through codemode (`on` and `only`) or `ctx.executeTool()`;
- third-party `exec_command` startup calls, checked in their resolved `workdir` (`pi-processes` uses `bash`);
- user `!command` and `!!command` invocations.

Pi's separate RPC control-channel `{"type":"bash"}` command does not emit either event in current Pi releases and cannot be intercepted by `pi-dcg`; see [Limitations](#limitations).

For every non-empty command, the extension starts dcg directly without a shell, sends a Claude-compatible `PreToolUse` payload on stdin, and waits for dcg's decision before Pi executes the command.

Pi allows `tool_call` handlers to rewrite tool arguments in sequence. `pi-dcg` checks **in-place** mutations made by earlier handlers, then seals the approved `command`, freezes all startup arguments, and seals their input reference. Changes during asynchronous checks or later changes to mode, cwd, or command block execution. If an earlier handler replaces the entire input object, the checked arguments can differ from those executed. See [Limitations](#limitations).

Managed bash working directories are canonicalized before policy checks and execution, but only when the registered executor advertises the local `pi-processes.bash-workdir.v1` capability and the call uses an explicit managed mode. Ordinary bash ignores extra `workdir` arguments, so those arguments never select its policy directory.

DCG does not replace the bash executor, activate excluded tools, or bypass another extension's approval hooks.

For `exec_command`, DCG canonicalizes `workdir`, checks `cmd` there, and seals all startup arguments against later changes. Interactive `write_stdin` is not DCG-validated: partial input can combine into commands that cannot be safely checked in isolation. `pi-processes` instead requires explicit human approval for every non-empty write. The earlier-input-object replacement limitation below also applies to `exec_command`.

| dcg response | Pi behavior |
| --- | --- |
| Empty stdout / explicit `allow` | Execute the command |
| `permissionDecision: "deny"` | Block and show bounded rule/remediation details |
| `permissionDecision: "ask"` | Request confirmation, subject to the optional [AI review](#ai-review) for agent commands. Block without a UI. |
| Bridge failure | Allow by default, warning when UI is available; configurable to block |

Hard denials stop the original call without prompting. The agent sees a policy block, the reason and any safer alternative, not a redemption code. A user denial tells the agent not to retry an equivalent command without new instructions. Cancellation tells it to stop. A guard failure in blocking mode asks it to report the problem instead of trying again.

DCG confirmation dialogs run one at a time per extension instance, so parallel bash calls cannot replace each other's DCG prompt. Policy checks and allowed commands remain concurrent. Turn cancellation dismisses the active confirmation and blocks queued confirmations; runtime shutdown, including reload or session replacement, also cancels pending checks and confirmations. Cancellation blocks even with `PI_DCG_ON_ERROR=allow`, and a late dialog response cannot approve a cancelled call.

### AI review

Use Pi 1.12 or later. Install `npm:@hcflabs/pi-task-models` and configure `fast` in `/task-models`. Check the `pi-dcg/review` assignment with `/task-models status`. DCG resolves a physical model through the HCF Labs SDK before checking its provider and price. It does not use the virtual model retry mechanism.

AI review is off by default. Use `/dcg` to change it for this branch or add this field to your **user** `~/.pi/agent/settings.json` and run `/reload`:

```json
{ "piDcg": { "aiReview": "auto" } }
```

- `off`: keep the existing approval panel. No model request.
- `assist`: wait silently for the review model, then show the result in the approval panel. You decide.
- `auto`: for a trusted project, an exact local read on the list below with a **low** or **medium** DCG severity can proceed only if the review model also recommends `allow`. Otherwise you decide. Eligible approvals show a notification without opening a panel.

The complete list is `pwd`, `pwd -P`, `ls`, `ls -a`, `ls -l`, `ls -al`, `ls -la`, `git status`, `git status -s`, `git status -sb`, `git status --short`, `git branch --show-current`, `git rev-parse HEAD` and `git rev-parse --show-toplevel`. Extra whitespace, flags, paths, pipelines, redirects and shell substitutions do not match. These commands normally pass DCG directly and then **no review is requested**. High, critical and unknown severity always require manual confirmation for `ask`.

Only agent `ask` decisions in the terminal can start a review. DCG `allow` and `deny`, user `!` and `!!`, RPC, headless sessions and untrusted projects never request one. The `pi-dcg/review` task defaults to `fast`. Use `/task-models` to choose a physical text model and thinking level. The route must be in scope, authenticated and on the active model’s provider. When the active selection is a virtual alias, or the route is missing, too expensive or virtual, the extension asks you directly. There is no automatic fallback to the main model.

Review uses one tool-free request with the resolved task route’s thinking level, a conservative 4,096-token input budget, a 512-token output request and an eight-second deadline. Unknown or zero rates and a maximum estimated token cost above USD 0.001 skip review. Rates come from the provider catalog, not an invoice. Provider overhead, billing and cancellation can vary. Failure, timeout or invalid output returns control to you without an extension retry.

**Privacy:** Review sends the unredacted agent command (including any inline credentials), directory, policy context and limited recent conversation to the review provider. Read [what is sent](SECURITY.md#optional-ai-review) before enabling it.

Reviews run without a progress indicator. Interrupting the turn cancels the review and blocks execution. On timeout or failure the normal approval panel opens without advice.

The approval panel and automatic approval notification show the model, total input tokens (↑), output tokens (↓) and cache hit rate. Total input includes cache reads and writes. The hit rate is the share of total input read from cache. Output already includes reasoning. Missing usage is shown as —.

### Review a command

The full-width panel opens at the bottom of the terminal. It shows the reported severity, escaped command, working directory and reason. It starts on **Deny**. Use Up/Down or a number to select an action, then Enter to confirm. **Allow once** applies to this request only.

- **Esc** or **N** denies immediately. Use `/dcg redirect` afterward to provide guidance.
- **Space** or Page Down advances. **B** or Page Up goes back. **D** toggles details.
- **Y** approves only when the last page of the command is visible, never while viewing details.
- Below 10 rows, use the compact controls: arrows scroll and **Y** approves on the final page. Below 16 columns or 4 rows, enlarge the terminal before approving.

The picker uses the language selected with `/languages`. In Chinese, known rule IDs get a short local explanation. Press **D** to see the original warning with authorization data redacted. Unknown rules retain the original warning. Command arguments are never translated.

The AI reviewer is asked for one sentence about the actual effect and zero to two additional, non-redundant risks. The local checks for automatic approval do not depend on the wording of that explanation.

RPC extension UI receives the full warning in one confirmation. Print/JSON sessions without UI block `ask` decisions. RPC **agent tool calls** are distinct from the excluded RPC control-channel `bash` command.

Run `/dcg` to probe the binary and show the active bridge configuration.

### After a denial

**You chose No:** use `/dcg redirect` in the terminal after denying an agent request, including from a remote terminal. Your note goes to Pi as a user message. It steers the current turn or starts a new one if Pi is idle. The extension doesn't resend the command. Redirection does not apply to `!` or `!!`.

**Policy blocked the command:** open `/dcg blocked` in the terminal. The newest block comes first. Press **M** for another block, **D** for details or **N**/**Esc** to leave it blocked. Available actions depend on the information dcg returned:

- **O → G** — review **one use**, then grant it. Check the directory or project and expiry. The next matching dcg check in that scope can consume the grant, even in another session. This doesn't change your policy.
- **P → S** — review **Ask every time**, then save it for the matched rule in your user policy. This affects **all matching commands across projects and DCG clients** that use that policy. It never sets a rule to allow. Stricter policy can still block, and clients without a confirmation UI may deny.

Both require an idle, trusted session. Page through the confirmation with **Space**. **G** or **S** works only on the last page. Enter never commits a change. **Nothing reruns automatically.** Ask for a retry when ready; the new call still goes through dcg.

The review list holds up to ten distinct command/directory pairs in memory until reload or session shutdown. Pairs over 65,536 characters aren't retained. Recovery requires dcg's structured CLI output. An expired or unverifiable ticket, an explicit blocklist override, or an incompatible CLI can prevent a grant. Use `dcg allow-once list` to inspect dcg's records. Recovery actions are terminal-only. RPC sends a separate manual authorization notification.

**Policy files:** the extension updates just the matching `[policy.rules]` entry in the user `dcg/config.toml` under `$XDG_CONFIG_HOME` or `~/.config`. For a plain file managed by chezmoi it edits the matching source and applies that file. It refuses explicit `DCG_CONFIG` overrides, templates, symlinks, drift, or changes it cannot verify. To undo, restore the previous entry or remove the added key in the same file, then apply it if managed.

**Interrupted save?** Wait for any other Pi session to finish saving. If no save is running, compare `.pi-dcg-update.toml` beside the file shown in the review with `config.toml`. Move the leftover staging file to a private backup location before retrying. Don't commit it to your dotfiles.

## Why this uses hook mode

The short upstream Pi recipe calls `dcg --robot test`. `pi-dcg` deliberately uses dcg's normal hook protocol instead because the current hook path provides the behavior expected from an agent integration:

- Pi-specific agent profiles and their pack/allowlist changes;
- hook policy and confidence handling;
- scoped allow-once checks and pending exception records;
- history/audit integration;
- structured rule, severity, explanation, and remediation fields.

The bridge sets `PI_CODING_AGENT=true` so dcg resolves `[agents.pi]` policy. It also sets `DCG_NO_SELF_HEAL=1` only for the child process: dcg's default hook self-healing targets Claude settings and should not rewrite those files merely because Pi asked for a decision.

## Configuration

`pi-dcg` uses environment variables for bridge behavior. dcg's own `DCG_*` variables and TOML files continue to control policy.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PI_DCG_BIN` | `DCG_BIN`, then `dcg` | Executable name or path. Leading `~/` is expanded. |
| `PI_DCG_TIMEOUT_MS` | `5000` | Whole child-process timeout, from 100 to 60000 ms. |
| `PI_DCG_ON_ERROR` | `allow` | `allow` (fail open) or `block` when the bridge cannot obtain a valid decision. |
| `PI_DCG_GUARD_USER_BASH` | `1` | Set to `0`, `false`, `no`, or `off` to skip user `!`/`!!` commands. |

Examples:

```bash
PI_DCG_BIN="$HOME/.local/bin/dcg" pi
PI_DCG_ON_ERROR=block pi
PI_DCG_GUARD_USER_BASH=0 pi
```

`PI_DCG_ON_ERROR=block` covers bridge failures such as a missing executable, timeout, malformed output, or oversized output. It cannot turn dcg's own intentional fail-open analysis decisions into failures. Configure dcg itself for stricter heredoc and hook behavior.

### Pi-specific dcg policy

Current dcg releases recognize the `pi` agent profile:

```toml
# ~/.config/dcg/config.toml or .dcg.toml
[agents.pi]
trust_level = "medium"
extra_packs = ["database", "containers"]
```

Use real pack or category IDs reported by `dcg packs`.

## Process and data handling

- The policy check sends the command to the local dcg child process over stdin.
- The extension never invokes a shell to start dcg.
- dcg runs with Pi's current working directory for ordinary `bash`, or the resolved command `workdir` for managed `bash` and `exec_command`, preserving project policy and allow-once scope.
- Captured stdout and stderr share a 512 KiB limit.
- dcg's human stderr output is captured rather than copied into Pi logs or model context.
- Denial text sent back to Pi is bounded to prevent context flooding.

On startup, this package also sends the monorepo-standard best-effort install/update telemetry ping to `mocito.dev`, once per package version. It is disabled in CI and respects Pi offline and telemetry settings. It contains the package name/version and platform/runtime/architecture only—never commands, paths, dcg output, or policy.

## Limitations

This extension intercepts Pi events, not operating-system process execution. It cannot see:

- custom tools that execute commands under names other than `bash` or `exec_command`;
- interactive stdin sent to an already-running command;
- Pi's RPC control-channel `{"type":"bash"}` command, which does not emit a `user_bash` event;
- `pi.exec()` or child processes started internally by another extension;
- destructive behavior performed directly through non-shell tools;
- the contents of an opaque script invoked only as `./script.sh` unless dcg can infer or inspect the payload;
- commands that dcg itself intentionally allows after a parse, size, or deadline fallback.

`user_bash` handlers are first-result-wins in Pi. An earlier extension that fully handles `!` commands can prevent later handlers, including `pi-dcg`, from seeing them.

When combining extensions:

- If an earlier `tool_call` handler assigns a new object to `event.input`, Pi can execute the original arguments while DCG checks the replacement. Integrations must mutate argument fields in place, not replace the input object. DCG cannot repair this host contract after the replacement has occurred.
- The confirmation queue covers this DCG instance, not other extensions' dialogs. Pi manages the dialog stack. A startup confirmation and a process-input confirmation are separate decisions.

Use a container, VM, sandbox, restricted credentials, backups, and review controls when a hard security boundary is required.

## Development

From this directory, run:

```sh
npm install
npm run check
npm test
npm run pack:dry-run
```

The host integration tests use the test harness from the same upstream revision and the published pi-processes package as a development dependency.

## License

`pi-dcg` is MIT licensed. dcg is separate external software and is not covered by this package's MIT license. See [THIRD-PARTY-NOTICES](./THIRD-PARTY-NOTICES).
