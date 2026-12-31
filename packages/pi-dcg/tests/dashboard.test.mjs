import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyLocale } from "@juicesharp/rpiv-i18n";
import { getKeybindings, visibleWidth } from "@earendil-works/pi-tui";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import piDcg from "../extensions/index.ts";
import { editPolicy } from "../src/user-policy.ts";
import { DcgRecovery } from "../src/recovery.ts";

process.env.CI = "1";
applyLocale("en");

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "pi-dcg-ui-"));
  const file = join(dir, "settings.json");
  const old = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(() => {
    if (old === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = old;
    rmSync(dir, { recursive: true, force: true });
    applyLocale("en");
  });
  writeFileSync(file, JSON.stringify({ theme: "dark", piDcg: { aiReview: "off" } }));
  const session = SessionManager.inMemory(dir);
  const handlers = new Map(), statuses = new Map(), choices = [], panels = [], notices = [];
  let checks = 0;
  const pi = {
    events: { on() {} },
    on: (event, handler) => handlers.set(event, handler), getAllTools: () => [],
    registerCommand: (name, spec) => handlers.set(name, spec.handler),
    appendEntry: (type, data) => session.appendCustomEntry(type, data),
  };
  const ctx = {
    cwd: dir, mode: "tui", hasUI: true, sessionManager: session, isProjectTrusted: () => true, isIdle: () => true,
    ui: {
      theme: { fg: (_, s) => s, bold: s => s },
      setStatus: (key, value) => value ? statuses.set(key, value) : statuses.delete(key),
      notify: text => notices.push(text),
      select: async (message, labels) => choices.shift()?.(message, labels),
      custom: async (factory, options) => {
        assert.equal(options.overlayOptions.anchor, "bottom-center");
        let result, closed = false;
        const terminal = { rows: 15 };
        const box = factory({ terminal, requestRender() {} }, ctx.ui.theme, getKeybindings(), index => { result = index; closed = true; });
        const render = (width = 42) => {
          const lines = box.render(width);
          assert.ok(lines.length <= terminal.rows && lines.every(line => visibleWidth(line) <= width));
          return lines.join("\n");
        };
        const press = key => { render(); box.handleInput(key); };
        const next = panels.shift();
        if (!next) press("\x1b");
        else next({ render, press, terminal });
        assert.ok(closed);
        return result;
      },
    },
  };
  const client = {
    probe: async () => ({ version: "0.18.1" }),
    check: async () => { checks++; return { decision: "deny", hook: { permissionDecision: "deny", ruleId: "core.git:reset-hard" } }; },
  };
  piDcg(pi, { client });
  const check = () => handlers.get("tool_call")({ toolName: "bash", input: { command: "fixture only" } }, ctx);
  const open = async () => {
    await handlers.get("dcg")("", ctx);
    assert.ok(!notices.includes("DCG could not complete the request."), notices.join("\n"));
  };
  return { ctx, handlers, session, client, choices, statuses, panels, notices, check, open, file, checks: () => checks };
}

const enter = ({ press }) => press("\r");
const go = label => ({ press, render }) => {
  for (let n = 0; n < 50; n++) {
    if (render().split("\n").some(line => line.startsWith("❯") && line.includes(label))) return press("\r");
    press("j");
  }
  assert.fail(`Row not found: ${label}`);
};

test("disable is default-cancel, idle and trusted only, temporary and visibly distinct from manual", async t => {
  const h = fixture(t);
  h.panels.push(enter);
  h.choices.push((message, labels) => { assert.match(message, /Disable DCG/); return labels[0]; });
  await h.open();
  assert.equal((await h.check()).block, true);
  assert.match(h.statuses.get("pi-dcg"), /manual$/);
  h.panels.push(enter);
  h.choices.push((_, labels) => labels[1]);
  await h.open();
  assert.match(h.statuses.get("pi-dcg:off"), /OFF$/);
  assert.equal(h.statuses.has("pi-dcg"), false);
  assert.equal(await h.check(), undefined);
  assert.equal(h.checks(), 1);
  assert.equal(h.session.getBranch().length, 1);
  assert.equal(h.session.getBranch()[0].data.decision, "blocked");
  assert.doesNotMatch(JSON.stringify(h.session.getBranch()), /fixture only|enabled/);
  h.panels.push(enter);
  await h.open();
  assert.equal(h.statuses.has("pi-dcg:off"), false);
  assert.equal((await h.check()).block, true);
  h.ctx.isIdle = () => false;
  h.panels.push(enter);
  await h.open();
  assert.equal((await h.check()).block, true);
  h.ctx.isIdle = () => true;
  h.ctx.isProjectTrusted = () => false;
  h.panels.push(enter);
  await h.open();
  assert.equal((await h.check()).block, true);
});

