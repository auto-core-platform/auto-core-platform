import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  InvoiceStatus,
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
  lockSitesAndAssertActive,
} from '../site/document-retarget.helpers.js';
import { SiteContextService } from '../site/site-context.service.js';
import { resolveSiteTimeZone } from '../sales/helpers/invoice-number.helpers.js';
import {
  buildInvoiceSnapshotV2,
  resolvePayerTermsSource,
  type InvoiceSnapshotV2,
  type InvoiceSnapshotV2Margin,
} from './invoice-snapshot-v2.js';
import {
  lockInvoiceSource,
  resolveInvoiceOwnershipFromSource,
} from './invoice-ownership.resolver.js';
import {
  loadTenantDefaultLocale,
  resolveCustomerDocumentLanguage,
} from '../common/i18n/customer-document-language.js';
import {
  assertBrandingWriterEnabled,
  assertCommitmentContextMatches,
  assertAtHighValueBusinessRecipientUid,
  assertCustomerComplete,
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

export type { InvoiceCommitmentContext, InvoiceSourceIdentity };

export type InvoiceWithRelations = Invoice & {
  items: InvoiceItem[];
  customer: Customer;
  vehicle: Vehicle | null;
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
};

async function loadBillToPaymentTermsDays(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  workshopOrderId: string | null,
): Promise<number | null> {
  if (!workshopOrderId) {
    return null;
  }
  const order = await tx.workshopOrder.findFirst({
    where: { id: workshopOrderId, tenant_id: tenantId, site_id: siteId },
    select: { bill_to_customer: { select: { payment_terms_days: true } } },
  });
  return order?.bill_to_customer?.payment_terms_days ?? null;
}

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

@Injectable()
export class InvoiceSnapshotCommitService {
  constructor(private readonly siteContext: SiteContextService) {}

  async lockCommitmentContext(
    tx: Prisma.TransactionClient,
    tenantId: string,
    sourceIdentity: InvoiceSourceIdentity,
    date: Date,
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
    await lockSitesAndAssertActive(tx, tenantId, [sourceOwnership.siteId]);
    await lockFinanceSettingsAndAssertOpen(tx, tenantId, date);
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
      /** Trade-in allowance netted on a vehicle sale. Only the UID threshold reads it; it is not billed here. */
      inKindCredit?: Prisma.Decimal;
    },
  ): Promise<PreparedInvoiceSnapshot> {
    const { tx, tenantId, invoice, margin, inKindCredit } = input;
    const invoiceNumber = input.invoiceNumber ?? invoice.invoice_number ?? '';
    assertSupportedTaxProfile(invoice.tax_mode);
    const commitmentContext =
      input.commitmentContext ??
      (await this.lockCommitmentContext(tx, tenantId, invoice, invoice.date));
    assertCommitmentContextMatches(tenantId, invoice, commitmentContext);
    const { ownership } = commitmentContext;

    if (input.lockInvoiceRow !== false) {
      await this.lockInvoiceRow(tx, tenantId, invoice.id);
    }

    const seller = await loadAndValidateSeller(
      tx,
      tenantId,
      ownership.legalEntityId,
      invoice.customer,
    );
    assertCustomerComplete(invoice.customer);
    assertAtHighValueBusinessRecipientUid({
      seller,
      customer: invoice.customer,
      // A vehicle trade-in lowers the amount billed, not the consideration for the car, so the threshold counts it.
      totalGross: invoice.total_gross.add(inKindCredit ?? 0),
    });
    const profile = await loadAccountingProfile(
      tx,
      tenantId,
      ownership.legalEntityId,
    );
    const lineAllocations = await resolveInvoiceLineAllocations(
      tx,
      tenantId,
      invoice,
      seller,
      profile,
    );

    const timeZone = await resolveSiteTimeZone(tx, tenantId, ownership.siteId);
    const billToPaymentTermsDays = await loadBillToPaymentTermsDays(
      tx,
      tenantId,
      ownership.siteId,
      invoice.workshop_order_id,
    );
    const paymentDays = resolveInvoicePaymentTermsDays(
      resolvePayerTermsSource(invoice.customer, billToPaymentTermsDays),
      seller,
    );
    const { supplyFrom, supplyTo, dueDate } = computeInvoiceDates(
      invoice,
      paymentDays,
      timeZone,
    );

    const committedAt = new Date();
    const branding = await resolveBrandingSnapshot(
      tx,
      tenantId,
      ownership.legalEntityId,
      committedAt,
    );
    const tenantDefaultLocale = await loadTenantDefaultLocale(tx, tenantId);
    const documentLocale = resolveCustomerDocumentLanguage(
      invoice.customer,
      tenantDefaultLocale,
    );
    const snapshot = buildInvoiceSnapshotV2({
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
      branding,
      committedAt,
      documentLocale,
      timeZone,
      billToPaymentTermsDays,
    });

    return {
      snapshot,
      ownership,
      dueDate,
      supplyFrom,
      supplyTo,
      logoAssetId: branding.logo?.asset_id ?? null,
    };
  }

  async persistV2Snapshot(
    tx: Prisma.TransactionClient,
    tenantId: string,
    invoiceId: string,
    prepared: PreparedInvoiceSnapshot,
  ): Promise<void> {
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
        data: { accounting_snapshot: items[0].accounting_allocation },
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
