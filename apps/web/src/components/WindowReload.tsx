import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { RotateCwIcon } from "lucide-react";
import { useGT } from "gt-react";
import { registerWindowTitle } from "../desktopWindowTitle";
import { useOwnerWindow } from "../lib/ownerWindow";
import { isMacPlatform } from "../lib/utils";
import { Button } from "./ui/button";

const Reload = createContext<(() => void) | null>(null);

// Keep the native window, its Space, and the shared backend alive. Only remount this view.
export function WindowReloadBoundary({
  children,
  windowId,
}: {
  children: ReactNode;
  windowId: string;
}) {
  const [revision, setRevision] = useState(0);
  const view = useOwnerWindow();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listen only in the native window that owns this view
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.code !== "KeyR" ||
        !event.metaKey ||
        !event.altKey ||
        !event.shiftKey ||
        event.ctrlKey ||
        event.isComposing ||
        event.defaultPrevented
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) setRevision((n) => n + 1);
    };
    view.addEventListener("keydown", onKey, true);
    const unregister = registerWindowTitle(view, windowId);
    return () => {
      unregister?.();
      view.removeEventListener("keydown", onKey, { capture: true });
    };
  }, [view, windowId]);
  return (
    <Reload key={revision} value={() => setRevision((n) => n + 1)}>
      {children}
    </Reload>
  );
}

export function WindowReloadButton() {
  const reload = useContext(Reload);
  const gt = useGT();
  const label = gt`Reload`;
  const shortcut = isMacPlatform(navigator.platform) ? "⌘⌥⇧R" : "Meta+Alt+Shift+R";
  return reload ? (
    <Button
      aria-label={label}
      title={`${label} (${shortcut})`}
      aria-keyshortcuts="Meta+Alt+Shift+R"
      variant="ghost"
      size="icon-sm"
      className="[-webkit-app-region:no-drag]"
      onClick={reload}
    >
      <RotateCwIcon className="size-4" />
    </Button>
  ) : null;
}
