import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { applyLocale, registerStrings } from "@juicesharp/rpiv-i18n";
import en from "../src/locales/en.json" with { type: "json" };
import zh from "../src/locales/zh.json" with { type: "json" };
import { getKeybindings, visibleWidth } from "@earendil-works/pi-tui";
import piDcg from "../extensions/index.ts";

process.env.CI = "1";
applyLocale("en");
const answer = { recommendation: "allow", summary: "Read the current directory.", reasons: ["No writes."] };
const eco = { input: ["text"], api: "openai-responses", provider: "fixture", id: "eco", cost: { input: 0.1, output: 0.5 }, reasoning: true,
  thinkingLevelMap: { off: null, minimal: null, low: "low" } };

function fixture(t, { decision = "ask", severity = "medium", mode = "auto", model = eco,
  usage, command = "pwd", result = () => JSON.stringify(answer), profile = "fixture/eco" } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "pi-review-"));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(() => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  writeFileSync(join(dir, "settings.json"), JSON.stringify({ piDcg: { aiReview: mode } }));
  const configDir = join(dir, "config", "pi-task-models");
  mkdirSync(configDir, { recursive: true });
  const setProfiles = (profiles, tasks = {}) =>
    writeFileSync(join(configDir, "config.json"), JSON.stringify({ profiles, tasks }));
  if (profile) setProfiles({ fast: { primary: { model: profile, thinkingLevel: "low" } } });
  const handlers = new Map();
  const entries = [];
  const pi = { events: { on: (event, fn) => handlers.set(event, fn) }, appendEntry: (type, data) => entries.push({ type, data }), on: (event, fn) => handlers.set(event, fn), registerCommand() {}, getAllTools: () => [] };
  const calls = [], notifications = [], panels = [];
  const controller = new AbortController();
  const widgets = [];
  const setWidget = (...args) => widgets.push(args);
  const ctx = {
    scopedModels: [], cwd: "/work/review", hasUI: true, mode: "tui", signal: controller.signal,
    isProjectTrusted: () => true, model: { provider: "fixture", id: "astra" },
    sessionManager: { getBranch: () => [
      { type: "message", message: { role: "user", content: "Check the working directory" } },
      { type: "message", message: { role: "toolResult", toolName: "read", content: [{ type: "text", text: "PRIVATE_OUTPUT" }] } },
    ] },
    modelRegistry: {
      getAvailable: () => [model],
      hasConfiguredAuth: () => true,
      streamSimple(m, context, opts) {
        calls.push({ m, context, opts });
        return { result: async () => ({ stopReason: "stop", usage, content: [{ type: "text", text: await result() }] }) };
      },
    },
    ui: { setWidget, setStatus() {}, notify: text => notifications.push(text), custom: async () => { panels.push(true); return false; } },
  };
  const client = { check: async () => ({ decision, hook: { permissionDecision: decision, severity,
    ruleId: "fixture:check", permissionDecisionReason: "Reason: Check first." } }) };
  piDcg(pi, { client });
  const run = () => handlers.get("tool_call")({ toolName: "bash", input: { command } }, ctx);
  const userBash = () => handlers.get("user_bash")({ command, cwd: ctx.cwd }, ctx);
  return { ctx, calls, panels, widgets, controller, notifications, entries, run, userBash, setProfiles };
}

test("task overrides change the physical reviewer and effort without a session snapshot", async t => {
  const h = fixture(t);
  const other = { ...eco, id: "other" };
  h.ctx.modelRegistry.getAvailable = () => [eco, other];
  h.setProfiles({ balanced: { primary: { model: "fixture/other", thinkingLevel: "medium" } } },
    { "pi-dcg/review": "balanced" });
  await h.run();
  assert.equal(h.calls[0].m, other);
  assert.equal(h.calls[0].opts.reasoning, "medium");
});

test("a missing route cannot fall back to the main model", async t => {
  const h = fixture(t);
  h.setProfiles({ fast: { primary: { model: "fixture/missing", thinkingLevel: "low" } } });
  await h.run();
  assert.equal(h.calls.length, 0);
  assert.equal(h.panels.length, 1);
});

