import { isMacPlatform } from "@t3tools/shared/keybindings";
// Multi-window desktop builds persist the native name with each window's bounds
// and route. A thread, URL, display or launch order cannot identify a window.
type WindowNames = {
  getWindowName(): Promise<string | null>;
  setWindowName(name: string | null): Promise<void>;
};

let id = "main";
let legacy = true;
let names: WindowNames | undefined;
let fixedName: string | null = null;
let lastName: string | null = null;
const ownerKey = "t3:legacy-window-owner:v1";
const sessionKey = "t3:window-id:v1";
export const mainWindowId = () => id;
export const sectionKey = (key: string) => (id === "main" ? key : key + ":" + id);
export const mainWindowScope = (key: string) => (legacy ? key : key + ":" + id);

export function isWindowUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
  );
}

// Keep the lock until the renderer is destroyed. A copied session or a duplicate
// saved name must never give two live renderers the same storage namespace.
async function claim(candidate: string): Promise<string> {
  if (!navigator.locks) return candidate;
  return new Promise<string>((resolve, reject) => {
    void navigator.locks
      .request("t3:owner:" + candidate, { ifAvailable: true }, (lock) => {
        if (!lock) {
          resolve(claim(crypto.randomUUID()));
          return;
        }
        resolve(candidate);
        return new Promise<void>(() => {});
      })
      .catch(reject);
  });
}

export async function initializeMainWindow() {
  const bridge = window.desktopBridge as unknown as Partial<WindowNames> | undefined;
  if (!bridge?.getWindowName || !bridge.setWindowName) return;
  if (!isMacPlatform(navigator.platform)) return;
  try {
    if (window.localStorage.getItem("t3code:mac-window-title-ids:v1") !== "true") return;
  } catch {
    return;
  }
  const native = bridge as WindowNames;
  let saved: string | null = null;
  let timeout: ReturnType<typeof globalThis.setTimeout> | undefined;
  try {
    saved = await Promise.race([
      native.getWindowName(),
      new Promise<never>((_, reject) => {
        timeout = globalThis.setTimeout(() => reject(new Error("Window name unavailable")), 2500);
      }),
    ]);
    names = native;
  } catch {
    // Fall back to renderer storage when IPC is unavailable.
  } finally {
    globalThis.clearTimeout(timeout);
  }
  const match = saved?.match(/^(.*) (\[T3W:([a-f0-9-]+)\])$/s);
  const restored = isWindowUuid(match?.[3]) ? match[3] : null;
  // A double space distinguishes generated titles from user-named windows.
  fixedName = restored ? (match?.[1]?.endsWith(" ") ? null : (match?.[1] ?? null)) : saved;
  // Never shorten or escape a user's saved custom name in place.
  if (fixedName !== null && (fixedName.length > 157 || /\[T3W:/i.test(fixedName)))
    names = undefined;
  lastName = saved;
  let candidate = restored;
  try {
    const session = window.sessionStorage.getItem(sessionKey);
    if (!candidate && isWindowUuid(session)) candidate = session;
  } catch {
    /* storage can be disabled */
  }
  id = await claim(candidate ?? crypto.randomUUID()).catch(() => crypto.randomUUID());
  legacy = false;
  try {
    window.sessionStorage.setItem(sessionKey, id);
    // Claim the old shared keys only once, even when six renderers start together.
    const migrate = () => {
      const storage = window.localStorage;
      if (storage.getItem(ownerKey) === null) storage.setItem(ownerKey, id);
      legacy = storage.getItem(ownerKey) === id;
    };
    if (navigator.locks) await navigator.locks.request(ownerKey, migrate);
    else migrate();
  } catch {
    /* keep the private namespace */
  }
}

export function syncNativeTitle(title: string | null) {
  if (!names || id === "main") return;
  const suffix = (fixedName === null ? "  " : " ") + "[T3W:" + id + "]";
  const label = (fixedName ?? title ?? "").replace(/\[T3W:/gi, "［T3W:");
  // DesktopAppSettings caps native names at 200 UTF-16 units.
  const next =
    title === null
      ? fixedName
      : label
          .slice(0, 200 - suffix.length)
          .replace(/[\uD800-\uDBFF]$/, "")
          .trimEnd() + suffix;
  if (next === lastName) return;
  lastName = next;
  void names.setWindowName(next).catch(() => {
    if (lastName === next) lastName = null;
  });
}
