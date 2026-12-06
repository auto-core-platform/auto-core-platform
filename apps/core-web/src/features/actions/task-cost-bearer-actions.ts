import { Receipt } from "lucide-react";

import type { CostBearer, WorkshopTask } from "@/api/types";
import { canManageWorkshopTasks } from "./action-role-predicates";
import {
  ENTITY_ACTION_IDS,
  type EntityActionDefinition,
} from "./entity-action";
import { sanitizeActionIdSegment } from "./work-order-row-actions";

export const TASK_COST_BEARERS: CostBearer[] = [
  "CUSTOMER",
  "WARRANTY",
  "GOODWILL",
  "INTERNAL",
];

export type TaskCostBearerRunContext = {
  updateCostBearer: (
    taskId: string,
    costBearer: CostBearer,
  ) => void | Promise<void>;
};

export type TaskCostBearerLabels = {
  action: string;
  bearers: Record<CostBearer, string>;
};

/**
 * AUT-640: "change who pays a task" (customer, warranty, goodwill, internal) in Cmd+K: pick the task, then the
 * cost bearer. It runs the same mutation as the select on the task and exists only while split invoicing is on.
 */
export function createTaskCostBearerAction(
  tasks: ReadonlyArray<Pick<WorkshopTask, "id" | "title" | "cost_bearer">>,
  readOnly: boolean,
  labels: TaskCostBearerLabels,
): EntityActionDefinition<{ id: string }, TaskCostBearerRunContext> {
  const baseId = ENTITY_ACTION_IDS.workOrderTaskCostBearer;
  return {
    id: baseId,
    kind: "run",
    label: labels.action,
    icon: Receipt,
    isAllowed: canManageWorkshopTasks,
    isEnabled: () => !readOnly && tasks.length > 0,
    children: tasks.map((task) => {
      const taskId = `${baseId}.${sanitizeActionIdSegment(task.id)}`;
      const current = task.cost_bearer ?? "CUSTOMER";
      return {
        id: taskId,
        label: task.title,
        icon: Receipt,
        children: TASK_COST_BEARERS.map((bearer) => ({
          id: `${taskId}.${bearer}`,
          label: labels.bearers[bearer],
          icon: Receipt,
          isEnabled: () => bearer !== current,
          run: async (
            _record: { id: string },
            context: TaskCostBearerRunContext,
          ) => {
            await context.updateCostBearer(task.id, bearer);
          },
        })),
      };
    }),
    run: () => {},
  };
}
