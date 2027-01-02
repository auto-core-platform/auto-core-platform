import {
  ConflictException,
  GoneException,
  HttpException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { WorkshopEstimateSnapshot } from '../workshop-estimate-snapshot.js';
import type { RequestContextService } from '../../common/services/request-context.service.js';
import { asFake } from '../../invoices/invoice-fixtures.spec.support.js';
import {
  PublicEstimateDecision,
  type PublicEstimateDecisionDto,
} from './public-estimate-approval.dto.js';
import { DistanceContractService } from '../distance-contract/distance-contract.service.js';
import {
  FakeWithdrawalTextSource,
  fakeSeller,
} from '../distance-contract/distance-contract.spec.support.js';
import type { WithdrawalTextSource } from '../distance-contract/withdrawal-text.source.js';
import { PublicEstimateApprovalRateLimiter } from './public-estimate-approval.rate-limit.js';
import { PublicEstimateApprovalService } from './public-estimate-approval.service.js';
import { memberRow } from '../../permissions/member-row.spec.support.js';

const TOKEN = 'A'.repeat(43);
const NOW = new Date('2026-10-20T10:00:00.000Z');
const VALID_UNTIL = new Date('2026-10-28T08:00:00.000Z');
const REQUEST = {
  ip: '203.0.113.7',
  userAgent: 'Mozilla/5.0 (test)',
  acceptLanguage: 'de-AT,de;q=0.9',
};

function snapshotFixture(): WorkshopEstimateSnapshot {
  return {
    schema_version: 1,
    document: {
      kind: 'WORKSHOP_ESTIMATE',
      title: 'Kostenvoranschlag',
      estimate_number: 'KV-2026-0001',
      version: 1,
      issued_at: '2026-10-14T08:00:00.000Z',
      valid_from: '2026-10-14T08:00:00.000Z',
      valid_until: '2026-10-28T08:00:00.000Z',
      validity_days: 14,
      non_binding: true,
      free_of_charge: true,
      price_display: 'GROSS',
    },
    seller: { name: 'Werkstatt Muster GmbH', country_iso: 'AT' } as never,
    customer: {
      type: 'PRIVATE',
      first_name: 'Max',
      last_name: 'Mustermann',
      email: 'max.mustermann@example.at',
    } as never,
    vehicle: { make: 'VW', model: 'Golf', vin: null, plate: null, year: null },
    order: { order_number: 'WO-2026-0042', odometer: 120000 },
    lines: [],
    totals: {
      total_net: '0.00',
      total_tax: '0.00',
      total_gross: '0.00',
      tax_breakdown: [],
    },
    branding: {} as never,
    legal: {
      text_version: 'kv-legal-de-v1',
      text_sha256: 'legal-sha',
      paragraphs: ['Unverbindlich.'],
    },
  };
}

function tokenRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'token-1',
    tenant_id: 'tenant-1',
    workshop_estimate_version_id: 'version-1',
    expires_at: VALID_UNTIL,
    invalidated_at: null,
    consumed_at: null,
    ...overrides,
  };
}

function versionRow(overrides: Record<string, unknown> = {}) {
  return {
    status: 'SENT',
    total_gross: '192.00',
    estimate: {
      workshop_order_id: 'order-1',
      site_id: 'site-1',
      workshop_order: { status: 'INTAKE' },
      site: { legal_entity: { phone: ' +43 1 234567 ' } },
    },
    valid_until: VALID_UNTIL,
    snapshot: snapshotFixture(),
    snapshot_sha256: 'snapshot-sha',
    pdf_sha256: 'pdf-sha',
    legal_text_version: 'kv-legal-de-v1',
    legal_text_sha256: 'legal-sha',
    ...overrides,
  };
}

function build(texts: WithdrawalTextSource = { find: () => null }) {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'order-1' }]),
    workshopTask: { findMany: jest.fn().mockResolvedValue([]) },
    workshopOrder: {
      findFirstOrThrow: jest.fn().mockResolvedValue({ status: 'INTAKE' }),
    },
    workshopEstimateApprovalToken: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    workshopEstimateVersion: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    workshopEstimateApproval: {
      create: jest.fn().mockResolvedValue({ id: 'approval-1' }),
    },
  };
  const prisma = {
    $transaction: jest.fn(async (callback: (client: typeof tx) => unknown) =>
      callback(tx),
    ),
    workshopEstimateVersion: {
      findFirst: jest.fn().mockResolvedValue(versionRow()),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    workshopEstimateApproval: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
    workshopDistanceContract: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
  };
  const lookup = {
    findByTokenHash: jest.fn().mockResolvedValue(tokenRow()),
  };
  const tenantContext = { setPublicEstimateApprovalTenant: jest.fn() };
  const audit = {
    recordTenantMutation: jest.fn().mockResolvedValue(undefined),
  };
  const domainEventStore = {
    appendInTx: jest
      .fn()
      .mockResolvedValue({ eventId: 'event-1', sequence: BigInt(1) }),
  };
  const estimateDecidedConsumer = {
    processTenantBatch: jest.fn().mockResolvedValue(1),
  };
  const estimateDecidedConsumerWakeUps = {
    isEnabled: jest.fn().mockReturnValue(false),
    enqueueWakeUp: jest.fn(),
  };
  const requestContext = asFake<RequestContextService>({
    getTraceId: jest.fn().mockReturnValue('trace-approval-1'),
  });
  const mediaStorage = {
    generateSignedReadUrl: jest
      .fn()
      .mockResolvedValue('https://storage.example.test/signed/fl.jpg'),
  };
  const estimateRealtime = {
    emitVersion: jest.fn().mockResolvedValue(undefined),
  };
  const partialApprovals = {
    applyInTx: jest.fn().mockResolvedValue(undefined),
  };
  const confirmations = {
    queueInTx: jest
      .fn()
      .mockResolvedValue({ id: 'outbox-1', recipientEmail: 'max@example.at' }),
    wakeUp: jest.fn().mockResolvedValue(undefined),
  };
  const pdfs = { getPdf: jest.fn().mockResolvedValue({ filename: 'kv.pdf' }) };
  const service = new PublicEstimateApprovalService(
    lookup as never,
    tenantContext as never,
    prisma as never,
    new PublicEstimateApprovalRateLimiter(),
    audit as never,
    domainEventStore,
    requestContext,
    estimateDecidedConsumer as never,
    estimateDecidedConsumerWakeUps as never,
    mediaStorage as never,
    estimateRealtime as never,
    partialApprovals as never,
    confirmations as never,
    pdfs as never,
    new DistanceContractService(texts),
  );
  return {
    service,
    confirmations,
    pdfs,
    estimateRealtime,
    tx,
    prisma,
    lookup,
    tenantContext,
    audit,
    domainEventStore,
    requestContext,
    estimateDecidedConsumer,
    mediaStorage,
  };
}

