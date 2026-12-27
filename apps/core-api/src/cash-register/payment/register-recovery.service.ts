import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  CashMovementState,
  LegalEntityCountry,
  Prisma,
  type CashRegister,
} from '@prisma/client';
import { RequestContextService } from '../../common/services/request-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SystemPrismaService } from '../../prisma/system-prisma.service.js';
import { runForEachTenant } from '../../scheduler/run-for-each-tenant.js';
import { AtSigningService } from '../austria/at-signing.service.js';
import {
  GERMAN_TSE_PROVIDER,
  TseProviderError,
  type GermanTseProvider,
} from '../germany/german-tse.types.js';
import { RegisterPaymentService } from './register-payment.service.js';
import { RegisterSigningService } from './register-signing.service.js';
import { storedTransaction, tseRef } from './register-tse.js';

export const CASH_MOVEMENT_RECOVERY_JOB = 'cash-movement-recovery';

/** A running "Bezahlt" request is done long before this. */
export const PENDING_GRACE_MS = 2 * 60_000;
/** The dialog cancels after 15 idle minutes; this catches a closed browser. */
export const DRAFT_LIMIT_MS = 60 * 60_000;
/** The provider keeps data for three months; older open ends are not asked about. */
const FOLLOW_UP_WINDOW_MS = 30 * 24 * 60 * 60_000;
const BATCH = 50;

type Unsigned = Prisma.CashMovementGetPayload<{ include: { register: true } }>;

/**
 * AUT-4489: gives every movement a decision. PENDING after a crash ends signed or unsigned, an
 * abandoned dialog is cancelled, and after an outage the open TSE transaction is closed (or a
 * signature that turns out to exist is noted once). AUT-4499: Austrian movements are signed
 * later from here.
 */
@Injectable()
export class RegisterRecoveryService {
  private readonly logger = new Logger(RegisterRecoveryService.name);

  constructor(
    private readonly systemPrisma: SystemPrismaService,
    private readonly requestContext: RequestContextService,
    private readonly prisma: PrismaService,
    private readonly signing: RegisterSigningService,
    private readonly payments: RegisterPaymentService,
    private readonly austria: AtSigningService,
    @Inject(GERMAN_TSE_PROVIDER)
    private readonly tse: GermanTseProvider,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE, { name: CASH_MOVEMENT_RECOVERY_JOB })
  async recover(): Promise<void> {
    await this.run();
  }

  async run(): Promise<boolean> {
    return this.systemPrisma.withCronJobLock(
      CASH_MOVEMENT_RECOVERY_JOB,
      () =>
        runForEachTenant(
          {
            systemPrisma: this.systemPrisma,
            requestContext: this.requestContext,
            logger: this.logger,
          },
          CASH_MOVEMENT_RECOVERY_JOB,
          (tenantId, now) => this.runTenant(tenantId, now),
        ),
      this.logger,
    );
  }

  async runTenant(tenantId: string, now: Date = new Date()): Promise<void> {
    await this.austria.recover(tenantId, now);
    await this.cancelAbandoned(tenantId, now);
    const german = { tenant_id: tenantId, country: LegalEntityCountry.DE };
    const stuck = await this.prisma.cashMovement.findMany({
      where: {
        ...german,
        signing_state: CashMovementState.PENDING,
        ended_at: { lt: new Date(now.getTime() - PENDING_GRACE_MS) },
      },
      select: { id: true },
      take: BATCH,
    });
    for (const { id } of stuck) await this.signing.recover(tenantId, id);

    const unsigned = await this.prisma.cashMovement.findMany({
      where: {
        ...german,
        signing_state: CashMovementState.UNSIGNED_TSE_FAILURE,
        late_answer_at: null,
        ended_at: { gt: new Date(now.getTime() - FOLLOW_UP_WINDOW_MS) },
      },
      include: { register: true },
      orderBy: { ended_at: 'asc' },
      take: BATCH,
    });
    for (const movement of unsigned) await this.followUp(movement);
  }

  private async cancelAbandoned(tenantId: string, now: Date) {
    const abandoned = await this.prisma.cashMovement.findMany({
      where: {
        tenant_id: tenantId,
        signing_state: CashMovementState.DRAFT,
        started_at: { lt: new Date(now.getTime() - DRAFT_LIMIT_MS) },
      },
      include: { register: true },
      take: BATCH,
    });
    for (const movement of abandoned) {
      await this.payments.abandon(tenantId, movement.register, movement.id);
    }
  }

  /** Never signs: an open transaction is cancelled, a finished one is only noted. */
  private async followUp(movement: Unsigned): Promise<void> {
    const answer = await this.providerState(movement.register, movement.id);
    if (!answer) return;
    await this.prisma.cashMovement.updateMany({
      where: {
        id: movement.id,
        tenant_id: movement.tenant_id,
        late_answer_at: null,
      },
      data: { late_answer: answer, late_answer_at: new Date() },
    });
  }

  private async providerState(
    register: CashRegister,
    movementId: string,
  ): Promise<Prisma.InputJsonObject | null> {
    const ref = tseRef(register);
    try {
      const found = await this.tse.readTransaction(ref, movementId);
      if (!found) return { state: 'NOT_FOUND' };
      if (found.state === 'ACTIVE') {
        await this.tse.cancelTransaction(ref, movementId);
        return { state: 'CANCELLED' };
      }
      return found.state === 'FINISHED'
        ? { state: found.state, transaction: storedTransaction(found) }
        : { state: found.state };
    } catch (error) {
      // Still down: asked again on the next run.
      if (error instanceof TseProviderError) return null;
      throw error;
    }
  }
}
