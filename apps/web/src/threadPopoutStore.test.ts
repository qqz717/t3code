import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { afterEach, expect, it, vi } from "vite-plus/test";

import {
  closeAllThreadPopouts,
  closeThreadPopout,
  isThreadPoppedOut,
  openThreadPopout,
  selectPopoutThread,
  useThreadPopoutStore,
  type ThreadPopout,
} from "./threadPopoutStore";
import {
  listenForNewWindow,
  popoutVisibility,
  restoreWindowBounds,
  startPopoutSession,
} from "./threadPopoutSession";

const a = scopeThreadRef(EnvironmentId.make("local"), ThreadId.make("same"));
const b = scopeThreadRef(EnvironmentId.make("remote"), ThreadId.make("same"));
const c = scopeThreadRef(EnvironmentId.make("remote"), ThreadId.make("third"));
const store = useThreadPopoutStore;

function setup() {
  const storage = new Map<string, string>();
  const main = Object.assign(new EventTarget(), {
    desktopBridge: {
      revealWindow: vi.fn(),
      revealThreadPopout: vi.fn(),
      allowThreadPopout: vi.fn(),
    },
    open: vi.fn(),
    clearTimeout,
    setTimeout,
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
  });
  vi.stubGlobal("window", main);
  return main;
}

function entry(name: string, ref: typeof a | null) {
  const view = Object.assign(new EventTarget(), {
    screenX: 20,
    screenY: 50,
    outerWidth: 860,
    outerHeight: 700,
    close: vi.fn(),
  });
  return {
    name,
    threadRef: ref,
    key: ref ? scopedThreadKey(ref) : name,
    window: view,
    stopMirroringStyles: vi.fn(),
  } as unknown as ThreadPopout;
}

afterEach(() => {
  store.setState(store.getInitialState());
  vi.unstubAllGlobals();
});

it("keeps one editor per environment and thread while switching, revealing and closing windows", () => {
  const main = setup();
  const first = entry("first", null);
  const second = entry("second", c);
  store.setState({ popouts: [first, second], workingKey: first.key });
  selectPopoutThread(first.window, a, a);
  expect(main.desktopBridge.revealWindow).toHaveBeenCalledOnce();
  expect(isThreadPoppedOut(a)).toBe(false);
  selectPopoutThread(first.window, b, a);
  expect(store.getState().workingKey).toBe(scopedThreadKey(b));
  selectPopoutThread(first.window, c, a);
  expect(main.desktopBridge.revealThreadPopout).toHaveBeenCalledWith("second");
  expect(isThreadPoppedOut(b)).toBe(true);
  selectPopoutThread(first.window, a, null);
  closeThreadPopout(b);
  expect(isThreadPoppedOut(b)).toBe(false);
  expect(isThreadPoppedOut(a)).toBe(true);
  expect(first.window.close).not.toHaveBeenCalled();
  closeThreadPopout(a);
  expect(first.window.close).toHaveBeenCalledOnce();
  expect(store.getState().popouts).toEqual([second]);
  expect(store.getState().workingKey).toBeNull();
});

it("does not let a pending pop-out create a second editor and cancels it on host teardown", async () => {
  const main = setup();
  const first = entry("first", null);
  store.setState({ popouts: [first] });
  const opening = openThreadPopout(b, vi.fn());
  selectPopoutThread(first.window, b, a);
  expect(isThreadPoppedOut(b)).toBe(false);
  closeAllThreadPopouts();
  await opening;
  expect(main.open).not.toHaveBeenCalled();
  expect(store.getState().popouts).toEqual([]);
});

it("allows distinct empty windows via the owner's bridge, and leaves no editor if denied", async () => {
  const main = setup();
  main.open.mockReturnValue(null);
  const results = await Promise.all([
    openThreadPopout(null, vi.fn()),
    openThreadPopout(null, vi.fn()),
  ]);
  expect(results).toEqual([false, false]);
  const names = main.desktopBridge.allowThreadPopout.mock.calls.map(([name]) => name);
  expect(new Set(names).size).toBe(2);
  expect(main.open.mock.calls).toEqual(names.map((name) => ["about:blank", name, "popup"]));
  expect(store.getState().popouts).toEqual([]);
});