function approval(overrides: Partial<PublicEstimateDecisionDto> = {}) {
  return {
    decision: PublicEstimateDecision.APPROVE,
    typed_full_name: '  Max Mustermann  ',
    legal_blocks_accepted: true,
    b2c_declaration_accepted: true,
    ...overrides,
  } as PublicEstimateDecisionDto;
}

async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('expected the call to fail');
    },
    (error: unknown) => error,
  );
}

describe('PublicEstimateApprovalService.read', () => {
  it('returns the projection and writes nothing for a decidable link', async () => {
    const { service, prisma, tenantContext, tx } = build();

    const view = await service.read(TOKEN, NOW);

    expect(view.document.estimate_number).toBe('KV-2026-0001');
    expect(tenantContext.setPublicEstimateApprovalTenant).toHaveBeenCalledWith(
      'tenant-1',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.workshopEstimateApproval.create).not.toHaveBeenCalled();
    expect(prisma.workshopEstimateVersion.updateMany).not.toHaveBeenCalled();
  });

  it('answers not found without a database read for a malformed token', async () => {
    const { service, lookup } = build();

    await expect(service.read('short', NOW)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(lookup.findByTokenHash).not.toHaveBeenCalled();
  });

  it('answers not found for an unknown token', async () => {
    const { service, lookup } = build();
    lookup.findByTokenHash.mockResolvedValue(null);

    await expect(service.read(TOKEN, NOW)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it.each([
    ['used', { consumed_at: NOW }],
    ['invalidated by a newer send', { invalidated_at: NOW }],
    [
      'expired by its validity',
      { expires_at: new Date('2026-10-19T00:00:00Z') },
    ],
  ])('answers gone for a %s link', async (_label, overrides) => {
    const { service, lookup } = build();
    lookup.findByTokenHash.mockResolvedValue(tokenRow(overrides));

    await expect(service.read(TOKEN, NOW)).rejects.toBeInstanceOf(
      GoneException,
    );
  });

  it.each([
    ['SUPERSEDED', 'ESTIMATE_APPROVAL_SUPERSEDED'],
    ['EXPIRED', 'ESTIMATE_APPROVAL_EXPIRED'],
  ])(
    'answers gone with its own code when the version is %s',
    async (status, code) => {
      const { service, prisma } = build();
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
        versionRow({ status }),
      );

      const error = await failureOf(service.read(TOKEN, NOW));

      expect(error).toBeInstanceOf(GoneException);
      expect((error as GoneException).getResponse()).toMatchObject({ code });
    },
  );

  it('tells a superseded version from an invalidated token', async () => {
    const { service, prisma, lookup } = build();
    lookup.findByTokenHash.mockResolvedValue(tokenRow({ invalidated_at: NOW }));
    prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
      versionRow({ status: 'SUPERSEDED' }),
    );

    const error = await failureOf(service.read(TOKEN, NOW));

    expect((error as GoneException).getResponse()).toMatchObject({
      code: 'ESTIMATE_APPROVAL_SUPERSEDED',
    });
  });

  it('answers with the expired code once the link outlives its validity', async () => {
    const { service, lookup } = build();
    lookup.findByTokenHash.mockResolvedValue(
      tokenRow({ expires_at: new Date('2026-10-19T00:00:00Z') }),
    );

    const error = await failureOf(service.read(TOKEN, NOW));

    expect((error as GoneException).getResponse()).toMatchObject({
      code: 'ESTIMATE_APPROVAL_EXPIRED',
    });
  });

  it.each([
    ['APPROVED', 'APPROVED'],
    ['DECLINED', 'DECLINED'],
  ])(
    'keeps a used link readable after the customer %s the estimate',
    async (status, decision) => {
      const { service, prisma, lookup } = build();
      const decidedAt = new Date('2026-10-20T09:12:00.000Z');
      lookup.findByTokenHash.mockResolvedValue(
        tokenRow({ consumed_at: decidedAt }),
      );
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
        versionRow({ status }),
      );
      prisma.workshopEstimateApproval.findFirst.mockResolvedValue({
        decision,
        decided_at: decidedAt,
      });

      const view = await service.read(TOKEN, NOW);

      expect(view.document.estimate_number).toBe('KV-2026-0001');
      expect(view.decision).toEqual({
        decision,
        decided_at: '2026-10-20T09:12:00.000Z',
      });
    },
  );

  it('rejects an invalidated token even when the version is decided', async () => {
    const { service, prisma, lookup } = build();
    lookup.findByTokenHash.mockResolvedValue(tokenRow({ invalidated_at: NOW }));
    prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
      versionRow({ status: 'APPROVED' }),
    );

    const error = await failureOf(service.read(TOKEN, NOW));

    expect(error).toBeInstanceOf(GoneException);
    expect(prisma.workshopEstimateApproval.findFirst).not.toHaveBeenCalled();
  });

  it('answers expired for a decided link once the token ended', async () => {
    const { service, prisma, lookup } = build();
    const later = new Date('2026-11-05T10:00:00.000Z');
    lookup.findByTokenHash.mockResolvedValue(tokenRow({ consumed_at: NOW }));
    prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
      versionRow({ status: 'APPROVED' }),
    );

    const error = await failureOf(service.read(TOKEN, later));

    expect(error).toBeInstanceOf(GoneException);
    expect((error as GoneException).getResponse()).toMatchObject({
      code: 'ESTIMATE_APPROVAL_EXPIRED',
    });
    expect(prisma.workshopEstimateApproval.findFirst).not.toHaveBeenCalled();
  });

  it('reads the decision evidence of this link only', async () => {
    const { service, prisma, lookup } = build();
    lookup.findByTokenHash.mockResolvedValue(tokenRow({ consumed_at: NOW }));
    prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
      versionRow({ status: 'APPROVED' }),
    );
    prisma.workshopEstimateApproval.findFirst.mockResolvedValue({
      decision: 'APPROVED',
      decided_at: NOW,
    });

    await service.read(TOKEN, NOW);

    expect(prisma.workshopEstimateApproval.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ approval_token_id: 'token-1' }),
      }),
    );
  });

  it('has no decision on a link that can still be decided', async () => {
    const { service, prisma } = build();

    const view = await service.read(TOKEN, NOW);

    expect(view.decision).toBeNull();
    expect(prisma.workshopEstimateApproval.findFirst).not.toHaveBeenCalled();
  });

  it('answers conflict when the version was decided without evidence of this link', async () => {
    const { service, prisma } = build();
    prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
      versionRow({ status: 'APPROVED' }),
    );

    await expect(service.read(TOKEN, NOW)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('answers conflict when the version is neither sent nor decided', async () => {
    const { service, prisma } = build();
    prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
      versionRow({ status: 'DRAFT' }),
    );

    await expect(service.read(TOKEN, NOW)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('marks a sent version past its validity as expired, and answers gone', async () => {
    const { service, prisma, lookup } = build();
    // The token expires with the version. A check of the token first would answer gone without marking the version.
    lookup.findByTokenHash.mockResolvedValue(
      tokenRow({ expires_at: new Date('2026-10-19T00:00:00Z') }),
    );
    prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
      versionRow({ valid_until: new Date('2026-10-19T00:00:00Z') }),
    );

    await expect(service.read(TOKEN, NOW)).rejects.toBeInstanceOf(
      GoneException,
    );
    expect(prisma.workshopEstimateVersion.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: 'version-1', status: 'SENT' },
      data: { status: 'EXPIRED' },
    });
  });

  it('rate limits repeated reads of one link with a 429', async () => {
    const { service } = build();
    for (let attempt = 0; attempt < 60; attempt += 1) {
      await service.read(TOKEN, NOW);
    }

    const error = await failureOf(service.read(TOKEN, NOW));

    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(429);
  });
});

