import { Injectable, NotFoundException } from '@nestjs/common';
import {
  AuditLogAction,
  InvoiceTaxCase,
  InvoiceTaxMode,
  SalesOrderStatus,
  type Prisma,
} from '@prisma/client';
import { AuditService } from '../../audit/audit.service.js';
import {
  LAST_ATTEMPT_START_MS,
  runWithTransactionRetry,
} from '../../common/prisma/run-with-transaction-retry.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { assertBillToCustomerInTenant } from '../../customer/customer-bill-to.helpers.js';
import { lockFinanceSettings } from '../../finance/fiscal-lock.helpers.js';
import { suggestTaxCase } from '../../invoices/tax-case/tax-case.js';
import { loadTaxCaseContext } from '../../invoices/tax-case/tax-case-context.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  lockLegalEntityAndAssertActive,
  lockSitesBeforeFinanceSettings,
} from '../../site/document-retarget.helpers.js';
import { SiteContextService } from '../../site/site-context.service.js';
import {
  collectiveInvoiceConcurrent,
  collectiveRecipientNotAllowed,
  collectiveRecipientNotChangeable,
} from './collective-invoice-errors.js';
import type { ChangeCollectiveRecipientDto } from './dto/change-collective-recipient.dto.js';

type Tx = Prisma.TransactionClient;

interface RecipientChange {
  tenantId: string;
  siteId: string;
  legalEntityId: string;
  creditNoteId: string;
  recipientId: string;
}

interface OpenDelivery {
  id: string;
  sales_order_id: string;
}

/** The rules of the handover: a named customer and domestic VAT, because the snapshot always freezes DOMESTIC. */
async function assertRecipientAllowed(
  tx: Tx,
  { tenantId, legalEntityId, recipientId }: RecipientChange,
  salesOrderId: string,
): Promise<void> {
  await assertBillToCustomerInTenant(tx, tenantId, recipientId);
  const recipient = await tx.customer.findFirstOrThrow({
    where: { id: recipientId, tenant_id: tenantId },
    select: {
      is_walk_in: true,
      type: true,
      vat_id: true,
      address_country: true,
    },
  });
  if (recipient.is_walk_in) throw collectiveRecipientNotAllowed();
  const seller = await tx.legalEntity.findFirstOrThrow({
    where: { id: legalEntityId, tenant_id: tenantId },
    select: { country_iso: true, vat_id: true },
  });
  const context = await loadTaxCaseContext(
    tx,
    tenantId,
    {
      sales_order_id: salesOrderId,
      workshop_order_id: null,
      vehicle_sale_id: null,
      tax_mode: InvoiceTaxMode.STANDARD,
      customer: recipient,
    },
    seller,
    new Date(),
  );
  if (suggestTaxCase(context) !== InvoiceTaxCase.DOMESTIC) {
    throw collectiveRecipientNotAllowed();
  }
}

/** Both places, orders first: the used credit amount and the erasure check read only the order. */
async function writeRecipient(
  tx: Tx,
  { tenantId, siteId, recipientId }: RecipientChange,
  deliveries: readonly OpenDelivery[],
): Promise<void> {
  const orders = {
    tenant_id: tenantId,
    site_id: siteId,
    id: { in: deliveries.map((row) => row.sales_order_id) },
  };
  // An order names a payer only when it is somebody else.
  await tx.salesOrder.updateMany({
    where: { ...orders, customer_id: recipientId },
    data: { bill_to_customer_id: null, payer_order_number: null },
  });
  await tx.salesOrder.updateMany({
    where: { ...orders, customer_id: { not: recipientId } },
    // AUT-4910: the number belongs to the recipient, so another one starts without it.
    data: { bill_to_customer_id: recipientId, payer_order_number: null },
  });
  await tx.salesDelivery.updateMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      id: { in: deliveries.map((row) => row.id) },
    },
    data: { recipient_customer_id: recipientId },
  });
}

/**
 * AUT-4541: after a credit note for a billing error the user chooses who gets the new invoice, for all deliveries the
 * note released and that are not billed again. Repeating it changes nothing, so it needs no idempotency key.
 */
@Injectable()
export class CollectiveInvoiceRecipientService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly audit: AuditService,
  ) {}

  async change({
    creditNoteId,
    recipientCustomerId,
  }: ChangeCollectiveRecipientDto): Promise<void> {
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const creditNote = await this.prisma.creditNote.findFirst({
      where: {
        id: creditNoteId,
        tenant_id: tenantId,
        site_id: { in: authorizedSiteIds },
      },
      select: { site_id: true, legal_entity_id: true },
    });
    if (!creditNote) throw new NotFoundException('Credit note not found');
    const change: RecipientChange = {
      tenantId,
      siteId: creditNote.site_id,
      legalEntityId: creditNote.legal_entity_id,
      creditNoteId,
      recipientId: recipientCustomerId,
    };
    await runWithTransactionRetry(
      () =>
        this.prisma.$transaction((tx) => this.changeInTransaction(tx, change)),
      {
        onExhausted: collectiveInvoiceConcurrent,
        lastAttemptStartMs: LAST_ATTEMPT_START_MS,
      },
    );
  }

  /** Lock order of ADR-0023; issuing and reversing wait at the finance settings, so the deliveries stay open. */
  private async changeInTransaction(
    tx: Tx,
    change: RecipientChange,
  ): Promise<void> {
    const { tenantId, siteId, creditNoteId, recipientId } = change;
    await lockLegalEntityAndAssertActive(tx, tenantId, change.legalEntityId);
    await lockSitesBeforeFinanceSettings(tx, tenantId, [siteId]);
    await lockFinanceSettings(tx, tenantId);
    const deliveries = await tx.salesDelivery.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        sales_order: { status: SalesOrderStatus.DELIVERED },
        lines: {
          some: {
            invoice_links: {
              some: { released_by_credit_note_id: creditNoteId },
            },
          },
        },
      },
      select: { id: true, sales_order_id: true, recipient_customer_id: true },
      orderBy: [{ delivery_date: 'asc' }, { delivery_number: 'asc' }],
    });
    if (deliveries.length === 0) throw collectiveRecipientNotChangeable();
    await assertRecipientAllowed(tx, change, deliveries[0].sales_order_id);
    const changed = deliveries.filter(
      (row) => row.recipient_customer_id !== recipientId,
    );
    if (changed.length === 0) return;
    await writeRecipient(tx, change, changed);
    // Deliveries are not audited; the credit note is the document the user works on.
    await this.audit.recordTenantMutation(
      {
        entityType: 'CreditNote',
        entityId: creditNoteId,
        action: AuditLogAction.UPDATE,
        source: 'collective_recipient_change',
        before: { recipient_customer_id: changed[0].recipient_customer_id },
        after: { recipient_customer_id: recipientId },
        changedFields: ['recipient_customer_id'],
      },
      tx,
    );
  }
}
