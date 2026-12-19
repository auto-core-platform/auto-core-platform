import { BadRequestException } from '@nestjs/common';
import { CustomerConsentService } from './customer-consent.service.js';

describe('CustomerConsentService.recordCommunicationEvent without contact point (AUT-2816)', () => {
  const tenantId = 'tenant-1';
  const customerId = 'customer-1';
  const controllerId = 'controller-1';

  function build(contactPoint: { id: string } | null) {
    const create = jest.fn().mockResolvedValue({
      id: 'c-1',
      channel: 'EMAIL',
      purpose: 'NEWSLETTER',
      status: 'GRANTED',
      basis: 'CONSENT',
      sequence: 1,
      recorded_at: new Date('2026-01-01T10:00:00.000Z'),
      occurred_at: new Date('2026-01-01T10:00:00.000Z'),
      source: 'PROFILE',
      revoked_at: null,
    });
    const tx = {
      customerConsent: {
        findFirst: jest.fn().mockResolvedValue(null),
        create,
      },
      customerCommunicationState: { update: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      customer: {
        findFirst: jest.fn().mockResolvedValue({ id: customerId, email: null }),
      },
      legalEntity: {
        findMany: jest.fn().mockResolvedValue([{ id: controllerId }]),
        findFirst: jest.fn().mockResolvedValue({ id: controllerId }),
      },
      customerConsent: { findFirst: jest.fn().mockResolvedValue(null) },
      customerCommunicationState: {
        findFirst: jest.fn().mockResolvedValue({ revision: 1 }),
        upsert: jest.fn().mockResolvedValue({}),
      },
      $transaction: jest.fn((fn: (t: unknown) => unknown) => fn(tx)),
    };
    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue(tenantId),
      getAuthenticatedUser: jest.fn().mockReturnValue(undefined),
    };
    const audit = { recordTenantMutation: jest.fn() };
    const service = new CustomerConsentService(
      prisma as never,
      {} as never,
      tenantContext as never,
      audit as never,
    );
    const internals = service as unknown as Record<string, jest.Mock>;
    internals.lockCommunicationState = jest
      .fn()
      .mockResolvedValue({ id: 's-1', revision: 1 });
    internals.resolveContactPoint = jest.fn().mockResolvedValue(contactPoint);
    return { service, create, resolve: internals.resolveContactPoint };
  }

  const grant = (channel: string) =>
    ({
      controller_legal_entity_id: controllerId,
      expected_revision: 1,
      idempotency_key: 'idem-1',
      channel,
      purpose: 'NEWSLETTER',
      status: 'GRANTED',
      basis: 'CONSENT',
      source: 'PROFILE',
      text_version: 'mkt-v1',
      text_snapshot: 'Newsletter ok',
    }) as never;

  it('rejects GRANTED for EMAIL without a contact point, tenant-scoped, and writes nothing', async () => {
    const { service, create, resolve } = build(null);

    await expect(
      service.recordCommunicationEvent(customerId, grant('EMAIL')),
    ).rejects.toMatchObject({
      response: { code: 'CONSENT_CONTACT_POINT_REQUIRED' },
    });
    await expect(
      service.recordCommunicationEvent(customerId, grant('EMAIL')),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(resolve).toHaveBeenCalledWith(
      expect.anything(),
      tenantId,
      expect.anything(),
      'EMAIL',
      undefined,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('does not require an address for POST', async () => {
    const { service, create } = build(null);
    await service.recordCommunicationEvent(customerId, grant('POST'));
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('records GRANTED when the contact point resolves', async () => {
    const { service, create } = build({ id: 'cp-1' });
    await service.recordCommunicationEvent(customerId, grant('EMAIL'));
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ contact_point_id: 'cp-1' }),
      }),
    );
  });
});
