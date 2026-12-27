import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  CashMovementState,
  InvoiceStatus,
  PaymentStatus,
  Prisma,
  RegisterOutageKind,
} from '@prisma/client';
import {
  computeInvoiceBalance,
  invoiceBalanceSelect,
} from '../../finance/receivables/invoice-balance.js';
import { resolveReversalDay } from '../../finance/reversal-day.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SETTLEABLE_INVOICE_STATUSES } from '../../settlement/settlement.constants.js';
import {
  GERMAN_TSE_PROVIDER,
  TseProviderError,
  type GermanTseProvider,
  type TseRegisterRef,
  type TseTransaction,
} from '../germany/german-tse.types.js';
import {
  failureText,
  storedTransaction,
  tseAmounts,
  tseRef,
} from './register-tse.js';

export type SigningOutcome =
  { transaction: TseTransaction } | { error: string };

const SIGNING_INCLUDE = {
  register: true,
  tenders: true,
  lines: true,
} satisfies Prisma.CashMovementInclude;

type PendingMovement = Prisma.CashMovementGetPayload<{
  include: typeof SIGNING_INCLUDE;
}>;

/** Whether the start answer of the transaction was received while the movement was a DRAFT. */
function wasStarted(movement: { tse_data: Prisma.JsonValue }): boolean {
  return !!(movement.tse_data as { start?: unknown } | null)?.start;
}

/**
 * AUT-4489: the TSE side of a movement. Once the money is taken (PENDING) a movement always ends as
 * SIGNED or UNSIGNED_TSE_FAILURE; the payment counts either way and is never signed later.
 */
@Injectable()
export class RegisterSigningService {
  private readonly logger = new Logger(RegisterSigningService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(GERMAN_TSE_PROVIDER)
    private readonly tse: GermanTseProvider,
  ) {}

  /** Finishes the transaction of a PENDING movement; a failed start is repeated first. */
  async sign(tenantId: string, movementId: string): Promise<void> {
    const movement = await this.pending(tenantId, movementId);
    if (!movement) return;
    await this.finalize(movement, await this.finish(movement));
  }

  /**
   * After a crash: the transaction is read by its id. A still open one is finished once more, which
   * completes the same transaction. Anything else without a signature is a failure.
   */
  async recover(tenantId: string, movementId: string): Promise<void> {
    const movement = await this.pending(tenantId, movementId);
    if (!movement) return;
    await this.finalize(movement, await this.readOrFinish(movement));
  }

  private pending(tenantId: string, movementId: string) {
    return this.prisma.cashMovement.findFirst({
      where: {
        id: movementId,
        tenant_id: tenantId,
        signing_state: CashMovementState.PENDING,
      },
      include: SIGNING_INCLUDE,
    });
  }

  private async readOrFinish(
    movement: PendingMovement,
  ): Promise<SigningOutcome> {
    const ref = tseRef(movement.register);
    try {
      const found = await this.tse.readTransaction(ref, movement.id);
      if (found?.state === 'FINISHED') return { transaction: found };
      if (found?.state !== 'ACTIVE') {
        return { error: 'TSE transaction is not open after a restart' };
      }
    } catch (error) {
      return this.failed(error);
    }
    return this.finish(movement, true);
  }

  private async finish(
    movement: PendingMovement,
    open = wasStarted(movement),
  ): Promise<SigningOutcome> {
    const ref: TseRegisterRef = tseRef(movement.register);
    try {
      if (!open) await this.tse.startTransaction(ref, movement.id);
      return {
        transaction: await this.tse.finishTransaction(
          ref,
          movement.id,
          tseAmounts(movement.tenders, movement.lines),
        ),
      };
    } catch (error) {
      return this.failed(error);
    }
  }

  private failed(error: unknown): SigningOutcome {
    if (!(error instanceof TseProviderError)) throw error;
    if (error.kind === 'rejected' || error.kind === 'environment_mismatch') {
      // An admin has to look: the provider refused money that was already taken.
      this.logger.error(`Register payment left unsigned: ${error.message}`);
    }
    return { error: failureText(error) };
  }

