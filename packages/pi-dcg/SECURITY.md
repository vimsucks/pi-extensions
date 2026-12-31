# Security Policy

## Supported versions

Security fixes are provided for the latest released version of `pi-dcg`.

## Reporting a vulnerability

Do not open a public issue for a suspected vulnerability. Report privately through the repository maintainer's GitHub security contact. Include a description, reproduction steps, affected versions, and suggested mitigation when available.

## Security model

`pi-dcg` is a local guardrail bridge, not a sandbox or authorization boundary. Pi extensions execute with the same permissions as the user running Pi, and dcg is a separately installed executable with those permissions.

The bridge:

- intercepts Pi's built-in agent `bash` calls, including codemode and other `ctx.executeTool()` calls, and, by default, user `!`/`!!` commands;
- intercepts `exec_command` startup, checks `cmd` in the canonical `workdir`, and freezes all startup arguments after approval;
- starts the configured dcg executable directly without a shell;
- sends command text to that local child process on stdin;
- sets the DCG child cwd to Pi's current working directory for ordinary bash, or the canonical command directory for managed bash and `exec_command`;
- honors managed bash cwd only through a non-serialized capability on the registered executor schema, never through agent-supplied arguments alone; extra `workdir` fields on ordinary bash do not change its policy directory;
- validates dcg's structured stdout decision;
- seals an approved agent `bash` command, freezes all startup arguments (including mode and cwd), and seals its input reference so later `tool_call` handlers cannot change them unchecked; detects argument changes during asynchronous policy checks;
- keeps authorization commands and tickets out of model-visible policy guidance; the TUI shows a review shortcut, while RPC retains its manual authorization notification;
- captures but does not log or forward dcg stderr;
- bounds child output and denial text;
- forwards turn/runtime cancellation to policy checks and confirmation dialogs, blocking even in fail-open mode;
- serializes this extension instance's confirmation dialogs without serializing ordinary policy checks or allowing approvals to carry over to another call;
- shows the full escaped command and directory separately from plain-text policy guidance. The terminal panel accepts approval only on the last page of the command, directory, and reason. The optional rule and remediation view cannot approve. RPC clients receive the full warning and control its presentation;
- preserves hard dcg denials without a one-click bypass.

### Session controls and persisted metadata

The terminal dashboard can disable command checks for the current session after explicit confirmation. This removes DCG protection while OFF, including checks on agent and user shell commands. No tool or slash argument toggles protection. OFF is never saved or restored. Other extensions still enforce their own checks.

Pi stores `pi-dcg:check` custom entries containing decisions, rule IDs, severity and optional model usage, cost and duration. The `pi-dcg:settings` entries store AI mode and bridge error handling, not the protection switch. These records do not contain command text, working directories, model responses, or credentials and are not sent to the model. Pi's ordinary session entries can still contain commands. Treat imported session files as sensitive and trust only known sources: restoring a branch can also restore AI review and failure behavior.

Dashboard changes to DCG rules or the default policy affect all clients using that user file. Changing deny to ask can weaken protection. Session preferences are separate from that policy.

### Recovery and redirection

The terminal keeps up to ten recent policy blocks (including the original command, cwd and ticket) in extension memory. This can include private `!!` commands. It doesn't write a separate history, forward these records to the agent or import records from other dcg clients. `/dcg blocked` displays them locally. Clear them with a reload or session shutdown. Pi and dcg may retain their own history.

Recovery is a user command, not a tool. It never authorizes the blocked call or launches the command. Changes require a trusted idle session and a separate last-page key. Single use checks pending code, full hash, cwd, source and expiry, compares the raw dry-run command and scope, and rechecks before asking dcg for a single-use grant without `--force`. The code and hash are CLI arguments visible to local process observers. dcg owns the shared store and resolves project boundaries at grant time. If the returned scope differs from the preview, the bridge attempts to revoke the new grant by full hash. This is not atomic: another session can consume the grant before revocation. Don't change repository boundaries during review.

“Ask every time” weakens the matched rule from blocking to prompting for **every client using that user policy**. It is not limited to Pi, the displayed command or this project. The bridge checks the parsed TOML change, validates an exclusive staging file through dcg and rechecks for drift. It creates a new file without overwriting an existing one or replaces an existing policy by rename. Other editors do not participate in this lock; avoid concurrent edits during a save. Only a regular user file or an identical, plain chezmoi source is supported. It invokes the installed `chezmoi` directly for discovery and targeted apply; trust its configuration and hooks. No project policy is edited. If interrupted after a write, check the grant list or both the source and live policy before retrying. An error is not proof of rollback.

Redirects are **model-visible**. `/dcg redirect` sends a user message with command/template expansion disabled. Don't include secrets. It does not grant permission, evaluates the note as shell input or automatically replays the original command.