describe('PublicEstimateApprovalService.decide', () => {
  it('approves: consumes the token, moves the version and writes the evidence in one transaction', async () => {
    const { service, tx } = build();

    const result = await service.decide(TOKEN, approval(), REQUEST, NOW);

    expect(result).toEqual({
      decision: 'APPROVED',
      decided_at: NOW.toISOString(),
      confirmation_email: 'max@example.at',
    });
    expect(tx.workshopEstimateApprovalToken.updateMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        id: 'token-1',
        consumed_at: null,
        invalidated_at: null,
        expires_at: { gt: NOW },
      },
      data: { consumed_at: NOW },
    });
    expect(tx.workshopEstimateVersion.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: 'version-1', status: 'SENT' },
      data: { status: 'APPROVED' },
    });
    expect(tx.workshopEstimateApproval.create).toHaveBeenCalledWith({
      data: {
        tenant_id: 'tenant-1',
        workshop_estimate_version_id: 'version-1',
        approval_token_id: 'token-1',
        channel: 'LINK',
        decision: 'APPROVED',
        decided_at: NOW,
        content_sha256: 'snapshot-sha',
        pdf_sha256: 'pdf-sha',
        legal_text_version: 'kv-legal-de-v1',
        legal_text_sha256: 'legal-sha',
        legal_language: null,
        legal_translation_version: null,
        legal_translation_sha256: null,
        recipient_email: 'max.mustermann@example.at',
        typed_full_name: 'Max Mustermann',
        legal_blocks_accepted: true,
        b2c_declaration_accepted: true,
        ip_address: '203.0.113.7',
        user_agent: 'Mozilla/5.0 (test)',
        accept_language: 'de-AT,de;q=0.9',
        amount_quoted_gross: '192.00',
        decline_reason: null,
        decline_comment: null,
      },
      select: { id: true },
    });
  });

  it('records German when the page had no translation to show (AUT-3884)', async () => {
    const { service, tx } = build();

    await service.decide(
      TOKEN,
      approval({ legal_language: 'en' }),
      REQUEST,
      NOW,
    );

    expect(tx.workshopEstimateApproval.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          legal_language: 'de',
          legal_translation_version: null,
          legal_translation_sha256: null,
        }),
      }),
    );
  });

  it('emits one ESTIMATE realtime event for the decided version after the commit (AUT-2530)', async () => {
    const { service, estimateRealtime } = build();

    await service.decide(TOKEN, approval(), REQUEST, NOW);

    expect(estimateRealtime.emitVersion).toHaveBeenCalledTimes(1);
    expect(estimateRealtime.emitVersion).toHaveBeenCalledWith(
      'tenant-1',
      'version-1',
    );
  });

  it('declines without the confirmations and records no typed name', async () => {
    const { service, tx } = build();

    await service.decide(
      TOKEN,
      approval({
        decision: PublicEstimateDecision.DECLINE,
        typed_full_name: undefined,
        legal_blocks_accepted: false,
        b2c_declaration_accepted: false,
      }),
      REQUEST,
      NOW,
    );

    expect(tx.workshopEstimateVersion.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: 'version-1', status: 'SENT' },
      data: { status: 'DECLINED' },
    });
    expect(tx.workshopEstimateApproval.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        decision: 'DECLINED',
        typed_full_name: null,
        legal_blocks_accepted: false,
        b2c_declaration_accepted: false,
      }),
      select: { id: true },
    });
  });

  it('writes an audit row as the system and runs the estimate-decided consumer after commit', async () => {
    const {
      service,
      audit,
      tx,
      domainEventStore,
      requestContext,
      estimateDecidedConsumer,
    } = build();

    await service.decide(TOKEN, approval(), REQUEST, NOW);

    expect(requestContext.getTraceId).toHaveBeenCalled();
    expect(domainEventStore.appendInTx).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        tenantId: 'tenant-1',
        siteId: 'site-1',
        entityId: 'order-1',
        traceId: 'trace-approval-1',
      }),
    );
    expect(audit.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'WorkshopEstimateApproval',
        entityId: 'approval-1',
        action: 'CREATE',
        actorType: 'SYSTEM',
      }),
      tx,
    );
    expect(estimateDecidedConsumer.processTenantBatch).toHaveBeenCalledWith(
      'tenant-1',
      NOW,
    );
  });

  it('still returns the committed decision when the post-commit consumer batch fails', async () => {
    const { service, estimateDecidedConsumer } = build();
    estimateDecidedConsumer.processTenantBatch.mockRejectedValue(
      new Error('consumer database error'),
    );

    const result = await service.decide(TOKEN, approval(), REQUEST, NOW);

    expect(result).toEqual({
      decision: 'APPROVED',
      decided_at: NOW.toISOString(),
      confirmation_email: 'max@example.at',
    });
  });

  it('allows a later consumer batch after an inline failure', async () => {
    const { service, estimateDecidedConsumer } = build();
    estimateDecidedConsumer.processTenantBatch
      .mockRejectedValueOnce(new Error('transient consumer error'))
      .mockResolvedValueOnce(1);

    await service.decide(TOKEN, approval(), REQUEST, NOW);
    await estimateDecidedConsumer.processTenantBatch('tenant-1', NOW);

    expect(estimateDecidedConsumer.processTenantBatch).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['no legal confirmation', { legal_blocks_accepted: false }],
    ['no B2C declaration', { b2c_declaration_accepted: false }],
    ['no typed name', { typed_full_name: ' ' }],
  ])(
    'refuses an approval with %s before reading anything',
    async (_label, overrides) => {
      const { service, lookup, prisma } = build();

      await expect(
        service.decide(TOKEN, approval(overrides), REQUEST, NOW),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(lookup.findByTokenHash).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('refuses a second decision on a link that already decided', async () => {
    const { service, prisma, lookup, tx } = build();
    lookup.findByTokenHash.mockResolvedValue(tokenRow({ consumed_at: NOW }));
    prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
      versionRow({ status: 'APPROVED' }),
    );

    await expect(
      service.decide(TOKEN, approval(), REQUEST, NOW),
    ).rejects.toBeInstanceOf(GoneException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.workshopEstimateApproval.create).not.toHaveBeenCalled();
  });

  it('answers gone and writes no evidence when the token was consumed in the meantime', async () => {
    const { service, tx } = build();
    tx.workshopEstimateApprovalToken.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.decide(TOKEN, approval(), REQUEST, NOW),
    ).rejects.toBeInstanceOf(GoneException);
    expect(tx.workshopEstimateVersion.updateMany).not.toHaveBeenCalled();
    expect(tx.workshopEstimateApproval.create).not.toHaveBeenCalled();
  });

  it('answers conflict and writes no evidence when the version is no longer SENT', async () => {
    const { service, tx } = build();
    tx.workshopEstimateVersion.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.decide(TOKEN, approval(), REQUEST, NOW),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.workshopEstimateApproval.create).not.toHaveBeenCalled();
  });

  it('refuses a version without its frozen hashes before any write', async () => {
    const { service, prisma, tx } = build();
    prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
      versionRow({ snapshot_sha256: null }),
    );

    await expect(
      service.decide(TOKEN, approval(), REQUEST, NOW),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.workshopEstimateApprovalToken.updateMany).not.toHaveBeenCalled();
  });

  it('truncates the request evidence to the column sizes', async () => {
    const { service, tx } = build();

    await service.decide(
      TOKEN,
      approval(),
      {
        ip: '198.51.100.1',
        userAgent: 'u'.repeat(900),
        acceptLanguage: 'l'.repeat(400),
      },
      NOW,
    );

    const data = tx.workshopEstimateApproval.create.mock.calls[0][0].data;
    expect(data.user_agent).toHaveLength(512);
    expect(data.accept_language).toHaveLength(200);
  });

  it('shares the decision budget per link and answers 429 past it', async () => {
    const { service } = build();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await service
        .decide(TOKEN, approval(), REQUEST, NOW)
        .catch(() => undefined);
    }

    const error = await failureOf(
      service.decide(TOKEN, approval(), REQUEST, NOW),
    );

    expect((error as HttpException).getStatus()).toBe(429);
  });

  describe('readTyrePhotoUrl', () => {
    function snapshotWithPhoto(): WorkshopEstimateSnapshot {
      return {
        ...snapshotFixture(),
        tyre_report: {
          measured_at: '2026-10-14T07:30:00.000Z',
          country: 'AT',
          weight_class: 'UP_TO_3500_KG',
          weight_class_source: 'DEFAULT',
          source: 'CAPTURE',
          worst_status: 'GOOD',
          wheels: [
            {
              position: 'FL',
              tread_inner_mm: 6,
              tread_middle_mm: 6,
              tread_outer_mm: 6,
              brand: 'Example',
              model: 'Road',
              size: '205/55 R16',
              dot: '1220',
              season: 'SUMMER',
              construction: 'RADIAL',
              winter_marking: 'NONE',
              evaluation: {} as never,
              photo: {
                storage_bucket: 'workshop-media',
                storage_key: 'tenants/t1/orders/o1/check-in/c1/fl.jpg',
                mime_type: 'image/jpeg',
              },
            },
            {
              position: 'FR',
              tread_inner_mm: 6,
              tread_middle_mm: 6,
              tread_outer_mm: 6,
              brand: 'Example',
              model: 'Road',
              size: '205/55 R16',
              dot: '1220',
              season: 'SUMMER',
              construction: 'RADIAL',
              winter_marking: 'NONE',
              evaluation: {} as never,
              photo: null,
            },
          ],
        },
      };
    }

    it('returns a short-lived signed URL for a valid token and wheel photo', async () => {
      const { service, prisma, mediaStorage } = build();
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
        versionRow({ snapshot: snapshotWithPhoto() }),
      );

      const url = await service.readTyrePhotoUrl(TOKEN, 'FL', NOW);

      expect(url).toBe('https://storage.example.test/signed/fl.jpg');
      expect(mediaStorage.generateSignedReadUrl).toHaveBeenCalledWith(
        'workshop-media',
        'tenants/t1/orders/o1/check-in/c1/fl.jpg',
        'image/jpeg',
        300,
      );
    });

    it('rejects malformed, expired, and non-SENT tokens without generating a signed URL', async () => {
      const { service, lookup, prisma, mediaStorage } = build();

      await expect(
        service.readTyrePhotoUrl('bad-token', 'FL', NOW),
      ).rejects.toBeInstanceOf(NotFoundException);

      lookup.findByTokenHash.mockResolvedValueOnce(
        tokenRow({ expires_at: new Date('2026-10-19T00:00:00.000Z') }),
      );
      await expect(
        service.readTyrePhotoUrl(TOKEN, 'FL', NOW),
      ).rejects.toBeInstanceOf(GoneException);

      prisma.workshopEstimateVersion.findFirst.mockResolvedValueOnce(
        versionRow({ status: 'SUPERSEDED', snapshot: snapshotWithPhoto() }),
      );
      await expect(
        service.readTyrePhotoUrl(TOKEN, 'FL', NOW),
      ).rejects.toBeInstanceOf(GoneException);

      expect(mediaStorage.generateSignedReadUrl).not.toHaveBeenCalled();
    });

    it('answers like read() for an unused token of a version decided through another link', async () => {
      const { service, prisma, mediaStorage } = build();
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
        versionRow({ status: 'APPROVED', snapshot: snapshotWithPhoto() }),
      );
      prisma.workshopEstimateApproval.findFirst.mockResolvedValue(null);

      await expect(service.read(TOKEN, NOW)).rejects.toBeInstanceOf(
        ConflictException,
      );
      await expect(
        service.readTyrePhotoUrl(TOKEN, 'FL', NOW),
      ).rejects.toBeInstanceOf(ConflictException);

      expect(mediaStorage.generateSignedReadUrl).not.toHaveBeenCalled();
    });

    it('still serves the photo on the link that decided', async () => {
      const { service, prisma, lookup } = build();
      lookup.findByTokenHash.mockResolvedValue(tokenRow({ consumed_at: NOW }));
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
        versionRow({ status: 'APPROVED', snapshot: snapshotWithPhoto() }),
      );
      prisma.workshopEstimateApproval.findFirst.mockResolvedValue({
        decision: 'APPROVED',
        decided_at: NOW,
      });

      await expect(service.readTyrePhotoUrl(TOKEN, 'FL', NOW)).resolves.toBe(
        'https://storage.example.test/signed/fl.jpg',
      );
    });

    it('rejects invalid wheel positions or wheels without a photo', async () => {
      const { service, prisma, mediaStorage } = build();
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
        versionRow({ snapshot: snapshotWithPhoto() }),
      );

      await expect(
        service.readTyrePhotoUrl(TOKEN, 'INVALID', NOW),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        service.readTyrePhotoUrl(TOKEN, 'FR', NOW),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(mediaStorage.generateSignedReadUrl).not.toHaveBeenCalled();
    });
  });
});

