import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import {
  isThreadWorking as isSidebarThreadWorking,
  sortInboxThreadsByReturn,
} from "@t3tools/client-runtime/state/thread-inbox";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { GTProvider, mSource } from "gt-react";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  hasUnseenCompletion,
  resolveThreadListStatus,
  shouldRecedeThreadListRow,
} from "@t3tools/client-runtime/state/thread-status";
import {
  shouldCreateNewThreadInCurrentProject,
  resolveScopedNewThreadProjectRef,
  deleteSelectedThreadEntries,
  getFallbackThreadIdAfterDelete,
  pinOrderKeyBetween,
  resolveSidebarSweepKeys,
  resolveThreadStatusPill,
  resolveSidebarDropTarget,
  sidebarMarkerId,
  planSidebarGroupMove,
  planSidebarThreadDrop,
  applySidebarThreadDrop,
  resolveSidebarReorderableThreadKeys,
  sortPinnedThreadsForSidebar,
  shouldNavigateAfterThreadPark,
  type SidebarListItem,
  type SidebarListMarker,
  type SidebarSection,
  resolveSidebarDropVerb,
  groupSidebarThreadsByProject,
  withoutRemovedCheckout,
} from "./Sidebar.logic";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  activeThreadSortKey,
  sortActiveThreadsByOrderKey,
  sortPinnedThreadsByOrderKey,
} from "@t3tools/client-runtime/state/thread-sort";
import {
  adjacentGroupMembers,
  placePinnedGroups,
} from "@t3tools/client-runtime/state/thread-groups";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";

import { DEFAULT_INTERACTION_MODE, DEFAULT_RUNTIME_MODE, type Thread } from "../types";
import { makeThreadFixture, type ThreadFixtureOverrides } from "../test-fixtures";
import { prioritySectionMenu, PriorityTreeRows } from "./sidebar/PriorityTreeRows";
import { SidebarThreadRow } from "./sidebar/SidebarThreadRow";
import { DEFAULT_SIDEBAR_ROW_LAYOUT } from "./sidebar/sidebarRowLayout";
import {
  buildPriorityTree,
  emptyPriorityLayout,
  isPriorityThreadArrival,
  positionPriorityNode,
  priorityDropTarget,
  priorityLayoutSchema,
  priorityNodeHasActiveContent,
  prioritySectionSettledScopes,
  priorityThreadKey,
  priorityThreadNodes,
  priorityThreadsForMode,
  priorityTreeForMode,
  removePrioritySection,
  reopenPriorityAncestors,
  setPrioritySectionSettled,
  type PriorityViewMode,
} from "./sidebar/priorityLayout";
import { resolveSidebarRouteReveal } from "./sidebar/routeReveal";
import { Menu } from "./ui/menu";
import { PriorityFilterMenu, SidebarPriorityView } from "./sidebar/SidebarPriorityView";
import {
  emptyPriorityVisibility,
  filterPriorityTreeByVisibility,
  hidePriorityNode,
  priorityVisibilityRows,
} from "./sidebar/priorityVisibility";

const localEnvironmentId = EnvironmentId.make("environment-local");

