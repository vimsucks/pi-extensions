import { constants, linkSync, lstatSync, renameSync, unlinkSync } from "node:fs";
import { lstat, mkdir, open, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parse } from "smol-toml";
import { DcgProcessError } from "./dcg-client.js";
import { displayLiteral } from "./protocol.js";
import type { Change } from "./recovery.js";

export class PolicyBusyError extends Error {}

export function validRule(rule?: string): rule is string {
  return typeof rule === "string" && rule.length <= 160 && /^\w[\w.-]*:\w[\w.-]*$/.test(rule);
}

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error("Cannot safely update DCG user policy");
}

// Edit only an ordinary table or assignment. Reparse and compare the *entire*
// document so a lookalike inside another table or multiline string cannot win.
export function setAsk(text: string, rule: string): string {
  return editPolicy(text, rule, "ask");
}

export type PolicyMode = "ask" | "deny";

export function editPolicy(text: string, rule: string | undefined, mode: PolicyMode): string {
  check((rule === undefined || validRule(rule)) && (mode === "ask" || mode === "deny"));
  const expected = parse(text);
  const policy = expected.policy ??= Object.create(null);
  check(typeof policy === "object" && !Array.isArray(policy) && !(policy instanceof Date));
  const table = rule ? (policy.rules ??= Object.create(null)) : policy;
  check(typeof table === "object" && !Array.isArray(table) && !(table instanceof Date));
  const key = rule ?? "default_mode";
  const previous = table[key];
  check(previous === undefined || (previous !== mode && (previous === "ask" || previous === "deny")));
  table[key] = mode;

  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const header = rule ? /^\[policy\.rules\][ \t]*(?:#[^\r\n]*)?$/m : /^\[policy\][ \t]*(?:#[^\r\n]*)?$/m;
  const assignment = `${rule ? JSON.stringify(rule) : key} = "${mode}"`;
  let edited: string;
  if (previous) {
    const setting = /^([ \t]*["']?([\w.:-]+)["']?[ \t]*=[ \t]*)["'](?:ask|deny)["']/gm;
    edited = text.replace(setting, (line, prefix, name) => name === key ? `${prefix}"${mode}"` : line);
  } else if (header.test(text)) {
    edited = text.replace(header, line => line + newline + assignment);
  } else {
    const section = rule ? "[policy.rules]" : "[policy]";
    edited = (text ? text + newline : "") + section + newline + assignment + newline;
  }
  check(isDeepStrictEqual(parse(edited), expected));
  return edited;
}

export interface PolicyConfig {
  packs?: { enabled: string[] };
  config_sources: { level: string; path: string; status: string; authority: string }[];
  policy: { default_mode?: string | null; rules: Record<string, string>; packs?: Record<string, string> };
  warnings: unknown[];
}

async function snapshot(path: string) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!file) return;
  try {
    const stat = await file.stat();
    check(stat.isFile() && stat.nlink === 1 && stat.size <= 256 * 1024 && stat.uid === process.getuid?.());
    check(await realpath(path) === path);
    const { buffer, bytesRead } = await file.read(Buffer.alloc(stat.size + 1));
    check(bytesRead === stat.size);
    const bytes = buffer.subarray(0, bytesRead);
    const text = bytes.toString("utf8");
    check(Buffer.from(text).equals(bytes));
    return { text, mode: stat.mode & 0o777, dev: stat.dev, ino: stat.ino };
  } finally {
    await file.close();
  }
}

const chezFlags = ["--no-tty", "--refresh-externals=never"];

async function managedSource(target: string, chez: (args: string[]) => Promise<string>, dataHome: string) {
  let output;
  try {
    output = await chez(["managed", "--path-style", "all", ...chezFlags, "--", target]);
  } catch (error) {
    if (error instanceof DcgProcessError && error.errno === "ENOENT") {
      // Do not mistake a missing executable on this PATH for an unmanaged file.
      const source = await lstat(join(dataHome, "chezmoi")).catch((failure: NodeJS.ErrnoException) => {
        if (failure.code !== "ENOENT") throw failure;
      });
      check(!source);
      return;
    }
    throw error;
  }
  const entries = JSON.parse(output);
  check(entries && typeof entries === "object" && !Array.isArray(entries));
  const values = Object.values<{ absolute: string; sourceAbsolute: string }>(entries);
  if (!values.length) return;
  const [{ absolute, sourceAbsolute }] = values;
  check(values.length === 1 && absolute === target && isAbsolute(sourceAbsolute) &&
    sourceAbsolute !== target && /^(?:private_)?config\.toml$/.test(basename(sourceAbsolute)));
  return sourceAbsolute;
}

export async function preparePolicy(
  rule: string | undefined, env: NodeJS.ProcessEnv, config: (path?: string) => Promise<PolicyConfig>,
  chez: (args: string[]) => Promise<string>, signal: AbortSignal, mode: PolicyMode = "ask",
): Promise<Change> {
  check(env.HOME && isAbsolute(env.HOME) && !env.DCG_CONFIG);
  const roots = [env.XDG_CONFIG_HOME, join(env.HOME, ".config")];
  const dataHome = env.XDG_DATA_HOME || join(env.HOME, ".local/share");
  const inspect = async () => {
    const current = await config();
    check(current.warnings.length === 0 && !current.config_sources.some(s => s.level === "explicit"));
    const users = current.config_sources.filter(s => s.level === "user");
    const user = users.find(s => s.status === "loaded") ?? users[0];
    check(user?.authority === "full" && ["missing", "loaded"].includes(user.status) &&
      roots.some(root => root && isAbsolute(root) && join(root, "dcg", "config.toml") === user.path));
    const target = user.path;
    const source = await managedSource(target, chez, dataHome);
    const live = await snapshot(target);
    check(!!live === (user.status === "loaded"));
    const original = source ? await snapshot(source) : live;
    if (source) check(original && original.text === live?.text);
    return { target, source, live, original };
  };
  const before = await inspect();
  const { target, source, original } = before;
  const destination = source ?? target;
  const edited = editPolicy(original?.text ?? "", rule, mode);
  const matches = (value: PolicyConfig) => (rule ? value.policy.rules[rule] : value.policy.default_mode) === mode;

  return {
    notice: `Rule: ${rule ?? "default_mode"} → ${mode}\nAll matching commands, all projects and DCG clients using your user policy. ` +
      `Nothing runs now.\n${source ? "chezmoi source" : "User file"}:\n` +
      displayLiteral(destination),
    async apply() {
      signal.throwIfAborted();
      const directory = dirname(destination);
      if (!original) await mkdir(directory, { recursive: true, mode: 0o700 });
      check(await realpath(directory) === directory);
      // Serialize bridge writers across sessions. A concurrent editor still
      // requires a fresh snapshot after DCG has validated the staged file.
      const stage = join(directory, ".pi-dcg-update.toml");
      const file = await open(stage, "wx", 0o600).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "EEXIST") throw new PolicyBusyError();
        throw error;
      });
      let replaced = false;
      try {
        await file.writeFile(edited);
        await file.sync();
        const candidate = await config(stage);
        check(candidate.config_sources.some(s => s.level === "explicit" && s.path === stage && s.status === "loaded") &&
          candidate.warnings.length === 0 && matches(candidate));
        if (original) await file.chmod(original.mode);
        const { dev, ino, ctimeMs } = await file.stat();
        const staged = await snapshot(stage);
        check(staged?.text === edited && staged.dev === dev && staged.ino === ino);
        // Do not yield between the final destination check and publication.
        check(isDeepStrictEqual(before, await inspect()));
        signal.throwIfAborted();
        const current = lstatSync(stage);
        check(current.dev === dev && current.ino === ino && current.ctimeMs === ctimeMs);
        if (original) {
          renameSync(stage, destination);
        } else {
          // Unlike rename, link cannot overwrite a concurrently created policy.
          linkSync(stage, destination);
          unlinkSync(stage);
        }
        replaced = true;
        if (source) await chez(["apply", ...chezFlags, "--include=files", "--", target]);
        check((await snapshot(target))?.text === edited && matches(await config()));
      } finally {
        try {
          if (!replaced) {
            const { dev, ino } = await file.stat();
            const current = lstatSync(stage, { throwIfNoEntry: false });
            if (current?.dev === dev && current.ino === ino) unlinkSync(stage);
          }
        } finally {
          await file.close();
        }
      }
    },
  };
}
