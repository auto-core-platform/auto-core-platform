import { BadRequestException } from '@nestjs/common';
import { CustomerConsentService } from './customer-consent.service.js';

function buildService(options: {
  customer: { legacy_restricted_at: Date | null; custom_fields: unknown };
  processingStatus?: string;
  lastStatuses?: Record<string, 'GRANTED' | 'REVOKED' | undefined>;
}) {
  const created: Array<Record<string, unknown>> = [];
  const tx = {
    customer: { findFirst: jest.fn().mockResolvedValue(options.customer) },
    customerConsent: {
      findFirst: jest.fn().mockImplementation(({ where }) => {
        const status = options.lastStatuses?.[where.purpose];
        return Promise.resolve(status ? { sequence: 3, status } : null);
      }),
      create: jest.fn().mockImplementation(({ data }) => {
        created.push(data);
        return Promise.resolve({ ...data, recorded_at: new Date() });
      }),
    },
    customerCommunicationState: { update: jest.fn() },
  };
  const prisma = {
    legalEntity: {
      findMany: jest.fn().mockResolvedValue([{ id: 'le-1' }]),
    },
  };
  const audit = { recordTenantMutation: jest.fn() };
  const service = new CustomerConsentService(
    prisma as never,
    {} as never,
    {} as never,
    audit as never,
  );
  const internals = service as unknown as Record<string, unknown>;
  internals.ensureCommunicationStateRowInTx = jest.fn();
  internals.lockCommunicationState = jest.fn().mockResolvedValue({
    id: 'state-1',
    revision: 4,
    processing_status: options.processingStatus ?? 'ACTIVE',
  });
  internals.toEventSummary = jest.fn().mockReturnValue({});
  return { service, tx, created, audit };
}

const baseParams = {
  tenantId: 'tenant-1',
  customerId: 'cust-1',
  actorMemberId: 'member-1',
  actorUserId: 'user-1',
  textVersion: 'pickerl-phone-v1',
  textSnapshot: 'Wording',
  textLanguage: 'de',
};

describe('CustomerConsentService.grantPhonePickerlConsents', () => {
  it('writes GRANTED PHONE events for both purposes with text proof and actor', async () => {
    const { service, tx, created } = buildService({
      customer: { legacy_restricted_at: null, custom_fields: null },
    });
    await service.grantPhonePickerlConsents({ ...baseParams, tx: tx as never });
    expect(created.map((c) => c.purpose)).toEqual([
      'PICKERL_REMINDER',
      'SERVICE_REMINDER',
    ]);
    expect(created[0]).toMatchObject({
      tenant_id: 'tenant-1',
      channel: 'PHONE',
      status: 'GRANTED',
      basis: 'CONSENT',
      text_version: 'pickerl-phone-v1',
      text_snapshot: 'Wording',
      actor_member_id: 'member-1',
      sequence: 1,
    });
    expect(tx.customerCommunicationState.update).toHaveBeenCalledWith({
      where: { id: 'state-1' },
      data: { revision: 5 },
    });
  });

  it('skips purposes that are already granted', async () => {
    const { service, tx, created } = buildService({
      customer: { legacy_restricted_at: null, custom_fields: null },
      lastStatuses: { PICKERL_REMINDER: 'GRANTED', SERVICE_REMINDER: 'REVOKED' },
    });
    await service.grantPhonePickerlConsents({ ...baseParams, tx: tx as never });
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ purpose: 'SERVICE_REMINDER', sequence: 4 });
  });

  it('rejects a customer with legacy restriction', async () => {
    const { service, tx, created } = buildService({
      customer: { legacy_restricted_at: new Date(), custom_fields: null },
    });
    await expect(
      service.grantPhonePickerlConsents({ ...baseParams, tx: tx as never }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(created).toHaveLength(0);
  });

  it('rejects when processing is restricted for the controller', async () => {
    const { service, tx, created } = buildService({
      customer: { legacy_restricted_at: null, custom_fields: null },
      processingStatus: 'RESTRICTED',
    });
    await expect(
      service.grantPhonePickerlConsents({ ...baseParams, tx: tx as never }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(created).toHaveLength(0);
  });

  it('rejects an empty consent wording', async () => {
    const { service, tx } = buildService({
      customer: { legacy_restricted_at: null, custom_fields: null },
    });
    await expect(
      service.grantPhonePickerlConsents({
        ...baseParams,
        textSnapshot: '  ',
        tx: tx as never,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
