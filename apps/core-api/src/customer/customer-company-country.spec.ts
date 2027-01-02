import { describe, expect, it, vi } from 'vitest';
import { runWithExplicitSite } from '../common/services/explicit-site.storage.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import {
  customerCountry,
  resolveCompanyCountry,
} from './customer-company-country.js';

function buildDb(siteCountry: string | null, entityCountry: string | null) {
  return {
    site: {
      findFirst: vi
        .fn<() => Promise<unknown>>()
        .mockResolvedValue(
          siteCountry ? { legal_entity: { country_iso: siteCountry } } : null,
        ),
    },
    legalEntity: {
      findFirst: vi
        .fn<() => Promise<unknown>>()
        .mockResolvedValue(
          entityCountry ? { country_iso: entityCountry } : null,
        ),
    },
  };
}

describe('company country of a new customer (AUT-4404)', () => {
  it.each(['AT', 'DE'])(
    'reads the company of the active site in %s',
    async (country) => {
      const db = buildDb(country, null);

      const result = await runWithExplicitSite('site-1', () =>
        resolveCompanyCountry(db as never, 'tenant-1'),
      );

      expect(result).toBe(country);
      expect(db.site.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: 'tenant-1', id: 'site-1' },
        }),
      );
    },
  );

  it.each(['AT', 'DE'])(
    'asks for the site the signed-in user works at (%s)',
    async (country) => {
      const db = buildDb(country, null);

      const result = await TenantContextStorage.run(() => {
        TenantContextStorage.setUser({
          userId: 'u-1',
          tenantId: 'tenant-1',
          activeSiteId: 'site-session',
        } as never);
        return resolveCompanyCountry(db as never, 'tenant-1');
      });

      expect(result).toBe(country);
      expect(db.site.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: 'tenant-1', id: 'site-session' },
        }),
      );
    },
  );

  it('takes the company of the default site without an active site', async () => {
    const db = buildDb('DE', null);

    await expect(resolveCompanyCountry(db as never, 'tenant-1')).resolves.toBe(
      'DE',
    );
    expect(db.site.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1', is_default: true },
      }),
    );
  });

  it('takes the oldest active company without a default site, and AT without any company', async () => {
    await expect(
      resolveCompanyCountry(buildDb(null, 'DE') as never, 'tenant-1'),
    ).resolves.toBe('DE');
    await expect(
      resolveCompanyCountry(buildDb(null, null) as never, 'tenant-1'),
    ).resolves.toBe('AT');
  });

  it('keeps a given country without a lookup', async () => {
    const db = buildDb('DE', null);

    await expect(
      customerCountry(db as never, 'tenant-1', ' CH '),
    ).resolves.toBe('CH');
    expect(db.site.findFirst).not.toHaveBeenCalled();
  });
});
