import { useGT, useMessages } from "gt-react";
import { AppWindowMacIcon } from "lucide-react";
import { isMacPlatform } from "../lib/utils";
import { popOutThread } from "../threadPopoutActions";
import { Button } from "./ui/button";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

export function NewThreadWindowButton({ onBackdrop = false }: { onBackdrop?: boolean }) {
  const gt = useGT();
  const messages = useMessages();
  const label = gt`New window`;
  const shortcut = isMacPlatform(navigator.platform) ? "⌘⌥⇧N" : "Meta+Alt+Shift+N";
  return (
    <SharedTooltipTrigger
      label={`${label} (${shortcut})`}
      side="bottom"
      render={
        <Button
          className="[-webkit-app-region:no-drag]"
          variant={onBackdrop ? "media-navigation" : "ghost"}
          size="icon-sm"
          aria-label={label}
          aria-keyshortcuts="Meta+Alt+Shift+N"
          onClick={() => popOutThread(null, messages)}
        />
      }
    >
      <AppWindowMacIcon className="size-4" />
    </SharedTooltipTrigger>
  );
}
