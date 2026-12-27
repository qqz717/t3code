import { isWindowUuid, mainWindowId, syncNativeTitle } from "./mainWindowIdentity";
export { isWindowUuid } from "./mainWindowIdentity";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import * as Schema from "effect/Schema";
import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  useLocalStorage,
} from "./hooks/useLocalStorage";

const markerKey = "t3code:mac-window-title-ids:v1";

export function useWindowTitleIds() {
  return useLocalStorage(markerKey, false, Schema.Boolean);
}

const markers = new WeakMap<Window, string>();
const macDesktop = () => window.desktopBridge !== undefined && isMacPlatform(navigator.platform);

export function desktopTitle(title: string, id?: string) {
  // Project, thread and guest titles can be supplied by another machine.
  const text =
    title
      .replaceAll("\0", "")
      .replace(/\[T3W:/gi, "［T3W:")
      .trimEnd() || "T3 Code";
  return id === "main" || isWindowUuid(id) ? `${text} [T3W:${id}]` : text;
}

export function writeWindowTitle(view: Window, text: string) {
  const title = macDesktop() ? desktopTitle(text, markers.get(view)) : text;
  if (view.document.title !== title) view.document.title = title;
  if (view === window && markers.has(view)) syncNativeTitle(desktopTitle(text));
}

// Only advertise the shortcut while its listener is installed and the user has opted in.
export function registerWindowTitle(view: Window, id: string) {
  if (!macDesktop() || (view === window ? id !== mainWindowId() : !isWindowUuid(id))) return;
  const clear = () => {
    if (!markers.delete(view) || view.closed) return;
    if (view === window) syncNativeTitle(null);
    const suffix = ` [T3W:${id}]`;
    const title = view.document.title;
    if (title.endsWith(suffix)) view.document.title = title.slice(0, -suffix.length);
  };
  const sync = () => {
    if (!readLocalStorageValue(markerKey, false, Schema.Boolean)) return clear();
    if (view.closed || markers.has(view)) return;
    markers.set(view, id);
    writeWindowTitle(view, view.document.title);
  };
  sync();
  const stop = subscribeLocalStorageKey(markerKey, sync);
  return () => {
    stop();
    clear();
  };
}
