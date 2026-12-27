import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  CashClosingExportState,
  LegalEntityCountry,
  type Prisma,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { CashActorService } from '../../cash-actor.service.js';
import { businessDay } from '../../cash-day.js';
import { closingPayload } from './closing-payload.js';
import {
  DsfinvkError,
  GERMAN_DSFINVK_PROVIDER,
  type DsfinvkRef,
  type GermanDsfinvkProvider,
} from './dsfinvk.types.js';

const INCLUDE = {
  register: true,
} satisfies Prisma.CashClosingInclude;

type Closing = Prisma.CashClosingGetPayload<{ include: typeof INCLUDE }>;

/** What the transfer keeps on a closing when the provider could not be asked. */
export type TransferFailure = 'NOT_CONFIGURED' | 'UNAVAILABLE';

export function dsfinvkRef(register: {
  tenant_id: string;
  secret_ref: string | null;
  env: 'TEST' | 'LIVE';
}): DsfinvkRef {
  return {
    tenantId: register.tenant_id,
    secretRef: register.secret_ref,
    env: register.env,
  };
}

/**
 * AUT-4495: every closing of a German register goes to the DSFinV-K API and is asked for until it
 * is COMPLETED. The register never waits for this; a failed call is repeated by the next run.
 */
@Injectable()
export class ClosingTransferService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly actors: CashActorService,
    @Inject(GERMAN_DSFINVK_PROVIDER)
    private readonly provider: GermanDsfinvkProvider,
  ) {}

  /** One step for every closing that is not finished; `ERROR` waits for a person. */
  async advance(
    tenantId: string,
    where: Prisma.CashClosingWhereInput = {},
  ): Promise<void> {
    const closings = await this.prisma.cashClosing.findMany({
      where: {
        ...where,
        tenant_id: tenantId,
        export_state: {
          in: [CashClosingExportState.PENDING, CashClosingExportState.SENT],
        },
        register: {
          country: LegalEntityCountry.DE,
          provider_register_id: { not: null },
        },
      },
      orderBy: [{ register_id: 'asc' }, { number: 'asc' }],
      include: INCLUDE,
    });
    for (const closing of closings) {
      if (closing.export_state === CashClosingExportState.SENT) {
        await this.check(closing);
      } else {
        await this.send(closing);
      }
    }
  }

  /**
   * Sends a refused closing again, as a new closing at the provider: it only exports COMPLETED
   * ones. The stored movements do not change. `false` when the closing was not refused.
   */
  async resend(tenantId: string, closingId: string): Promise<boolean> {
    const { count } = await this.prisma.cashClosing.updateMany({
      where: {
        id: closingId,
        tenant_id: tenantId,
        export_state: CashClosingExportState.ERROR,
      },
      data: {
        export_state: CashClosingExportState.PENDING,
        export_error: null,
        export_ref: randomUUID(),
      },
    });
    if (count === 0) return false;
    await this.advance(tenantId, { id: closingId });
    return true;
  }

  private async send(closing: Closing): Promise<void> {
    const { register } = closing;
    const ref = dsfinvkRef(register);
    try {
      await this.provider.ensureCashRegister(
        ref,
        register.provider_register_id!,
        register.provider_unit_id!,
      );
      await this.provider.putClosing(
        ref,
        closing.export_ref ?? closing.id,
        await this.payload(closing),
      );
    } catch (error) {
      await this.failed(closing, error);
      return;
    }
    await this.store(closing, CashClosingExportState.SENT, null);
  }

  private async check(closing: Closing): Promise<void> {
    try {
      const found = await this.provider.readClosing(
        dsfinvkRef(closing.register),
        closing.export_ref ?? closing.id,
      );
      if (!found) {
        await this.store(closing, CashClosingExportState.PENDING, null);
      } else if (found.state === 'completed') {
        await this.store(closing, CashClosingExportState.COMPLETED, null);
      } else if (found.state === 'error') {
        await this.store(closing, CashClosingExportState.ERROR, found.reason);
      }
    } catch (error) {
      await this.failed(closing, error);
    }
  }

  /** A refusal waits for a correction; everything else is tried again. */
  private async failed(closing: Closing, error: unknown): Promise<void> {
    if (!(error instanceof DsfinvkError)) throw error;
    if (error.kind === 'rejected') {
      await this.store(closing, CashClosingExportState.ERROR, error.reason);
      return;
    }
    const failure: TransferFailure =
      error.kind === 'not_configured' ? 'NOT_CONFIGURED' : 'UNAVAILABLE';
    await this.store(closing, closing.export_state, failure);
  }

  private async store(
    closing: Closing,
    state: CashClosingExportState,
    reason: string | null,
  ): Promise<void> {
    await this.prisma.cashClosing.updateMany({
      where: {
        id: closing.id,
        tenant_id: closing.tenant_id,
        export_state: closing.export_state,
      },
      data: {
        export_state: state,
        export_error: reason,
        export_attempted_at: new Date(),
      },
    });
  }

  private async payload(closing: Closing) {
    const tenantId = closing.tenant_id;
    const movements = await this.prisma.cashMovement.findMany({
      where: { tenant_id: tenantId, closing_id: closing.id },
      include: {
        lines: {
          where: { tenant_id: tenantId },
          orderBy: { createdAt: 'asc' },
          include: {
            invoice: { select: { invoice_number: true, date_day: true } },
            credit_note: { select: { credit_number: true } },
          },
        },
        tenders: { where: { tenant_id: tenantId } },
        corrects_movement: {
          select: { id: true, closing: { select: { number: true } } },
        },
      },
    });
    return closingPayload({
      number: closing.number,
      businessDay: businessDay(closing.period_end, LegalEntityCountry.DE),
      createdAt: closing.createdAt,
      clientId: closing.register.provider_register_id!,
      userNames: await this.actors.namesOf(
        tenantId,
        movements.map((movement) => movement.user_id),
      ),
      movements,
    });
  }
}
