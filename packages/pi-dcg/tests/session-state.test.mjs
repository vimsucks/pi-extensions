import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { recordCheck, restoreSessionState, saveDefaults, saveSessionSettings } from "../src/session-state.ts";

const defaults = { aiReview: "assist", onError: "allow" };
const context = sessionManager => ({ sessionManager });
const api = session => ({ appendEntry: (type, data) => session.appendCustomEntry(type, data) });
const denied = { decision: "blocked", severity: "critical", ruleId: "core.git:reset-hard" };
function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), "dcg-panel-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("resume, compaction, fork, tree and new sessions respect the selected branch", t => {
  const dir = temporary(t);
  const session = SessionManager.create(dir, dir);
  const pi = api(session);
  session.appendMessage({ role: "user", content: "hello", timestamp: Date.now() });
  const state = restoreSessionState(context(session), defaults);
  state.settings.enabled = false;
  state.settings.aiReview = "auto";
  state.settings.onError = "block";
  saveSessionSettings(pi, state.settings);
  recordCheck(pi, { decision: "allowed" });
  const forkPoint = session.getLeafId();
  recordCheck(pi, { decision: "manual-approved", ai: { model: "eco", input: 40, output: 8, cacheRead: 60, cacheWrite: 10, cost: 0.0001, durationMs: 120 } });
  session.appendCompaction("summary", forkPoint, 123);
  recordCheck(pi, denied);
  const file = session.getSessionFile();
  const restored = restoreSessionState(context(SessionManager.open(file)), defaults);
  assert.deepEqual(restored.settings, { enabled: true, aiReview: "auto", onError: "block" });
  assert.equal(restored.stats.checked, 3);
  assert.equal(restored.stats.blocked, 1);
  assert.equal(restored.stats.inputTokens, 110);
  assert.equal(restored.stats.cacheReadTokens, 60);
  assert.equal(restored.stats.outputTokens, 8);
  assert.equal(restored.stats.estimatedCost, 0.0001);
  assert.doesNotMatch(readFileSync(file, "utf8"), /"enabled"/);
  assert.doesNotMatch(JSON.stringify(session.buildSessionContext()), /pi-dcg:/);
  const forked = SessionManager.open(file);
  forked.createBranchedSession(forkPoint);
  assert.equal(restoreSessionState(context(forked), defaults).stats.checked, 1);
  session.branch(forkPoint);
  recordCheck(pi, { decision: "manual-denied" });
  const alternate = restoreSessionState(context(session), defaults);
  assert.equal(alternate.stats.checked, 2);
  assert.equal(alternate.stats.blocked, 0);
  assert.equal(alternate.stats.manuallyDenied, 1);
  assert.equal(restoreSessionState(context(SessionManager.inMemory()), defaults).stats.checked, 0);
});

test("invalid records cannot disable protection or corrupt totals", () => {
  const s = SessionManager.inMemory();
  s.appendCustomEntry("pi-dcg:settings", { enabled: false, aiReview: "invalid", onError: "other" });
  s.appendCustomEntry("pi-dcg:check", null);
  s.appendCustomEntry("pi-dcg:check", { decision: "__proto__" });
  s.appendCustomEntry("pi-dcg:check", { decision: "blocked", ai: { cost: -2, input: "x" } });
  const state = restoreSessionState(context(s), defaults);
  assert.deepEqual(state.settings, { enabled: true, ...defaults });
  assert.equal(state.stats.checked, 1);
  assert.equal(state.stats.inputTokens, 0);
  assert.equal(state.stats.estimatedCost, 0);
});

test("saving defaults preserves unrelated settings, never writes enabled and rejects malformed files", t => {
  const file = join(temporary(t), "settings.json");
  writeFileSync(file, JSON.stringify({ other: true, piDcg: { extra: 1 } }));
  saveDefaults({ ...defaults, enabled: false }, file);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { other: true, piDcg: { extra: 1, ...defaults } });
  writeFileSync(file, "not-json");
  assert.throws(() => saveDefaults(defaults, file));
  assert.equal(readFileSync(file, "utf8"), "not-json");
});
