import {
  parseScopedProjectKey,
  parseScopedThreadKey,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { OlderSettledScope } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { PRIORITY_ORDER, priorityOf, type PriorityBucket } from "./sidebarPriority";

export const priorityLayoutKey = "t3code:sidebar-priority-layout:v1";
export const priorityLayoutSchema = Schema.Struct({
  order: Schema.Array(Schema.Literals(PRIORITY_ORDER)),
  children: Schema.Record(Schema.String, Schema.Array(Schema.String)),
  sections: Schema.Record(Schema.String, Schema.String),
  projects: Schema.Record(Schema.String, Schema.String),
  collapsed: Schema.Array(Schema.String),
  settledSections: Schema.optional(Schema.Array(Schema.String)),
});
export type PriorityLayout = typeof priorityLayoutSchema.Type;
export const emptyPriorityLayout: PriorityLayout = {
  order: PRIORITY_ORDER,
  children: {},
  sections: {},
  projects: {},
  collapsed: [],
};

export type PriorityNode =
  | { kind: "group"; id: PriorityBucket; bucket: PriorityBucket; parent: null }
  | {
      kind: "section";
      id: string;
      bucket: PriorityBucket;
      parent: string;
      name: string;
      depth: 1 | 2;
    }
  | {
      kind: "project";
      id: string;
      bucket: PriorityBucket;
      parent: string;
      project: EnvironmentProject;
    }
  | {
      kind: "thread";
      id: string;
      bucket: PriorityBucket;
      parent: string;
      thread: EnvironmentThreadShell;
    };
export type PriorityTree = ReturnType<typeof buildPriorityTree>;
export type PriorityViewMode = "active" | "settled";
export const priorityThreadKey = (thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) =>
  `thread:${thread.environmentId}:${thread.id}`;

function isActivePriorityThread(thread: EnvironmentThreadShell): boolean {
  return thread.archivedAt === null && thread.settledOverride !== "settled";
}

export function isPriorityThreadArrival(
  before: EnvironmentThreadShell | undefined,
  thread: EnvironmentThreadShell,
): boolean {
  return (
    isActivePriorityThread(thread) &&
    (before === undefined ||
      !isActivePriorityThread(before) ||
      priorityOf(before) !== priorityOf(thread))
  );
}

export function priorityThreadsForMode(
  threads: readonly EnvironmentThreadShell[],
  settledThreadKeys: ReadonlySet<string>,
  mode: PriorityViewMode,
) {
  return threads.filter(
    (thread) =>
      settledThreadKeys.has(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))) ===
      (mode === "settled"),
  );
}

