import { afterEach, expect, it, vi } from "vite-plus/test";
import {
  readPriorityMode,
  readPriorityVisibility,
  writePriorityMode,
  writePriorityVisibility,
} from "./components/sidebar/priorityVisibility";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

function storage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v),
  };
}
function desktop() {
  const localStorage = storage();
  const held = new Set<string>();
  const locks = {
    request: async (key: string, options: unknown, cb?: (lock: unknown) => unknown) => {
      if (!cb) return (options as () => void)();
      if (held.has(key)) return cb(null);
      held.add(key);
      return cb({});
    },
  };
  return {
    held,
    localStorage,
    async open(name: string | null, sessionStorage = storage()) {
      vi.resetModules();
      const desktopBridge = {
        getWindowName: async () => name,
        setWindowName: async (next: string | null) => {
          name = next;
        },
      };
      localStorage.setItem("t3code:mac-window-title-ids:v1", "true");
      const view = Object.assign(new EventTarget(), {
        localStorage,
        sessionStorage,
        desktopBridge,
        document: { title: "Same thread" },
        location: { hash: "#/same/route" },
      });
      vi.stubGlobal("window", view);
      vi.stubGlobal("navigator", { locks, platform: "MacIntel" });
      const m = await import("./mainWindowIdentity");
      await m.initializeMainWindow();
      const titles = await import("./desktopWindowTitle");
      const unregister = titles.registerWindowTitle(window, m.mainWindowId());
      return {
        id: m.mainWindowId(),
        scope: m.mainWindowScope("desktop-main"),
        name: () => name,
        m,
        unregister,
        route: view.location.hash,
        sessionStorage,
      };
    },
  };
}

