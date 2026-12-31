import { DynamicBorder, type ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { resolveReviewModel } from "./ai-review.js";
import { t } from "./i18n.js";
import type { DcgRecovery } from "./recovery.js";
import type { Defaults, SessionState } from "./session-state.js";
import { validRule } from "./user-policy.js";

export interface DashboardState extends SessionState {
  signal: AbortSignal;
  recovery: Pick<DcgRecovery, "readPolicy" | "prepareSetting">;
  version?: string;
  healthy: boolean;
  guardUserBash: boolean;
  recent: number;
  canRedirect: boolean;
  canChange(): boolean;
  update(settings: Defaults): void;
  protect(enabled: boolean): void;
  save(): void;
  refresh(): Promise<void>;
  blocked(): Promise<void>;
  redirect(): Promise<void>;
}

type Row = { label: string; value?: string; action?: string; section?: boolean; danger?: boolean };
const section = (label: string): Row => ({ label, section: true });
const item = (action: string, label: string, value = "›"): Row => ({ action, label, value });
const number = (n: number) => n.toLocaleString("en-US");

function rowsFor(state: DashboardState, model: string): Row[] {
  const { settings, stats: s } = state;
  const count = (label: string, n: number): Row => ({ label, value: number(n) });
  const input = s.inputTokens;
  const partial = s.missingUsage ? "*" : "";
  const percent = input ? `${Math.round(100 * s.cacheReadTokens / input)}%${partial}` : "—";
  const rows: Row[] = [
    section(t("session", "Current session")),
    { ...item("protect", t("protect", "Command protection"), settings.enabled ? t("enabled", "On") : "OFF"), danger: !settings.enabled },
    item("mode", t("mode", "AI review"), settings.aiReview === "off" ? "manual" : settings.aiReview),
    { label: t("model", "Review model"), value: model },
    item("error", t("errors", "Bridge errors"), settings.onError === "allow" ? "fail-open" : "blocking"),
    { label: t("userShell", "User ! / !!"), value: state.guardUserBash ? t("guarded", "Covered") : t("excluded", "Excluded") },
    section(t("checks", "Branch checks")),
    count(t("checked", "Checked"), s.checked), count(t("direct", "Direct allow"), s.allowed),
    count(t("autoCount", "AI approved"), s.autoApproved), count(t("manualYes", "Human approved"), s.manuallyApproved),
    count(t("manualNo", "Human denied"), s.manuallyDenied), count(t("policyCount", "Policy denied"), s.blocked),
  ];
  if (s.cancelled) rows.push(count(t("interrupted", "Cancelled"), s.cancelled));
  if (s.errorAllowed) rows.push(count(t("errorAllowed", "Allowed on error"), s.errorAllowed));
  if (s.errorBlocked) rows.push(count(t("errorBlocked", "Blocked on error"), s.errorBlocked));
  rows.push(section(t("usageTitle", "AI usage")), count(t("requests", "Requests"), s.aiRequests),
    { label: t("inputTokens", "Input tokens"), value: number(input) + partial },
    { label: t("outputTokens", "Output tokens"), value: number(s.outputTokens) + partial },
    { label: t("cacheRate", "Cache hit rate"), value: percent },
    { label: t("cost", "Estimated cost"), value: `$${s.estimatedCost.toFixed(6)}${s.missingCost ? "*" : ""}` });
  if (s.missingCost || s.missingUsage) rows.push({ label: t("partial", "* Incomplete provider data") });
  rows.push(section(t("manage", "Manage")), item("blocks", t("recent", "Recent blocks"), `${state.recent} ›`));
  if (state.canRedirect) rows.push(item("redirect", t("redirectAfter", "Send guidance after denial")));
  rows.push(item("rules", t("rules", "Rules and policy")), item("save", t("defaults", "Save as defaults")), item("refresh", t("refresh", "Check DCG again")));
  return rows;
}

// Every row is focusable so read-only statistics remain reachable on short terminals.
function choose(ctx: ExtensionCommandContext, signal: AbortSignal, title: string, rows: Row[], selected = 0) {
  return ctx.ui.custom<number | undefined>((tui, theme, keys, done) => {
    const border = new DynamicBorder(text => theme.fg("accent", text));
    let height = 0;
    let finished = false;
    const finish = (index?: number) => {
      if (finished) return;
      finished = true;
      signal.removeEventListener("abort", cancel);
      done(signal.aborted ? undefined : index);
    };
    const cancel = () => finish();
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) queueMicrotask(cancel);
    const component = {
      focused: true,
      dispose: cancel,
      invalidate() { height = 0; },
      render(width: number) {
        height = 0;
        if (!this.focused) return [];
        if (width < 16 || tui.terminal.rows < 6) return [truncateToWidth(t("enlarge", "Enlarge terminal"), width)];
        height = Math.min(rows.length, tui.terminal.rows - 4);
        const start = Math.max(0, Math.min(selected - Math.floor(height / 2), rows.length - height));
        const divider = border.render(width);
        const lines = rows.slice(start, start + height).map((row, offset) => {
          const active = start + offset === selected;
          const right = truncateToWidth(row.value ?? "", Math.max(1, width - 9), "…");
          const left = truncateToWidth(row.label, width - visibleWidth(right) - 4, "…");
          const gap = " ".repeat(width - 3 - visibleWidth(left) - visibleWidth(right));
          const text = (active ? "❯ " : "  ") + left + gap + right;
          return theme.fg(row.danger ? "error" : active ? "accent" : row.section ? "muted" : "text", row.section ? theme.bold(text) : text);
        });
        const progress = rows.length > height ? ` ${selected + 1}/${rows.length}` : "";
        const hint = t("panelKeys", "↑↓ Move · Enter Select · Esc Back");
        return [...divider, theme.bold(truncateToWidth(` ${title}`, width)), ...lines, ...divider,
          theme.fg("dim", truncateToWidth(hint, width - visibleWidth(progress), "…") + progress)];
      },
      handleInput(data: string) {
        if (keys.matches(data, "tui.select.cancel")) return cancel();
        if (!height || !this.focused || finished) return;
        if (keys.matches(data, "tui.select.confirm")) {
          if (rows[selected].action) finish(selected);
          return;
        }
        if (keys.matches(data, "tui.select.down") || data === "j") selected++;
        else if (keys.matches(data, "tui.select.up") || data === "k") selected--;
        else if (keys.matches(data, "tui.select.pageDown") || data === " ") selected += height;
        else if (keys.matches(data, "tui.select.pageUp")) selected -= height;
        else return;
        selected = Math.max(0, Math.min(rows.length - 1, selected));
        height = 0;
        tui.requestRender();
      },
    };
    return component;
  }, {
    overlay: true,
    overlayOptions: { anchor: "bottom-center", width: "100%", maxHeight: "100%", margin: { left: 0, right: 0, bottom: 0 } },
  });
}