describe('PublicEstimateApprovalService on a closed order (AUT-3873)', () => {
  const closedVersion = (status: string, orderStatus: string) =>
    versionRow({
      status,
      estimate: {
        workshop_order_id: 'order-1',
        site_id: 'site-1',
        workshop_order: { status: orderStatus },
      },
    });

  it.each(['CANCELLED', 'INVOICED'])(
    'answers ESTIMATE_ORDER_CLOSED for an undecided version of a %s order',
    async (orderStatus) => {
      const { service, prisma, tx } = build();
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
        closedVersion('SENT', orderStatus),
      );

      const error = await failureOf(
        service.decide(TOKEN, approval(), REQUEST, NOW),
      );

      expect(error).toBeInstanceOf(GoneException);
      expect((error as GoneException).getResponse()).toMatchObject({
        code: 'ESTIMATE_ORDER_CLOSED',
      });
      expect(tx.workshopEstimateApproval.create).not.toHaveBeenCalled();
    },
  );

  it('refuses when the order closes between the link check and the transaction', async () => {
    const { service, tx } = build();
    tx.workshopOrder.findFirstOrThrow.mockResolvedValue({
      status: 'CANCELLED',
    });

    const error = await failureOf(
      service.decide(TOKEN, approval(), REQUEST, NOW),
    );

    expect((error as GoneException).getResponse()).toMatchObject({
      code: 'ESTIMATE_ORDER_CLOSED',
    });
    expect(tx.workshopEstimateApprovalToken.updateMany).not.toHaveBeenCalled();
    expect(tx.workshopEstimateVersion.updateMany).not.toHaveBeenCalled();
  });
});

