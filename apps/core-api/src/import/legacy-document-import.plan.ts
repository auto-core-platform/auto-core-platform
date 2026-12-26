import { ImportRowAction } from '@prisma/client';
import {
  CANONICAL_ROW_ISSUE_CODES,
  duplicateExternalIdIssue,
  errorRow,
} from './canonical-csv-cell.util.js';
import {
  LEGACY_DOC_TYPES_BY_ENTITY,
  normalizeLegacyDocumentRow,
  normalizeLegacyLineRow,
  type LegacyImportEntityType,
  type NormalizedLegacyDocument,
  type NormalizedLegacyLine,
} from './legacy-document-import.logic.js';
import { correctedInvoiceKey } from './legacy-document-import.corrections.js';
import type { DryRunRowResult, ImportRowIssue } from './import.types.js';

export type LegacyExistingLine = { line_no: number; payload_sha256: string };

export type LegacyExistingDocument = {
  id: string;
  payload_sha256: string;
  detail_level: string | null;
  lines: LegacyExistingLine[];
};

export type LegacyPlanContext = {
  entityType: LegacyImportEntityType;
  cutoverDate?: string;
  documents: Map<string, LegacyExistingDocument>;
  customerIds: Map<string, string>;
  vehicleIds: Map<string, string>;
  sites: Map<string, { id: string; legal_entity_id: string | null }>;
  soleLegalEntityId: string | null;
  /** Invoices a credit memo of this slice can point to, per `correctedInvoiceKey`. */
  correctedInvoices: Map<string, Set<string>>;
  seenExternalIds: Map<string, number>;
  seenLineKeys: Map<string, number>;
};

const conflict = (message: string, field?: string): ImportRowIssue => ({
  code: CANONICAL_ROW_ISSUE_CODES.EVIDENCE_IMMUTABLE,
  message,
  field,
});

function unlinked(
  warning: { code: string; field: string },
  value: string,
): ImportRowIssue {
  return {
    code: warning.code,
    message: `${warning.field} ${value} is not known; stored unlinked`,
    field: warning.field,
  };
}

function resolveLink(
  value: string | null,
  ids: Map<string, string>,
  warning: { code: string; field: string },
  warnings: ImportRowIssue[],
): string | null {
  if (value === null) {
    return null;
  }
  const id = ids.get(value);
  if (!id) {
    warnings.push(unlinked(warning, value));
  }
  return id ?? null;
}

function resolveLegalEntity(
  row: NormalizedLegacyDocument,
  site: { legal_entity_id: string | null } | undefined,
  ctx: LegacyPlanContext,
  warnings: ImportRowIssue[],
): string | null {
  const id = site?.legal_entity_id ?? ctx.soleLegalEntityId;
  if (!id) {
    warnings.push({
      code: 'IMPORT_UNKNOWN_LEGAL_ENTITY',
      message: `No legal entity for site ${row.site_code ?? '(none)'} or the tenant; stored unlinked`,
      field: 'legal_entity_code',
    });
  }
  return id;
}

function resolveSite(
  row: NormalizedLegacyDocument,
  ctx: LegacyPlanContext,
  warnings: ImportRowIssue[],
) {
  const site = row.site_code ? ctx.sites.get(row.site_code) : undefined;
  if (row.site_code && !site) {
    warnings.push(
      unlinked(
        { code: 'IMPORT_UNKNOWN_SITE', field: 'site_code' },
        row.site_code,
      ),
    );
  }
  return {
    site_id: site?.id ?? null,
    legal_entity_id: resolveLegalEntity(row, site, ctx, warnings),
  };
}

/** Totals are positive magnitudes for every document type, so a minus sign is worth a second look. */
function negativeTotalWarning(
  row: NormalizedLegacyDocument,
): ImportRowIssue | null {
  const fields = (['net_total', 'vat_total', 'gross_total'] as const).filter(
    (field) => row[field].startsWith('-'),
  );
  return fields.length === 0
    ? null
    : {
        code: 'IMPORT_LEGACY_NEGATIVE_TOTAL',
        message: `Negative ${fields.join(', ')} is unusual for ${row.doc_type}; imported as stated`,
        field: fields[0],
      };
}

function planExistingDocument(
  rowNo: number,
  row: NormalizedLegacyDocument,
  existing: LegacyExistingDocument,
): DryRunRowResult {
  const same = existing.payload_sha256 === row.payload_sha256;
  return {
    row_no: rowNo,
    external_id: row.external_id,
    action: same ? ImportRowAction.SKIP : ImportRowAction.ERROR,
    entity_id: existing.id,
    errors: same
      ? []
      : [conflict('Source row changed for an existing legacy document')],
    warnings: [],
    normalized: same ? { ...row } : null,
  };
}

/** Says why the corrected invoice number stays text; the link itself is resolved on read. */
function checkCorrectedInvoice(
  row: NormalizedLegacyDocument,
  ctx: LegacyPlanContext,
  warnings: ImportRowIssue[],
): void {
  if (!row.corrected_doc_no) {
    return;
  }
  const key = correctedInvoiceKey(row.legal_entity_code, row.corrected_doc_no);
  const matches = ctx.correctedInvoices.get(key)?.size ?? 0;
  if (matches === 1) {
    return;
  }
  warnings.push({
    code: matches
      ? 'IMPORT_AMBIGUOUS_CORRECTED_DOCUMENT'
      : 'IMPORT_UNKNOWN_CORRECTED_DOCUMENT',
    message: `corrected_doc_no ${row.corrected_doc_no} ${matches ? 'matches several invoices' : 'is not known'}; kept as text`,
    field: 'corrected_doc_no',
  });
}

