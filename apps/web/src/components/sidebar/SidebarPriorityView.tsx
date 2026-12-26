import { msg, useMessages } from "gt-react";
import { CheckIcon, ListFilterIcon, MinusIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { priorityVisibilityRows } from "./priorityVisibility";
import type { PriorityTree, PriorityViewMode } from "./priorityLayout";
import {
  PRIORITY_COLORS,
  PRIORITY_LABELS,
  PRIORITY_ORDER,
  type ThreadPriority,
} from "./sidebarPriority";

function priorityDotStyle(priority: ThreadPriority) {
  return { backgroundColor: PRIORITY_COLORS[priority] };
}

export function SidebarPriorityBadge({
  priority,
  muted,
}: {
  priority: ThreadPriority;
  muted?: boolean;
}) {
  const messages = useMessages();
  const label = messages(PRIORITY_LABELS[priority]);
  return (
    <SharedTooltipTrigger
      label={
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-1.5 rounded-full" style={priorityDotStyle(priority)} />
          {label}
        </span>
      }
      render={
        <span
          role="img"
          aria-label={label}
          className="size-1.5 shrink-0 rounded-full"
          style={{ ...priorityDotStyle(priority), opacity: muted ? 0.45 : 1 }}
        />
      }
    />
  );
}

export function SidebarPriorityLegend({ onJump }: { onJump: (priority: ThreadPriority) => void }) {
  const messages = useMessages();
  return (
    <ul className="grid grid-cols-2 gap-x-2 gap-y-1 border-b border-sidebar-border px-2 pb-2 pt-1 text-xs text-sidebar-muted-foreground">
      {PRIORITY_ORDER.filter((bucket) => bucket !== "unset").map((priority) => {
        const label = messages(PRIORITY_LABELS[priority]);
        return (
          <li key={priority} className="min-w-0">
            <button
              type="button"
              aria-label={label}
              className="flex w-full cursor-pointer items-start gap-1.5 rounded-sm text-start outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              onClick={() => onJump(priority)}
            >
              <span aria-hidden className="mt-[5px] flex">
                <SidebarPriorityBadge priority={priority} />
              </span>
              <span>{label}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

interface FilterProps {
  rows: ReturnType<typeof priorityVisibilityRows>;
  onToggle: (id: string, show: boolean) => void;
  onOnly: (id: string) => void;
  onReset: () => void;
}

export function PriorityFilterMenu({ rows, onToggle, onOnly, onReset }: FilterProps) {
  const messages = useMessages();
  return (
    <>
      <div className="w-72 max-w-full">
        {rows.map(({ node, checked, number }) => {
          const depth = node.kind === "group" ? 0 : node.depth;
          const label = node.kind === "group" ? messages(PRIORITY_LABELS[node.bucket]) : node.name;
          return (
            <div key={node.id} className="group/filter-row flex items-center">
              <div className="min-w-0 flex-1">
                <MenuItem
                  role="menuitemcheckbox"
                  aria-checked={checked}
                  closeOnClick={false}
                  onClick={() => onToggle(node.id, checked !== true)}
                >
                  <span
                    className={cn(
                      "flex min-w-0 items-center gap-1.5 text-xs",
                      depth === 1 && "ps-3",
                      depth === 2 && "ps-6",
                    )}
                  >
                    <span
                      aria-hidden
                      className="flex size-3.5 shrink-0 items-center justify-center rounded-sm border border-current"
                    >
                      {checked === "mixed" ? (
                        <MinusIcon className="size-3" />
                      ) : (
                        checked && <CheckIcon className="size-3" />
                      )}
                    </span>
                    <span
                      aria-hidden
                      className="size-1.5 shrink-0 rounded-full bg-muted-foreground"
                      style={node.bucket === "unset" ? undefined : priorityDotStyle(node.bucket)}
                    />
                    {node.kind === "section" && (
                      <span className="shrink-0 tabular-nums text-muted-foreground">{number}</span>
                    )}
                    <span className="truncate" dir="auto">
                      {label}
                    </span>
                  </span>
                </MenuItem>
              </div>
              <div className="shrink-0 opacity-0 group-hover/filter-row:opacity-100 group-focus-within/filter-row:opacity-100 pointer-coarse:opacity-100">
                <MenuItem
                  closeOnClick={false}
                  onClick={(event) => {
                    event.stopPropagation();
                    onOnly(node.id);
                  }}
                >
                  <span className="text-xs">{messages(msg("Only"))}</span>
                </MenuItem>
              </div>
            </div>
          );
        })}
      </div>
      {rows.length > 0 && <MenuSeparator />}
      <MenuItem disabled={!rows.some(({ checked }) => checked !== true)} onClick={onReset}>
        {messages(msg("Show all sections"))}
      </MenuItem>
    </>
  );
}

export function SidebarPriorityView({
  mode,
  onModeChange,
  settledCount,
  tree,
  visibleTree,
  onToggle,
  onOnly,
  onReset,
  children,
}: Omit<FilterProps, "rows"> & {
  mode: PriorityViewMode;
  onModeChange: (mode: PriorityViewMode) => void;
  settledCount: number;
  tree: PriorityTree;
  visibleTree: PriorityTree;
  children?: ReactNode;
}) {
  const rows = priorityVisibilityRows(tree, visibleTree);
  const hidden = rows.filter(({ checked }) => checked === false).length;
  const filtered = rows.some(({ checked }) => checked !== true);
  const messages = useMessages();
  const filterLabel = messages(msg("Filter by priority"));
  const activeLabel = messages(msg("In progress"));
  const settledLabel = messages(msg("Completed"));
  const modes = [
    ["active", activeLabel],
    ["settled", settledCount > 0 ? `${settledLabel} ${settledCount}` : settledLabel],
  ] as const;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-1">
        <div className="flex min-w-0 rounded-md bg-sidebar-row-hover p-0.5">
          {modes.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-label={label}
              aria-pressed={mode === id}
              className={cn(
                "min-w-0 cursor-pointer truncate rounded-sm px-1.5 py-0.5 text-xs font-medium tabular-nums outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
                mode === id
                  ? "bg-sidebar text-sidebar-foreground shadow-xs"
                  : "text-sidebar-muted-foreground hover:text-sidebar-foreground",
              )}
              onClick={() => onModeChange(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <Menu>
          <MenuTrigger
            aria-label={filterLabel}
            render={<Button size="xs" variant={filtered ? "secondary" : "ghost"} />}
          >
            <ListFilterIcon aria-hidden />
            {messages(msg("Filter"))}
            {hidden > 0 && <span className="tabular-nums">{hidden}</span>}
          </MenuTrigger>
          <MenuPopup align="end">
            <PriorityFilterMenu rows={rows} onToggle={onToggle} onOnly={onOnly} onReset={onReset} />
          </MenuPopup>
        </Menu>
      </div>
      {filtered && (
        <div className="flex items-center justify-between gap-1 rounded-md bg-sidebar-row-hover px-2 text-xs text-sidebar-muted-foreground">
          <span className="min-w-0 truncate">
            {hidden > 0
              ? messages(msg`Hidden sections: ${{ count: hidden }}`)
              : messages(msg("Window filter active"))}
          </span>
          <Button size="xs" variant="ghost" onClick={onReset}>
            {messages(msg({ context: "Priority visibility" })`Show all`)}
          </Button>
        </div>
      )}
      {children}
    </div>
  );
}
