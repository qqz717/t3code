import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ThreadPriority } from "@t3tools/contracts";
import { msg, useMessages } from "gt-react";
import { ListFilterIcon } from "lucide-react";
import type { Dispatch, ReactNode, SetStateAction } from "react";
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
  PRIORITY_DOT_CLASSES,
  PRIORITY_LABELS,
  PRIORITY_ORDER,
  type PriorityBucket,
} from "./sidebarPriority";

export function SidebarPriorityBadge({ priority }: { priority: ThreadPriority }) {
  const messages = useMessages();
  const label = messages(PRIORITY_LABELS[priority]);
  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <span
          role="img"
          aria-label={label}
          className={cn("size-1.5 shrink-0 rounded-full", PRIORITY_DOT_CLASSES[priority])}
        />
      }
    />
  );
}

export function SidebarPriorityLegend() {
  const messages = useMessages();
  return (
    <ul className="grid grid-cols-2 gap-x-2 gap-y-1 border-b border-sidebar-border px-2 pb-2 pt-1 text-xs text-sidebar-muted-foreground">
      {PRIORITY_ORDER.filter((bucket) => bucket !== "unset").map((priority) => (
        <li key={priority} className="flex min-w-0 items-start gap-1.5">
          <span aria-hidden className="mt-[5px] flex">
            <SidebarPriorityBadge priority={priority} />
          </span>
          <span>{messages(PRIORITY_LABELS[priority])}</span>
        </li>
      ))}
    </ul>
  );
}

export function SidebarPriorityView({
  groups,
  selected,
  setSelected,
  renderThread,
}: {
  groups: ReadonlyArray<readonly [PriorityBucket, readonly EnvironmentThreadShell[]]>;
  selected: ReadonlySet<PriorityBucket>;
  setSelected: Dispatch<SetStateAction<ReadonlySet<PriorityBucket>>>;
  renderThread: (thread: EnvironmentThreadShell) => ReactNode;
}) {
  const messages = useMessages();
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
            <ul className="flex flex-col gap-px">{threads.map(renderThread)}</ul>
          </section>
        );
      })}
    </div>
  );
}
