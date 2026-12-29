import { t } from "./src/i18n.ts";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  CONTINUE_COMMAND_DESCRIPTION,
  INVISIBLE_CONTINUE_CUSTOM_TYPE,
  getLastAssistantMessageText,
  isInvisibleContinueMarker,
  readShortcut,
  stripTrailingIncompleteAssistants,
} from "./src/index.ts";

/**
 * Resume through AgentSession instead of calling Agent.prompt([]) directly.
 * The hidden custom message starts or queues a canonical session turn, while
 * the context hook removes it before provider serialization.
 */
export default function invisibleContinueExtension(pi: ExtensionAPI) {
  const shortcut = readShortcut();
  if (shortcut !== null) {
    pi.registerShortcut(shortcut, {
      get description() { return t("description", CONTINUE_COMMAND_DESCRIPTION); },
      handler: (ctx) => runContinueCommand(pi, ctx, ""),
    });
  }
  pi.on("context", (event) => {
    const hasMarker = event.messages.some((message) => isInvisibleContinueMarker(message));
    const messages = event.messages.filter((message) => !isInvisibleContinueMarker(message));
    const next = hasMarker ? stripTrailingIncompleteAssistants(messages) : messages;
    if (next.length !== event.messages.length) return { messages: next };
  });

  pi.registerCommand("goon", {
    get description() { return t("description", CONTINUE_COMMAND_DESCRIPTION); },
    handler: async (args, ctx) => {
      runContinueCommand(pi, ctx, args);
    },
  });
}

function runContinueCommand(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  args: string,
): void {
  const subcommand = args.trim().toLowerCase();

  if (subcommand === "status") {
    const last = getLastAssistantMessageText(ctx.sessionManager.getEntries());
    ctx.ui.notify(
      [
        t("status", "pi-goon status:"),
        `  ${t("idle", "Agent idle")}: ${ctx.isIdle() ? t("yes", "yes") : t("no", "no")}`,
        `  ${t("last", "Last assistant")}: ${last ?? t("none", "(none)")}`.slice(0, 120),
      ].join("\n"),
      "info",
    );
    return;
  }

  if (subcommand === "help") {
    ctx.ui.notify(
      [
        `pi-goon  /goon     ${t("resume", "Resume loop invisibly")}`,
        `                        /goon status  ${t("diagnostics", "Show diagnostics")}`,
        `                        /goon help    ${t("help", "This message")}`,
      ].join("\n"),
      "info",
    );
    return;
  }

  pi.sendMessage(
    {
      customType: INVISIBLE_CONTINUE_CUSTOM_TYPE,
      content: [],
      display: false,
      details: undefined,
    },
    {
      triggerTurn: true,
      deliverAs: "followUp",
    },
  );
}
