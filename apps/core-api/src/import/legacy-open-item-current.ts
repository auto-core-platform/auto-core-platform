import {
  ImportEntityType,
  ImportJobStatus,
  LegacyDocumentType,
  MigrationRunStatus,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';

type JobRef = {
  id: string;
  entity_type: ImportEntityType;
  status: ImportJobStatus;
  migration_run_id: string | null;
};

/**
 * Ids of the listed open-item jobs whose published snapshot is still the current one of its legal
 * entity: the run is APPLIED and its documents are not superseded by a later run.
 */
export async function findCurrentOpenItemJobIds(
  prisma: PrismaService,
  tenantId: string,
  jobs: JobRef[],
): Promise<Set<string>> {
  const candidates = jobs.filter(
    (job) =>
      job.entity_type === ImportEntityType.LEGACY_OPEN_ITEM &&
      job.status === ImportJobStatus.APPLIED &&
      job.migration_run_id !== null,
  );
  if (candidates.length === 0) {
    return new Set();
  }
  const runIds = candidates.map((job) => job.migration_run_id as string);
  const [publishedRuns, liveDocuments] = await Promise.all([
    prisma.migrationRun.findMany({
      where: {
        tenant_id: tenantId,
        id: { in: runIds },
        status: MigrationRunStatus.APPLIED,
      },
      select: { id: true },
    }),
    prisma.legacyDocument.findMany({
      where: {
        tenant_id: tenantId,
        doc_type: LegacyDocumentType.OPEN_ITEM,
        migration_run_id: { in: runIds },
        superseded_by_run_id: null,
      },
      distinct: ['migration_run_id'],
      select: { migration_run_id: true },
    }),
  ]);
  const published = new Set(publishedRuns.map((run) => run.id));
  const live = new Set(liveDocuments.map((doc) => doc.migration_run_id));
  return new Set(
    candidates
      .filter(
        (job) =>
          published.has(job.migration_run_id as string) &&
          live.has(job.migration_run_id),
      )
      .map((job) => job.id),
  );
}
