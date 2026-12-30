import { type Prisma, WarrantyClaimType } from '@prisma/client';

/** AUT-4228: a claim as the invoice names it. */
export type InvoiceWarrantyClaim = {
  id: string;
  type: WarrantyClaimType;
  /** The manufacturer's reference; absent until the advisor entered it. */
  external_reference?: string;
};

type ClaimLinkedInvoice = {
  warranty_claim_id?: string | null;
  items?: ReadonlyArray<{ warranty_claim_id?: string | null }>;
};

/** The claims linked to the invoice or one of its lines, oldest first. */
export async function loadInvoiceWarrantyClaims(
  tx: Pick<Prisma.TransactionClient, 'warrantyClaim'>,
  tenantId: string,
  invoice: ClaimLinkedInvoice,
): Promise<InvoiceWarrantyClaim[]> {
  const ids = new Set(
    [invoice, ...(invoice.items ?? [])].flatMap(
      (row) => row.warranty_claim_id ?? [],
    ),
  );
  if (ids.size === 0) return [];
  const claims = await tx.warrantyClaim.findMany({
    where: { tenant_id: tenantId, id: { in: [...ids] } },
    select: { id: true, type: true, external_reference: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  return claims.map(({ id, type, external_reference }) => {
    const reference = external_reference?.trim();
    return {
      id,
      type,
      ...(reference ? { external_reference: reference } : {}),
    };
  });
}

/** The snapshot field; absent without any claim, so other snapshots stay as they were. */
export function warrantyClaimsSnapshot(
  claims: InvoiceWarrantyClaim[] | undefined,
): { warranty_claims?: InvoiceWarrantyClaim[] } {
  return claims?.length ? { warranty_claims: claims } : {};
}

/** The claim field of each snapshot line, by invoice item id. */
export function snapshotLineClaims(
  items: ReadonlyArray<{ id: string; warranty_claim_id?: string | null }>,
  claims: InvoiceWarrantyClaim[] | undefined,
): (itemId: string) => { warranty_claim_id?: string } {
  if (!claims?.length) return () => ({});
  const known = new Set(claims.map((claim) => claim.id));
  const byItem = new Map(
    items.map((item) => [item.id, item.warranty_claim_id]),
  );
  return (itemId) => {
    const claimId = byItem.get(itemId);
    return claimId && known.has(claimId) ? { warranty_claim_id: claimId } : {};
  };
}
