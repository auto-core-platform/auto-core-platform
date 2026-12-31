import { Injectable, Logger } from '@nestjs/common';
import { AuditLogAction, type SupplierEInvoiceReceipt } from '@prisma/client';
import { AuditService } from '../../audit/audit.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { CreatePurchaseInvoiceDto } from '../../purchase/dto/create-purchase-invoice.dto.js';
import { PurchaseInvoiceService } from '../../purchase/purchase-invoice.service.js';
import { addCalendarDays } from '../../sales/helpers/invoice-number.helpers.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { SupplierEInvoiceAccess } from './supplier-e-invoice-access.js';
import type { SupplierEInvoiceContent } from './supplier-e-invoice-content.js';
import { buildDraftLines } from './supplier-e-invoice-draft.js';
import {
  alreadyUsed,
  assertConfirmed,
  notDraftable,
  siteCountry,
} from './supplier-e-invoice-errors.js';
import { loadMatchPool } from './supplier-e-invoice-match.loader.js';
import { matchInvoiceLines } from './supplier-e-invoice-match.js';
import {
  type ConfirmCode,
  type EInvoiceRelations,
  isDraftable,
  loadEInvoiceRelations,
  type RelatedVendor,
} from './supplier-e-invoice-relations.js';

const DEFAULT_PAYMENT_TERM_DAYS = 30;

/** Makes a purchase bill draft from a received invoice (AUT-4302). It never posts or pays. */
@Injectable()
export class SupplierEInvoiceDraftService {
  private readonly logger = new Logger(SupplierEInvoiceDraftService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly siteContext: SiteContextService,
    private readonly audit: AuditService,
    private readonly access: SupplierEInvoiceAccess,
    private readonly bills: PurchaseInvoiceService,
  ) {}

  async create(
    receiptId: string,
    vendorId: string,
    confirm: ConfirmCode[],
  ): Promise<{ purchaseInvoiceId: string }> {
    const receipt = await this.access.requireReceipt(receiptId);
    const relations = await loadEInvoiceRelations(
      this.prisma,
      receipt,
      vendorId,
    );
    if (relations.activeBillId) throw alreadyUsed();
    if (!isDraftable(receipt)) throw notDraftable();
    assertConfirmed(relations.draftConfirmations, confirm);
    return this.createBill(receipt, relations);
  }

