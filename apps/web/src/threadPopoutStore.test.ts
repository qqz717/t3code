import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { afterEach, expect, it, vi } from "vite-plus/test";
import * as Schema from "effect/Schema";
import { writeLocalStorageValue } from "./hooks/useLocalStorage";
import { registerWindowTitle, writeWindowTitle } from "./desktopWindowTitle";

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
    clearInterval,
    setInterval,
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
    preferences: {
      id: crypto.randomUUID(),
      mode: "active",
      collapsed: false,
      visibility: { hiddenIds: [], hiddenDirectParents: [] },
    },
    threadRef: ref,
    key: ref ? scopedThreadKey(ref) : name,
    window: view,
    stopMirroringStyles: vi.fn(),
  } as unknown as ThreadPopout;
}

afterEach(() => {
  store.setState(store.getInitialState());
  vi.useRealTimers();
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

function simulatedDesktop() {
  vi.useFakeTimers();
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
  return { main, child, load };
}

it("uses the native window's current editor for focus and pagehide after switching twice", async () => {
  const { main, child, load } = simulatedDesktop();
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
  vi.advanceTimersByTime(1500);
  const pending = JSON.parse(main.localStorage.getItem(sessionKey)!);
  main.dispatchEvent(trustedInput("keydown"));
  stop();
  expect(pending[0]?.thread).toBe(scopedThreadKey(c));
  expect(main.localStorage.getItem(sessionKey)).toBe("[]");
});

// Node's EventTarget stands in for a browser dispatching a real keyboard or pointer event.
function trustedInput(type: "keydown" | "pointerdown") {
  return Object.defineProperty(new Event(type), "isTrusted", { value: true });
}

it.each([550, 60_000])(
  "preserves native closes when owner quit follows %i ms later",
  async (delay) => {
    const { main, child, load } = simulatedDesktop();
    const stop = startPopoutSession("local", store, vi.fn());
    expect(await openThreadPopout(b, load)).toBe(true);
    const remaining = entry("remaining", c);
    store.setState(({ popouts }) => ({ popouts: [...popouts, remaining] }));
    child.dispatchEvent(new Event("pagehide"));
    main.dispatchEvent(new Event("keydown"));
    remaining.window.dispatchEvent(new Event("pointerdown"));
    child.dispatchEvent(trustedInput("keydown"));
    vi.advanceTimersByTime(delay);
    main.dispatchEvent(new Event("beforeunload"));
    closeAllThreadPopouts();
    main.dispatchEvent(new Event("pagehide"));
    main.dispatchEvent(trustedInput("pointerdown"));
    stop();
    const restore = vi.fn();
    startPopoutSession("local", store, restore)();
    expect(restore.mock.calls.map(([ref]) => ref)).toEqual([b, c]);
  },
);

it.each(["main", "peer", "explicit"])(
  "confirms pending native closes on %s action",
  async (action) => {
    const { main, child, load } = simulatedDesktop();
    const stop = startPopoutSession("local", store, vi.fn());
    expect(await openThreadPopout(b, load)).toBe(true);
    const remaining = entry("peer", c);
    store.setState(({ popouts }) => ({ popouts: [...popouts, remaining] }));
    child.dispatchEvent(new Event("pagehide"));
    const pending = JSON.parse(main.localStorage.getItem(sessionKey)!);
    if (action === "main") main.dispatchEvent(trustedInput("keydown"));
    if (action === "peer") remaining.window.dispatchEvent(trustedInput("pointerdown"));
    if (action === "explicit") closeThreadPopout(c);
    const expected = action === "explicit" ? [] : [c];
    const saved = JSON.parse(main.localStorage.getItem(sessionKey)!);
    main.dispatchEvent(new Event("pagehide"));
    closeAllThreadPopouts();
    stop();
    const restore = vi.fn();
    startPopoutSession("local", store, restore)();
    expect(pending).toHaveLength(2);
    expect(saved).toHaveLength(expected.length);
    expect(restore.mock.calls.map(([ref]) => ref)).toEqual(expected);
  },
);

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
  expect(restore.mock.calls).toEqual([
    [b, { x: 420, y: 50, width: 950, height: 700 }, first.preferences],
  ]);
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
      id: crypto.randomUUID(),
      mode: i === 1 ? ("settled" as const) : ("active" as const),
      expanded: i === 1 ? "project-a" : "",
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

const sessionKey = "t3:thread-windows:v1:local";
const prefs = (id: string) => ({
  id,
  mode: "settled" as const,
  visibility: { hiddenIds: [id], hiddenDirectParents: ["group"] },
  collapsed: true,
});
const savedRows = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    thread: "remote:work-" + index,
    preferences: prefs(crypto.randomUUID()),
  }));

