import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ThreadPriority } from "@t3tools/contracts";
import { msg, useMessages } from "gt-react";
import { ChevronDownIcon, ListFilterIcon } from "lucide-react";
import { useId, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  PRIORITY_COLORS,
  PRIORITY_LABELS,
  PRIORITY_ORDER,
  type PriorityBucket,
} from "./sidebarPriority";

function priorityDotStyle(priority: ThreadPriority) {
  return { backgroundColor: PRIORITY_COLORS[priority] };
}

export function SidebarPriorityBadge({ priority }: { priority: ThreadPriority }) {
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
          style={priorityDotStyle(priority)}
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

export function SidebarPriorityView({
  groups,
  selected,
  setSelected,
  collapsed,
  onToggleGroup,
  renderThread,
}: {
  groups: ReadonlyArray<readonly [PriorityBucket, readonly EnvironmentThreadShell[]]>;
  selected: ReadonlySet<PriorityBucket>;
  setSelected: Dispatch<SetStateAction<ReadonlySet<PriorityBucket>>>;
  collapsed: ReadonlySet<PriorityBucket>;
  onToggleGroup: (bucket: PriorityBucket) => void;
  renderThread: (thread: EnvironmentThreadShell) => ReactNode;
}) {
  const messages = useMessages();
  const filterLabel = messages(msg("Filter by priority"));
  const groupId = useId();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex justify-end">
        <Menu>
          <MenuTrigger render={<Button size="xs" variant="ghost" />}>
            <ListFilterIcon aria-hidden />
            {filterLabel}
          </MenuTrigger>
          <MenuPopup align="end">
            {PRIORITY_ORDER.map((bucket) => (
              <MenuCheckboxItem
                key={bucket}
                checked={selected.has(bucket)}
                closeOnClick={false}
                onCheckedChange={(checked) =>
                  setSelected((current) => {
                    const next = new Set(current);
                    if (checked) next.add(bucket);
                    else next.delete(bucket);
                    return next;
                  })
                }
              >
                {bucket === "unset" ? (
                  <span aria-hidden className="size-1.5 shrink-0" />
                ) : (
                  <span
                    aria-hidden
                    className="size-1.5 shrink-0 rounded-full"
                    style={priorityDotStyle(bucket)}
                  />
                )}
                {messages(PRIORITY_LABELS[bucket])}
              </MenuCheckboxItem>
            ))}
            <MenuSeparator />
            <MenuItem disabled={selected.size === 0} onClick={() => setSelected(new Set())}>
              {messages(msg("Reset all filters"))}
            </MenuItem>
          </MenuPopup>
        </Menu>
      </div>
      {groups.length === 0 ? (
        <p role="status" className="px-2 py-4 text-center text-xs text-muted-foreground">
          {messages(msg("No threads found"))}
        </p>
      ) : null}
      {groups.map(([bucket, threads]) => {
        const label = messages(PRIORITY_LABELS[bucket]);
        const color = bucket === "unset" ? undefined : PRIORITY_COLORS[bucket];
        const expanded = !collapsed.has(bucket);
        const listId = `${groupId}-${bucket}`;
        return (
          <section
            key={bucket}
            aria-label={label}
            className={color ? "rounded-lg p-1" : "px-1"}
            style={color ? { backgroundColor: `${color}1a` } : undefined}
          >
            <h3
              data-sidebar-priority-heading={bucket}
              className={cn(
                "text-xs",
                color ? "font-semibold" : "font-medium text-sidebar-muted-foreground",
              )}
              style={
                color
                  ? { color: `color-mix(in srgb, ${color} 50%, var(--sidebar-foreground))` }
                  : undefined
              }
            >
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={listId}
                className="flex w-full cursor-pointer items-center justify-between rounded-md px-2 py-1 text-start outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                onClick={() => onToggleGroup(bucket)}
              >
                <span>{label}</span>
                <ChevronDownIcon aria-hidden className={cn("size-3", !expanded && "-rotate-90")} />
              </button>
            </h3>
            <ul
              id={listId}
              hidden={!expanded}
              className={expanded ? "flex flex-col gap-px" : undefined}
            >
              {expanded ? threads.map(renderThread) : null}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