export function buildPriorityTree(
  layout: PriorityLayout,
  threads: readonly EnvironmentThreadShell[],
  projects: ReadonlyMap<string, EnvironmentProject>,
  resolvedChildren?: ReadonlyMap<string, readonly string[]>,
) {
  const nodes = new Map<string, PriorityNode>();
  const children = new Map<string, string[]>();
  const sectionNumbers = new Map<string, string>();
  const groups = [...new Set([...layout.order, ...PRIORITY_ORDER])];
  const threadsByKey = new Map(threads.map((thread) => [priorityThreadKey(thread), thread]));
  const projectNodes = new Map<string, string>();
  const append = (node: PriorityNode) => {
    nodes.set(node.id, node);
    if (node.parent !== null) children.get(node.parent)!.push(node.id);
  };
  const visit = (parent: PriorityNode) => {
    append(parent);
    children.set(parent.id, []);
    const prefix = sectionNumbers.get(parent.id);
    let sectionNumber = 0;
    // Keep inferred positions (such as forks beside their source) when the other tab hides the source.
    for (const id of resolvedChildren?.get(parent.id) ?? layout.children[parent.id] ?? []) {
      if (nodes.has(id)) continue;
      const bucket = parent.bucket;
      if (
        layout.sections[id] !== undefined &&
        (parent.kind === "group" || (parent.kind === "section" && parent.depth === 1))
      ) {
        sectionNumber += 1;
        sectionNumbers.set(
          id,
          prefix === undefined ? String(sectionNumber) : `${prefix}.${sectionNumber}`,
        );
        visit({
          kind: "section",
          id,
          name: layout.sections[id],
          bucket,
          parent: parent.id,
          depth: parent.kind === "group" ? 1 : 2,
        });
      } else {
        const project = projects.get(layout.projects[id] ?? "");
        const thread = threadsByKey.get(id);
        if (project && parent.kind !== "project") {
          visit({ kind: "project", id, project, bucket, parent: parent.id });
          const key = `${bucket}:${project.environmentId}:${project.id}`;
          if (!projectNodes.has(key)) projectNodes.set(key, id);
        } else if (thread && priorityOf(thread) === bucket) {
          append({ kind: "thread", id, thread, bucket, parent: parent.id });
        }
      }
    }
  };
  for (const bucket of groups) visit({ kind: "group", id: bucket, bucket, parent: null });

  const forkSources = new Map<string, EnvironmentThreadShell>();
  const forks: EnvironmentThreadShell[] = [];
  for (const thread of threads) {
    const { parentThreadId, relationshipToParent } = thread.lineage;
    const sourceId =
      relationshipToParent === "fork" && parentThreadId !== null
        ? `thread:${thread.environmentId}:${parentThreadId}`
        : null;
    const source = sourceId ? threadsByKey.get(sourceId) : undefined;
    if (source && priorityOf(source) === priorityOf(thread)) {
      forkSources.set(priorityThreadKey(thread), source);
      forks.push(thread);
    }
  }

  const addUnplaced = (thread: EnvironmentThreadShell) => {
    const id = priorityThreadKey(thread);
    if (nodes.has(id)) return;
    const bucket = priorityOf(thread);
    const source = forkSources.get(id);
    if (source) {
      addUnplaced(source);
      const anchor = nodes.get(priorityThreadKey(source))!;
      const siblings = children.get(anchor.parent!)!;
      nodes.set(id, { kind: "thread", id, thread, bucket, parent: anchor.parent! });
      siblings.splice(siblings.indexOf(anchor.id) + 1, 0, id);
      return;
    }
    const parent =
      projectNodes.get(`${bucket}:${thread.environmentId}:${thread.projectId}`) ?? bucket;
    append({ kind: "thread", id, thread, bucket, parent });
  };
  for (const thread of threads) {
    if (!forkSources.has(priorityThreadKey(thread))) addUnplaced(thread);
  }
  // Inserting older forks first keeps the newest next to the source, regardless of shell order.
  for (const thread of forks.sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    addUnplaced(thread);
  }
  return { groups, nodes, children, sectionNumbers };
}

export function priorityTreeForMode(
  tree: PriorityTree,
  layout: PriorityLayout,
  mode: PriorityViewMode,
): PriorityTree {
  const settled = new Set(layout.settledSections);
  const nodes = new Map<string, PriorityNode>();
  const children = new Map<string, string[]>();
  const visit = (id: string): boolean => {
    const node = tree.nodes.get(id)!;
    if (mode === "active" && node.kind === "section" && settled.has(id)) return false;
    const visibleChildren = (tree.children.get(id) ?? []).filter(visit);
    if (
      mode === "settled" &&
      visibleChildren.length === 0 &&
      node.kind !== "thread" &&
      !(node.kind === "section" && settled.has(id))
    ) {
      return false;
    }
    nodes.set(id, node);
    if (node.kind !== "thread") children.set(id, visibleChildren);
    return true;
  };
  return { ...tree, groups: tree.groups.filter(visit), nodes, children };
}

export function reopenPriorityAncestors(layout: PriorityLayout, tree: PriorityTree, id: string) {
  if (!layout.settledSections?.length) return layout;
  const settled = new Set(layout.settledSections);
  for (let node = tree.nodes.get(id); node; node = tree.nodes.get(node.parent ?? "")) {
    if (node.kind === "section") settled.delete(node.id);
  }
  return settled.size === layout.settledSections.length
    ? layout
    : { ...layout, settledSections: [...settled] };
}

