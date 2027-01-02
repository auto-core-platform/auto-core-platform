import { randomUUID } from 'node:crypto';
import {
  AuditLogAction,
  CostBearer,
  ImportEntityType,
  ImportRowAction,
  LegacyDocumentLineType,
  LegacyDocumentOrigin,
  LegacyDocumentType,
  Prisma,
} from '@prisma/client';
import {
  ApplyRowStaleError,
  resolveImportExternalId,
} from './import-apply.errors.js';
import type { ImportAuditWriter } from './import-audit.writer.js';
import {
  createExternalMapping,
  createExternalMappings,
} from './import-external-id.store.js';
import { recordImportRowEntityId } from './import-row-snapshot.util.js';
import type { ImportApplyJob, ImportApplyRow } from './import-type-handler.js';
import type {
  NormalizedLegacyDocument,
  NormalizedLegacyLine,
} from './legacy-document-import.logic.js';
import { legacyRetainUntil } from './legacy-document-retention.js';

export type LegacyDocumentApplyContext = {
  tenantId: string;
  job: ImportApplyJob;
  actorUserId: string;
  audit: ImportAuditWriter;
  entityType: ImportEntityType;
};

type ResolvedDocument = NormalizedLegacyDocument & {
  customer_id: string | null;
  bill_to_customer_id: string | null;
  vehicle_id: string | null;
  site_id: string | null;
  legal_entity_id: string | null;
};

type ResolvedLine = NormalizedLegacyLine & { legacy_document_id: string };

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const money = (value: string) => new Prisma.Decimal(value);

function documentData(
  ctx: LegacyDocumentApplyContext,
  doc: ResolvedDocument,
  retainUntil: Date,
): Prisma.LegacyDocumentUncheckedCreateInput {
  const { source_row, ...projection } = doc;
  return {
    tenant_id: ctx.tenantId,
    site_id: doc.site_id,
    legal_entity_id: doc.legal_entity_id,
    source_system: ctx.job.source_system,
    external_id: doc.external_id,
    doc_type: doc.doc_type as LegacyDocumentType,
    origin: doc.origin as LegacyDocumentOrigin,
    doc_no: doc.doc_no,
    doc_date: day(doc.doc_date),
    corrected_doc_no: doc.corrected_doc_no,
    due_date: doc.due_date ? day(doc.due_date) : null,
    order_no: doc.order_no,
    customer_id: doc.customer_id,
    bill_to_customer_id: doc.bill_to_customer_id,
    vehicle_id: doc.vehicle_id,
    vin_snapshot: doc.vin_snapshot,
    mileage: doc.mileage,
    currency: doc.currency,
    net_total: money(doc.net_total),
    vat_total: money(doc.vat_total),
    gross_total: money(doc.gross_total),
    payload_json: {
      source_row,
      ...projection,
    },
    payload_sha256: doc.payload_sha256,
    retain_until: retainUntil,
    legal_hold: doc.legal_hold,
    import_job_id: ctx.job.id,
  };
}

function documentAuditAfter(doc: ResolvedDocument, retainUntil: Date) {
  return {
    doc_type: doc.doc_type,
    doc_no: doc.doc_no,
    doc_date: doc.doc_date,
    payload_sha256: doc.payload_sha256,
    retain_until: retainUntil.toISOString().slice(0, 10),
    legal_hold: doc.legal_hold,
  };
}

async function auditDocumentCreate(
  tx: Prisma.TransactionClient,
  ctx: LegacyDocumentApplyContext,
  documentId: string,
  doc: ResolvedDocument,
  retainUntil: Date,
): Promise<void> {
  const after = documentAuditAfter(doc, retainUntil);
  const { tenantId, actorUserId, job } = ctx;
  await ctx.audit.writeEntityAudit(
    tx,
    tenantId,
    actorUserId,
    job.id,
    'LegacyDocument',
    documentId,
    AuditLogAction.CREATE,
    null,
    after,
  );
}

