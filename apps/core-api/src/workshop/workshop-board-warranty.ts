import { CostBearer } from '@prisma/client';

type BearerTask = {
  cost_bearer?: CostBearer | null;
  line_items: Array<{ cost_bearer?: CostBearer | null }>;
};

/** AUT-3741: a warranty order has a task, or a single line, that the warranty pays. */
export function isWarrantyOrder(tasks: BearerTask[]): boolean {
  return tasks.some(
    (task) =>
      task.cost_bearer === CostBearer.WARRANTY ||
      task.line_items.some((li) => li.cost_bearer === CostBearer.WARRANTY),
  );
}
