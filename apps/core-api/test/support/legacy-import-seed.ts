import type { PrismaService } from '../../src/prisma/prisma.service.js';

/** A migration run and its open-item import job, the parents every seeded legacy document needs. */
export async function seedLegacyOpenItemImport(
  prisma: PrismaService,
  source: { tenant_id: string; source_system: string },
  run: {
    legal_entity_id: string;
    cutover_date: Date;
    status?: 'DRY_RUN_DONE' | 'APPLIED';
  },
) {
  const migrationRun = await prisma.migrationRun.create({
    data: {
      ...source,
      ...run,
      name: 'Synthetic migration',
      manifest_json: {},
      manifest_sha256: '0'.repeat(64),
    },
  });
  const job = await prisma.importJob.create({
    data: {
      ...source,
      entity_type: 'LEGACY_OPEN_ITEM',
      file_name: 'legacy.csv',
      file_sha256: '0'.repeat(64),
      mapping_json: {},
      options_json: {},
      totals_json: {},
    },
  });
  return { run: migrationRun, job };
}
