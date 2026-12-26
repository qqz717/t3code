import {
  DndContext,
  DragOverlay,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
} from "@dnd-kit/core";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@t3tools/client-runtime/state/thread-status";
import { msg, useMessages } from "gt-react";
import { ChevronDownIcon, CircleCheckIcon, PlusIcon, Undo2Icon } from "lucide-react";
import { useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { cn } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { useUiStateStore } from "../../uiStateStore";
import { ProjectFavicon } from "../ProjectFavicon";
import { createSidebarCollisionDetection } from "../Sidebar.drag";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { SidebarPointerSensor } from "../Sidebar.pointer";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  priorityDropTarget,
  priorityThreadNodes,
  type PriorityDrop,
  type PriorityDropPlan,
  type PriorityNode,
  type PriorityTree,
  type PriorityViewMode,
} from "./priorityLayout";
import type { MessageResolver } from "../../i18n/messages";
import { PRIORITY_COLORS, PRIORITY_LABELS } from "./sidebarPriority";

type SectionNode = Extract<PriorityNode, { kind: "section" }>;

export function prioritySectionMenu(
  node: Extract<PriorityNode, { kind: "group" | "section" }>,
  settled: boolean,
  messages: MessageResolver,
) {
  const items =
    node.kind === "group"
      ? settled
        ? []
        : [{ id: "create", label: messages(msg("New section")) }]
      : [
          {
            id: "toggle-completed",
            label: settled
              ? messages(msg("Move section to in progress"))
              : messages(msg("Mark section as completed")),
          },
          { id: "rename", label: messages(msg("Rename section")) },
          { id: "remove", label: messages(msg("Delete section")), destructive: true },
          ...(!settled && node.depth === 1
            ? [{ id: "create", label: messages(msg("New subsection")) }]
            : []),
        ];
  return [
    ...items,
    {
      id: "only",
      label:
        node.kind === "group"
          ? messages(msg("Show only this priority"))
          : messages(msg("Show only this section")),
      separatorBefore: items.length > 0,
    },
    { id: "hide", label: messages(msg("Hide in this window")) },
  ];
}

const pointerOptions = {
  distance: 6,
  onAttach() {},
  onFinish() {},
  commitReleasePosition: true,
};
const closestSidebarRow = createSidebarCollisionDetection(() => true);
const headerButton =
  "flex cursor-pointer items-center rounded-md px-2 py-1 text-start outline-none hover:bg-black/5 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-current dark:hover:bg-sidebar-row-hover";
function PriorityDragRow({
  node,
  line,
  children,
  color,
}: {
  node: PriorityNode;
  line: PriorityDropPlan | null;
  children: ReactNode;
  color: string;
}) {
  const drag = useDraggable({ id: node.id });
  const drop = useDroppable({ id: node.id });
  return (
    <div
      ref={(element) => {
        drag.setNodeRef(element);
        drop.setNodeRef(element);
      }}
      {...drag.listeners}
      data-priority-row={node.id}
      className={cn("relative touch-none", drag.isDragging && "opacity-40")}
    >
      {children}
      {line?.line === node.id && line.edge !== "into" && (
        <div
          data-priority-drop-line
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded",
            line.edge === "top" ? "top-0" : "bottom-0",
          )}
          style={{ backgroundColor: color }}
        />
      )}
    </div>
  );
}

