import type {
  EInvoiceCustomerType,
  EInvoiceRecipientRequirement,
  Prisma,
} from '@prisma/client';
import type { CustomerMergePair } from './customer-merge.types.js';

/** A consumer is exempt from the obligation, a public buyer is never assumed to be. */
const STRICTNESS: Record<EInvoiceCustomerType, number> = {
  B2C: 0,
  B2B: 1,
  B2G: 2,
};

/** `false` exempts the recipient, so it only survives when both records say so. */
function mergedEstablishment(
  source: boolean | null,
  target: boolean | null,
): boolean | null {
  if (source === true || target === true) return true;
  return source === false && target === false ? false : null;
}

const addressOf = (row: EInvoiceRecipientRequirement) => ({
  electronic_address: row.electronic_address,
  electronic_address_scheme: row.electronic_address_scheme,
});

/** Two requirements of one seller become one without loosening either of them. */
function mergedRequirement(
  source: EInvoiceRecipientRequirement,
  target: EInvoiceRecipientRequirement,
) {
  return {
    customer_type:
      STRICTNESS[source.customer_type] > STRICTNESS[target.customer_type]
        ? source.customer_type
        : target.customer_type,
    established_in_germany: mergedEstablishment(
      source.established_in_germany,
      target.established_in_germany,
    ),
    required_profile: target.required_profile ?? source.required_profile,
    preferred_profile: target.preferred_profile ?? source.preferred_profile,
    // Address and scheme stay a pair: both come from the same record.
    ...addressOf(target.electronic_address ? target : source),
    buyer_reference: target.buyer_reference ?? source.buyer_reference,
    pdf_consent_at: target.pdf_consent_at ?? source.pdf_consent_at,
  };
}

/** Moves the source's e-invoice requirements onto the target, one per seller (AUT-4289). */
export async function mergeEInvoiceRequirements(
  tx: Prisma.TransactionClient,
  { tenantId, sourceId, targetId }: CustomerMergePair,
): Promise<void> {
  const rows = await tx.eInvoiceRecipientRequirement.findMany({
    where: { tenant_id: tenantId, customer_id: { in: [sourceId, targetId] } },
  });
  for (const source of rows.filter((row) => row.customer_id === sourceId)) {
    const target = rows.find(
      (row) =>
        row.customer_id === targetId &&
        row.legal_entity_id === source.legal_entity_id,
    );
    if (!target) {
      await tx.eInvoiceRecipientRequirement.updateMany({
        where: { tenant_id: tenantId, id: source.id },
        data: { customer_id: targetId },
      });
      continue;
    }
    await tx.eInvoiceRecipientRequirement.updateMany({
      where: { tenant_id: tenantId, id: target.id },
      data: mergedRequirement(source, target),
    });
    await tx.eInvoiceRecipientRequirement.deleteMany({
      where: { tenant_id: tenantId, id: source.id },
    });
  }
}
