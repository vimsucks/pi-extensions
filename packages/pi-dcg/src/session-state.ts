import { closeSync, fstatSync, fsyncSync, lstatSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { AIReviewMode } from "./ai-review.js";
import type { DcgErrorMode } from "./config.js";

export interface SessionSettings {
  enabled: boolean;
  aiReview: AIReviewMode;
  onError: DcgErrorMode;
}
export type Defaults = Omit<SessionSettings, "enabled">;
export interface AIUsage {
  model: string;
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  cost?: number;
  durationMs?: number;
}
const counters = {
  allowed: "allowed", "auto-approved": "autoApproved", "manual-approved": "manuallyApproved",
  "manual-denied": "manuallyDenied", blocked: "blocked", cancelled: "cancelled",
  "error-allowed": "errorAllowed", "error-blocked": "errorBlocked",
} as const;
export type CheckDecision = keyof typeof counters;
export interface CheckRecord {
  decision: CheckDecision;
  severity?: string;
  ruleId?: string;
  ai?: AIUsage;
}
export interface ReviewStats {
  checked: number;
  allowed: number;
  autoApproved: number;
  manuallyApproved: number;
  manuallyDenied: number;
  blocked: number;
  cancelled: number;
  errorAllowed: number;
  errorBlocked: number;
  aiRequests: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  estimatedCost: number;
  missingUsage: number;
  missingCost: number;
}
export interface SessionState {
  settings: SessionSettings;
  stats: ReviewStats;
  rules: Set<string>;
}

const settingsFile = () => join(getAgentDir(), "settings.json");

export function userDefaults(onError: DcgErrorMode): Defaults {
  const defaults: Defaults = { aiReview: "off", onError };
  try {
    const user = JSON.parse(readFileSync(settingsFile(), "utf8"))?.piDcg;
    if (user?.aiReview === "assist" || user?.aiReview === "auto") defaults.aiReview = user.aiReview;
    if (!process.env.PI_DCG_ON_ERROR && user?.onError === "block") defaults.onError = "block";
  } catch { /* No user configuration: keep the bridge defaults. */ }
  return defaults;
}

export function saveDefaults(settings: Defaults, file = settingsFile()): void {
  const before = lstatSync(file, { throwIfNoEntry: false });
  if (before && (!before.isFile() || before.nlink !== 1 || before.size > 2_000_000)) throw new Error("Unsafe settings file");
  const raw = before ? readFileSync(file, "utf8") : undefined;
  const config = JSON.parse(raw ?? "{}");
  if (!config || typeof config !== "object" || Array.isArray(config) ||
      (config.piDcg != null && (typeof config.piDcg !== "object" || Array.isArray(config.piDcg)))) throw new Error("Invalid settings");
  config.piDcg = { ...config.piDcg, aiReview: settings.aiReview, onError: settings.onError };
  const stage = `${file}.pi-dcg-update`;
  const fd = openSync(stage, "wx", 0o600);
  let published = false;
  try {
    writeFileSync(fd, JSON.stringify(config, null, 2) + "\n");
    fsyncSync(fd);
    const current = lstatSync(file, { throwIfNoEntry: false });
    if (current?.ino !== before?.ino || current?.dev !== before?.dev || (current && readFileSync(file, "utf8") !== raw)) {
      throw new Error("Settings changed during save");
    }
    if (lstatSync(stage).ino !== fstatSync(fd).ino) throw new Error("Staged settings changed");
    renameSync(stage, file);
    published = true;
  } finally {
    if (!published && lstatSync(stage, { throwIfNoEntry: false })?.ino === fstatSync(fd).ino) unlinkSync(stage);
    closeSync(fd);
  }
}

export function saveSessionSettings(pi: ExtensionAPI, { aiReview, onError }: Defaults): void {
  pi.appendEntry("pi-dcg:settings", { aiReview, onError });
}

export function recordCheck(pi: ExtensionAPI, { decision, severity, ruleId, ai }: CheckRecord): void {
  pi.appendEntry("pi-dcg:check", { decision, severity, ruleId, ai });
}

export function addCheck(state: SessionState, record: CheckRecord): void {
  if (!record || typeof record.decision !== "string" || !Object.hasOwn(counters, record.decision)) return;
  const { stats } = state;
  stats.checked++;
  stats[counters[record.decision]]++;
  if (typeof record.ruleId === "string") state.rules.add(record.ruleId);
  const ai = record.ai;
  if (!ai) return;
  stats.aiRequests++;
  if (typeof ai.cost === "number" && Number.isFinite(ai.cost) && ai.cost >= 0) stats.estimatedCost += ai.cost;
  else stats.missingCost++;
  const { input, output, cacheRead, cacheWrite } = ai;
  if ([input, output, cacheRead, cacheWrite].every(v => typeof v === "number" && Number.isSafeInteger(v) && v >= 0)) {
    stats.inputTokens += input! + cacheRead! + cacheWrite!;
    stats.outputTokens += output!;
    stats.cacheReadTokens += cacheRead!;
  } else stats.missingUsage++;
}

export function restoreSessionState(ctx: ExtensionContext | undefined, defaults: Defaults): SessionState {
  const state: SessionState = {
    settings: { ...defaults, enabled: true }, rules: new Set(),
    stats: { checked: 0, allowed: 0, autoApproved: 0, manuallyApproved: 0, manuallyDenied: 0, blocked: 0,
      cancelled: 0, errorAllowed: 0, errorBlocked: 0, aiRequests: 0, inputTokens: 0, outputTokens: 0,
      cacheReadTokens: 0, estimatedCost: 0, missingUsage: 0, missingCost: 0 },
  };
  for (const entry of ctx?.sessionManager?.getBranch() ?? []) {
    if (entry.type !== "custom") continue;
    if (entry.customType === "pi-dcg:check") addCheck(state, entry.data as CheckRecord);
    if (entry.customType !== "pi-dcg:settings") continue;
    const data = entry.data as Partial<Defaults> | undefined;
    if (data?.aiReview === "off" || data?.aiReview === "assist" || data?.aiReview === "auto") state.settings.aiReview = data.aiReview;
    if (data?.onError === "allow" || data?.onError === "block") state.settings.onError = data.onError;
  }
  return state;
}
