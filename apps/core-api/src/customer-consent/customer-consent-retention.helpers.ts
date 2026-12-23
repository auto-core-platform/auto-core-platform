import type {
  CustomerConsentChannel,
  CustomerConsentPurpose,
  Prisma,
} from '@prisma/client';
import { consentProofRetainUntil } from './customer-consent-retention-core.helpers.js';

export { consentProofRetainUntil } from './customer-consent-retention-core.helpers.js';

/** The start of every idempotency key of the choices recorded from one paper receipt (AUT-2833). */
export function paperChoiceKeyPrefix(receiptId: string): string {
  return `paper:${receiptId}:`;
}

export async function stampProofChainRetainUntil(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    controllerLegalEntityId: string;
    customerId: string;
    channel: CustomerConsentChannel;
    purposes: CustomerConsentPurpose[];
    cessationAt: Date;
    countryIso?: string | null;
  },
): Promise<void> {
  const retainUntil = consentProofRetainUntil(
    params.cessationAt,
    params.countryIso,
  );
  await tx.customerConsent.updateMany({
    where: {
      tenant_id: params.tenantId,
      controller_legal_entity_id: params.controllerLegalEntityId,
      customer_id: params.customerId,
      channel: params.channel,
      purpose: { in: params.purposes },
    },
    data: { retain_until: retainUntil },
  });
  await extendReceiptRetention(tx, params);
}

/**
 * A signature receipt is kept at least as long as the newest consent that references it
 * (ADR-0049 §7.1): it stays open (`null`) while any of those consents is active.
 */
export async function extendReceiptRetention(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    controllerLegalEntityId: string;
    customerId: string;
  },
): Promise<void> {
  const receipts = await tx.customerPrivacyNoticeReceipt.findMany({
    where: {
      tenant_id: params.tenantId,
      controller_legal_entity_id: params.controllerLegalEntityId,
      customer_id: params.customerId,
      retain_until: null,
    },
    select: { id: true, signature_request_id: true, source: true },
  });
  for (const receipt of receipts) {
    if (receipt.source !== 'PAPER' && !receipt.signature_request_id) continue;
    const consents = await tx.customerConsent.findMany({
      where: {
        tenant_id: params.tenantId,
        ...(receipt.source === 'PAPER'
          ? {
              customer_id: params.customerId,
              idempotency_key: { startsWith: paperChoiceKeyPrefix(receipt.id) },
            }
          : { signature_request_id: receipt.signature_request_id }),
      },
      select: { retain_until: true },
    });
    const dates = consents.map((consent) => consent.retain_until);
    if (dates.length === 0 || dates.some((date) => date === null)) continue;
    const latest = new Date(
      Math.max(...dates.map((date) => (date as Date).getTime())),
    );
    await tx.customerPrivacyNoticeReceipt.updateMany({
      where: { tenant_id: params.tenantId, id: receipt.id },
      data: { retain_until: latest },
    });
  }
}