describe("priority sidebar section numbering", () => {
  const treeFor = (layout: typeof emptyPriorityLayout) => buildPriorityTree(layout, [], new Map());

  function renderPriorityTree(
    tree: ReturnType<typeof buildPriorityTree>,
    mode: PriorityViewMode = "active",
    settledCount = 0,
    visibility = emptyPriorityVisibility,
    layout = emptyPriorityLayout,
  ) {
    const modeTree = priorityTreeForMode(tree, layout, mode);
    const visible = filterPriorityTreeByVisibility(modeTree, visibility);
    return renderToStaticMarkup(
      createElement(
        GTProvider,
        { locale: "en", translations: {} },
        createElement(PriorityTreeRows, {
          tree: visible,
          layoutTree: tree,
          mode,
          settledCount,
          collapsed: [],
          hasUnfilteredGroups: modeTree.groups.length > 0,
          onOnly() {},
          onHide() {},
          onReset() {},
          onToggle() {},
          onDrop() {},
          onAddThread() {},
          onAddProject() {},
          onSaveSection() {},
          onDeleteSection() {},
          onSetSectionCompleted() {},
          renderThread: (thread) => thread.title,
        }),
      ),
    );
  }

  function renderedNumbers(layout: typeof emptyPriorityLayout) {
    return Array.from(
      renderPriorityTree(treeFor(layout)).matchAll(
        /<span aria-hidden="true"[^>]*>([\d.]+)<\/span><span[^>]*>([^<]+)<\/span>/g,
      ),
      ([, number, title]) => [title, number],
    );
  }

  it("numbers the current section order in each group and renumbers reordered or promoted sections", () => {
    const group = "important_urgent";
    const layout = {
      ...emptyPriorityLayout,
      children: {
        [group]: ["a", "b"],
        a: ["a1", "a2"],
        b: ["b1"],
        important_not_urgent: ["c"],
      },
      sections: { a: "A", b: "B", a1: "First", a2: "Second", b1: "Third", c: "C" },
    };
    expect(renderedNumbers(layout)).toEqual([
      ["A", "1"],
      ["First", "1.1"],
      ["Second", "1.2"],
      ["B", "2"],
      ["Third", "2.1"],
      ["C", "1"],
    ]);

    const parentsReordered = positionPriorityNode(layout, treeFor(layout), "b", {
      parent: group,
      before: "a",
    });
    const childrenReordered = positionPriorityNode(
      parentsReordered,
      treeFor(parentsReordered),
      "a2",
      { parent: "a", before: "a1" },
    );
    expect(renderedNumbers(childrenReordered)).toEqual([
      ["B", "1"],
      ["Third", "1.1"],
      ["A", "2"],
      ["Second", "2.1"],
      ["First", "2.2"],
      ["C", "1"],
    ]);

    const { a: _removedSection, ...sections } = childrenReordered.sections;
    expect(
      renderedNumbers({
        ...childrenReordered,
        sections,
        children: { [group]: ["b", "a2", "a1"], b: ["b1"], important_not_urgent: ["c"] },
      }),
    ).toEqual([
      ["B", "1"],
      ["Third", "1.1"],
      ["Second", "2"],
      ["First", "3"],
      ["C", "1"],
    ]);
  });

  it("places section chevrons after the count and project chevrons before the icon", () => {
    const projectId = ProjectId.make("fixture-project");
    const tree = buildPriorityTree(
      {
        ...emptyPriorityLayout,
        children: { important_urgent: ["parent"], parent: ["child", "project"] },
        sections: { parent: "Parent section", child: "Child section" },
        projects: { project: projectId },
      },
      [],
      new Map([
        [
          projectId,
          {
            id: projectId,
            environmentId: localEnvironmentId,
            title: "Fixture project",
            workspaceRoot: "/project",
            defaultModelSelection: null,
            projectIcon: { kind: "emoji", emoji: "📁" },
            scripts: [],
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
        ],
      ]),
    );
    const markup = renderPriorityTree(tree);
    expect(markup).toMatch(
      /<section[^>]*aria-label="Fixture project"[^>]*><div[^>]*><h3[^>]*text-xs font-medium/,
    );
    const buttons = Array.from(
      markup.matchAll(/<button\b[^>]*aria-expanded="true"[^>]*>(.*?)<\/button>/g),
      ([, contents]) => contents,
    );
    expect(buttons.find((button) => button?.includes("Parent section"))).toMatch(
      /^<span[^>]*>1<\/span><span[^>]*>Parent section<\/span><span[^>]*>0\/0<\/span><svg[^>]*lucide-chevron-down.*<\/svg>$/,
    );
    expect(buttons.find((button) => button?.includes("Child section"))).toMatch(
      /^<span[^>]*>1\.1<\/span><span[^>]*>Child section<\/span><span[^>]*>0\/0<\/span><svg[^>]*lucide-chevron-down.*<\/svg>$/,
    );
    expect(buttons.find((button) => button?.includes("Fixture project"))).toMatch(
      /^<svg[^>]*lucide-chevron-down.*?<\/svg><span[^>]*><span[^>]*>📁<\/span><\/span><span[^>]*>Fixture project<\/span>$/,
    );
  });

  it("switches between active and completed threads without renumbering sections", () => {
    const active = makePriorityThread("active");
    const settled = makePriorityThread("settled");
    const layout = {
      ...emptyPriorityLayout,
      children: {
        important_urgent: ["a", "b"],
        a: [priorityThreadKey(active)],
        b: ["b1"],
        b1: [priorityThreadKey(settled)],
        important_not_urgent: ["c"],
      },
      sections: { a: "First topic", b: "Second topic", b1: "Research", c: "Other topic" },
    };
    const threads = [active, settled];
    const projects = new Map();
    const fullTree = buildPriorityTree(layout, threads, projects);
    const settledKeys = new Set([
      scopedThreadKey(scopeThreadRef(settled.environmentId, settled.id)),
    ]);
    const renderMode = (mode: PriorityViewMode) =>
      renderPriorityTree(
        buildPriorityTree(
          layout,
          priorityThreadsForMode(threads, settledKeys, mode),
          projects,
          fullTree.children,
        ),
        mode,
      );

    const activeMarkup = renderMode("active");
    expect(activeMarkup).toContain(">0/1</span>");
    expect(activeMarkup).toContain("active thread");
    expect(activeMarkup).not.toContain("settled thread");
    expect(activeMarkup).toContain("Add to priority list");

    const settledMarkup = renderMode("settled");
    expect(settledMarkup).toMatch(/>2<\/span><span[^>]*>Second topic<\/span><span[^>]*>1<\/span>/);
    expect(settledMarkup).toMatch(/>2\.1<\/span><span[^>]*>Research<\/span><span[^>]*>1<\/span>/);
    expect(settledMarkup).toContain("settled thread");
    expect(settledMarkup).not.toMatch(/First topic|Other topic|active thread|Add to priority list/);

    settledKeys.clear();
    expect(renderMode("settled")).toContain("No completed threads");
    expect(renderMode("active")).toContain("settled thread");
  });

  it("drops a leaf section into a top-level header, project or thread row", () => {
    const thread = makePriorityThread("target");
    const threadId = priorityThreadKey(thread);
    const projectId = thread.projectId;
    const tree = buildPriorityTree(
      {
        ...emptyPriorityLayout,
        children: {
          important_urgent: ["source", "parent", "branch"],
          parent: ["project"],
          project: [threadId],
          branch: ["child"],
        },
        sections: { source: "Source", parent: "Parent", branch: "Branch", child: "Child" },
        projects: { project: projectId },
      },
      [thread],
      new Map([
        [
          projectId,
          {
            id: projectId,
            environmentId: localEnvironmentId,
            title: "Fixture project",
            workspaceRoot: "/project",
            defaultModelSelection: null,
            projectIcon: null,
            scripts: [],
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
        ],
      ]),
    );
    const drop = (source: string, target: string, fraction: number) =>
      priorityDropTarget(tree, tree.nodes.get(source)!, tree.nodes.get(target)!, fraction);
    const intoParent = { parent: "parent", before: "project", line: "parent", edge: "into" };

    expect(drop("source", "parent", 0.2)).toEqual(intoParent);
    expect(drop("source", "project", 0.75)).toEqual(intoParent);
    expect(drop("source", threadId, 0.1)).toEqual(intoParent);
    expect(drop("source", "parent", 0.9)).toMatchObject({
      parent: "important_urgent",
      edge: "bottom",
    });
    expect(drop("source", "child", 0.5)).toBeNull();
    expect(drop("branch", "parent", 0.5)).toBeNull();
    expect(drop("branch", threadId, 0.5)).toBeNull();
  });

  it("appends a section to the full tree while preserving the completed tab's stored order", () => {
    const group = "important_urgent";
    const active = makePriorityThread("active");
    const older = makePriorityThread("older");
    const newer = makePriorityThread("newer");
    const activeId = priorityThreadKey(active);
    const olderId = priorityThreadKey(older);
    const newerId = priorityThreadKey(newer);
    const layout = {
      ...emptyPriorityLayout,
      children: { [group]: [olderId, activeId, newerId] },
    };
    const threads = [active, newer, older];
    const settledKeys = new Set(
      [newer, older].map((thread) =>
        scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      ),
    );
    const fullPriorityTree = buildPriorityTree(layout, threads, new Map());
    const newLayout = positionPriorityNode(
      { ...layout, sections: { section: "New" } },
      fullPriorityTree,
      "section",
      { parent: group, before: null },
    );
    const completed = buildPriorityTree(
      newLayout,
      priorityThreadsForMode(threads, settledKeys, "settled"),
      new Map(),
    );
    expect(newLayout.children[group]).toEqual([olderId, activeId, newerId, "section"]);
    expect(completed.children.get(group)).toEqual([olderId, newerId, "section"]);
  });

  it("distinguishes an empty priority filter from an empty completed shelf", () => {
    const tree = treeFor(emptyPriorityLayout);
    expect(renderPriorityTree(tree, "settled")).toContain("No completed threads");
    expect(renderPriorityTree(tree, "settled", 1)).not.toContain("No completed threads");
    expect(
      renderPriorityTree(
        tree,
        "settled",
        0,
        hidePriorityNode(tree, emptyPriorityVisibility, "important_urgent"),
      ),
    ).toContain("No completed threads");
  });

  const group = "important_urgent";
  const member = makePriorityThread("member");
  const memberId = priorityThreadKey(member);
  const sectionLayout = {
    ...emptyPriorityLayout,
    sections: {
      earlier: "Earlier",
      parent: "Parent section",
      child: "Child section",
      empty: "Empty section",
    },
    children: { [group]: ["earlier", "parent"], parent: ["child", "empty"], child: [memberId] },
  };
  const sectionTree = buildPriorityTree(sectionLayout, [member], new Map());

  it("omits the separator when the filter has no sections", () => {
    const menu = renderToStaticMarkup(
      createElement(
        GTProvider,
        { locale: "en", translations: {} },
        createElement(
          Menu,
          {},
          createElement(PriorityFilterMenu, {
            rows: [],
            onToggle() {},
            onOnly() {},
            onReset() {},
          }),
        ),
      ),
    );
    expect(menu).not.toContain('data-slot="menu-separator"');
    expect(menu).toContain("Show all sections");
    expect(menu).toContain('aria-disabled="true"');
  });

  it("renders the complete menu with original numbers and mixed ancestors while the list excludes the hidden subtree", () => {
    const state = hidePriorityNode(sectionTree, emptyPriorityVisibility, "child");
    const visibleTree = filterPriorityTreeByVisibility(sectionTree, state);
    const actions = { onToggle() {}, onOnly() {}, onReset() {} };
    const rows = priorityVisibilityRows(sectionTree, visibleTree);
    const menu = renderToStaticMarkup(
      createElement(
        GTProvider,
        { locale: "en", translations: {} },
        createElement(Menu, {}, createElement(PriorityFilterMenu, { ...actions, rows })),
      ),
    );
    expect(menu).toContain('data-slot="menu-separator"');
    expect(menu.match(/aria-checked="mixed"/g)).toHaveLength(2);
    expect(menu).toContain('aria-checked="false"');
    expect(menu).toContain('aria-checked="true"');
    expect(menu).toMatch(/2\.1<.*Child section.*2\.2<.*Empty section/);
    expect(menu.match(/>Only</g)).toHaveLength(rows.length);
    expect(menu).toContain("Show all sections");
    const view = renderToStaticMarkup(
      createElement(
        GTProvider,
        { locale: "en", translations: {} },
        createElement(SidebarPriorityView, {
          ...actions,
          tree: sectionTree,
          visibleTree,
          mode: "active",
          onModeChange() {},
          settledCount: 0,
        }),
      ),
    );
    expect(view).toContain("Hidden sections: 1");
    expect(view).toContain("Show all");
    expect(renderPriorityTree(sectionTree, "active", 0, state)).not.toContain("Child section");
  });

  it("keeps the window reset available when only direct threads are filtered", () => {
    const tree = buildPriorityTree(emptyPriorityLayout, [member], new Map());
    const visibleTree = filterPriorityTreeByVisibility(tree, {
      hiddenIds: [],
      hiddenDirectParents: [group],
    });
    const markup = renderToStaticMarkup(
      createElement(
        GTProvider,
        { locale: "en", translations: {} },
        createElement(SidebarPriorityView, {
          tree,
          visibleTree,
          mode: "active",
          settledCount: 0,
          onModeChange() {},
          onToggle() {},
          onOnly() {},
          onReset() {},
        }),
      ),
    );
    expect(markup).toContain("Window filter active");
    expect(markup).toContain("Show all");
    expect(markup).not.toContain("Hidden sections: 0");
  });

  it("offers a reset when all groups in either mode are hidden", () => {
    const state = {
      hiddenIds: sectionTree.groups.filter((id) => id !== "unset"),
      hiddenDirectParents: [],
    };
    for (const mode of ["active", "settled"] as const) {
      const markup = renderPriorityTree(sectionTree, mode, 1, state);
      expect(markup).toContain("All sections are hidden in this window");
      expect(markup).toContain("Show all sections");
      expect(markup).not.toContain("No completed threads");
    }
  });

  it("keeps section actions before visibility actions and excludes creation in Completed", () => {
    const menu = (id: string, settled: boolean) => {
      const node = sectionTree.nodes.get(id)!;
      if (node.kind !== "group" && node.kind !== "section") throw new Error(id);
      return prioritySectionMenu(node, settled, mSource);
    };
    expect(menu(group, true).map((item) => item.label)).toEqual([
      "Show only this priority",
      "Hide in this window",
    ]);
    expect(menu(group, false).map((item) => item.id)).toEqual(["create", "only", "hide"]);
    expect(menu("parent", false).map((item) => item.id)).toEqual([
      "toggle-completed",
      "rename",
      "remove",
      "create",
      "only",
      "hide",
    ]);
    expect(menu("child", false).at(-2)).toMatchObject({
      label: "Show only this section",
      separatorBefore: true,
    });
    expect(menu("parent", true).map((item) => item.id)).toEqual([
      "toggle-completed",
      "rename",
      "remove",
      "only",
      "hide",
    ]);
  });

  it("decodes old saved layouts without dropping section names or positions", () => {
    expect(Schema.decodeSync(priorityLayoutSchema)(sectionLayout)).toEqual(sectionLayout);
  });

  it("moves an entire section and its empty subsection into Completed with their original numbers", () => {
    const completed = setPrioritySectionSettled(sectionLayout, sectionTree, "parent", true);
    expect(completed.settledSections).toEqual(["parent", "child", "empty"]);
    expect(priorityThreadNodes(sectionTree, "parent", [])).toEqual([member]);
    const active = priorityTreeForMode(sectionTree, completed, "active");
    expect(active.children.get(group)).toEqual(["earlier"]);
    expect(priorityThreadNodes(active, group, [])).toEqual([]);

    const markup = renderPriorityTree(
      treeFor(sectionLayout),
      "settled",
      0,
      emptyPriorityVisibility,
      completed,
    );
    expect(markup).toMatch(/>2<\/span><span[^>]*>Parent section<\/span>/);
    expect(markup).toMatch(/>2\.2<\/span><span[^>]*>Empty section<\/span><span[^>]*>0<\/span>/);
    expect(markup).toContain('aria-label="Move section to in progress"');
    expect(markup).not.toMatch(/Earlier|No completed threads/);
  });

  it("uses 13px at all three heading levels and keeps their weights and active shortcut", () => {
    const markup = renderPriorityTree(sectionTree);
    expect(markup).toMatch(
      /<h3[^>]*data-sidebar-priority-heading="important_urgent"[^>]*text-\[13px\] leading-4 font-semibold/,
    );
    expect(markup).toMatch(/<h3[^>]*text-\[13px\] leading-4 font-semibold -me-0\.5/);
    expect(markup).toMatch(/<h3[^>]*text-\[13px\] leading-4 font-medium/);
    expect(markup).toContain('aria-label="Mark section as completed"');
  });

  it("adds space before the children of nonempty priority groups only", () => {
    const markup = renderPriorityTree(sectionTree);
    const containers = Array.from(
      markup.matchAll(
        /<div data-priority-row="([^"]+)"[^>]*><h3\b.*?<\/h3><\/div><div class="([^"]*)">/g,
      ),
      ([, id, classes]) => ({ id, classes: classes!.split(" ") }),
    );
    expect(containers.map(({ id }) => id)).toEqual(
      expect.arrayContaining(["important_not_urgent", "parent"]),
    );
    expect(
      containers.filter(({ classes }) => classes.includes("mt-1")).map(({ id }) => id),
    ).toEqual([group]);
  });

  const unreadCompletion = {
    latestRun: makeLatestRun(),
    lastVisitedAt: "2026-03-09T10:01:00.000Z",
  };
  const running = {
    status: "running",
    activeRunId: null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: "Codex",
    lastError: null,
    updatedAt: "2026-03-09T10:00:00.000Z",
  } as const;

  it.each([
    ["working with an unread completion", { ...unreadCompletion, runtime: running }, 0],
    [
      "waiting on work with an unread completion",
      { ...unreadCompletion, runtime: running, blockedOnThreadWait: true },
      0,
    ],
    [
      "preparing with an unread completion",
      { ...unreadCompletion, runtime: { ...running, status: "preparing" } },
      0,
    ],
    ["ready with an unread completion", unreadCompletion, 1],
    ["ready without an unread completion", {}, 0],
    ["awaiting approval", { hasPendingApprovals: true, runtime: running }, 1],
    ["awaiting input", { hasPendingUserInput: true }, 1],
    ["awaiting a reply to a guest", { pendingGuestMessageCount: 1 }, 1],
  ] as const)("counts a section member %s", (_label, patch, count) => {
    const tree = buildPriorityTree(sectionLayout, [{ ...member, ...patch }], new Map());
    const markup = renderPriorityTree(tree);
    expect(markup).toMatch(new RegExp(`<span class="ms-1\\.5 me-2\\.5 [^>]*>${count}/1</span>`));
  });

  it("marks a child independently and reveals its parent when that child is reopened", () => {
    const childOnly = setPrioritySectionSettled(sectionLayout, sectionTree, "child", true);
    expect(childOnly.settledSections).toEqual(["child"]);
    expect(priorityTreeForMode(sectionTree, childOnly, "active").children.get("parent")).toEqual([
      "empty",
    ]);
    expect(priorityTreeForMode(sectionTree, childOnly, "settled").children.get("parent")).toEqual([
      "child",
    ]);

    const completed = setPrioritySectionSettled(sectionLayout, sectionTree, "parent", true);
    const reopenedChild = setPrioritySectionSettled(completed, sectionTree, "child", false);
    expect(reopenedChild.settledSections).toEqual(["empty"]);
    const active = priorityTreeForMode(sectionTree, reopenedChild, "active");
    expect(priorityThreadNodes(active, "parent", [])).toEqual([member]);
    expect(
      setPrioritySectionSettled(completed, sectionTree, "parent", false).settledSections,
    ).toEqual([]);
  });

  it("keeps a section with a hidden completed child at the top level during drag and drop", () => {
    const completed = setPrioritySectionSettled(sectionLayout, sectionTree, "child", true);
    const bothChildrenHidden = setPrioritySectionSettled(completed, sectionTree, "empty", true);
    const active = priorityTreeForMode(sectionTree, bothChildrenHidden, "active");
    expect(active.children.get("parent")).toEqual([]);
    expect(
      priorityDropTarget(
        sectionTree,
        active.nodes.get("parent")!,
        active.nodes.get("earlier")!,
        0.5,
      ),
    ).toBeNull();
  });

  it("reopens a completed child and its parent after unsetting or placing an active thread", () => {
    const completed = setPrioritySectionSettled(sectionLayout, sectionTree, "parent", true);
    expect(reopenPriorityAncestors(completed, sectionTree, memberId).settledSections).toEqual([
      "empty",
    ]);
    for (const id of [memberId, priorityThreadKey(makePriorityThread("new"))]) {
      const placed = positionPriorityNode(
        completed,
        sectionTree,
        id,
        { parent: "empty", before: null },
        { opensDestination: true },
      );
      expect(placed.settledSections).toEqual(["child"]);
      expect(placed.children.empty).toContain(id);
    }
    expect(
      positionPriorityNode(
        { ...completed, sections: { ...completed.sections, newChild: "New subsection" } },
        sectionTree,
        "newChild",
        { parent: "parent", before: null },
        { opensDestination: true },
      ).settledSections,
    ).toEqual(["child", "empty"]);
  });

  it.each(["section", "project"] as const)(
    "reopens the destination when a %s dragged from Completed has hidden active members",
    (kind) => {
      const active = makePriorityThread("hidden-active");
      const settled = {
        ...makePriorityThread("visible-settled"),
        settledOverride: "settled" as const,
      };
      const activeId = priorityThreadKey(active);
      const settledId = priorityThreadKey(settled);
      const layout = {
        ...sectionLayout,
        sections: {
          ...sectionLayout.sections,
          ...(kind === "section" ? { source: "Source" } : {}),
        },
        projects: kind === "project" ? { source: member.projectId } : {},
        children: {
          ...sectionLayout.children,
          [group]: ["earlier", "parent", "source"],
          source: [activeId, settledId],
        },
        settledSections: ["parent", "child", "empty"],
      };
      const projects = new Map([
        [
          member.projectId,
          {
            id: member.projectId,
            environmentId: localEnvironmentId,
            title: "Fixture project",
            workspaceRoot: "/project",
            defaultModelSelection: null,
            projectIcon: null,
            scripts: [],
            createdAt: member.createdAt,
            updatedAt: member.updatedAt,
          },
        ],
      ]);
      const tree = buildPriorityTree(layout, [active, settled], projects);
      const completed = priorityTreeForMode(
        buildPriorityTree(layout, [settled], projects, tree.children),
        layout,
        "settled",
      );
      const source = completed.nodes.get("source")!;
      expect(source.kind).toBe(kind);
      expect(priorityThreadNodes(completed, source.id, [])).toEqual([settled]);
      const destination = completed.nodes.get(kind === "section" ? "parent" : "empty")!;
      const target = priorityDropTarget(tree, source, destination, 0.5)!;
      const moved = positionPriorityNode(layout, tree, source.id, target, {
        opensDestination: priorityNodeHasActiveContent(layout, tree, source.id),
      });
      expect(moved.settledSections).toEqual(kind === "section" ? ["child", "empty"] : ["child"]);
      const activeTree = priorityTreeForMode(
        buildPriorityTree(moved, [active], projects),
        moved,
        "active",
      );
      expect(priorityThreadNodes(activeTree, destination.id, [])).toEqual([active]);
      expect(priorityNodeHasActiveContent(layout, tree, "empty")).toBe(false);
    },
  );

  it("treats an unfinished empty subsection as active content", () => {
    const layout = { ...sectionLayout, settledSections: ["parent", "child"] };
    expect(priorityNodeHasActiveContent(layout, sectionTree, "parent")).toBe(true);
  });

  it.each([
    ["new thread", undefined, member, true],
    ["unsettled thread", { ...member, settledOverride: "settled" }, member, true],
    ["unarchived thread", { ...member, archivedAt: member.createdAt }, member, true],
    ["new priority", { ...member, source: { ...member.source, tags: [] } }, member, true],
    ["unchanged priority", member, member, false],
    ["still archived", undefined, { ...member, archivedAt: member.createdAt }, false],
    ["still settled", undefined, { ...member, settledOverride: "settled" }, false],
  ] as const)(
    "recognizes %s when deciding whether to reopen its section",
    (_label, before, after, expected) => {
      const completed = setPrioritySectionSettled(sectionLayout, sectionTree, "parent", true);
      const layout = isPriorityThreadArrival(before, after)
        ? reopenPriorityAncestors(completed, sectionTree, memberId)
        : completed;
      expect(layout.settledSections).toEqual(expected ? ["empty"] : ["parent", "child", "empty"]);
    },
  );

  it("removes only the deleted section's completion record and preserves promoted children", () => {
    const completed = setPrioritySectionSettled(sectionLayout, sectionTree, "parent", true);
    const node = sectionTree.nodes.get("parent")!;
    if (node.kind !== "section") throw new Error("Expected a section");
    const removed = removePrioritySection(completed, sectionTree, node);
    expect(removed.settledSections).toEqual(["child", "empty"]);
    expect(removed.children[group]).toEqual(["earlier", "child", "empty"]);
  });

  it("includes older settled threads below the shell cut when resolving undo scope", () => {
    expect(prioritySectionSettledScopes(sectionLayout, sectionTree, "parent")).toEqual([
      { environmentId: localEnvironmentId, projectIds: [member.projectId] },
    ]);
    expect(prioritySectionSettledScopes(sectionLayout, treeFor(sectionLayout), "parent")).toEqual([
      { environmentId: localEnvironmentId, projectIds: null },
    ]);
  });

  it.each([
    {
      label: "reorders a subsection relative to its sibling",
      source: "child",
      target: "sibling",
      fraction: 0.9,
      expected: { parent: "parent", before: null, line: "sibling", edge: "bottom" },
    },
    {
      label: "rejects dropping a section on a thread inside itself",
      source: "leaf",
      target: "ownThread",
      fraction: 0.5,
      expected: null,
    },
    {
      label: "rejects placing a section with children beside another subsection",
      source: "branch",
      target: "sibling",
      fraction: 0.1,
      expected: null,
    },
    {
      label: "promotes a subsection into the destination group",
      source: "child",
      target: "important_not_urgent",
      fraction: 0.5,
      expected: {
        parent: "important_not_urgent",
        before: "destination",
        line: "important_not_urgent",
        edge: "into",
      },
    },
  ])("$label", ({ source, target, fraction, expected }) => {
    const thread = makePriorityThread("own");
    const threadId = priorityThreadKey(thread);
    const tree = buildPriorityTree(
      {
        ...emptyPriorityLayout,
        children: {
          important_urgent: ["branch", "leaf", "parent"],
          important_not_urgent: ["destination"],
          branch: ["branchChild"],
          leaf: [threadId],
          parent: ["child", "sibling"],
        },
        sections: {
          branch: "Branch",
          branchChild: "Branch child",
          leaf: "Leaf",
          parent: "Parent",
          child: "Child",
          sibling: "Sibling",
          destination: "Destination",
        },
      },
      [thread],
      new Map(),
    );
    expect(
      priorityDropTarget(
        tree,
        tree.nodes.get(source)!,
        tree.nodes.get(target === "ownThread" ? threadId : target)!,
        fraction,
      ),
    ).toEqual(expected);
  });
});

function makePriorityThread(id: string) {
  return presentThreadShell(localEnvironmentId, {
    ...makeThreadFixture({ id: ThreadId.make(id), title: `${id} thread` }).source,
    tags: ["priority:important_urgent"],
  });
}

describe("sidebar thread row sizing", () => {
  function renderRow(
    variant: ComponentProps<typeof SidebarThreadRow>["variant"],
    inPriorityGroup: boolean,
    isRenaming = false,
  ) {
    const thread = makePriorityThread("sample");
    const noop = () => {};
    const props = {
      thread,
      inPriorityGroup,
      variant,
      layout: DEFAULT_SIDEBAR_ROW_LAYOUT,
      variantAction: "settle",
      settlementSupported: false,
      snoozeSupported: false,
      pinningSupported: false,
      multiplePullRequestsSupported: false,
      isPinned: false,
      dropVerb: null,
      dragOverPinned: false,
      sweepAction: null,
      snoozedUntil: null,
      projectIconFallbacks: undefined,
      wokeAt: null,
      isActive: false,
      isRouteThread: false,
      readOpensPullRequestsInRightPanel: () => false,
      jumpLabel: null,
      environmentLabel: null,
      environmentMachine: "laptop",
      project: null,
      projectDisplayName: null,
      providerEntryByInstanceId: new Map(),
      timestampFormat: "locale",
      onThreadClick: noop,
      onThreadActivate: noop,
      onStartRename: noop,
      onRenameTitleChange: noop,
      onCommitRename: noop,
      onCancelRename: noop,
      renamingTitle: thread.title,
      onContextMenu: noop,
      onSettle: noop,
      onActionSweepStart: noop,
      onUnsettle: noop,
      onSnooze: noop,
      onUnsnooze: noop,
      onUnpin: noop,
      onAcknowledgeWoke: noop,
      preview: true,
    } satisfies Omit<ComponentProps<typeof SidebarThreadRow>, "isRenaming">;
    return renderToStaticMarkup(
      createElement(
        GTProvider,
        { locale: "en", translations: {} },
        createElement(SidebarThreadRow, { ...props, isRenaming }),
      ),
    );
  }

  it.each([
    { inPriorityGroup: true, fontSize: "text-[13px]" },
    { inPriorityGroup: false, fontSize: "text-sm" },
  ])("uses $fontSize for the title and rename input", ({ inPriorityGroup, fontSize }) => {
    const titleClasses = renderRow("card", inPriorityGroup).match(
      /<span class="([^"]*)"[^>]*>sample thread<\/span>/,
    )?.[1];
    const renameClasses = renderRow("card", inPriorityGroup, true).match(
      /<input[^>]*aria-label="Thread title"[^>]*class="([^"]*)"/,
    )?.[1];
    const titleSizeClasses = ["text-[13px]", "text-sm"];
    for (const classes of [titleClasses, renameClasses]) {
      expect(
        classes?.split(" ").filter((className) => titleSizeClasses.includes(className)),
      ).toEqual([fontSize]);
    }
  });

  it.each([
    { variant: "folder", inPriorityGroup: true, height: "h-7" },
    { variant: "folder", inPriorityGroup: false, height: "h-9" },
    { variant: "slim", inPriorityGroup: true, height: "h-7" },
    { variant: "slim", inPriorityGroup: false, height: "h-9" },
  ] as const)("uses $height for $variant rows (priority: $inPriorityGroup)", (testCase) => {
    const { variant, inPriorityGroup, height } = testCase;
    const row = renderRow(variant, inPriorityGroup).match(
      new RegExp(`<div\\b[^>]*data-testid="sidebar-row-${variant}"[^>]*>`),
    )?.[0];
    const classes = row?.match(/\bclass="([^"]*)"/)?.[1]?.split(" ");
    expect(classes?.filter((className) => className === "h-7" || className === "h-9")).toEqual([
      height,
    ]);
  });
});

