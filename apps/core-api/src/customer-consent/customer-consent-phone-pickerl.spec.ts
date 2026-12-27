import { BadRequestException, ForbiddenException } from '@nestjs/common';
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
      customerPrivacyNoticeReceipt: {
        findMany: jest.fn().mockResolvedValue([]),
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
      null,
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
      customerPrivacyNoticeReceipt: {
        findMany: jest.fn().mockResolvedValue([]),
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
      null,
    );

    expect(result.get('cust-1')).toBe(false);
    expect(prisma.customerConsent.findMany).not.toHaveBeenCalled();
  });

  /** Consent at company A (le-1); company B (le-2) holds the given phone ledger. */
  function twoCompanies(statusAtB: 'REVOKED' | null) {
    const event = (controller: string, status: string, sequence: number) => ({
      customer_id: 'cust-1',
      controller_legal_entity_id: controller,
      purpose: 'PICKERL_REMINDER',
      channel: 'PHONE',
      status,
      sequence,
      basis: 'CONSENT',
      text_version: 'v1',
      text_snapshot: 'Wording',
      evidence: null,
    });
    const ledger = [
      event('le-1', 'GRANTED', 1),
      ...(statusAtB ? [event('le-2', statusAtB, 1)] : []),
    ];
    const prisma = {
      customer: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { id: 'cust-1', legacy_restricted_at: null, custom_fields: null },
          ]),
      },
      legalEntity: {
        findMany: jest.fn().mockResolvedValue([{ id: 'le-1' }, { id: 'le-2' }]),
      },
      site: {
        findFirst: jest.fn().mockImplementation(async ({ where }) => ({
          legal_entity_id: where.id === 'site-a' ? 'le-1' : 'le-2',
        })),
      },
      customerCommunicationState: { findMany: jest.fn().mockResolvedValue([]) },
      customerConsent: {
        findMany: jest
          .fn()
          .mockImplementation(async ({ where }) =>
            ledger.filter((row) =>
              where.controller_legal_entity_id.in.includes(
                row.controller_legal_entity_id,
              ),
            ),
          ),
      },
    };
    const service = new CustomerConsentService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
    );
    return (siteId: string | null) =>
      service.loadPhoneContactStateByCustomerIds(
        'tenant-1',
        ['cust-1'],
        siteId,
      );
  }

  it('consent at A, withdrawn at B: A may call, B may not (AUT-4700)', async () => {
    const stateAt = twoCompanies('REVOKED');

    expect((await stateAt('site-a')).get('cust-1')).toBe('GRANTED');
    expect((await stateAt('site-b')).get('cust-1')).toBe('BLOCKED');
  });

  it('a consent at A does not count for B, and not without a calling company (AUT-4700)', async () => {
    const stateAt = twoCompanies(null);

    expect((await stateAt('site-b')).get('cust-1')).toBe('UNKNOWN');
    expect((await stateAt(null)).get('cust-1')).toBe('UNKNOWN');
  });

  it('gives the other customers their state next to an erased one (AUT-4700)', async () => {
    const event = (customerId: string, contactPoint: object | null) => ({
      customer_id: customerId,
      controller_legal_entity_id: 'le-1',
      purpose: 'PICKERL_REMINDER',
      channel: 'PHONE',
      status: 'GRANTED',
      sequence: 1,
      basis: 'CONSENT',
      text_version: 'v1',
      text_snapshot: 'Wording',
      evidence: null,
      contact_point: contactPoint,
    });
    const prisma = {
      customer: {
        findMany: jest.fn().mockResolvedValue(
          ['erased', 'normal'].map((id) => ({
            id,
            legacy_restricted_at: null,
            custom_fields: null,
          })),
        ),
      },
      legalEntity: { findMany: jest.fn().mockResolvedValue([{ id: 'le-1' }]) },
      customerCommunicationState: { findMany: jest.fn().mockResolvedValue([]) },
      customerConsent: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            event('erased', { encrypted_address: 'ERASED' }),
            event('normal', null),
          ]),
      },
    };
    const service = new CustomerConsentService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.loadPhoneContactStateByCustomerIds(
      'tenant-1',
      ['erased', 'normal'],
      null,
    );

    expect(result.get('erased')).toBe('UNKNOWN');
    expect(result.get('normal')).toBe('GRANTED');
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
      customerPrivacyNoticeReceipt: {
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
      null,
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
      customerPrivacyNoticeReceipt: {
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
      null,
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
      customerPrivacyNoticeReceipt: {
        findMany: jest.fn().mockResolvedValue([]),
      },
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

  function buildRevokeHarness(
    lastByPurpose: Record<string, { sequence: number; status: string }>,
  ) {
    const tx = {
      customerPrivacyNoticeReceipt: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      customerConsent: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ controller_legal_entity_id: 'le-1' }]),
        findFirst: jest
          .fn()
          .mockImplementation(
            async ({ where }) => lastByPurpose[where.purpose] ?? null,
          ),
        create: jest.fn().mockImplementation(async ({ data }) => ({
          ...data,
          recorded_at: new Date(),
        })),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      customerCommunicationState: { upsert: jest.fn(), update: jest.fn() },
      legalEntity: {
        findFirst: jest.fn().mockResolvedValue({ country_iso: 'AT' }),
      },
      $queryRaw: jest
        .fn()
        .mockResolvedValue([
          { id: 'state-1', revision: 4, processing_status: 'ACTIVE' },
        ]),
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
        where: expect.objectContaining({
          purpose: { in: ['SERVICE_REMINDER'] },
        }),
      }),
    );
    expect(tx.customerCommunicationState.update).toHaveBeenCalledTimes(1);
    expect(tx.customerCommunicationState.update).toHaveBeenCalledWith({
      where: { id: 'state-1' },
      data: { revision: 5 },
    });
  });
});

