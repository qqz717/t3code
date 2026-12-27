import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  partitionThreadList,
  resolveOlderSettledScopes,
  THREAD_LIST_SETTLED_INITIAL_COUNT,
  THREAD_LIST_SETTLED_PAGE_COUNT,
} from "@t3tools/client-runtime/state/thread-list";
import { threadLinkMatcher } from "@t3tools/client-runtime/thread-link-picker";
import { useGT } from "gt-react";
import { ChevronRightIcon, FolderIcon, PanelLeftIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useSidebarProjectGroups } from "../hooks/useSidebarProjectGroups";
import { useThreadRouteRef } from "../hooks/useThreadRouteTarget";
import { cn } from "../lib/utils";
import {
  useDelegatedUnderParent,
  useProjects,
  useQuietThreadShells,
  useServerConfigEnvironmentIds,
} from "../state/entities";
import { useConnectedEnvironmentIds, useEnvironmentIdentities } from "../state/environments";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../state/olderSettledShelf";
import { useThreadSearch } from "../state/queries";
import { textDirection } from "../textDirection";
import {
  selectPopoutThread,
  setWindowPreferences,
  useThreadPopoutStore,
  type ThreadPopout,
} from "../threadPopoutStore";
import { useUiStateStore } from "../uiStateStore";
import { NewThreadWindowButton } from "./NewThreadWindowButton";
import { groupSidebarThreadsByProject, useSnoozeWakeClock } from "./Sidebar.logic";
import {
  buildPriorityTree,
  emptyPriorityLayout,
  priorityLayoutKey,
  priorityLayoutSchema,
  priorityThreadKey,
  priorityTreeForMode,
} from "./sidebar/priorityLayout";
import {
  emptyPriorityVisibility,
  filterPriorityTreeByVisibility,
  hidePriorityNode,
  showOnlyPriorityNode,
  showPriorityNode,
} from "./sidebar/priorityVisibility";
import { SidebarPriorityView, SidebarPriorityBadge } from "./sidebar/SidebarPriorityView";
import { priorityOf } from "./sidebar/sidebarPriority";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

