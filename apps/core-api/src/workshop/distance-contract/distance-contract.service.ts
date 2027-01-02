import { ConflictException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { DisplayLanguage } from '../../common/i18n/display-language.js';
import { ESTIMATE_APPROVAL_ERRORS } from '../public-estimate-approval/public-estimate-approval.constants.js';
import { resolveEstimateRecipient } from '../workshop-estimate-recipient.js';
import type { WorkshopEstimateSnapshot } from '../workshop-estimate-snapshot.js';
import { resolveCustomerEmailRecipient } from '../workshop-order-ready-customer-email.js';
import {
  DISTANCE_ORDER_SELECT,
  onlineOrderMode,
  type DistanceOrder,
  type OnlineOrderMode,
} from './distance-contract.mode.js';
import { withdrawalEndsAt } from './withdrawal-period.js';
import type { RenderedWithdrawalTexts } from './withdrawal-text.render.js';
import { WithdrawalTextSource } from './withdrawal-text.source.js';

export type DistanceContractTerms = {
  texts: RenderedWithdrawalTexts;
  earlyStartRequested: boolean;
  /** The customer the order is concluded with: the one the confirmation and a withdrawal receipt go to. */
  concludingCustomerId: string;
};

/** The online order of a private customer's remote order (AUT-4239). */
@Injectable()
export class DistanceContractService {
  constructor(private readonly source: WithdrawalTextSource) {}

  mode(
    snapshot: Pick<WorkshopEstimateSnapshot, 'customer' | 'seller'>,
    order: DistanceOrder,
  ): OnlineOrderMode {
    return onlineOrderMode(this.source, snapshot, order);
  }

  /**
   * Checked again under the order lock: the page's answer may be older than the order. Returns the terms of a
   * distance contract, or null for an order as before.
   */
  async assertOrderableInTx(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      orderId: string;
      snapshot: WorkshopEstimateSnapshot;
      textSha256: string | undefined;
      earlyStartRequested: boolean | undefined;
    },
  ): Promise<DistanceContractTerms | null> {
    const order = await tx.workshopOrder.findFirstOrThrow({
      where: { id: input.orderId, tenant_id: input.tenantId },
      select: DISTANCE_ORDER_SELECT,
    });
    const online = this.mode(input.snapshot, order);
    if (online.mode === 'BLOCKED') {
      throw new ConflictException(ESTIMATE_APPROVAL_ERRORS.remoteOnly);
    }
    if (online.mode === 'PLAIN') {
      return null;
    }
    if (input.textSha256 !== online.texts.sha256) {
      throw new ConflictException(
        ESTIMATE_APPROVAL_ERRORS.withdrawalTextChanged,
      );
    }
    const party = resolveCustomerEmailRecipient(
      resolveEstimateRecipient({ ...order, customer: order.customer ?? null }),
    );
    if (!party.ok) {
      throw new ConflictException(ESTIMATE_APPROVAL_ERRORS.remoteOnly);
    }
    return {
      concludingCustomerId: party.customer.id,
      texts: online.texts,
      earlyStartRequested: input.earlyStartRequested === true,
    };
  }

  /** The evidence: the texts shown, the checkbox and the times. Written in the decision's transaction. */
  async recordInTx(
    tx: Prisma.TransactionClient,
    input: DistanceContractTerms & {
      tenantId: string;
      approvalId: string;
      orderId: string;
      countryIso: string;
      shownLanguage: DisplayLanguage | null;
      timeZone: string;
      concludedAt: Date;
    },
  ): Promise<void> {
    const { sha256, ...texts } = input.texts;
    await tx.workshopDistanceContract.create({
      data: {
        tenant_id: input.tenantId,
        approval_id: input.approvalId,
        workshop_order_id: input.orderId,
        concluding_customer_id: input.concludingCustomerId,
        country_iso: input.countryIso,
        text_version: texts.version,
        text_sha256: sha256,
        texts,
        // Without a translation the page showed German, whatever language it was in.
        shown_language:
          input.shownLanguage === 'en' && !texts.en
            ? 'de'
            : input.shownLanguage,
        early_start_requested: input.earlyStartRequested,
        concluded_at: input.concludedAt,
        withdrawal_ends_at: withdrawalEndsAt(input.concludedAt, input.timeZone),
      },
      select: { id: true },
    });
  }
}