describe("deleteSelectedThreadEntries", () => {
  const entries = [{ threadKey: "one" }, { threadKey: "two" }, { threadKey: "three" }] as const;
  const success = AsyncResult.success(undefined);

  it("waits for each delete and excludes only earlier successes from worktree checks", async () => {
    let resolveDelete!: (result: typeof success) => void;
    const pendingDelete = new Promise<typeof success>((resolve) => {
      resolveDelete = resolve;
    });
    const worktreeChecks: { threadKey: string; deletedThreadKeys: string[] }[] = [];
    const deletion = deleteSelectedThreadEntries({
      entries,
      delete: async ({ threadKey }, deletedThreadKeys) => {
        worktreeChecks.push({ threadKey, deletedThreadKeys: [...deletedThreadKeys] });
        return threadKey === "one" ? pendingDelete : success;
      },
    });

    expect(worktreeChecks).toEqual([{ threadKey: "one", deletedThreadKeys: [] }]);
    resolveDelete(success);
    const outcome = await deletion;

    expect(worktreeChecks).toEqual([
      { threadKey: "one", deletedThreadKeys: [] },
      { threadKey: "two", deletedThreadKeys: ["one"] },
      { threadKey: "three", deletedThreadKeys: ["one", "two"] },
    ]);
    expect(outcome).toEqual({
      deletedThreadKeys: new Set(["one", "two", "three"]),
      firstFailure: null,
    });
  });
});