describe('PublicEstimateApprovalService online order (AUT-3885)', () => {
  const orderFacts = (overrides: Record<string, unknown> = {}) => ({
    status: 'INTAKE',
    vehicle_handed_over_at: null,
    intake_channel: 'REMOTE_ONLY',
    check_in: null,
    ...overrides,
  });

  function withOrder(facts: ReturnType<typeof orderFacts>) {
    const built = build();
    const row = versionRow();
    built.prisma.workshopEstimateVersion.findFirst.mockResolvedValue({
      ...row,
      estimate: { ...row.estimate, workshop_order: facts },
    });
    built.tx.workshopOrder.findFirstOrThrow.mockResolvedValue(facts);
    return built;
  }

  it('WHEN a private customer was never in the shop THEN read offers no online order', async () => {
    const { service } = withOrder(orderFacts());

    const view = await service.read(TOKEN, NOW);

    expect(view.online_order_available).toBe(false);
  });

  it('WHEN a private customer was never in the shop THEN the API refuses the order with its own code', async () => {
    const { service, tx } = withOrder(orderFacts());

    const error = await failureOf(
      service.decide(TOKEN, approval(), REQUEST, NOW),
    );

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'ESTIMATE_ORDER_REMOTE_ONLY',
    });
    expect(tx.workshopEstimateApprovalToken.updateMany).not.toHaveBeenCalled();
    expect(tx.workshopEstimateApproval.create).not.toHaveBeenCalled();
  });

  it('WHEN a private customer was never in the shop THEN declining still works', async () => {
    const { service } = withOrder(orderFacts());

    await expect(
      service.decide(
        TOKEN,
        approval({ decision: PublicEstimateDecision.DECLINE }),
        REQUEST,
        NOW,
      ),
    ).resolves.toMatchObject({ decision: 'DECLINED' });
  });

  it('WHEN the car is checked in after the send THEN the same link orders', async () => {
    const { service } = withOrder(
      orderFacts({ check_in: { status: 'COMPLETED' } }),
    );

    expect((await service.read(TOKEN, NOW)).online_order_available).toBe(true);
    await expect(
      service.decide(TOKEN, approval(), REQUEST, NOW),
    ).resolves.toMatchObject({ decision: 'APPROVED' });
  });

  it.each(['xx', 'Mustermann', 'Max M'])(
    'WHEN the typed name is %p THEN the order is refused as incomplete',
    async (name) => {
      const { service, tx } = build();

      const error = await failureOf(
        service.decide(
          TOKEN,
          approval({ typed_full_name: name }),
          REQUEST,
          NOW,
        ),
      );

      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(tx.workshopEstimateApproval.create).not.toHaveBeenCalled();
    },
  );
});

