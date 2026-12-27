import { ConflictException, Injectable } from '@nestjs/common';
import { CashBusinessCase, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CashActorService } from '../cash-actor.service.js';
import { assertDayBeforeClosed } from '../cash-day.js';
import { needsAmlConfirmation, sumOf } from '../payment/payment-allocation.js';
import type { ReceiptSnapshot } from '../payment/receipt-snapshot.js';
import {
  RegisterContextService,
  type RegisterActor,
} from '../payment/register-context.service.js';
import { RegisterPaymentService } from '../payment/register-payment.service.js';
import { BOOKED_STATES } from './cash-balance.js';
import type {
  CashMovementResultDto,
  OldDocumentCheckDto,
  OldPaymentDto,
  OldPayoutDto,
} from './cash-movement.dto.js';
import { positive } from './cash-movement.service.js';
import { RegisterBookingService } from './register-booking.service.js';

type Db = Prisma.TransactionClient;

export type OldDocumentKind = 'payment' | 'payout';

function alreadyPaid() {
  return new ConflictException({
    code: 'CASH_OLD_NUMBER_ALREADY_PAID',
    message: 'This number was already paid. Confirm to take it again.',
  });
}

function refundReasonRequired() {
  return new ConflictException({
    code: 'CASH_REFUND_REASON_REQUIRED',
    message: 'Paid back another way than it was paid: give a reason.',
  });
}

/**
 * The first booking of an old invoice number (payment) or of an accounting credit note (payout).
 * A corrected entry and a correction do not count.
 */