export function PriorityTreeRows({
  tree,
  layoutTree,
  mode,
  settledCount,
  collapsed,
  onOnly,
  onHide,
  onReset,
  hasUnfilteredGroups,
  onToggle,
  onDrop,
  onAddThread,
  onAddProject,
  onSaveSection,
  onDeleteSection,
  onSetSectionCompleted,
  renderThread,
}: {
  tree: PriorityTree;
  layoutTree: PriorityTree;
  mode: PriorityViewMode;
  settledCount: number;
  collapsed: readonly string[];
  onOnly: (id: string) => void;
  onHide: (id: string) => void;
  onReset: () => void;
  hasUnfilteredGroups: boolean;
  onToggle: (id: string) => void;
  onDrop: (source: PriorityNode, target: PriorityDrop) => void;
  onAddThread: (node: PriorityNode) => void;
  onAddProject: (node: PriorityNode) => void;
  onSaveSection: (node: PriorityNode, name: string, mode: "create" | "rename") => void;
  onDeleteSection: (node: SectionNode) => void;
  onSetSectionCompleted: (node: SectionNode, completed: boolean) => void;
  renderThread: (thread: EnvironmentThreadShell, nested: boolean) => ReactNode;
}) {
  const messages = useMessages();
  const settled = mode === "settled";
  const sectionAction = settled
    ? messages(msg("Move section to in progress"))
    : messages(msg("Mark section as completed"));
  const SectionActionIcon = settled ? Undo2Icon : CircleCheckIcon;
  const lastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  const sensors = useSensors(useSensor(SidebarPointerSensor, pointerOptions));
  const [dragged, setDragged] = useState<string | null>(null);
  const [line, setLine] = useState<PriorityDropPlan | null>(null);
  const pendingDrop = useRef<PriorityDropPlan | null>(null);
  const [editing, setEditing] = useState<{
    id: string;
    name: string;
    mode: "create" | "rename";
  } | null>(null);

  const collide: CollisionDetection = (args) => {
    pendingDrop.current = null;
    const source = tree.nodes.get(String(args.active.id));
    const point = args.pointerCoordinates;
    if (!source || !point) return [];
    const rows = args.droppableContainers.filter(({ id }) => {
      const rect = args.droppableRects.get(id);
      return (
        rect &&
        id !== source.id &&
        point.x >= rect.left &&
        point.x <= rect.right &&
        (source.kind !== "group" || tree.nodes.get(String(id))?.kind === "group")
      );
    });
    if (rows.length === 0) return [];
    const underPointer = rows.filter(({ id }) => {
      const rect = args.droppableRects.get(id)!;
      return point.y >= rect.top && point.y <= rect.bottom;
    });
    const collision = closestSidebarRow({
      ...args,
      collisionRect: {
        left: point.x,
        right: point.x,
        top: point.y,
        bottom: point.y,
        width: 0,
        height: 0,
      },
      droppableContainers: underPointer.length > 0 ? underPointer : rows,
    });
    const id = collision[0]?.id;
    if (id === undefined) return [];
    const rect = args.droppableRects.get(id);
    const target = tree.nodes.get(String(id));
    if (!target || !rect || point.y < rect.top - 12 || point.y > rect.bottom + 12) return [];
    const plan = priorityDropTarget(layoutTree, source, target, (point.y - rect.top) / rect.height);
    pendingDrop.current = plan;
    return plan === null ? [] : collision;
  };
  const nameOf = (node: PriorityNode): string => {
    switch (node.kind) {
      case "group":
        return messages(PRIORITY_LABELS[node.bucket]);
      case "project":
        return node.project.title;
      case "section":
        return node.name;
      case "thread":
        return node.thread.title;
    }
  };
  const editSection = (
    node: Extract<PriorityNode, { kind: "group" | "section" }>,
    mode: "create" | "rename",
  ) => {
    setEditing({
      id: node.id,
      name: mode === "rename" && node.kind === "section" ? node.name : "",
      mode,
    });
    if (collapsed.includes(node.id)) onToggle(node.id);
  };
  const openSectionMenu = async (event: MouseEvent, node: PriorityNode) => {
    if (node.kind !== "group" && node.kind !== "section") return;
    event.preventDefault();
    const choice = await readLocalApi()?.contextMenu.show(
      prioritySectionMenu(node, settled, messages),
      { x: event.clientX, y: event.clientY },
    );
    if (choice === "only") onOnly(node.id);
    if (choice === "hide") onHide(node.id);
    if (choice === "toggle-completed" && node.kind === "section") {
      onSetSectionCompleted(node, !settled);
    }
    if (choice === "remove" && node.kind === "section") onDeleteSection(node);
    if (choice === "create" || choice === "rename") editSection(node, choice);
  };
  const render = (node: PriorityNode): ReactNode => {
    const color = node.bucket === "unset" ? "#a3a3a3" : PRIORITY_COLORS[node.bucket];
    const row = (body: ReactNode) => (
      <PriorityDragRow node={node} color={color} line={line}>
        {body}
      </PriorityDragRow>
    );
    if (node.kind === "thread") {
      const nested = tree.nodes.get(node.parent)?.kind === "project";
      return (
        <div key={node.id} className={cn(nested && "ps-4")}>
          {row(<ul>{renderThread(node.thread, nested)}</ul>)}
        </div>
      );
    }
    const label = nameOf(node);
    const expanded = !collapsed.includes(node.id);
    const isGroup = node.kind === "group";
    const isSection = node.kind === "section";
    const isSubsection = isSection && node.depth === 2;
    const threads = isSection ? priorityThreadNodes(tree, node.id, []) : [];
    const edit = editing?.id === node.id ? editing : null;
    const pending = settled
      ? 0
      : threads.filter((thread) => {
          const row = {
            ...thread,
            lastVisitedAt: resolveThreadLastVisitedAt(
              thread.lastVisitedAt,
              lastVisitedAtById[scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))],
            ),
          };
          const status = resolveThreadListRowStatus(row);
          return (
            status === "approval" ||
            status === "input" ||
            status === "request" ||
            (status === "ready" && hasUnseenCompletion(row))
          );
        }).length;
    return (
      <section
        key={node.id}
        aria-label={label}
        data-priority-section={isSection ? node.depth : undefined}
        className={cn(
          "relative",
          // oxlint-disable-next-line shadcn/no-arbitrary-values -- Keep the existing 10px top-level card radius.
          isGroup ? "rounded-lg p-1" : "rounded-[10px] p-0.5",
          isSubsection && "mx-0.5 my-0.5 rounded-lg",
          !isGroup && "light:text-(color:--priority-card-fg) dark:text-sidebar-foreground",
          isSubsection &&
            node.bucket === "unset" &&
            "light:bg-black/3 dark:bg-sidebar-foreground/3",
          !isGroup && !isSubsection && "dark:bg-sidebar-foreground/5",
          !isGroup && !isSubsection && (isSection ? "light:bg-white/55" : "light:bg-white/50"),
        )}
        style={
          {
            backgroundColor: isGroup
              ? node.bucket === "unset"
                ? undefined
                : `${color}1a`
              : isSubsection && node.bucket !== "unset"
                ? `color-mix(in srgb, ${color} 5%, transparent)`
                : undefined,
            "--priority-card-fg": !isGroup
              ? "color-mix(in srgb, var(--sidebar-foreground) 15%, #212121)"
              : undefined,
          } as CSSProperties
        }
      >
        {line?.line === node.id && line.edge === "into" && (
          <div
            data-priority-drop-into
            aria-hidden
            className="pointer-events-none absolute inset-0 z-10 rounded-[inherit]"
            style={{
              boxShadow: `inset 0 0 0 2px ${color}`,
              backgroundColor: `color-mix(in srgb, ${color} 9%, transparent)`,
            }}
          />
        )}
        {row(
          <h3
            data-sidebar-priority-heading={isGroup ? node.id : undefined}
            className={cn(
              "group/section-head flex items-center",
              // oxlint-disable-next-line shadcn/no-arbitrary-values -- Use the 13px priority heading size without changing row height.
              node.kind === "project" ? "text-xs" : "text-[13px] leading-4",
              isGroup || (isSection && !isSubsection) ? "font-semibold" : "font-medium",
              isSection && !isSubsection && "-me-0.5",
            )}
            style={
              isGroup
                ? { color: `color-mix(in srgb, ${color} 50%, var(--sidebar-foreground))` }
                : undefined
            }
            onContextMenu={(event) => {
              void openSectionMenu(event, node);
            }}
          >
            <button
              type="button"
              aria-expanded={expanded}
              className={cn(
                headerButton,
                "min-w-0 flex-1",
                !isSection && "gap-1.5",
                isGroup && "justify-between",
              )}
              onClick={() => onToggle(node.id)}
            >
              {node.kind === "project" && (
                <ChevronDownIcon
                  aria-hidden
                  className={cn("size-3 shrink-0", !expanded && "-rotate-90")}
                />
              )}
              {isSection && (
                <span
                  aria-hidden
                  className="me-1 shrink-0 font-bold tabular-nums opacity-50"
                  style={{ color }}
                >
                  {tree.sectionNumbers.get(node.id)}
                </span>
              )}
              {node.kind === "project" && (
                <ProjectFavicon project={node.project} className="size-3.5 shrink-0" />
              )}
              <span className="min-w-0 truncate">{label}</span>
              {isSection && (
                <span
                  className={cn(
                    "ms-1.5 me-2.5 shrink-0 tabular-nums",
                    pending > 0
                      ? "rounded-full px-1.5 text-2xs font-bold light:bg-(--priority-unread-bg) light:text-(color:--priority-unread-fg) dark:bg-sidebar-foreground/10 dark:text-sidebar-foreground"
                      : "text-xs font-normal text-muted-foreground",
                  )}
                  style={
                    pending > 0
                      ? ({
                          "--priority-unread-bg": `color-mix(in srgb, ${color} 18%, white)`,
                          "--priority-unread-fg": `color-mix(in srgb, ${color} 50%, #212121)`,
                        } as CSSProperties)
                      : undefined
                  }
                >
                  {settled ? threads.length : `${pending}/${threads.length}`}
                </span>
              )}
              {(isGroup || isSection) && (
                <ChevronDownIcon
                  aria-hidden
                  className={cn("ms-auto size-3 shrink-0", !expanded && "-rotate-90")}
                />
              )}
            </button>
            {isSection && (
              <div className="w-0 shrink-0 overflow-hidden opacity-0 group-focus-within/section-head:w-auto group-focus-within/section-head:overflow-visible group-focus-within/section-head:opacity-100 group-hover/section-head:w-auto group-hover/section-head:overflow-visible group-hover/section-head:opacity-100">
                <SharedTooltipTrigger
                  label={sectionAction}
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-micro"
                      aria-label={sectionAction}
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        onSetSectionCompleted(node, !settled);
                      }}
                    />
                  }
                >
                  <SectionActionIcon aria-hidden />
                </SharedTooltipTrigger>
              </div>
            )}
            {!settled && (isGroup || isSection) && node.bucket !== "unset" && (
              <Menu>
                <MenuTrigger
                  render={<Button variant="ghost" size="icon-xs" />}
                  aria-label={messages(msg("Add to priority list"))}
                  onPointerDown={(event) => event.stopPropagation()}
                >
                  <PlusIcon aria-hidden className="size-3" />
                </MenuTrigger>
                <MenuPopup align="end">
                  <MenuItem onClick={() => onAddThread(node)}>
                    {messages(msg("New thread"))}
                  </MenuItem>
                  <MenuItem onClick={() => onAddProject(node)}>
                    {messages(msg("New project"))}
                  </MenuItem>
                  {(isGroup || (isSection && node.depth === 1)) && (
                    <MenuItem onClick={() => editSection(node, "create")}>
                      {isGroup ? messages(msg("New section")) : messages(msg("New subsection"))}
                    </MenuItem>
                  )}
                </MenuPopup>
              </Menu>
            )}
          </h3>,
        )}
        {edit !== null && (
          <form
            className="px-2 py-1"
            onSubmit={(event) => {
              event.preventDefault();
              if (edit.name.trim()) onSaveSection(node, edit.name.trim(), edit.mode);
              setEditing(null);
            }}
          >
            <input
              ref={(element) => {
                if (element && document.activeElement !== element) element.focus();
              }}
              aria-label={messages(msg("Section name"))}
              className="w-full rounded bg-background px-2 py-1 text-xs text-foreground ring-1 ring-inset ring-current outline-none"
              value={edit.name}
              onChange={(event) => setEditing({ ...edit, name: event.currentTarget.value })}
              onBlur={() => setEditing(null)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setEditing(null);
              }}
            />
          </form>
        )}
        {expanded && (
          <div
            className={cn(
              "flex flex-col gap-px [&>[data-priority-section]+[data-priority-section]]:mt-[9px]",
              isGroup && (tree.children.get(node.id)?.length ?? 0) > 0 && "mt-1",
            )}
          >
            {(tree.children.get(node.id) ?? []).map((id) => render(tree.nodes.get(id)!))}
          </div>
        )}
      </section>
    );
  };
  const active = dragged === null ? undefined : tree.nodes.get(dragged);
  const groups = tree.groups
    .filter((bucket) => bucket !== "unset" || (tree.children.get(bucket)?.length ?? 0) > 0)
    .map((bucket) => render(tree.nodes.get(bucket)!));
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collide}
      onDragStart={({ active }) => setDragged(String(active.id))}
      onDragMove={() => setLine(pendingDrop.current)}
      onDragOver={() => setLine(pendingDrop.current)}
      onDragCancel={() => {
        setDragged(null);
        setLine(null);
      }}
      onDragEnd={({ active }) => {
        const source = tree.nodes.get(String(active.id));
        if (source && pendingDrop.current) onDrop(source, pendingDrop.current);
        pendingDrop.current = null;
        setDragged(null);
        setLine(null);
      }}
    >
      {hasUnfilteredGroups && groups.length === 0 ? (
        <div className="flex flex-col items-center gap-2 px-2 py-6 text-center text-xs text-sidebar-muted-foreground">
          {messages(msg("All sections are hidden in this window"))}
          <Button size="xs" variant="outline" onClick={onReset}>
            {messages(msg("Show all sections"))}
          </Button>
        </div>
      ) : settled && settledCount === 0 && groups.length === 0 ? (
        <p className="px-2 py-6 text-center text-xs text-sidebar-muted-foreground">
          {messages(msg("No completed threads"))}
        </p>
      ) : (
        groups
      )}
      <DragOverlay dropAnimation={null}>
        {active && (
          <div className="rounded-md px-2 py-1 text-xs font-medium shadow-lg light:bg-white light:text-black/85 dark:bg-popover dark:text-popover-foreground">
            {nameOf(active)}
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
