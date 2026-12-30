import type { ExtensionAPI, ExtensionContext, ModelRoute } from "@earendil-works/pi-coding-agent";
import {
  PROFILE_NAMES,
  loadTaskModelsConfig,
  orderedProfileRoutes,
  resolveTaskModelRoute,
  type ProfileName,
} from "@henryqw/pi-task-models";

function resolveProfile(ctx: ExtensionContext, profile: ProfileName): ModelRoute {
  const configured = loadTaskModelsConfig().value.profiles[profile];
  if (configured) {
    for (const candidate of orderedProfileRoutes(configured)) {
      const route = resolveTaskModelRoute(ctx, candidate);
      if (route && route.model.api !== "pi-virtual") return route;
    }
  }
  throw new Error(`No usable physical model for task/${profile}. Check /task-models and the model scope.`);
}

export default function taskModelsBridge(pi: ExtensionAPI): void {
  const { profiles } = loadTaskModelsConfig().value;
  for (const profile of PROFILE_NAMES) {
    if (!profiles[profile]) continue;
    pi.registerVirtualModel({
      provider: "task",
      id: profile,
      name: `Task Models · ${profile}`,
      route(request, ctx) {
        // A continuation must not silently change models midway through a turn.
        const sticky = request.reason === "retry" ? request.failed : request.reason === "continuation" ? request.previous : undefined;
        if (!sticky) return resolveProfile(ctx, profile);
        const { provider, id } = sticky.model;
        const route = resolveTaskModelRoute(ctx, { model: `${provider}/${id}`, thinkingLevel: sticky.thinkingLevel ?? "off" });
        if (!route || route.model.api === "pi-virtual") throw new Error(`The previous route for task/${profile} is unavailable.`);
        return route;
      },
    });
  }
}
