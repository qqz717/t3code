import { mainWindowScope } from "./mainWindowIdentity";
import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  decodeWindowVisibility,
  type PriorityVisibilityState,
} from "./components/sidebar/priorityVisibility";
import { isWindowUuid } from "./desktopWindowTitle";
import type { PriorityViewMode } from "./components/sidebar/priorityLayout";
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

type WorkArea = Pick<Screen, "availWidth" | "availHeight"> & {
  readonly availLeft?: number;
  readonly availTop?: number;
};

export async function availableDisplays(): Promise<readonly WorkArea[]> {
  const host = window as Window & {
    getScreenDetails?: () => Promise<{ screens: readonly WorkArea[] }>;
  };
  try {
    if (
      host.getScreenDetails &&
      (host.screen as Screen & { isExtended?: boolean }).isExtended !== false
    ) {
      return (await host.getScreenDetails()).screens;
    }
  } catch {
    // The host may withhold window-management permission.
  }
  return [];
}

function overlap(bounds: PopoutBounds, area: WorkArea) {
  const left = area.availLeft ?? 0;
  const top = area.availTop ?? 0;
  return (
    Math.max(
      0,
      Math.min(bounds.x + bounds.width, left + area.availWidth) - Math.max(left, bounds.x),
    ) *
    Math.max(
      0,
      Math.min(bounds.y + bounds.height, top + area.availHeight) - Math.max(top, bounds.y),
    )
  );
}

// The native default is on the opener's display. Clamp on the saved display when it still exists.
export function restoreWindowBounds(
  view: Window,
  bounds: PopoutBounds,
  areas: readonly WorkArea[] = [],
) {
  let screen: WorkArea = view.screen;
  let best = 0;
  for (const area of areas) {
    const score = overlap(bounds, area);
    if (score > best) {
      best = score;
      screen = area;
    }
  }
  if (screen.availWidth < 400 || screen.availHeight < 360) return;
  const width = Math.min(bounds.width, screen.availWidth);
  const height = Math.min(bounds.height, screen.availHeight);
  const left = screen.availLeft ?? 0;
  const top = screen.availTop ?? 0;
  try {
    view.moveTo(
      Math.max(left, Math.min(bounds.x, left + screen.availWidth - width)),
      Math.max(top, Math.min(bounds.y, top + screen.availHeight - height)),
    );
    view.resizeTo(width, height);
  } catch {
    // Window managers may deny either operation. The native defaults remain usable.
  }
}

export interface WindowPreferences {
  readonly id: string;
  readonly visibility: PriorityVisibilityState;
  readonly collapsed: boolean;
  readonly mode: PriorityViewMode;
  readonly expanded?: string;
}

interface SavedWindow {
  readonly thread: string | null;
  readonly bounds?: PopoutBounds;
  readonly preferences: WindowPreferences;
}

function readSession(key: string) {
  const rows = new Map<string, SavedWindow>();
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(raw)) return rows;
    const seen = new Set<string>();
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const { thread, bounds } = item;
      if (thread !== null) {
        if (typeof thread !== "string" || seen.has(thread) || !parseScopedThreadKey(thread))
          continue;
        seen.add(thread);
      }
      const saved = item.preferences;
      const id = isWindowUuid(saved?.id) && !rows.has(saved.id) ? saved.id : crypto.randomUUID();
      rows.set(id, {
        thread,
        preferences: {
          id,
          visibility: decodeWindowVisibility(saved?.visibility),
          collapsed: saved?.collapsed === true,
          mode: saved?.mode === "settled" ? "settled" : "active",
          ...(typeof saved?.expanded === "string" ? { expanded: saved.expanded } : {}),
        },
        ...(validBounds(bounds) ? { bounds } : {}),
      });
    }
  } catch {
    // Storage is optional.
  }
  return rows;
}

function readBounds(view: Window) {
  try {
    const bounds = {
      x: view.screenX,
      y: view.screenY,
      width: view.outerWidth,
      height: view.outerHeight,
    };
    return validBounds(bounds) ? bounds : undefined;
  } catch {
    return undefined;
  }
}

// A native pagehide also fires during application exit. Only an explicit return to the
// main window is an unambiguous close. Host teardown always retains the session.
const closures = new WeakMap<Window, "native" | "host">();
export function markPopoutClosing(view: Window, reason: "native" | "host") {
  closures.set(view, reason);
}