export function priorityNodeHasActiveContent(
  layout: PriorityLayout,
  tree: PriorityTree,
  id: string,
): boolean {
  const node = tree.nodes.get(id);
  if (!node || node.kind === "group") return false;
  if (node.kind === "thread") return isActivePriorityThread(node.thread);
  if (node.kind === "section" && !layout.settledSections?.includes(node.id)) return true;
  return (tree.children.get(id) ?? []).some((child) =>
    priorityNodeHasActiveContent(layout, tree, child),
  );
}

export function setPrioritySectionSettled(
  layout: PriorityLayout,
  tree: PriorityTree,
  id: string,
  completed: boolean,
): PriorityLayout {
  const node = tree.nodes.get(id);
  if (node?.kind !== "section") return layout;
  const sectionIds = [
    id,
    ...(tree.children.get(id) ?? []).filter((child) => tree.nodes.get(child)?.kind === "section"),
  ];
  if (completed) {
    return {
      ...layout,
      settledSections: [...new Set([...(layout.settledSections ?? []), ...sectionIds])],
    };
  }
  const reopened = reopenPriorityAncestors(layout, tree, id);
  const affected = new Set(sectionIds);
  return {
    ...reopened,
    settledSections: reopened.settledSections?.filter((sectionId) => !affected.has(sectionId)),
  };
}

export function prioritySectionSettledScopes(
  layout: PriorityLayout,
  tree: PriorityTree,
  sectionId: string,
): OlderSettledScope[] {
  const scopes = new Map<EnvironmentId, Set<ProjectId> | null>();
  const addProject = (environmentId: EnvironmentId, id: ProjectId) => {
    const projects = scopes.get(environmentId);
    if (projects === undefined) scopes.set(environmentId, new Set([id]));
    else projects?.add(id);
  };
  const visited = new Set<string>();
  const visit = (id: string) => {
    if (visited.has(id)) return;
    visited.add(id);
    const project = parseScopedProjectKey(layout.projects[id] ?? "");
    if (project) addProject(project.environmentId, project.projectId);
    if (id.startsWith("thread:")) {
      const node = tree.nodes.get(id);
      if (node?.kind === "thread") {
        addProject(node.thread.environmentId, node.thread.projectId);
      } else {
        // A stored thread may be below the shell's settled cutoff, with no local project ID.
        const ref = parseScopedThreadKey(id.slice("thread:".length));
        if (ref) scopes.set(ref.environmentId, null);
      }
    }
    for (const child of layout.children[id] ?? []) visit(child);
  };
  visit(sectionId);
  return [...scopes].map(([environmentId, ids]) => ({
    environmentId,
    projectIds: ids === null ? null : [...ids],
  }));
}

export function removePrioritySection(
  layout: PriorityLayout,
  tree: PriorityTree,
  node: Extract<PriorityNode, { kind: "section" }>,
): PriorityLayout {
  const { [node.id]: _name, ...sections } = layout.sections;
  const { [node.id]: _sectionChildren, ...remainingChildren } = layout.children;
  const children: Record<string, readonly string[]> = { ...remainingChildren };
  const orderedChildren = (parent: string) => {
    const visible = tree.children.get(parent) ?? [];
    const visibleIds = new Set(visible);
    const hiddenBefore = new Map<string, string[]>();
    let pending: string[] = [];
    // Retain the stored positions of items outside this window's thread scope.
    for (const child of layout.children[parent] ?? []) {
      if (visibleIds.has(child)) {
        hiddenBefore.set(child, pending);
        pending = [];
      } else {
        pending.push(child);
      }
    }
    return [...visible.flatMap((child) => [...(hiddenBefore.get(child) ?? []), child]), ...pending];
  };
  const promoted = orderedChildren(node.id);
  children[node.parent] = [
    ...new Set(orderedChildren(node.parent).flatMap((id) => (id === node.id ? promoted : [id]))),
  ];
  return {
    ...layout,
    children,
    sections,
    collapsed: layout.collapsed.filter((id) => id !== node.id),
    settledSections: layout.settledSections?.filter((id) => id !== node.id),
  };
}

