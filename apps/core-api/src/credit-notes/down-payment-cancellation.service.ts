import {
  ForbiddenException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  DOWN_PAYMENT_MONEY_STATUSES,
  openDownPaymentWhere,
  receivedMoney,
  type DownPaymentSource,
} from '../invoices/down-payment-settlement.js';
import { CreditNotePdfService } from './credit-note-pdf.service.js';
import { CREDIT_NOTE_WRITE_ROLES } from './credit-note-read-access.js';
import { CreditNotesService } from './credit-notes.service.js';

/** What happens with a paid down payment when its order is cancelled. */
export const DOWN_PAYMENT_RESOLUTIONS = ['PAY_BACK', 'KEEP_AS_CREDIT'] as const;
export type DownPaymentResolution = (typeof DOWN_PAYMENT_RESOLUTIONS)[number];

export const DOWN_PAYMENT_RESOLUTION_REQUIRED =
  'DOWN_PAYMENT_RESOLUTION_REQUIRED';
export const DOWN_PAYMENT_CREDIT_NOT_ALLOWED =
  'DOWN_PAYMENT_CREDIT_NOT_ALLOWED';

/**
 * AUT-4689: a cancelled order will not be delivered, so its open down payment invoices are credited. Money
 * already received becomes customer credit; the user says whether it is paid back or kept.
 */
@Injectable()
export class DownPaymentCancellationService {
  constructor(
    private readonly creditNotes: CreditNotesService,
    private readonly creditNotePdfs: CreditNotePdfService,
    private readonly tenantContext: TenantContextService,
  ) {}

  /**
   * Runs inside the cancelling transaction; a refusal rolls the cancellation back. Returns the new credit notes,
   * whose PDFs the caller requests with `requestPdfs` after the commit.
   */
  async creditOpenDownPayments(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      source: DownPaymentSource;
      resolution: DownPaymentResolution | undefined;
      reason: string;
    },
  ): Promise<string[]> {
    const { tenantId, resolution } = input;
    const found = await this.findOpen(tx, tenantId, input.source);
    if (found.length === 0) return [];
    this.assertMayCredit();

    // Locks first: a payment booked meanwhile must not slip past the question.
    await this.creditNotes.lockForCredit(tx, tenantId, {
      siteIds: found.flatMap((row) => row.invoice.site_id ?? []),
      invoiceIds: found.map((row) => row.invoice_id),
    });
    // Read again: one of them may have been credited while this waited.
    const open = await this.findOpen(tx, tenantId, input.source);
    const paid = await this.withMoney(
      tx,
      tenantId,
      open.map((row) => row.invoice_id),
    );
    if (paid.size > 0 && !resolution) {
      throw new UnprocessableEntityException({
        code: DOWN_PAYMENT_RESOLUTION_REQUIRED,
        message: 'Say whether the down payment is paid back or kept as credit.',
      });
    }

    const creditNoteIds: string[] = [];
    for (const row of open) {
      creditNoteIds.push(
        await this.creditNotes.creditDownPaymentInTransaction(tx, {
          tenantId,
          invoiceId: row.invoice_id,
          reason: input.reason,
        }),
      );
    }
    if (resolution === 'PAY_BACK') {
      await tx.invoiceDownPayment.updateMany({
        where: { tenant_id: tenantId, invoice_id: { in: [...paid] } },
        data: { payout_requested_at: new Date() },
      });
    }
    return creditNoteIds;
  }

  private findOpen(
    tx: Prisma.TransactionClient,
    tenantId: string,
    source: DownPaymentSource,
  ) {
    return tx.invoiceDownPayment.findMany({
      where: openDownPaymentWhere(tenantId, source),
      select: {
        id: true,
        invoice_id: true,
        invoice: { select: { site_id: true } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  async requestPdfs(creditNoteIds: readonly string[]): Promise<void> {
    for (const id of creditNoteIds) {
      await this.creditNotePdfs.requestGenerationAfterFinalize(id);
    }
  }

  /** Cancelling does not widen who may write credit notes (AUT-1352). */
  private assertMayCredit(): void {
    const role = this.tenantContext.getAuthenticatedUser()?.role ?? '';
    if (CREDIT_NOTE_WRITE_ROLES.has(role)) return;
    throw new ForbiddenException({
      code: DOWN_PAYMENT_CREDIT_NOT_ALLOWED,
      message:
        'This order has a down payment. Only an owner or admin can cancel it.',
    });
  }

  /** The down payment invoices that hold money. */
  private async withMoney(
    tx: Prisma.TransactionClient,
    tenantId: string,
    invoiceIds: string[],
  ): Promise<Set<string>> {
    const payments = await tx.payment.findMany({
      where: {
        tenant_id: tenantId,
        invoice_id: { in: invoiceIds },
        status: { in: DOWN_PAYMENT_MONEY_STATUSES },
      },
      select: { invoice_id: true, amount: true },
    });
    return new Set(
      invoiceIds.filter((id) =>
        receivedMoney(
          payments.filter((payment) => payment.invoice_id === id),
        ).gt(0),
      ),
    );
  }
}
