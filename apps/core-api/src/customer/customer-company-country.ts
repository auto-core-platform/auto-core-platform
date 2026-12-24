import type { Prisma } from '@prisma/client';
import { getExplicitSiteId } from '../common/services/explicit-site.storage.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';

type CompanyCountryDb = Pick<Prisma.TransactionClient, 'site' | 'legalEntity'>;

/** Only for a tenant without any company; matches the column default. */
const NO_COMPANY_COUNTRY = 'AT';

function sessionSiteId(): string | undefined {
  const user = TenantContextStorage.getUser();
  return (
    getExplicitSiteId() ??
    (user && 'activeSiteId' in user ? user.activeSiteId : null) ??
    undefined
  );
}

/**
 * AUT-4404: the country of the active company. Without an active site (a background
 * job such as an import) it is the company of the default site, else the oldest one.
 */
export async function resolveCompanyCountry(
  db: CompanyCountryDb,
  tenantId: string,
): Promise<string> {
  const siteId = sessionSiteId();
  const site = await db.site.findFirst({
    where: {
      tenant_id: tenantId,
      ...(siteId ? { id: siteId } : { is_default: true }),
    },
    select: { legal_entity: { select: { country_iso: true } } },
  });
  if (site) return site.legal_entity.country_iso;
  const company = await db.legalEntity.findFirst({
    where: { tenant_id: tenantId, is_active: true },
    orderBy: { createdAt: 'asc' },
    select: { country_iso: true },
  });
  return company?.country_iso ?? NO_COMPANY_COUNTRY;
}

/** The sent or stored country; a blank one is the active company's. */
export async function customerCountry(
  db: CompanyCountryDb,
  tenantId: string,
  country: string | null | undefined,
): Promise<string> {
  return country?.trim() || (await resolveCompanyCountry(db, tenantId));
}
