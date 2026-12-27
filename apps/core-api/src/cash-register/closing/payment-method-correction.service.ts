import { createHash } from 'node:crypto';
import {
  Injectable,
  UnprocessableEntityException,
  ConflictException,
} from '@nestjs/common';
import {
  CashBusinessCase,
  CashMovementState,
  CashTenderKind,
  LegalEntityCountry,
  PaymentStatus,
  Prisma,
  type CashClosing,
  type CashMovement,
  type CashRegister,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CashActorService } from '../cash-actor.service.js';
import { CashAuthorizationService } from '../cash-authorization.service.js';
import {
  BOOKED_STATES,
  cashOf,
  expectedCash,
} from '../movements/cash-balance.js';
import { oldDocumentsNeedAml } from '../movements/old-document-aml.js';
import {
  allocateTenders,
  type TenderShare,
} from '../payment/payment-allocation.js';
import type { ReceiptSnapshot } from '../payment/receipt-snapshot.js';
import {
  RegisterContextService,
  type RegisterActor,
} from '../payment/register-context.service.js';
import { RegisterPaymentService } from '../payment/register-payment.service.js';
import { RegisterSigningService } from '../payment/register-signing.service.js';
import type { CorrectPaymentMethodDto } from './cash-closing.dto.js';
import { takenBack } from './closing-figures.js';

type Tx = Prisma.TransactionClient;

const ZERO = new Prisma.Decimal(0);

type Original = CashMovement & {
  lines: Prisma.CashMovementLineGetPayload<object>[];
  tenders: Prisma.CashMovementTenderGetPayload<object>[];
};

type Fix = {
  actor: RegisterActor;
  register: CashRegister;
  original: Original;
  closing: CashClosing | null;
  dto: CorrectPaymentMethodDto;
  cashierName: string | null;
  total: Prisma.Decimal;
  /** What the closed day's difference takes back; zero when it explains nothing. */
  takeBack: Prisma.Decimal;
};

/**
 * AUT-4491 "Zahlart berichtigen": reversal and new payment in one step. The linked count
 * difference of a closed day is taken back with them, and only then the till is checked.
 */
