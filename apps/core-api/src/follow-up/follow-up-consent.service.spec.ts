import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { FollowUpConsentService } from './follow-up-consent.service.js';
import type { RecordGewaehrleistungFollowUpDto } from './follow-up.dto.js';

const TARGET = {
  tenantId: 'tenant-1',
  siteIds: ['site-1'],
  saleId: 'sale-1',
  actorMemberId: 'member-1',
  actorUserId: 'uid-1',
};

function build(permissions: string[] = ['customer.consent.record']) {
  const grant = jest
    .fn<(params: unknown) => Promise<void>>()
    .mockResolvedValue(undefined);
  const revoke = jest
    .fn<(params: unknown) => Promise<void>>()
    .mockResolvedValue(undefined);
  const findFirstOrThrow = jest
    .fn<(args: unknown) => Promise<object>>()
    .mockResolvedValue({ customer_id: 'customer-1', site_id: 'site-1' });
  const tx = { vehicleSale: { findFirstOrThrow } } as never;
  const service = new FollowUpConsentService(
    { getAuthenticatedUser: () => ({ userId: 'uid-1' }) } as never,
    {
      grantPhonePickerlConsents: grant,
      revokePhonePickerlConsents: revoke,
    } as never,
    { resolve: async () => ({ permissions: new Set(permissions) }) } as never,
  );
  return { service, tx, grant, revoke, findFirstOrThrow };
}

const dto = (
  change: Partial<RecordGewaehrleistungFollowUpDto>,
): RecordGewaehrleistungFollowUpDto =>
  change as RecordGewaehrleistungFollowUpDto;

describe('FollowUpConsentService (AUT-3688)', () => {
  it('grants for the customer and site of the sale, scoped to the tenant', async () => {
    const { service, tx, grant, findFirstOrThrow } = build();

    await service.apply(
      tx,
      dto({
        grant_phone_consent: true,
        phone_consent_text_version: 'v1',
        phone_consent_text_snapshot: 'wording',
        phone_consent_text_language: 'de',
      }),
      TARGET,
    );

    expect(findFirstOrThrow).toHaveBeenCalledWith({
      where: {
        id: 'sale-1',
        tenant_id: 'tenant-1',
        site_id: { in: ['site-1'] },
      },
      select: { customer_id: true, site_id: true },
    });
    expect(grant).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      customerId: 'customer-1',
      actorMemberId: 'member-1',
      actorUserId: 'uid-1',
      tx,
      textVersion: 'v1',
      textSnapshot: 'wording',
      textLanguage: 'de',
      siteId: 'site-1',
    });
  });

  it('withdraws the consent', async () => {
    const { service, tx, revoke, grant } = build();

    await service.apply(tx, dto({ revoke_phone_consent: true }), TARGET);

    expect(revoke).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: 'customer-1', tx }),
    );
    expect(grant).not.toHaveBeenCalled();
  });

  it('reads and writes nothing without a consent change', async () => {
    const { service, tx, findFirstOrThrow } = build();

    await service.apply(tx, dto({}), TARGET);

    expect(findFirstOrThrow).not.toHaveBeenCalled();
  });

  it('refuses a grant without customer.consent.record (403)', async () => {
    const { service } = build([]);

    await expect(
      service.assertAllowed(dto({ grant_phone_consent: true }), 'tenant-1'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('allows a withdrawal without customer.consent.record', async () => {
    const { service } = build([]);

    await expect(
      service.assertAllowed(dto({ revoke_phone_consent: true }), 'tenant-1'),
    ).resolves.toBeUndefined();
  });

  it('refuses grant and withdrawal in one entry', async () => {
    const { service } = build();

    await expect(
      service.assertAllowed(
        dto({ grant_phone_consent: true, revoke_phone_consent: true }),
        'tenant-1',
      ),
    ).rejects.toThrow(BadRequestException);
  });
});
