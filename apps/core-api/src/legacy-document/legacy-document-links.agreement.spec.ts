import { describe, expect, it } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { serializeCsv, parseCsvFile } from '../import/csv-parse.util.js';
import type { ImportDryRunInput } from '../import/import-type-handler.js';
import { planLegacyDocumentDryRun } from '../import/legacy-document-import.dry-run.js';
import { CorrectedInvoiceFileIndex } from '../import/legacy-document-import.corrections.js';
import {
  LEGACY_DOC_MAPPING,
  legacyDocRecord,
} from '../import/legacy-document-import.fixture.js';
import { loadLegacyCorrectionLinks } from './legacy-document-links.js';

type Stored = Record<string, unknown> & {
  payload_json: Record<string, unknown>;
};
type Filter = { in?: unknown[]; path?: string[]; equals?: unknown };

const matches = (row: Stored, where: Record<string, unknown>) =>
  Object.entries(where).every(([field, expected]) => {
    const filter = expected as Filter | null;
    if (filter?.in) return filter.in.includes(row[field]);
    if (filter?.path) return row.payload_json[filter.path[0]] === filter.equals;
    return row[field] === expected;
  });

/** A tenant with two legal entities; only site S1 says which one a document belongs to. */
function twoEntityTenant() {
  const documents: Stored[] = [];
  const prisma = {
    legacyDocument: {
      findMany: ({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(documents.filter((row) => matches(row, where))),
    },
    externalIdMapping: { findMany: () => Promise.resolve([]) },
    site: {
      findMany: () =>
        Promise.resolve([{ id: 's1', code: 'S1', legal_entity_id: 'le-1' }]),
    },
    legalEntity: {
      findMany: () => Promise.resolve([{ id: 'le-1' }, { id: 'le-2' }]),
    },
  } as unknown as PrismaService;
  return { documents, prisma };
}

const mapping: Record<string, string> = {
  ...LEGACY_DOC_MAPPING,
  corrected_doc_no: 'corrected_doc_no',
};
const headers = Object.keys(mapping);
const input: ImportDryRunInput = {
  tenantId: 't1',
  sourceSystem: 'src',
  mapping,
  options: {},
};

/** Dry run of the file, then the rows stored as planned. */
async function importFile(records: Record<string, string>[]) {
  const { documents, prisma } = twoEntityTenant();
  const csv = serializeCsv(
    headers,
    records.map((record) => headers.map((h) => record[h] ?? '')),
    ';',
  );
  const rows = await planLegacyDocumentDryRun(
    prisma,
    'LEGACY_INVOICE',
    input,
    parseCsvFile(Buffer.from(csv, 'utf8')),
    new CorrectedInvoiceFileIndex(),
  );
  for (const row of rows) {
    const planned = row.normalized as Record<string, unknown>;
    documents.push({
      ...planned,
      id: row.external_id,
      tenant_id: 't1',
      source_system: 'src',
      payload_json: planned,
    });
  }
  const links = (externalId: string) => {
    const stored = documents.find((d) => d.id === externalId)!;
    return loadLegacyCorrectionLinks(prisma, stored as never);
  };
  const warnings = rows
    .flatMap((row) => row.warnings.map((w) => w.code))
    .filter((code) => code.includes('CORRECTED'));
  return { documents, links, warnings };
}

const invoice = (external_id: string, site_code: string) =>
  legacyDocRecord({ external_id, site_code });
const memo = (site_code: string) =>
  legacyDocRecord({
    external_id: 'CM',
    doc_type: 'CREDIT_MEMO',
    doc_no: 'CM-1',
    corrected_doc_no: 'OLD-001',
    site_code,
  });

describe('dry run and detail read use the same company rule (AUT-4371)', () => {
  it.each([
    ['', 'S1'],
    ['S1', ''],
    ['GONE', 'S1'],
  ])(
    'links without a warning when invoice site is "%s" and memo site "%s"',
    async (invoiceSite, memoSite) => {
      const file = await importFile([
        invoice('H1', invoiceSite),
        memo(memoSite),
      ]);
      const [first, second] = file.documents;
      expect(first.legal_entity_id).not.toBe(second.legal_entity_id);
      expect(file.warnings).toEqual([]);
      expect((await file.links('CM')).corrected_document).toMatchObject({
        id: 'H1',
      });
      expect((await file.links('H1')).credited_by).toMatchObject([
        { id: 'CM' },
      ]);
    },
  );

  it('warns and links nothing when the company uses the number twice', async () => {
    const file = await importFile([
      invoice('H1', 'S1'),
      invoice('H2', ''),
      memo('S1'),
    ]);
    expect(file.warnings).toEqual(['IMPORT_AMBIGUOUS_CORRECTED_DOCUMENT']);
    expect((await file.links('CM')).corrected_document).toBeNull();
    expect((await file.links('H1')).credited_by).toEqual([]);
  });
});