export function planLegacyDocumentRow(
  rowNo: number,
  record: Record<string, string>,
  mapping: Record<string, string>,
  ctx: LegacyPlanContext,
): DryRunRowResult {
  const { row, issues } = normalizeLegacyDocumentRow(record, mapping, {
    cutoverDate: ctx.cutoverDate,
  });
  const externalId = record[mapping.external_id ?? '']?.trim() || null;
  if (!row) {
    return errorRow(rowNo, externalId, issues);
  }
  const allowed: readonly string[] = LEGACY_DOC_TYPES_BY_ENTITY[ctx.entityType];
  const duplicate = duplicateExternalIdIssue(
    ctx.seenExternalIds,
    row.external_id,
    rowNo,
  );
  if (duplicate || !allowed.includes(row.doc_type)) {
    return errorRow(rowNo, row.external_id, [
      duplicate ?? {
        code: CANONICAL_ROW_ISSUE_CODES.VALUE_INVALID,
        message: `doc_type ${row.doc_type} does not belong to this import type`,
        field: 'doc_type',
      },
    ]);
  }
  const existing = ctx.documents.get(row.external_id);
  if (existing) {
    return planExistingDocument(rowNo, row, existing);
  }
  const warnings: ImportRowIssue[] = [];
  const links = {
    customer_id: resolveLink(
      row.customer_external_id,
      ctx.customerIds,
      {
        code: CANONICAL_ROW_ISSUE_CODES.UNKNOWN_CUSTOMER,
        field: 'customer_external_id',
      },
      warnings,
    ),
    bill_to_customer_id: resolveLink(
      row.bill_to_customer_external_id,
      ctx.customerIds,
      {
        code: CANONICAL_ROW_ISSUE_CODES.UNKNOWN_CUSTOMER,
        field: 'bill_to_customer_external_id',
      },
      warnings,
    ),
    vehicle_id: resolveLink(
      row.vehicle_external_id,
      ctx.vehicleIds,
      {
        code: CANONICAL_ROW_ISSUE_CODES.UNKNOWN_VEHICLE,
        field: 'vehicle_external_id',
      },
      warnings,
    ),
    ...resolveSite(row, ctx, warnings),
  };
  checkCorrectedInvoice(row, ctx, warnings);
  const negative = negativeTotalWarning(row);
  if (negative) {
    warnings.push(negative);
  }
  if (row.pdf_asset_name) {
    warnings.push({
      code: 'IMPORT_LEGACY_PDF_PENDING',
      message: 'The original PDF is not part of this file and is not stored.',
      field: 'pdf_asset_name',
    });
  }
  return {
    row_no: rowNo,
    external_id: row.external_id,
    action: ImportRowAction.CREATE,
    entity_id: null,
    errors: [],
    warnings,
    normalized: { ...row, ...links },
  };
}

function lineConflict(
  rowNo: number,
  line: NormalizedLegacyLine,
  parent: LegacyExistingDocument,
): DryRunRowResult | null {
  const existing = parent.lines.find((l) => l.line_no === line.line_no);
  if (existing) {
    const same = existing.payload_sha256 === line.payload_sha256;
    return {
      row_no: rowNo,
      external_id: line.external_id,
      action: same ? ImportRowAction.SKIP : ImportRowAction.ERROR,
      entity_id: parent.id,
      errors: same
        ? []
        : [conflict('Source row changed for an existing legacy line')],
      warnings: [],
      normalized: same ? { ...line } : null,
    };
  }
  if (parent.lines.length > 0) {
    return errorRow(rowNo, line.external_id, [
      conflict('Line set of an existing legacy document is frozen', 'line_no'),
    ]);
  }
  return null;
}

export function planLegacyLineRow(
  rowNo: number,
  record: Record<string, string>,
  mapping: Record<string, string>,
  ctx: LegacyPlanContext,
): DryRunRowResult {
  const { row, issues } = normalizeLegacyLineRow(record, mapping);
  const externalId = record[mapping.external_id ?? '']?.trim() || null;
  if (!row) {
    return errorRow(rowNo, externalId, issues);
  }
  const key = `${row.document_external_id}#${row.line_no}`;
  const first = ctx.seenLineKeys.get(key);
  ctx.seenLineKeys.set(key, first ?? rowNo);
  const duplicate =
    duplicateExternalIdIssue(ctx.seenExternalIds, row.external_id, rowNo) ??
    (first === undefined
      ? null
      : {
          code: CANONICAL_ROW_ISSUE_CODES.VALUE_INVALID,
          message: `Duplicate line_no for the document (first seen on row ${first})`,
          field: 'line_no',
        });
  if (duplicate) {
    return errorRow(rowNo, row.external_id, [duplicate]);
  }
  const parent = ctx.documents.get(row.document_external_id);
  if (!parent) {
    return errorRow(rowNo, row.external_id, [
      {
        code: CANONICAL_ROW_ISSUE_CODES.VALUE_INVALID,
        message: 'Parent legacy document is not imported',
        field: 'document_external_id',
      },
    ]);
  }
  if (parent.detail_level === 'SUMMARY') {
    return errorRow(rowNo, row.external_id, [
      {
        code: CANONICAL_ROW_ISSUE_CODES.VALUE_INVALID,
        message: 'A SUMMARY document has no lines',
        field: 'document_external_id',
      },
    ]);
  }
  return (
    lineConflict(rowNo, row, parent) ?? {
      row_no: rowNo,
      external_id: row.external_id,
      action: ImportRowAction.CREATE,
      entity_id: null,
      errors: [],
      warnings: [],
      normalized: { ...row, legacy_document_id: parent.id },
    }
  );
}