function WindowThreads({ popout, onSelect }: { popout: ThreadPopout; onSelect: () => void }) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const { expanded = null, mode, visibility } = popout.preferences;
  const main = useThreadRouteRef();
  const windows = useThreadPopoutStore((state) => state.popouts);
  const excluded = useUiStateStore((state) => state.sidebarExcludedEnvironmentIds);
  const groups = useSidebarProjectGroups(new Set(excluded));
  const environments = useEnvironmentIdentities();
  const ids = useConnectedEnvironmentIds().filter((id) => !excluded.includes(id));
  const search = useThreadSearch(ids, query, { titlesOnly: true });
  const shells = useQuietThreadShells(query.trim() !== "");
  const delegatedUnderParent = useDelegatedUnderParent();
  const clock = useSnoozeWakeClock(shells);
  const { visibleThreads, settledThreads } = partitionThreadList({
    threads: shells.filter(
      (thread) => thread.deletedAt == null && !excluded.includes(thread.environmentId),
    ),
    delegatedUnderParent,
    now: new Date(clock).toISOString(),
  });
  const [limit, setLimit] = useState(THREAD_LIST_SETTLED_INITIAL_COUNT);
  const configured = useServerConfigEnvironmentIds();
  const shelf = useOlderSettledShelf({
    scopes: resolveOlderSettledScopes({
      environmentIds: [...configured].filter((id) => !excluded.includes(id)),
    }),
    expanded: mode === "settled",
    visibleCount: limit,
  });
  const listed = settledThreads.filter(shelf.isListed);
  const failed = useOlderSettledShelfGrowth(shelf, listed);
  const count = settledThreads.length + shelf.unloadedCount(visibleThreads);
  const settled = new Set(settledThreads);
  const threads = (
    mode === "settled"
      ? query.trim()
        ? settledThreads
        : listed.slice(0, limit)
      : visibleThreads.filter((thread) => !settled.has(thread))
  ).toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const [layout] = useLocalStorage(priorityLayoutKey, emptyPriorityLayout, priorityLayoutSchema);
  const projects = useProjects();
  const byKey = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project] as const),
  );
  const full = buildPriorityTree(layout, visibleThreads, byKey);
  const tab = buildPriorityTree(layout, threads, byKey, full.children);
  const tree = priorityTreeForMode(tab, layout, mode);
  const visible = filterPriorityTreeByVisibility(tree, visibility);
  const apply = (next: typeof visibility) =>
    setWindowPreferences(popout.window, { visibility: next });
  const matches = threadLinkMatcher(query);
  const folders = groupSidebarThreadsByProject(
    groups.filter((group) => !group.archived),
    threads.filter((thread) => visible.nodes.has(priorityThreadKey(thread))),
    () => false,
  )
    .map(({ group, threads }) => ({
      group,
      rows: threads.filter((thread) => matches(`${group.displayName} ${thread.title}`)),
    }))
    .filter(({ rows }) => rows.length > 0);
  const activeGroup = folders.find(({ rows }) =>
    rows.some(
      (row) =>
        row.id === popout.threadRef?.threadId &&
        row.environmentId === popout.threadRef.environmentId,
    ),
  );
  const openGroup = expanded ?? (activeGroup ?? folders[0])?.group.projectKey;
  const placeholder = gt`Search threads or projects...`;
  return (
    <>
      <div className="flex flex-col gap-2 px-2 pb-2">
        <SidebarPriorityView
          mode={mode}
          onModeChange={(next) => setWindowPreferences(popout.window, { mode: next })}
          settledCount={count}
          tree={tree}
          visibleTree={visible}
          onToggle={(id, show) =>
            apply(
              show
                ? showPriorityNode(tree, visibility, id)
                : hidePriorityNode(tree, visibility, id),
            )
          }
          onOnly={(id) => apply(showOnlyPriorityNode(tree, id))}
          onReset={() => apply(emptyPriorityVisibility)}
        />
        <Input
          type="search"
          size="compact"
          aria-label={placeholder}
          placeholder={placeholder}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
      </div>
      <nav
        className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3 text-[13px]"
        aria-label={gt`Projects`}
      >
        {folders.length === 0 ? (
          <p className="p-3 text-xs text-muted-foreground" role="status">
            {search.isPending
              ? gt`Searching…`
              : search.failed
                ? gt`Search failed`
                : gt`No threads found`}
          </p>
        ) : null}
        {folders.map(({ group, rows }) => {
          const open = query.trim() !== "" || group.projectKey === openGroup;
          return (
            <section key={group.projectKey}>
              <button
                type="button"
                className="flex h-8 w-full items-center gap-1.5 rounded-md px-1.5 font-medium hover:bg-sidebar-row-hover"
                aria-expanded={open}
                disabled={query.trim() !== ""}
                onClick={() =>
                  setWindowPreferences(popout.window, { expanded: open ? "" : group.projectKey })
                }
              >
                <ChevronRightIcon className={cn("size-3 shrink-0", open && "rotate-90")} />
                <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate" dir="auto">
                  {group.displayName}
                </span>
                <span className="ms-auto text-xs text-muted-foreground tabular-nums">
                  {rows.length}
                </span>
              </button>
              {open
                ? rows.map((thread) => {
                    const ref = scopeThreadRef(thread.environmentId, thread.id);
                    const key = scopedThreadKey(ref);
                    const active = key === popout.key;
                    const owner = windows.some((entry) => entry.key === key)
                      ? gt`In another window`
                      : main && scopedThreadKey(main) === key
                        ? gt`In the main window`
                        : null;
                    const priority = priorityOf(thread);
                    const title = thread.title || gt`Untitled thread`;
                    const label = environments.find(
                      (env) => env.environmentId === thread.environmentId,
                    )?.label;
                    return (
                      <button
                        type="button"
                        key={key}
                        aria-current={active ? "page" : undefined}
                        title={title}
                        className={cn(
                          "flex min-h-8 w-full items-center gap-2 rounded-md py-1.5 ps-5 pe-2 text-start hover:bg-sidebar-row-hover",
                          active && "bg-sidebar-accent text-sidebar-accent-foreground",
                        )}
                        onClick={() => {
                          selectPopoutThread(popout.window, ref, main);
                          onSelect();
                        }}
                      >
                        {priority !== "unset" ? <SidebarPriorityBadge priority={priority} /> : null}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate" dir={textDirection(title)}>
                            {title}
                          </span>
                          {environments.length > 1 || (!active && owner) ? (
                            <span className="block truncate text-xs text-muted-foreground">
                              {[environments.length > 1 && label, !active && owner]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          ) : null}
                        </span>
                      </button>
                    );
                  })
                : null}
            </section>
          );
        })}
        {mode === "settled" && (limit < count || failed || shelf.loading) ? (
          <Button
            variant="ghost"
            size="xs"
            disabled={shelf.loading}
            onClick={() => {
              shelf.retry();
              if (!failed) setLimit((current) => current + THREAD_LIST_SETTLED_PAGE_COUNT);
            }}
          >
            {shelf.loading
              ? gt`Loading`
              : failed
                ? gt`Could not load older threads. Retry`
                : gt`Show more`}
          </Button>
        ) : null}
      </nav>
    </>
  );
}

