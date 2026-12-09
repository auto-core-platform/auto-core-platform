import { CustomerConsentService } from './customer-consent.service.js';

describe('CustomerConsentService.loadPhonePickerlConsentByCustomerIds', () => {
  it('scopes communication state and consent queries to all active controller legal entities', async () => {
    const findStateMany = jest.fn().mockResolvedValue([]);
    const findConsentMany = jest.fn().mockResolvedValue([
      {
        customer_id: 'cust-1',
        controller_legal_entity_id: 'le-1',
        purpose: 'PICKERL_REMINDER',
        channel: 'PHONE',
        status: 'GRANTED',
        sequence: 1,
        basis: 'CONSENT',
        text_version: 'v1',
        text_snapshot: 'Wording',
        evidence: null,
      },
    ]);
    const findCustomerMany = jest.fn().mockResolvedValue([
      { id: 'cust-1', legacy_restricted_at: null, custom_fields: null },
      { id: 'cust-2', legacy_restricted_at: null, custom_fields: null },
    ]);
    const prisma = {
      customer: { findMany: findCustomerMany },
      legalEntity: {
        findMany: jest.fn().mockResolvedValue([{ id: 'le-1' }]),
      },
      customerCommunicationState: {
        findMany: findStateMany,
      },
      customerConsent: {
        findMany: findConsentMany,
      },
    };

    const service = new CustomerConsentService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.loadPhonePickerlConsentByCustomerIds(
      'tenant-1',
      ['cust-1', 'cust-2'],
    );

    expect(findStateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          controller_legal_entity_id: { in: ['le-1'] },
        }),
      }),
    );
    expect(findConsentMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          controller_legal_entity_id: { in: ['le-1'] },
        }),
      }),
    );
    expect(findCustomerMany).toHaveBeenCalledTimes(1);
    expect(findCustomerMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1', id: { in: ['cust-1', 'cust-2'] } },
      }),
    );
    expect(result.get('cust-1')).toBe(true);
    expect(result.get('cust-2')).toBe(false);
  });

  it('returns false without throwing when tenant has zero active legal entities', async () => {
    const prisma = {
      legalEntity: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      customerCommunicationState: {
        findMany: jest.fn(),
      },
      customerConsent: {
        findMany: jest.fn(),
      },
    };

    const service = new CustomerConsentService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.loadPhonePickerlConsentByCustomerIds(
      'tenant-1',
      ['cust-1'],
    );

    expect(result.get('cust-1')).toBe(false);
    expect(prisma.customerConsent.findMany).not.toHaveBeenCalled();
  });

  it('resolves consent across multiple active controllers and respects per-controller restriction', async () => {
    const prisma = {
      customer: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'cust-restricted-on-le1',
            legacy_restricted_at: null,
            custom_fields: null,
          },
          {
            id: 'cust-granted-on-le2',
            legacy_restricted_at: null,
            custom_fields: null,
          },
        ]),
      },
      legalEntity: {
        findMany: jest.fn().mockResolvedValue([{ id: 'le-1' }, { id: 'le-2' }]),
      },
      customerCommunicationState: {
        findMany: jest.fn().mockResolvedValue([
          {
            customer_id: 'cust-restricted-on-le1',
            controller_legal_entity_id: 'le-1',
            processing_status: 'RESTRICTED',
          },
          {
            customer_id: 'cust-granted-on-le2',
            controller_legal_entity_id: 'le-1',
            processing_status: 'RESTRICTED',
          },
        ]),
      },
      customerConsent: {
        findMany: jest.fn().mockResolvedValue([
          {
            customer_id: 'cust-restricted-on-le1',
            controller_legal_entity_id: 'le-1',
            purpose: 'PICKERL_REMINDER',
            channel: 'PHONE',
            status: 'GRANTED',
            sequence: 1,
            basis: 'CONSENT',
            text_version: 'v1',
            text_snapshot: 'Wording',
            evidence: null,
          },
          {
            customer_id: 'cust-granted-on-le2',
            controller_legal_entity_id: 'le-2',
            purpose: 'SERVICE_REMINDER',
            channel: 'PHONE',
            status: 'GRANTED',
            sequence: 1,
            basis: 'CONSENT',
            text_version: 'v1',
            text_snapshot: 'Wording',
            evidence: null,
          },
        ]),
      },
    };

    const service = new CustomerConsentService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.loadPhonePickerlConsentByCustomerIds(
      'tenant-1',
      ['cust-restricted-on-le1', 'cust-granted-on-le2'],
    );

    expect(result.get('cust-restricted-on-le1')).toBe(false);
    expect(result.get('cust-granted-on-le2')).toBe(true);
  });

  it('rejects PHONE SOFT_OPT_IN and incomplete GRANTED proof', async () => {
    const prisma = {
      customer: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'cust-soft', legacy_restricted_at: null, custom_fields: null },
          {
            id: 'cust-incomplete',
            legacy_restricted_at: null,
            custom_fields: null,
          },
        ]),
      },
      legalEntity: {
        findMany: jest.fn().mockResolvedValue([{ id: 'le-1' }]),
      },
      customerCommunicationState: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      customerConsent: {
        findMany: jest.fn().mockResolvedValue([
          {
            customer_id: 'cust-soft',
            controller_legal_entity_id: 'le-1',
            purpose: 'PICKERL_REMINDER',
            channel: 'PHONE',
            status: 'SOFT_OPT_IN',
            sequence: 1,
            basis: 'LEGITIMATE_INTEREST',
            text_version: null,
            text_snapshot: null,
            evidence: {
              obtained_with_sale: true,
              own_similar_products: true,
              refusal_opportunity_at_collection: true,
              no_prior_refusal: true,
              own_similar_message_assessment: true,
            },
          },
          {
            customer_id: 'cust-incomplete',
            controller_legal_entity_id: 'le-1',
            purpose: 'SERVICE_REMINDER',
            channel: 'PHONE',
            status: 'GRANTED',
            sequence: 1,
            basis: 'CONSENT',
            text_version: '',
            text_snapshot: null,
            evidence: null,
          },
        ]),
      },
    };

    const service = new CustomerConsentService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.loadPhonePickerlConsentByCustomerIds(
      'tenant-1',
      ['cust-soft', 'cust-incomplete'],
    );

    expect(result.get('cust-soft')).toBe(false);
    expect(result.get('cust-incomplete')).toBe(false);
  });

  it('returns false for blocked or unknown customers despite a valid GRANTED ledger entry', async () => {
    const granted = (customer_id: string) => ({
      customer_id,
      controller_legal_entity_id: 'le-1',
      purpose: 'PICKERL_REMINDER',
      channel: 'PHONE',
      status: 'GRANTED',
      sequence: 1,
      basis: 'CONSENT',
      text_version: 'v1',
      text_snapshot: 'Wording',
      evidence: null,
    });
    const ids = [
      'cust-ok',
      'cust-restricted',
      'cust-objection',
      'cust-mailstop',
      'cust-missing',
    ];
    const prisma = {
      customer: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'cust-ok', legacy_restricted_at: null, custom_fields: {} },
          {
            id: 'cust-restricted',
            legacy_restricted_at: new Date('2020-01-01T00:00:00.000Z'),
            custom_fields: null,
          },
          {
            id: 'cust-objection',
            legacy_restricted_at: null,
            custom_fields: { privacy_objection: true },
          },
          {
            id: 'cust-mailstop',
            legacy_restricted_at: null,
            custom_fields: { mail_stop: true },
          },
        ]),
      },
      legalEntity: {
        findMany: jest.fn().mockResolvedValue([{ id: 'le-1' }]),
      },
      customerCommunicationState: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      customerConsent: {
        findMany: jest.fn().mockResolvedValue(ids.map(granted)),
      },
    };

    const service = new CustomerConsentService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.loadPhonePickerlConsentByCustomerIds(
      'tenant-1',
      ids,
    );

    expect(result.get('cust-ok')).toBe(true);
    expect(result.get('cust-restricted')).toBe(false);
    expect(result.get('cust-objection')).toBe(false);
    expect(result.get('cust-mailstop')).toBe(false);
    expect(result.get('cust-missing')).toBe(false);
    expect(prisma.customer.findMany).toHaveBeenCalledTimes(1);
  });
});