@Injectable()
export class PaymentMethodCorrectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registers: RegisterContextService,
    private readonly actors: CashActorService,
    private readonly authorization: CashAuthorizationService,
    private readonly payments: RegisterPaymentService,
    private readonly signing: RegisterSigningService,
  ) {}

  /** The ids of the new movements: reversal, new payment and, if any, the taken-back difference. */
  async correct(
    siteId: string,
    movementId: string,
    dto: CorrectPaymentMethodDto,
  ): Promise<{ ids: string[] }> {
    const found = await this.payments.movement(siteId, movementId);
    // AUT-4499: not offered in Austria; its movements carry no request the provider could sign.
    if (found.country !== LegalEntityCountry.DE) {
      throw new UnprocessableEntityException({
        code: 'CASH_REGISTER_NOT_AVAILABLE',
        message: 'This register cannot correct the payment kind.',
      });
    }
    await this.authorization.clearCorrection(
      siteId,
      found.register_id,
      found.id,
    );
    const { actor, register } = await this.registers.atRegister(
      siteId,
      found.register_id,
    );
    const { key, movement: existing } = await this.payments.requestKey(
      actor.tenantId,
      dto.idempotencyKey,
    );
    if (existing?.corrects_movement_id === found.id) {
      return { ids: await this.idsOf(actor.tenantId, key) };
    }
    await this.registers.assertTakesPayments(actor, register);
    const fix = await this.plan(actor, register, found, dto);
    const ids = await this.book(fix, key).catch((error: unknown) => {
      // Two requests at once: the other one corrected this payment first.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'REGISTER_PAYMENT_ALREADY_CORRECTED',
          message: 'This entry cannot be corrected.',
        });
      }
      throw error;
    });
    for (const id of ids) await this.signing.sign(actor.tenantId, id);
    await this.resolveTerminal(fix);
    return { ids };
  }

  private async plan(
    actor: RegisterActor,
    register: CashRegister,
    found: CashMovement,
    dto: CorrectPaymentMethodDto,
  ): Promise<Fix> {
    await this.payments.assertCorrectable(actor.tenantId, found);
    const original = await this.prisma.cashMovement.findFirstOrThrow({
      where: { id: found.id, tenant_id: actor.tenantId },
      include: { lines: true, tenders: true },
    });
    const total = original.tenders.reduce(
      (sum, tender) => sum.plus(tender.amount),
      ZERO,
    );
    const isPayment =
      total.gt(0) &&
      original.lines.every(
        (line) => line.business_case === CashBusinessCase.FORDERUNGSAUFLOESUNG,
      );
    if (!isPayment) {
      throw new ConflictException({
        code: 'REGISTER_PAYMENT_NOT_CORRECTABLE',
        message: 'This entry cannot be corrected.',
      });
    }
    if (original.tenders.every((tender) => tender.kind === dto.kind)) {
      throw new UnprocessableEntityException({
        code: 'REGISTER_PAYMENT_METHOD_UNCHANGED',
        message: 'The payment already has this payment kind.',
      });
    }
    const closing = original.closing_id
      ? await this.prisma.cashClosing.findFirstOrThrow({
          where: { id: original.closing_id, tenant_id: actor.tenantId },
        })
      : null;
    const newCash = dto.kind === CashTenderKind.CASH ? total : ZERO;
    return {
      actor,
      register,
      original,
      closing,
      dto,
      total,
      cashierName: await this.actors.nameOf(actor.tenantId, actor.userId),
      takeBack: await this.takeBackOf(
        this.prisma,
        closing,
        newCash.minus(cashOf(original.tenders)),
      ),
    };
  }

  private async takeBackOf(
    db: Tx,
    closing: CashClosing | null,
    cashShift: Prisma.Decimal,
  ): Promise<Prisma.Decimal> {
    return closing
      ? takenBack(await this.remaining(db, closing), cashShift)
      : ZERO;
  }

  /** The count difference of a closed day that nothing has taken back yet. */
  private async remaining(
    db: Tx,
    closing: CashClosing,
  ): Promise<Prisma.Decimal> {
    const rows = await db.cashMovement.findMany({
      where: {
        tenant_id: closing.tenant_id,
        takes_back_closing_id: closing.id,
        signing_state: { in: BOOKED_STATES },
        lines: {
          some: { business_case: CashBusinessCase.DIFFERENZ_SOLL_IST },
        },
      },
      include: { tenders: true },
    });
    return rows.reduce(
      (sum, row) => sum.plus(cashOf(row.tenders)),
      closing.difference,
    );
  }

  private async book(fix: Fix, key: string): Promise<string[]> {
    const { actor, register } = fix;
    const keys = [key, `${key}:2`];
    if (!fix.takeBack.isZero()) keys.push(`${key}:3`);
    const drafts: CashMovement[] = [];
    try {
      for (const draftKey of keys) {
        drafts.push(await this.payments.start(actor, register, draftKey));
      }
      await this.prisma.$transaction((tx) => this.write(tx, fix, drafts));
    } catch (error) {
      for (const draft of drafts) {
        await this.payments.abandon(actor.tenantId, register, draft.id);
      }
      throw error;
    }
    return drafts.map((draft) => draft.id);
  }

  private async write(tx: Tx, fix: Fix, drafts: CashMovement[]) {
    const { actor, register, original, closing, dto } = fix;
    const [reversal, payment, difference] = drafts;
    const takesBackClosingId = closing?.id ?? null;
    // Again under the register's lock: another correction may have taken the difference back.
    await this.payments.lockMovement(tx, actor, register, reversal);
    const newCash = dto.kind === CashTenderKind.CASH ? fix.total : ZERO;
    const takeBack = await this.takeBackOf(
      tx,
      closing,
      newCash.minus(cashOf(original.tenders)),
    );
    if (!takeBack.equals(fix.takeBack)) {
      throw new ConflictException({
        code: 'REGISTER_CLOSING_CHANGED',
        message: 'The till has changed. Try again.',
      });
    }
    await this.payments.bookCorrection(tx, {
      actor,
      register,
      original,
      correction: reversal,
      reason: dto.reason.trim(),
      cashierName: fix.cashierName,
      methodFix: { takesBackClosingId },
    });
    await this.writePayment(tx, fix, payment, takesBackClosingId);
    if (difference) await this.writeDifference(tx, fix, difference);
    if ((await expectedCash(tx, actor.tenantId, register.id)).lt(0)) {
      throw new UnprocessableEntityException({
        code: 'CASH_BELOW_ZERO',
        message: 'There is not enough cash in the till.',
      });
    }
  }

  private async writePayment(
    tx: Tx,
    fix: Fix,
    movement: CashMovement,
    takesBackClosingId: string | null,
  ) {
    const { actor, register, original, dto, total } = fix;
    await this.payments.lockMovement(tx, actor, register, movement);
    const where = {
      tenant_id: actor.tenantId,
      site_id: register.site_id,
      movement_id: movement.id,
    };
    await tx.cashMovementLine.createMany({
      data: original.lines.map((line) => ({
        ...where,
        business_case: line.business_case,
        vat_key: line.vat_key,
        amount: line.amount,
        invoice_id: line.invoice_id,
        old_document_number: line.old_document_number,
        old_document_date: line.old_document_date,
        old_document_customer_name: line.old_document_customer_name,
      })),
    });
    const tenders = [{ kind: CashTenderKind[dto.kind], amount: total }];
    await tx.cashMovementTender.createMany({
      data: tenders.map((tender) => ({ ...where, ...tender })),
    });
    const parts = allocateTenders(
      original.lines.flatMap((line) =>
        line.invoice_id
          ? [{ invoiceId: line.invoice_id, amount: line.amount }]
          : [],
      ),
      dto.kind === CashTenderKind.CASH ? total : ZERO,
    );
    await this.assertAmlChecked(tx, fix, parts);
    const hash = createHash('sha256')
      .update(JSON.stringify(['method', original.id, dto.kind]))
      .digest('hex');
    const frozen = original.request_body as ReceiptSnapshot;
    await tx.cashMovement.update({
      where: { id: movement.id, tenant_id: actor.tenantId },
      data: {
        signing_state: CashMovementState.PENDING,
        ended_at: new Date(),
        reason: dto.reason.trim(),
        request_hash: hash,
        takes_back_closing_id: takesBackClosingId,
        request_body: await this.payments.snapshot(tx, {
          register,
          cashierName: fix.cashierName,
          invoices: frozen.invoices,
          tenders,
          change: null,
        }),
      },
    });
    // The new payment rows reopen to what the reversed ones would have.
    const reversed = await tx.payment.findMany({
      where: {
        tenant_id: actor.tenantId,
        cash_movement_id: original.id,
        status: PaymentStatus.SETTLED,
      },
      select: { invoice_id: true, bank_reopen_status: true },
    });
    await tx.payment.createMany({
      data: parts.map((part, index) => ({
        tenant_id: actor.tenantId,
        invoice_id: part.invoiceId,
        site_id: register.site_id,
        legal_entity_id: register.legal_entity_id,
        recorded_by_user_id: actor.userId,
        status: PaymentStatus.PENDING,
        method: part.kind,
        amount: part.amount,
        currency: 'EUR',
        idempotency_key: `${movement.idempotency_key}:${index + 1}`,
        request_hash: hash,
        cash_movement_id: movement.id,
        bank_reopen_status: reversed.find(
          (row) => row.invoice_id === part.invoiceId,
        )?.bank_reopen_status,
      })),
    });
  }

  /** Turning a payment into cash is taking cash: invoices and old-system documents alike. */
  private async assertAmlChecked(
    tx: Tx,
    { actor, original, dto }: Fix,
    parts: TenderShare[],
  ) {
    await this.payments.assertAmlChecked(
      tx,
      actor.tenantId,
      parts,
      dto.amlConfirmed,
    );
    if (dto.kind !== CashTenderKind.CASH || dto.amlConfirmed) return;
    const documents = original.lines.flatMap((line) =>
      line.old_document_number
        ? [{ number: line.old_document_number, amount: line.amount }]
        : [],
    );
    if (await oldDocumentsNeedAml(tx, actor.tenantId, documents)) {
      throw new ConflictException({
        code: 'CASH_AML_CONFIRMATION_REQUIRED',
        message: 'Confirm that the money laundering duties were checked.',
      });
    }
  }

  private async writeDifference(tx: Tx, fix: Fix, movement: CashMovement) {
    const { actor, register, closing, takeBack } = fix;
    await this.payments.lockMovement(tx, actor, register, movement);
    const where = {
      tenant_id: actor.tenantId,
      site_id: register.site_id,
      movement_id: movement.id,
    };
    await tx.cashMovementLine.create({
      data: {
        ...where,
        business_case: CashBusinessCase.DIFFERENZ_SOLL_IST,
        vat_key: 5,
        amount: takeBack,
      },
    });
    await tx.cashMovementTender.create({
      data: { ...where, kind: CashTenderKind.CASH, amount: takeBack },
    });
    await tx.cashMovement.update({
      where: { id: movement.id, tenant_id: actor.tenantId },
      data: {
        signing_state: CashMovementState.PENDING,
        ended_at: new Date(),
        reason: fix.dto.reason.trim(),
        request_hash: createHash('sha256').update(movement.id).digest('hex'),
        takes_back_closing_id: closing!.id,
      },
    });
  }

  /** A terminal difference of that day that this correction explains is done with. */
  private async resolveTerminal(fix: Fix): Promise<void> {
    const { actor, closing, original, dto, total } = fix;
    const newCard = dto.kind === CashTenderKind.CARD ? total : ZERO;
    const shift = newCard.minus(total.minus(cashOf(original.tenders)));
    if (!closing?.terminal_difference?.equals(shift)) return;
    await this.prisma.cashClosing.updateMany({
      where: {
        id: closing.id,
        tenant_id: actor.tenantId,
        terminal_resolved_at: null,
      },
      data: {
        terminal_resolved_at: new Date(),
        terminal_resolved_name: fix.cashierName,
        terminal_resolution_note: dto.reason.trim(),
      },
    });
  }

  private async idsOf(tenantId: string, key: string): Promise<string[]> {
    const rows = await this.prisma.cashMovement.findMany({
      where: {
        tenant_id: tenantId,
        idempotency_key: { in: [key, `${key}:2`, `${key}:3`] },
      },
      orderBy: { number: 'asc' },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }
}