/** The period depends on the country of the document's legal entity, resolved at apply time. */
async function documentRetainUntil(
  tx: Prisma.TransactionClient,
  tenantId: string,
  doc: ResolvedDocument,
): Promise<Date> {
  const entity = doc.legal_entity_id
    ? await tx.legalEntity.findFirst({
        where: { id: doc.legal_entity_id, tenant_id: tenantId },
        select: { country_iso: true },
      })
    : null;
  return legacyRetainUntil(
    doc.doc_date,
    doc.doc_type as LegacyDocumentType,
    entity?.country_iso ?? null,
  );
}

async function createDocument(
  tx: Prisma.TransactionClient,
  ctx: LegacyDocumentApplyContext,
  row: ImportApplyRow,
  doc: ResolvedDocument,
): Promise<void> {
  const retainUntil = await documentRetainUntil(tx, ctx.tenantId, doc);
  const created = await tx.legacyDocument
    .create({ data: documentData(ctx, doc, retainUntil) })
    .catch((error: unknown) => {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ApplyRowStaleError();
      }
      throw error;
    });
  await createExternalMapping(
    tx,
    ctx.tenantId,
    ctx.entityType,
    ctx.job.source_system,
    doc.external_id,
    created.id,
    ctx.job.id,
  );
  await recordImportRowEntityId(
    tx,
    ctx.tenantId,
    ctx.job.id,
    row.row_no,
    created.id,
  );
  await auditDocumentCreate(tx, ctx, created.id, doc, retainUntil);
}

function lineData(
  ctx: LegacyDocumentApplyContext,
  line: ResolvedLine,
): Prisma.LegacyDocumentLineCreateManyInput {
  const { source_row, ...projection } = line;
  return {
    tenant_id: ctx.tenantId,
    legacy_document_id: line.legacy_document_id,
    line_no: line.line_no,
    line_type: line.line_type as LegacyDocumentLineType,
    job_no: line.job_no,
    job_text: line.job_text,
    code: line.code,
    description: line.description,
    quantity: money(line.quantity),
    unit_price: money(line.unit_price),
    net: money(line.net),
    vat_rate: money(line.vat_rate),
    vat_note: line.vat_note,
    cost_bearer: line.cost_bearer as CostBearer | null,
    payload_json: {
      source_row,
      ...projection,
    },
  };
}

async function createLine(
  tx: Prisma.TransactionClient,
  ctx: LegacyDocumentApplyContext,
  row: ImportApplyRow,
  line: ResolvedLine,
): Promise<void> {
  try {
    await tx.legacyDocumentLine.create({ data: lineData(ctx, line) });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw new ApplyRowStaleError();
    }
    throw error;
  }
  await recordImportRowEntityId(
    tx,
    ctx.tenantId,
    ctx.job.id,
    row.row_no,
    line.legacy_document_id,
  );
}

const isLinePayload = (payload: Record<string, unknown>) =>
  payload.record_kind === 'LINE';

async function createDocumentsTogether(
  tx: Prisma.TransactionClient,
  ctx: LegacyDocumentApplyContext,
  rows: ReadonlyArray<{ rowNo: number; doc: ResolvedDocument }>,
  written: Map<number, string>,
): Promise<void> {
  if (rows.length === 0) return;
  const entities = await tx.legalEntity.findMany({
    where: {
      tenant_id: ctx.tenantId,
      id: { in: distinct(rows.map(({ doc }) => doc.legal_entity_id)) },
    },
    select: { id: true, country_iso: true },
  });
  const countries = new Map(entities.map((e) => [e.id, e.country_iso]));
  const documents = rows.map(({ rowNo, doc }) => ({
    rowNo,
    doc,
    id: randomUUID(),
    retainUntil: legacyRetainUntil(
      doc.doc_date,
      doc.doc_type as LegacyDocumentType,
      countries.get(doc.legal_entity_id ?? '') ?? null,
    ),
  }));
  await tx.legacyDocument.createMany({
    data: documents.map(({ id, doc, retainUntil }) => ({
      ...documentData(ctx, doc, retainUntil),
      id,
    })),
  });
  await createExternalMappings(
    tx,
    documents.map(({ id, doc }) => ({
      tenant_id: ctx.tenantId,
      entity_type: ctx.entityType,
      source_system: ctx.job.source_system,
      external_id: doc.external_id,
      entity_id: id,
      first_seen_import_job_id: ctx.job.id,
    })),
  );
  await ctx.audit.writeEntityAudits(
    tx,
    ctx.tenantId,
    ctx.actorUserId,
    ctx.job.id,
    documents.map(({ id, doc, retainUntil }) => ({
      entityType: 'LegacyDocument',
      entityId: id,
      action: AuditLogAction.CREATE,
      before: null,
      after: documentAuditAfter(doc, retainUntil),
    })),
  );
  for (const { rowNo, id } of documents) written.set(rowNo, id);
}