function makeLatestRun(overrides?: {
  completedAt?: string | null;
  startedAt?: string | null;
}): NonNullable<Thread["latestRun"]> {
  return {
    runId: "turn-1" as never,
    status: "completed",
    assistantMessageId: null,
    requestedAt: "2026-03-09T10:00:00.000Z",
    startedAt:
      overrides?.startedAt !== undefined ? overrides.startedAt : "2026-03-09T10:00:00.000Z",
    completedAt:
      overrides?.completedAt !== undefined ? overrides.completedAt : "2026-03-09T10:05:00.000Z",
  };
}

describe("withoutRemovedCheckout", () => {
  const worktree = { branch: "t3/task", worktreePath: "/worktrees/task" };
  const removed = { branch: null, worktreePath: null };

  it.each([
    { why: "a live checkout", thread: worktree, isRepo: true, project: null, to: worktree },
    { why: "a removed worktree", thread: worktree, isRepo: false, project: null, to: removed },
  ])("$why", ({ thread, isRepo, project, to }) => {
    expect(withoutRemovedCheckout(thread, { isRepo }, project)).toEqual(to);
  });
});

describe("resolveThreadStatusPill", () => {
  const baseThread = {
    hasActionableProposedPlan: false,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    interactionMode: "plan" as const,
    latestRun: null,
    lastVisitedAt: undefined,
    runtime: {
      status: "running" as const,
      providerName: "Codex",
      providerInstanceId: ProviderInstanceId.make("codex"),
      activeRunId: "turn-1" as never,
      lastError: null,
      updatedAt: "2026-03-09T10:00:00.000Z",
    },
  };

  it.each([
    ["connecting", "connecting", "Connecting"],
    ["reconnecting", "reconnecting", "Reconnecting"],
    ["offline", "offline", "Offline"],
    ["connected", "working", "Working"],
  ] as const)(
    "presents cached running work with connection phase %s",
    (connectionPhase, status, label) => {
      const thread = { ...baseThread, connectionPhase };
      expect(resolveThreadListStatus(thread)).toBe(status);
      expect(resolveThreadStatusPill({ thread })).toMatchObject({
        label,
        pulse: status === "working",
      });
      expect(thread.runtime.status).toBe("running");
    },
  );

  it("keeps cached requests and terminal outcomes when the connection is lost", () => {
    const thread = { ...baseThread, connectionPhase: "reconnecting" as const };
    expect(
      resolveThreadStatusPill({ thread: { ...thread, hasPendingApprovals: true } })?.label,
    ).toBe("Pending Approval");
    expect(
      resolveThreadStatusPill({ thread: { ...thread, hasPendingUserInput: true } })?.label,
    ).toBe("Awaiting Input");
    for (const status of ["failed", "completed", "cancelled", "interrupted", "idle"] as const) {
      const online = {
        ...baseThread,
        runtime: { ...baseThread.runtime, status, activeRunId: null },
      };
      const disconnected = { ...online, connectionPhase: "reconnecting" as const };
      expect(resolveThreadListStatus(disconnected)).toBe(resolveThreadListStatus(online));
      expect(resolveThreadStatusPill({ thread: disconnected })).toEqual(
        resolveThreadStatusPill({ thread: online }),
      );
    }
  });

  it("shows plan ready when a settled plan turn has a proposed plan ready for follow-up", () => {
    expect(
      resolveThreadStatusPill({
        thread: {
          ...baseThread,
          hasActionableProposedPlan: true,
          latestRun: makeLatestRun(),
          runtime: {
            ...baseThread.runtime,
            status: "completed",
            activeRunId: null,
          },
        },
      }),
    ).toMatchObject({ label: "Plan Ready", pulse: false });
  });

  it("shows completed when there is an unseen completion and no active blocker", () => {
    expect(
      resolveThreadStatusPill({
        thread: {
          ...baseThread,
          interactionMode: "default",
          latestRun: makeLatestRun(),
          lastVisitedAt: "2026-03-09T10:04:00.000Z",
          runtime: {
            ...baseThread.runtime,
            status: "completed",
            activeRunId: null,
          },
        },
      }),
    ).toMatchObject({ label: "Completed", pulse: false });
  });

  it("shows failed, not completed, when the unseen run failed", () => {
    const failed = {
      ...baseThread,
      interactionMode: "default" as const,
      latestRun: { ...makeLatestRun(), status: "failed" as const },
      lastVisitedAt: "2026-03-09T10:04:00.000Z",
      runtime: {
        ...baseThread.runtime,
        status: "failed" as const,
        activeRunId: null,
        lastError: "Provider turn failed.",
      },
    };
    expect(resolveThreadStatusPill({ thread: failed })).toMatchObject({
      label: "Failed",
      pulse: false,
    });
    // The failure sends the thread to the inbox, so its pill must not say it is still waiting.
    const watching = {
      ...failed,
      pendingBackgroundTasks: [
        {
          taskId: "pr-watch",
          description: "Watching pull request #7",
          kind: "monitor" as const,
          awaited: true as const,
        },
      ],
    };
    expect(isSidebarThreadWorking(watching)).toBe(false);
    expect(resolveThreadStatusPill({ thread: watching })).toMatchObject({ label: "Failed" });
    // A run blocked on another thread is still waiting, as its sidebar row says.
    const blocked = {
      ...watching,
      runtime: { ...failed.runtime, status: "running" as const },
      blockedOnThreadWait: true,
    };
    expect(resolveThreadListStatus(blocked)).toBe("waiting");
    expect(resolveThreadStatusPill({ thread: blocked })).toMatchObject({ label: "Waiting" });
  });
});