The child receives Pi's environment because dcg policy is intentionally configured through `DCG_*` variables. `pi-dcg` additionally sets `PI_CODING_AGENT=true`, `DCG_NO_SELF_HEAL=1`, and no-color flags for that child. Environment values are never logged or sent over the network by this package.

### Optional AI review

Only the user settings file can enable review. Project settings cannot opt in. Neither mode changes an `allow` or `deny` decision. The extension does not register an approval tool or write a DCG exception. Automatic approval is confined to [specific commands](README.md#ai-review), trusted projects and exact low or medium severity on terminal agent requests. Command names are not a sandbox: aliases, shell initialization, Git configuration and the executable search path must be trusted. Use `assist` or `off` if those assumptions do not hold.

A review sends the full command, working directory, rule ID, severity, DCG reason and a bounded excerpt of the last user message. Complex commands can also include preceding assistant prose and tool names with completion status. It does not include tool output, thinking, environment dumps or the full transcript. The full agent command goes to the review provider without redaction, including any inline credentials. Only optional conversation excerpts are screened for common credential patterns. This screening cannot detect every secret. Leave review off for sensitive work. Provider retention policies apply. The extension stores usage metadata but not the review text.

The model receives untrusted text and no tools. Advice can be wrong or manipulated. The approval panel keeps the escaped command and policy reason separate. The terminal shows neither a progress indicator nor approval controls during the request. The panel opens only after the review finishes or fails, with denial selected by default. Cancelling the turn blocks execution; a late answer cannot authorize it.

### Local confirmation panel

All terminal approvals use Pi's custom overlay, not a native confirmation title or a question tool. The default selection is **Deny**. Approval requires the last page of the command to be visible. The details view never accepts approval. Moshi's native confirmation forwarding does not apply. Review the entire command and directory in the terminal; any client that can type in this terminal can respond.

### Failure behavior

Bridge failures default to visible fail-open behavior to match dcg's integration philosophy. Set `PI_DCG_ON_ERROR=block` to block when the bridge cannot start dcg, times out, exceeds output limits, receives a nonzero exit, or cannot validate stdout.

This setting cannot detect dcg's internal intentional fail-open paths, which may return a valid allow after size, parse, AST, or deadline fallback. Configure dcg itself for stricter analysis where supported.

Turn abort and runtime shutdown cancel active and queued DCG confirmations. Late UI responses cannot reverse cancellation. Print/JSON sessions without UI block `ask`; RPC clients can answer through the extension UI protocol. This does not extend coverage to RPC control-channel shell commands.

### Host composition limits

Command sealing protects against later `tool_call` mutations, not a replacement of the entire input object by an earlier handler. In tests on Pi 1.10.0, Pi retained the original execution arguments while DCG saw the replacement. Earlier handlers must mutate argument fields in place. Do not assume that every combination of hooks executes exactly the checked command.

The confirmation queue is local to one DCG extension instance. Pi owns
the dialog stack. Mixed DCG startup and process-input tests verify that
closing a prompt restores the preceding prompt and that denials are separate.
No local host patch or approval bypass is authorized.

The real-session tests record these host limitations explicitly. They are not passing safety guarantees. No global fail-open switch, model-callable bypass, executor replacement, new credential flow, or additional command logging is introduced.

### Known bypasses

The extension cannot intercept arbitrary process creation. Important bypasses include:

- custom tools with names other than `bash` or `exec_command`;
- incremental `write_stdin` input (the separate human approval in `pi-processes` is not a DCG safety decision);
- Pi's RPC control-channel `{"type":"bash"}` command, which does not emit a `user_bash` event;
- `pi.exec()` and child processes started inside another extension;
- non-shell file, database, cloud, or API operations;
- opaque generated scripts and dynamic payloads dcg cannot inspect;
- earlier Pi `user_bash` handlers that fully replace execution;
- dcg rules, packs, safe patterns, allowlists, bypass variables, and fail-open analysis behavior.

Use least-privilege credentials, version control, backups, containers/VMs, and OS-level sandboxing when destructive operations must be prevented rather than merely guarded.

## External dcg dependency and license

`pi-dcg` does not bundle or redistribute Destructive Command Guard. Users install it separately and are responsible for reviewing its code, releases, provenance, and nonstandard license, including its OpenAI/Anthropic rider. This package's MIT license does not apply to dcg.

## Telemetry

On startup, `@mocito/install-telemetry` sends a best-effort install/update telemetry ping to the configured telemetry endpoint once per package version unless disabled by CI, `PI_OFFLINE`, `PI_TELEMETRY`, or Pi's `enableInstallTelemetry` setting. The ping includes only package name/version and platform/runtime/architecture. It never includes commands, paths, dcg decisions, stderr, configuration, environment variables, prompts, credentials, or policy.
