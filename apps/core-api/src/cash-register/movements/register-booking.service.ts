import { createHash } from 'node:crypto';
import { ConflictException, Injectable } from '@nestjs/common';
import {
  CashBusinessCase,
  CashMovementState,
  LegalEntityCountry,
  Prisma,
  type CashMovement,
  type CashRegister,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { withAtSignBody } from '../austria/at-sign-body.js';
import type { ReceiptSnapshot } from '../payment/receipt-snapshot.js';
import {
  RegisterContextService,
  type RegisterActor,
} from '../payment/register-context.service.js';
import { RegisterPaymentService } from '../payment/register-payment.service.js';
import { RegisterSigningService } from '../payment/register-signing.service.js';
import { assertTillCovers, cashOf } from './cash-balance.js';

type Tx = Prisma.TransactionClient;

export type BookingLine = Omit<
  Prisma.CashMovementLineCreateManyInput,
  'tenant_id' | 'site_id' | 'movement_id'
> & { amount: Prisma.Decimal };

export type BookingPart = {
  register: CashRegister;
  lines: BookingLine[];
  tenders: { kind: 'CASH' | 'CARD'; amount: Prisma.Decimal }[];
  data?: Omit<
    Prisma.CashMovementUncheckedUpdateInput,
    'signing_state' | 'ended_at' | 'request_hash'
  >;
};

export type Booking = {
  actor: RegisterActor;
  idempotencyKey: string;
  /** Everything that makes this request what it is; a repeated one is answered with the first. */
  payload: unknown[];
  parts: BookingPart[];
  /** Run before the TSE starts and again under the lock. */
  check?: (db: Tx) => Promise<void>;
  /** The count difference of a closing, booked while the register is locked for it. */
  duringCount?: boolean;
  /** Rows that belong to the movements, in the same transaction. */
  after?: (tx: Tx, movements: CashMovement[]) => Promise<void>;
};

/**
 * Germany signs every movement; Austria only what is paid or paid out for an invoice (AUT-4499),
 * and freezes the request with it.
 */
function finished(part: BookingPart, draft: CashMovement) {
  const endedAt = new Date();
  const austrian = part.register.country === LegalEntityCountry.AT;
  const signed =
    !austrian ||
    part.lines.some(
      (line) => line.business_case === CashBusinessCase.FORDERUNGSAUFLOESUNG,
    );
  return {
    signing_state: signed
      ? CashMovementState.PENDING
      : CashMovementState.NOT_REQUIRED,
    ended_at: endedAt,
    ...(austrian && signed
      ? {
          request_body: withAtSignBody(
            part.data!.request_body as ReceiptSnapshot,
            draft.number,
            endedAt,
          ),
        }
      : {}),
  };
}

function alreadyFinished() {
  return new ConflictException({
    code: 'REGISTER_PAYMENT_ALREADY_FINISHED',
    message: 'This payment is already finished.',
  });
}

/**
 * AUT-4490: records movements that are complete when they are sent (no dialog stays open at the
 * TSE): start, book in one transaction, sign. Austrian ones that are no sale need no signature.
 */
@Injectable()
export class RegisterBookingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registers: RegisterContextService,
    private readonly payments: RegisterPaymentService,
    private readonly signing: RegisterSigningService,
  ) {}

  /** The ids of the movements, one per part. */
  async record(booking: Booking): Promise<string[]> {
    const { actor, parts, idempotencyKey } = booking;
    const hash = createHash('sha256')
      .update(JSON.stringify(booking.payload))
      .digest('hex');
    const { key } = await this.payments.requestKey(
      actor.tenantId,
      idempotencyKey,
    );
    const keys = parts.map((_, index) => (index ? `${key}:${index + 1}` : key));
    const known = await this.alreadyBooked(actor.tenantId, keys, hash);
    if (known) return known;
    for (const part of parts) {
      await this.registers.assertRecordsCash(actor, part.register);
    }
    // Refused before a draft exists; both are checked again under the lock.
    await booking.check?.(this.prisma);
    for (const part of parts) {
      await assertTillCovers(
        this.prisma,
        actor.tenantId,
        part.register.id,
        cashOf(part.tenders),
      );
    }
    const drafts: CashMovement[] = [];
    try {
      for (const [index, part] of parts.entries()) {
        drafts.push(
          await this.payments.start(actor, part.register, keys[index], {
            duringCount: booking.duringCount,
          }),
        );
      }
      await this.prisma.$transaction((tx) =>
        this.book(tx, booking, drafts, hash),
      );
    } catch (error) {
      for (const [index, draft] of drafts.entries()) {
        await this.payments.abandon(
          actor.tenantId,
          parts[index].register,
          draft.id,
        );
      }
      throw error;
    }
    for (const draft of drafts) {
      await this.signing.sign(actor.tenantId, draft.id);
    }
    return drafts.map((draft) => draft.id);
  }

  /** A repeated request gets its movements back; one that changed is refused. */
  private async alreadyBooked(
    tenantId: string,
    keys: string[],
    hash: string,
  ): Promise<string[] | null> {
    const earlier = await this.prisma.cashMovement.findMany({
      where: { tenant_id: tenantId, idempotency_key: { in: keys } },
    });
    if (!earlier.length) return null;
    const known = keys.map((key) =>
      earlier.find((row) => row.idempotency_key === key),
    );
    if (known.some((row) => row?.request_hash !== hash)) {
      throw alreadyFinished();
    }
    return known.map((row) => row!.id);
  }

  private async book(
    tx: Tx,
    booking: Booking,
    drafts: CashMovement[],
    hash: string,
  ) {
    const { actor, parts } = booking;
    for (const [index, part] of parts.entries()) {
      const state = await this.payments.lockMovement(
        tx,
        actor,
        part.register,
        drafts[index],
      );
      if (state !== CashMovementState.DRAFT) throw alreadyFinished();
    }
    await booking.check?.(tx);
    for (const [index, part] of parts.entries()) {
      const where = {
        tenant_id: actor.tenantId,
        site_id: part.register.site_id,
        movement_id: drafts[index].id,
      };
      await assertTillCovers(
        tx,
        actor.tenantId,
        part.register.id,
        cashOf(part.tenders),
      );
      await tx.cashMovementLine.createMany({
        data: part.lines.map((line) => ({ ...line, ...where })),
      });
      await tx.cashMovementTender.createMany({
        data: part.tenders.map((tender) => ({ ...tender, ...where })),
      });
      await tx.cashMovement.update({
        where: { id: drafts[index].id, tenant_id: actor.tenantId },
        data: {
          ...part.data,
          ...finished(part, drafts[index]),
          request_hash: hash,
        },
      });
    }
    await booking.after?.(tx, drafts);
  }
}