  /** Sets the final state once, settles or reverses the payments and keeps the outage log. */
  private async finalize(
    movement: PendingMovement,
    outcome: SigningOutcome,
  ): Promise<void> {
    const signed = 'transaction' in outcome;
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.cashMovement.updateMany({
        where: {
          id: movement.id,
          tenant_id: movement.tenant_id,
          signing_state: CashMovementState.PENDING,
        },
        data: signed
          ? {
              signing_state: CashMovementState.SIGNED,
              response_body: storedTransaction(outcome.transaction),
            }
          : {
              signing_state: CashMovementState.UNSIGNED_TSE_FAILURE,
              error_text: outcome.error,
            },
      });
      if (count === 0) return;
      if (movement.corrects_movement_id) {
        await this.reverseOriginal(tx, movement);
      } else {
        await this.settle(tx, movement);
      }
      await this.logOutage(tx, movement, signed);
    });
  }

  private async settle(
    tx: Prisma.TransactionClient,
    movement: PendingMovement,
  ) {
    const scope = {
      tenant_id: movement.tenant_id,
      cash_movement_id: movement.id,
      status: PaymentStatus.PENDING,
    };
    const payments = await tx.payment.findMany({
      where: scope,
      select: { invoice_id: true },
    });
    await tx.payment.updateMany({
      where: scope,
      data: { status: PaymentStatus.SETTLED },
    });
    for (const invoiceId of new Set(payments.map((row) => row.invoice_id))) {
      const invoice = await tx.invoice.findFirstOrThrow({
        where: { id: invoiceId, tenant_id: movement.tenant_id },
        select: invoiceBalanceSelect(movement.tenant_id),
      });
      if (computeInvoiceBalance(invoice).outstanding.gt(0)) continue;
      // Never fails: the money is taken, whatever happened to the invoice meanwhile.
      await tx.invoice.updateMany({
        where: {
          id: invoiceId,
          tenant_id: movement.tenant_id,
          status: { in: [...SETTLEABLE_INVOICE_STATUSES] },
        },
        data: { status: InvoiceStatus.PAID },
      });
    }
  }

  /** The invoices are open again only now, with the correction in its final state. */
  private async reverseOriginal(
    tx: Prisma.TransactionClient,
    movement: PendingMovement,
  ) {
    const scope = {
      tenant_id: movement.tenant_id,
      cash_movement_id: movement.corrects_movement_id,
      status: PaymentStatus.SETTLED,
    };
    const payments = await tx.payment.findMany({
      where: scope,
      select: { invoice_id: true, bank_reopen_status: true, amount: true },
    });
    await tx.payment.updateMany({
      where: scope,
      data: {
        status: PaymentStatus.REVERSED,
        reversed_at: new Date(),
        reversed_on: resolveReversalDay(undefined, []),
        reversal_reason: movement.reason,
      },
    });
    // A reversed refund gives the credit back; the invoice stays as it is.
    for (const payment of payments.filter((row) => row.amount.gt(0))) {
      // AUT-4491: a corrected payment kind may already have paid the invoice again.
      const invoice = await tx.invoice.findFirstOrThrow({
        where: { id: payment.invoice_id, tenant_id: movement.tenant_id },
        select: invoiceBalanceSelect(movement.tenant_id),
      });
      if (computeInvoiceBalance(invoice).outstanding.isZero()) continue;
      await tx.invoice.updateMany({
        where: {
          id: payment.invoice_id,
          tenant_id: movement.tenant_id,
          status: InvoiceStatus.PAID,
        },
        data: { status: payment.bank_reopen_status ?? InvoiceStatus.ISSUED },
      });
    }
  }

  private async logOutage(
    tx: Prisma.TransactionClient,
    movement: PendingMovement,
    signed: boolean,
  ) {
    const open = {
      tenant_id: movement.tenant_id,
      register_id: movement.register_id,
      kind: RegisterOutageKind.TSE,
      ended_at: null,
    };
    if (signed) {
      await tx.registerOutage.updateMany({
        where: open,
        data: { ended_at: new Date() },
      });
      return;
    }
    if (await tx.registerOutage.findFirst({ where: open })) return;
    await tx.registerOutage.create({
      data: {
        ...open,
        site_id: movement.site_id,
        started_at: movement.ended_at ?? new Date(),
        reason: 'TSE not reachable',
      },
    });
  }
}
