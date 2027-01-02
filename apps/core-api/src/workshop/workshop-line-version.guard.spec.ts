import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * AUT-4693: an order screen that is still open deletes a line it does not know, unless the server raised the task's
 * `line_items_version` with the new line. Every place that adds a line is listed here with the file that raises it.
 * A new place fails this test: raise the version in the same transaction, then list it.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));

const ADDS_LINE =
  /workshopTaskLineItem\s*\.\s*(?:create|createMany|createManyAndReturn|upsert)\s*\(|\bline_items\s*:\s*\{\s*(?:create|createMany|upsert|connectOrCreate)\b|INSERT\s+INTO\s+"?workshop_task_line_items|(?<!function )\bcreateNewTaskLineItems\s*\(/gi;

const RAISES_VERSION =
  /line_items_version\s*:\s*\{\s*increment|\bincrementTaskLineItemsVersion\s*\(/;

/**
 * File → number of places that add a line, and the file that raises the version for them ('new order': the order or
 * task is created in the same transaction, so no screen holds a version).
 */
const KNOWN: Record<string, [places: number, raisedIn: string]> = {
  'import/open-workshop-order-import.apply-order-lines.ts': [1, 'self'],
  'loaner-vehicles/loaner-charge.helpers.ts': [1, 'self'],
  'loaner-vehicles/loaner-vehicles.service.ts': [1, 'self'],
  'mechanic/mechanic-execution.service.ts': [1, 'self'],
  'pending-action-executor/pending-action-executor.line-item.ts': [1, 'self'],
  // The receipt that follows in the same transaction raises the version of the job's task.
  'purchase/direct-receipt/direct-receipt.job.ts': [
    1,
    'purchase/purchase-receipt.service.ts',
  ],
  // Undo of a replacement: the undo raises the version of every task it restored.
  'purchase/purchase-replacement.core-lines.ts': [
    1,
    'purchase/purchase-replacement.undo.ts',
  ],
  'purchase/purchase-replacement.demand.ts': [1, 'self'],
  'standard-fee/standard-fee.sync.ts': [1, 'self'],
  'tyre-storage/tyre-storage-fee.helpers.ts': [1, 'self'],
  'vehicle-stock/lines/vehicle-sale-internal-order.service.ts': [
    1,
    'vehicle-stock/lines/vehicle-sale-internal-order.ts',
  ],
  // Loaner line of an order created in the same transaction.
  'workshop/workshop-booking-package.service.ts': [1, 'new order'],
  'workshop/workshop-catalog-line.service.ts': [1, 'self'],
  // Core charge of a part line: every caller adds or changes that part line and raises the version there.
  'workshop/workshop-core-lines.ts': [1, 'workshop/workshop-task.helpers.ts'],
  'workshop/workshop-core-line.service.ts': [1, 'self'],
  // AUT-4061: the copy of a line.
  'workshop/workshop-line-sort.ts': [1, 'self'],
  // AUT-3202: the time lines of stopped work; the abort raises every task's version afterwards.
  'workshop/workshop-order-abort.time.ts': [
    1,
    'workshop/workshop-order-abort.helpers.ts',
  ],
  'workshop/workshop-package-line.service.ts': [1, 'self'],
  // Lines of tasks created in the same transaction: no screen holds a version of them.
  'workshop/workshop-position-plan.service.ts': [1, 'new order'],
  // The bulk insert itself; its callers are counted by name.
  'workshop/workshop-task-line-items.helpers.ts': [
    1,
    'workshop/workshop-task.helpers.ts',
  ],
  'workshop/workshop-task.helpers.ts': [1, 'self'],
};

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      // Seeds and test fixtures write data that no screen holds yet.
      return relative(SRC, path) === 'prisma' ? [] : sourceFiles(path);
    }
    return /(?<!\.spec|\.spec\.support)\.ts$/.test(entry.name) ? [path] : [];
  });
}

const read = (file: string) => readFileSync(join(SRC, file), 'utf8');

const placesByFile = new Map(
  sourceFiles(SRC).flatMap((path) => {
    const file = relative(SRC, path).split('\\').join('/');
    const places = read(file).match(ADDS_LINE)?.length ?? 0;
    return places > 0 ? [[file, places] as const] : [];
  }),
);

describe('new order lines raise the line version (AUT-4693)', () => {
  it('knows every place on the server that adds an order line', () => {
    expect(Object.fromEntries(placesByFile)).toEqual(
      Object.fromEntries(
        Object.entries(KNOWN).map(([file, [places]]) => [file, places]),
      ),
    );
  });

  it.each(
    Object.entries(KNOWN).filter(
      ([, [, raisedIn]]) => raisedIn !== 'new order',
    ),
  )('%s raises the version', (file, [, raisedIn]) => {
    expect(read(raisedIn === 'self' ? file : raisedIn)).toMatch(RAISES_VERSION);
  });

  it.each([
    'tx.workshopTaskLineItem.create({ data })',
    'db.workshopTaskLineItem\n  .createMany({ data })',
    'workshopTask.create({ data: { line_items: { create: [] } } })',
    'await createNewTaskLineItems(tx, tenantId, taskId, items)',
  ])('recognises %s as a new line', (code) => {
    expect(code.match(ADDS_LINE)).toHaveLength(1);
  });
});