describe('CustomerConsentService.revokePhonePickerlConsents', () => {
  it('revokes PHONE purposes on each controller with a ledger and records actorUserId', async () => {
    const recordTenantMutation = jest.fn();
    const tx = {
      customerConsent: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { controller_legal_entity_id: 'le-1' },
            { controller_legal_entity_id: 'le-2' },
          ]),
        findFirst: jest
          .fn()
          .mockResolvedValue({ sequence: 1, status: 'GRANTED' }),
        create: jest.fn().mockImplementation(async ({ data }) => ({
          ...data,
          recorded_at: new Date(),
        })),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      customerCommunicationState: {
        upsert: jest.fn(),
        update: jest.fn(),
      },
      legalEntity: {
        findFirst: jest.fn().mockResolvedValue({ country_iso: 'AT' }),
      },
      $queryRaw: jest
        .fn()
        .mockResolvedValue([
          { id: 'state-1', revision: 1, processing_status: 'ACTIVE' },
        ]),
    };

    const service = new CustomerConsentService(
      {} as never,
      {} as never,
      {} as never,
      { recordTenantMutation } as never,
    );

    await service.revokePhonePickerlConsents({
      tenantId: 'tenant-1',
      customerId: 'cust-1',
      actorMemberId: 'member-1',
      actorUserId: 'firebase-uid-1',
      tx: tx as never,
    });

    expect(tx.customerConsent.create).toHaveBeenCalledTimes(4);
    expect(recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'CustomerConsent',
        actorUserId: 'firebase-uid-1',
        source: 'pickerl-contact-dialog.revoke',
      }),
      tx,
    );
  });

  function buildRevokeHarness(lastByPurpose: Record<string, { sequence: number; status: string }>) {
    const tx = {
      customerConsent: {
        findMany: jest.fn().mockResolvedValue([{ controller_legal_entity_id: 'le-1' }]),
        findFirst: jest
          .fn()
          .mockImplementation(async ({ where }) => lastByPurpose[where.purpose] ?? null),
        create: jest.fn().mockImplementation(async ({ data }) => ({
          ...data,
          recorded_at: new Date(),
        })),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      customerCommunicationState: { upsert: jest.fn(), update: jest.fn() },
      legalEntity: { findFirst: jest.fn().mockResolvedValue({ country_iso: 'AT' }) },
      $queryRaw: jest
        .fn()
        .mockResolvedValue([{ id: 'state-1', revision: 4, processing_status: 'ACTIVE' }]),
    };
    const recordTenantMutation = jest.fn();
    const service = new CustomerConsentService(
      {} as never,
      {} as never,
      {} as never,
      { recordTenantMutation } as never,
    );
    const run = () =>
      service.revokePhonePickerlConsents({
        tenantId: 'tenant-1',
        customerId: 'cust-1',
        actorMemberId: 'member-1',
        tx: tx as never,
      });
    return { tx, run, recordTenantMutation };
  }

  it('does not restamp retain_until or bump revision when all purposes are already REVOKED', async () => {
    const { tx, run, recordTenantMutation } = buildRevokeHarness({
      PICKERL_REMINDER: { sequence: 2, status: 'REVOKED' },
      SERVICE_REMINDER: { sequence: 3, status: 'REVOKED' },
    });

    await run();

    expect(tx.customerConsent.create).not.toHaveBeenCalled();
    expect(recordTenantMutation).not.toHaveBeenCalled();
    expect(tx.customerConsent.updateMany).not.toHaveBeenCalled();
    expect(tx.customerCommunicationState.update).not.toHaveBeenCalled();
  });

  it('stamps retain_until only for the newly revoked purpose and bumps revision once', async () => {
    const { tx, run } = buildRevokeHarness({
      PICKERL_REMINDER: { sequence: 2, status: 'REVOKED' },
      SERVICE_REMINDER: { sequence: 1, status: 'GRANTED' },
    });

    await run();

    expect(tx.customerConsent.create).toHaveBeenCalledTimes(1);
    expect(tx.customerConsent.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.customerConsent.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ purpose: { in: ['SERVICE_REMINDER'] } }),
      }),
    );
    expect(tx.customerCommunicationState.update).toHaveBeenCalledTimes(1);
    expect(tx.customerCommunicationState.update).toHaveBeenCalledWith({
      where: { id: 'state-1' },
      data: { revision: 5 },
    });
  });
});
