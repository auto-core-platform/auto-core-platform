import { NotFoundException } from '@nestjs/common';
import { LegalEntityCountry, Prisma } from '@prisma/client';

/** Standard VAT rate in percent of the selling legal entity's country (AUT-3568). */
const VAT_RATE_PERCENT: Record<LegalEntityCountry, number> = {
  AT: 20,
  DE: 19,
};

export function vehicleSaleVatRate(
  country: LegalEntityCountry,
): Prisma.Decimal {
  return new Prisma.Decimal(VAT_RATE_PERCENT[country]);
}

/** VAT rate for a vehicle sold at `siteId`, from the site's legal entity. */
export async function loadSiteVatRate(
  db: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
): Promise<Prisma.Decimal> {
  const site = await db.site.findFirst({
    where: { id: siteId, tenant_id: tenantId },
    select: { legal_entity: { select: { country_iso: true } } },
  });
  if (!site) {
    throw new NotFoundException({
      code: 'VEHICLE_STOCK_SITE_NOT_FOUND',
      message: `Site ${siteId} not found`,
    });
  }
  return vehicleSaleVatRate(site.legal_entity.country_iso);
}

/** VAT rate per site for reports that span several legal entities. */
export async function loadSiteVatRates(
  db: Prisma.TransactionClient,
  tenantId: string,
  siteIds: string[],
): Promise<Map<string | null, Prisma.Decimal>> {
  const sites = await db.site.findMany({
    where: { id: { in: siteIds }, tenant_id: tenantId },
    select: { id: true, legal_entity: { select: { country_iso: true } } },
  });
  return new Map(
    sites.map((site) => [
      site.id,
      vehicleSaleVatRate(site.legal_entity.country_iso),
    ]),
  );
}