  /**
   * The draft nobody has to ask for: only when the VAT ID names the vendor and nothing needs a person.
   * A failure leaves the receipt in the list and never fails the upload or the check.
   */
  async createAutomatically(receiptId: string): Promise<void> {
    try {
      const receipt = await this.access.requireReceipt(receiptId);
      if (receipt.status !== 'VALID' || !isDraftable(receipt)) return;
      const relations = await loadEInvoiceRelations(this.prisma, receipt);
      if (needsNoPerson(relations)) await this.createBill(receipt, relations);
    } catch (error) {
      // Messages can quote the file, so only the kind of error is logged.
      this.logger.warn(
        `No automatic draft for supplier e-invoice ${receiptId}: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
    }
  }

  private async createBill(
    receipt: SupplierEInvoiceReceipt,
    { vendor, sameSellerVendorIds, draftConfirmations }: EInvoiceRelations,
  ): Promise<{ purchaseInvoiceId: string }> {
    if (!vendor) throw notDraftable();
    await this.assertSiteCountry(receipt);
    const bill = await this.bills.create(await this.toBill(receipt, vendor), {
      eInvoice: {
        receiptId: receipt.id,
        expectedStatus: receipt.status,
        sameSellerVendorIds,
        onCreated: (tx, billId) =>
          this.audit.recordTenantMutation(
            {
              entityType: 'SupplierEInvoiceReceipt',
              entityId: receipt.id,
              action: AuditLogAction.UPDATE,
              after: {
                event: 'DRAFT_CREATED',
                purchase_invoice_id: billId,
                confirmations: draftConfirmations,
              },
            },
            tx,
          ),
      },
    });
    return { purchaseInvoiceId: bill.id };
  }

  /** A bill is saved with the VAT rates of the active site's country. */
  private async assertSiteCountry(
    receipt: SupplierEInvoiceReceipt,
  ): Promise<void> {
    const { tenant_id } = receipt;
    const [site, company] = await Promise.all([
      this.prisma.site.findFirst({
        where: { id: await this.siteContext.getSiteId(), tenant_id },
        select: { legal_entity: { select: { country_iso: true } } },
      }),
      this.prisma.legalEntity.findFirst({
        where: { id: receipt.legal_entity_id, tenant_id },
        select: { country_iso: true },
      }),
    ]);
    if (site?.legal_entity.country_iso !== company?.country_iso) {
      throw siteCountry();
    }
  }

  private async toBill(
    receipt: SupplierEInvoiceReceipt,
    vendor: RelatedVendor,
  ): Promise<CreatePurchaseInvoiceDto> {
    // Written only by the check service, in this shape.
    const content = receipt.content as unknown as SupplierEInvoiceContent;
    const pool = await loadMatchPool(this.prisma, {
      tenantId: receipt.tenant_id,
      vendorId: vendor.id,
      legalEntityId: receipt.legal_entity_id,
      siteIds: await this.siteContext.listAuthorizedSiteIds(),
    });
    const matches = new Map(
      matchInvoiceLines(content, pool).map((match) => [match.lineNo, match]),
    );
    return {
      vendorId: vendor.id,
      legalEntityId: receipt.legal_entity_id,
      ...billHead(receipt, content, vendor),
      items: buildDraftLines(content).map(({ eInvoiceLineNo, ...line }) => {
        if (eInvoiceLineNo === null) return line;
        const match = matches.get(eInvoiceLineNo);
        return {
          ...line,
          eInvoiceLineNo,
          assignmentOpen: match?.isOpen ?? false,
          ...(match?.itemId ? { purchaseOrderItemId: match.itemId } : {}),
        };
      }),
    };
  }
}

const needsNoPerson = (relations: EInvoiceRelations): boolean =>
  relations.sellers.suggestion === 'ONE' &&
  relations.sellers.isProvenByVatId &&
  relations.draftConfirmations.length === 0 &&
  relations.activeBillId === null &&
  relations.existingBill === null;

function billHead(
  receipt: SupplierEInvoiceReceipt,
  content: SupplierEInvoiceContent,
  vendor: RelatedVendor,
) {
  if (!receipt.issue_date || !receipt.invoice_number) throw notDraftable();
  const invoiceDate = receipt.issue_date.toISOString().slice(0, 10);
  return {
    vendorInvoiceNumber: receipt.invoice_number,
    invoiceDate,
    dueDate: dueDateOf(invoiceDate, content.dueDate, vendor),
    ...skontoOf(invoiceDate, vendor),
    documentTotal: receipt.grand_total?.toNumber() ?? null,
  };
}

export function dueDateOf(
  invoiceDate: string,
  fileDueDate: string | null,
  vendor: Pick<RelatedVendor, 'payment_term_days'>,
): string {
  return fileDueDate && fileDueDate >= invoiceDate
    ? fileDueDate
    : addCalendarDays(
        invoiceDate,
        vendor.payment_term_days ?? DEFAULT_PAYMENT_TERM_DAYS,
      );
}

export function skontoOf(
  invoiceDate: string,
  vendor: Pick<RelatedVendor, 'skonto_days' | 'skonto_percent'>,
): { skontoDeadline?: string; skontoPercent?: number } {
  const percent = vendor.skonto_percent?.toNumber() ?? 0;
  if (percent <= 0 || vendor.skonto_days === null) return {};
  return {
    skontoDeadline: addCalendarDays(invoiceDate, vendor.skonto_days),
    skontoPercent: percent,
  };
}