async function confirmChange(ctx: ExtensionCommandContext, state: DashboardState, message: string, label: string) {
  if (!state.canChange()) return false;
  const cancel = t("cancelChange", "Cancel");
  const answer = await ctx.ui.select(message, [cancel, label], { signal: state.signal });
  return answer === label && state.canChange();
}

async function rulesPanel(ctx: ExtensionCommandContext, state: DashboardState) {
  const { recovery, signal } = state;
  const config = await recovery.readPolicy(ctx.cwd, signal);
  const policy = config.policy;
  const inherit = t("inherited", "Inherited");
  const rules = [...new Set([...Object.keys(policy.rules), ...state.rules])].filter(validRule).sort();
  const rows: Row[] = [item("default", t("defaultPolicy", "Default policy"), policy.default_mode ?? inherit),
    section(t("overrides", "Rule overrides and recent matches")),
    ...rules.map(rule => item(rule, rule, policy.rules[rule] ?? inherit)), section(t("packs", "Enabled packs")),
    ...(config.packs?.enabled ?? []).map(pack => ({ label: pack, value: policy.packs?.[pack] ?? "" }))];
  const index = await choose(ctx, signal, t("rules", "Rules and policy"), rows);
  if (index === undefined || !state.canChange()) return;
  const rule = index === 0 ? undefined : rows[index].action;
  if (index !== 0 && !validRule(rule)) return;
  const target = rule ?? "default_mode";
  const current = rule ? policy.rules[rule] : policy.default_mode;
  const next = await ctx.ui.select(target, [t("cancelChange", "Cancel"), "ask", "deny"], { signal });
  if ((next !== "ask" && next !== "deny") || current === next || !state.canChange()) return;
  const change = await recovery.prepareSetting(ctx.cwd, rule, next, signal);
  const message = `${target}: ${current ?? inherit} → ${next}\n${t("globalPolicy", "Applies to all projects and clients using your DCG user policy. No command will run.")}`;
  if (!await confirmChange(ctx, state, message, t("applyPolicy", "Update user policy"))) return;
  await change.apply();
  ctx.ui.notify(t("policySaved", "DCG user policy updated."), "info");
}

