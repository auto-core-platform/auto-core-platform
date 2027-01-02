import { Prisma } from '@prisma/client';

export async function recordImportRowEntityId(
  tx: Prisma.TransactionClient,
  tenantId: string,
  jobId: string,
  rowNo: number,
  entityId: string,
): Promise<void> {
  await tx.importJobRow.update({
    where: {
      tenant_id_import_job_id_row_no: {
        tenant_id: tenantId,
        import_job_id: jobId,
        row_no: rowNo,
      },
    },
    data: { entity_id: entityId },
  });
}

export async function recordImportRowBeforeSnapshot(
  tx: Prisma.TransactionClient,
  tenantId: string,
  jobId: string,
  rowNo: number,
  beforeSnapshot: Prisma.InputJsonValue,
): Promise<void> {
  await tx.importJobRow.update({
    where: {
      tenant_id_import_job_id_row_no: {
        tenant_id: tenantId,
        import_job_id: jobId,
        row_no: rowNo,
      },
    },
    data: { before_snapshot_json: beforeSnapshot },
  });
}

/**
 * `recordImportRowEntityId` for many rows. Prisma has no update with one value per row, so the rows are written
 * again in the caller's transaction: three statements instead of one per row. Empty JSON columns keep the form the
 * dry run stored them in (see `dryRunRowWritableFields`).
 */
export async function recordImportRowEntityIds(
  tx: Prisma.TransactionClient,
  tenantId: string,
  jobId: string,
  entityIds: ReadonlyMap<number, string>,
): Promise<void> {
  const where = {
    tenant_id: tenantId,
    import_job_id: jobId,
    row_no: { in: [...entityIds.keys()] },
  };
  const rows = await tx.importJobRow.findMany({ where });
  await tx.importJobRow.deleteMany({ where });
  await tx.importJobRow.createMany({
    data: rows.map((row) => ({
      ...row,
      entity_id: entityIds.get(row.row_no) ?? row.entity_id,
      errors_json: row.errors_json ?? Prisma.JsonNull,
      warnings_json: row.warnings_json ?? Prisma.JsonNull,
      normalized_json: row.normalized_json ?? Prisma.JsonNull,
      before_snapshot_json: row.before_snapshot_json ?? Prisma.DbNull,
    })),
  });
}