function makeThread(overrides: ThreadFixtureOverrides = {}): Thread {
  return makeThreadFixture({
    id: ThreadId.make("thread-1"),
    environmentId: localEnvironmentId,
    projectId: ProjectId.make("project-1"),
    title: "Thread",
    modelSelection: {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.4",
      ...overrides?.modelSelection,
    },
    runtimeMode: DEFAULT_RUNTIME_MODE,
    interactionMode: DEFAULT_INTERACTION_MODE,
    runtime: null,
    messages: [],
    proposedPlans: [],
    createdAt: "2026-03-09T10:00:00.000Z",
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
    updatedAt: "2026-03-09T10:00:00.000Z",
    latestRun: null,
    branch: null,
    worktreePath: null,
    ...overrides,
  });
}

describe("getFallbackThreadIdAfterDelete", () => {
  it("skips other threads being deleted in the same action", () => {
    const fallbackThreadId = getFallbackThreadIdAfterDelete({
      threads: [
        makeThread({
          id: ThreadId.make("thread-active"),
          projectId: ProjectId.make("project-1"),
          createdAt: "2026-03-09T10:05:00.000Z",
          messages: [],
        }),
        makeThread({
          id: ThreadId.make("thread-newest"),
          projectId: ProjectId.make("project-1"),
          createdAt: "2026-03-09T10:10:00.000Z",
          messages: [],
        }),
        makeThread({
          id: ThreadId.make("thread-next"),
          projectId: ProjectId.make("project-1"),
          createdAt: "2026-03-09T10:07:00.000Z",
          messages: [],
        }),
      ],
      deletedThreadId: ThreadId.make("thread-active"),
      deletedThreadIds: new Set([ThreadId.make("thread-active"), ThreadId.make("thread-newest")]),
      sortOrder: "created_at",
      now: "2026-03-09T10:10:00.000Z",
      delegatedUnderParent: new Set(),
    });

    expect(fallbackThreadId).toBe(ThreadId.make("thread-next"));
  });

  it.each([
    ["settled", { settledOverride: "settled", settledAt: "2026-03-09T10:06:00.000Z" }],
    [
      "subagent",
      {
        lineage: {
          rootThreadId: ThreadId.make("thread-visible"),
          parentThreadId: ThreadId.make("thread-visible"),
          relationshipToParent: "subagent",
        },
      },
    ],
  ] as const)("skips a %s thread the sidebar does not list", (_state, parked) => {
    const fallbackThreadId = getFallbackThreadIdAfterDelete({
      threads: [
        makeThread({
          id: ThreadId.make("thread-visible"),
          createdAt: "2026-03-09T10:01:00.000Z",
          updatedAt: "2026-03-09T10:01:00.000Z",
        }),
        makeThread({
          id: ThreadId.make("thread-parked"),
          createdAt: "2026-03-09T10:02:00.000Z",
          updatedAt: "2026-03-09T10:06:00.000Z",
          ...parked,
        }),
        makeThread({
          id: ThreadId.make("thread-active"),
          createdAt: "2026-03-09T10:03:00.000Z",
          updatedAt: "2026-03-09T10:03:00.000Z",
        }),
      ],
      deletedThreadId: ThreadId.make("thread-active"),
      sortOrder: "created_at",
      now: "2026-03-09T10:10:00.000Z",
      delegatedUnderParent: new Set([
        threadKey({
          environmentId: localEnvironmentId,
          threadId: ThreadId.make("thread-delegated"),
        }),
      ]),
    });

    expect(fallbackThreadId).toBe(ThreadId.make("thread-visible"));
  });
});

describe("pinOrderKeyBetween", () => {
  it("stays strictly ordered under repeated top insertion", () => {
    let head: string | null = null;
    const keys: string[] = [];
    for (let i = 0; i < 100; i += 1) {
      const key: string = pinOrderKeyBetween(null, head)!;
      expect(key).not.toBeNull();
      if (head !== null) expect(key < head).toBe(true);
      keys.push(key);
      head = key;
    }
    expect(new Set(keys).size).toBe(100);
  });

  it("stays strictly ordered under repeated middle insertion", () => {
    let low = pinOrderKeyBetween(null, null)!;
    let high = pinOrderKeyBetween(low, null)!;
    for (let i = 0; i < 100; i += 1) {
      const key: string = pinOrderKeyBetween(low, high)!;
      expect(low < key && key < high).toBe(true);
      if (i % 2 === 0) low = key;
      else high = key;
    }
  });
});

