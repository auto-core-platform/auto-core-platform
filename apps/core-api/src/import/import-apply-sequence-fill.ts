import type { Prisma } from '@prisma/client';
import type { ImportApplySequenceOrderKey } from './import-apply-sequence-order.js';

/**
 * Set-based apply_seq assignment; must run in the same transaction as DRY_RUN_DONE → APPLYING.
 *
 * AUT-4303: no self-join. A freshly inserted job has no statistics, the planner expects one row
 * and picks a quadratic nested loop. The uncorrelated sub-select builds a row_no → seq map once,
 * and every updated row looks up its own value, whatever the statistics say.
 */
export async function fillImportJobApplySequences(
  tx: Prisma.TransactionClient,
  tenantId: string,
  jobId: string,
  orderKey: ImportApplySequenceOrderKey,
): Promise<void> {
  if (orderKey === 'row_no') {
    // eslint-disable-next-line no-restricted-syntax -- AUT-623: set-based apply_seq fill; tenant_id explicit in both predicates
    await tx.$executeRaw`
      UPDATE import_job_rows r
      SET apply_seq = ((
        SELECT jsonb_object_agg(s.row_no, s.seq)
        FROM (
          SELECT row_no, ROW_NUMBER() OVER (ORDER BY row_no) AS seq
          FROM import_job_rows
          WHERE tenant_id = ${tenantId} AND import_job_id = ${jobId}
        ) s
      ) ->> r.row_no::text)::int
      WHERE r.tenant_id = ${tenantId}
        AND r.import_job_id = ${jobId}
    `;
    return;
  }
  // eslint-disable-next-line no-restricted-syntax -- AUT-623: set-based apply_seq fill; tenant_id explicit in both predicates
  await tx.$executeRaw`
    UPDATE import_job_rows r
    SET apply_seq = ((
      SELECT jsonb_object_agg(s.row_no, s.seq)
      FROM (
        SELECT row_no, ROW_NUMBER() OVER (ORDER BY (action <> 'UPDATE'::"ImportRowAction"), row_no) AS seq
        FROM import_job_rows
        WHERE tenant_id = ${tenantId} AND import_job_id = ${jobId}
      ) s
    ) ->> r.row_no::text)::int
    WHERE r.tenant_id = ${tenantId}
      AND r.import_job_id = ${jobId}
  `;
}
