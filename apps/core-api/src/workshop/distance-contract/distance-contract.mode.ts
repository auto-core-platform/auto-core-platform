import type { WorkshopApproverKind } from '@prisma/client';
import {
  isOnlineOrderAllowed,
  ONLINE_ORDER_FACTS_SELECT,
  type OnlineOrderFacts,
} from '../workshop-estimate-online-order.js';
import { resolveEstimateRecipient } from '../workshop-estimate-recipient.js';
import type { WorkshopEstimateSnapshot } from '../workshop-estimate-snapshot.js';
import { isCustomerEstimateSendEnabled } from '../workshop-estimate.constants.js';
import {
  resolveCustomerEmailRecipient,
  type ReadyEmailCustomerInput,
} from '../workshop-order-ready-customer-email.js';
import {
  renderWithdrawalTexts,
  type RenderedWithdrawalTexts,
} from './withdrawal-text.render.js';
import type { WithdrawalTextSource } from './withdrawal-text.source.js';

/** What the order says about the car and about who gets the customer's mail. */
export const DISTANCE_ORDER_SELECT = {
  ...ONLINE_ORDER_FACTS_SELECT,
  approver_kind: true,
  customer: true,
  bill_to_customer: true,
  approver_customer: true,
} as const;

export type DistanceOrder = OnlineOrderFacts & {
  approver_kind?: WorkshopApproverKind | null;
  customer?: ReadyEmailCustomerInput['customer'];
  bill_to_customer?: ReadyEmailCustomerInput['customer'];
  approver_customer?: ReadyEmailCustomerInput['customer'];
};

/**
 * PLAIN: an order as before (company, car in the shop, or nothing asked). DISTANCE: a private customer's remote
 * order with the withdrawal information. BLOCKED: a remote order the system cannot yet inform the customer about.
 */
export type OnlineOrderMode =
  | { mode: 'PLAIN' }
  | { mode: 'DISTANCE'; texts: RenderedWithdrawalTexts }
  | { mode: 'BLOCKED' };

export function onlineOrderMode(
  source: WithdrawalTextSource,
  snapshot: Pick<WorkshopEstimateSnapshot, 'customer' | 'seller'>,
  order: DistanceOrder,
): OnlineOrderMode {
  if (isOnlineOrderAllowed(snapshot.customer.type, order)) {
    return { mode: 'PLAIN' };
  }
  const texts = renderWithdrawalTexts(source, snapshot.seller);
  return texts && canMailCustomer(order)
    ? { mode: 'DISTANCE', texts }
    : { mode: 'BLOCKED' };
}

/** The information must also arrive by e-mail, so without an address to send to there is no online order. */
function canMailCustomer(order: DistanceOrder): boolean {
  return (
    isCustomerEstimateSendEnabled() &&
    resolveCustomerEmailRecipient(
      resolveEstimateRecipient({
        ...order,
        customer: order.customer ?? null,
      }),
    ).ok
  );
}