describe("sortPinnedThreadsForSidebar", () => {
  const pinnable = (input: { id: string; createdAt: string; pinOrderKey?: string | null }) => ({
    id: input.id,
    createdAt: input.createdAt,
    pinOrderKey: input.pinOrderKey ?? null,
  });

  it("sorts keyed threads by key ahead of keyless threads in creation order", () => {
    const sorted = sortPinnedThreadsForSidebar([
      pinnable({ id: "keyless-old", createdAt: "2026-03-09T08:00:00.000Z" }),
      pinnable({ id: "second", createdAt: "2026-03-09T09:00:00.000Z", pinOrderKey: "t" }),
      pinnable({ id: "keyless-new", createdAt: "2026-03-09T12:00:00.000Z" }),
      pinnable({ id: "first", createdAt: "2026-03-09T07:00:00.000Z", pinOrderKey: "g" }),
    ]);

    expect(sorted.map((thread) => thread.id)).toEqual([
      "first",
      "second",
      "keyless-new",
      "keyless-old",
    ]);
  });
});

describe("resolveSidebarSweepKeys", () => {
  const ordered = ["a", "b", "c", "d", "blocked"];
  const canSettle = (key: string) => key !== "blocked";

  it("leaves out rows that cannot settle and rows that left the list", () => {
    expect(resolveSidebarSweepKeys(ordered, "c", "blocked", canSettle)).toEqual(["c", "d"]);
    expect(resolveSidebarSweepKeys(ordered, "gone", "a", canSettle)).toEqual([]);
  });
});

describe("navigation after parking a thread", () => {
  it.each([
    ["settle", "settled", null, "thread", true],
    ["settle", "settled", null, "other-thread", false],
    ["snooze", null, "2099-01-01T00:00:00.000Z", "thread", true],
  ] as const)(
    "%s with state %s / %s on %s navigates: %s",
    (
      action,
      settledOverride,
      snoozedUntil,
      currentThreadKey,
      expected,
      hasPendingApprovals: boolean = false,
    ) => {
      expect(
        shouldNavigateAfterThreadPark({
          threadKey: "thread",
          currentThreadKey,
          action,
          now: "2026-09-12T10:00:00.000Z",
          thread: {
            settledOverride,
            snoozedUntil,
            snoozedAt: null,
            session: null,
            latestTurn: null,
            hasPendingApprovals,
            hasPendingUserInput: false,
          },
        }),
      ).toBe(expected);
    },
  );
});

describe("unseen completion with background work", () => {
  it.each([
    {
      roster: "dev server",
      task: { kind: "command" },
      status: "ready",
      receded: false,
      pill: "Completed",
    },
    {
      roster: "awaited command",
      task: { kind: "command", awaited: true },
      status: "waiting",
      receded: true,
      pill: "Waiting",
    },
  ] as const)("presents a completed thread with a $roster roster", (expected) => {
    const thread = presentThreadShell(localEnvironmentId, {
      ...makeThreadFixture().source,
      latestRunId: RunId.make("run-background-completion"),
      status: "completed",
      latestRunCompletedAt: DateTime.makeUnsafe("2026-06-20T01:00:00.000Z"),
      lastVisitedAt: DateTime.makeUnsafe("2026-06-20T00:59:00.000Z"),
      pendingBackgroundTasks: [{ taskId: "background-work", ...expected.task }],
    });
    const status = resolveThreadListStatus(thread);
    const isUnread = hasUnseenCompletion(thread);

    expect(isUnread).toBe(true);
    expect(status).toBe(expected.status);
    expect(
      shouldRecedeThreadListRow({
        status,
        isUnread,
        isWoke: false,
        isActive: false,
        isSelected: false,
      }),
    ).toBe(expected.receded);
    expect(isSidebarThreadWorking(thread)).toBe(expected.receded);
    expect(resolveThreadStatusPill({ thread })).toMatchObject({ label: expected.pill });
  });
});

