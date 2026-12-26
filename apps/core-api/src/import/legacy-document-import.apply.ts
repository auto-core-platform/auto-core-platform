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
import { createExternalMapping } from './import-external-id.store.js';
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

async function auditDocumentCreate(
  tx: Prisma.TransactionClient,
  ctx: LegacyDocumentApplyContext,
  documentId: string,
  doc: ResolvedDocument,
  retainUntil: Date,
): Promise<void> {
  const after = {
    doc_type: doc.doc_type,
    doc_no: doc.doc_no,
    doc_date: doc.doc_date,
    payload_sha256: doc.payload_sha256,
    retain_until: retainUntil.toISOString().slice(0, 10),
    legal_hold: doc.legal_hold,
  };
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

async function createLine(
  tx: Prisma.TransactionClient,
  ctx: LegacyDocumentApplyContext,
  row: ImportApplyRow,
  line: NormalizedLegacyLine & { legacy_document_id: string },
): Promise<void> {
  const { source_row, ...projection } = line;
  try {
    await tx.legacyDocumentLine.create({
      data: {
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
      },
    });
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
  if (payload.record_kind === 'LINE') {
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
    await createLine(
      tx,
      ctx,
      row,
      payload as unknown as NormalizedLegacyLine & {
        legacy_document_id: string;
      },
    );
    return;
  }
  await createDocument(tx, ctx, row, payload as unknown as ResolvedDocument);
}