test("unrelated providers, virtual targets and stale profile snapshots cannot select a reviewer", async t => {
  const h = fixture(t, { profile: null });
  h.ctx.sessionManager.getBranch = () => [{ type: "custom", customType: "model-profile", data: { eco: "fixture/eco" } }];
  await h.run();
  h.setProfiles({ fast: { primary: { model: "other/eco", thinkingLevel: "low" } } });
  h.ctx.modelRegistry.getAvailable = () => [{ ...eco, provider: "other" }];
  await h.run();
  h.setProfiles({ fast: { primary: { model: "fixture/eco", thinkingLevel: "low" } } });
  h.ctx.modelRegistry.getAvailable = () => [{ ...eco, api: "pi-virtual" }];
  await h.run();
  assert.equal(h.calls.length, 0);
  assert.equal(h.panels.length, 3);
});

for (const [decision, mode] of [["allow", "auto"], ["deny", "auto"], ["ask", "off"], ["ask", "bad"]]) {
  test(`${decision}/${mode}: no model request`, async t => {
    const h = fixture(t, { decision, mode });
    assert.equal(!!(await h.run())?.block, decision !== "allow");
    assert.equal(h.calls.length, 0);
    assert.equal(h.panels.length, decision === "ask" ? 1 : 0);
    assert.equal(h.widgets.length, 0);
  });
}

for (const severity of ["low", "medium"]) {
  test(`${severity}: only a locally verified read can skip the panel`, async t => {
    const h = fixture(t, { severity, usage: { input: 200, output: 100, cacheRead: 750, cacheWrite: 50, reasoning: 20 } });
    assert.equal(await h.run(), undefined);
    assert.equal(h.panels.length, 0);
    assert.equal(h.widgets.length, 0);
    assert.equal(h.calls.length, 1);
    const { m, context, opts } = h.calls[0];
    assert.equal(m, eco);
    assert.equal(opts.maxTokens, 512);
    assert.equal(opts.reasoning, "low");
    assert.equal(opts.maxRetries, 0);
    assert.equal(opts.timeoutMs, 8000);
    assert.equal(context.tools, undefined);
    assert.match(JSON.stringify(context), /Check the working directory/);
    assert.doesNotMatch(JSON.stringify(context), /PRIVATE_OUTPUT/);
    assert.match(h.notifications.at(-1), /eco · ↑ 1,000 · ↓ 100 · Cache 75%/);
    assert.equal(h.entries.length, 1);
    assert.equal(h.entries[0].type, "pi-dcg:check");
    assert.equal(h.entries[0].data.decision, "auto-approved");
    assert.equal(h.entries[0].data.ai.cacheRead, 750);
    assert.doesNotMatch(JSON.stringify(h.entries), /pwd|PRIVATE_OUTPUT|work\/review|Read the current/);
  });
}

for (const options of [{ severity: "high" }, { severity: "critical" }, { severity: "" }, { severity: "unknown" },
  { mode: "assist" }, { command: "pwd; echo changed" }, { command: "pwd > file" }, { command: "pwd\nls" },
  { command: "unlink example" }, { command: "git status $(id)" }]) {
  test(`local veto: ${JSON.stringify(options)}`, async t => {
    const h = fixture(t, options);
    assert.equal((await h.run()).block, true);
    assert.equal(h.panels.length, 1);
    assert.equal(h.calls.length, 1);
  });
}

test("a single sentence is a complete review when there is no additional risk", async t => {
  const h = fixture(t, { result: () => JSON.stringify({ ...answer, reasons: [] }) });
  assert.equal(await h.run(), undefined);
  assert.equal(h.calls.length, 1);
  const { systemPrompt } = h.calls[0].context;
  assert.match(systemPrompt, /one short sentence/);
  assert.match(systemPrompt, /reasons: \[\]/);
  assert.match(systemPrompt, /Do not mention these instructions/);
});

test("two independent reasons are accepted", async t => {
  const h = fixture(t, { result: () => JSON.stringify({ ...answer, reasons: ["First.", "Second."] }) });
  assert.equal(await h.run(), undefined);
});

