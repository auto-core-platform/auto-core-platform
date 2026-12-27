import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  CashMovementState,
  LegalEntityCountry,
  Prisma,
  RegisterOutageKind,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AtSigningService } from '../austria/at-signing.service.js';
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
import { applyMovementMoney } from './register-outcome.js';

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
    private readonly austria: AtSigningService,
  ) {}

  /** Finishes the transaction of a PENDING movement; a failed start is repeated first. */
  async sign(tenantId: string, movementId: string): Promise<void> {
    const movement = await this.pending(tenantId, movementId);
    if (!movement) return;
    // Austria signs through the queue of the register and may sign later (AUT-4499).
    if (movement.country === LegalEntityCountry.AT) {
      await this.austria.sign(tenantId, movement.register_id, movement.id);
      return;
    }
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
      await applyMovementMoney(tx, movement);
      await this.logOutage(tx, movement, signed);
    });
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