describe("Working shelf (beta)", () => {
  const runtime = {
    status: "running" as const,
    activeRunId: null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: "Codex",
    lastError: null,
    updatedAt: "2026-03-09T10:00:00.000Z",
  };
  const backgroundTask = {
    taskId: "bg-1",
    description: "Watch build",
    kind: "monitor" as const,
    awaited: true as const,
  };
  const idle = {
    hasActionableProposedPlan: false,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    interactionMode: "default" as const,
    latestRun: makeLatestRun(),
    runtime: null,
  };
  const waiting = {
    ...idle,
    runtime: { ...runtime, status: "idle" as const },
    pendingBackgroundTasks: [backgroundTask],
  };

  it("folds away running threads and threads waiting on background work only", () => {
    expect(isSidebarThreadWorking({ ...idle, runtime })).toBe(true);
    expect(isSidebarThreadWorking(waiting)).toBe(true);
    expect(isSidebarThreadWorking(idle)).toBe(false);
    expect(isSidebarThreadWorking({ ...idle, runtime, hasPendingApprovals: true })).toBe(false);
    expect(isSidebarThreadWorking({ ...idle, runtime, hasPendingUserInput: true })).toBe(false);
    expect(
      isSidebarThreadWorking({
        ...waiting,
        runtime: { ...runtime, status: "failed" as const, lastError: "boom" },
      }),
    ).toBe(false);
  });

  describe("sortInboxThreadsByReturn", () => {
    const thread = (
      id: string,
      input: { createdAt: string; completedAt?: string | null; unsettledAt?: string },
    ) => ({
      id: ThreadId.make(id),
      environmentId: localEnvironmentId,
      createdAt: input.createdAt,
      unsettledAt: input.unsettledAt ?? null,
      latestRun:
        input.completedAt === undefined
          ? null
          : { ...makeLatestRun({ completedAt: input.completedAt }), requestedAt: input.createdAt },
    });

    it("puts the thread that finished last on top, whatever its age", () => {
      const sorted = sortInboxThreadsByReturn([
        thread("new", { createdAt: "2026-03-09T11:00:00.000Z" }),
        thread("old-finished-now", {
          createdAt: "2026-03-01T09:00:00.000Z",
          completedAt: "2026-03-09T12:00:00.000Z",
        }),
        thread("reopened", {
          createdAt: "2026-03-02T09:00:00.000Z",
          unsettledAt: "2026-03-09T11:30:00.000Z",
        }),
      ]);
      expect(sorted.map((entry) => entry.id)).toEqual(["old-finished-now", "reopened", "new"]);
    });
  });

  describe("dragging", () => {
    const marker = (name: SidebarListMarker): SidebarListItem => ({ kind: "marker", marker: name });
    const row = (key: string, section: SidebarSection): SidebarListItem => ({
      kind: "thread",
      key,
      section,
    });
    const items: readonly SidebarListItem[] = [
      marker("pinned-header"),
      row("p1", "pinned"),
      marker("pinned-divider"),
      row("a1", "active"),
      row("a2", "active"),
      marker("working-header"),
      row("w1", "working"),
      marker("settled-header"),
      row("s1", "settled"),
    ];

    it("never drops into the Working shelf, and keeps it out of the inbox order", () => {
      expect(resolveSidebarDropTarget(items, "a1", "w1")).toBeNull();
      expect(resolveSidebarDropTarget(items, "p1", "a2")).toMatchObject({
        section: "active",
        pinnedOrder: [],
        activeOrder: ["a1", "a2", "p1"],
      });
      expect(resolveSidebarDropVerb("active", "working")).toBeNull();
    });

    describe("thread groups", () => {
      const member = (key: string, group: string, hidden = false): SidebarListItem => ({
        kind: "thread",
        key,
        section: "active",
        group,
        ...(hidden ? { hidden: true } : {}),
      });
      const heading = (group: string, collapsed = false): SidebarListItem => ({
        kind: "group",
        key: `heading:${group}`,
        section: "active",
        group,
        ...(collapsed ? { collapsed: true } : {}),
      });
      // G is open. H is collapsed, so its member draws no row.
      const grouped: readonly SidebarListItem[] = [
        marker("pinned-header"),
        marker("pinned-divider"),
        heading("G"),
        member("g1", "G"),
        member("g2", "G"),
        heading("H", true),
        member("h1", "H", true),
        row("a", "active"),
        row("b", "active"),
        row("c", "active"),
        marker("settled-header"),
        row("s1", "settled"),
      ];
      // Groups sit at their first member, so the row order does not follow the keys.
      const keysById = new Map([
        ["a", "b"],
        ["g1", "d"],
        ["g2", "p"],
        ["b", "h"],
        ["h1", "m"],
        ["c", "t"],
      ]);
      const writable = new Set(keysById.keys());

      it.each([
        { name: "under a heading", drag: "a", over: "g1", group: "G", order: "a g1 g2" },
        { name: "between members", drag: "a", over: "g2", group: "G", order: "g1 a g2" },
        { name: "out of its group", drag: "g2", over: "b", group: null, order: "b g2 c" },
        { name: "last in its own group", drag: "g1", over: "g2", group: "G", order: "g2 g1 h1" },
        { name: "on a collapsed heading", drag: "c", over: "heading:H", group: "H", order: "c h1" },
      ])("a thread dropped $name ends in group $group", ({ drag, over, group, order }) => {
        const target = resolveSidebarDropTarget(grouped, drag, over)!;
        expect(target.group).toBe(group);
        expect(target.activeOrder.join(" ")).toContain(order);
        const plan = planSidebarThreadDrop({
          activeKey: drag,
          activeSection: "active",
          target,
          pinnedOrder: [],
          activeOrder: ["a", "g1", "g2", "b", "h1", "c"],
          pinnedKeysById: new Map(),
          activeKeysById: keysById,
          reorderableKeys: writable,
        });
        // The neighbor rows can hold keys out of order. Only the thread is written, plus the
        // member that takes over as first in the group it led.
        const assignments = plan.kind === "move-active" ? plan.assignments : [];
        expect(assignments.map(({ id }) => id)).toEqual(drag === "g1" ? ["g1", "g2"] : [drag]);
        const keys = new Map([...keysById, ...assignments.map((a) => [a.id, a.orderKey] as const)]);
        const groups = new Map([
          ["g1", "G"],
          ["g2", "G"],
          ["h1", "H"],
        ]);
        if (group === null) groups.delete(drag);
        else groups.set(drag, group);
        const sorted = [...keys.keys()].sort((x, y) => (keys.get(x)! < keys.get(y)! ? -1 : 1));
        const listed = adjacentGroupMembers(
          sorted.map((key) => {
            const id = groups.get(key);
            return { key, group: id === undefined ? null : { id, name: id } };
          }),
          true,
        );
        expect(listed.map(({ key }) => key)).toEqual(target.activeOrder);
      });

      it("drops at the visible edges of a collapsed group that shows only the open thread", () => {
        const collapsed = (open: string): readonly SidebarListItem[] => [
          marker("pinned-divider"),
          row("above", "active"),
          heading("A", true),
          ...["one", "two", "three"].map((key) => member(key, "A", key !== open)),
          row("below", "active"),
        ];
        // Below the visible row, the drop lands past the hidden rows that follow it.
        expect(resolveSidebarDropTarget(collapsed("two"), "above", "two")).toMatchObject({
          group: null,
          activeOrder: ["one", "two", "three", "above", "below"],
        });
        // Up onto a collapsed heading, the drop joins the group even with the open thread visible.
        expect(resolveSidebarDropTarget(collapsed("three"), "below", "heading:A")).toMatchObject({
          group: "A",
          activeOrder: ["above", "below", "one", "two", "three"],
        });
      });

      it("moves a group as one block, past another group and never into it", () => {
        expect(resolveSidebarDropTarget(grouped, "heading:G", "s1")).toBeNull();
        expect(resolveSidebarDropTarget(grouped, "heading:G", "b")).toBeNull();
        expect(resolveSidebarDropTarget(grouped, "g1", "heading:G")).toBeNull();
        const open = grouped.map((item, index) =>
          index === 5 ? heading("H") : index === 6 ? member("h1", "H") : item,
        );
        expect(resolveSidebarDropTarget(open, "h1", "heading:H")).toMatchObject({ group: null });
        const target = resolveSidebarDropTarget(grouped, "heading:G", "heading:H")!;
        expect(target.activeOrder).toEqual(["h1", "g1", "g2", "a", "b", "c"]);
        const assignments = planSidebarGroupMove({
          members: ["g1", "g2"],
          target,
          keysById,
          reorderableKeys: writable,
        })!;
        const [first, second] = assignments.map(({ orderKey }) => orderKey);
        expect("m" < first! && first! < second!).toBe(true);
        expect(
          planSidebarGroupMove({
            members: ["g1", "g2"],
            target,
            keysById,
            reorderableKeys: new Set(["g1"]),
          }),
        ).toBeNull();
      });

      // regression: a pinned group also lists its unpinned members, which hold no pin key. A drop
      // beside one did nothing, and a drop of one on its own row pinned it and the members above.
      it("moves threads in a pinned group that has unpinned members", () => {
        const thread = (id: string, hour: number, pinOrderKey: string | null, group?: string) => ({
          id,
          createdAt: `2026-03-09T0${hour}:00:00.000Z`,
          pinnedAt: pinOrderKey === null ? null : "2026-03-10T00:00:00.000Z",
          pinOrderKey,
          group: group === undefined ? null : { id: group, name: group },
        });
        const threads = [
          thread("p1", 1, "f"),
          thread("g1", 2, "h", "G"),
          thread("g2", 4, "p", "G"),
          thread("u1", 0, null, "G"),
          thread("u2", 6, null, "G"),
          // Another machine gave this pin the key of g1. Equal keys order by id: g1, g1b, g2.
          thread("g1b", 7, "h"),
        ];
        const listPinned = (rows: typeof threads) => {
          const pinned = rows.filter((entry) => entry.pinnedAt !== null);
          placePinnedGroups(
            pinned,
            rows.filter((entry) => entry.pinnedAt === null),
          );
          return adjacentGroupMembers(sortPinnedThreadsByOrderKey(pinned)).map((entry) => entry.id);
        };
        const listed = listPinned(threads);
        expect(listed).toEqual(["p1", "g1", "g2", "u1", "u2", "g1b"]);
        const member = (key: string) =>
          ({ kind: "thread", key, section: "pinned", group: "G" }) as const;
        const list = [
          marker("pinned-header"),
          row("p1", "pinned"),
          { kind: "group", key: "heading", section: "pinned", group: "G" } as const,
          ...listed.slice(1, -1).map(member),
          row("g1b", "pinned"),
          marker("pinned-divider"),
        ];
        /** Drops `drag` on `over`, and checks that the sort lists the order the drop shows. */
        const drop = (drag: string, over: string) => {
          const target = resolveSidebarDropTarget(list, drag, over)!;
          const plan = planSidebarThreadDrop({
            activeKey: drag,
            activeSection: drag.startsWith("u") ? "active" : "pinned",
            target,
            pinnedOrder: listed,
            activeOrder: [],
            pinnedKeysById: new Map(threads.map((entry) => [entry.id, entry.pinOrderKey])),
            activeKeysById: new Map(),
            reorderableKeys: new Set(listed),
          });
          const keys = new Map(
            (plan.kind === "reorder-pinned"
              ? plan.assignments
              : plan.kind === "pin" && plan.orderKey !== undefined
                ? [{ id: drag, orderKey: plan.orderKey }, ...plan.extraAssignments]
                : []
            ).map(({ id, orderKey }) => [id, orderKey]),
          );
          // The sidebar pins an unpinned thread that takes a key.
          const dropped = threads.map((entry) => {
            const pinOrderKey = keys.get(entry.id);
            return pinOrderKey === undefined
              ? entry
              : { ...entry, pinnedAt: "2026-03-11T00:00:00.000Z", pinOrderKey };
          });
          expect(listPinned(dropped)).toEqual(target.pinnedOrder);
          return { order: target.pinnedOrder.join(" "), wrote: [...keys.keys()].sort() };
        };
        expect(drop("u1", "u2")).toEqual({ order: "p1 g1 g2 u2 u1 g1b", wrote: ["u1", "u2"] });
        // The first member leaves its place: the next member takes a key that holds it, above g1b.
        expect(drop("g1", "u1")).toEqual({
          order: "p1 g2 u1 g1 u2 g1b",
          wrote: ["g1", "g2", "u1"],
        });
        // A drop on its own row moves nothing, so it pins nothing.
        expect(drop("u2", "u2")).toEqual({ order: "p1 g1 g2 u1 u2 g1b", wrote: [] });
      });

      // regression: the list holds a hidden placeholder before the first Active row. A drop on it
      // lost the row below as a bound, so the keys sorted the group below every other thread.
      it("keeps the first row as a bound when a drop lands on the marker above it", () => {
        const listed = [...grouped.slice(0, 2), marker("active-placeholder"), ...grouped.slice(2)];
        const top = sidebarMarkerId("active-placeholder");
        const target = resolveSidebarDropTarget(listed, "heading:H", top)!;
        expect(target.activeOrder).toEqual(["h1", "g1", "g2", "a", "b", "c"]);
        expect(target.bounds).toEqual({ before: null, after: "g1" });
        const [first] = planSidebarGroupMove({
          members: ["h1"],
          target,
          keysById,
          reorderableKeys: writable,
        })!.map(({ orderKey }) => orderKey);
        expect(first! < keysById.get("g1")!).toBe(true);
        // An ungrouped thread stays below every group.
        expect(resolveSidebarDropTarget(listed, "c", top)).toBeNull();
      });
    });

    describe("reordering with cached offline configuration", () => {
      const onlineEnvironmentId = EnvironmentId.make("online");
      const offlineEnvironmentId = EnvironmentId.make("offline");
      const serverConfigs = new Set([onlineEnvironmentId, offlineEnvironmentId]);
      const thread = (
        id: string,
        environmentId = onlineEnvironmentId,
        key: string | null = null,
      ) => ({
        id: ThreadId.make(id),
        environmentId,
        createdAt: `2026-03-09T${id === "offline" ? "12" : id === "online" ? "11" : "10"}:00:00.000Z`,
        activeOrderKey: key,
        pinOrderKey: key,
      });
      const keyOf = (entry: ReturnType<typeof thread>) =>
        scopedThreadKey(scopeThreadRef(entry.environmentId, entry.id));
      const planDrop = (input: {
        section: "active" | "pinned";
        rows: ReturnType<typeof thread>[];
        moved: ReturnType<typeof thread>;
        order: ReturnType<typeof thread>[];
        from?: "active" | "pinned";
        connectedEnvironmentIds?: EnvironmentId[];
      }) => {
        const writable = resolveSidebarReorderableThreadKeys({
          threads: input.rows,
          serverConfigs,
          connectedEnvironmentIds: input.connectedEnvironmentIds ?? [onlineEnvironmentId],
        });
        const sort = (rows: typeof input.rows) =>
          input.section === "active"
            ? sortActiveThreadsByOrderKey(rows)
            : sortPinnedThreadsByOrderKey(rows);
        const originalOrder = sort(input.rows).map(keyOf);
        const targetOrder = input.order.map(keyOf);
        const keysById = new Map(
          input.rows.map((entry) => [
            keyOf(entry),
            input.section === "active" ? activeThreadSortKey(entry) : entry.pinOrderKey,
          ]),
        );
        const plan = planSidebarThreadDrop({
          activeKey: keyOf(input.moved),
          activeSection: input.from ?? input.section,
          target: { section: input.section, pinnedOrder: targetOrder, activeOrder: targetOrder },
          pinnedOrder: originalOrder,
          activeOrder: originalOrder,
          pinnedKeysById: keysById,
          activeKeysById: keysById,
          reorderableKeys: writable,
        });
        const assignments =
          plan.kind === "move-active" || plan.kind === "reorder-pinned"
            ? plan.assignments
            : plan.kind === "pin"
              ? [
                  ...plan.extraAssignments,
                  ...(plan.orderKey === undefined
                    ? []
                    : [{ id: keyOf(input.moved), orderKey: plan.orderKey }]),
                ]
              : [];
        const assignedKeys = new Map(assignments.map(({ id, orderKey }) => [id, orderKey]));
        const actualOrder = sort(
          input.rows.map((entry) => ({
            ...entry,
            activeOrderKey: assignedKeys.get(keyOf(entry)) ?? entry.activeOrderKey,
            pinOrderKey: assignedKeys.get(keyOf(entry)) ?? entry.pinOrderKey,
          })),
        ).map(keyOf);

        return { plan, assignments, actualOrder, targetOrder };
      };

      it.each(["active", "pinned"] as const)("preserves a keyed offline bound in %s", (section) => {
        const bound = thread("offline", offlineEnvironmentId, "m");
        const moved = thread("online", onlineEnvironmentId, "t");
        const result = planDrop({ section, rows: [bound, moved], moved, order: [moved, bound] });

        expect(result.plan.kind).toBe(section === "active" ? "move-active" : "reorder-pinned");
        expect(result.assignments.map(({ id }) => id)).toEqual([keyOf(moved)]);
        expect(result.actualOrder).toEqual(result.targetOrder);
      });

      it("splits matching pin keys without writing to the offline environment", () => {
        const offline = thread("a", offlineEnvironmentId, "m");
        const online = thread("b", onlineEnvironmentId, "m");
        const moved = thread("c", onlineEnvironmentId, "z");
        const result = planDrop({
          section: "pinned",
          rows: [offline, online, moved],
          moved,
          order: [offline, moved, online],
        });
        expect(result.assignments.map(({ id }) => id)).toEqual([keyOf(moved), keyOf(online)]);
        expect(result.actualOrder).toEqual(result.targetOrder);
      });
    });
  });
});