export async function openDashboard(ctx: ExtensionCommandContext, state: DashboardState): Promise<void> {
  const { settings, signal } = state;
  let selected = 1;
  while (!signal.aborted) {
    const status = !settings.enabled ? "OFF" : state.healthy ? t("healthy", "Healthy") : t("unavailable", "Unavailable");
    const model = resolveReviewModel(ctx)?.model;
    const rows = rowsFor(state, model?.id ?? "—");
    const index = await choose(ctx, signal, `DCG ${state.version ?? ""} · ${status}`, rows, Math.min(selected, rows.length - 1));
    if (index === undefined || signal.aborted) return;
    selected = index;
    const action = rows[index].action;
    if (action === "refresh") { await state.refresh(); continue; }
    if (action === "blocks") { await state.blocked(); continue; }
    if (action === "redirect") return state.redirect();
    if (!state.canChange()) {
      ctx.ui.notify(t("trusted", "Changes require an idle, trusted Pi session."), "warning");
      continue;
    }
    if (action === "protect") {
      if (!settings.enabled || await confirmChange(ctx, state,
        t("disableWarning", "Disable DCG for this session? Command checks and AI review stop until you re-enable protection, reload or leave the session."),
        t("disable", "Disable for this session"))) state.protect(!settings.enabled);
    } else if (action === "mode") {
      const values = ["off", "assist", "auto"] as const;
      const labels = [t("modeManual", "Manual · No AI requests"), t("modeAssist", "Assist · AI advice only"), t("modeAuto", "Auto · Limited automatic approval")];
      const answer = await ctx.ui.select(t("modePrompt", "AI review · Assist and Auto send unredacted commands to the review provider"), labels, { signal });
      const mode = values[labels.indexOf(answer ?? "")];
      if (mode && mode !== settings.aiReview && state.canChange()) state.update({ aiReview: mode, onError: settings.onError });
    } else if (action === "error") {
      const block = t("failBlock", "Commands will be blocked.");
      const allow = t("failAllow", "Commands will be allowed (fail-open).");
      const answer = await ctx.ui.select(t("errors", "Bridge errors"), [block, allow], { signal });
      if ((answer === block || answer === allow) && state.canChange()) {
        state.update({ aiReview: settings.aiReview, onError: answer === block ? "block" : "allow" });
      }
    } else if (action === "rules") await rulesPanel(ctx, state);
    else if (action === "save") {
      const message = `${t("saveWarning", "Save AI review and error handling for new sessions? Protection always starts enabled.")}\n${settings.aiReview} · ${settings.onError}`;
      if (await confirmChange(ctx, state, message, t("defaults", "Save as defaults"))) {
        state.save();
        ctx.ui.notify(t("savedDefaults", "Defaults saved for new sessions."), "info");
      }
    }
  }
}