describe('CustomerConsentService.grantPhonePickerlConsents', () => {
  type Customer = { legacy_restricted_at: Date | null; custom_fields: unknown };
  const open: Customer = { legacy_restricted_at: null, custom_fields: null };
  type Membership = { site_id: string; site: { legal_entity_id: string } };
  const mainMembership: Membership = {
    site_id: 'site-1',
    site: { legal_entity_id: 'le-1' },
  };

  function harness(
    options: {
      customer?: Customer;
      processingStatus?: string;
      lastByPurpose?: Record<string, { sequence: number; status: string }>;
      memberships?: Membership[];
      siteEntities?: Record<string, string>;
    } = {},
  ) {
    const recordTenantMutation = jest.fn();
    const tx = {
      customer: {
        findFirst: jest.fn().mockResolvedValue(options.customer ?? open),
      },
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'user-1' }) },
      site: {
        findFirst: jest.fn().mockImplementation(async ({ where }) => {
          const entity = options.siteEntities?.[where.id];
          return entity ? { legal_entity_id: entity } : null;
        }),
      },
      siteMembership: {
        findMany: jest
          .fn()
          .mockResolvedValue(options.memberships ?? [mainMembership]),
      },
      customerPrivacyNoticeReceipt: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      customerConsent: {
        findFirst: jest
          .fn()
          .mockImplementation(
            async ({ where }) => options.lastByPurpose?.[where.purpose] ?? null,
          ),
        create: jest.fn().mockImplementation(async ({ data }) => ({
          ...data,
          recorded_at: new Date(),
        })),
      },
      customerCommunicationState: { upsert: jest.fn(), update: jest.fn() },
      $queryRaw: jest.fn().mockResolvedValue([
        {
          id: 'state-1',
          revision: 4,
          processing_status: options.processingStatus ?? 'ACTIVE',
        },
      ]),
    };
    const service = new CustomerConsentService(
      {} as never,
      {} as never,
      {} as never,
      { recordTenantMutation } as never,
    );
    const run = (
      overrides: { siteId?: string | null; textSnapshot?: string } = {},
    ) =>
      service.grantPhonePickerlConsents({
        tenantId: 'tenant-1',
        customerId: 'cust-1',
        actorMemberId: 'member-1',
        actorUserId: 'firebase-uid-1',
        textVersion: 'pickerl-phone-v1',
        textSnapshot: overrides.textSnapshot ?? 'Wording',
        textLanguage: 'de',
        siteId: overrides.siteId ?? null,
        tx: tx as never,
      });
    return { tx, run, recordTenantMutation };
  }

  it('writes GRANTED PHONE events for both purposes with text proof, actor and audit', async () => {
    const { tx, run, recordTenantMutation } = harness();
    await run();
    const created = tx.customerConsent.create.mock.calls.map(
      ([arg]) => arg.data,
    );
    expect(created.map((c) => c.purpose)).toEqual([
      'PICKERL_REMINDER',
      'SERVICE_REMINDER',
    ]);
    expect(created[0]).toMatchObject({
      tenant_id: 'tenant-1',
      controller_legal_entity_id: 'le-1',
      channel: 'PHONE',
      status: 'GRANTED',
      basis: 'CONSENT',
      text_version: 'pickerl-phone-v1',
      text_snapshot: 'Wording',
      actor_member_id: 'member-1',
      sequence: 1,
    });
    expect(recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: 'firebase-uid-1',
        source: 'pickerl-contact-dialog.grant',
      }),
      tx,
    );
    expect(tx.customerCommunicationState.update).toHaveBeenCalledWith({
      where: { id: 'state-1' },
      data: { revision: 5 },
    });
  });

  it('skips a purpose that is already granted and continues the sequence of a revoked one', async () => {
    const { tx, run } = harness({
      lastByPurpose: {
        PICKERL_REMINDER: { sequence: 2, status: 'GRANTED' },
        SERVICE_REMINDER: { sequence: 3, status: 'REVOKED' },
      },
    });
    await run();
    expect(tx.customerConsent.create).toHaveBeenCalledTimes(1);
    expect(tx.customerConsent.create.mock.calls[0][0].data).toMatchObject({
      purpose: 'SERVICE_REMINDER',
      sequence: 4,
    });
  });

  it.each([
    [
      'legacy restriction',
      { legacy_restricted_at: new Date(), custom_fields: null },
      'ACTIVE',
    ],
    [
      'privacy objection',
      {
        legacy_restricted_at: null,
        custom_fields: { privacy_objection: true },
      },
      'ACTIVE',
    ],
    [
      'mail stop',
      { legacy_restricted_at: null, custom_fields: { mail_stop: true } },
      'ACTIVE',
    ],
    ['restricted processing', open, 'RESTRICTED'],
  ] as const)(
    'rejects with PICKERL_CONSENT_BLOCKED and writes nothing for %s',
    async (_label, customer, processingStatus) => {
      const { tx, run } = harness({ customer, processingStatus });
      const error = await run().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'PICKERL_CONSENT_BLOCKED',
      });
      expect(tx.customerConsent.create).not.toHaveBeenCalled();
    },
  );

  it('rejects an empty consent wording', async () => {
    const { tx, run } = harness();
    await expect(run({ textSnapshot: '  ' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(tx.customerConsent.create).not.toHaveBeenCalled();
  });

  const twoEntities: Membership[] = [
    mainMembership,
    { site_id: 'site-2', site: { legal_entity_id: 'le-2' } },
  ];

  it('uses the legal entity of the vehicle site when several legal entities are active', async () => {
    const { tx, run } = harness({
      memberships: twoEntities,
      siteEntities: { 'site-2': 'le-2' },
    });
    await run({ siteId: 'site-2' });
    expect(tx.customerConsent.create.mock.calls[0][0].data).toMatchObject({
      controller_legal_entity_id: 'le-2',
    });
  });

  it('uses the vehicle legal entity when the actor belongs to another site of it', async () => {
    const { tx, run } = harness({
      memberships: twoEntities,
      siteEntities: { 'site-3': 'le-1' },
    });
    await run({ siteId: 'site-3' });
    expect(tx.customerConsent.create.mock.calls[0][0].data).toMatchObject({
      controller_legal_entity_id: 'le-1',
    });
  });

  it('rejects with 403 when the actor has no membership at the legal entity of the vehicle site', async () => {
    const { tx, run } = harness({
      memberships: [mainMembership],
      siteEntities: { 'site-2': 'le-2' },
    });
    await expect(run({ siteId: 'site-2' })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(tx.customerConsent.create).not.toHaveBeenCalled();
  });

  it('asks for the controller when several legal entities apply and the vehicle has no site', async () => {
    const { tx, run } = harness({
      memberships: [
        mainMembership,
        { site_id: 'site-2', site: { legal_entity_id: 'le-2' } },
      ],
    });
    const error = await run().catch((e: unknown) => e);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: 'COMMUNICATION_CONTROLLER_REQUIRED',
    });
    expect(tx.customerConsent.create).not.toHaveBeenCalled();
  });

  it('requires an active site membership of the actor', async () => {
    const { tx, run } = harness({ memberships: [] });
    await expect(run()).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.customerConsent.create).not.toHaveBeenCalled();
  });
});

