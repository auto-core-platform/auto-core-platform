import { Prisma } from '@prisma/client';
import { CustomerConsentService } from './customer-consent.service.js';

describe('CustomerConsentService.recordCommunicationEvent P2002 replay', () => {
  const tenantId = 'tenant-1';
  const customerId = 'customer-1';
  const controllerId = 'controller-1';

  const dto = {
    controller_legal_entity_id: controllerId,
    expected_revision: 3,
    idempotency_key: 'idem-key-1',
    channel: 'EMAIL',
    purpose: 'NEWSLETTER',
    status: 'REVOKED',
    source: 'PROFILE',
    contact_address: 'sample.customer@example.com',
  } as never;

  const existingRow = {
    id: 'consent-1',
    channel: 'EMAIL',
    purpose: 'NEWSLETTER',
    status: 'REVOKED',
    basis: null,
    sequence: 2,
    recorded_at: new Date('2026-01-01T10:00:00.000Z'),
    occurred_at: new Date('2026-01-01T09:00:00.000Z'),
    source: 'PROFILE',
    revoked_at: new Date('2026-01-01T10:00:00.000Z'),
  };

  function p2002() {
    return new Prisma.PrismaClientKnownRequestError('Unique constraint', {
      code: 'P2002',
      clientVersion: 'test',
    });
  }

  function buildService(
    transactionError: unknown,
    replayRow: typeof existingRow | null,
  ) {
    const consentFindFirst = jest
      .fn()
      // idempotency pre-check: no row yet (parallel insert wins the race later)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(replayRow);
    const stateFindFirst = jest.fn().mockResolvedValue({ revision: 4 });
    const stateUpsert = jest.fn().mockResolvedValue({});
    const prisma = {
      customer: {
        findFirst: jest.fn().mockResolvedValue({ id: customerId }),
      },
      legalEntity: {
        findMany: jest.fn().mockResolvedValue([{ id: controllerId }]),
        findFirst: jest.fn().mockResolvedValue({ id: controllerId }),
      },
      customerConsent: { findFirst: consentFindFirst },
      customerCommunicationState: {
        findFirst: stateFindFirst,
        upsert: stateUpsert,
      },
      $transaction: jest.fn().mockRejectedValue(transactionError),
    };
    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue(tenantId),
      getAuthenticatedUser: jest.fn().mockReturnValue(undefined),
    };
    const service = new CustomerConsentService(
      prisma as never,
      {} as never,
      tenantContext as never,
      {} as never,
    );
    return { service, prisma, consentFindFirst, stateUpsert };
  }

  it('returns the existing row summary with the current revision after a P2002 race', async () => {
    const { service, consentFindFirst, stateUpsert } = buildService(
      p2002(),
      existingRow,
    );

    const result = await service.recordCommunicationEvent(customerId, dto);

    expect(result).toEqual({
      id: 'consent-1',
      channel: 'EMAIL',
      purpose: 'NEWSLETTER',
      status: 'REVOKED',
      basis: null,
      sequence: 2,
      recorded_at: '2026-01-01T10:00:00.000Z',
      occurred_at: '2026-01-01T09:00:00.000Z',
      source: 'PROFILE',
      revoked_at: '2026-01-01T10:00:00.000Z',
      revision: 4,
    });
    expect(stateUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id_controller_legal_entity_id_customer_id: {
            tenant_id: tenantId,
            controller_legal_entity_id: controllerId,
            customer_id: customerId,
          },
        },
      }),
    );
    expect(consentFindFirst).toHaveBeenLastCalledWith({
      where: {
        tenant_id: tenantId,
        controller_legal_entity_id: controllerId,
        customer_id: customerId,
        idempotency_key: 'idem-key-1',
      },
    });
  });

  it('rethrows the P2002 error when no replay row exists', async () => {
    const error = p2002();
    const { service } = buildService(error, null);

    await expect(
      service.recordCommunicationEvent(customerId, dto),
    ).rejects.toBe(error);
  });

  it('rethrows non-P2002 errors without looking up a replay row', async () => {
    const error = new Error('boom');
    const { service, consentFindFirst } = buildService(error, existingRow);

    await expect(
      service.recordCommunicationEvent(customerId, dto),
    ).rejects.toBe(error);
    expect(consentFindFirst).toHaveBeenCalledTimes(1);
  });
});