export async function earlierOldDocument(
  db: Db,
  scope: { tenantId: string; legalEntityId: string },
  kind: OldDocumentKind,
  number: string,
) {
  const same = { equals: number, mode: 'insensitive' as const };
  return db.cashMovementLine.findFirst({
    where: {
      tenant_id: scope.tenantId,
      business_case: CashBusinessCase.FORDERUNGSAUFLOESUNG,
      ...(kind === 'payment'
        ? { old_document_number: same, accounting_credit_note_number: null }
        : { accounting_credit_note_number: same }),
      movement: {
        register: { legal_entity_id: scope.legalEntityId },
        signing_state: { in: BOOKED_STATES },
        corrects_movement_id: null,
        corrections: { none: { signing_state: { in: BOOKED_STATES } } },
      },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    include: {
      movement: {
        include: { tenders: true, register: { select: { name: true } } },
      },
    },
  });
}

/** AUT-4490: payment of an old-system invoice and the payout for one; no invoice and no payment row. */
@Injectable()
export class OldDocumentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registers: RegisterContextService,
    private readonly actors: CashActorService,
    private readonly payments: RegisterPaymentService,
    private readonly booking: RegisterBookingService,
  ) {}

  /** The notice shown before anything is booked. */
  async check(
    siteId: string,
    kind: OldDocumentKind,
    number: string,
  ): Promise<OldDocumentCheckDto> {
    const { tenantId, site } = await this.registers.site(siteId);
    const line = await earlierOldDocument(
      this.prisma,
      { tenantId, legalEntityId: site.legal_entity_id },
      kind,
      number,
    );
    return {
      earlier: line && {
        number: line.movement.number,
        registerName: line.movement.register.name,
        createdAt: line.movement.createdAt.toISOString(),
        amount: line.amount.abs().toFixed(2),
        tender: line.movement.tenders[0]?.kind ?? 'CASH',
      },
    };
  }

  async payment(
    siteId: string,
    registerId: string,
    dto: OldPaymentDto,
  ): Promise<CashMovementResultDto> {
    const { actor, register } = await this.atGermanRegister(siteId, registerId);
    const amounts = dto.documents.map((document) => positive(document.amount));
    const total = sumOf(amounts);
    const snapshot = await this.snapshot(actor, register, {
      tender: dto.tender,
      total,
      invoices: dto.documents.map((document, index) => ({
        number: document.number,
        date: new Date(document.date).toISOString(),
        amount: amounts[index].toFixed(2),
      })),
    });
    const ids = await this.booking.record({
      actor,
      idempotencyKey: dto.idempotencyKey,
      payload: [
        'old-payment',
        registerId,
        dto.tender,
        dto.customerName,
        dto.documents.map((entry) => [entry.number, entry.date, entry.amount]),
      ],
      check: async (db) => {
        if (!dto.confirmAlreadyPaid) {
          for (const document of dto.documents) {
            if (
              await earlierOldDocument(
                db,
                this.scope(actor),
                'payment',
                document.number,
              )
            ) {
              throw alreadyPaid();
            }
          }
        }
        if (dto.tender === 'CASH' && !dto.amlConfirmed) {
          await this.assertAmlChecked(db, actor, dto, amounts);
        }
      },
      parts: [
        {
          register,
          lines: dto.documents.map((document, index) => ({
            business_case: CashBusinessCase.FORDERUNGSAUFLOESUNG,
            vat_key: 5,
            amount: amounts[index],
            old_document_number: document.number,
            old_document_date: new Date(document.date),
            old_document_customer_name: dto.customerName,
          })),
          tenders: [{ kind: dto.tender, amount: total }],
          data: { request_body: snapshot },
        },
      ],
    });
    return { ids };
  }

  async payout(
    siteId: string,
    registerId: string,
    dto: OldPayoutDto,
  ): Promise<CashMovementResultDto> {
    const { actor, register } = await this.atGermanRegister(siteId, registerId);
    const amount = positive(dto.amount).negated();
    const snapshot = await this.snapshot(actor, register, {
      tender: dto.tender,
      total: amount,
      invoices: [
        {
          number: dto.creditNoteNumber,
          date: new Date(dto.creditNoteDate).toISOString(),
          amount: amount.toFixed(2),
          refund: true,
          oldInvoice: dto.oldInvoiceNumber,
        },
      ],
    });
    const ids = await this.booking.record({
      actor,
      idempotencyKey: dto.idempotencyKey,
      payload: [
        'old-payout',
        registerId,
        dto.tender,
        dto.customerName,
        dto.creditNoteNumber,
        dto.creditNoteDate,
        dto.oldInvoiceNumber,
        dto.amount,
      ],
      check: async (db) => {
        const scope = this.scope(actor);
        if (
          !dto.confirmAlreadyPaid &&
          (await earlierOldDocument(db, scope, 'payout', dto.creditNoteNumber))
        ) {
          throw alreadyPaid();
        }
        // How the old invoice was paid is only known when ACP took that money.
        const paid = await earlierOldDocument(
          db,
          scope,
          'payment',
          dto.oldInvoiceNumber,
        );
        const original = paid?.movement.tenders[0]?.kind;
        if (original && original !== dto.tender && !dto.reason) {
          throw refundReasonRequired();
        }
      },
      parts: [
        {
          register,
          lines: [
            {
              business_case: CashBusinessCase.FORDERUNGSAUFLOESUNG,
              vat_key: 5,
              amount,
              old_document_number: dto.oldInvoiceNumber,
              old_document_customer_name: dto.customerName,
              accounting_credit_note_number: dto.creditNoteNumber,
              accounting_credit_note_date: new Date(dto.creditNoteDate),
            },
          ],
          tenders: [{ kind: dto.tender, amount }],
          data: { request_body: snapshot, reason: dto.reason || null },
        },
      ],
    });
    return { ids };
  }

  /** Signed like every payment; the Austrian register takes payments with AUT-4499. */
  private async atGermanRegister(siteId: string, registerId: string) {
    const at = await this.registers.atRegister(siteId, registerId);
    await this.registers.assertTakesPayments(at.actor, at.register);
    await assertDayBeforeClosed(this.prisma, at.register);
    return at;
  }

  private scope(actor: RegisterActor) {
    return {
      tenantId: actor.tenantId,
      legalEntityId: actor.site.legal_entity_id,
    };
  }

  /** Cash of one receipt, or of one old invoice added over all its payments. */
  private async assertAmlChecked(
    db: Db,
    actor: RegisterActor,
    dto: OldPaymentDto,
    amounts: Prisma.Decimal[],
  ) {
    const earlier = new Map<string, Prisma.Decimal>();
    for (const document of dto.documents) {
      const rows = await db.cashMovementLine.findMany({
        where: {
          tenant_id: actor.tenantId,
          old_document_number: {
            equals: document.number,
            mode: 'insensitive',
          },
          accounting_credit_note_number: null,
          movement: {
            signing_state: { in: BOOKED_STATES },
            tenders: { some: { kind: 'CASH' } },
          },
        },
        select: { amount: true },
      });
      earlier.set(document.number, sumOf(rows.map((row) => row.amount)));
    }
    const parts = dto.documents.map((document, index) => ({
      invoiceId: document.number,
      kind: 'CASH' as const,
      amount: amounts[index],
    }));
    if (needsAmlConfirmation(parts, earlier)) {
      throw new ConflictException({
        code: 'CASH_AML_CONFIRMATION_REQUIRED',
        message: 'Confirm that the money laundering duties were checked.',
      });
    }
  }

  private async snapshot(
    actor: RegisterActor,
    register: Parameters<RegisterPaymentService['snapshot']>[1]['register'],
    input: {
      tender: 'CASH' | 'CARD';
      total: Prisma.Decimal;
      invoices: ReceiptSnapshot['invoices'];
    },
  ) {
    const cashierName = await this.actors.nameOf(actor.tenantId, actor.userId);
    return this.prisma.$transaction((tx) =>
      this.payments.snapshot(tx, {
        register,
        cashierName,
        invoices: input.invoices,
        tenders: [{ kind: input.tender, amount: input.total }],
        change: null,
      }),
    );
  }
}
