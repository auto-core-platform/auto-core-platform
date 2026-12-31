import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { SiteContextService } from '../site/site-context.service.js';

export type AuthorizedPurchaseScope = {
  authorizedSiteIds: string[];
  authorizedLegalEntityIds: string[];
};

/**
 * Resolves the caller's authorized sites and the legal entities owning those sites (ADR-0022).
 * Uses `SiteContextService.listAuthorizedSiteIds()` which enforces active `SiteMembership`
 * for every role, including `OWNER` and `ADMIN`.
 */
export async function resolveAuthorizedPurchaseScope(
  prisma: { site: Pick<Prisma.TransactionClient['site'], 'findMany'> },
  siteContext: Pick<SiteContextService, 'listAuthorizedSiteIds'>,
  tenantId: string,
): Promise<AuthorizedPurchaseScope> {
  const authorizedSiteIds = await siteContext.listAuthorizedSiteIds();
  if (authorizedSiteIds.length === 0) {
    return { authorizedSiteIds: [], authorizedLegalEntityIds: [] };
  }
  const sites = await prisma.site.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: authorizedSiteIds },
    },
    select: { legal_entity_id: true },
  });
  const authorizedLegalEntityIds = [
    ...new Set(
      sites
        .map((site) => site.legal_entity_id)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  return { authorizedSiteIds, authorizedLegalEntityIds };
}

/**
 * Filters `PurchaseInvoice` or `VendorCreditNote` queries to legal entities the caller
 * is authorized for, while keeping unassigned drafts (`legal_entity_id: null`) visible
 * for completion/assignment.
 */
export function purchaseLegalEntityWhere(
  authorizedLegalEntityIds: readonly string[],
): {
  OR: [
    { legal_entity_id: { in: string[] } },
    { legal_entity_id: null },
  ];
} {
  return {
    OR: [
      { legal_entity_id: { in: [...authorizedLegalEntityIds] } },
      { legal_entity_id: null },
    ],
  };
}

/** Rejects access to a document assigned to a legal entity outside the caller's sites with uniform 404. */
export function assertAuthorizedLegalEntity(
  authorizedLegalEntityIds: readonly string[],
  legalEntityId: string | null | undefined,
  message = 'Purchase invoice not found',
): void {
  if (legalEntityId && !authorizedLegalEntityIds.includes(legalEntityId)) {
    throw new NotFoundException(message);
  }
}