test("reload and resume restore preferences and totals, never the temporary OFF switch", async t => {
  const h = fixture(t);
  h.panels.push(go("AI review"), ({ press }) => { press("k"); press("\r"); });
  h.choices.push((_, options) => options[2], (_, options) => options[1]);
  await h.open();
  assert.match(h.statuses.get("pi-dcg:off"), /OFF$/);
  await h.handlers.get("session_shutdown")({ reason: "reload" }, h.ctx);
  assert.equal(h.statuses.size, 0);
  const handlers = new Map();
  const pi = {
    events: { on() {} },
    on: (name, fn) => handlers.set(name, fn), registerCommand: (name, spec) => handlers.set(name, spec.handler),
    appendEntry: (type, data) => h.session.appendCustomEntry(type, data), getAllTools: () => [],
  };
  piDcg(pi, { client: h.client });
  await handlers.get("session_start")({ reason: "reload" }, h.ctx);
  assert.match(h.statuses.get("pi-dcg"), /auto$/);
  const outcome = await handlers.get("tool_call")({ toolName: "bash", input: { command: "fixture" } }, h.ctx);
  assert.equal(outcome.block, true);
  assert.equal(h.checks(), 1);
  await handlers.get("session_start")({ reason: "resume" }, h.ctx);
  h.panels.push(({ render, press, terminal }) => {
    terminal.rows = 35;
    assert.match(render(), /Policy denied +1/);
    press("\x1b");
  });
  await handlers.get("dcg")("", h.ctx);
  assert.equal(h.panels.length, 0);
  assert.equal(h.notices.includes("DCG could not complete the request."), false);
});

test("AI and error changes follow the branch; saving defaults is separate", async t => {
  const h = fixture(t);
  await h.check();
  const point = h.session.getLeafId();
  h.panels.push(go("AI review"), go("Bridge errors"));
  h.choices.push((_, options) => options[1], (_, options) => options[0]);
  await h.open();
  assert.match(h.statuses.get("pi-dcg"), /assist$/);
  assert.equal(JSON.parse(readFileSync(h.file)).piDcg.aiReview, "off");
  assert.deepEqual(h.session.getLeafEntry().data, { aiReview: "assist", onError: "block" });
  h.panels.push(go("Save as defaults"));
  h.choices.push((_, options) => options[1]);
  await h.open();
  assert.deepEqual(JSON.parse(readFileSync(h.file)), { theme: "dark", piDcg: { aiReview: "assist", onError: "block" } });
  h.client.check = async () => { throw new Error("fixture failure"); };
  assert.equal((await h.check()).block, true);
  assert.match(h.statuses.get("pi-dcg"), /blocking/);
  h.session.branch(point);
  await h.handlers.get("session_tree")({}, h.ctx);
  assert.match(h.statuses.get("pi-dcg"), /fail-open/);
});

test("Chinese dashboard fits narrow screens and exposes all records by scrolling", async t => {
  const h = fixture(t);
  applyLocale("zh");
  await h.check();
  h.panels.push(({ render, press, terminal }) => {
    assert.match(render(), /DCG 0.18.1 · 正常/);
    for (const width of [12, 16, 24, 32, 38, 76]) render(width);
    terminal.rows = 9;
    let content = "";
    for (let i = 0; i < 32; i++) { content += render(32); press("j"); }
    assert.match(content, /策略阻止 +1/);
    assert.match(content, /重新检查 DCG/);
    press("\x1b");
  });
  await h.open();
});

test("global rule edits are separate from viewing and require an explicit second confirmation", async t => {
  const h = fixture(t);
  const edits = [];
  t.mock.method(DcgRecovery.prototype, "readPolicy", async () => ({ packs: { enabled: ["core.git"] }, policy: { default_mode: "ask", rules: { "core.git:reset-hard": "deny" } } }));
  t.mock.method(DcgRecovery.prototype, "prepareSetting", async (_, rule, mode) => ({ apply: async () => edits.push([rule, mode]) }));
  for (const approve of [false, true]) {
    h.panels.push(go("Rules and policy"), go("core.git:reset-hard"));
    h.choices.push((_, labels) => labels[1], (message, labels) => {
      assert.match(message, /core.git:reset-hard: deny → ask/);
      assert.match(message, /all projects/);
      return labels[approve ? 1 : 0];
    });
    await h.open();
    assert.equal(edits.length, Number(approve));
  }
  assert.deepEqual(edits, [["core.git:reset-hard", "ask"]]);
});

test("user policy edits only change the requested mode and preserve comments", () => {
  const text = '[policy]\ndefault_mode = "ask" # keep\n[policy.rules]\n"core.git:reset-hard" = "ask"\n';
  assert.equal(editPolicy(text, undefined, "deny"), text.replace('"ask"', '"deny"'));
  assert.equal(editPolicy(text, "core.git:reset-hard", "deny"), text.replace('"ask"\n', '"deny"\n'));
  assert.throws(() => editPolicy(text, undefined, "allow"));
  assert.throws(() => editPolicy(text, "bad key", "deny"));
});