describe('PublicEstimateApprovalService distance contract (AUT-4239)', () => {
  const previous = process.env.CUSTOMER_ESTIMATE_SEND_ENABLED;
  const order = {
    status: 'INTAKE',
    intake_channel: 'REMOTE_ONLY',
    customer: {
      id: 'customer-1',
      email: 'erika@example.at',
      contact_email_ok: true,
    },
  };

  beforeEach(() => {
    process.env.CUSTOMER_ESTIMATE_SEND_ENABLED = 'true';
  });

  afterAll(() => {
    if (previous === undefined) {
      delete process.env.CUSTOMER_ESTIMATE_SEND_ENABLED;
    } else {
      process.env.CUSTOMER_ESTIMATE_SEND_ENABLED = previous;
    }
  });

  function remote() {
    const built = build(new FakeWithdrawalTextSource());
    const snapshot = { ...snapshotFixture(), seller: fakeSeller() };
    const row = versionRow({ snapshot });
    built.prisma.workshopEstimateVersion.findFirst.mockResolvedValue({
      ...row,
      estimate: {
        ...row.estimate,
        workshop_order: order,
        site: { ...row.estimate.site, timezone: 'Europe/Vienna' },
      },
    });
    built.tx.workshopOrder.findFirstOrThrow.mockResolvedValue(order);
    const create = jest.fn().mockResolvedValue({ id: 'contract-1' });
    Object.assign(built.tx, { workshopDistanceContract: { create } });
    return { ...built, create };
  }

  it('WHEN a remote order can be informed THEN read offers it with the texts', async () => {
    const view = await remote().service.read(TOKEN, NOW);

    expect(view.online_order_available).toBe(true);
    expect(view.distance_contract?.text_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(view.distance_contract?.de.instruction[0]).toContain(
      'FAKE instruction paragraph',
    );
  });

  it('WHEN the order is placed THEN the evidence and the mail get the same terms', async () => {
    const { service, create, confirmations } = remote();
    const view = await service.read(TOKEN, NOW);

    await service.decide(
      TOKEN,
      approval({
        withdrawal_text_sha256: view.distance_contract!.text_sha256,
      }),
      REQUEST,
      NOW,
    );

    expect(create.mock.calls[0][0].data).toMatchObject({
      approval_id: 'approval-1',
      early_start_requested: false,
    });
    expect(confirmations.queueInTx.mock.calls[0][1]).toMatchObject({
      distanceContract: {
        earlyStartRequested: false,
        texts: { sha256: view.distance_contract!.text_sha256 },
      },
    });
  });

  it('WHEN the mail with the information cannot be written THEN the decision rolls back', async () => {
    const { service, confirmations, estimateRealtime } = remote();
    const view = await service.read(TOKEN, NOW);
    confirmations.queueInTx.mockResolvedValue(null);

    const error = await failureOf(
      service.decide(
        TOKEN,
        approval({
          withdrawal_text_sha256: view.distance_contract!.text_sha256,
        }),
        REQUEST,
        NOW,
      ),
    );

    // Thrown inside the transaction callback, so nothing of it commits.
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'ESTIMATE_ORDER_REMOTE_ONLY',
    });
    expect(estimateRealtime.emitVersion).not.toHaveBeenCalled();
    expect(confirmations.wakeUp).not.toHaveBeenCalled();
  });
});

