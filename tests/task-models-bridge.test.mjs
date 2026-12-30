import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import bridge from "../extensions/task-models-bridge/index.ts";

const model = (id, provider = "fixture") => ({ provider, id, api: "openai-responses", input: ["text"], reasoning: true });
const cheap = model("small");
const large = model("large");
const route = (model, thinkingLevel = "low") => ({ model, thinkingLevel });
const fast = { primary: route("fixture/small") };
const frontier = { primary: route("fixture/large", "medium") };

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "task-bridge-"));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(() => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  const folder = join(dir, "config", "pi-task-models");
  mkdirSync(folder, { recursive: true });
  const file = join(folder, "config.json");
  const definitions = new Map();
  const ctx = { scopedModels: [], modelRegistry: { getAvailable: () => [cheap, large] } };
  function load() {
    definitions.clear();
    bridge({ registerVirtualModel: definition => definitions.set(`${definition.provider}/${definition.id}`, definition) });
  }
  return { ctx, file, definitions, load,
    save: profiles => writeFileSync(file, JSON.stringify({ profiles, tasks: {} })),
    resolve: (request = { reason: "direct" }) => definitions.get("task/fast").route(request, ctx),
  };
}

test("missing config is inert; registration uses only configured profiles and never writes settings", t => {
  const f = fixture(t);
  f.load();
  assert.equal(f.definitions.size, 0);
  f.save({ fast, frontier });
  const original = readFileSync(f.file);
  f.load();
  assert.deepEqual([...f.definitions.keys()], ["task/fast", "task/frontier"]);
  assert.deepEqual(f.resolve(), { model: cheap, thinkingLevel: "low" });
  assert.deepEqual(readFileSync(f.file), original);
});

test("new requests see edits; tool continuations and retries stick to their physical route", t => {
  const f = fixture(t);
  f.save({ fast });
  f.load();
  const previous = f.resolve();
  f.save({ fast: frontier });
  assert.deepEqual(f.resolve({ reason: "user", previous }), { model: large, thinkingLevel: "medium" });
  assert.deepEqual(f.resolve({ reason: "continuation", previous }), previous);
  assert.deepEqual(f.resolve({ reason: "retry", failed: previous }), previous);
  assert.equal(f.resolve().model, large);
  f.save({});
  assert.throws(() => f.resolve(), /fast/);
  f.load();
  assert.equal(f.definitions.size, 0);
});

test("only configured fallbacks may run; virtual targets and out-of-scope models never run", t => {
  const f = fixture(t);
  f.save({ fast });
  f.load();
  const previous = f.resolve();
  f.ctx.scopedModels = [{ model: large }];
  assert.throws(() => f.resolve(), /fast/);
  assert.throws(() => f.resolve({ reason: "continuation", previous }), /fast/);
  f.save({ fast: { ...fast, fallback: frontier.primary } });
  assert.equal(f.resolve().model, large);
  f.ctx.scopedModels = [{ model: cheap, thinkingLevel: "medium" }];
  assert.throws(() => f.resolve(), /fast/);
  f.ctx.scopedModels = [];
  f.ctx.modelRegistry.getAvailable = () => [{ ...cheap, api: "pi-virtual" }];
  assert.throws(() => f.resolve(), /fast/);
});
