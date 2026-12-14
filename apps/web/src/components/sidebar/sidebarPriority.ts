import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ContextMenuItem, EnvironmentId, ThreadId, ThreadPriority } from "@t3tools/contracts";
import { msg } from "gt-react";

export const PRIORITY_ORDER = [
  "important_urgent",
  "important_not_urgent",
  "not_important_urgent",
  "not_important_not_urgent",
  "unset",
] as const;
export type PriorityBucket = (typeof PRIORITY_ORDER)[number];
export type ThreadPriorities = Readonly<Record<string, ThreadPriority>>;

export const PRIORITY_LABELS = {
  important_urgent: msg("Important and urgent"),
  important_not_urgent: msg("Important and not urgent"),
  not_important_urgent: msg("Not important and urgent"),
  not_important_not_urgent: msg("Neither important nor urgent"),
  unset: msg("Other (unset)"),
} satisfies Record<PriorityBucket, string>;

export const PRIORITY_COLORS = {
  important_urgent: "#ef4444",
  important_not_urgent: "#10b981",
  not_important_urgent: "#eab308",
  not_important_not_urgent: "#94a3b8",
} satisfies Record<ThreadPriority, string>;

function priorityMenuIcon(color: string): { iconImage?: string } {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  const context = canvas.getContext("2d");
  if (!context) return {};
  context.fillStyle = color;
  context.beginPath();
  context.arc(16, 16, 6, 0, 2 * Math.PI);
  context.fill();
  return { iconImage: canvas.toDataURL() };
}

const PRIORITY_ACTION_PREFIX = "thread-priority:";
const CLEAR_PRIORITY = `${PRIORITY_ACTION_PREFIX}clear`;
export type ThreadPriorityMenuId =
  | "thread-priority"
  | `${typeof PRIORITY_ACTION_PREFIX}${ThreadPriority | "clear"}`;

export function isThreadPriorityMenuId(id: string): id is ThreadPriorityMenuId {
  return id === "thread-priority" || id.startsWith(PRIORITY_ACTION_PREFIX);
}

export function threadPriorityMenu(
  current: ThreadPriority | undefined,
  canWrite: boolean,
  resolve: (label: string) => string,
): ContextMenuItem<ThreadPriorityMenuId> {
  return {
    id: "thread-priority",
    label: resolve(msg("Priority")),
    disabled: !canWrite,
    children: [
      ...PRIORITY_ORDER.filter((bucket) => bucket !== "unset").map((priority) => ({
        id: `${PRIORITY_ACTION_PREFIX}${priority}` as const,
        label: resolve(PRIORITY_LABELS[priority]),
        checked: current === priority,
        ...priorityMenuIcon(PRIORITY_COLORS[priority]),
      })),
      {
        id: CLEAR_PRIORITY,
        label: resolve(msg("Clear priority")),
        disabled: current === undefined,
        separatorBefore: true,
      },
    ],
  };
}

export function threadPriorityAction(id: string): ThreadPriority | null | undefined {
  if (id === CLEAR_PRIORITY) return null;
  return PRIORITY_ORDER.find(
    (priority): priority is ThreadPriority =>
      priority !== "unset" && id === `${PRIORITY_ACTION_PREFIX}${priority}`,
  );
}

export function groupThreadsByPriority<T extends { id: ThreadId; environmentId: EnvironmentId }>(
  threads: readonly T[],
  priorities: ThreadPriorities,
  selected: ReadonlySet<PriorityBucket>,
) {
  const groups = new Map<PriorityBucket, T[]>(PRIORITY_ORDER.map((priority) => [priority, []]));
  for (const thread of threads) {
    const priority = priorities[scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))];
    const bucket = priority ?? "unset";
    if (selected.size === 0 || selected.has(bucket)) groups.get(bucket)!.push(thread);
  }
  return [...groups].filter(([, members]) => members.length > 0);
}