it("keeps all pending and failed windows while peers restore out of order, move and close", async () => {
  const main = setup();
  const rows = savedRows(17);
  main.localStorage.setItem(sessionKey, JSON.stringify(rows));
  const barrier = Promise.withResolvers<void>();
  const calls: string[] = [];
  const done = Promise.withResolvers<void>();
  const stop = startPopoutSession("local", store, async (ref, _, preferences) => {
    const id = preferences!.id;
    calls.push(id);
    if (id === rows[0]!.preferences.id) await barrier.promise;
    if (id === rows[1]!.preferences.id) throw new Error("denied");
    if (id === rows[16]!.preferences.id) done.resolve();
    store.setState(({ popouts }) => ({
      popouts: [...popouts, { ...entry(id, ref), preferences: preferences! }],
    }));
  });
  try {
    expect(calls.length).toBeLessThan(12);
    await done.promise;
    expect(calls).toHaveLength(17);
    const open = store.getState().popouts[0]!;
    selectPopoutThread(open.window, c, null);
    const closed = store.getState().popouts[1]!;
    closeThreadPopout(closed.threadRef!);
    main.dispatchEvent(new Event("pagehide"));
    const snapshot = JSON.parse(main.localStorage.getItem(sessionKey)!);
    expect(snapshot).toHaveLength(16);
    expect(snapshot).toEqual(
      expect.arrayContaining([
        rows[0],
        rows[1],
        expect.objectContaining({ thread: scopedThreadKey(c), preferences: open.preferences }),
      ]),
    );
    expect(JSON.stringify(snapshot)).not.toContain(closed.preferences.id + '"');
  } finally {
    barrier.resolve();
    stop();
  }
});

it("does not truncate valid windows or discard their mode behind malformed and duplicate records", () => {
  const main = setup();
  const rows = savedRows(17);
  main.localStorage.setItem(sessionKey, JSON.stringify([null, {}, rows[1], ...rows]));
  const restore = vi.fn();
  startPopoutSession("local", store, restore)();
  expect(restore).toHaveBeenCalledTimes(17);
  expect(restore.mock.calls.at(-1)?.[2]).toEqual(rows.at(-1)!.preferences);
});

it("retains all windows if the native shell removes children before it unloads their owner", () => {
  const main = setup();
  const stop = startPopoutSession("local", store, vi.fn());
  store.setState({ popouts: [entry("one", a), entry("two", b)] });
  closeAllThreadPopouts();
  main.dispatchEvent(new Event("beforeunload"));
  main.dispatchEvent(new Event("pagehide"));
  stop();
  const restore = vi.fn();
  startPopoutSession("local", store, restore)();
  expect(restore.mock.calls.map(([ref]) => ref)).toEqual([a, b]);
});

it("restores to the matching display even when the child opened on the main display", () => {
  const main = { availWidth: 1400, availHeight: 800, availLeft: 0, availTop: 25 };
  const left = { availWidth: 1900, availHeight: 1000, availLeft: -1900, availTop: -90 };
  const child = { screen: main, moveTo: vi.fn(), resizeTo: vi.fn() };
  restoreWindowBounds(child as unknown as Window, { x: -1800, y: -50, width: 1500, height: 890 }, [
    main,
    left,
  ]);
  expect(child.resizeTo).toHaveBeenCalledWith(1500, 890);
  expect(child.moveTo).toHaveBeenCalledWith(-1800, -50);
});

