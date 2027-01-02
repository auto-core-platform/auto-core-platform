import { describe, expect, it, vi } from 'vitest';
import { ImportJobStatus, ImportRowAction } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ImportAuditWriter } from './import-audit.writer.js';
import type { RowByRowApplyRunner } from './import-row-apply.runner.js';
import type { ImportApplyInput } from './import-type-handler.js';
import { PartImportHandler } from './part-import.handler.js';

describe('PartImportHandler apply', () => {
  it('links supersession from every persisted row after the job is applied', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      importJobRow: {
        findMany: vi.fn().mockResolvedValue([
          {
            row_no: 1,
            apply_seq: 1,
            action: ImportRowAction.CREATE,
            entity_id: 'item-old',
            external_id: 'P-OLD',
            normalized_json: {
              external_id: 'P-OLD',
              superseded_by_external_id: 'P-NEW',
            },
          },
        ]),
      },
      externalIdMapping: {
        findMany: vi.fn().mockResolvedValue([
          { external_id: 'P-OLD', entity_id: 'item-old' },
          { external_id: 'P-NEW', entity_id: 'item-new' },
        ]),
      },
      $transaction: vi.fn((fn: (tx: unknown) => Promise<void>) =>
        fn({ catalogItem: { updateMany } }),
      ),
    };
    const rowRunner = {
      run: vi.fn().mockResolvedValue({ status: ImportJobStatus.APPLIED }),
    };
    const handler = new PartImportHandler(
      prisma as unknown as PrismaService,
      {} as ImportAuditWriter,
      rowRunner as unknown as RowByRowApplyRunner,
    );

    await handler.apply({
      tenantId: 'tenant-1',
      job: { id: 'job-1', source_system: 'synthetic', options_json: {} },
      actorUserId: 'user-1',
      rows: [],
      effectiveOptions: {},
      preparation: { vendor: null },
    } satisfies ImportApplyInput);

    expect(prisma.importJobRow.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ import_job_id: 'job-1' }),
      }),
    );
    expect(updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: 'item-old' },
      data: { superseded_by_id: 'item-new' },
    });
  });
});
