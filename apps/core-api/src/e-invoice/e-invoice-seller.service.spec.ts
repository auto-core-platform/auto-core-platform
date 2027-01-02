import { describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../audit/audit.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { EInvoiceSellerService } from './e-invoice-seller.service.js';

/** A seller that is switched on while its release evidence is gone (AUT-4292). */
function activeSellerWithoutEvidence() {
  const updateMany = vi.fn(async () => ({ count: 1 }));
  const seller = {
    seller_contact_name: null,
    electronic_address: null,
    electronic_address_scheme: null,
    payment_means_code: null,
    eInvoiceSetting: {
      entitled: true,
      enabled: true,
      profile_codes: ['ZUGFERD_EN16931'],
    },
    eInvoiceReleaseEvidence: [],
  };
  const prisma = {
    legalEntity: { findFirst: async () => seller, updateMany },
    legalEntityEInvoiceSetting: { upsert: async () => ({}) },
    $transaction: async (run: (tx: unknown) => Promise<void>) => run(prisma),
  };
  const service = new EInvoiceSellerService(
    prisma as unknown as PrismaService,
    { getTenantId: async () => 'tenant-1' } as unknown as TenantContextService,
    { recordTenantMutation: async () => {} } as unknown as AuditService,
  );
  return { service, updateMany };
}

describe('EInvoiceSellerService.update on an active seller', () => {
  it('saves a corrected contact although the evidence is outdated and other facts are missing', async () => {
    const { service, updateMany } = activeSellerWithoutEvidence();

    await service.update('le-1', {
      seller_contact_name: 'Erika Muster',
      profile_codes: ['ZUGFERD_EN16931'],
      enabled: true,
    });

    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'le-1', tenant_id: 'tenant-1' },
      data: { seller_contact_name: 'Erika Muster' },
    });
  });

  it.each([
    ['a profile is added', ['ZUGFERD_EN16931', 'XRECHNUNG_CII_3_0']],
    ['the last profile is removed', []],
  ])('still checks the activation when %s', async (_case, profile_codes) => {
    const { service, updateMany } = activeSellerWithoutEvidence();

    await expect(
      service.update('le-1', { profile_codes, enabled: true }),
    ).rejects.toMatchObject({
      response: { code: 'E_INVOICE_SELLER_DATA_INCOMPLETE' },
    });
    expect(updateMany).not.toHaveBeenCalled();
  });
});
