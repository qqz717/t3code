import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import {
  rememberMainThread,
  trackDesktopLaunch,
  takeDesktopLaunchTarget,
} from "~/mainWindowSession";
import { readComposerDraftPrompt, useComposerDraftStore } from "~/composerDraftStore";
import { closeAllThreadPopouts, openThreadPopout, useThreadPopoutStore } from "~/threadPopoutStore";
import {
  ENVIRONMENT_ID,
  type FakeDriver,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
} from "../../test/fakeEnvironment";
import { openApp } from "../../test/openApp";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it("resumes a cold launch and keeps drafts and tabs independent across ten switches and reloads", async () => {
  const main = threadWithHistory("main-work", 1);
  const first = threadWithHistory("inspection", 1);
  const second = threadWithHistory("another", 1);
  using _environment = installFakeEnvironment([main, first, second]);
  const path = `/${ENVIRONMENT_ID}/${main.id}`;
  window.localStorage.setItem("t3code:sidebar-priority-view:v1", "true");
  rememberMainThread(ENVIRONMENT_ID, {
    kind: "server",
    threadRef: scopeThreadRef(ENVIRONMENT_ID, main.id),
  });
  await using app = await openApp("/", trackDesktopLaunch);
  await expect.element(page.getByText(`Answer 0 for ${main.id}.`)).toBeVisible();
  const ref = scopeThreadRef(ENVIRONMENT_ID, first.id);
  const mainRef = scopeThreadRef(ENVIRONMENT_ID, main.id);
  useComposerDraftStore.getState().setPrompt(mainRef, "main draft");
  useComposerDraftStore.getState().setPrompt(ref, "inspection draft");
  try {
    expect(await openThreadPopout(null, () => import("./threadPopoutChat"))).toBe(true);
    const child = useThreadPopoutStore.getState().popouts.at(-1)!.window;
    const doc = child.document;
    for (let step = 0; step < 10; step++) {
      const selected = step % 2 === 0 ? first : second;
      const button = await vi.waitFor(
        () => {
          const row = doc.querySelector<HTMLButtonElement>(`nav button[title="${selected.title}"]`);
          expect(row, doc.body.innerText.slice(0, 320)).not.toBeNull();
          return row!;
        },
        { timeout: 4000 },
      );
      button.click();
      await vi.waitFor(() => expect(doc.body.innerText).toContain(`Answer 0 for ${selected.id}.`), {
        timeout: 4000,
      });
      expect(app.router.state.location.pathname).toBe(path);
      expect(useThreadPopoutStore.getState().popouts).toHaveLength(1);
    }
    const reload = (doc: Document) =>
      doc.querySelector<HTMLButtonElement>('button[aria-label="Reload"]')!;
    const mode = (owner: Document, name: string) =>
      owner.querySelector<HTMLButtonElement>(`button[aria-label^="${name}"][aria-pressed]`);
    const shortcut = (view: Window) =>
      view.dispatchEvent(
        new KeyboardEvent("keydown", {
          code: "KeyR",
          metaKey: true,
          altKey: true,
          shiftKey: true,
          cancelable: true,
        }),
      );
    await vi.waitFor(() =>
      expect(mode(doc, "In progress")?.getAttribute("aria-pressed")).toBe("true"),
    );
    mode(doc, "Completed")!.click();
    await vi.waitFor(() =>
      expect(mode(doc, "Completed")?.getAttribute("aria-pressed")).toBe("true"),
    );
    expect(doc.querySelector(`nav button[title="${first.title}"]`)).toBeNull();
    expect(mode(document, "In progress")?.getAttribute("aria-pressed")).toBe("true");
    const childBefore = reload(doc);
    const originalMain = page.getByText(`Answer 0 for ${main.id}.`).element();
    expect(shortcut(child)).toBe(false);
    await vi.waitFor(() => expect(childBefore.isConnected).toBe(false));
    await vi.waitFor(() =>
      expect(mode(doc, "Completed")?.getAttribute("aria-pressed")).toBe("true"),
    );
    expect(originalMain.isConnected).toBe(true);
    mode(doc, "In progress")!.click();
    mode(document, "Completed")!.click();
    await vi.waitFor(() =>
      expect(mode(document, "Completed")?.getAttribute("aria-pressed")).toBe("true"),
    );
    const before = reload(doc);
    const mainAnswer = page.getByText(`Answer 0 for ${main.id}.`).element();
    before.click();
    await vi.waitFor(() => expect(before.isConnected).toBe(false));
    await vi.waitFor(() => expect(doc.body.innerText).toContain(`Answer 0 for ${second.id}.`));
    expect(mainAnswer.isConnected).toBe(true);
    expect(child.closed).toBe(false);
    expect(useThreadPopoutStore.getState().popouts[0]?.window).toBe(child);
    const secondView = reload(doc);
    expect(shortcut(window)).toBe(false);
    await vi.waitFor(() => expect(mainAnswer.isConnected).toBe(false));
    await expect.element(page.getByText(`Answer 0 for ${main.id}.`)).toBeVisible();
    expect(secondView.isConnected).toBe(true);
    expect(mode(document, "Completed")?.getAttribute("aria-pressed")).toBe("true");
    expect(mode(doc, "In progress")?.getAttribute("aria-pressed")).toBe("true");
    expect(child.closed).toBe(false);
    expect(doc.body.innerText).toContain(`Answer 0 for ${second.id}.`);
    expect(readComposerDraftPrompt(mainRef)).toBe("main draft");
    expect(readComposerDraftPrompt(ref)).toBe("inspection draft");
    expect(dispatchedCommands().map((command) => command.type)).not.toContain("message.dispatch");
  } finally {
    closeAllThreadPopouts();
    window.sessionStorage.removeItem("t3code:sidebar-priority-mode:v1");
    window.localStorage.removeItem("t3code:sidebar-priority-view:v1");
    window.localStorage.removeItem("t3:main-window-thread:v1:" + ENVIRONMENT_ID);
  }
  expect(useThreadPopoutStore.getState().popouts).toHaveLength(0);
  await expect.element(page.getByText(`Answer 0 for ${main.id}.`)).toBeVisible();
}, 30000);

it("leaves an explicitly opened thread alone when a different one was saved", async () => {
  const main = threadWithHistory("main-link", 1);
  const linked = threadWithHistory("explicit-link", 1);
  using _environment = installFakeEnvironment([main, linked]);
  rememberMainThread(ENVIRONMENT_ID, {
    kind: "server",
    threadRef: scopeThreadRef(ENVIRONMENT_ID, main.id),
  });
  try {
    await using app = await openApp(`/${ENVIRONMENT_ID}/${linked.id}`, trackDesktopLaunch);
    await expect.element(page.getByText(`Answer 0 for ${linked.id}.`)).toBeVisible();
    expect(takeDesktopLaunchTarget(app.router, ENVIRONMENT_ID)).toBeNull();
  } finally {
    window.localStorage.removeItem("t3:main-window-thread:v1:" + ENVIRONMENT_ID);
  }
});