it("restores six equal routes in reverse order, keeping their sections and modes", async () => {
  const d = desktop();
  const windows = [];
  const keys = [
    "t3code:sidebar-collapsed:v1",
    "t3code:sidebar-priority-view:v1",
    "t3code:sidebar:settled-expanded",
    "t3code:sidebar:snoozed-expanded",
    "t3code:sidebar:working-expanded",
  ];
  const presentation = (i: number, j: number) =>
    JSON.stringify(j === 0 ? ["section-" + i] : (i + j) % 2 === 0);
  d.localStorage.setItem("t3code:sidebar-priority-mode:v1:desktop-main", "settled");
  d.localStorage.setItem(
    "t3code:sidebar-priority-visibility:v1:desktop-main",
    JSON.stringify({ hiddenIds: ["legacy"], hiddenDirectParents: [] }),
  );
  d.localStorage.setItem("t3:thread-windows:v1:local", "old popouts");
  for (let i = 0; i < 6; i++) {
    const w = await d.open(null);
    expect(readPriorityMode(w.scope)).toBe(i === 0 ? "settled" : "active");
    expect(readPriorityVisibility(w.scope).hiddenIds).toEqual(i === 0 ? ["legacy"] : []);
    expect(d.localStorage.getItem(w.m.mainWindowScope("t3:thread-windows:v1:local"))).toBe(
      i === 0 ? "old popouts" : null,
    );
    const { rememberMainThread } = await import("./mainWindowSession");
    rememberMainThread("local", {
      kind: "draft",
      draftId: ("draft-" + i) as import("./composerDraftStore").DraftId,
    });
    keys.forEach((key, j) => d.localStorage.setItem(w.m.sectionKey(key), presentation(i, j)));
    windows.push(w);
    writePriorityVisibility(
      { hiddenIds: [String(i)], hiddenDirectParents: ["child" + i] },
      w.scope,
    );
    writePriorityMode(i % 2 ? "active" : "settled", w.scope);
  }
  expect(new Set(windows.map((w) => w.id)).size).toBe(6);
  expect(windows.filter((w) => w.scope === "desktop-main")).toHaveLength(1);
  d.held.clear();
  for (let i = 5; i >= 0; i--) {
    const old = windows[i]!;
    const w = await d.open(old.name());
    expect(w.id).toBe(old.id);
    expect(w.route).toBe(old.route);
    keys.forEach((key, j) =>
      expect(d.localStorage.getItem(w.m.sectionKey(key))).toBe(presentation(i, j)),
    );
    const { trackDesktopLaunch, takeDesktopLaunchTarget } = await import("./mainWindowSession");
    const router = {
      latestLocation: { href: "/" },
      subscribe: vi.fn(),
    } as unknown as import("./router").AppRouter;
    trackDesktopLaunch(router);
    expect(takeDesktopLaunchTarget(router, "local")).toEqual({
      kind: "draft",
      draftId: "draft-" + i,
    });
    expect(readPriorityVisibility(w.scope)).toEqual({
      hiddenIds: [String(i)],
      hiddenDirectParents: ["child" + i],
    });
    expect(readPriorityMode(w.scope)).toBe(i % 2 ? "active" : "settled");
  }
});
it("isolates copied names and session storage, preserves the original after reload", async () => {
  const d = desktop();
  const w = await d.open(null);
  const copy = await d.open(w.name(), w.sessionStorage);
  expect(copy.id).not.toBe(w.id);
  expect(copy.scope).not.toBe(w.scope);
  const third = await d.open(copy.name(), copy.sessionStorage);
  expect(new Set([w.id, copy.id, third.id]).size).toBe(3);
  for (const entry of [w, copy, third]) expect(d.held.has("t3:owner:" + entry.id)).toBe(true);
  d.held.delete("t3:owner:" + w.id);
  expect((await d.open(w.name())).id).toBe(w.id);
});
it("preserves a custom label and keeps a single valid suffix within the desktop limit", async () => {
  const d = desktop();
  const w = await d.open("Custom");
  expect(w.name()).toBe("Custom [T3W:" + w.id + "]");
  w.unregister?.();
  expect(w.name()).toBe("Custom");
  const longName = "x".repeat(200);
  expect((await d.open(longName)).name()).toBe(longName);
  const v = await d.open(null);
  v.m.syncNativeTitle("fake [T3W:main]" + "😃".repeat(200));
  expect(v.name()!.length).toBeLessThanOrEqual(200);
  expect(v.name()!.match(/\[T3W:/g)).toHaveLength(1);
  expect(v.name()!.endsWith("[T3W:" + v.id + "]")).toBe(true);
});
it("keeps browser and single-window desktop storage unchanged", async () => {
  vi.stubGlobal("window", {});
  const m = await import("./mainWindowIdentity");
  await m.initializeMainWindow();
  expect(m.mainWindowId()).toBe("main");
  expect(m.mainWindowScope("x")).toBe("x");
});

it.each(["Linux", "MacIntel"])(
  "retains legacy keys on %s with a bridge but without enabled Mac IDs",
  async (platform) => {
    const localStorage = storage();
    const getWindowName = vi.fn(async () => null);
    const setWindowName = vi.fn(async () => {});
    const view = Object.assign(new EventTarget(), {
      document: { title: "Home" },
      localStorage,
      sessionStorage: storage(),
      desktopBridge: { getWindowName, setWindowName },
    });
    vi.stubGlobal("window", view);
    vi.stubGlobal("navigator", { platform });
    for (let i = 0; i < 2; i++) {
      vi.resetModules();
      const m = await import("./mainWindowIdentity");
      await m.initializeMainWindow();
      const { registerWindowTitle } = await import("./desktopWindowTitle");
      const stop = registerWindowTitle(window, m.mainWindowId());
      expect(m.mainWindowId()).toBe("main");
      for (const key of [
        "desktop-main",
        "t3:main-window-thread:v1:local",
        "t3:thread-windows:v1:local",
      ])
        expect(m.mainWindowScope(key)).toBe(key);
      expect(m.sectionKey("shelf")).toBe("shelf");
      expect(localStorage.getItem("t3:legacy-window-owner:v1")).toBeNull();
      stop?.();
    }
    expect(getWindowName).not.toHaveBeenCalled();
    expect(setWindowName).not.toHaveBeenCalled();
  },
);
