import { assertInvoiceRecipient } from './invoice-recipient.js';
import { loadCustomFieldBlocks } from './invoice-snapshot-custom-fields.js';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  InvoiceLineKind,
  InvoiceStatus,
  InvoiceTaxCase,
  InvoiceTaxMode,
  Prisma,
  type Customer,
  type Invoice,
  type InvoiceItem,
  type Vehicle,
} from '@prisma/client';
import { lockFinanceSettingsAndAssertOpen } from '../finance/fiscal-lock.helpers.js';
import {
  lockLegalEntityAndAssertActive,
  lockSitesBeforeFinanceSettings,
} from '../site/document-retarget.helpers.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  calendarDateInTimeZone,
  resolveSiteTimeZone,
} from '../sales/helpers/invoice-number.helpers.js';
import { assertPdfRenderableText } from '../pdf-typst/typst-snapshot.js';
import { buildInvoiceDocument } from './invoice-pdf.document.js';
import { toRenderableInvoiceSnapshot } from './invoice-snapshot-render.adapter.js';
import { loadInvoiceDocumentReferences } from './invoice-document-references.helpers.js';
import { loadInvoiceWarrantyClaims } from './invoice-warranty-claims.js';
import {
  payerReferenceOf,
  type PayerReferenceOrder,
} from './invoice-payer-reference.helpers.js';
import {
  buildInvoiceSnapshotV2,
  type InvoiceSnapshotV2,
  type InvoiceSnapshotV2Margin,
} from './invoice-snapshot-v2.js';
import {
  assertNoDownPaymentOnTaxCase,
  assertViesConfirmed,
  buildSnapshotTaxCase,
  parseTaxCaseEvidence,
  withTaxCaseRates,
} from './tax-case/tax-case.js';
import { loadTaxCaseContext } from './tax-case/tax-case-context.js';
import { createMissingProofTask } from './tax-case/tax-case-proof-task.js';
import {
  lockInvoiceSource,
  resolveInvoiceOwnershipFromSource,
} from './invoice-ownership.resolver.js';
import type { DeductedDownPayment } from './down-payment-settlement.js';
import {
  loadTenantDefaultLocale,
  resolveCustomerDocumentLanguage,
} from '../common/i18n/customer-document-language.js';
import {
  assertBrandingWriterEnabled,
  assertCommitmentContextMatches,
  assertAtHighValueBusinessRecipientUid,
  assertOwnershipUnchanged,
  assertSourceOwnershipMatchesIdentity,
  assertSupportedTaxProfile,
  computeInvoiceDates,
  loadAccountingProfile,
  loadAndValidateSeller,
  resolveBrandingSnapshot,
  resolveInvoiceLineAllocations,
  resolveInvoicePaymentTermsDays,
  type InvoiceCommitmentContext,
  type InvoiceSourceIdentity,
} from './invoice-snapshot-v2.helpers.js';
import { paysImmediately } from './invoice-snapshot-v2.js';

export type { InvoiceCommitmentContext, InvoiceSourceIdentity };

export type InvoiceWithRelations = Invoice & {
  items: InvoiceItem[];
  customer: Customer;
  vehicle: Vehicle | null;
  workshop_order?:
    ({ customer_id: string | null } & PayerReferenceOrder) | null;
};

export type CommitInvoiceSnapshotInput = {
  tx: Prisma.TransactionClient;
  tenantId: string;
  invoice: InvoiceWithRelations;
  invoiceNumber: string;
  margin?: InvoiceSnapshotV2Margin;
  lockInvoiceRow?: boolean;
  commitmentContext?: InvoiceCommitmentContext;
};

export type PreparedInvoiceSnapshot = {
  snapshot: InvoiceSnapshotV2;
  ownership: InvoiceCommitmentContext['ownership'];
  dueDate: Date;
  supplyFrom: Date;
  supplyTo: Date;
  logoAssetId: string | null;
  customerId: string;
};

