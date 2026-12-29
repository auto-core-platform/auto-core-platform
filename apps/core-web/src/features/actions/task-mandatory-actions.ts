import { ListChecks } from "lucide-react";

import type { WorkshopTask } from "@/api/types";
import { canManageWorkshopTasks } from "./action-role-predicates";
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from "./entity-action";
import { sanitizeActionIdSegment } from "./work-order-row-actions";

export type TaskMandatoryRunContext = {
  updateMandatory: (taskId: string, isMandatory: boolean) => void | Promise<void>;
};

export type TaskMandatoryLabels = {
  action: string;
  require: (title: string) => string;
  release: (title: string) => string;
};

/**
 * AUT-3886: "required task" in Cmd+K: pick the task to make it required or optional. It runs the same mutation as
 * the checkbox on the task.
 */
export function createTaskMandatoryAction(
  tasks: ReadonlyArray<Pick<WorkshopTask, "id" | "title" | "is_mandatory">>,
  readOnly: boolean,
  labels: TaskMandatoryLabels,
): EntityActionDefinition<{ id: string }, TaskMandatoryRunContext> {
  const baseId = ENTITY_ACTION_IDS.workOrderTaskMandatory;
  return {
    id: baseId,
    kind: "run",
    label: labels.action,
    icon: ListChecks,
    isAllowed: canManageWorkshopTasks,
    isEnabled: () => !readOnly && tasks.length > 0,
    children: tasks.map((task) => ({
      id: `${baseId}.${sanitizeActionIdSegment(task.id)}`,
      label: task.is_mandatory ? labels.release(task.title) : labels.require(task.title),
      icon: ListChecks,
      run: async (_record: { id: string }, context: TaskMandatoryRunContext) => {
        await context.updateMandatory(task.id, !task.is_mandatory);
      },
    })),
    run: () => {},
  };
}
