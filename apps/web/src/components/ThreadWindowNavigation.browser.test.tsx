import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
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

it("switches between ten selections in a new window while the main route and drafts stay put", async () => {
  const main = threadWithHistory("main-work", 1);
  const first = threadWithHistory("inspection", 1);
  const second = threadWithHistory("another", 1);
  using _environment = installFakeEnvironment([main, first, second]);
  const path = `/${ENVIRONMENT_ID}/${main.id}`;
  await using app = await openApp(path);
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
    const before = reload(doc);
    const mainAnswer = page.getByText(`Answer 0 for ${main.id}.`).element();
    before.click();
    await vi.waitFor(() => expect(before.isConnected).toBe(false));
    await vi.waitFor(() => expect(doc.body.innerText).toContain(`Answer 0 for ${second.id}.`));
    expect(mainAnswer.isConnected).toBe(true);
    expect(child.closed).toBe(false);
    expect(useThreadPopoutStore.getState().popouts[0]?.window).toBe(child);
    const secondView = reload(doc);
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        code: "KeyR",
        metaKey: true,
        altKey: true,
        shiftKey: true,
        cancelable: true,
      }),
    );
    await vi.waitFor(() => expect(mainAnswer.isConnected).toBe(false));
    await expect.element(page.getByText(`Answer 0 for ${main.id}.`)).toBeVisible();
    expect(secondView.isConnected).toBe(true);
    expect(child.closed).toBe(false);
    expect(doc.body.innerText).toContain(`Answer 0 for ${second.id}.`);
    expect(readComposerDraftPrompt(mainRef)).toBe("main draft");
    expect(readComposerDraftPrompt(ref)).toBe("inspection draft");
    expect(dispatchedCommands().map((command) => command.type)).not.toContain("message.dispatch");
  } finally {
    closeAllThreadPopouts();
  }
  expect(useThreadPopoutStore.getState().popouts).toHaveLength(0);
  await expect.element(page.getByText(`Answer 0 for ${main.id}.`)).toBeVisible();
}, 30000);
