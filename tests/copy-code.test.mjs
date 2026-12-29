import assert from "node:assert/strict";
import test from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import extension, { collectCodeBlocks, pickCodeBlock } from "../extensions/copy-code/index.ts";

function message(text, role = "assistant") {
  return { type: "message", message: { role, content: [{ type: "text", text }] } };
}

const entries = [
  message("```sh\necho old\n```"),
  message("```js\n  first();\n```\n\n> ~~~python\n> print('你好')\n> ~~~"),
  message("```\nuser\n```", "user"),
  message("```\ntool\n```", "toolResult"),
  message("Only `inline` code.\n\n```\n  \n```"),
];
const blocks = [
  { language: "js", code: "  first();" },
  { language: "python", code: "print('你好')" },
  { language: "sh", code: "echo old" },
];

test("scan assistant text newest first, keeping source order within a reply", () => {
  const last = message("No code here.");
  last.message.content.push({ type: "thinking", thinking: "```\nprivate\n```" });
  assert.deepEqual(collectCodeBlocks([...entries, last]), blocks);
});

function open(items) {
  let picker;
  const ctx = { ui: { custom: factory => new Promise(resolve => {
    picker = factory({ terminal: { rows: 18 }, requestRender() {} }, { fg: (_, s) => s }, {}, resolve);
  }) } };
  const result = pickCodeBlock(ctx, items);
  return { picker, result };
}

test("navigate, preview and filter on a narrow screen, then copy raw code", async () => {
  const { picker, result } = open(blocks);
  picker.handleInput("\x1b[B");
  const lines = picker.render(22);
  assert.ok(lines.every(line => visibleWidth(line) <= 22));
  assert.ok(lines.join("\n").includes("你好"));
  for (const char of "OLD") picker.handleInput(char);
  picker.handleInput("\r");
  assert.equal(await result, "echo old");
});

test("one block still opens the picker; Enter on no match does not copy", async () => {
  const { picker, result } = open(blocks.slice(0, 1));
  picker.handleInput("z");
  picker.handleInput("\r");
  picker.handleInput("\x1b");
  assert.equal(await result, undefined);
});

test("empty history notifies instead of falling back to prose", async () => {
  const commands = new Map();
  extension({ registerCommand: (name, command) => commands.set(name, command) });
  const notices = [];
  await commands.get("copy-code").handler("", {
    mode: "tui", hasUI: true, sessionManager: { getBranch: () => [message("No blocks")] },
    ui: { notify: text => notices.push(text) },
  });
  assert.match(notices[0], /no code blocks/i);
});
