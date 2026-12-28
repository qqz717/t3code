# T3 Window Helper for macOS

## Opt in

Use **Reload** or `⌘⌥⇧R` for a [single-window refresh](../../docs/user/thread-sidebar.md#reload-and-restore) without installing anything. This optional helper can also map `⌘R` to that action in eligible windows and restore supported desktop Spaces.

1. Review, build and verify the helper locally using the steps below. The desktop app does not build, install or start it.
2. Install it separately and grant Accessibility access only if you trust the build.
3. In the macOS desktop app, enable **Settings → Labs → Window IDs in titles**. It is off by default. Single-window hosts show `[T3W:main]`. Hosts with per-window name persistence use a random ID for each main window. Pop-outs have their own random IDs. These IDs remain visible while sharing your screen, including in Broadcast mode.

Turn the switch off to remove the suffixes from open windows. To stop the helper itself and prevent automatic startup, follow **Installation and control** below. Turning off title IDs leaves the helper process and its existing state in place.

This independent, optional helper works with a T3 desktop renderer that already implements a window-local reload action. It leaves the installed desktop application unchanged. This is a local-build source distribution. Use a signing identity that you control. No signing material, prebuilt binaries, runtime state or personal filesystem paths belong in the source archive.

## Dock menu on macOS

With the helper running, right-click the T3 Code (Beta) Dock icon to see marked windows on the clicked display’s current desktop. Choose a window to raise it. The list is rebuilt at each click from WindowServer membership and Accessibility titles. The helper removes the final window ID from these labels in memory. The system menu still shows the original titles.

Hold Option while right-clicking to bypass the helper. The **System Menu** entry also opens the original Dock menu for New Window, other desktops, Options and Quit. Control-click and long press keep their macOS behavior. The helper does not edit the system menu or change T3’s sidebar.

This uses a second event tap scoped to the system Dock process for secondary button down and up. Only a hit on the application item with the running T3 bundle URL is intercepted. If Accessibility omits a window or its Space is ambiguous, the custom list omits that window. With no matching windows it displays an empty row and the system menu entry. Unsupported systems keep the original right-click behavior.

## Integration

The renderer must reopen its own windows. Set the native title's final suffix to ` [T3W:main]` or ` [T3W:<uuid>]` after registering the Meta+Option+Shift+KeyR handler and initializing layout. Escape marker-like text in remote titles before adding the suffix. Persist a random UUIDv4 per secondary window, independent of the thread or session. Remove the suffix when unloading the handler. Do not mark guest pages, OAuth dialogs or web previews.

The helper checks the Beta executable path, bundle ID, pinned signing leaf, process, standard window and suffix. A PID-specific active event tap rewrites plain Command+physical-R in place. It checks foreground ownership and the focused accessibility hierarchy, rejecting edit controls, unknown roles, nested web areas and other processes. The role filter cannot identify every custom editor, terminal or guest view that exposes the same accessibility hierarchy as the host. A skipped event retains the native app's behavior, which may include a full reload. The existing manual shortcut remains available.

## Build and verify

Use macOS, Xcode Command Line Tools and Python 3. Choose a stable code-signing identity from `security find-identity -v -p codesigning`. Check that the installed Beta at `/Applications/T3 Code (Beta).app` is the copy you intend to trust before building. The build pins that copy's signing leaf. It cannot independently certify the vendor. Inspect identities locally and do not commit the resulting artifacts.

```sh
export SIGN_IDENTITY='<40 hexadecimal digits for the chosen identity>'
bash package.sh release
bash verify.sh release
```

Use a fresh output name for each build. The build uses the current Mac's architecture, enables the hardened runtime, signs without a timestamp and emits a manifest. The signed bundle's ID and signing identity determine its designated requirement. Use the same identity across updates. Compare both builds with `codesign -dr -` and verify each against the other's requirement. macOS decides whether existing privacy grants carry over. See [Apple TN3127](https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements/). This local package has no distribution notarization.

Verification checks source and package hashes, copies the signed bundle to a private simulated home and verifies the existing copy on a second deployment, rejects a bad manifest and runs the copy with `--doctor`. It never registers the agent. The integration test needs an Aqua session with two ordinary desktops on one managed display. It reports a skip if unsuitable. Two physical screens sharing desktop Spaces also exercise cross-screen restoration. The transparent synthetic windows ignore clicks and do not activate. Separate fixture processes exchange geometry through pipes. Tests confirm Space membership via WindowServer, compare the foreground process and active desktop at checkpoints and dispatch synthetic keyboard events in-process. They do not request access, drive the installed app, or test real AX writes, the PID tap or Electron shortcut precedence.

## Installation and control

Only deploy a build after reviewing its code, signature, verification log and the printed SHA-256 of bundle.sha256. Retain the approved digest independently. The deployment script checks integrity against this digest, never re-signs, never starts anything, and refuses differing existing files. It accepts one of these modes.

```sh
python3 -I -B deploy.py release "$APPROVED_MANIFEST_SHA256" --stage sample
python3 -I -B deploy.py release "$APPROVED_MANIFEST_SHA256" --install
```

The first command writes under the project's tmp/sample. The second explicitly installs to the current account in `~/Library/Application Support/T3WindowHelper/` and `~/Library/LaunchAgents/local.t3-window-helper.plist`. RunAtLoad takes effect on a later login or explicit bootstrap. An upgrade needs a separate backup and replacement of an older bundle. Preserve private state and verify the new signing requirement first.

Grant **Accessibility** to the fixed installed T3WindowHelper.app in System Settings if you decide to use it. The helper waits without a prompt and detaches on revocation. It calls AXIsProcessTrusted and attempts the PID tap only after AX approval. It neither requests nor gates on Input Monitoring or synthetic-event access. Apple's [CGPreflightListenEventAccess](<https://developer.apple.com/documentation/coregraphics/cgpreflightlisteneventaccess()>) is a query for listening access. It does not itself request permission or establish that an active tap will work. If macOS rejects the tap, the original shortcut remains unchanged. No screen recording, global hotkey, event injection, SIP change or TCC modification is used.

For a separately approved manual start, use `launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/local.t3-window-helper.plist"`. To stop and prevent future automatic starts, run `launchctl disable "gui/$(id -u)/local.t3-window-helper"` followed by `launchctl bootout "gui/$(id -u)/local.t3-window-helper"` if running. To resume, enable the same label before bootstrap. The agent has no KeepAlive policy.

## Storage and limits

The helper keeps historical window IDs without automatic pruning. If a write would exceed the 1 MiB limit for `windows.json`, it leaves the last saved file intact. Later changes to window positions or Spaces may then be lost. This limit applies only to the helper’s layout file.

The helper samples every 750 ms. Only window IDs from the suffix, Space and screen identities, screen origin and frame geometry in points are saved to private windows.json. State format 2 requires a private directory and private file. The old experimental format is rejected without overwrite. No window titles, URLs, typed text, session data or keystrokes are persisted. Fast changes just before closing may miss a sample. Restarting the helper can reapply a saved layout.

On the tested shared display configuration, the ordinary default Main desktop reports an empty UUID with ID 1. The helper maps that specific case to a stable local label. Other unnamed desktops are skipped. If Electron enforces a wider frame, the helper accepts up to 128 extra points only on the requested screen with the original position and height within two points. Later samples can save the actual width.

Space restoration uses unsupported SkyLight interfaces restricted to the tested macOS 27.2.1 version and checked selectors. Other versions leave layout alone. A changed app signing certificate prevents attachment until a new trusted build. Only unique ordinary desktop membership and reachable frames qualify. Displays are matched by UUID and origin. Missing screens, ambiguous windows, stale Spaces, minimized windows and fullscreen windows are skipped. A normal frame move must establish ownership on the target display before a same-display Space request can be made. Separate-Spaces-per-display configurations can fail if the new membership is delayed. A partial frame change can remain if AX fails or the asynchronous move is rejected. Saved state is preserved in that case. The helper never creates, switches or destroys desktops.
