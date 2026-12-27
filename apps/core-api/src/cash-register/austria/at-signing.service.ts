import { setTimeout as sleep } from 'node:timers/promises';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  CashMovementState,
  CashRegisterState,
  LegalEntityCountry,
  Prisma,
  RegisterOutageKind,
  type CashRegister,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { ReceiptSnapshot } from '../payment/receipt-snapshot.js';
import { applyMovementMoney } from '../payment/register-outcome.js';
import { tryLockRegister } from './at-register-lock.js';
import {
  AtProviderError,
  AUSTRIAN_SETUP_PROVIDER,
  type AtAccountCredentials,
  type AustrianSetupProvider,
} from './austrian-setup.types.js';
import { FiscalProviderAccountService } from './fiscal-provider-account.service.js';

/** A movement that waits longer than this gets the outage receipt and is sent later. */
export const AT_TURN_LIMIT_MS = 5_000;
/** A running "Bezahlt" request is done long before this. */
export const AT_PENDING_GRACE_MS = 2 * 60_000;
const BUSY_RETRY_MS = 100;
/** One movement: three receipt calls, a reported outage lifted and set again, and a login. */
const STEP_TIMEOUT_MS = 70_000;

const WAITING: CashMovementState[] = [
  CashMovementState.PENDING,
  CashMovementState.UNSIGNED_REPLAY_PENDING,
];

const STEP_INCLUDE = {
  corrects_movement: { select: { signing_state: true } },
} satisfies Prisma.CashMovementInclude;

type Waiting = Prisma.CashMovementGetPayload<{ include: typeof STEP_INCLUDE }>;

type Exchange =
  | { kind: 'signed'; answer: Record<string, unknown> }
  | { kind: 'rejected' | 'unavailable' };

type Step = 'BUSY' | 'DONE' | 'STOPPED' | 'NEXT';

type Run = {
  register: Pick<CashRegister, 'id' | 'tenant_id'>;
  /** The movement whose cashier is waiting; without one this is the recovery job. */
  target?: string;
  /** Refused by the provider or waiting for its original: tried again next run. */
  skipped: Set<string>;
  now: Date;
};

/**
 * AUT-4499: signs the movements of an Austrian register one at a time, oldest first, each with its
 * ACP id as receipt id. What cannot be signed now counts as paid and is sent again later, unchanged.
 */
@Injectable()
export class AtSigningService {
  private readonly logger = new Logger(AtSigningService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: FiscalProviderAccountService,
    @Inject(AUSTRIAN_SETUP_PROVIDER)
    private readonly provider: AustrianSetupProvider,
  ) {}

  /** Right after money was taken: the queue up to this movement, at most for a few seconds. */
  async sign(
    tenantId: string,
    registerId: string,
    movementId: string,
  ): Promise<void> {
    const run: Run = {
      register: { id: registerId, tenant_id: tenantId },
      target: movementId,
      skipped: new Set(),
      now: new Date(),
    };
    await this.drain(run, Date.now() + AT_TURN_LIMIT_MS);
    // Its turn did not come: the receipt says so, and it stays in the queue.
    await this.prisma.$transaction(async (tx) => {
      const movement = await tx.cashMovement.findFirst({
        where: {
          id: movementId,
          tenant_id: tenantId,
          signing_state: CashMovementState.PENDING,
        },
        include: STEP_INCLUDE,
      });
      if (movement) await this.markWaiting(tx, movement, 'Not sent yet');
    });
  }

  /** The job: every Austrian register with receipts that still have to be signed. */
  async recover(tenantId: string, now: Date): Promise<void> {
    const waiting = await this.prisma.cashMovement.findMany({
      where: {
        tenant_id: tenantId,
        country: LegalEntityCountry.AT,
        OR: [
          { signing_state: CashMovementState.UNSIGNED_REPLAY_PENDING },
          {
            signing_state: CashMovementState.PENDING,
            ended_at: { lt: new Date(now.getTime() - AT_PENDING_GRACE_MS) },
          },
        ],
      },
      distinct: ['register_id'],
      select: { register_id: true },
    });
    for (const { register_id } of waiting) {
      await this.drain(
        {
          register: { id: register_id, tenant_id: tenantId },
          skipped: new Set(),
          now,
        },
        Number.POSITIVE_INFINITY,
      );
    }
  }

