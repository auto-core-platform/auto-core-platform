import { BadRequestException } from '@nestjs/common';
import { ImportRowAction } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ImportAuditWriter } from './import-audit.writer.js';
import type { RowByRowApplyRunner } from './import-row-apply.runner.js';
import type { ImportApplyInput } from './import-type-handler.js';
import { LegacyOpenItemImportHandler } from './legacy-open-item-import.handler.js';

function makeInput(actions: ImportRowAction[]): ImportApplyInput {
  return {
    tenantId: 'tenant-1',
    actorUserId: 'user-1',
    job: { id: 'job-1', source_system: 'incadea', options_json: null },
    rows: actions.map((action, index) => ({
      id: `row-${index}`,
      row_no: index + 1,
      action,
      normalized_json: null,
    })),
  } as unknown as ImportApplyInput;
}

function makeHandler() {
  const prisma = {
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

describe('LegacyOpenItemImportHandler.apply', () => {
  it('rejects a snapshot with error rows before anything is written', async () => {
    const { handler, prisma, rowRunner } = makeHandler();

    await expect(
      handler.apply(
        makeInput([
          ImportRowAction.CREATE,
          ImportRowAction.CREATE,
          ImportRowAction.ERROR,
        ]),
      ),
    ).rejects.toMatchObject({
      response: { code: 'IMPORT_OPEN_ITEM_SNAPSHOT_HAS_ERRORS' },
    });
    await expect(
      handler.apply(makeInput([ImportRowAction.ERROR])),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.importJob.findFirst).not.toHaveBeenCalled();
    expect(prisma.migrationRun.create).not.toHaveBeenCalled();
    expect(rowRunner.run).not.toHaveBeenCalled();
  });
});