describe('PublicEstimateApprovalService confirmation and PDF (AUT-3882)', () => {
  it('queues the confirmation in the decision transaction and wakes it after the commit', async () => {
    const { service, confirmations, tx } = build();

    await service.decide(TOKEN, approval(), REQUEST, NOW);

    expect(confirmations.queueInTx).toHaveBeenCalledWith(tx, {
      tenantId: 'tenant-1',
      versionId: 'version-1',
      approvalId: 'approval-1',
      channel: 'LINK',
      approvedAt: NOW,
    });
    expect(confirmations.wakeUp).toHaveBeenCalledWith('outbox-1', 'tenant-1');
  });

  it('names the address the confirmation goes to, and none without a mail', async () => {
    const sent = build();
    await expect(
      sent.service.decide(TOKEN, approval(), REQUEST, NOW),
    ).resolves.toMatchObject({ confirmation_email: 'max@example.at' });

    const skipped = build();
    skipped.confirmations.queueInTx.mockResolvedValue(null);
    await expect(
      skipped.service.decide(TOKEN, approval(), REQUEST, NOW),
    ).resolves.toMatchObject({ confirmation_email: null });
  });

  it('queues no confirmation for a decline', async () => {
    const { service, confirmations } = build();

    await service.decide(
      TOKEN,
      approval({ decision: PublicEstimateDecision.DECLINE }),
      REQUEST,
      NOW,
    );

    expect(confirmations.queueInTx).not.toHaveBeenCalled();
  });

  it('serves the PDF of a version that was approved through the link', async () => {
    const { service, pdfs, prisma, lookup } = build();
    lookup.findByTokenHash.mockResolvedValue(tokenRow({ consumed_at: NOW }));
    prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
      versionRow({ status: 'APPROVED' }),
    );
    prisma.workshopEstimateApproval.findFirst.mockResolvedValue({
      decision: 'APPROVED',
      decided_at: NOW,
    });

    await service.readPdf(TOKEN, NOW);

    expect(pdfs.getPdf).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', siteId: 'site-1' },
      'version-1',
    );
  });

  it('refuses the PDF while the estimate has no decision', async () => {
    const { service, pdfs } = build();

    await expect(service.readPdf(TOKEN, NOW)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(pdfs.getPdf).not.toHaveBeenCalled();
  });
});

describe('PublicEstimateApprovalService workshop contact (AUT-3887)', () => {
  it('adds the trimmed workshop phone to the estimate view', async () => {
    const { service } = build();

    await expect(service.read(TOKEN, NOW)).resolves.toMatchObject({
      workshop_phone: '+43 1 234567',
    });
  });

  it('gives no phone when the company has none', async () => {
    const { service, prisma } = build();
    prisma.workshopEstimateVersion.findFirst.mockResolvedValue({
      estimate: { site: { legal_entity: { phone: '  ' } } },
    });

    await expect(service.contact(TOKEN, NOW)).resolves.toEqual({ phone: null });
  });

  it('answers the phone for a used and expired link, scoped to the tenant of the token', async () => {
    const { service, lookup, prisma, tenantContext } = build();
    lookup.findByTokenHash.mockResolvedValue(
      tokenRow({ consumed_at: NOW, expires_at: new Date(0) }),
    );

    await expect(service.contact(TOKEN, NOW)).resolves.toEqual({
      phone: '+43 1 234567',
    });
    expect(tenantContext.setPublicEstimateApprovalTenant).toHaveBeenCalledWith(
      'tenant-1',
    );
    expect(prisma.workshopEstimateVersion.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1', id: 'version-1' },
      }),
    );
  });

  it('answers not found for an unknown link', async () => {
    const { service, lookup } = build();
    lookup.findByTokenHash.mockResolvedValue(null);

    await expect(service.contact(TOKEN, NOW)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('PublicEstimateApprovalService.ask (AUT-3887)', () => {
  function buildAsking(
    options: {
      asked?: number;
      sender?: string | null;
      advisor?: { onLeave?: boolean };
    } = {},
  ) {
    const { asked = 0, sender = 'member-1', advisor } = options;
    const advisorMember = memberRow('SALES', {
      id: 'member-advisor',
      user_id: 'user-advisor',
      is_active: true,
      user: { firstName: 'Eva', lastName: 'Berger', email: 'eva@example.at' },
    });
    const built = build();
    const staffTask = {
      count: jest.fn().mockResolvedValue(asked),
      create: jest.fn().mockResolvedValue({
        id: 'task-1',
        status: 'OPEN',
        kind: 'TASK',
        priority: 'NORMAL',
        due_on: new Date('2026-10-20T00:00:00.000Z'),
      }),
    };
    Object.assign(built.tx, {
      staffTask,
      tenantMember: {
        findFirst: jest.fn(async ({ where }) => {
          if (where.user_id === 'user-advisor') return advisorMember;
          return sender ? { id: sender } : null;
        }),
        findMany: jest.fn().mockResolvedValue([advisorMember]),
      },
      employee: {
        findFirst: jest.fn().mockResolvedValue({ user_id: 'user-advisor' }),
        findMany: jest.fn().mockResolvedValue([
          {
            user_id: 'user-advisor',
            is_active: true,
            leaveRequests: advisor?.onLeave ? [{ id: 'leave-1' }] : [],
          },
        ]),
      },
      siteMembership: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ user_id: 'user-advisor', site_id: 'site-1' }]),
      },
      tenant: {
        findFirst: jest.fn().mockResolvedValue({ default_locale: 'de' }),
        findUnique: jest.fn().mockResolvedValue({ default_locale: 'de' }),
      },
    });
    Object.assign(built.tx.workshopEstimateVersion, {
      findFirstOrThrow: jest.fn().mockResolvedValue({
        sent_by_user_id: 'user-1',
        estimate: {
          estimate_number: 'KV-2026-0001',
          site_id: 'site-1',
          site: { timezone: 'Europe/Vienna' },
          workshop_order_id: 'order-1',
          workshop_order: {
            customer_id: 'customer-1',
            service_advisor_id: advisor ? 'employee-advisor' : null,
          },
        },
      }),
    });
    return { ...built, staffTask };
  }

  it('files a task for the sender and leaves token and version untouched', async () => {
    const { service, staffTask, tx, audit, estimateRealtime } = buildAsking();

    await service.ask(TOKEN, '  Kann das bis Freitag warten?  ', NOW);

    expect(staffTask.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        workshop_order_id: 'order-1',
        workshop_estimate_version_id: 'version-1',
        customer_id: 'customer-1',
        text: 'Kundenfrage zu KV-2026-0001: Kann das bis Freitag warten?',
        due_on: new Date('2026-10-20T00:00:00.000Z'),
        assignee_member_id: 'member-1',
        unread_member_ids: ['member-1'],
      }),
    });
    expect(tx.workshopEstimateVersion.updateMany).not.toHaveBeenCalled();
    expect(tx.workshopEstimateApprovalToken.updateMany).not.toHaveBeenCalled();
    expect(audit.recordTenantMutation).toHaveBeenCalledTimes(1);
    expect(estimateRealtime.emitVersion).toHaveBeenCalledWith(
      'tenant-1',
      'version-1',
    );
  });

  it.each([
    ['there', {}, 'member-advisor'],
    ['on leave', { onLeave: true }, 'member-1'],
  ])(
    'AUT-4906: WHEN the service advisor of the order is %s THEN the right person gets the task',
    async (_when, advisor, memberId) => {
      const { service, staffTask } = buildAsking({ advisor });

      await service.ask(TOKEN, 'Frage', NOW);

      expect(staffTask.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          assignee_member_id: memberId,
          unread_member_ids: [memberId],
        }),
      });
    },
  );

  it('gives the task to the owners when the sender is gone', async () => {
    const { service, staffTask } = buildAsking({ sender: null });

    await service.ask(TOKEN, 'Frage', NOW);

    expect(staffTask.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ assignee_role: 'OWNER' }),
    });
  });

  it('refuses an empty question before any database read', async () => {
    const { service, lookup, staffTask } = buildAsking();

    const error = await failureOf(service.ask(TOKEN, '   ', NOW));

    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect(lookup.findByTokenHash).not.toHaveBeenCalled();
    expect(staffTask.create).not.toHaveBeenCalled();
  });

  it('answers gone on a link that already decided', async () => {
    const { service, lookup, staffTask } = buildAsking();
    lookup.findByTokenHash.mockResolvedValue(tokenRow({ consumed_at: NOW }));

    await expect(service.ask(TOKEN, 'Frage', NOW)).rejects.toBeInstanceOf(
      GoneException,
    );
    expect(staffTask.create).not.toHaveBeenCalled();
  });

  it('allows five questions per link in the window, then answers 429', async () => {
    const { service } = buildAsking();
    for (let i = 0; i < 5; i += 1) await service.ask(TOKEN, `Frage ${i}`, NOW);

    const error = await failureOf(service.ask(TOKEN, 'noch eine', NOW));

    expect((error as HttpException).getStatus()).toBe(429);
  });

  it('stops at the cap of questions per version with its own code', async () => {
    const { service, staffTask } = buildAsking({ asked: 20 });

    const error = await failureOf(service.ask(TOKEN, 'Frage', NOW));

    expect((error as HttpException).getResponse()).toMatchObject({
      code: 'ESTIMATE_QUESTION_LIMIT_REACHED',
    });
    expect(staffTask.create).not.toHaveBeenCalled();
  });
});

