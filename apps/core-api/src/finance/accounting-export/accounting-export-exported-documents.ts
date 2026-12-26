import type { PrismaService } from '../../prisma/prisma.service.js';
import { manifestKey, readManifest } from './accounting-export-manifest.js';

/** Latest export of a document: when, and the content hash written then. */
export type ExportedDocument = { exportedAt: string; snapshotHash?: string };

/**
 * Documents of the runs that overlap the period, keyed by kind and id. A
 * document's date lies inside the period of every run that exported it.
 */
export async function loadExportedDocuments(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
): Promise<Map<string, ExportedDocument>> {
  const runs = await prisma.accountingExport.findMany({
    where: {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      withdrawn_at: null,
      date_from: { lte: dateTo },
      date_to: { gte: dateFrom },
    },
    select: { createdAt: true, document_manifest: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const exported = new Map<string, ExportedDocument>();
  for (const run of runs) {
    for (const entry of readManifest(run.document_manifest)) {
      exported.set(manifestKey(entry), {
        exportedAt: run.createdAt.toISOString(),
        snapshotHash: entry.snapshotHash,
      });
    }
  }
  return exported;
}
