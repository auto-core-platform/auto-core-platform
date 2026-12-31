import { Injectable } from '@nestjs/common';
import { Prisma, type SupplierEInvoiceReceipt } from '@prisma/client';
import { PdfStorage } from '../../common/pdf/pdf-storage.js';
import type { EInvoiceValidationEvidence } from '../../finance/einvoice/einvoice-validator.client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { findActiveBillOfReceipt } from '../../purchase/purchase-invoice-e-invoice.js';
import { normalizeVendorInvoiceNumber } from '../../purchase/purchase-invoice.helpers.js';
import { lockSingleTenantTableRow } from '../../purchase/purchase-lock.helpers.js';
import { calendarDateInTimeZone } from '../../sales/helpers/invoice-number.helpers.js';
import {
  type ArchivedSupplierFile,
  archiveSupplierFile,
  XML_MEDIA_TYPE,
} from './supplier-e-invoice-archive.js';
import type { SupplierEInvoiceFacts } from './supplier-e-invoice-parser.js';
import { readSupplierFile } from './supplier-e-invoice-pdf.js';
import {
  errorFinding,
  isSameSeller,
  type ReadSupplierInvoice,
  readSupplierInvoice,
  resolveInvoiceStatus,
  validatorFindings,
} from './supplier-e-invoice-rules.js';
import { SupplierEInvoiceValidator } from './supplier-e-invoice-validator.js';

type CheckedInvoice = ReadSupplierInvoice & {
  /** Set when the XML came out of a PDF. */
  embedded: ArchivedSupplierFile | null;
  evidence: EInvoiceValidationEvidence | null;
};

/**
 * Checks one archived supplier file: find the XML, read it, ask the validator, compare it with the
 * earlier receipts (AUT-4301). The result is written only while the receipt has the status it was
 * read with and no active purchase bill.
 */
@Injectable()
export class SupplierEInvoiceCheckService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PdfStorage,
    private readonly validator: SupplierEInvoiceValidator,
  ) {}

  async check(
    receipt: SupplierEInvoiceReceipt,
    original: Buffer,
  ): Promise<void> {
    const isXml = receipt.media_type === XML_MEDIA_TYPE;
    const payload = await readSupplierFile(original, !isXml);
    if (payload.kind === 'NONE') {
      await this.finishWithoutXml(receipt, {
        status: 'NO_E_INVOICE',
        findings: [],
      });
      return;
    }
    if (payload.kind === 'REJECTED') {
      await this.finishWithoutXml(receipt, {
        status: 'NEEDS_REVIEW',
        findings: [errorFinding(payload.finding)],
      });
      return;
    }

    const { xml, reading } = payload;
    const embedded = isXml
      ? null
      : await archiveSupplierFile(
          this.storage,
          receipt,
          'EMBEDDED_XML',
          XML_MEDIA_TYPE,
          xml,
        );
    const company = await this.prisma.legalEntity.findFirstOrThrow({
      where: { id: receipt.legal_entity_id, tenant_id: receipt.tenant_id },
      select: { name: true, vat_id: true, country_iso: true },
    });
    const invoice = readSupplierInvoice(
      reading,
      company,
      calendarDateInTimeZone(new Date()),
    );
    const evidence = invoice.profile
      ? await this.validator.validate(invoice.profile, xml)
      : null;
    await this.record(receipt, { ...invoice, embedded, evidence });
  }

  private async finishWithoutXml(
    receipt: SupplierEInvoiceReceipt,
    data: Prisma.SupplierEInvoiceReceiptUncheckedUpdateManyInput,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      if (await claimForResult(tx, receipt)) await finish(tx, receipt, data);
    });
  }

  /** Validation row, comparison with other receipts and status, in one transaction. */
  private async record(
    receipt: SupplierEInvoiceReceipt,
    invoice: CheckedInvoice,
  ): Promise<void> {
    const { profile, facts, content, evidence, embedded } = invoice;
    await this.prisma.$transaction(async (tx) => {
      // The lock on the invoice number always comes before the lock on the receipt.
      const conflictingId = facts
        ? await findEarlierReference(tx, receipt, facts)
        : null;
      if (!(await claimForResult(tx, receipt))) return;
      if (evidence) {
        await tx.supplierEInvoiceValidation.create({
          data: validationRow(receipt, evidence),
        });
      }
      const findings = [
        ...invoice.findings,
        ...(evidence ? validatorFindings(evidence) : []),
        ...(conflictingId
          ? [errorFinding('REFERENCE_CONFLICT', { receiptId: conflictingId })]
          : []),
      ];
      await finish(tx, receipt, {
        status: resolveInvoiceStatus(findings, profile !== null, evidence),
        findings,
        syntax: invoice.syntax,
        profile_code: profile?.profileCode,
        profile_version: profile?.profileVersion,
        conflicting_receipt_id: conflictingId,
        content: content ?? Prisma.DbNull,
        ...(facts ? factColumns(facts) : {}),
        ...(embedded ? embeddedColumns(embedded) : {}),
      });
    });
  }
}

