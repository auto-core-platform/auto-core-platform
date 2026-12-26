import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export const WORKSHOP_TASK_NOTES_STALE_CODE = 'WORKSHOP_TASK_NOTES_STALE';

/** Far above any typed note: notes can be long (imports), and a tighter cap would block saving over them. */
export const EXPECTED_TASK_NOTES_MAX_LENGTH = 100_000;

/** The notes to write and the notes the client last saw; without the latter nothing is compared. */
export type TaskNotesChange = {
  next: string | null | undefined;
  expected: string | null | undefined;
};

/** The screen shows NULL and '' alike as an empty field, so both count as the same notes. */
function notesAre(value: string | null): Prisma.WorkshopTaskWhereInput {
  if (value) return { mechanic_notes: value };
  return { OR: [{ mechanic_notes: null }, { mechanic_notes: '' }] };
}

/**
 * Guard for the `where` of a task write, so check and write are one statement (AUT-4382). Notes that already read as
 * the new text also pass: a repeated request after a lost answer loses nothing.
 */
export function expectedTaskNotesWhere({
  next,
  expected,
}: TaskNotesChange): Prisma.WorkshopTaskWhereInput {
  if (next === undefined || expected === undefined) return {};
  return { AND: [{ OR: [notesAre(expected), notesAre(next)] }] };
}

/** After a write matched no row: 409 when the task still exists but holds other notes than the client knew. */
export async function assertTaskNotesNotStale(
  client: Pick<Prisma.TransactionClient, 'workshopTask'>,
  scope: Prisma.WorkshopTaskWhereInput & { id: string; tenant_id: string },
  change: TaskNotesChange,
): Promise<void> {
  const guard = expectedTaskNotesWhere(change);
  if (!guard.AND) return;
  const select = { id: true };
  if (!(await client.workshopTask.findFirst({ where: scope, select }))) return;
  const unchanged = await client.workshopTask.findFirst({
    where: { ...scope, ...guard },
    select,
  });
  if (unchanged) return;
  throw new ConflictException({
    code: WORKSHOP_TASK_NOTES_STALE_CODE,
    message: 'The mechanic notes were changed since they were loaded.',
  });
}
