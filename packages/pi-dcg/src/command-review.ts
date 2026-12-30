import { DynamicBorder, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

import { formatReviewUsage, type AIReviewResult } from "./ai-review.js";
import { t } from "./i18n.js";

export interface Review {
  command: string;
  cwd: string;
  summary: string;
  severity: string;
  details: string;
  ruleId?: string;
  advice?: AIReviewResult;
}

interface ReviewLine {
  text: string;
  color: "text" | "muted" | "warning" | "success" | "error" | "dim";
}

export interface ReviewPage {
  title: string;
  review: Review;
  notice?: string;
  actions: (width: number, ready: boolean) => string;
  keys: string;
  requireEnd?: boolean;
  choices?: string[];
}

function risk(severity: string): [label: string, background?: string, foreground?: string] {
  const white = "255;255;255";
  const black = "0;0;0";
  switch (severity.toLowerCase()) {
    case "critical": return [t("critical", "Critical"), "220;38;38", white];
    case "high": return [t("high", "High"), "249;115;22", black];
    case "medium": return [t("medium", "Medium"), "250;204;21", black];
    case "low": return [t("low", "Low"), "37;99;235", white];
    default: return [severity || t("review", "Review command")];
  }
}

// Prose wrapping trims spaces at line breaks. Shell literals must keep them.
function wrapLiteral(message: string, width: number): string[] {
  const rows: string[] = [];
  const segments = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  for (const line of message.split("\n")) {
    let start = 0;
    let used = 0;
    for (const { index, segment } of segments.segment(line)) {
      const cells = visibleWidth(segment);
      if (used + cells > width) {
        rows.push(line.slice(start, index));
        start = index;
        used = 0;
      }
      used += cells;
    }
    rows.push(line.slice(start));
  }
  return rows;
}

function layout({ review, notice }: ReviewPage, width: number, inDetails: boolean): ReviewLine[] {
  const lines: ReviewLine[] = [];
  const add = (color: ReviewLine["color"], rows: string[]) => {
    for (const text of rows) lines.push({ text, color });
  };
  // The approval decision and model always use the original, sanitized policy text.
  const warning = review.ruleId && review.summary && review.details
    ? t(`rule.${review.ruleId}`, review.summary)
    : review.summary;
  if (inDetails) {
    if (warning !== review.summary) add("warning", wrapTextWithAnsi(review.summary, width));
    add("text", wrapTextWithAnsi(review.details, width));
  } else {
    if (review.advice) {
      const { recommendation, summary, reasons } = review.advice;
      const label = recommendation === "allow" ? t("aiAllow", "AI suggests allowing")
        : recommendation === "deny" ? t("aiDeny", "AI suggests denying") : t("aiReview", "AI suggests review");
      const color = recommendation === "allow" ? "success" : recommendation === "deny" ? "error" : "warning";
      add(color, wrapTextWithAnsi(label, width));
      add("dim", wrapTextWithAnsi(formatReviewUsage(review.advice), width));
      add("muted", wrapTextWithAnsi(summary, width));
      for (const reason of reasons) add("muted", wrapTextWithAnsi(`• ${reason}`, width));
      add("muted", [""]);
    }
    add("text", wrapLiteral(`${notice ? t("cmd", "Cmd") : t("run", "Run")} ${review.command}`, width));
    add("muted", wrapLiteral(`${t("cwd", "In")}  ${review.cwd}`, width));
    if (warning) add("warning", wrapTextWithAnsi(warning, width));
    for (const paragraph of notice?.split("\n") ?? []) {
      add("text", paragraph.startsWith('"') ? wrapLiteral(paragraph, width) : wrapTextWithAnsi(paragraph, width));
    }
  }
  return lines;
}

function actions(width: number, ready: boolean, hasDetails: boolean): string {
  const approve = ready ? t("yes", "Y approve") : t("last", "Y at end");
  const deny = t("no", "N deny");
  const full = [approve, deny, ...(hasDetails ? [t("more", "D Details")] : []), t("cancelKey", "Esc Cancel")].join(" · ");
  const compact = `${approve} · ${deny}${hasDetails ? " · D" : ""} · Esc`;
  const short = `${approve} ${deny}${hasDetails ? " D" : ""}`;
  return [full, compact, short].find(label => visibleWidth(label) <= width) ??
    [approve, "N", ...(hasDetails ? ["D"] : [])].join(" ");
}

function navigation(width: number, top: number, end: number, total: number): string {
  const progress = `${end}/${total}`;
  const hint = end === total ? t("prev", "B back") : top ? t("scroll", "Space next · B back") : t("next", "Space next");
  const compact = end === total ? "B" : t("space", "Space");
  const nav = visibleWidth(hint) + progress.length < width ? hint : compact;
  return visibleWidth(nav) + progress.length < width ? nav + progress.padStart(width - visibleWidth(nav)) : nav;
}

export async function reviewCommand(
  ctx: ExtensionContext, review: Review, signal: AbortSignal,
): Promise<boolean> {
  const key = await reviewPanel(ctx, {
    title: `DCG · ${risk(review.severity)[0]}`, review,
    choices: [t("deny", "Deny"), t("allow", "Allow once")],
    keys: "y",
    actions: (width, ready) => actions(width, ready, !!review.details),
  }, signal);
  return key === "y";
}

// Only the body scrolls. Approval and policy changes require a rendered last page.
export function reviewPanel(ctx: ExtensionContext, page: ReviewPage, signal: AbortSignal): Promise<string | false> {
  const { review } = page;
  return ctx.ui.custom<string | false>((tui, theme, keys, done) => {
    const border = new DynamicBorder(text => theme.fg("accent", text));
    let lines: ReviewLine[] = [];
    let columns = 0;
    let height = 0;
    let top = 0;
    let savedTop = 0;
    let inDetails = false;
    let canApprove = false;
    let finished = false;
    let selected = 0;
    let menu = false;
    let rows = 0;
    const finish = (key: string | false) => {
      if (finished) return;
      finished = true;
      signal.removeEventListener("abort", cancel);
      done(signal.aborted ? false : key);
    };
    const cancel = () => finish(false);
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) queueMicrotask(cancel);

    const component = {
      focused: true,
      invalidate() { canApprove = false; },
      dispose: cancel,
      render(width: number) {
        canApprove = false;
        height = 0;
        // A newer Pi dialog may own the keyboard. Do not cover its options.
        if (!this.focused) { selected = 0; return []; }
        if (width < 16 || tui.terminal.rows < 4) {
          return [truncateToWidth(`${page.notice ? t("close", "N close") : t("no", "N deny")} · ${t("enlarge", "enlarge terminal")}`, width)];
        }
        const inner = width - 2;
        if (columns !== width || rows !== tui.terminal.rows) {
          rows = tui.terminal.rows;
          selected = 0;
          columns = width;
          top = savedTop = 0;
          lines = [];
        }
        if (!lines.length) lines = layout(page, inner, inDetails);
        menu = !!page.choices && !inDetails && rows >= 10;
        const choices = menu ? page.choices! : [];
        // Reserve the controls before paging. Tiny terminals keep all available rows for review.
        const framed = rows >= 10;
        const available = rows - (framed ? 4 : 2) - choices.length;
        // Trim decorative spacing before splitting the command across pages.
        const spaces = framed ? Math.max(0, available - Math.min(16, lines.length)) : 0;
        const gap = (priority: number) => spaces >= priority ? [""] : [];
        height = Math.min(16, available - Math.min(spaces, menu ? 5 : 4));
        const scrolling = lines.length > height;
        if (scrolling) height--;
        top = Math.min(top, Math.max(0, lines.length - height));
        const end = Math.min(lines.length, top + height);
        canApprove = !inDetails && end === lines.length;
        const title = inDetails ? `DCG · ${t("details", "Details")}` : page.title;
        const close = page.notice ? t("close", "N close") : t("no", "N deny");
        const hints = inDetails ? `${t("back", "D back")}  ${close}` : page.actions(inner, canApprove);
        const badge = stripTerminalSequences(truncateToWidth(title, inner - 2, "…"));
        const [, background, foreground] = risk(review.severity);
        const heading = page.choices && !inDetails && background && foreground
          ? ` \x1b[1;48;2;${background};38;2;${foreground}m ${badge} \x1b[0m`
          : " " + theme.bg("selectedBg", ` ${theme.fg(page.choices && !inDetails ? "text" : "accent", badge)} `);
        const body = lines.slice(top, end).map(line => {
          const text = line.color === "text" && !inDetails && page.choices ? theme.bold(line.text) : line.text;
          return " " + theme.fg(line.color, text);
        });
        if (scrolling) body.push(" " + theme.fg("muted", navigation(inner, top, end, lines.length)));
        const labelWidth = Math.max(0, ...choices.map(visibleWidth));
        const options = choices.map((label, index) => {
          const locked = index === 1 && !canApprove;
          const prefix = `${index === selected ? "❯" : " "} ${index + 1}. `;
          const text = prefix + (locked ? t("end", "Read to end") : label);
          if (locked) return theme.fg("muted", truncateToWidth(text, width, "…"));
          const shortcut = index === 0 ? "N" : "Y";
          const padding = " ".repeat(Math.max(1, Math.min(width - visibleWidth(text) - 1, labelWidth - visibleWidth(label) + 3)));
          const line = truncateToWidth(text, width - padding.length - 1, "…") + padding + shortcut;
          return theme.fg(index === 0 ? "error" : "success", line);
        });
        const divider = framed ? border.render(width) : [];
        return [
          ...divider,
          ...gap(4),
          heading,
          ...gap(1),
          ...body,
          ...(menu ? gap(2) : []),
          ...options,
          ...gap(menu ? 3 : 2),
          ...divider,
          ...gap(menu ? 5 : 3),
          " " + theme.fg("dim", truncateToWidth(hints, inner, "…")),
        ];
      },
      handleInput(data: string) {
        if (keys.matches(data, "tui.select.cancel") || data === "n" || data === "N") return cancel();
        if (!height || !this.focused || finished || signal.aborted) return;
        if (menu && page.choices) {
          const up = keys.matches(data, "tui.select.up");
          const down = keys.matches(data, "tui.select.down");
          const number = /^[12]$/.test(data) ? Number(data) - 1 : -1;
          if (up || down || number >= 0) {
            const next = number >= 0 ? number : selected + (up ? -1 : 1);
            if (next >= 0 && next < page.choices.length && (next !== 1 || canApprove)) {
              selected = next;
              height = 0;
              tui.requestRender();
            }
            return;
          }
          if (keys.matches(data, "tui.select.confirm")) {
            if (selected === 0) return cancel();
            if (selected === 1 && canApprove) return finish("y");
            return;
          }
        }
        const key = data.toLowerCase();
        if (key.length === 1 && page.keys.includes(key)) {
          if (!inDetails && (canApprove || (!page.requireEnd && key !== "y"))) finish(key);
          return;
        }
        if ((data === "d" || data === "D") && review.details) {
          inDetails = !inDetails;
          if (inDetails) savedTop = top;
          top = inDetails ? 0 : savedTop;
          lines = [];
        } else if (keys.matches(data, "tui.select.down") || data === "j") top++;
        else if (keys.matches(data, "tui.select.up") || data === "k") top--;
        else if (keys.matches(data, "tui.select.pageDown") || data === " ") top += height;
        else if (keys.matches(data, "tui.select.pageUp") || data === "b" || data === "B") top -= height;
        else return;
        selected = 0;
        top = Math.max(0, top);
        height = 0; // Do not skip unrendered pages on repeated key events.
        canApprove = false;
        tui.requestRender();
      },
    };
    return component;
  }, {
    overlay: true,
    overlayOptions: {
      anchor: "bottom-center",
      width: "100%",
      maxHeight: "100%",
      margin: { left: 0, right: 0, bottom: 0 },
    },
    blocked: { kind: "permission", message: "Review dcg warning" },
  });
}