async function createLinesTogether(
  tx: Prisma.TransactionClient,
  ctx: LegacyDocumentApplyContext,
  rows: ReadonlyArray<{ rowNo: number; line: ResolvedLine }>,
  written: Map<number, string>,
): Promise<void> {
  if (rows.length === 0) return;
  const parentIds = distinct(rows.map(({ line }) => line.legacy_document_id));
  const parents = await tx.legacyDocument.findMany({
    where: { tenant_id: ctx.tenantId, id: { in: parentIds } },
    select: { id: true },
  });
  if (parents.length !== parentIds.length) {
    throw new ApplyRowStaleError();
  }
  await tx.legacyDocumentLine.createMany({
    data: rows.map(({ line }) => lineData(ctx, line)),
  });
  for (const { rowNo, line } of rows) {
    written.set(rowNo, line.legacy_document_id);
  }
}

function distinct(values: ReadonlyArray<string | null>): string[] {
  return [...new Set(values.filter((v): v is string => v !== null))];
}

/**
 * Writes planned CREATE rows with one statement per table: the same records, mappings and audit entries as the
 * single-row writer. Returns the record id of each row. Any refusal fails the whole call, so that the caller can
 * roll back and apply the rows one by one.
 */
export async function createLegacyDocumentImportRows(
  tx: Prisma.TransactionClient,
  ctx: LegacyDocumentApplyContext,
  rows: ImportApplyRow[],
): Promise<Map<number, string>> {
  const written = new Map<number, string>();
  const payloads = rows.map((row) => ({
    rowNo: row.row_no,
    payload: row.normalized_json as Record<string, unknown>,
  }));
  await createDocumentsTogether(
    tx,
    ctx,
    payloads
      .filter(({ payload }) => !isLinePayload(payload))
      .map(({ rowNo, payload }) => ({
        rowNo,
        doc: payload as unknown as ResolvedDocument,
      })),
    written,
  );
  await createLinesTogether(
    tx,
    ctx,
    payloads
      .filter(({ payload }) => isLinePayload(payload))
      .map(({ rowNo, payload }) => ({
        rowNo,
        line: payload as unknown as ResolvedLine,
      })),
    written,
  );
  return written;
}

/** Writes one planned legacy row. Legacy records are write-once: only CREATE rows write. */
export async function applyLegacyDocumentImportRow(
  tx: Prisma.TransactionClient,
  ctx: LegacyDocumentApplyContext,
  row: ImportApplyRow,
): Promise<void> {
  if (row.action !== ImportRowAction.CREATE) {
    return;
  }
  const payload = row.normalized_json as Record<string, unknown>;
  resolveImportExternalId(payload, row.external_id);
  if (isLinePayload(payload)) {
    const parent = await tx.legacyDocument.findFirst({
      where: {
        tenant_id: ctx.tenantId,
        id: String(payload.legacy_document_id),
      },
      select: { id: true },
    });
    if (!parent) {
      throw new ApplyRowStaleError();
    }
    await createLine(tx, ctx, row, payload as unknown as ResolvedLine);
    return;
  }
  await createDocument(tx, ctx, row, payload as unknown as ResolvedDocument);
}