/**
 * Locks the receipt and says whether the result may be written: a run that lost against a parallel
 * one, or against a new purchase bill, changes nothing. The reads must follow the lock.
 */
async function claimForResult(
  tx: Prisma.TransactionClient,
  { id, tenant_id, status }: SupplierEInvoiceReceipt,
): Promise<boolean> {
  await lockSingleTenantTableRow(
    tx,
    'supplier_e_invoice_receipts',
    tenant_id,
    id,
  );
  const current = await tx.supplierEInvoiceReceipt.findFirst({
    where: { id, tenant_id },
    select: { status: true },
  });
  return (
    current?.status === status &&
    !(await findActiveBillOfReceipt(tx, tenant_id, id))
  );
}

async function finish(
  tx: Prisma.TransactionClient,
  { id, tenant_id }: SupplierEInvoiceReceipt,
  data: Prisma.SupplierEInvoiceReceiptUncheckedUpdateManyInput,
): Promise<void> {
  await tx.supplierEInvoiceReceipt.updateMany({
    where: { id, tenant_id },
    data,
  });
}

/**
 * Serializes receipts with one invoice number per company until commit, so the second of two
 * parallel receipts sees the first.
 */
async function lockInvoiceReference(
  tx: Prisma.TransactionClient,
  owner: { tenant_id: string; legal_entity_id: string },
  number: string,
): Promise<void> {
  const executeRaw = tx['$executeRaw'].bind(tx) as (
    query: TemplateStringsArray,
    ...values: unknown[]
  ) => Promise<unknown>;
  const key = `supplier_e_invoice:${owner.tenant_id}:${owner.legal_entity_id}:${number}`;
  await executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`;
}

/**
 * The first other receipt of the company with the same supplier and invoice number. A receipt that
 * already points at this one is the later one and stays flagged.
 */
async function findEarlierReference(
  tx: Prisma.TransactionClient,
  receipt: SupplierEInvoiceReceipt,
  facts: SupplierEInvoiceFacts,
): Promise<string | null> {
  if (!facts.number) return null;
  const number = normalizeVendorInvoiceNumber(facts.number);
  const owner = {
    tenant_id: receipt.tenant_id,
    legal_entity_id: receipt.legal_entity_id,
  };
  await lockInvoiceReference(tx, owner, number);
  const others = await tx.supplierEInvoiceReceipt.findMany({
    where: {
      ...owner,
      invoice_number_normalized: number,
      id: { not: receipt.id },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      conflicting_receipt_id: true,
      seller_name: true,
      seller_vat_id: true,
      seller_tax_number: true,
    },
  });
  const earlier = others.find(
    (other) =>
      other.conflicting_receipt_id !== receipt.id &&
      isSameSeller(facts, {
        sellerName: other.seller_name,
        sellerVatId: other.seller_vat_id,
        sellerTaxNumber: other.seller_tax_number,
      }),
  );
  return earlier?.id ?? null;
}

const validationRow = (
  receipt: SupplierEInvoiceReceipt,
  evidence: EInvoiceValidationEvidence,
): Prisma.SupplierEInvoiceValidationUncheckedCreateInput => ({
  tenant_id: receipt.tenant_id,
  receipt_id: receipt.id,
  content_sha256: evidence.xmlSha256,
  profile_code: evidence.profileCode,
  profile_version: evidence.profileVersion,
  tool_version: evidence.validatorVersion,
  bundle_version: evidence.bundleVersion,
  bundle_sha256: evidence.bundleSha256,
  outcome: evidence.decision,
  rule_ids: evidence.findings.map((finding) => finding.ruleId),
  report_sha256: evidence.reportSha256,
  checked_at: new Date(),
});

const factColumns = (facts: SupplierEInvoiceFacts) => ({
  invoice_number: facts.number,
  invoice_number_normalized:
    facts.number && normalizeVendorInvoiceNumber(facts.number),
  issue_date: facts.issueDate
    ? new Date(`${facts.issueDate}T00:00:00.000Z`)
    : null,
  type_code: facts.typeCode,
  currency: facts.currency,
  guideline_id: facts.guidelineId,
  seller_name: facts.sellerName,
  seller_vat_id: facts.sellerVatId,
  seller_tax_number: facts.sellerTaxNumber,
  buyer_name: facts.buyerName,
  buyer_vat_id: facts.buyerVatId,
  grand_total: facts.grandTotal,
});

const embeddedColumns = (file: ArchivedSupplierFile) => ({
  xml_storage_bucket: file.bucket,
  xml_storage_key: file.key,
  xml_storage_generation: file.generation,
  xml_sha256: file.sha256,
  xml_size_bytes: file.sizeBytes,
});
