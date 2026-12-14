import { EnvironmentId, ThreadId, type ThreadPriority } from "@t3tools/contracts";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { makeThreadFixture } from "../../test-fixtures";
import { SidebarPriorityView } from "./SidebarPriorityView";

const local = makeThreadFixture({
  environmentId: EnvironmentId.make("local"),
  id: ThreadId.make("shared"),
  title: "Local thread",
});
const remote = makeThreadFixture({
  environmentId: EnvironmentId.make("remote"),
  id: ThreadId.make("shared"),
  title: "Remote thread",
});

function PriorityFixture({ onOpen }: { onOpen: () => void }) {
  const [priorities, setPriorities] = useState<Record<string, ThreadPriority>>({
    "local:shared": "important_urgent",
  });
  return (
    <SidebarPriorityView
      threads={[local, remote]}
      priorities={priorities}
      activeKey="local:shared"
      onOpen={onOpen}
      onMenu={() => setPriorities({})}
    />
  );
}

it("filters scoped threads and moves a cleared thread to the unset group", async () => {
  const onOpen = vi.fn();
  await using screen = await render(<PriorityFixture onOpen={onOpen} />);
  const urgent = screen.getByRole("region", { name: "Important and urgent" });
  const unset = screen.getByRole("region", { name: "Other (unset)" });
  await expect.element(urgent.getByText("Local thread")).toBeVisible();
  await expect.element(unset.getByText("Remote thread")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Filter by priority" }));
  await userEvent.click(screen.getByRole("menuitemcheckbox", { name: "Important and urgent" }));
  await userEvent.keyboard("{Escape}");
  await expect.element(unset).not.toBeInTheDocument();
  await userEvent.click(urgent.getByText("Local thread"));
  expect(onOpen).toHaveBeenCalledWith({ environmentId: "local", threadId: "shared" });
  await userEvent.click(urgent.getByRole("button", { name: "Thread actions" }));
  await expect.element(urgent).not.toBeInTheDocument();
  await expect.element(screen.getByRole("status")).toHaveTextContent("No threads found");
  await userEvent.click(screen.getByRole("button", { name: "Filter by priority" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Reset all filters" }));
  await expect.element(unset.getByText("Local thread")).toBeVisible();
});