it.each(["main-first", "child-first"])(
  "keeps native pagehides during %s quit across asynchronous event turns",
  async (order) => {
    const { main, child, load } = simulatedDesktop();
    const stop = startPopoutSession("local", store, vi.fn());
    expect(await openThreadPopout(b, load)).toBe(true);
    if (order === "main-first") main.dispatchEvent(new Event("beforeunload"));
    vi.advanceTimersByTime(100);
    child.dispatchEvent(new Event("pagehide"));
    vi.advanceTimersByTime(150);
    if (order === "child-first") main.dispatchEvent(new Event("beforeunload"));
    main.dispatchEvent(new Event("keydown"));
    vi.advanceTimersByTime(2000);
    main.dispatchEvent(new Event("pagehide"));
    stop();
    const restore = vi.fn();
    startPopoutSession("local", store, restore)();
    expect(restore.mock.calls.map(([ref]) => ref)).toEqual([b]);
  },
);

it("samples moves without blur, keeps the previous bounds if teardown loses access", () => {
  vi.useFakeTimers();
  const main = setup();
  const stop = startPopoutSession("local", store, vi.fn());
  const child = entry("one", b);
  store.setState({ popouts: [child] });
  Object.assign(child.window, { screenX: -950, screenY: -200 });
  vi.advanceTimersByTime(1000);
  Object.defineProperty(child.window, "screenX", {
    get() {
      throw Error("closed");
    },
  });
  main.dispatchEvent(new Event("pagehide"));
  expect(JSON.parse(main.localStorage.getItem(sessionKey)!)[0].bounds).toMatchObject({
    x: -950,
    y: -200,
  });
  stop();
});

it("trusts only the ready Mac desktop window's own identity, even after title updates", () => {
  const main = Object.assign(setup(), { document: { title: "Workspace" } }) as unknown as Window;
  const child = { document: { title: "Work" } } as Window;
  const uuid = crypto.randomUUID();
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  writeWindowTitle(main, "Work [T3W:" + uuid + "]");
  expect(main.document.title).not.toContain("[T3W:");
  expect(registerWindowTitle(child, "main")).toBeUndefined();
  expect(registerWindowTitle(child, "thread-id")).toBeUndefined();
  const removeMain = registerWindowTitle(main, "main");
  const removeChild = registerWindowTitle(child, uuid);
  expect(main.document.title).not.toContain("[T3W:");
  expect(child.document.title).toBe("Work");
  const enableIds = (enabled: boolean) =>
    writeLocalStorageValue("t3code:mac-window-title-ids:v1", enabled, false, Schema.Boolean);
  enableIds(true);
  expect(main.document.title.endsWith(" [T3W:main]")).toBe(true);
  expect(child.document.title).toBe("Work [T3W:" + uuid + "]");
  writeWindowTitle(child, "New [T3W:main]");
  expect(child.document.title).toBe("New ［T3W:main] [T3W:" + uuid + "]");
  writeWindowTitle(child, "T3 Code");
  expect(child.document.title).toBe("T3 Code [T3W:" + uuid + "]");
  enableIds(false);
  expect(child.document.title).toBe("T3 Code");
  expect(main.document.title).not.toContain("[T3W:");
  enableIds(true);
  expect(child.document.title).toBe("T3 Code [T3W:" + uuid + "]");
  removeChild?.();
  removeMain?.();
  expect(child.document.title).toBe("T3 Code");
  expect(main.document.title).not.toContain("[T3W:");
  vi.stubGlobal("navigator", { platform: "Linux" });
  expect(registerWindowTitle(main, "main")).toBeUndefined();
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  vi.stubGlobal("window", child);
  expect(registerWindowTitle(child, "main")).toBeUndefined();
});