  private async drain(run: Run, deadline: number): Promise<void> {
    while (Date.now() < deadline) {
      const step = await this.step(run);
      if (step === 'NEXT') continue;
      // The job leaves a register that another request is working on.
      if (step !== 'BUSY' || !run.target) return;
      await sleep(BUSY_RETRY_MS);
    }
  }

  /** The oldest waiting movement, under the lock that allows one request per register. */
  private step(run: Run): Promise<Step> {
    return this.prisma.$transaction(
      async (tx) => {
        if (!(await tryLockRegister(tx, run.register.id))) return 'BUSY';
        const next = await tx.cashMovement.findFirst({
          where: {
            tenant_id: run.register.tenant_id,
            register_id: run.register.id,
            signing_state: { in: WAITING },
            id: { notIn: [...run.skipped] },
          },
          orderBy: { number: 'asc' },
          include: STEP_INCLUDE,
        });
        if (!next || this.belongsToItsRequest(run, next)) return 'DONE';
        return this.send(tx, run, next);
      },
      { timeout: STEP_TIMEOUT_MS },
    );
  }

  /** The job never overtakes a payment that is being signed right now. */
  private belongsToItsRequest(run: Run, movement: Waiting): boolean {
    return (
      !run.target &&
      movement.signing_state === CashMovementState.PENDING &&
      run.now.getTime() - movement.ended_at!.getTime() < AT_PENDING_GRACE_MS
    );
  }

  private async send(
    tx: Prisma.TransactionClient,
    run: Run,
    movement: Waiting,
  ): Promise<Step> {
    const original = movement.corrects_movement?.signing_state;
    // A correction is only sent after its original is signed.
    if (original && original !== CashMovementState.SIGNED) {
      await this.markWaiting(tx, movement, 'Original not signed yet');
      run.skipped.add(movement.id);
      return 'NEXT';
    }
    const result = await this.exchange(tx, run, movement);
    if (result.kind === 'signed') {
      await this.markSigned(tx, run, movement, result.answer);
      return movement.id === run.target ? 'DONE' : 'NEXT';
    }
    if (result.kind === 'rejected') {
      // An admin has to look: the provider refused money that was already taken.
      this.logger.error(
        `Register receipt rejected by the provider, movement ${movement.id}`,
      );
      await this.markWaiting(tx, movement, 'Rejected by the provider');
      run.skipped.add(movement.id);
      return 'NEXT';
    }
    await this.markWaiting(tx, movement, 'Signing provider not reachable');
    await this.openOutage(tx, movement);
    return 'STOPPED';
  }

  private async exchange(
    tx: Prisma.TransactionClient,
    run: Run,
    movement: Waiting,
  ): Promise<Exchange> {
    const register = await tx.cashRegister.findFirstOrThrow({
      where: { id: movement.register_id, tenant_id: movement.tenant_id },
    });
    const account = await this.accounts.find(
      register.tenant_id,
      register.legal_entity_id,
    );
    if (!account || !register.provider_register_id) {
      return { kind: 'unavailable' };
    }
    const credentials = this.accounts.credentialsOf(account);
    // A register in OUTAGE cannot sign: it is set to INITIALIZED for the attempt.
    const reported = register.state === CashRegisterState.OUTAGE;
    try {
      if (reported) {
        await this.provider.setRegisterState(
          credentials,
          register.provider_register_id,
          'INITIALIZED',
        );
      }
      // Only the request of a waiting cashier is certainly the first one.
      const first = movement.id === run.target;
      const answer = await this.receipt(
        credentials,
        register.provider_register_id,
        movement,
        first,
      );
      // Only a signature ends the outage.
      if (reported) await this.endReportedOutage(tx, register);
      return { kind: 'signed', answer };
    } catch (error) {
      if (!(error instanceof AtProviderError)) throw error;
      if (reported) await this.restoreOutage(credentials, register);
      return { kind: error.kind === 'rejected' ? 'rejected' : 'unavailable' };
    }
  }

  /**
   * Nothing was signed, so the outage goes on at the provider too. ACP's register never left
   * OUTAGE; should this call fail, the next attempt sets the states again.
   */
  private async restoreOutage(
    credentials: AtAccountCredentials,
    register: CashRegister,
  ) {
    try {
      await this.provider.setRegisterState(
        credentials,
        register.provider_register_id!,
        'OUTAGE',
      );
    } catch (error) {
      if (!(error instanceof AtProviderError)) throw error;
      this.logger.warn(
        `Register ${register.id} could not be set back to OUTAGE at the provider`,
      );
    }
  }

