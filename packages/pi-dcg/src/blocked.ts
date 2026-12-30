import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { t } from "./i18n.js";
import { reviewPanel, type Review } from "./command-review.js";
import { displayLiteral, formatDcgReview, type DcgDecision } from "./protocol.js";
import { hasTicket, type Block, type DcgRecovery } from "./recovery.js";
import { PolicyBusyError, validRule } from "./user-policy.js";

type Warning = Exclude<DcgDecision, { decision: "allow" }>;
interface RecentBlock extends Block {
  review: Review;
  notice: string;
}

export async function redirectInput(ctx: ExtensionContext, signal: AbortSignal) {
  const text = await ctx.ui.input(t("guide", "Denied · Tell the agent what to do instead"), t("note", "Send as guidance, not a command"), { signal });
  signal.throwIfAborted();
  const note = text?.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim();
  if (!note) return;
  if (note.length > 2000 || /\bdcg\s+allow-once\b/i.test(note)) {
    ctx.ui.notify(t("limit", "Not sent. Use up to 2,000 characters without authorization commands."), "warning");
    return;
  }
  return note;
}

function hints(width: number, labels: string[]): string {
  const full = labels.join(" ");
  if (visibleWidth(full) <= width) return full;
  let compact = full;
  for (const label of ["D details", t("close", "N close"), t("cancel", "N cancel"), t("other", "M more"), " always"]) {
    compact = compact.replace(label, label[0].trim());
    if (visibleWidth(compact) <= width) return compact;
  }
  return labels.map(label => label[0]).join(" ");
}

/** Session memory only. Never pull in other clients' history for display. */
export class RecentBlocks {
  private items: RecentBlock[] = [];

  get count() { return this.items.length; }

  clear() { this.items = []; }

  remember(command: string, cwd: string, { hook }: Warning): boolean {
    if (command.length + cwd.length > 65_536) return false;
    const { meta, alternative, ...guidance } = formatDcgReview(hook);
    const rule = validRule(hook.ruleId) ? hook.ruleId : undefined;
    const item: RecentBlock = {
      command, cwd, rule,
      review: { command: displayLiteral(command), cwd: displayLiteral(cwd), ...guidance },
      notice: [meta || t("policy", "Policy block"), alternative && `${t("safer", "Safer")}: ${alternative}`].filter(Boolean).join("\n"),
    };
    const ticket = { code: hook.allowOnceCode, hash: hook.allowOnceFullHash };
    if (hasTicket(ticket)) Object.assign(item, ticket);
    this.items = [item, ...this.items.filter(b => b.command !== command || b.cwd !== cwd)].slice(0, 10);
    return true;
  }

  async open(ctx: ExtensionContext, recovery: Pick<DcgRecovery, "prepare">, signal: AbortSignal) {
    const items = this.items;
    if (!items.length) return ctx.ui.notify(t("empty", "No recent policy blocks in this session."), "info");
    const canChange = () => ctx.isProjectTrusted() && ctx.isIdle() && !signal.aborted;
    for (let index = 0; ; index = (index + 1) % items.length) {
      const item = items[index];
      const options: string[] = [];
      if (hasTicket(item)) options.push(t("one", "O once"));
      if (item.rule) options.push(t("ask", "P ask always"));
      if (items.length > 1) options.push(t("other", "M more"));
      const keys = options.map(label => label[0].toLowerCase()).join("");
      if (item.review.details) options.push("D details");
      options.push(t("close", "N close"));
      const key = await reviewPanel(ctx, {
        title: `${t("list", "Blocked")} ${index + 1}/${items.length}`, review: item.review, notice: item.notice, keys,
        actions: width => hints(width, options),
      }, signal);
      if (!key || !keys.includes(key)) return;
      if (key === "m") continue;
      if (key !== "o" && key !== "p") return;
      if (!canChange()) return ctx.ui.notify(t("trusted", "Changes require an idle, trusted Pi session."), "warning");
      const once = key === "o";
      const confirm = once ? "g" : "s";
      const label = once ? t("grant", "G grant") : t("save", "S save");
      let applying = false;
      try {
        const change = await recovery.prepare(once ? "once" : "policy", item, signal);
        signal.throwIfAborted();
        const answer = await reviewPanel(ctx, {
          title: once ? t("once", "Allow once?") : t("always", "Ask every time?"), review: { ...item.review, details: "" },
          notice: change.notice, keys: confirm, requireEnd: true,
          actions: (width, ready) => hints(width, [ready ? label : t("next", "Space next"), t("cancel", "N cancel")]),
        }, signal);
        if (answer !== confirm || signal.aborted) return;
        if (!canChange() || !this.items.includes(item)) {
          return ctx.ui.notify(t("changed", "Session or block changed. Reopen /dcg blocked to review."), "warning");
        }
        applying = true;
        await change.apply();
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof PolicyBusyError) {
          return ctx.ui.notify(t("busy", "Save in progress or interrupted. Check .pi-dcg-update.toml before retrying."), "warning");
        }
        if (!applying) return ctx.ui.notify(once
          ? t("noMatch", "No verifiable pending match. Check expiry and scope with dcg allow-once list.")
          : t("cannotEdit", "Cannot safely edit this rule. Check the user file, overrides and any chezmoi drift."), "warning");
        ctx.ui.notify(once
          ? t("noGrant", "Could not verify the grant. Check dcg allow-once list before retrying.")
          : t("noSave", "Could not verify the save. Check the user file and any chezmoi source before retrying."), "warning");
        return;
      }
      this.items = this.items.filter(b => once ? b !== item : b.rule !== item.rule);
      ctx.ui.notify(once ? t("granted", "One use granted. Nothing ran. Request a retry when ready.")
        : t("saved", "Saved ask for {rule} in your DCG user policy. Nothing ran.").replace("{rule}", item.rule!), "info");
      return;
    }
  }
}
