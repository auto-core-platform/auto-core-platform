import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ImportAuditWriter } from './import-audit.writer.js';
import type { RowByRowApplyRunner } from './import-row-apply.runner.js';
import { LegacyOpenItemImportHandler } from './legacy-open-item-import.handler.js';

const PREPARE_INPUT = {
  tenantId: 'tenant-1',
  job: { id: 'job-1', source_system: 'incadea', options_json: null },
  rows: [],
  effectiveOptions: {},
};

function makeHandler(storedErrorRows: number) {
  const prisma = {
    importJobRow: { count: jest.fn().mockResolvedValue(storedErrorRows) },
    importJob: { findFirst: jest.fn() },
    migrationRun: { create: jest.fn() },
  };
  const rowRunner = { run: jest.fn() };
  const handler = new LegacyOpenItemImportHandler(
    prisma as unknown as PrismaService,
    {} as ImportAuditWriter,
    rowRunner as unknown as RowByRowApplyRunner,
  );
  return { handler, prisma, rowRunner };
}

describe('LegacyOpenItemImportHandler.prepareApply', () => {
  it.each([1, 3])(
    'refuses a job with %i stored error rows before it is locked, whatever batch is passed',
    async (storedErrorRows) => {
      const { handler, prisma, rowRunner } = makeHandler(storedErrorRows);

      const attempt = handler.prepareApply(PREPARE_INPUT);

      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toMatchObject({
        response: { code: 'IMPORT_OPEN_ITEM_SNAPSHOT_HAS_ERRORS' },
      });
      expect(prisma.importJobRow.count).toHaveBeenCalledWith({
        where: {
          tenant_id: 'tenant-1',
          import_job_id: 'job-1',
          action: 'ERROR',
        },
      });
      expect(prisma.migrationRun.create).not.toHaveBeenCalled();
      expect(rowRunner.run).not.toHaveBeenCalled();
    },
  );

  it('lets a job without error rows through', async () => {
    const { handler } = makeHandler(0);

    await expect(handler.prepareApply(PREPARE_INPUT)).resolves.toEqual({
      vendor: null,
    });
  });
});