describe("resolveSidebarRouteReveal", () => {
  const scopedProjectKeys = new Set(["environment-test:project-scoped"]);
  const hidden = makeThreadFixture({ projectId: ProjectId.make("project-other") });
  const hiddenKey = "environment-test:thread-test";
  const findThread = (key: string) => (key === hiddenKey ? hidden : undefined);

  it("widens the scope for a newly opened thread the scope hides", () => {
    expect(
      resolveSidebarRouteReveal({
        reveal: { observedKey: "environment-test:other", pendingKey: null },
        routeKey: hiddenKey,
        routeKeyInPlace: false,
        isSearching: false,
        scopedProjectKeys,
        delegatedUnderParent: new Set(),
        findThread,
      }),
    ).toEqual({ pendingKey: hiddenKey, hiddenThread: hidden });
  });
});

describe("groupSidebarThreadsByProject", () => {
  it("puts each thread in its project's folder and drops empty projects unless kept", () => {
    const remoteEnvironmentId = EnvironmentId.make("environment-remote");
    const t3code = ProjectId.make("t3code");
    const t3codeRemote = ProjectId.make("t3code-remote");
    const fleet = ProjectId.make("fleet");
    const thread = (id: string, environmentId: EnvironmentId, projectId: ProjectId) => ({
      id,
      environmentId,
      projectId,
    });
    const groups = [
      {
        projectKey: "t3code",
        memberProjectRefs: [
          { environmentId: localEnvironmentId, projectId: t3code },
          { environmentId: remoteEnvironmentId, projectId: t3codeRemote },
        ],
      },
      {
        projectKey: "fleet",
        memberProjectRefs: [{ environmentId: localEnvironmentId, projectId: fleet }],
      },
      {
        projectKey: "notes",
        memberProjectRefs: [
          { environmentId: localEnvironmentId, projectId: ProjectId.make("notes") },
        ],
      },
    ];

    const threads = [
      thread("a", localEnvironmentId, t3code),
      thread("orphan", localEnvironmentId, ProjectId.make("deleted")),
      thread("b", remoteEnvironmentId, t3codeRemote),
    ];
    const summarize = (keepEmpty: (group: (typeof groups)[number]) => boolean) =>
      groupSidebarThreadsByProject(groups, threads, keepEmpty).map((folder) => ({
        projectKey: folder.group.projectKey,
        threads: folder.threads.map((entry) => entry.id),
      }));

    expect(summarize(() => true)).toEqual([
      { projectKey: "t3code", threads: ["a", "b"] },
      { projectKey: "fleet", threads: [] },
      { projectKey: "notes", threads: [] },
    ]);
    expect(summarize(() => false)).toEqual([{ projectKey: "t3code", threads: ["a", "b"] }]);
    // A pinned project keeps its empty folder while other empty projects drop out.
    expect(summarize((group) => group.projectKey === "fleet")).toEqual([
      { projectKey: "t3code", threads: ["a", "b"] },
      { projectKey: "fleet", threads: [] },
    ]);
  });
});

describe("shouldCreateNewThreadInCurrentProject", () => {
  it("opens the picker when several projects are open, or only archived ones exist", () => {
    expect(shouldCreateNewThreadInCurrentProject(false, 2, 3)).toBe(false);
    expect(shouldCreateNewThreadInCurrentProject(false, 0, 2)).toBe(false);
    expect(shouldCreateNewThreadInCurrentProject(false, 1, 3)).toBe(true);
    expect(shouldCreateNewThreadInCurrentProject(false, 0, 0)).toBe(true);
    expect(shouldCreateNewThreadInCurrentProject(true, 0, 0)).toBe(false);
  });
});

describe("resolveScopedNewThreadProjectRef", () => {
  const local = { environmentId: "env-local", projectId: "api" };
  const remote = { environmentId: "env-remote", projectId: "api-remote" };
  const api = { environmentId: "env-local", id: "api", memberProjectRefs: [local, remote] };
  const viewedWeb = { environmentId: "env-local", projectId: "web" };

  it("starts in the one scoped project even while another project's thread is open", () => {
    expect(
      resolveScopedNewThreadProjectRef({
        shiftKey: false,
        scopedProjectGroups: [api],
        viewed: viewedWeb,
      }),
    ).toBe(local);
    expect(
      resolveScopedNewThreadProjectRef({
        shiftKey: false,
        scopedProjectGroups: [api],
        viewed: null,
      }),
    ).toBe(local);
  });

  it("keeps the viewed thread's environment when that thread is in the scoped project", () => {
    expect(
      resolveScopedNewThreadProjectRef({
        shiftKey: false,
        scopedProjectGroups: [api],
        viewed: { environmentId: "env-remote", projectId: "api-remote" },
      }),
    ).toBe(remote);
  });
});

describe("applySidebarThreadDrop", () => {
  it("settling a group origin dragged below another group keeps the group below it", () => {
    const groupA = { id: "a", name: "A" };
    const groupB = { id: "b", name: "B" };
    const lifecycle = {
      pinnedAt: null,
      pinOrderKey: null,
      activeOrderKey: null,
      snoozedAt: null,
      snoozedUntil: null,
      settledAt: null,
      settledOverride: null,
      unsettledAt: null,
    };
    const b1 = { ...lifecycle, id: "b1", createdAt: "2026-06-02T09:00:00.000Z", group: groupB };
    // Reopened after B formed, then its heading was dragged below B.
    const a1 = {
      ...lifecycle,
      id: "a1",
      createdAt: "2026-06-01T09:00:00.000Z",
      settledOverride: "active" as const,
      unsettledAt: "2026-06-03T09:00:00.000Z",
      activeOrderKey: pinOrderKeyBetween(activeThreadSortKey(b1), null)!,
      activeOrderAt: "2026-06-04T09:00:00.000Z",
      group: groupA,
    };
    const a2 = { ...lifecycle, id: "a2", createdAt: "2026-06-05T09:00:00.000Z", group: groupA };
    expect(sortActiveThreadsByOrderKey([a1, b1, a2]).map((thread) => thread.id)).toEqual([
      "b1",
      "a1",
      "a2",
    ]);

    const settled = applySidebarThreadDrop(a1, "settled", "2026-06-06T09:00:00.000Z");
    expect(
      sortActiveThreadsByOrderKey([b1, a2], undefined, [settled, b1, a2]).map(
        (thread) => thread.id,
      ),
    ).toEqual(["b1", "a2"]);
  });
});
