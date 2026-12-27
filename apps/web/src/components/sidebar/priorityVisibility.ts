import * as Schema from "effect/Schema";
import type { PriorityNode, PriorityTree, PriorityViewMode } from "./priorityLayout";

const visibilityKey = "t3code:sidebar-priority-visibility:v1";
const decodeVisibility = Schema.decodeUnknownSync(
  Schema.Struct({
    hiddenIds: Schema.Array(Schema.String),
    hiddenDirectParents: Schema.Array(Schema.String),
  }),
);
export type PriorityVisibilityState = ReturnType<typeof decodeVisibility>;
export const emptyPriorityVisibility: PriorityVisibilityState = {
  hiddenIds: [],
  hiddenDirectParents: [],
};

export function decodeWindowVisibility(raw: unknown): PriorityVisibilityState {
  try {
    return decodeVisibility(raw);
  } catch {
    return emptyPriorityVisibility;
  }
}

export function readPriorityVisibility(scope?: string): PriorityVisibilityState {
  try {
    const raw = scope
      ? (window.localStorage.getItem(visibilityKey + ":" + scope) ??
        window.sessionStorage.getItem(visibilityKey))
      : window.sessionStorage.getItem(visibilityKey);
    return raw === null ? emptyPriorityVisibility : decodeVisibility(JSON.parse(raw));
  } catch {
    return emptyPriorityVisibility;
  }
}

export function writePriorityVisibility(state: PriorityVisibilityState, scope?: string) {
  try {
    if (scope) window.localStorage.setItem(visibilityKey + ":" + scope, JSON.stringify(state));
    else window.sessionStorage.setItem(visibilityKey, JSON.stringify(state));
  } catch {
    // The in-memory filter still works when the window denies storage.
  }
}

const modeKey = "t3code:sidebar-priority-mode:v1";

export function readPriorityMode(scope?: string): PriorityViewMode {
  try {
    const value = scope
      ? window.localStorage.getItem(modeKey + ":" + scope)
      : window.sessionStorage.getItem(modeKey);
    return value === "settled" ? "settled" : "active";
  } catch {
    return "active";
  }
}

export function writePriorityMode(mode: PriorityViewMode, scope?: string) {
  try {
    if (scope) window.localStorage.setItem(modeKey + ":" + scope, mode);
    else window.sessionStorage.setItem(modeKey, mode);
  } catch {
    // Keep the in-memory choice when persistence is unavailable.
  }
}

type Heading = Extract<PriorityNode, { kind: "section" | "group" }>;

function visibleGroups(tree: PriorityTree) {
  return tree.groups.filter((id) => id !== "unset" || tree.children.get(id)?.length);
}

function clearBranch(tree: PriorityTree, state: PriorityVisibilityState, id: string) {
  const branch = new Set([id]);
  for (const parent of branch) {
    for (const child of tree.children.get(parent) ?? []) {
      if (tree.nodes.get(child)?.kind === "section") branch.add(child);
    }
  }
  return {
    hiddenIds: state.hiddenIds.filter((key) => !branch.has(key)),
    hiddenDirectParents: state.hiddenDirectParents.filter((key) => !branch.has(key)),
  };
}

export function hidePriorityNode(tree: PriorityTree, state: PriorityVisibilityState, id: string) {
  const next = clearBranch(tree, state, id);
  next.hiddenIds.push(id);
  return next;
}

export function showPriorityNode(tree: PriorityTree, state: PriorityVisibilityState, id: string) {
  const path = [];
  for (let node = tree.nodes.get(id); node; node = tree.nodes.get(node.parent ?? "")) {
    path.unshift(node.id);
  }
  const firstHidden = path.findIndex((key) => state.hiddenIds.includes(key));
  if (firstHidden < 0) return clearBranch(tree, state, id);
  const next = clearBranch(tree, state, path[firstHidden]!);
  for (let i = firstHidden; i < path.length - 1; i++) {
    const parent = path[i]!;
    const children = tree.children.get(parent) ?? [];
    let direct = false;
    for (const child of children) {
      if (tree.nodes.get(child)?.kind !== "section") direct = true;
      else if (child !== path[i + 1]) next.hiddenIds.push(child);
    }
    if (direct) next.hiddenDirectParents.push(parent);
  }
  return next;
}

export function showOnlyPriorityNode(tree: PriorityTree, id: string) {
  return showPriorityNode(tree, { hiddenIds: visibleGroups(tree), hiddenDirectParents: [] }, id);
}

// Moving a thread into a project requires revealing the section that owns the project.
export function revealPriorityDestination(
  tree: PriorityTree,
  state: PriorityVisibilityState,
  id: string,
) {
  const node = tree.nodes.get(id);
  const target = node?.kind === "project" ? node.parent : id;
  for (
    let current = tree.nodes.get(target);
    current;
    current = tree.nodes.get(current.parent ?? "")
  ) {
    if (state.hiddenIds.includes(current.id)) return showPriorityNode(tree, state, target);
  }
  if (!state.hiddenDirectParents.includes(target)) return state;
  return {
    ...state,
    hiddenDirectParents: state.hiddenDirectParents.filter((key) => key !== target),
  };
}

export function filterPriorityTreeByVisibility(
  tree: PriorityTree,
  state: PriorityVisibilityState,
): PriorityTree {
  if (!state.hiddenIds.length && !state.hiddenDirectParents.length) return tree;
  const hidden = new Set(state.hiddenIds);
  const direct = new Set(state.hiddenDirectParents);
  const nodes = new Map<string, PriorityNode>();
  const children = new Map<string, string[]>();
  const visit = (id: string): boolean => {
    const node = tree.nodes.get(id)!;
    if (node.kind === "group" || node.kind === "section") {
      if (hidden.has(id)) return false;
    } else if (direct.has(node.parent)) return false;
    nodes.set(id, node);
    if (node.kind !== "thread") children.set(id, (tree.children.get(id) ?? []).filter(visit));
    return true;
  };
  return {
    groups: visibleGroups(tree).filter(visit),
    nodes,
    children,
    sectionNumbers: tree.sectionNumbers,
  };
}

export function priorityVisibilityRows(tree: PriorityTree, visible: PriorityTree) {
  const rows: { node: Heading; number: string | undefined; checked: boolean | "mixed" }[] = [];
  const visit = (id: string): boolean => {
    const node = tree.nodes.get(id)!;
    if (node.kind !== "group" && node.kind !== "section") return visible.nodes.has(id);
    const row: (typeof rows)[number] = {
      node,
      number: tree.sectionNumbers.get(id),
      checked: visible.nodes.has(id),
    };
    rows.push(row);
    for (const child of tree.children.get(id) ?? []) {
      if (!visit(child) && row.checked) row.checked = "mixed";
    }
    return row.checked === true;
  };
  for (const group of visibleGroups(tree)) visit(group);
  return rows;
}

export function countHiddenPriorityNodes(tree: PriorityTree, state: PriorityVisibilityState) {
  const visible = filterPriorityTreeByVisibility(tree, state);
  return priorityVisibilityRows(tree, visible).filter((row) => row.checked === false).length;
}
