import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { CommandId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { useRef } from "react";
import type { DraftId } from "../../composerDraftStore";
import { randomUUID } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readThreadShell, waitForThreadShell } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { readEnvironmentScope } from "../../state/session";
import { environmentThreadShells } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { waitForAtomValue } from "../../state/waitForAtomValue";
import { toastManager } from "../ui/toast";
import type { PriorityBucket } from "./sidebarPriority";

const draftPlacements = new Map<DraftId, (threadRef: ScopedThreadRef) => void>();

export function placePriorityDraftOnSend(
  draftId: DraftId,
  place: (threadRef: ScopedThreadRef) => void,
) {
  draftPlacements.set(draftId, place);
}

export function notifyPriorityDraftSent(draftId: DraftId, threadRef: ScopedThreadRef) {
  const place = draftPlacements.get(draftId);
  draftPlacements.delete(draftId);
  place?.(threadRef);
}

export function canSetSidebarPriority(ref: ScopedThreadRef) {
  return readEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope);
}

export function useUpdateSidebarPriority() {
  const gt = useGT();
  const dispatch = useAtomCommand(orchestrationEnvironment.v2.dispatchCommand, {
    reportFailure: false,
  });
  const queue = useRef(Promise.resolve());
  return (refs: readonly ScopedThreadRef[], priority: PriorityBucket): Promise<boolean> => {
    const change = queue.current
      .then(async () => {
        if (!refs.every(canSetSidebarPriority)) return false;
        const target = priority === "unset" ? null : `priority:${priority}`;
        for (const ref of refs) {
          if (!(await waitForThreadShell(ref))) return false;
          const tags =
            readThreadShell(ref)?.source.tags?.filter((tag) => tag.startsWith("priority:")) ?? [];
          const write = async (tag: string, tagged: boolean) =>
            (
              await dispatch({
                environmentId: ref.environmentId,
                input: {
                  type: "thread.tag.set",
                  commandId: CommandId.make(randomUUID()),
                  threadId: ref.threadId,
                  tag,
                  tagged,
                },
              })
            )._tag === "Success";
          for (const tag of tags) {
            if (tag !== target && !(await write(tag, false))) return false;
          }
          if (target !== null && !tags.includes(target) && !(await write(target, true)))
            return false;
          if (
            !(await waitForAtomValue({
              registry: appAtomRegistry,
              atom: environmentThreadShells.threadShellAtom(ref),
              predicate: (thread) => {
                if (thread === null) return false;
                const actual =
                  thread.source.tags?.filter((tag) => tag.startsWith("priority:")) ?? [];
                return target === null
                  ? actual.length === 0
                  : actual.length === 1 && actual[0] === target;
              },
              timeoutMs: 5_000,
            }))
          )
            return false;
        }
        return true;
      })
      .catch(() => false);
    queue.current = change.then(() => {});
    return change.then((saved) => {
      if (!saved) toastManager.add({ type: "error", title: gt`Could not update priority` });
      return saved;
    });
  };
}
