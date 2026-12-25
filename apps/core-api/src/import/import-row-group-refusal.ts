import { ImportRowAction, type Prisma } from '@prisma/client';
import {
  ImportRowGroupError,
  type RowApplyError,
} from './import-apply.errors.js';

/**
 * Marks the other rows an `ImportRowGroupError` refuses, one statement per distinct error, and returns their numbers.
 * The runner marks the failed row itself, because it may move the worker cursor with it.
 */
export async function refuseRowsOfGroup(
  client: Pick<Prisma.TransactionClient, 'importJobRow'>,
  tenantId: string,
  jobId: string,
  error: unknown,
): Promise<number[]> {
  if (!(error instanceof ImportRowGroupError)) return [];
  const groups = new Map<string, { error: RowApplyError; rowNos: number[] }>();
  for (const other of error.others) {
    const key = JSON.stringify(other.error);
    const group = groups.get(key) ?? { error: other.error, rowNos: [] };
    group.rowNos.push(other.rowNo);
    groups.set(key, group);
  }
  for (const { error: issue, rowNos } of groups.values()) {
    await client.importJobRow.updateMany({
      where: {
        tenant_id: tenantId,
        import_job_id: jobId,
        row_no: { in: rowNos },
      },
      data: { action: ImportRowAction.ERROR, errors_json: [issue] },
    });
  }
  return error.others.map((other) => other.rowNo);
}
