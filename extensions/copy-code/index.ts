import { copyToClipboard, type ExtensionAPI, type ExtensionCommandContext, type SessionEntry } from "@earendil-works/pi-coding-agent";
import { Input, Key, Marked, matchesKey, replaceControlCharacters, truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

import { t } from "../i18n.ts";

type CodeBlock = { language: string; code: string };

export function collectCodeBlocks(entries: readonly SessionEntry[]): CodeBlock[] {
  const markdown = new Marked();
  const blocks: CodeBlock[] = [];
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry.type !== "message" || entry.message.role !== "assistant") continue;
    const text = entry.message.content.filter(part => part.type === "text").map(part => part.text).join("\n");
    markdown.walkTokens(markdown.lexer(text), token => {
      if (token.type === "code" && token.text.trim()) {
        blocks.push({ language: token.lang?.split(/\s+/)[0] || "text", code: token.text });
      }
    });
  }
  return blocks;
}

export function pickCodeBlock(ctx: ExtensionCommandContext, blocks: CodeBlock[]): Promise<string | undefined> {
  return ctx.ui.custom<string | undefined>((tui, theme, _keys, done) => {
    const search = new Input({ prompt: t("search", "Search: ") });
    let matches = blocks;
    let selected = 0;
    let scroll = 0;
    let page = 1;
    let maxScroll = 0;
    search.onEscape = () => done(undefined);
    search.onSubmit = () => {
      if (matches[selected]) done(matches[selected].code);
    };
    return {
      get focused() { return search.focused; },
      set focused(value: boolean) { search.focused = value; },
      invalidate() { search.invalidate(); },
      handleInput(data) {
        if (matchesKey(data, Key.up) || matchesKey(data, Key.down)) {
          const delta = matchesKey(data, Key.up) ? -1 : 1;
          selected = Math.max(0, Math.min(matches.length - 1, selected + delta));
          scroll = 0;
        } else if (matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown)) {
          scroll = Math.max(0, Math.min(maxScroll, scroll + (matchesKey(data, Key.pageUp) ? -page : page)));
        } else {
          const before = search.getValue();
          search.handleInput(data);
          if (before !== search.getValue()) {
            const query = search.getValue().toLowerCase();
            matches = blocks.filter(b => b.language.toLowerCase().includes(query) || b.code.toLowerCase().includes(query));
            selected = scroll = 0;
          }
        }
        tui.requestRender();
      },
      render(width) {
        const lines = search.render(width);
        const current = matches[selected];
        if (!current) return [...lines, truncateToWidth(t("empty", "No matches"), width)];
        const rows = Math.max(2, tui.terminal.rows - 5);
        const count = Math.min(matches.length, 7, Math.max(1, Math.floor(rows / 3)));
        const start = Math.max(0, Math.min(selected - Math.floor(count / 2), matches.length - count));
        for (let i = start; i < start + count; i++) {
          const { language, code } = matches[i];
          const label = replaceControlCharacters(`${language}  ${code.trimStart().split("\n", 1)[0]}`);
          const line = truncateToWidth(`${i === selected ? ">" : " "} ${label}`, width);
          lines.push(i === selected ? theme.fg("accent", line) : line);
        }
        lines.push(theme.fg("dim", truncateToWidth(`${t("preview", "Preview")} ${selected + 1}/${matches.length}`, width)));
        page = rows - count;
        const preview = current.code.split("\n").flatMap(line =>
          wrapTextWithAnsi(replaceControlCharacters(line.replaceAll("\t", "    ")), width));
        maxScroll = Math.max(0, preview.length - page);
        scroll = Math.min(scroll, maxScroll);
        lines.push(...preview.slice(scroll, scroll + page));
        lines.push(theme.fg("dim", truncateToWidth(t("keys", "↑↓ Select  Enter Copy  Esc Cancel  PgUp/PgDn Preview"), width)));
        return lines;
      },
    };
  });
}

export default function copyCode(pi: ExtensionAPI): void {
  pi.registerCommand("copy-code", {
    get description() { return t("copy", "Browse and copy code blocks from assistant replies"); },
    async handler(_args, ctx) {
      if (ctx.mode !== "tui") return ctx.ui.notify(t("tui", "Copy code requires interactive mode."), "warning");
      const blocks = collectCodeBlocks(ctx.sessionManager.getBranch());
      if (!blocks.length) return ctx.ui.notify(t("none", "No code blocks in assistant replies."), "info");
      const code = await pickCodeBlock(ctx, blocks);
      if (code === undefined) return;
      try {
        await copyToClipboard(code);
        ctx.ui.notify(t("copied", "Copied code block."), "info");
      } catch (error) {
        ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
      }
    },
  });
}
