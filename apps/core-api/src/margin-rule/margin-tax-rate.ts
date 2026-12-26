import { LegalEntityCountry, type Prisma } from '@prisma/client';

export type TaxRateResolver = (
  revenueGroupId: number | null | undefined,
) => number;

const STANDARD_RATE: Record<LegalEntityCountry, number> = {
  [LegalEntityCountry.AT]: 20,
  [LegalEntityCountry.DE]: 19,
};

/**
 * VAT rate a part price is rounded with: the part's revenue group, else the
 * tenant's default group, else the standard rate of the tenant's country.
 */
export async function loadTaxRateResolver(
  db: Pick<Prisma.TransactionClient, 'revenueGroup' | 'legalEntity'>,
  tenantId: string,
): Promise<TaxRateResolver> {
  const groups = await db.revenueGroup.findMany({
    where: { tenant_id: tenantId },
    select: { id: true, tax_rate: true, is_default: true },
  });
  const rates = new Map(groups.map((g) => [g.id, Number(g.tax_rate)]));
  const defaultGroup = groups.find((g) => g.is_default);
  let fallback: number;
  if (defaultGroup) {
    fallback = Number(defaultGroup.tax_rate);
  } else {
    const entity = await db.legalEntity.findFirst({
      where: { tenant_id: tenantId },
      orderBy: { createdAt: 'asc' },
      select: { country_iso: true },
    });
    fallback = STANDARD_RATE[entity?.country_iso ?? LegalEntityCountry.AT];
  }
  return (revenueGroupId) =>
    (revenueGroupId != null ? rates.get(revenueGroupId) : undefined) ??
    fallback;
}