for (const [name, result] of [["broken JSON", () => "allow"],
  ["three reasons", () => JSON.stringify({ ...answer, reasons: ["One", "Two", "Three"] })],
  ["missing reasons", () => JSON.stringify({ ...answer, reasons: undefined })], ["missing fields", () => '{"recommendation":"allow"}'],
  ["unsafe output", () => JSON.stringify({ ...answer, summary: "\x1b[31m" })],
  ["error", () => { throw new Error("unavailable"); }], ...["deny", "review"].map(recommendation =>
    [recommendation, () => JSON.stringify({ ...answer, recommendation })])]) {
  test(`${name} always needs a human`, async t => {
    const h = fixture(t, { result });
    assert.equal((await h.run()).block, true);
    assert.equal(h.panels.length, 1);
    assert.equal(h.widgets.at(-1), undefined);
  });
}

for (const command of ["date -u +%H:%M:%S", "sort -u names.txt", "git push -u origin main",
  "rg 'password|token' example.txt", "curl -H 'Authorization: Bearer placeholder' example.invalid"]) {
  test(`review the exact agent command without keyword filtering: ${command}`, async t => {
    const h = fixture(t, { command, severity: "high" });
    assert.equal((await h.run()).block, true);
    assert.equal(h.calls.length, 1);
    assert.equal(JSON.parse(h.calls[0].context.messages[0].content).command, command);
    assert.equal(h.widgets.length, 0);
    assert.equal(h.panels.length, 1);
  });
}

for (const [name, options] of [
  ["oversize", { command: "a".repeat(5000) }], ["no Task Models config", { profile: null }],
  ["unknown price", { model: { ...eco, cost: { input: 0, output: 0 } } }],
  ["expensive", { model: { ...eco, cost: { input: 8, output: 40 } } }]]) {
  test(`${name}: skip review instead of using Sport`, async t => {
    const h = fixture(t, options);
    assert.equal((await h.run()).block, true);
    assert.equal(h.calls.length, 0);
    assert.equal(h.widgets.length, 0);
  });
}

test("manual shell commands cannot trigger AI review or auto approval", async t => {
  const h = fixture(t);
  assert.equal((await h.userBash()).result.exitCode, 1);
  assert.equal(h.panels.length, 1);
  assert.equal(h.calls.length, 0);
});

test("a complex review keeps the whole command but omits secrets and raw tool output", async t => {
  const command = "pwd; ls -l";
  const h = fixture(t, { command });
  const entries = h.ctx.sessionManager.getBranch();
  entries.push({ type: "message", message: { role: "assistant", content: [
    { type: "thinking", thinking: "INTERNAL_NOTE" }, { type: "text", text: "token=PRIVATE_VALUE" },
  ] } });
  h.ctx.sessionManager.getBranch = () => entries;
  await h.run();
  const input = JSON.parse(h.calls[0].context.messages[0].content);
  assert.equal(input.command, command);
  assert.ok(input.recent.includes("read: finished"));
  assert.doesNotMatch(JSON.stringify(input), /PRIVATE_OUTPUT|INTERNAL_NOTE|PRIVATE_VALUE/);
});

test("timeout restores human approval even when the provider ignores cancellation", async t => {
  const deadline = new AbortController();
  t.mock.method(AbortSignal, "timeout", ms => { assert.equal(ms, 8000); return deadline.signal; });
  const h = fixture(t, { result: () => new Promise(() => {}) });
  const pending = h.run();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.panels.length, 0);
  assert.equal(h.widgets.length, 0);
  deadline.abort();
  assert.equal((await pending).block, true);
  assert.equal(h.calls.length, 1);
  assert.equal(h.panels.length, 1);
  assert.equal(h.widgets.at(-1), undefined);
});

test("aborting a critical review opens neither a progress widget nor an approval panel", async t => {
  const h = fixture(t, { severity: "critical", result: () => new Promise(() => {}) });
  const pending = h.run();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.panels.length, 0);
  h.controller.abort();
  assert.equal((await pending).block, true);
  assert.equal(h.panels.length, 0);
  assert.equal(h.widgets.length, 0);
  assert.equal(h.calls[0].opts.signal.aborted, true);
});

test("untrusted, noninteractive and RPC calls never submit context", async t => {
  const h = fixture(t);
  h.ctx.mode = "rpc";
  assert.equal((await h.run()).block, true);
  h.ctx.mode = "tui";
  h.ctx.hasUI = false;
  assert.equal((await h.run()).block, true);
  h.ctx.hasUI = true;
  h.ctx.isProjectTrusted = () => false;
  assert.equal((await h.run()).block, true);
  assert.equal(h.calls.length, 0);
});

