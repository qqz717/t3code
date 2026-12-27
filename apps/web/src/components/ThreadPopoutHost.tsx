import { writeWindowTitle } from "../desktopWindowTitle";
import { APP_DISPLAY_NAME } from "~/branding";
import { useBroadcastMode } from "~/hooks/useBroadcastMode";
import { useAtomValue } from "@effect/atom-react";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { KeybindingCommand } from "@t3tools/contracts/keybindings";
import { type NavigateOptions, RouterContextProvider, useRouter } from "@tanstack/react-router";
import { T, useMessages } from "gt-react";
import {
  type CSSProperties,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { ComposerHandleContext } from "../composerHandleContext";
import { OwnerWindowContext } from "../lib/ownerWindow";
import { moveWorkspaceFocus, startWorkspaceFocusIn } from "../lib/workspaceFocus";
import { usePanelAnimationSettings } from "../panelAnimations";
import type { AppRouter } from "../router";
import {
  type CommandHandlers,
  registerCommands,
  runMainWindowCommand,
} from "../shortcuts/dispatcher";
import { useAnyEnvironmentHiding, useQuietThreadShell } from "../state/entities";
import { usePrimaryEnvironmentId } from "../state/environments";
import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { rememberMainThread } from "../mainWindowSession";
import { popOutThread } from "../threadPopoutActions";
import {
  listenForNewWindow,
  popoutVisibility,
  startPopoutSession,
  type PopoutBounds,
  type WindowPreferences,
} from "../threadPopoutSession";
import { ThreadWindowLayout } from "./ThreadWindowSidebar";
import { WindowReloadBoundary } from "./WindowReload";
import { useEnvironmentShellStatus } from "../state/shell";
import { environmentThreadShells, useEnvironmentThread } from "../state/threads";
import {
  isThreadRoutePathname,
  isThreadRouteSnapshotAuthoritative,
  resolveThreadRouteRef,
  resolveThreadRouteRenderState,
} from "../threadRoutes";
import {
  closeAllThreadPopouts,
  closeThreadPopout,
  revealThreadPopout,
  selectPopoutThread,
  threadPopoutsSupported,
  useThreadPopoutStore,
  type ThreadPopout,
} from "../threadPopoutStore";
import type { ChatComposerHandle } from "./chat/ChatComposer";
import { registerOpenFavoriteEditorCommand } from "./chat/OpenInPickerShortcut";
import { ConfirmDialogHost } from "./ConfirmDialogHost";
import { QuitHoldOverlay } from "./QuitHoldOverlay";
import { Button } from "./ui/button";
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from "./ui/empty";
import { dispatchPreviewAction } from "./preview/previewActionBus";
import { PortalContainerContext } from "./ui/portal-container";
import { SharedTooltipProvider } from "./ui/shared-tooltip";

// A plain thread link can switch this editor. The main router owns all other routes and is
// also the destination of an explicit return after this window has already been removed.
function createPopoutRouter(router: AppRouter, view: Window): AppRouter {
  const navigate = (options: NavigateOptions) => {
    const location = router.buildLocation(options);
    const { popouts } = useThreadPopoutStore.getState();
    const target = popouts.find(
      (entry) => entry.threadRef && isThreadRoutePathname(location.pathname, entry.threadRef),
    );
    if (target?.threadRef) {
      revealThreadPopout(target.threadRef);
      return Promise.resolve();
    }
    const params = options.params;
    if (
      options.to === "/$environmentId/$threadId" &&
      !options.search &&
      !options.hash &&
      params &&
      typeof params === "object" &&
      "environmentId" in params &&
      "threadId" in params &&
      typeof params.environmentId === "string" &&
      typeof params.threadId === "string" &&
      popouts.some((entry) => entry.window === view)
    ) {
      const ref = resolveThreadRouteRef({
        environmentId: params.environmentId,
        threadId: params.threadId,
      });
      if (ref) {
        selectPopoutThread(
          view,
          ref,
          resolveThreadRouteRef(router.state.matches.at(-1)?.params ?? {}),
        );
        return Promise.resolve();
      }
    }
    void window.desktopBridge?.revealWindow();
    return router.navigate(options);
  };
  return Object.create(router, { navigate: { value: navigate } });
}

function useNewWindowShortcut(view: Window) {
  const messages = useMessages();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- key events belong to the focused native window
  useEffect(() => {
    if (!threadPopoutsSupported) return;
    return listenForNewWindow(view, () => popOutThread(null, messages));
  }, [view, messages]);
}

// The app-wide commands a pop-out has no place for. Their keys bring the main window forward.
const MAIN_WINDOW_COMMANDS = [
  "commandPalette.toggle",
  "filePicker.toggle",
  "projectSearch.toggle",
  "chat.new",
  "chat.newLocal",
  "chat.newWithoutProject",
  "usage.open",
] as const satisfies ReadonlyArray<KeybindingCommand>;

/**
 * A pop-out window's own keys and focus: moving between its areas, and the app-wide commands,
 * which run in the main window. The chat registers its thread's commands itself.
 */
function startPopoutWindow(view: Window): () => void {
  const commands: CommandHandlers = {};
  for (const command of MAIN_WINDOW_COMMANDS) {
    commands[command] = (event) => {
      if (!runMainWindowCommand(command, event)) return false;
      void window.desktopBridge?.revealWindow();
    };
  }
  // The main window's handler acts on the thread of its route. This window's panel hears the
  // action instead, and checks what the user may do.
  commands["preview.toggle"] = (event) => {
    event.preventDefault();
    event.stopPropagation();
    dispatchPreviewAction("toggle-panel", view);
  };
  const moveFocus = (direction: 1 | -1) => (event: KeyboardEvent) => {
    if (event.isComposing) return false;
    event.preventDefault();
    event.stopPropagation();
    moveWorkspaceFocus(direction, undefined, view.document);
  };
  const stops = [
    startWorkspaceFocusIn(view.document),
    registerCommands(commands, { view }),
    // Capture phase, so the key also leaves widgets that swallow keys, such as the terminal.
    registerCommands(
      { "workspace.focusNext": moveFocus(1), "workspace.focusPrevious": moveFocus(-1) },
      { view, capture: true },
    ),
    registerOpenFavoriteEditorCommand(view),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}

function ThreadPopoutWindow({ popout }: { readonly popout: ThreadPopout }) {
  const { threadRef, ChatView } = popout;
  const router = useRouter();
  const [popoutRouter] = useState(() => createPopoutRouter(router, popout.window));
  useNewWindowShortcut(popout.window);
  const shell = useQuietThreadShell(threadRef);
  const shellStatus = useEnvironmentShellStatus(threadRef?.environmentId ?? null);
  // An archived or deleted thread leaves the shell, so its own detail says which it was.
  const unlistedDetail = useEnvironmentThread(
    shell === null ? (threadRef?.environmentId ?? null) : null,
    shell === null ? (threadRef?.threadId ?? null) : null,
  );
  const hiddenKeys = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  const hiding = useAnyEnvironmentHiding();
  const live = isThreadRouteSnapshotAuthoritative(shellStatus);
  const visibility = popoutVisibility({
    hidden: threadRef !== null && hiddenKeys.has(threadKey(threadRef)),
    filtering: hiding,
    listed: shell !== null,
    live,
  });
  // The thread route leaves a thread for the same reasons.
  const gone =
    visibility === "clear" ||
    resolveThreadRouteRenderState({
      bootstrapComplete: live,
      serverThreadExists: shell !== null,
      serverThreadDeleted: shell?.deletedAt != null,
      unlistedThreadDetail: unlistedDetail,
      draftThreadExists: false,
    }) === "missing";
  const conceal = gone || visibility === "wait";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- release the native window's editor when the server removes or hides its thread
  useEffect(() => {
    if (gone && threadRef && useThreadPopoutStore.getState().popouts.includes(popout)) {
      selectPopoutThread(popout.window, null, null);
    }
  }, [gone, threadRef, popout]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the pop-out window's key scopes and area focus, and stops them when it closes
  useEffect(() => startPopoutWindow(popout.window), [popout.window]);
  const panelAnimations = usePanelAnimationSettings();
  const broadcasting = useBroadcastMode(popout.window);
  const title = broadcasting || conceal ? APP_DISPLAY_NAME : (shell?.title ?? APP_DISPLAY_NAME);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- update the native title without exposing a hidden thread or removing the helper marker
  useLayoutEffect(() => writeWindowTitle(popout.window, title), [popout.window, title]);
  const composerRef = useRef<ChatComposerHandle | null>(null);

  return createPortal(
    <div
      className="flex h-dvh min-h-0 flex-col bg-background text-foreground"
      data-panel-animations={panelAnimations.active ? "true" : "false"}
      style={{ "--panel-animation-duration": `${panelAnimations.durationMs}ms` } as CSSProperties}
    >
      <RouterContextProvider router={popoutRouter}>
        <OwnerWindowContext value={popout.window}>
          <PortalContainerContext value={popout.popups}>
            <ConfirmDialogHost />
            <SharedTooltipProvider>
              <WindowReloadBoundary windowId={popout.preferences.id}>
                <ThreadWindowLayout popout={popout}>
                  {threadRef && !conceal ? (
                    <ComposerHandleContext value={composerRef}>
                      <ChatView
                        key={popout.key}
                        environmentId={threadRef.environmentId}
                        threadId={threadRef.threadId}
                        routeKind="server"
                      />
                    </ComposerHandleContext>
                  ) : null}
                </ThreadWindowLayout>
              </WindowReloadBoundary>
            </SharedTooltipProvider>
          </PortalContainerContext>
        </OwnerWindowContext>
      </RouterContextProvider>
      <QuitHoldOverlay />
    </div>,
    popout.chat,
  );
}

/** Draws each popped-out thread into its window. */
export function ThreadPopoutHost() {
  const popouts = useThreadPopoutStore((state) => state.popouts);
  const primaryId = usePrimaryEnvironmentId();
  const target = useThreadRouteTarget();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remember the primary route independently of the focused pop-out
  useEffect(() => {
    if (threadPopoutsSupported && primaryId && target) rememberMainThread(primaryId, target);
  }, [primaryId, target]);
  const messages = useMessages();
  useNewWindowShortcut(window);
  const restore = useEffectEvent(
    (ref: ScopedThreadRef | null, bounds?: PopoutBounds, preferences?: WindowPreferences) => {
      // The main route can be the placeholder for a thread moved to this window.
      // ThreadRouteView keeps one editor even when that same route resumes on startup.
      return popOutThread(ref, messages, bounds, preferences);
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the native windows when a route without the app shell, such as /connect, unmounts this host
  useEffect(() => closeAllThreadPopouts, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restore and track the native window layout for this primary environment
  useEffect(() => {
    if (!threadPopoutsSupported || !primaryId) return;
    // Strict Mode replays the first mount. Do not ask Electron for an opening that cleanup
    // would cancel while its thread is still marked as opening.
    let cancelled = false;
    let stop: (() => void) | undefined;
    queueMicrotask(() => {
      if (!cancelled) stop = startPopoutSession(primaryId, useThreadPopoutStore, restore);
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [primaryId]);
  return popouts.map((popout) => <ThreadPopoutWindow key={popout.name} popout={popout} />);
}

/** What the main window shows for a thread that is open in its own window. */
export function PoppedOutThreadState({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyTitle>
          <T>This thread is in its own window</T>
        </EmptyTitle>
      </EmptyHeader>
      <EmptyContent className="flex-row justify-center">
        <Button size="sm" onClick={() => closeThreadPopout(threadRef)}>
          <T>Bring back here</T>
        </Button>
        <Button size="sm" variant="outline" onClick={() => revealThreadPopout(threadRef)}>
          <T>Show window</T>
        </Button>
      </EmptyContent>
    </Empty>
  );
}