describe('PublicEstimateApprovalService decline reason (AUT-3887)', () => {
  const decline = {
    decision: PublicEstimateDecision.DECLINE,
    legal_blocks_accepted: false,
    b2c_declaration_accepted: false,
  } as PublicEstimateDecisionDto;

  it('stores the optional reason and trimmed comment with the evidence', async () => {
    const { service, tx } = build();

    await service.decide(
      TOKEN,
      {
        ...decline,
        decline_reason: 'TOO_EXPENSIVE',
        decline_comment: '  <b>zu viel</b>  ',
      },
      REQUEST,
      NOW,
    );

    expect(tx.workshopEstimateApproval.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          decline_reason: 'TOO_EXPENSIVE',
          decline_comment: '<b>zu viel</b>',
        }),
      }),
    );
  });

  it('declines without a reason', async () => {
    const { service, tx } = build();

    await service.decide(TOKEN, decline, REQUEST, NOW);

    expect(tx.workshopEstimateApproval.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          decline_reason: null,
          decline_comment: null,
        }),
      }),
    );
  });

  it('keeps no reason on an approval', async () => {
    const { service, tx } = build();

    await service.decide(
      TOKEN,
      approval({ decline_reason: 'LATER', decline_comment: 'x' }),
      REQUEST,
      NOW,
    );

    expect(tx.workshopEstimateApproval.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          decline_reason: null,
          decline_comment: null,
        }),
      }),
    );
  });
});

describe('PublicEstimateApprovalService decided link and distance contract (AUT-4239)', () => {
  function decided(decision: string, contract: { id: string } | null) {
    const built = build();
    built.lookup.findByTokenHash.mockResolvedValue(
      tokenRow({ consumed_at: NOW }),
    );
    built.prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
      versionRow({ status: decision }),
    );
    built.prisma.workshopEstimateApproval.findFirst.mockResolvedValue({
      decision,
      decided_at: NOW,
    });
    built.prisma.workshopDistanceContract.findFirst.mockResolvedValue(contract);
    return built;
  }

  it.each([
    ['APPROVED', { id: 'contract-1' }, true],
    ['APPROVED', null, false],
    ['DECLINED', { id: 'contract-1' }, false],
  ])(
    'WHEN the link is %s with contract %p THEN has_distance_contract is %p',
    async (decision, contract, expected) => {
      const { service } = decided(decision, contract);

      const view = await service.read(TOKEN, NOW);

      expect(view.has_distance_contract).toBe(expected);
    },
  );

  it('asks for the contract of this link only', async () => {
    const { service, prisma } = decided('APPROVED', null);

    await service.read(TOKEN, NOW);

    expect(prisma.workshopDistanceContract.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          approval: { approval_token_id: 'token-1' },
        },
      }),
    );
  });

  it('is false on a link that can still be decided', async () => {
    const { service } = build();

    expect((await service.read(TOKEN, NOW)).has_distance_contract).toBe(false);
  });
});
