import type { MechanicFindingProposeService } from '../mechanic/mechanic-finding-propose.service.js';
import { coerceMechanicFindingApplyInput } from '../mechanic/mechanic-finding-payload.util.js';
import type { WorkshopTaskService } from '../workshop/workshop-task.service.js';

type MechanicFindingDeps = {
  mechanicFindingPropose: MechanicFindingProposeService;
  workshopTasks: WorkshopTaskService;
};

/** AUT-4825: an accepted text-only finding becomes a task of its own, in the approval transaction. */
export async function applyMechanicFinding(
  deps: MechanicFindingDeps,
  input: unknown,
  executionContext?: Record<string, unknown>,
) {
  if (executionContext?.create_finding_task !== true) {
    return deps.mechanicFindingPropose.applyAcknowledgment(
      input,
      executionContext,
    );
  }
  const finding = coerceMechanicFindingApplyInput(input);
  // First: it locks the tasks and refuses with a reason. A later failure rolls the task back.
  const task = await deps.workshopTasks.createTask(
    finding.workshop_order_id,
    { title: finding.description.replace(/\s+/g, ' ').trim() },
    { fromFinding: { sourceTaskId: finding.workshop_task_id } },
  );
  const applied = await deps.mechanicFindingPropose.applyAcknowledgment(
    input,
    executionContext,
    { ignoreLineVersion: true },
  );
  return {
    ...applied,
    id: task.id,
    entityId: task.id,
    created_task_id: task.id,
  };
}
