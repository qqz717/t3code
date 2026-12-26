import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PullRequestLinkedThreadsResult } from "@t3tools/contracts/pullRequest";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";

import type { DraftId } from "./composerDraftStore";
import {
  dispatchCommandPalette,
  isCommandPaletteMounted,
  isCommandPalettePopupMounted,
} from "./commandPaletteStore";

export interface CommandPaletteLinkedThreads {
  readonly environmentId: EnvironmentId;
  readonly threads: PullRequestLinkedThreadsResult["threads"];
}

export interface CommandPaletteOpenDetail {
  readonly open?: "add-project" | "new-thread-in" | "new-project";
  readonly chooseProject?: (project: ScopedProjectRef) => Promise<unknown>;
  readonly newProject?: {
    readonly environmentId: EnvironmentId;
    readonly onCreated: (project: ScopedProjectRef) => void;
  };
  /** With add-project: the draft the new project is picked for. */
  readonly draftId?: DraftId | null;
  readonly query?: string;
  readonly linkedThreads?: CommandPaletteLinkedThreads;
}

export function openCommandPalette(detail: CommandPaletteOpenDetail = {}): void {
  // With no palette on screen (e.g. /pair) the request is dropped; kept in the
  // store, it would pop a stale palette once the app shell mounts.
  if (!isCommandPaletteMounted()) return;
  if (detail.open === "new-thread-in") {
    dispatchCommandPalette({
      _tag: "OpenNewThreadIn",
      ...(detail.chooseProject ? { chooseProject: detail.chooseProject } : {}),
    });
  } else if (detail.open === "new-project" && detail.newProject) {
    dispatchCommandPalette({ _tag: "OpenNewProject", ...detail.newProject });
  } else if (detail.open === "add-project") {
    dispatchCommandPalette({
      _tag: "OpenAddProject",
      ...(detail.draftId ? { draftId: detail.draftId } : {}),
    });
  } else if (detail.query !== undefined) {
    dispatchCommandPalette({
      _tag: "OpenSearch",
      query: detail.query,
      ...(detail.linkedThreads ? { linkedThreads: detail.linkedThreads } : {}),
    });
  } else {
    dispatchCommandPalette({ _tag: "SetOpen", open: true });
  }
}

/**
 * True while the palette popup is on screen, including its closing animation. The palette opens
 * in the main window only, so it never covers `view` when that is a thread pop-out.
 */
export function isCommandPaletteOpen(view?: Window): boolean {
  return (view === undefined || view === window) && isCommandPalettePopupMounted();
}