export async function lockInvoiceRowForUpdate(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
): Promise<void> {
  // eslint-disable-next-line no-restricted-syntax -- tenant-scoped invoice lock follows the ordered source lock.
  const invoiceRows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id
    FROM invoices
    WHERE id = ${invoiceId}
      AND tenant_id = ${tenantId}
    FOR UPDATE
  `;
  if (invoiceRows.length !== 1) {
    throw new NotFoundException('Invoice not found');
  }
}

/** The order customer (Auftraggeber) when the invoice is issued to a different bill-to customer, else null. */
export async function loadOrderingCustomer(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoice: InvoiceWithRelations,
): Promise<Customer | null> {
  const orderCustomerId = invoice.workshop_order?.customer_id ?? null;
  if (!orderCustomerId || orderCustomerId === invoice.customer_id) {
    return null;
  }
  return tx.customer.findFirst({
    where: { id: orderCustomerId, tenant_id: tenantId },
  });
}

/**
 * AUT-3315: the invoice date is the issue day. The supply date keeps the old draft day; a due date set by
 * hand stays, the default one is computed from the issue day.
 */
function redateInvoiceToIssueDay<
  T extends Pick<Invoice, 'date' | 'supply_date_from' | 'supply_date_to'>,
>(invoice: T, issueDate: Date, timeZone: string): T {
  // Same default as computeInvoiceDates: the draft's calendar day in the site time zone, as noon UTC.
  const draftDay = new Date(
    `${calendarDateInTimeZone(invoice.date, timeZone)}T12:00:00.000Z`,
  );
  const supplyFrom = invoice.supply_date_from ?? draftDay;
  return {
    ...invoice,
    date: issueDate,
    supply_date_from: supplyFrom,
    supply_date_to: invoice.supply_date_to ?? supplyFrom,
  };
}

@Injectable()
export class InvoiceSnapshotCommitService {
  constructor(private readonly siteContext: SiteContextService) {}

  async lockCommitmentContext(
    tx: Prisma.TransactionClient,
    tenantId: string,
    sourceIdentity: InvoiceSourceIdentity,
    /** `null`: the invoice is being issued now; the context then carries `issueDate`. */
    date: Date | null,
  ): Promise<InvoiceCommitmentContext> {
    assertBrandingWriterEnabled();

    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds(tx);
    const sourceOwnership = await resolveInvoiceOwnershipFromSource(
      tx,
      tenantId,
      authorizedSiteIds,
      sourceIdentity,
    );
    assertSourceOwnershipMatchesIdentity(sourceIdentity, sourceOwnership);

    await lockLegalEntityAndAssertActive(
      tx,
      tenantId,
      sourceOwnership.legalEntityId,
    );
    await lockSitesBeforeFinanceSettings(tx, tenantId, [
      sourceOwnership.siteId,
    ]);
    const effectiveDate = await lockFinanceSettingsAndAssertOpen(
      tx,
      tenantId,
      date,
      sourceOwnership.legalEntityId,
    );
    await lockInvoiceSource(tx, tenantId, authorizedSiteIds, sourceIdentity);

    const ownership = await resolveInvoiceOwnershipFromSource(
      tx,
      tenantId,
      authorizedSiteIds,
      sourceIdentity,
    );
    assertOwnershipUnchanged(sourceOwnership, ownership);

    return {
      tenantId,
      sourceIdentity,
      authorizedSiteIds: [...authorizedSiteIds],
      ownership,
      ...(date === null ? { issueDate: effectiveDate } : {}),
    };
  }

  async lockInvoiceRow(
    tx: Prisma.TransactionClient,
    tenantId: string,
    invoiceId: string,
  ): Promise<void> {
    await lockInvoiceRowForUpdate(tx, tenantId, invoiceId);
  }

  async prepareV2Snapshot(
    input: Omit<CommitInvoiceSnapshotInput, 'invoiceNumber'> & {
      invoiceNumber?: string;
      /** Trade-in taken as part payment of a vehicle sale; frozen on the snapshot, the total stays. */
      inKindOffset?: { description: string; amount: Prisma.Decimal };
      /** Reservation deposit already received; frozen on the snapshot, the total stays. */
      depositPaid?: { amount: Prisma.Decimal; receivedOn: Date };
      /** AUT-3338: the invoice is a down payment invoice. */
      downPaymentDocument?: boolean;
      /** AUT-3338: down payments its negative lines deduct. */
      downPayments?: DeductedDownPayment[];
      /** False for read-only callers (the preview): the brand logo row is read, not locked. */
      lockLogo?: boolean;
      /** AUT-3315: issue the draft with today's date; ignored when `commitmentContext` is passed. */
      issueNow?: boolean;
    },
  ): Promise<PreparedInvoiceSnapshot> {
    const { tx, tenantId, margin, inKindOffset } = input;
    let invoice = input.invoice;
    const invoiceNumber = input.invoiceNumber ?? invoice.invoice_number ?? '';
    assertSupportedTaxProfile(invoice.tax_mode);
    const commitmentContext =
      input.commitmentContext ??
      (await this.lockCommitmentContext(
        tx,
        tenantId,
        invoice,
        input.issueNow ? null : invoice.date,
      ));
    assertCommitmentContextMatches(tenantId, invoice, commitmentContext);
    const { ownership } = commitmentContext;
    const timeZone = await resolveSiteTimeZone(tx, tenantId, ownership.siteId);
    if (commitmentContext.issueDate) {
      invoice = redateInvoiceToIssueDay(
        invoice,
        commitmentContext.issueDate,
        timeZone,
      );
    }

    if (input.lockInvoiceRow !== false) {
      await this.lockInvoiceRow(tx, tenantId, invoice.id);
    }

    const seller = await loadAndValidateSeller(
      tx,
      tenantId,
      ownership.legalEntityId,
      invoice.customer,
    );
    assertInvoiceRecipient(seller, invoice);
    assertAtHighValueBusinessRecipientUid({
      seller,
      customer: invoice.customer,
      totalGross: invoice.total_gross,
    });
    const profile = await loadAccountingProfile(
      tx,
      tenantId,
      ownership.legalEntityId,
    );
    const taxCase = await resolveSnapshotTaxCase(tx, tenantId, invoice, seller);
    assertNoDownPaymentOnTaxCase(taxCase, input.downPayments);
    invoice = withTaxCaseRates(invoice, invoice.tax_case);
    const lineAllocations = await resolveInvoiceLineAllocations(
      tx,
      tenantId,
      invoice,
      seller,
      profile,
    );

    const paymentDays = resolveInvoicePaymentTermsDays(
      invoice.customer,
      seller,
    );
    const { supplyFrom, supplyTo, dueDate } = computeInvoiceDates(
      // AUT-4520: for "sofort" a due date typed on the draft does not count.
      paysImmediately(invoice.customer)
        ? { ...invoice, due_date_manual: false }
        : invoice,
      paymentDays,
      timeZone,
    );

    const committedAt = new Date();
    const branding = await resolveBrandingSnapshot(
      tx,
      tenantId,
      ownership.legalEntityId,
      committedAt,
      { lockLogo: input.lockLogo ?? true },
    );
    const tenantDefaultLocale = await loadTenantDefaultLocale(tx, tenantId);
    const documentLocale = resolveCustomerDocumentLanguage(
      invoice.customer,
      tenantDefaultLocale,
    );
    const orderingCustomer = await loadOrderingCustomer(tx, tenantId, invoice);
    const documentReferences = await loadInvoiceDocumentReferences(
      tx,
      tenantId,
      commitmentContext.authorizedSiteIds,
      invoice,
    );
    const warrantyClaims = await loadInvoiceWarrantyClaims(
      tx,
      tenantId,
      invoice,
    );
    const customFieldBlocks = await loadCustomFieldBlocks(
      tx,
      tenantId,
      invoice,
      documentLocale,
    );
    const snapshot = buildInvoiceSnapshotV2({
      customFieldBlocks,
      warrantyClaims,
      orderingCustomer,
      documentReferences,
      payerReference: payerReferenceOf(invoice),
      invoice: {
        ...invoice,
        invoice_number: invoiceNumber,
        due_date: dueDate,
        supply_date_from: supplyFrom,
        supply_date_to: supplyTo,
      },
      seller,
      siteId: ownership.siteId,
      legalEntityId: ownership.legalEntityId,
      lineAllocations,
      margin,
      inKindOffset,
      depositPaid: input.depositPaid,
      downPaymentDocument: input.downPaymentDocument,
      downPayments: input.downPayments,
      branding,
      committedAt,
      documentLocale,
      timeZone,
      taxCase,
    });

    return {
      snapshot,
      ownership,
      dueDate,
      supplyFrom,
      supplyTo,
      logoAssetId: branding.logo?.asset_id ?? null,
      customerId: invoice.customer_id,
    };
  }

  async persistV2Snapshot(
    tx: Prisma.TransactionClient,
    tenantId: string,
    invoiceId: string,
    prepared: PreparedInvoiceSnapshot,
  ): Promise<void> {
    assertInvoiceTextRenderable(tenantId, invoiceId, prepared.snapshot);
    const taxCase = prepared.snapshot.tax_case;
    if (taxCase) assertViesConfirmed(taxCase);
    const isMarginScheme =
      prepared.snapshot.tax_mode === InvoiceTaxMode.MARGIN_SCHEME;
    await tx.invoice.updateMany({
      where: { id: invoiceId, tenant_id: tenantId },
      data: {
        site_id: prepared.ownership.siteId,
        legal_entity_id: prepared.ownership.legalEntityId,
        currency: 'EUR',
        date: new Date(`${prepared.snapshot.date}T12:00:00.000Z`),
        supply_date_from: prepared.supplyFrom,
        supply_date_to: prepared.supplyTo,
        due_date: prepared.dueDate,
        ...(!isMarginScheme
          ? {
              total_net: new Prisma.Decimal(prepared.snapshot.total_net),
              total_tax: new Prisma.Decimal(prepared.snapshot.total_tax),
              total_gross: new Prisma.Decimal(prepared.snapshot.total_gross),
            }
          : {}),
        snapshot: prepared.snapshot,
      },
    });

    // Lines of the same revenue category and tax rate share one allocation: one update per distinct allocation, not per line.
    const itemsByAllocation = new Map<string, InvoiceSnapshotV2['items']>();
    for (const item of prepared.snapshot.items) {
      const key = JSON.stringify(item.accounting_allocation);
      itemsByAllocation.set(key, [...(itemsByAllocation.get(key) ?? []), item]);
    }
    for (const items of itemsByAllocation.values()) {
      await tx.invoiceItem.updateMany({
        where: {
          id: { in: items.map((item) => item.id) },
          tenant_id: tenantId,
          invoice_id: invoiceId,
        },
        data: {
          accounting_snapshot: items[0].accounting_allocation,
          // AUT-3330: the draft lines keep the domestic rate until here.
          ...(taxCase
            ? { tax_rate: 0, tax_reason: null, gross_unit_price: null }
            : {}),
        },
      });
    }

    // AUT-644: a tax-free document has no Altteil VAT line (see withTaxCaseRates), so it is not issued with one.
    if (taxCase) {
      await tx.invoiceItem.deleteMany({
        where: {
          tenant_id: tenantId,
          invoice_id: invoiceId,
          line_kind: InvoiceLineKind.ALTTEIL_VAT,
        },
      });
    }

    if (prepared.logoAssetId) {
      await tx.invoiceBrandAssetReference.create({
        data: {
          tenant_id: tenantId,
          legal_entity_id: prepared.ownership.legalEntityId,
          invoice_id: invoiceId,
          asset_id: prepared.logoAssetId,
        },
      });
    }

    if (taxCase) {
      await createMissingProofTask(tx, {
        tenantId,
        siteId: prepared.ownership.siteId,
        invoiceId,
        customerId: prepared.customerId,
        supplyDate: prepared.supplyTo,
        taxCase,
      });
    }
  }

  async commitV2Snapshot(
    input: CommitInvoiceSnapshotInput,
  ): Promise<InvoiceSnapshotV2> {
    const prepared = await this.prepareV2Snapshot(input);
    await this.persistV2Snapshot(
      input.tx,
      input.tenantId,
      input.invoice.id,
      prepared,
    );
    return prepared.snapshot;
  }
}

/** The frozen tax-case block; refuses a case whose conditions are not met any more. */
async function resolveSnapshotTaxCase(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoice: InvoiceWithRelations,
  seller: Parameters<typeof loadTaxCaseContext>[3],
) {
  if (!invoice.tax_case || invoice.tax_case === InvoiceTaxCase.DOMESTIC) {
    return undefined;
  }
  return buildSnapshotTaxCase(
    invoice.tax_case,
    await loadTaxCaseContext(tx, tenantId, invoice, seller, invoice.date),
    parseTaxCaseEvidence(invoice.tax_case_evidence, invoice.customer.vat_id),
  );
}

/**
 * An issued snapshot is frozen: refuse text its PDF could never show (422) before that.
 * Checks what the document prints; the logo bytes play no part in that.
 */
function assertInvoiceTextRenderable(
  tenantId: string,
  invoiceId: string,
  snapshot: InvoiceSnapshotV2,
): void {
  const renderable = toRenderableInvoiceSnapshot(snapshot, null, invoiceId);
  if (!renderable) return;
  const { branding } = renderable;
  const document = buildInvoiceDocument(
    {
      ...renderable,
      ...(branding ? { branding: { ...branding, logo: null } } : {}),
    },
    { tenantId },
  );
  assertPdfRenderableText(document.snapshot);
}

export function assertInvoiceHasSourceDocument(invoice: {
  sales_order_id: string | null;
  workshop_order_id: string | null;
  vehicle_sale_id: string | null;
  status: InvoiceStatus;
}): void {
  if (
    invoice.status !== InvoiceStatus.DRAFT &&
    invoice.status !== InvoiceStatus.ISSUED &&
    invoice.status !== InvoiceStatus.FINALIZED
  ) {
    return;
  }

  if (
    !invoice.sales_order_id &&
    !invoice.workshop_order_id &&
    !invoice.vehicle_sale_id
  ) {
    throw new BadRequestException({
      code: 'SOURCE_DOCUMENT_REQUIRED',
      message:
        'Invoice issuance requires a source document with persisted site ownership.',
    });
  }
}
