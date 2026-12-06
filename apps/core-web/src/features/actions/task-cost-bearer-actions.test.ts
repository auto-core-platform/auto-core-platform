import { describe, expect, it, vi } from "vitest";

import { accessForRole } from "@/access/test-access";
import {
  ENTITY_ACTION_IDS,
  resolveEntityActionChildren,
} from "./entity-action";
import { createTaskCostBearerAction } from "./task-cost-bearer-actions";

const labels = {
  action: "Cost bearer",
  bearers: {
    CUSTOMER: "Customer",
    WARRANTY: "Warranty",
    GOODWILL: "Goodwill",
    INTERNAL: "Internal",
  },
};
const tasks = [
  { id: "task-1", title: "Brakes", cost_bearer: "WARRANTY" as const },
  { id: "task-2", title: "Oil" },
];

describe("createTaskCostBearerAction (AUT-640)", () => {
  it("lists every task, then every cost bearer except the current one, and runs the update", async () => {
    const action = createTaskCostBearerAction(tasks, false, labels);
    const updateCostBearer = vi.fn();
    const context = { updateCostBearer };
    const record = { id: "wo-1" };

    const taskChildren =
      resolveEntityActionChildren(action.children, record, context) ?? [];
    expect(taskChildren.map((child) => [child.id, child.label])).toEqual([
      [`${ENTITY_ACTION_IDS.workOrderTaskCostBearer}.task1`, "Brakes"],
      [`${ENTITY_ACTION_IDS.workOrderTaskCostBearer}.task2`, "Oil"],
    ]);
    const leaves =
      resolveEntityActionChildren(taskChildren[0]?.children, record, context) ??
      [];
    expect(
      leaves.map((leaf) => [leaf.label, leaf.isEnabled?.(record)]),
    ).toEqual([
      ["Customer", true],
      ["Warranty", false],
      ["Goodwill", true],
      ["Internal", true],
    ]);
    await leaves[2]?.run?.(record, context);
    expect(updateCostBearer).toHaveBeenCalledWith("task-1", "GOODWILL");
  });

  it("is closed to roles that cannot manage tasks and while the order is locked", () => {
    const action = createTaskCostBearerAction(tasks, false, labels);
    expect(action.isAllowed(accessForRole("ADMIN"))).toBe(true);
    expect(action.isAllowed(accessForRole("TECH"))).toBe(false);
    expect(
      createTaskCostBearerAction(tasks, true, labels).isEnabled({ id: "wo-1" }),
    ).toBe(false);
  });
});
