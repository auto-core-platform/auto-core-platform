import type { Prisma } from '@prisma/client';

/** The newest terms version of a legal entity; older versions stay untouched. */
export function findCurrentRepairOrderTerms(
  db: Pick<Prisma.TransactionClient, 'repairOrderTermsVersion'>,
  tenantId: string,
  legalEntityId: string,
) {
  return db.repairOrderTermsVersion.findFirst({
    where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
    orderBy: { version: 'desc' },
  });
}
