import type { Prisma } from '@prisma/client';
import {
  FOOTER_SELLER_SELECT,
  hasFooterPlaceholders,
  resolveFooterPlaceholders,
} from './footer-text.js';

/** The footer as a document prints it: placeholders filled from the legal entity. */
export async function printedFooterText(
  db: Pick<Prisma.TransactionClient, 'legalEntity'>,
  tenantId: string,
  legalEntityId: string,
  footerText: string,
): Promise<string> {
  if (!hasFooterPlaceholders(footerText)) return footerText;
  const seller = await db.legalEntity.findFirstOrThrow({
    where: { id: legalEntityId, tenant_id: tenantId },
    select: FOOTER_SELLER_SELECT,
  });
  return resolveFooterPlaceholders(footerText, seller);
}
