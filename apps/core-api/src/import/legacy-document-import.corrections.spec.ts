import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ParsedCsv } from './csv-parse.util.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import {
  correctedInvoiceKey,
  CorrectedInvoiceFileIndex,
  loadCorrectedInvoices,
} from './legacy-document-import.corrections.js';
import {
  LEGACY_DOC_MAPPING,
  legacyDocRecord,
} from './legacy-document-import.fixture.js';

const headers = [...Object.keys(LEGACY_DOC_MAPPING), 'corrected_doc_no'];

const file = (...records: Record<string, string>[]): ParsedCsv => ({
  headers,
  rows: records.map((record) => headers.map((h) => record[h] ?? '')),
  delimiter: ';',
  sha256: 'sha',
});

const memo = legacyDocRecord({
  external_id: 'H-CM',
  doc_type: 'CREDIT_MEMO',
  doc_no: 'CM-1',
  corrected_doc_no: 'OLD-001',
});

const input: ImportDryRunInput = {
  tenantId: 't1',
  sourceSystem: 'src',
  mapping: { ...LEGACY_DOC_MAPPING, corrected_doc_no: 'corrected_doc_no' },
  options: {},
};

const prismaWith = (rows: unknown[]) => {
  const findMany = vi.fn().mockResolvedValue(rows);
  return {
    findMany,
    prisma: { legacyDocument: { findMany } } as unknown as PrismaService,
  };
};

const stored = (external_id: string, legal_entity_code = 'seller-a') => ({
  external_id,
  doc_no: 'OLD-001',
  payload_json: { legal_entity_code },
});

const key = correctedInvoiceKey('seller-a', 'OLD-001');

describe('loadCorrectedInvoices (AUT-4371)', () => {
  const load = (parsed: ParsedCsv, rows: unknown[] = [], over = input) =>
    loadCorrectedInvoices(
      prismaWith(rows).prisma,
      over,
      parsed,
      new CorrectedInvoiceFileIndex(),
    );

  it('finds an invoice that stands after the credit memo in the file', async () => {
    const found = await load(file(memo, legacyDocRecord()));
    expect(found.get(key)?.size).toBe(1);
  });

  it('does not count an invoice row that is refused', async () => {
    const found = await load(
      file(memo, legacyDocRecord({ net_total: 'broken' })),
    );
    expect(found.get(key)).toBeUndefined();
  });

  it('counts a re-imported invoice once and a second invoice twice', async () => {
    const parsed = file(memo, legacyDocRecord());
    expect((await load(parsed, [stored('H001')])).get(key)?.size).toBe(1);
    expect((await load(parsed, [stored('H-OTHER')])).get(key)?.size).toBe(2);
  });

  it('keeps companies apart', async () => {
    const found = await load(file(memo), [stored('H001', 'seller-b')]);
    expect(found.get(key)).toBeUndefined();
  });

  it('asks only for invoices of this tenant and source system', async () => {
    const { prisma, findMany } = prismaWith([]);
    await loadCorrectedInvoices(
      prisma,
      input,
      file(memo),
      new CorrectedInvoiceFileIndex(),
    );
    expect(findMany.mock.calls[0][0].where).toEqual({
      tenant_id: 't1',
      source_system: 'src',
      doc_type: 'INVOICE',
      doc_no: { in: ['OLD-001'] },
    });
  });

  it('reads nothing when no row names a corrected number', async () => {
    const { prisma, findMany } = prismaWith([]);
    const found = await loadCorrectedInvoices(
      prisma,
      input,
      file(legacyDocRecord()),
      new CorrectedInvoiceFileIndex(),
    );
    expect(found.size).toBe(0);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('reads the whole upload once when only a batch of it is planned', async () => {
    const fileSlices = vi.fn(async function* () {
      yield file(memo);
      yield file(legacyDocRecord());
    });
    const index = new CorrectedInvoiceFileIndex();
    const { prisma } = prismaWith([]);
    const batched = { ...input, fileSlices };
    for (let batch = 0; batch < 2; batch += 1) {
      const found = await loadCorrectedInvoices(
        prisma,
        batched,
        file(memo),
        index,
      );
      expect(found.get(key)?.size).toBe(1);
    }
    expect(fileSlices).toHaveBeenCalledTimes(1);
  });
});