describe('CustomerConsentService.loadPhoneContactStateByCustomerIds (AUT-2539)', () => {
  const customer = (id: string) => ({
    id,
    legacy_restricted_at: null,
    custom_fields: null,
  });
  const event = (customerId: string, status: 'GRANTED' | 'REVOKED') => ({
    customer_id: customerId,
    controller_legal_entity_id: 'le-1',
    purpose: 'SERVICE_REMINDER',
    channel: 'PHONE',
    status,
    sequence: 1,
    basis: 'CONSENT',
    text_version: 'v1',
    text_snapshot: 'Wording',
    evidence: null,
  });

  it('tells "no entry" (UNKNOWN) apart from "revoked" and "restricted" (BLOCKED)', async () => {
    const prisma = {
      customer: {
        findMany: jest.fn().mockResolvedValue([
          customer('none'),
          customer('granted'),
          customer('revoked'),
          {
            id: 'restricted',
            legacy_restricted_at: new Date('2026-01-01T00:00:00Z'),
            custom_fields: null,
          },
        ]),
      },
      legalEntity: { findMany: jest.fn().mockResolvedValue([{ id: 'le-1' }]) },
      customerCommunicationState: { findMany: jest.fn().mockResolvedValue([]) },
      customerPrivacyNoticeReceipt: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      customerConsent: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            event('granted', 'GRANTED'),
            event('revoked', 'REVOKED'),
          ]),
      },
    };
    const service = new CustomerConsentService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.loadPhoneContactStateByCustomerIds(
      'tenant-1',
      ['none', 'granted', 'revoked', 'restricted'],
      null,
    );

    expect(Object.fromEntries(result)).toEqual({
      none: 'UNKNOWN',
      granted: 'GRANTED',
      revoked: 'BLOCKED',
      restricted: 'BLOCKED',
    });
  });
});
