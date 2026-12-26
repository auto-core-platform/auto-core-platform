import type { Prisma } from '@prisma/client';
import { einvoiceProfiles } from '../finance/einvoice/einvoice-profile.registry.js';
import { calendarDateInTimeZone } from '../sales/helpers/invoice-number.helpers.js';
import { approvalOn } from './e-invoice-decision.js';
import {
  currentEInvoiceReleaseId,
  missingReleaseGates,
} from './e-invoice-release-gates.js';

export const E_INVOICE_EMAIL_CHANNEL = 'EMAIL';

export type EInvoiceDeliveryBlocker =
  | 'RELEASE_EVIDENCE_MISSING'
  | 'CHANNEL_APPROVAL_MISSING'
  | 'PROFILE_INACTIVE'
  | 'APPROVAL_EXPIRED'
  | 'RECIPIENT_PROFILE_CHANGED';

type Subject = {
  tenantId: string;
  legalEntityId: string;
  profileCode: string;
  customerId: string | null;
  now?: Date;
};

const SELECT = (customerId: string | null) =>
  ({
    eInvoiceSetting: true,
    eInvoiceReleaseEvidence: true,
    eInvoiceChannelApprovals: true,
    eInvoiceApprovals: true,
    eInvoiceRecipients: { where: { customer_id: customerId ?? '' } },
  }) satisfies Prisma.LegalEntitySelect;

type Seller = Prisma.LegalEntityGetPayload<{
  select: ReturnType<typeof SELECT>;
}>;

function profileActive(seller: Seller, profileCode: string, today: string) {
  const setting = seller.eInvoiceSetting;
  const profile = einvoiceProfiles.find((p) => p.profileCode === profileCode);
  return Boolean(
    setting?.entitled &&
    setting.enabled &&
    setting.profile_codes.includes(profileCode) &&
    profile &&
    (!profile.validFrom || today >= profile.validFrom),
  );
}

/** The release proof and the approval of this seller, profile and channel (AUT-4300, ADR-0055). */
function releaseBlocker(
  seller: Seller,
  profileCode: string,
): EInvoiceDeliveryBlocker | null {
  const releaseId = currentEInvoiceReleaseId();
  const gates = missingReleaseGates(seller.eInvoiceReleaseEvidence, releaseId, [
    profileCode,
  ]);
  if (gates.length > 0) return 'RELEASE_EVIDENCE_MISSING';
  const approved = seller.eInvoiceChannelApprovals.some(
    (row) =>
      row.profile_code === profileCode &&
      row.channel === E_INVOICE_EMAIL_CHANNEL &&
      row.release_id === releaseId,
  );
  return approved ? null : 'CHANNEL_APPROVAL_MISSING';
}

/** Deadlines and facts that may have changed since the number was assigned. */
function eligibilityBlocker(
  seller: Seller,
  profileCode: string,
  today: string,
): EInvoiceDeliveryBlocker | null {
  if (!profileActive(seller, profileCode, today)) return 'PROFILE_INACTIVE';
  const { eInvoiceApprovals: approvals } = seller;
  if (approvals.length > 0 && !approvalOn(approvals, today)) {
    return 'APPROVAL_EXPIRED';
  }
  const required = seller.eInvoiceRecipients[0]?.required_profile;
  return required && required !== profileCode
    ? 'RECIPIENT_PROFILE_CHANGED'
    : null;
}

/** Why an e-mail delivery may not leave now, or null. Read again on every request and attempt. */
export async function findDeliveryBlocker(
  db: Pick<Prisma.TransactionClient, 'legalEntity'>,
  { tenantId, legalEntityId, profileCode, customerId, now }: Subject,
): Promise<EInvoiceDeliveryBlocker | null> {
  const seller = await db.legalEntity.findFirst({
    where: { id: legalEntityId, tenant_id: tenantId },
    select: SELECT(customerId),
  });
  if (!seller) return 'PROFILE_INACTIVE';
  return (
    releaseBlocker(seller, profileCode) ??
    eligibilityBlocker(
      seller,
      profileCode,
      calendarDateInTimeZone(now ?? new Date(), 'Europe/Berlin'),
    )
  );
}
