import { LegacyDocumentType } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { cell } from './canonical-csv-cell.util.js';
import { rowToRecord, type ParsedCsv } from './csv-parse.util.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import { normalizeLegacyDocumentRow } from './legacy-document-import.logic.js';

const KEY_CHUNK = 1_000;
const CACHED_FILES = 4;

/** Numbers only match within one company of the file (`legal_entity_code`). */
export function correctedInvoiceKey(
  legalEntityCode: string,
  docNo: string,
): string {
  return JSON.stringify([legalEntityCode, docNo]);
}

/** Invoices per `correctedInvoiceKey`, each counted once by its external id. */
type Invoices = Map<string, Set<string>>;

function addInvoice(into: Invoices, key: string, externalId: string): void {
  const ids = into.get(key) ?? new Set<string>();
  into.set(key, ids.add(externalId));
}

function addFileInvoices(
  into: Invoices,
  parsed: ParsedCsv,
  input: ImportDryRunInput,
): void {
  for (const cells of parsed.rows) {
    const record = rowToRecord(parsed.headers, cells);
    if (cell(record, input.mapping, 'doc_type') !== 'INVOICE') {
      continue;
    }
    // An invoice row that is refused is not imported, so it is not a known number.
    const { row } = normalizeLegacyDocumentRow(record, input.mapping, {
      cutoverDate: input.options.cutover_date,
    });
    if (row) {
      addInvoice(
        into,
        correctedInvoiceKey(row.legal_entity_code, row.doc_no),
        row.external_id,
      );
    }
  }
}

/**
 * The invoices of the whole upload, so that the row order does not matter. A background dry run plans one
 * batch at a time, so it reads the file through `input.fileSlices` and remembers the result per file.
 */
export class CorrectedInvoiceFileIndex {
  private readonly cache = new Map<string, Promise<Invoices>>();

  load(input: ImportDryRunInput, parsed: ParsedCsv): Promise<Invoices> {
    const { fileSlices } = input;
    if (!fileSlices) {
      const invoices: Invoices = new Map();
      addFileInvoices(invoices, parsed, input);
      return Promise.resolve(invoices);
    }
    const key = JSON.stringify([
      parsed.sha256,
      input.mapping,
      input.options.cutover_date,
    ]);
    const cached = this.cache.get(key);
    if (cached) {
      return cached;
    }
    const loading = (async () => {
      const invoices: Invoices = new Map();
      for await (const slice of fileSlices()) {
        addFileInvoices(invoices, slice, input);
      }
      return invoices;
    })();
    this.cache.set(key, loading);
    loading.catch(() => this.cache.delete(key));
    if (this.cache.size > CACHED_FILES) {
      this.cache.delete(this.cache.keys().next().value as string);
    }
    return loading;
  }
}

async function addStoredInvoices(
  into: Invoices,
  prisma: PrismaService,
  input: ImportDryRunInput,
  docNos: string[],
): Promise<void> {
  for (let i = 0; i < docNos.length; i += KEY_CHUNK) {
    const rows = await prisma.legacyDocument.findMany({
      where: {
        tenant_id: input.tenantId,
        source_system: input.sourceSystem,
        doc_type: LegacyDocumentType.INVOICE,
        doc_no: { in: docNos.slice(i, i + KEY_CHUNK) },
      },
      select: { external_id: true, doc_no: true, payload_json: true },
    });
    for (const row of rows) {
      const code = (row.payload_json as { legal_entity_code?: unknown } | null)
        ?.legal_entity_code;
      if (typeof code === 'string') {
        addInvoice(
          into,
          correctedInvoiceKey(code, row.doc_no),
          row.external_id,
        );
      }
    }
  }
}

/** The invoices, imported or part of this upload, for the corrected numbers this slice names. */
export async function loadCorrectedInvoices(
  prisma: PrismaService,
  input: ImportDryRunInput,
  parsed: ParsedCsv,
  fileIndex: CorrectedInvoiceFileIndex,
): Promise<Invoices> {
  const docNos = [
    ...new Set(
      parsed.rows.map((cells) =>
        cell(
          rowToRecord(parsed.headers, cells),
          input.mapping,
          'corrected_doc_no',
        ),
      ),
    ),
  ].filter((docNo) => docNo && !docNo.includes('\0'));
  if (docNos.length === 0) {
    return new Map();
  }
  const inFile = await fileIndex.load(input, parsed);
  const found: Invoices = new Map(
    [...inFile].map(([key, ids]) => [key, new Set(ids)]),
  );
  await addStoredInvoices(found, prisma, input, docNos);
  return found;
}
