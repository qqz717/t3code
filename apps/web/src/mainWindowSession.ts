import { mainWindowScope } from "./mainWindowIdentity";
import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { AppRouter } from "./router";
import type { DraftId } from "./composerDraftStore";
import type { ThreadRouteTarget } from "./threadRoutes";

const launches = new WeakSet<AppRouter>();

// Only a bare desktop launch can resume. Back, a deleted thread's redirect home,
// a prompt link and an explicit route must all keep their usual navigation.
export function trackDesktopLaunch(router: AppRouter) {
  if (router.latestLocation.href !== "/") return;
  launches.add(router);
  const stop = router.subscribe("onBeforeLoad", ({ toLocation }) => {
    if (toLocation.href === "/") return;
    launches.delete(router);
    stop();
  });
}

const storageKey = (primaryId: string) => mainWindowScope("t3:main-window-thread:v1:" + primaryId);

export function rememberMainThread(primaryId: string, target: ThreadRouteTarget) {
  try {
    const value =
      target.kind === "draft"
        ? { draft: target.draftId }
        : { thread: scopedThreadKey(target.threadRef) };
    window.localStorage.setItem(storageKey(primaryId), JSON.stringify(value));
  } catch {
    // Navigation must keep working without storage.
  }
}

export function takeDesktopLaunchTarget(
  router: AppRouter,
  primaryId: string,
): ThreadRouteTarget | null {
  if (!launches.delete(router) || router.latestLocation.href !== "/") return null;
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey(primaryId)) ?? "null");
    if (typeof saved?.draft === "string" && /^[a-z0-9-]{1,128}$/i.test(saved.draft)) {
      return { kind: "draft", draftId: saved.draft as DraftId };
    }
    const threadRef = typeof saved?.thread === "string" ? parseScopedThreadKey(saved.thread) : null;
    if (threadRef) return { kind: "server", threadRef };
  } catch {
    // Corrupt or unavailable storage falls back to the normal draft landing.
  }
  return null;
}
