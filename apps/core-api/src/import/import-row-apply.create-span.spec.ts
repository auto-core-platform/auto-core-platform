import { afterEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import { ImportEntityType, ImportRowAction, Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { IMPORT_ROW_TX_MAX_ATTEMPTS } from './import.constants.js';
import { applyCreateRowsTogether } from './import-row-apply.create-span.js';
import type { ImportApplyRow } from './import-type-handler.js';
import { ImportWorkerLeaseLostError } from './import-worker.errors.js';

const LEASE = 'lease-1';

const rows: ImportApplyRow[] = [1, 2].map((rowNo) => ({
  row_no: rowNo,
  apply_seq: rowNo,
  action: ImportRowAction.CREATE,
  entity_id: null,
  external_id: `H${rowNo}`,
  normalized_json: { external_id: `H${rowNo}` },
}));

const prismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('refused', {
    code,
    clientVersion: 'test',
  });

/** `written` is how many rows of the span have a record id in the database. */
function setup(written = 0) {
  const job = {
    id: 'job-1',
    options_json: {
      // Rows that are retried lie below the cursor.
      worker: { lease_token: LEASE, last_committed_apply_seq: 0 },
    },
    totals_json: { rows: 5, create: 0, update: 0, skip: 0, error: 0 },
  };
  const tx = {
    importJob: {
      findFirst: vi.fn(async () => job),
      update: vi.fn(async (_args: { data: Record<string, unknown> }) => job),
    },
    externalIdMapping: {
      findMany: vi.fn(async (): Promise<Array<{ id: string }>> => []),
    },
    importJobRow: {
      findMany: vi.fn(async () =>
        rows.map(({ row_no }) => ({
          row_no,
          entity_id: null,
          errors_json: null,
          warnings_json: null,
          normalized_json: {},
          before_snapshot_json: null,
        })),
      ),
      deleteMany: vi.fn(async () => ({ count: 2 })),
      createMany: vi.fn(
        async (_args: { data: Array<Record<string, unknown>> }) => ({
          count: 2,
        }),
      ),
    },
  };
  const prisma = {
    $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<void>) =>
      fn(tx),
    ),
    importJobRow: { count: vi.fn(async () => written) },
  };
  const createRows = vi.fn(
    async (): Promise<ReadonlyMap<number, string>> =>
      new Map([
        [1, 'doc-1'],
        [2, 'doc-2'],
      ]),
  );
  const totals = { rows: 5, create: 0, update: 0, skip: 0, error: 0 };
  const apply = (applyRows = rows) =>
    applyCreateRowsTogether(
      {
        logger: new Logger('test'),
        prisma: prisma as unknown as PrismaService,
      },
      {
        tenantId: 't1',
        job: { id: 'job-1', source_system: 'src', options_json: {} },
        rows: applyRows,
        actorUserId: 'u1',
        effectiveOptions: {},
        preparation: { vendor: null },
      },
      ImportEntityType.LEGACY_INVOICE,
      createRows,
      applyRows,
      totals,
      { useApplySequence: true, leaseToken: LEASE, maxApplySeq: 5 },
    );
  return { tx, prisma, createRows, totals, apply };
}

describe('applyCreateRowsTogether', () => {
  afterEach(() => vi.restoreAllMocks());

  it('commits records, row ids, cursor and totals in one transaction', async () => {
    const { tx, prisma, totals, apply } = setup();

    await expect(apply()).resolves.toBe(true);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(totals.create).toBe(2);
    expect(tx.importJobRow.createMany.mock.calls[0][0].data).toEqual([
      expect.objectContaining({
        row_no: 1,
        entity_id: 'doc-1',
        errors_json: Prisma.JsonNull,
        before_snapshot_json: Prisma.DbNull,
      }),
      expect.objectContaining({ row_no: 2, entity_id: 'doc-2' }),
    ]);
    expect(tx.importJob.update.mock.calls[0][0].data).toMatchObject({
      options_json: { worker: { last_committed_apply_seq: 2 } },
    });
  });

  it.each([
    ['an external id is already mapped', [{ id: 'm1' }], rows],
    ['two rows share an external id', [], [rows[0], { ...rows[0], row_no: 2 }]],
  ])(
    'leaves the rows to the row-by-row path when %s',
    async (_name, mapped, applyRows) => {
      const { tx, createRows, totals, apply } = setup();
      tx.externalIdMapping.findMany.mockResolvedValue(mapped);

      await expect(apply(applyRows)).resolves.toBe(false);

      expect(createRows).not.toHaveBeenCalled();
      expect(totals.create).toBe(0);
    },
  );

  it('leaves the rows to the row-by-row path when the database refuses one', async () => {
    const { tx, createRows, totals, apply } = setup();
    createRows.mockRejectedValue(prismaError('P2002'));

    await expect(apply()).resolves.toBe(false);

    expect(createRows).toHaveBeenCalledTimes(1);
    expect(tx.importJob.update).not.toHaveBeenCalled();
    expect(totals.create).toBe(0);
  });

  it('does not take retried rows below the cursor for written ones', async () => {
    const { tx, createRows, totals, apply } = setup();
    tx.importJob.findFirst.mockResolvedValue({
      id: 'job-1',
      options_json: {
        worker: { lease_token: LEASE, last_committed_apply_seq: 5 },
      },
      totals_json: { rows: 5, create: 3, update: 0, skip: 0, error: 0 },
    });
    createRows.mockRejectedValue(prismaError('P2003'));

    await expect(apply()).resolves.toBe(false);

    expect(totals.create).toBe(0);
  });

  it('tries the set again after a write conflict', async () => {
    const { createRows, totals, apply } = setup();
    createRows.mockRejectedValueOnce(prismaError('P2034'));

    await expect(apply()).resolves.toBe(true);

    expect(createRows).toHaveBeenCalledTimes(2);
    expect(totals.create).toBe(2);
  });

  it('warns and leaves the rows to the row-by-row path when every attempt ends in a write conflict', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const { createRows, totals, apply } = setup();
    createRows.mockRejectedValue(prismaError('P2034'));

    await expect(apply()).resolves.toBe(false);

    expect(createRows).toHaveBeenCalledTimes(IMPORT_ROW_TX_MAX_ATTEMPTS);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('written one by one jobId=job-1'),
    );
    expect(totals.create).toBe(0);
  });

  it('counts the set and writes nothing again when a lost answer hid its commit', async () => {
    const { createRows, totals, apply } = setup(2);
    createRows.mockRejectedValue(prismaError('P2034'));

    await expect(apply()).resolves.toBe(true);

    expect(createRows).toHaveBeenCalledTimes(1);
    expect(totals.create).toBe(2);
  });

  it.each([
    ['a lost lease', new ImportWorkerLeaseLostError()],
    ['an error that is not about a row', new Error('disk full')],
  ])('passes on %s', async (_name, error) => {
    const { createRows, apply } = setup();
    createRows.mockRejectedValue(error);

    await expect(apply()).rejects.toBe(error);

    expect(createRows).toHaveBeenCalledTimes(1);
  });
});