  /**
   * A first request is sent and, without an answer, read once by its id and sent once more if the
   * provider does not know it. A later one is read first, so there is never a second receipt.
   */
  private async receipt(
    credentials: AtAccountCredentials,
    registerId: string,
    movement: Waiting,
    first: boolean,
  ): Promise<Record<string, unknown>> {
    const body = (movement.request_body as ReceiptSnapshot).sign!;
    const send = () =>
      this.provider.signReceipt(credentials, registerId, movement.id, body);
    if (first) {
      try {
        return await send();
      } catch (error) {
        if (!(error instanceof AtProviderError)) throw error;
        if (error.kind !== 'unavailable') throw error;
      }
    }
    const found = await this.provider.retrieveReceipt(
      credentials,
      registerId,
      movement.id,
    );
    return found ?? send();
  }

  private async endReportedOutage(
    tx: Prisma.TransactionClient,
    register: CashRegister,
  ) {
    const where = { tenant_id: register.tenant_id, register_id: register.id };
    await tx.cashRegister.updateMany({
      where: { id: register.id, tenant_id: register.tenant_id },
      data: { state: CashRegisterState.ACTIVE },
    });
    await tx.registerOutage.updateMany({
      where: {
        ...where,
        kind: RegisterOutageKind.PROVIDER,
        reported_manually: false,
        end_reported_at: null,
      },
      data: { end_reported_at: new Date() },
    });
  }

  /** PENDING settles the money; a movement that already waits has done so. */
  private async markSigned(
    tx: Prisma.TransactionClient,
    run: Run,
    movement: Waiting,
    answer: Record<string, unknown>,
  ) {
    const data = {
      signing_state: CashMovementState.SIGNED,
      response_body: answer as Prisma.InputJsonValue,
    };
    const scope = { id: movement.id, tenant_id: movement.tenant_id };
    const fresh = await tx.cashMovement.updateMany({
      where: { ...scope, signing_state: CashMovementState.PENDING },
      data,
    });
    if (fresh.count === 1) {
      await applyMovementMoney(tx, movement);
    } else {
      await tx.cashMovement.updateMany({
        where: {
          ...scope,
          signing_state: CashMovementState.UNSIGNED_REPLAY_PENDING,
        },
        data,
      });
    }
    await this.endOutageWhenDrained(tx, run, movement);
  }

  /** The payment counts; the receipt says that the signature unit failed. */
  private async markWaiting(
    tx: Prisma.TransactionClient,
    movement: Waiting,
    reason: string,
  ) {
    const { count } = await tx.cashMovement.updateMany({
      where: {
        id: movement.id,
        tenant_id: movement.tenant_id,
        signing_state: CashMovementState.PENDING,
      },
      data: {
        signing_state: CashMovementState.UNSIGNED_REPLAY_PENDING,
        error_text: reason,
      },
    });
    if (count === 1) await applyMovementMoney(tx, movement);
  }

  private async openOutage(
    tx: Prisma.TransactionClient,
    movement: Waiting,
  ): Promise<void> {
    const open = {
      tenant_id: movement.tenant_id,
      register_id: movement.register_id,
      kind: RegisterOutageKind.PROVIDER,
      ended_at: null,
    };
    if (await tx.registerOutage.findFirst({ where: open })) return;
    await tx.registerOutage.create({
      data: {
        ...open,
        site_id: movement.site_id,
        started_at: movement.ended_at!,
        reason: 'Signing provider not reachable',
      },
    });
  }

  private async endOutageWhenDrained(
    tx: Prisma.TransactionClient,
    run: Run,
    movement: Waiting,
  ) {
    const scope = {
      tenant_id: movement.tenant_id,
      register_id: movement.register_id,
    };
    const waiting = await tx.cashMovement.findFirst({
      where: {
        ...scope,
        signing_state: CashMovementState.UNSIGNED_REPLAY_PENDING,
        id: { notIn: [...run.skipped] },
      },
      select: { id: true },
    });
    if (waiting) return;
    await tx.registerOutage.updateMany({
      where: { ...scope, kind: RegisterOutageKind.PROVIDER, ended_at: null },
      data: { ended_at: new Date() },
    });
  }
}
