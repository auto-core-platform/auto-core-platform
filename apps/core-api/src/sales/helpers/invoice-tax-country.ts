import type { LegalEntityCountry } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';

/** Country of the invoice's legal entity (own, else its site's); null when none is set. */
export async function resolveInvoiceTaxCountry(
  prisma: Pick<PrismaService, 'legalEntity' | 'site'>,
  tenantId: string,
  invoice: { legal_entity_id?: string | null; site_id?: string | null },
): Promise<LegalEntityCountry | null> {
  if (invoice.legal_entity_id) {
    const entity = await prisma.legalEntity.findFirst({
      where: { tenant_id: tenantId, id: invoice.legal_entity_id },
      select: { country_iso: true },
    });
    return entity?.country_iso ?? null;
  }
  if (invoice.site_id) {
    const site = await prisma.site.findFirst({
      where: { tenant_id: tenantId, id: invoice.site_id },
      select: { legal_entity: { select: { country_iso: true } } },
    });
    return site?.legal_entity?.country_iso ?? null;
  }
  return null;
}