export function priorityThreadNodes(
  tree: PriorityTree,
  parent: string,
  collapsed: readonly string[],
) {
  const result: EnvironmentThreadShell[] = [];
  const visit = (id: string) => {
    const node = tree.nodes.get(id);
    if (node?.kind === "thread") result.push(node.thread);
    else if (!collapsed.includes(id)) for (const child of tree.children.get(id) ?? []) visit(child);
  };
  visit(parent);
  return result;
}

export type PriorityDrop = { parent: string | null; before: string | null };
export type PriorityDropPlan = PriorityDrop & {
  line: string;
  edge: "into" | "top" | "bottom";
};

export function priorityDropTarget(
  tree: PriorityTree,
  source: PriorityNode,
  target: PriorityNode,
  fraction: number,
): PriorityDropPlan | null {
  if (source.id === target.id) return null;
  if (source.kind === "group" && target.kind !== "group") return null;
  const inside = fraction >= 0.25 && fraction <= 0.75;
  const into = (node: PriorityNode) => ({
    parent: node.id,
    before: tree.children.get(node.id)?.find((id) => id !== source.id) ?? null,
    line: node.id,
    edge: "into" as const,
  });
  const around = (node: PriorityNode) => {
    if (node.id === source.id) return null;
    const siblings = (
      node.parent === null ? tree.groups : (tree.children.get(node.parent) ?? [])
    ).filter((id) => id !== source.id);
    return {
      parent: node.parent,
      before: fraction < 0.5 ? node.id : (siblings[siblings.indexOf(node.id) + 1] ?? null),
      line: node.id,
      edge: fraction < 0.5 ? ("top" as const) : ("bottom" as const),
    };
  };
  if (source.kind === "group") return around(target);
  if (target.kind === "group") return into(target);
  if (source.kind === "section") {
    const hasSubsections = tree.children
      .get(source.id)
      ?.some((id) => tree.nodes.get(id)?.kind === "section");
    if (target.kind === "section" && fraction >= 0.2 && fraction <= 0.8) {
      return target.depth === 1 && !hasSubsections ? into(target) : null;
    }
    let anchor: PriorityNode = target;
    while (anchor.kind !== "section" && anchor.parent !== anchor.bucket) {
      anchor = tree.nodes.get(anchor.parent!)!;
    }
    if (anchor.kind === "section") {
      if (anchor.depth === 1 && target.kind !== "section") {
        return !hasSubsections && anchor.id !== source.id ? into(anchor) : null;
      }
      if (anchor.depth === 2 && hasSubsections) return null;
    }
    return around(anchor);
  }
  if (target.kind === "section" && inside) return into(target);
  const project = target.kind === "project" ? target : tree.nodes.get(target.parent);
  if (project?.kind === "project") {
    const belongs =
      source.kind === "thread" &&
      source.thread.environmentId === project.project.environmentId &&
      source.thread.projectId === project.project.id;
    if (!belongs) return around(project);
    if (target.kind === "project" && inside) return into(project);
  }
  return around(target);
}

export function positionPriorityNode(
  layout: PriorityLayout,
  tree: PriorityTree,
  id: string,
  { parent, before }: PriorityDrop,
  { opensDestination = false } = {},
): PriorityLayout {
  function insert(items: readonly string[]) {
    const next = items.filter((item) => item !== id);
    const index = before === null ? -1 : next.indexOf(before);
    next.splice(index === -1 ? next.length : index, 0, id);
    return next;
  }
  if (parent === null) return { ...layout, order: insert(tree.groups) as PriorityBucket[] };
  const children = { ...layout.children };
  for (const [key, entries] of Object.entries(children)) {
    if (entries.includes(id)) children[key] = entries.filter((item) => item !== id);
  }
  const visible = tree.children.get(parent) ?? [];
  children[parent] = insert([...new Set([...visible, ...(children[parent] ?? [])])]);
  const next = { ...layout, children };
  return opensDestination ? reopenPriorityAncestors(next, tree, parent) : next;
}
