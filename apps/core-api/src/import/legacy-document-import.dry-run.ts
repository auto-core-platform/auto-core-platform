import { ImportEntityType, LegacyDocumentType, Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { loadImportMappingRows } from './canonical-csv-cell.util.js';
import { cell } from './canonical-csv-cell.util.js';
import { rowToRecord, type ParsedCsv } from './csv-parse.util.js';
import { planParsedCsvRowsWithBudget } from './import-dry-run-plan-budget.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import type { DryRunRowResult } from './import.types.js';
import {
  LEGACY_DOC_TYPES_BY_ENTITY,
  type LegacyImportEntityType,
} from './legacy-document-import.logic.js';
import {
  loadCorrectedInvoices,
  type CorrectedInvoiceFileIndex,
} from './legacy-document-import.corrections.js';
import {
  planLegacyDocumentRow,
  planLegacyLineRow,
  type LegacyExistingDocument,
  type LegacyPlanContext,
} from './legacy-document-import.plan.js';

const KEY_CHUNK = 1_000;

/** A lines file carries `document_external_id`; a documents file does not. */
export function isLegacyLinesMapping(mapping: Record<string, string>): boolean {
  return Boolean(mapping.document_external_id);
}

function chunks<T>(values: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < values.length; i += KEY_CHUNK) {
    out.push(values.slice(i, i + KEY_CHUNK));
  }
  return out;
}

function lineHash(payload: Prisma.JsonValue): string {
  const hash = (payload as { payload_sha256?: unknown } | null)?.payload_sha256;
  return typeof hash === 'string' ? hash : '';
}

function detailLevel(payload: Prisma.JsonValue): string | null {
  const level = (payload as { detail_level?: unknown } | null)?.detail_level;
  return typeof level === 'string' ? level : null;
}

async function loadDocuments(
  prisma: PrismaService,
  input: ImportDryRunInput,
  entityType: LegacyImportEntityType,
  externalIds: string[],
  withLines: boolean,
): Promise<Map<string, LegacyExistingDocument>> {
  const documents = new Map<string, LegacyExistingDocument>();
  const keys = [
    ...new Set(externalIds.filter((id) => id && !id.includes('\0'))),
  ];
  for (const chunk of chunks(keys)) {
    const rows = await prisma.legacyDocument.findMany({
      where: {
        tenant_id: input.tenantId,
        source_system: input.sourceSystem,
        external_id: { in: chunk },
        // Documents: any history type, so a changed doc_type is reported as a conflict instead of
        // creating a second record. Lines only attach to documents of the import's own type group.
        doc_type: withLines
          ? { in: [...LEGACY_DOC_TYPES_BY_ENTITY[entityType]] }
          : { not: LegacyDocumentType.OPEN_ITEM },
      },
      select: {
        id: true,
        external_id: true,
        payload_sha256: true,
        payload_json: true,
        lines: withLines
          ? { select: { line_no: true, payload_json: true } }
          : false,
      },
    });
    for (const row of rows) {
      documents.set(row.external_id, {
        id: row.id,
        payload_sha256: row.payload_sha256,
        detail_level: detailLevel(row.payload_json),
        lines: (row.lines ?? []).map((line) => ({
          line_no: line.line_no,
          payload_sha256: lineHash(line.payload_json),
        })),
      });
    }
  }
  return documents;
}

async function loadLinks(
  prisma: PrismaService,
  input: ImportDryRunInput,
  records: Array<Record<string, string>>,
) {
  const values = (field: string) =>
    records.map((record) => cell(record, input.mapping, field));
  const [customers, vehicles, sites, entities] = await Promise.all([
    loadImportMappingRows(
      prisma,
      input,
      ImportEntityType.CUSTOMER,
      'external_id',
      [
        ...values('customer_external_id'),
        ...values('bill_to_customer_external_id'),
      ],
    ),
    loadImportMappingRows(
      prisma,
      input,
      ImportEntityType.VEHICLE,
      'external_id',
      values('vehicle_external_id'),
    ),
    prisma.site.findMany({
      where: {
        tenant_id: input.tenantId,
        code: { in: [...new Set(values('site_code').filter(Boolean))] },
      },
      select: { id: true, code: true, legal_entity_id: true },
    }),
    prisma.legalEntity.findMany({
      where: { tenant_id: input.tenantId },
      select: { id: true },
      take: 2,
    }),
  ]);
  return {
    customerIds: new Map(customers.map((m) => [m.external_id, m.entity_id])),
    vehicleIds: new Map(vehicles.map((m) => [m.external_id, m.entity_id])),
    sites: new Map(
      sites.map((s) => [
        s.code,
        { id: s.id, legal_entity_id: s.legal_entity_id },
      ]),
    ),
    soleLegalEntityId: entities.length === 1 ? entities[0].id : null,
  };
}

async function buildContext(
  prisma: PrismaService,
  input: ImportDryRunInput,
  entityType: LegacyImportEntityType,
  parsed: ParsedCsv,
  fileIndex: CorrectedInvoiceFileIndex,
): Promise<LegacyPlanContext> {
  const records = parsed.rows.map((row) => rowToRecord(parsed.headers, row));
  const lines = isLegacyLinesMapping(input.mapping);
  const idField = lines ? 'document_external_id' : 'external_id';
  const [documents, links, correctedInvoices] = await Promise.all([
    loadDocuments(
      prisma,
      input,
      entityType,
      records.map((record) => cell(record, input.mapping, idField)),
      lines,
    ),
    lines
      ? Promise.resolve({
          customerIds: new Map<string, string>(),
          vehicleIds: new Map<string, string>(),
          sites: new Map(),
          soleLegalEntityId: null,
        })
      : loadLinks(prisma, input, records),
    lines
      ? Promise.resolve(new Map<string, Set<string>>())
      : loadCorrectedInvoices(prisma, input, parsed, fileIndex),
  ]);
  return {
    entityType,
    cutoverDate: input.options.cutover_date,
    documents,
    ...links,
    correctedInvoices,
    seenExternalIds: new Map(),
    seenLineKeys: new Map(),
  };
}

/** Plans a canonical legacy_documents.csv or legacy_document_lines.csv slice. */
export async function planLegacyDocumentDryRun(
  prisma: PrismaService,
  entityType: LegacyImportEntityType,
  input: ImportDryRunInput,
  parsed: ParsedCsv,
  fileIndex: CorrectedInvoiceFileIndex,
): Promise<DryRunRowResult[]> {
  const ctx = await buildContext(prisma, input, entityType, parsed, fileIndex);
  const plan = isLegacyLinesMapping(input.mapping)
    ? planLegacyLineRow
    : planLegacyDocumentRow;
  return planParsedCsvRowsWithBudget(
    parsed,
    input.planBudget,
    (rowNo, record) => plan(rowNo, record, input.mapping, ctx),
  );
}