it("uses the native window's current editor for focus and pagehide after switching twice", async () => {
  const main = setup();
  const doc = () =>
    Object.assign(new EventTarget(), {
      head: { querySelectorAll: () => [] },
      body: { appendChild: vi.fn(), toggleAttribute: vi.fn() },
      documentElement: { getAttributeNames: () => [], classList: { toggle: vi.fn() } },
      createElement: () => ({}),
      createElementNS: vi.fn(),
      createTextNode: vi.fn(),
      createComment: vi.fn(),
      createDocumentFragment: vi.fn(),
      hasFocus: () => false,
    });
  vi.stubGlobal("document", doc());
  vi.stubGlobal(
    "MutationObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const child = Object.assign(new EventTarget(), { document: doc(), close: vi.fn() });
  main.open.mockReturnValue(child);
  const load = vi.fn().mockResolvedValue({ ensurePierreIconSprite: vi.fn(), ChatView: vi.fn() });
  const stop = startPopoutSession("local", store, vi.fn());
  expect(await openThreadPopout(null, load)).toBe(true);
  const view = store.getState().popouts[0]!.window;
  selectPopoutThread(view, b, a);
  selectPopoutThread(view, c, a);
  child.dispatchEvent(new Event("focus"));
  expect(store.getState().workingKey).toBe(scopedThreadKey(c));
  child.dispatchEvent(new Event("pagehide"));
  expect(store.getState().workingKey).toBeNull();
  expect(store.getState().popouts).toEqual([]);
  expect(main.localStorage.getItem("t3:thread-windows:v1:local")).toBe("[]");
  stop();
});

it("restores only windows still open at main pagehide, including the latest selection and bounds", () => {
  const main = setup();
  const restore = vi.fn();
  const stop = startPopoutSession("local", store, restore);
  const first = entry("first", null);
  const second = entry("second", c);
  store.setState({ popouts: [first, second] });
  selectPopoutThread(first.window, b, a);
  closeThreadPopout(c);
  Object.assign(first.window, { screenX: 420, outerWidth: 950 });
  main.dispatchEvent(new Event("pagehide"));
  closeAllThreadPopouts();
  stop();
  const stopOther = startPopoutSession("another", store, restore);
  stopOther();
  expect(restore).not.toHaveBeenCalled();
  const stopAgain = startPopoutSession("local", store, restore);
  expect(restore.mock.calls).toEqual([[b, { x: 420, y: 50, width: 950, height: 700 }]]);
  stopAgain();
});

it("forgets the last manually closed window before an immediate reload", () => {
  const main = setup();
  const restore = vi.fn();
  const stop = startPopoutSession("local", store, restore);
  store.setState({ popouts: [entry("first", b)] });
  closeThreadPopout(b);
  main.dispatchEvent(new Event("pagehide"));
  stop();
  startPopoutSession("local", store, restore)();
  expect(restore).not.toHaveBeenCalled();
});

it("keeps a restored window reachable when the previous display is unavailable", () => {
  const child = {
    screen: { availLeft: -1600, availTop: 25, availWidth: 1600, availHeight: 900 },
    moveTo: vi.fn(),
    resizeTo: vi.fn(),
  };
  restoreWindowBounds(child as unknown as Window, { x: 2000, y: -40, width: 950, height: 1100 });
  expect(child.resizeTo).toHaveBeenCalledWith(950, 900);
  expect(child.moveTo).toHaveBeenCalledWith(-950, 25);
});

it("handles Option's alternate character on both windows once, leaving other shortcuts alone", () => {
  const main = setup();
  const child = new EventTarget();
  const open = vi.fn();
  const event = (extra = {}) =>
    Object.assign(new Event("keydown", { cancelable: true }), {
      key: "˜",
      code: "KeyN",
      metaKey: true,
      altKey: true,
      shiftKey: true,
      ...extra,
    });
  for (const view of [main, child]) {
    const stop = listenForNewWindow(view as Window, open);
    expect(view.dispatchEvent(event())).toBe(false);
    expect(view.dispatchEvent(event({ repeat: true }))).toBe(false);
    expect(view.dispatchEvent(event({ altKey: false }))).toBe(true);
    expect(view.dispatchEvent(event({ isComposing: true }))).toBe(true);
    stop();
    expect(view.dispatchEvent(event())).toBe(true);
  }
  expect(open).toHaveBeenCalledTimes(2);
});

it("keeps a restored selection private until the filtered shell is authoritative", () => {
  const pending = { hidden: false, filtering: true, listed: false, live: false };
  expect(popoutVisibility(pending)).toBe("wait");
  expect(popoutVisibility({ ...pending, hidden: true })).toBe("clear");
  expect(popoutVisibility({ ...pending, live: true })).toBe("clear");
  expect(popoutVisibility({ ...pending, live: true, listed: true })).toBe("show");
  expect(popoutVisibility({ ...pending, filtering: false })).toBe("show");
});

it("restores distinct filters and collapsed state even when selection changes", () => {
  const main = setup();
  const restore = vi.fn();
  const stop = startPopoutSession("local", store, restore);
  const windows = [a, b].map((ref, i) => ({
    ...entry("window-" + i, ref),
    preferences: {
      id: "id-" + i,
      collapsed: i === 1,
      visibility: { hiddenIds: ["section-" + i], hiddenDirectParents: [] },
    },
  }));
  store.setState({ popouts: windows });
  selectPopoutThread(windows[0]!.window, c, null);
  main.dispatchEvent(new Event("pagehide"));
  closeAllThreadPopouts();
  stop();
  startPopoutSession("local", store, restore)();
  expect(restore.mock.calls.map(([ref, , prefs]) => [ref, prefs])).toEqual([
    [c, windows[0]!.preferences],
    [b, windows[1]!.preferences],
  ]);
});

it("keeps the snapshot if secondary windows close during a global reload", () => {
  const main = setup();
  const restore = vi.fn();
  const stop = startPopoutSession("local", store, restore);
  store.setState({ popouts: [entry("one", a), entry("two", b)] });
  main.dispatchEvent(new Event("beforeunload"));
  closeAllThreadPopouts();
  main.dispatchEvent(new Event("pagehide"));
  stop();
  startPopoutSession("local", store, restore)();
  expect(restore.mock.calls.map(([ref]) => ref)).toEqual([a, b]);
});