export function ThreadWindowLayout({
  popout,
  children,
}: {
  popout: ThreadPopout;
  children: ReactNode;
}) {
  const gt = useGT();
  const narrow = useMediaQuery("(max-width: 760px)");
  const { collapsed } = popout.preferences;
  const [drawer, setDrawer] = useState(false);
  const empty = popout.threadRef === null;
  const open = empty || (narrow ? drawer : !collapsed);
  const toggle = (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={gt`Toggle sidebar`}
      aria-expanded={open}
      className="[-webkit-app-region:no-drag]"
      onClick={() =>
        narrow ? setDrawer(!drawer) : setWindowPreferences(popout.window, { collapsed: !collapsed })
      }
    >
      <PanelLeftIcon className="size-4" />
    </Button>
  );
  return (
    <div className="relative flex min-h-0 flex-1">
      {open ? (
        <aside
          className={cn(
            "flex shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground",
            narrow ? "absolute inset-0 z-40" : "w-64",
          )}
        >
          <div className="drag-region flex h-[var(--workspace-topbar-height)] shrink-0 items-center justify-end gap-1 px-2 [[data-popout-window-buttons]_&]:pl-[var(--desktop-window-controls-inset,90px)]">
            {empty ? (
              <span className="me-auto truncate text-xs font-medium">{gt`Projects`}</span>
            ) : (
              toggle
            )}
            <NewThreadWindowButton />
          </div>
          <WindowThreads popout={popout} onSelect={() => setDrawer(false)} />
        </aside>
      ) : (
        <div className="flex w-9 shrink-0 flex-col items-center gap-1 border-r border-sidebar-border bg-sidebar pt-[var(--workspace-topbar-height)]">
          {toggle}
          <NewThreadWindowButton />
        </div>
      )}
      <div
        inert={narrow && open}
        className={cn(
          "flex min-w-0 flex-1",
          open && !narrow && "[--desktop-window-controls-inset:12px]",
        )}
      >
        {empty ? (
          <div className="flex flex-1 flex-col">
            <div className="drag-region h-[var(--workspace-topbar-height)]" />
            <div className="grid flex-1 place-items-center text-sm text-muted-foreground">
              {gt`Choose a thread`}
            </div>
          </div>
        ) : (
          children
        )}
      </div>
    </div>
  );
}
