import { Injectable } from '@nestjs/common';
import {
  AuditLogAction,
  type Prisma,
  type SupplierEInvoiceReceipt,
} from '@prisma/client';
import { AuditService } from '../../audit/audit.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { claimDraftRevision } from '../../purchase/purchase-invoice-draft-conflict.js';
import {
  ACTIVE_BILL_WHERE,
  claimEInvoiceReceipt,
} from '../../purchase/purchase-invoice-e-invoice.js';
import { billTransaction } from '../../purchase/purchase-invoice.helpers.js';
import { lockSingleTenantTableRow } from '../../purchase/purchase-lock.helpers.js';
import { SupplierEInvoiceAccess } from './supplier-e-invoice-access.js';
import {
  assertConfirmed,
  billMismatch,
  notDraftable,
} from './supplier-e-invoice-errors.js';
import {
  ATTACH_BILL_SELECT,
  attachConfirmations,
  type ConfirmCode,
  isAttachableReceipt,
  isBillOfReceipt,
} from './supplier-e-invoice-relations.js';

type AttachRequest = {
  purchaseInvoiceId: string;
  vendorId: string;
  confirm: ConfirmCode[];
};

/**
 * Links a received invoice to a bill that already exists (AUT-4302). Only the link is written: amounts,
 * lines, status, payments and stock stay.
 */
@Injectable()
export class SupplierEInvoiceAttachService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly access: SupplierEInvoiceAccess,
  ) {}

  async attach(
    receiptId: string,
    request: AttachRequest,
  ): Promise<{ purchaseInvoiceId: string }> {
    const { id, tenant_id } = await this.access.requireReceipt(receiptId);
    await billTransaction(this.prisma, (tx) =>
      this.link(tx, { id, tenant_id }, request),
    );
    return { purchaseInvoiceId: request.purchaseInvoiceId };
  }

  private async link(
    tx: Prisma.TransactionClient,
    {
      id: receiptId,
      tenant_id,
    }: Pick<SupplierEInvoiceReceipt, 'id' | 'tenant_id'>,
    { purchaseInvoiceId: billId, vendorId, confirm }: AttachRequest,
  ): Promise<void> {
    // Bill before receipt, like every other path that locks both.
    await lockSingleTenantTableRow(tx, 'purchase_invoices', tenant_id, billId);
    const receipt = await claimEInvoiceReceipt(tx, {
      tenantId: tenant_id,
      receiptId,
    });
    if (!isAttachableReceipt(receipt)) throw notDraftable();
    const bill = await tx.purchaseInvoice.findFirst({
      where: {
        ...ACTIVE_BILL_WHERE,
        id: billId,
        tenant_id,
        vendor_id: vendorId,
      },
      select: ATTACH_BILL_SELECT,
    });
    if (!bill || !isBillOfReceipt(receipt, bill)) throw billMismatch();
    const required = attachConfirmations(receipt, bill.vendor);
    assertConfirmed(required, confirm);

    // A form that is open on this draft gets the normal conflict.
    if (bill.status === 'DRAFT') {
      await claimDraftRevision(tx, tenant_id, billId, undefined);
    }
    await tx.purchaseInvoice.updateMany({
      where: { id: billId, tenant_id },
      data: { supplier_e_invoice_receipt_id: receiptId },
    });
    await this.audit.recordTenantMutation(
      {
        entityType: 'SupplierEInvoiceReceipt',
        entityId: receiptId,
        action: AuditLogAction.UPDATE,
        after: {
          event: 'ATTACHED_TO_BILL',
          purchase_invoice_id: billId,
          confirmations: required,
        },
      },
      tx,
    );
  }
}
