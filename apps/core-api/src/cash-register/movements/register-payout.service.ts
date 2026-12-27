import { Injectable } from '@nestjs/common';
import { CashBusinessCase, Prisma, type CashTenderKind } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CashActorService } from '../cash-actor.service.js';
import { assertDayBeforeClosed } from '../cash-day.js';
import { RegisterContextService } from '../payment/register-context.service.js';
import { RegisterPaymentService } from '../payment/register-payment.service.js';
import { RegisterBookingService } from './register-booking.service.js';

export type RegisterPayoutInput = {
  siteId: string;
  registerId: string;
  idempotencyKey: string;
  payload: unknown[];
  amount: Prisma.Decimal;
  tender: CashTenderKind;
  invoiceId: string;
  reason: string | null;
  /** Credit still there; repeated under the lock. */
  check: (db: Prisma.TransactionClient) => Promise<void>;
  /** The payment row of the payout, linked to the movement. */
  book: (tx: Prisma.TransactionClient, movementId: string) => Promise<void>;
};

/** AUT-4490: a customer credit paid out of the register as a signed refund. */
@Injectable()
export class RegisterPayoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registers: RegisterContextService,
    private readonly actors: CashActorService,
    private readonly payments: RegisterPaymentService,
    private readonly booking: RegisterBookingService,
  ) {}

  async payOut(input: RegisterPayoutInput): Promise<void> {
    const { actor, register } = await this.registers.atRegister(
      input.siteId,
      input.registerId,
    );
    await this.registers.assertTakesPayments(actor, register);
    await assertDayBeforeClosed(this.prisma, register);
    // The line names the credit note the credit comes from, when there is one.
    const creditNote = await this.prisma.creditNote.findFirst({
      where: {
        tenant_id: actor.tenantId,
        original_invoice_id: input.invoiceId,
        status: 'FINALIZED',
      },
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
      select: { id: true, credit_number: true, date: true },
    });
    const invoice = await this.prisma.invoice.findFirstOrThrow({
      where: { id: input.invoiceId, tenant_id: actor.tenantId },
      select: { invoice_number: true, date: true },
    });
    const amount = input.amount.negated();
    const cashierName = await this.actors.nameOf(actor.tenantId, actor.userId);
    const snapshot = await this.prisma.$transaction((tx) =>
      this.payments.snapshot(tx, {
        register,
        cashierName,
        invoices: [
          {
            number: creditNote?.credit_number ?? invoice.invoice_number ?? '',
            date: (creditNote?.date ?? invoice.date).toISOString(),
            amount: amount.toFixed(2),
            refund: true,
            ...(creditNote
              ? { oldInvoice: invoice.invoice_number ?? '' }
              : { overpayment: true }),
          },
        ],
        tenders: [{ kind: input.tender, amount }],
        change: null,
      }),
    );
    await this.booking.record({
      actor,
      idempotencyKey: input.idempotencyKey,
      payload: input.payload,
      check: input.check,
      after: (tx, [movement]) => input.book(tx, movement.id),
      parts: [
        {
          register,
          lines: [
            {
              business_case: CashBusinessCase.FORDERUNGSAUFLOESUNG,
              vat_key: 5,
              amount,
              ...(creditNote
                ? { credit_note_id: creditNote.id }
                : { invoice_id: input.invoiceId }),
            },
          ],
          tenders: [{ kind: input.tender, amount }],
          data: { request_body: snapshot, reason: input.reason },
        },
      ],
    });
  }
}
