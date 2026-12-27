import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  decodeWindowVisibility,
  type PriorityVisibilityState,
} from "./components/sidebar/priorityVisibility";
import type { useThreadPopoutStore } from "./threadPopoutStore";

// A missing shell cannot be trusted while filters are active and the environment is connecting.
export function popoutVisibility(input: {
  hidden: boolean;
  filtering: boolean;
  listed: boolean;
  live: boolean;
}): "show" | "wait" | "clear" {
  if (input.hidden) return "clear";
  if (!input.filtering || input.listed) return "show";
  return input.live ? "clear" : "wait";
}

export interface PopoutBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function listenForNewWindow(view: Window, open: () => void) {
  const onKey = (event: KeyboardEvent) => {
    // Option can change the printed character even on a US keyboard.
    if (
      event.code !== "KeyN" ||
      !event.metaKey ||
      !event.altKey ||
      !event.shiftKey ||
      event.ctrlKey ||
      event.isComposing ||
      event.defaultPrevented
    )
      return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat) open();
  };
  view.addEventListener("keydown", onKey, true);
  return () => view.removeEventListener("keydown", onKey, { capture: true });
}

function validBounds(value: unknown): value is PopoutBounds {
  if (!value || typeof value !== "object") return false;
  const { x, y, width, height } = value as Partial<PopoutBounds>;
  return (
    [x, y, width, height].every(Number.isSafeInteger) &&
    typeof width === "number" &&
    width >= 400 &&
    typeof height === "number" &&
    height >= 360
  );
}

// Electron sets the initial size itself. The renderer can only request a move/resize after open.
export function restoreWindowBounds(view: Window, bounds: PopoutBounds) {
  const screen = view.screen as Screen & { availLeft?: number; availTop?: number };
  if (screen.availWidth < 400 || screen.availHeight < 360) return;
  const width = Math.min(bounds.width, screen.availWidth);
  const height = Math.min(bounds.height, screen.availHeight);
  const left = screen.availLeft ?? 0;
  const top = screen.availTop ?? 0;
  try {
    view.resizeTo(width, height);
    view.moveTo(
      Math.max(left, Math.min(bounds.x, left + screen.availWidth - width)),
      Math.max(top, Math.min(bounds.y, top + screen.availHeight - height)),
    );
  } catch {
    // Window managers may deny either operation. The native defaults remain usable.
  }
}

export interface WindowPreferences {
  readonly id: string;
  readonly visibility: PriorityVisibilityState;
  readonly collapsed: boolean;
}

function readSession(key: string) {
  const rows: Array<{
    threadRef: ScopedThreadRef | null;
    bounds?: PopoutBounds;
    preferences?: WindowPreferences;
  }> = [];
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(raw)) return rows;
    const seen = new Set<string>();
    const identities = new Set<string>();
    for (const item of raw.slice(0, 12)) {
      if (!item || typeof item !== "object") continue;
      const { thread, bounds } = item;
      if (thread !== null && (typeof thread !== "string" || seen.has(thread))) continue;
      const threadRef = thread === null ? null : parseScopedThreadKey(thread);
      if (thread !== null && !threadRef) continue;
      if (threadRef) seen.add(scopedThreadKey(threadRef));
      const saved = item.preferences;
      const id = saved?.id;
      const preferences =
        typeof id === "string" && /^[a-zA-Z0-9-]{1,64}$/.test(id) && !identities.has(id)
          ? {
              id,
              visibility: decodeWindowVisibility(saved.visibility),
              collapsed: saved.collapsed === true,
            }
          : undefined;
      if (preferences) identities.add(preferences.id);
      rows.push({
        threadRef,
        ...(preferences ? { preferences } : {}),
        ...(validBounds(bounds) ? { bounds } : {}),
      });
    }
  } catch {
    // Storage is optional.
  }
  return rows;
}

export function startPopoutSession(
  primaryId: string,
  store: typeof useThreadPopoutStore,
  restore: (
    ref: ScopedThreadRef | null,
    bounds?: PopoutBounds,
    preferences?: WindowPreferences,
  ) => void,
) {
  const key = `t3:thread-windows:v1:${primaryId}`;
  const views = new Set<Window>();
  let leaving = false;
  let timer: number | undefined;
  const save = () => {
    if (leaving) return;
    try {
      const rows = store.getState().popouts.map(({ window: view, threadRef, preferences }) => ({
        preferences,
        thread: threadRef && scopedThreadKey(threadRef),
        bounds: {
          x: view.screenX,
          y: view.screenY,
          width: view.outerWidth,
          height: view.outerHeight,
        },
      }));
      window.localStorage.setItem(key, JSON.stringify(rows));
    } catch {
      // A failed write must never block closing the window or returning its editor.
    }
  };
  const resize = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(save, 250);
  };
  const detach = (view: Window) => {
    view.removeEventListener("blur", save);
    view.removeEventListener("resize", resize);
    views.delete(view);
  };
  const sync = () => {
    const current = new Set(store.getState().popouts.map((entry) => entry.window));
    for (const view of views) if (!current.has(view)) detach(view);
    for (const view of current) {
      if (views.has(view)) continue;
      views.add(view);
      view.addEventListener("blur", save);
      view.addEventListener("resize", resize);
    }
    save();
  };
  const leave = () => {
    save();
    leaving = true;
  };
  // The native shell can close secondary windows between beforeunload and pagehide.
  const beforeLeave = () => {
    leave();
    // If navigation is cancelled the document remains active.
    window.setTimeout(() => {
      if (!departed) leaving = false;
    }, 0);
  };
  let departed = false;
  const pageHide = () => {
    departed = true;
    leave();
  };
  window.addEventListener("beforeunload", beforeLeave);
  window.addEventListener("pagehide", pageHide);
  const unsubscribe = store.subscribe((next, previous) => {
    if (next.popouts !== previous.popouts) sync();
  });
  if (store.getState().popouts.length) sync();
  else
    for (const row of readSession(key)) {
      if (row.preferences) restore(row.threadRef, row.bounds, row.preferences);
      else restore(row.threadRef, row.bounds);
    }
  return () => {
    window.removeEventListener("beforeunload", beforeLeave);
    window.removeEventListener("pagehide", pageHide);
    window.clearTimeout(timer);
    unsubscribe();
    for (const view of views) detach(view);
  };
}
