import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { makeThreadFixture } from "../../test-fixtures";
import {
  buildPriorityTree,
  emptyPriorityLayout,
  priorityThreadKey,
  priorityThreadNodes,
  priorityTreeForMode,
} from "./priorityLayout";
import {
  countHiddenPriorityNodes,
  emptyPriorityVisibility as all,
  filterPriorityTreeByVisibility as filter,
  hidePriorityNode as hide,
  priorityVisibilityRows,
  readPriorityMode,
  readPriorityVisibility,
  revealPriorityDestination,
  showOnlyPriorityNode as only,
  showPriorityNode as show,
  writePriorityMode,
  writePriorityVisibility,
} from "./priorityVisibility";

const group = "important_urgent";
const env = EnvironmentId.make("local");
function thread(id: string) {
  return presentThreadShell(env, {
    ...makeThreadFixture({ id: ThreadId.make(id) }).source,
    tags: ["priority:important_urgent"],
  });
}
const direct = thread("direct");
const nested = thread("nested");
const projectThread = thread("project-thread");
const layout = {
  ...emptyPriorityLayout,
  sections: { a: "A", b: "B", first: "First", second: "Second" },
  children: {
    [group]: ["a", "b", priorityThreadKey(direct)],
    b: ["first", "second", "project"],
    second: [priorityThreadKey(nested)],
    project: [priorityThreadKey(projectThread)],
  },
  projects: { project: "local:p" },
};
const tree = buildPriorityTree(
  layout,
  [direct, nested, projectThread],
  new Map([
    [
      "local:p",
      {
        id: ProjectId.make("p"),
        environmentId: env,
        title: "P",
        workspaceRoot: "/p",
        defaultModelSelection: null,
        projectIcon: null,
        scripts: [],
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
  ]),
);
describe("window priority visibility", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("survives a reload and keeps windows independent", () => {
    const makeWindow = () => {
      const data = new Map<string, string>();
      return {
        sessionStorage: {
          getItem: (key: string) => data.get(key) ?? null,
          setItem: (key: string, value: string) => data.set(key, value),
        },
      };
    };
    const a = makeWindow(),
      b = makeWindow();
    vi.stubGlobal("window", a);
    const state = only(tree, "second");
    writePriorityVisibility(state);
    expect(a.sessionStorage.getItem("t3code:sidebar-priority-visibility:v1")).toBe(
      JSON.stringify(state),
    );
    vi.stubGlobal("window", b);
    expect(readPriorityVisibility()).toEqual(all);
    writePriorityVisibility(hide(tree, all, "b"));
    vi.stubGlobal("window", { ...a });
    expect(readPriorityVisibility()).toEqual(state);
    writePriorityVisibility(all);
    expect(readPriorityVisibility()).toEqual(all);
  });
  it("falls back when storage is unavailable or corrupt", () => {
    for (const raw of ["{", '{"hiddenIds":[4],"hiddenDirectParents":[]}', "{}"]) {
      vi.stubGlobal("window", { sessionStorage: { getItem: () => raw } });
      expect(readPriorityVisibility()).toEqual(all);
    }
    vi.stubGlobal("window", undefined);
    expect(readPriorityVisibility()).toEqual(all);
    expect(() => writePriorityVisibility(all)).not.toThrow();
  });
  it("hides descendants and removes redundant subtree records", () => {
    const leaf = hide(tree, all, "second");
    expect(filter(tree, leaf).nodes.has(priorityThreadKey(nested))).toBe(false);
    expect(filter(tree, leaf).nodes.has("first")).toBe(true);
    const parent = hide(tree, leaf, "b");
    expect(parent.hiddenIds).toEqual(["b"]);
    expect(priorityThreadNodes(filter(tree, parent), group, [])).toEqual([direct]);
    const hidden = hide(tree, parent, group);
    expect(hidden.hiddenIds).toEqual([group]);
    expect(countHiddenPriorityNodes(tree, hidden)).toBe(5);
    expect(filter(tree, hidden).nodes.has("first")).toBe(false);
    expect(show(tree, hidden, group)).toEqual(all);
  });
  it("restores only the selected path under a hidden bucket, excluding loose threads and projects", () => {
    const state = show(tree, hide(tree, all, group), "second");
    expect(state).toEqual({ hiddenIds: ["a", "first"], hiddenDirectParents: [group, "b"] });
    const visible = filter(tree, state);
    expect(visible.sectionNumbers).toBe(tree.sectionNumbers);
    expect(visible.sectionNumbers.get("second")).toBe("2.2");
    expect(visible.nodes.has("project")).toBe(false);
    expect(priorityThreadNodes(visible, group, [])).toEqual([nested]);
    expect(priorityThreadNodes(visible, group, ["b"])).toEqual([]);
    expect(priorityThreadNodes(tree, group, [])).toEqual([nested, projectThread, direct]);
    expect(show(tree, state, group)).toEqual(all);
    expect(hide(tree, state, group)).toEqual({ hiddenIds: [group], hiddenDirectParents: [] });
  });
  it("restores a descendant of a hidden section without hiding unrelated bucket content", () => {
    const state = show(tree, hide(tree, all, "b"), "second");
    expect(state).toEqual({ hiddenIds: ["first"], hiddenDirectParents: ["b"] });
    expect(priorityThreadNodes(filter(tree, state), group, [])).toEqual([nested, direct]);
    expect(show(tree, state, "b")).toEqual(all);
  });
  it("isolates any heading and excludes an empty unset bucket and stale or other-mode IDs", () => {
    for (const id of [group, "b", "second"]) {
      const state = only(tree, id);
      expect(state.hiddenIds).not.toContain("unset");
      expect(filter(tree, state).groups).toEqual([group]);
      expect(filter(tree, state).nodes.has("a")).toBe(id === group);
      expect(filter(tree, state).nodes.has("first")).toBe(id !== "second");
    }
    const active = priorityTreeForMode(tree, { ...layout, settledSections: ["b"] }, "active");
    expect(
      countHiddenPriorityNodes(active, {
        hiddenIds: ["unset", "b", "second", "missing"],
        hiddenDirectParents: [],
      }),
    ).toBe(0);
  });
  it("includes Other when it contains a thread and can hide the last remaining group", () => {
    const other = presentThreadShell(env, { ...direct.source, tags: [] });
    const populated = buildPriorityTree(emptyPriorityLayout, [other], new Map());
    const state = only(populated, "unset");
    expect(filter(populated, state).groups).toEqual(["unset"]);
    const hidden = hide(populated, state, "unset");
    expect(countHiddenPriorityNodes(populated, hidden)).toBe(5);
    expect(filter(populated, hidden).groups).toEqual([]);
    expect(filter(populated, all)).toBe(populated);
  });

  it("reports mixed ancestors for direct-only filtering and reveals a move destination without resetting siblings", () => {
    const state = { hiddenIds: [], hiddenDirectParents: ["b"] };
    const rows = priorityVisibilityRows(tree, filter(tree, state));
    expect(rows.filter((row) => row.checked === "mixed").map((row) => row.node.id)).toEqual([
      group,
      "b",
    ]);
    expect(countHiddenPriorityNodes(tree, state)).toBe(0);
    expect(revealPriorityDestination(tree, state, "project")).toEqual(all);
    const focused = only(tree, "second");
    const added = revealPriorityDestination(tree, focused, "b");
    expect(added.hiddenIds).toEqual(focused.hiddenIds);
    expect(added.hiddenDirectParents).toEqual([group]);
    expect(revealPriorityDestination(tree, hide(tree, all, group), "second")).toEqual(
      show(tree, hide(tree, all, group), "second"),
    );
  });
});

it("recovers the desktop filter with a new session and leaves new browser tabs alone", () => {
  const data = new Map<string, string>();
  const localStorage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v),
  };
  const state = { hiddenIds: ["section"], hiddenDirectParents: ["nested"] };
  vi.stubGlobal("window", { localStorage, sessionStorage: { getItem: () => null } });
  writePriorityVisibility(state, "desktop-main");
  writePriorityMode("settled", "desktop-main");
  vi.stubGlobal("window", { localStorage, sessionStorage: { getItem: () => null } });
  expect(readPriorityVisibility("desktop-main")).toEqual(state);
  expect(readPriorityMode("desktop-main")).toBe("settled");
  expect(readPriorityMode()).toBe("active");
  expect(readPriorityMode("another")).toBe("active");
  expect(readPriorityVisibility()).toEqual({ hiddenIds: [], hiddenDirectParents: [] });
  vi.unstubAllGlobals();
});
