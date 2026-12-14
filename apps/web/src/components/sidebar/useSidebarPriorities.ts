import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type ThreadPriority,
} from "@t3tools/contracts";
import { useMessages, msg } from "gt-react";
import { useEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";

export function useUpdateSidebarPriority(environmentId: EnvironmentId | null, connected: boolean) {
  const messages = useMessages();
  const granted = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const update = useAtomCommand(serverEnvironment.updateSettings, messages(msg("Priority")));
  const canWrite = connected && granted;
  return {
    canWrite,
    async setPriority(
      key: string,
      expected: ThreadPriority | undefined,
      priority: ThreadPriority | null,
    ) {
      if (environmentId === null || !canWrite || (expected ?? null) === priority) return;
      const result = await update({
        environmentId,
        input: { patch: { threadPriorityChange: { key, expected: expected ?? null, priority } } },
      });
      if (
        result._tag === "Success" &&
        (result.value.sidebarCollections?.priorities?.[key] ?? null) !== priority
      ) {
        toastManager.add({ type: "error", title: messages(msg("Could not update priority")) });
      }
    },
  };
}
