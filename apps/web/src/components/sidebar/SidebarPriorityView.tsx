import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ContextMenuSource, ScopedThreadRef, ThreadPriority } from "@t3tools/contracts";
import { msg, useMessages } from "gt-react";
import { EllipsisIcon, ListFilterIcon } from "lucide-react";
import { useState } from "react";
import { contextMenuSourceOf } from "../../contextMenuSource";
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
import {
  groupThreadsByPriority,
  PRIORITY_DOT_CLASSES,
  PRIORITY_LABELS,
  PRIORITY_ORDER,
  type PriorityBucket,
  type ThreadPriorities,
} from "./sidebarPriority";

export function SidebarPriorityBadge({ priority }: { priority: ThreadPriority }) {
  const messages = useMessages();
  const label = messages(PRIORITY_LABELS[priority]);
  return (
    <span
      role="img"
      aria-label={label}
      className={cn("size-1.5 shrink-0 rounded-full", PRIORITY_DOT_CLASSES[priority])}
    />
  );
}

export function SidebarPriorityView(props: {
  threads: readonly EnvironmentThreadShell[];
  priorities: ThreadPriorities;
  activeKey: string | null;
  onOpen: (ref: ScopedThreadRef) => void;
  onMenu: (
    ref: ScopedThreadRef,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
}) {
  const messages = useMessages();
  const [selected, setSelected] = useState<ReadonlySet<PriorityBucket>>(() => new Set());
  const groups = groupThreadsByPriority(props.threads, props.priorities, selected);
  const filterLabel = messages(msg("Filter by priority"));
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
        return (
          <section key={bucket} aria-label={label}>
            <h3 className="px-2 py-1 text-xs font-medium text-sidebar-muted-foreground">{label}</h3>
            <ul className="flex flex-col gap-px">
              {threads.map((thread) => {
                const ref = scopeThreadRef(thread.environmentId, thread.id);
                const key = scopedThreadKey(ref);
                const priority = props.priorities[key];
                const active = props.activeKey === key;
                return (
                  <li
                    key={key}
                    className={cn(
                      "flex min-w-0 items-center rounded-md hover:bg-sidebar-row-hover",
                      active && "bg-sidebar-row-hover",
                    )}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      props.onMenu(
                        ref,
                        { x: event.clientX, y: event.clientY },
                        contextMenuSourceOf(event),
                      );
                    }}
                  >
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-start text-xs"
                      aria-current={active ? "page" : undefined}
                      onClick={() => props.onOpen(ref)}
                    >
                      {priority === undefined ? null : <SidebarPriorityBadge priority={priority} />}
                      <span className="truncate" dir="auto">
                        {thread.title}
                      </span>
                    </button>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={messages(msg("Thread actions"))}
                      onClick={(event) => {
                        const bounds = event.currentTarget.getBoundingClientRect();
                        props.onMenu(
                          ref,
                          { x: bounds.left, y: bounds.bottom },
                          contextMenuSourceOf(event),
                        );
                      }}
                    >
                      <EllipsisIcon aria-hidden />
                    </Button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
