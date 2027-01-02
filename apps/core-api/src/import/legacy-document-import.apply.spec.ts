import { describe, expect, it, vi } from 'vitest';
import { ImportEntityType, ImportRowAction, type Prisma } from '@prisma/client';
import { ApplyRowStaleError } from './import-apply.errors.js';
import type { ImportAuditWriter } from './import-audit.writer.js';
import type { ImportApplyRow } from './import-type-handler.js';
import {
  applyLegacyDocumentImportRow,
  createLegacyDocumentImportRows,
} from './legacy-document-import.apply.js';
import {
  LEGACY_DOC_MAPPING,
  LEGACY_LINE_MAPPING,
  legacyDocRecord,
  legacyLineRecord,
} from './legacy-document-import.fixture.js';
import {
  planLegacyDocumentRow,
  planLegacyLineRow,
  type LegacyPlanContext,
} from './legacy-document-import.plan.js';

const ctxPlan: LegacyPlanContext = {
  entityType: ImportEntityType.LEGACY_INVOICE,
  documents: new Map([
    [
      'H001',
      { id: 'doc-1', payload_sha256: 'x', detail_level: 'LINES', lines: [] },
    ],
  ]),
  customerIds: new Map([['C001', 'cust-1']]),
  vehicleIds: new Map([['V001', 'veh-1']]),
  sites: new Map([['S1', { id: 'site-1', legal_entity_id: 'le-1' }]]),
  soleLegalEntityId: null,
  correctedInvoices: new Map(),
  seenExternalIds: new Map(),
  seenLineKeys: new Map(),
};

function toApplyRow(plan: {
  action: ImportRowAction;
  external_id: string | null;
  normalized: unknown;
}): ImportApplyRow {
  return {
    row_no: 2,
    action: plan.action,
    entity_id: null,
    external_id: plan.external_id,
    normalized_json: plan.normalized as Prisma.JsonValue,
  };
}

function fakeTx(country: 'AT' | 'DE' = 'AT') {
  return {
    legalEntity: {
      findFirst: vi.fn().mockResolvedValue({ country_iso: country }),
    },
    legacyDocument: {
      create: vi.fn().mockResolvedValue({ id: 'doc-new' }),
      findFirst: vi.fn().mockResolvedValue({ id: 'doc-1' }),
    },
    legacyDocumentLine: { create: vi.fn().mockResolvedValue({}) },
    externalIdMapping: { create: vi.fn().mockResolvedValue({}) },
    importJobRow: { update: vi.fn().mockResolvedValue({}) },
  };
}

const writer = { writeEntityAudit: vi.fn() } as unknown as ImportAuditWriter;
const apply = (tx: ReturnType<typeof fakeTx>, row: ImportApplyRow) =>
  applyLegacyDocumentImportRow(
    tx as unknown as Prisma.TransactionClient,
    {
      tenantId: 't1',
      job: { id: 'job-1', source_system: 'src', options_json: {} },
      actorUserId: 'u1',
      audit: writer,
      entityType: ImportEntityType.LEGACY_INVOICE,
    },
    row,
  );