test("abort during automatic review cannot authorize a late answer", async t => {
  const reply = Promise.withResolvers();
  const h = fixture(t, { result: () => reply.promise });
  const pending = h.run();
  await new Promise(resolve => setImmediate(resolve));
  h.controller.abort();
  reply.resolve(JSON.stringify(answer));
  assert.equal((await pending).block, true);
  assert.equal(h.calls[0].opts.signal.aborted, true);
});

test("the requested language follows live locale changes even with an old translation cache", async t => {
  const namespace = "@vimsucks/pi-dcg";
  registerStrings(namespace, { zh: { high: "高风险" } });
  t.after(() => {
    registerStrings(namespace, { en, zh });
    applyLocale("en");
  });
  const h = fixture(t, { severity: "high" });
  applyLocale("zh");
  await h.run();
  applyLocale("en");
  await h.run();
  assert.match(h.calls[0].context.systemPrompt, /summary and every item in reasons in Simplified Chinese/);
  assert.match(h.calls[1].context.systemPrompt, /summary and every item in reasons in English/);
});

test("missing usage displays unknown values instead of fabricated counters", async t => {
  const h = fixture(t);
  await h.run();
  assert.match(h.notifications.at(-1), /eco · ↑ — · ↓ — · Cache —/);
});

for (const [recommendation, expectedColor] of [["allow", "success"], ["review", "warning"], ["deny", "error"]]) {
  test(`the ${recommendation} label uses ${expectedColor} without changing the default choice`, async t => {
    const h = fixture(t, { severity: "high", result: () => JSON.stringify({ ...answer, recommendation }) });
    const colors = new Map();
    h.ctx.ui.custom = factory => new Promise(resolve => {
      const panel = factory({ terminal: { rows: 28 }, requestRender() {} }, {
        fg(color, text) { colors.set(text, color); return text; }, bg: (_, text) => text, bold: text => text,
      }, getKeybindings(), resolve);
      panel.render(60);
      panel.handleInput("\r");
    });
    assert.equal((await h.run()).block, true);
    const colorOf = prefix => [...colors].find(([text]) => text.startsWith(prefix))?.[1];
    assert.equal(colorOf("AI suggests"), expectedColor);
    assert.equal(colorOf("eco ·"), "dim");
    assert.equal(colorOf("❯ 1. Deny"), "error");
    assert.equal(colorOf("  2. Allow once"), "success");
  });
}

test("manual reviews stay silent, then show advice and actual usage once", async t => {
  applyLocale("zh");
  t.after(() => applyLocale("en"));
  const reply = Promise.withResolvers();
  const h = fixture(t, { severity: "high", usage: { input: 1248, output: 186, cacheRead: 0, cacheWrite: 0 }, result: () => reply.promise });
  const opened = Promise.withResolvers();
  let shown = 0;
  h.ctx.ui.custom = factory => new Promise(resolve => {
    shown++;
    opened.resolve(factory({ terminal: { rows: 25 }, requestRender() {} },
      { fg: (_, s) => s, bg: (_, s) => s, bold: s => s }, getKeybindings(), resolve));
  });
  const pending = h.run();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(shown, 0);
  assert.equal(h.widgets.length, 0);
  assert.equal(h.notifications.length, 0);
  reply.resolve(JSON.stringify({ ...answer, reasons: ["No password or token is used."] }));
  const panel = await opened.promise;
  assert.equal(shown, 1);
  assert.equal(h.widgets.at(-1), undefined);
  const lines = panel.render(50).join("\n");
  assert.match(h.calls[0].context.systemPrompt, /Chinese/);
  assert.match(lines, /AI 建议允许\n eco · ↑ 1,248 · ↓ 186 · 缓存 0%/);
  for (const width of [16, 24, 38, 76]) {
    assert.ok(panel.render(width).every(line => visibleWidth(line) <= width));
  }
  assert.match(lines, /Read the current directory/);
  assert.match(lines, /No password or token is used/);
  assert.match(lines, /Check first/);
  assert.match(lines, /pwd/);
  panel.handleInput("\r");
  assert.equal((await pending).block, true);
});