export function startPopoutSession(
  primaryId: string,
  store: typeof useThreadPopoutStore,
  restore: (
    ref: ScopedThreadRef | null,
    bounds?: PopoutBounds,
    preferences?: WindowPreferences,
  ) => void | Promise<void>,
) {
  const key = mainWindowScope(`t3:thread-windows:v1:${primaryId}`);
  // Until a window appears in the store, its saved row is authoritative, including
  // after a denied or failed open. A successful restore updates the same stable id.
  const rows = readSession(key);
  const views = new Map<Window, string>();
  // Native pagehide carries no quit reason. Keep the row until a surviving window
  // receives real input or the user explicitly returns an editor to the main window.
  const pendingCloses = new Set<string>();
  let leaving = false;
  let stopped = false;
  let resizeTimer: number | undefined;
  let departed = false;
  let movementTimer: number | undefined;
  const write = () => {
    if (stopped || leaving) return;
    try {
      window.localStorage.setItem(key, JSON.stringify([...rows.values()]));
    } catch {
      // A failed write must never block closing the window or returning its editor.
    }
  };
  const save = () => {
    if (stopped || leaving) return;
    let changed = false;
    for (const [view, id] of views) {
      const row = rows.get(id);
      const bounds = readBounds(view);
      const previous = row?.bounds;
      if (
        !row ||
        !bounds ||
        (previous &&
          previous.x === bounds.x &&
          previous.y === bounds.y &&
          previous.width === bounds.width &&
          previous.height === bounds.height)
      )
        continue;
      rows.set(id, { ...row, bounds });
      changed = true;
    }
    if (changed) write();
  };
  const resize = () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(save, 250);
  };
  const confirmPendingCloses = () => {
    for (const id of pendingCloses) rows.delete(id);
    pendingCloses.clear();
  };
  const confirmInput = (event: Event) => {
    if (!event.isTrusted || departed || stopped) return;
    if (
      event.currentTarget !== window &&
      !store.getState().popouts.some((entry) => entry.window === event.currentTarget)
    )
      return;
    if (leaving) {
      // A cancelled navigation leaves a live document. A zero-delay timeout also
      // fires while Electron is quitting and would let child pagehides erase the session.
      leaving = false;
      sync();
      pump();
    }
    if (pendingCloses.size) {
      confirmPendingCloses();
      write();
    }
  };
  const detach = (view: Window) => {
    view.removeEventListener("blur", save);
    view.removeEventListener("resize", resize);
    view.removeEventListener("pointerdown", confirmInput, true);
    view.removeEventListener("keydown", confirmInput, true);
    views.delete(view);
  };
  const sync = () => {
    if (leaving || stopped) return;
    const current = store.getState().popouts;
    const live = new Set(current.map((entry) => entry.window));
    for (const [view, id] of views) {
      if (live.has(view)) continue;
      const reason = closures.get(view);
      const bounds = readBounds(view);
      const row = rows.get(id);
      if (row && bounds) rows.set(id, { ...row, bounds });
      detach(view);
      if (reason === "native") {
        pendingCloses.add(id);
      } else if (reason !== "host") {
        // Explicit in-app close. The host and native paths are marked before removal.
        confirmPendingCloses();
        rows.delete(id);
      }
    }
    const owners = new Map(current.map((entry) => [entry.key, entry.preferences.id]));
    for (const [id, row] of rows) {
      if (row.thread && owners.has(row.thread) && owners.get(row.thread) !== id) rows.delete(id);
    }
    for (const { window: view, preferences, threadRef } of current) {
      const id = preferences.id;
      pendingCloses.delete(id);
      if (!views.has(view)) {
        views.set(view, id);
        view.addEventListener("blur", save);
        view.addEventListener("resize", resize);
        view.addEventListener("pointerdown", confirmInput, true);
        view.addEventListener("keydown", confirmInput, true);
      }
      const bounds = readBounds(view) ?? rows.get(id)?.bounds;
      rows.set(id, {
        preferences,
        thread: threadRef && scopedThreadKey(threadRef),
        ...(bounds ? { bounds } : {}),
      });
    }
    // Moving without resizing or losing focus has no DOM event.
    if (views.size && movementTimer === undefined) movementTimer = window.setInterval(save, 1000);
    if (!views.size) {
      window.clearInterval(movementTimer);
      movementTimer = undefined;
    }
    write();
  };
  const beforeLeave = () => {
    save();
    leaving = true;
  };
  const pageHide = () => {
    save();
    leaving = true;
    departed = true;
  };
  window.addEventListener("beforeunload", beforeLeave);
  window.addEventListener("pagehide", pageHide);
  window.addEventListener("pointerdown", confirmInput, true);
  window.addEventListener("keydown", confirmInput, true);
  const unsubscribe = store.subscribe((next, previous) => {
    if (next.popouts !== previous.popouts) sync();
  });
  if (store.getState().popouts.length) sync();
  const queue = [...rows.keys()];
  let index = 0;
  let opening = 0;
  function pump() {
    while (!stopped && !leaving && opening < 3 && index < queue.length) {
      const id = queue[index++]!;
      const row = rows.get(id);
      if (!row || store.getState().popouts.some((entry) => entry.preferences.id === id)) continue;
      try {
        const result = restore(
          row.thread ? parseScopedThreadKey(row.thread) : null,
          row.bounds,
          row.preferences,
        );
        if (result) {
          opening++;
          const next = () => {
            opening--;
            pump();
          };
          void result.then(next, next);
        }
      } catch {
        // One failed open must not prevent later windows from being attempted.
      }
    }
  }
  pump();
  return () => {
    stopped = true;
    window.removeEventListener("beforeunload", beforeLeave);
    window.removeEventListener("pagehide", pageHide);
    window.removeEventListener("pointerdown", confirmInput, true);
    window.removeEventListener("keydown", confirmInput, true);
    window.clearTimeout(resizeTimer);
    window.clearInterval(movementTimer);
    unsubscribe();
    for (const view of views.keys()) detach(view);
  };
}