describe('applyLegacyDocumentImportRow', () => {
  it('writes the document write-once with hashes, retention and mapping', async () => {
    const tx = fakeTx();
    const plan = planLegacyDocumentRow(
      2,
      legacyDocRecord({ legal_hold: 'true' }),
      LEGACY_DOC_MAPPING,
      {
        ...ctxPlan,
        documents: new Map(),
      },
    );
    await apply(tx, toApplyRow(plan));
    const data = tx.legacyDocument.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      tenant_id: 't1',
      doc_no: 'OLD-001',
      customer_id: 'cust-1',
      legal_hold: true,
      import_job_id: 'job-1',
    });
    expect(data.payload_sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(data.retain_until.toISOString().slice(0, 10)).toBe('2033-12-31');
    expect(tx.externalIdMapping.create).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['DE', 'INVOICE', 'S1', '2034-12-31'],
    ['DE', 'SERVICE_ORDER', 'S1', '2032-12-31'],
    ['AT', 'SERVICE_ORDER', 'S1', '2033-12-31'],
    // No legal entity: the longest period of both countries.
    ['AT', 'INVOICE', '', '2034-12-31'],
  ] as const)(
    'retains a %s %s (site "%s") until %s',
    async (country, docType, siteCode, until) => {
      const tx = fakeTx(country);
      const plan = planLegacyDocumentRow(
        2,
        legacyDocRecord({ doc_type: docType, site_code: siteCode }),
        LEGACY_DOC_MAPPING,
        {
          ...ctxPlan,
          entityType:
            docType === 'INVOICE'
              ? ImportEntityType.LEGACY_INVOICE
              : ImportEntityType.LEGACY_SERVICE_ORDER,
          documents: new Map(),
          seenExternalIds: new Map(),
        },
      );
      await apply(tx, toApplyRow(plan));
      const data = tx.legacyDocument.create.mock.calls[0][0].data;
      expect(data.retain_until.toISOString().slice(0, 10)).toBe(until);
    },
  );

  it('writes a line with its cost bearer under the parent', async () => {
    const tx = fakeTx();
    const plan = planLegacyLineRow(2, legacyLineRecord(), LEGACY_LINE_MAPPING, {
      ...ctxPlan,
      seenExternalIds: new Map(),
    });
    await apply(tx, toApplyRow(plan));
    expect(tx.legacyDocumentLine.create.mock.calls[0][0].data).toMatchObject({
      legacy_document_id: 'doc-1',
      line_no: 1,
      cost_bearer: 'CUSTOMER',
      job_no: 'J1',
    });
  });

  it('writes nothing for SKIP rows', async () => {
    const tx = fakeTx();
    await apply(
      tx,
      toApplyRow({
        action: ImportRowAction.SKIP,
        external_id: 'H001',
        normalized: {},
      }),
    );
    expect(tx.legacyDocument.create).not.toHaveBeenCalled();
  });
});

describe('createLegacyDocumentImportRows (AUT-4308)', () => {
  const lineRow = (rowNo: number, lineNo: string) => ({
    ...toApplyRow(
      planLegacyLineRow(
        rowNo,
        legacyLineRecord({ external_id: `HL00${rowNo}`, line_no: lineNo }),
        LEGACY_LINE_MAPPING,
        { ...ctxPlan, seenExternalIds: new Map(), seenLineKeys: new Map() },
      ),
    ),
    row_no: rowNo,
  });
  const create = (parents: Array<{ id: string }>) => {
    const tx = {
      legacyDocument: { findMany: vi.fn().mockResolvedValue(parents) },
      legacyDocumentLine: { createMany: vi.fn() },
    };
    const result = createLegacyDocumentImportRows(
      tx as unknown as Prisma.TransactionClient,
      {
        tenantId: 't1',
        job: { id: 'job-1', source_system: 'src', options_json: {} },
        actorUserId: 'u1',
        audit: writer,
        entityType: ImportEntityType.LEGACY_INVOICE,
      },
      [lineRow(1, '1'), lineRow(2, '2')],
    );
    return { tx, result };
  };

  it('writes the lines of a set with one statement and names the parent of each row', async () => {
    const { tx, result } = create([{ id: 'doc-1' }]);

    await expect(result).resolves.toEqual(
      new Map([
        [1, 'doc-1'],
        [2, 'doc-1'],
      ]),
    );
    expect(tx.legacyDocumentLine.createMany).toHaveBeenCalledTimes(1);
    expect(tx.legacyDocumentLine.createMany.mock.calls[0][0].data).toEqual([
      expect.objectContaining({ legacy_document_id: 'doc-1', line_no: 1 }),
      expect.objectContaining({ legacy_document_id: 'doc-1', line_no: 2 }),
    ]);
  });

  it('refuses the set and writes no line when a parent document is gone', async () => {
    const { tx, result } = create([]);

    await expect(result).rejects.toThrow(ApplyRowStaleError);
    expect(tx.legacyDocumentLine.createMany).not.toHaveBeenCalled();
  });
});

describe('applyLegacyDocumentImportRow due date (AUT-4370)', () => {
  it.each([
    ['2026-10-14', new Date('2026-10-14T00:00:00.000Z')],
    ['', null],
    [undefined, null],
  ])('stores the column value %j', async (due_date, stored) => {
    const tx = fakeTx();
    const plan = planLegacyDocumentRow(
      2,
      legacyDocRecord(due_date === undefined ? {} : { due_date }),
      {
        ...LEGACY_DOC_MAPPING,
        ...(due_date === undefined ? {} : { due_date: 'due_date' }),
      },
      { ...ctxPlan, documents: new Map(), seenExternalIds: new Map() },
    );
    await apply(tx, toApplyRow(plan));
    expect(tx.legacyDocument.create.mock.calls[0][0].data.due_date).toEqual(
      stored,
    );
  });
});
