import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  buildConsentServiceMocks,
  CONSENT_TEST_IDS,
} from './customer-consent-service.spec.support.js';

const { customerId, controllerId } = CONSENT_TEST_IDS;
const AT = new Date('2026-01-01T10:00:00.000Z');

function consentRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'c-1',
    channel: 'EMAIL',
    purpose: 'NEWSLETTER',
    status: 'GRANTED',
    basis: 'CONSENT',
    sequence: 1,
    recorded_at: AT,
    occurred_at: AT,
    source: 'PROFILE',
    revoked_at: null,
    text_version: null,
    text_snapshot: null,
    signature_request_id: null,
    contact_point_id: null,
    ...overrides,
  };
}

describe('CustomerConsentService contact point rule (AUT-2816)', () => {
  const previousKey = process.env.SECRET_ENCRYPTION_KEY;
  beforeAll(() => {
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
  });
  afterAll(() => {
    if (previousKey === undefined) delete process.env.SECRET_ENCRYPTION_KEY;
    else process.env.SECRET_ENCRYPTION_KEY = previousKey;
  });

  /** Real `resolveContactPoint` runs; only the Prisma tables behind it are faked. */
  function buildRecordService(customerEmail: string | null) {
    const create = vi.fn().mockResolvedValue(consentRow());
    const contactPointCreate = vi.fn().mockResolvedValue({ id: 'cp-1' });
    const tx = {
      $queryRaw: vi
        .fn()
        .mockResolvedValue([
          { id: 's-1', revision: 4, processing_status: 'ACTIVE' },
        ]),
      customerConsent: {
        findFirst: vi.fn().mockResolvedValue(null),
        create,
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      legalEntity: {
        findFirst: vi.fn().mockResolvedValue({ country_iso: 'AT' }),
      },
      customerPrivacyNoticeReceipt: {
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      customerContactPoint: {
        findFirst: vi.fn().mockResolvedValue(null),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        create: contactPointCreate,
      },
      customerCommunicationState: { update: vi.fn().mockResolvedValue({}) },
    };
    const mocks = buildConsentServiceMocks({
      customer: { id: customerId, email: customerEmail, phone: null },
      transaction: vi.fn((fn: (t: unknown) => unknown) => fn(tx)),
    });
    return { ...mocks, create };
  }

  const event = (channel: string, status: string, contactAddress?: string) =>
    ({
      controller_legal_entity_id: controllerId,
      expected_revision: 4,
      idempotency_key: `idem-${channel}-${status}`,
      channel,
      purpose: 'NEWSLETTER',
      status,
      basis: status === 'GRANTED' ? 'CONSENT' : undefined,
      source: 'PROFILE',
      contact_address: contactAddress,
      text_version: 'mkt-v1',
      text_snapshot: 'Newsletter ok',
    }) as never;

  it.each([
    ['EMAIL', 'GRANTED'],
    ['SMS', 'GRANTED'],
  ])(
    'rejects %s %s without any address and writes nothing',
    async (channel, status) => {
      const { service, create } = buildRecordService(null);

      const error = await service
        .recordCommunicationEvent(customerId, event(channel, status))
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'CONSENT_CONTACT_POINT_REQUIRED',
      });
      expect(create).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['POST', 'GRANTED', undefined],
    ['EMAIL', 'REVOKED', undefined],
    ['EMAIL', 'GRANTED', 'maria@example.com'],
  ])('records %s %s with address %s', async (channel, status, address) => {
    const { service, create } = buildRecordService(null);

    await service.recordCommunicationEvent(
      customerId,
      event(channel, status, address),
    );

    expect(create).toHaveBeenCalledTimes(1);
  });

  it('uses the email stored on the customer when no address is sent', async () => {
    const { service, create } = buildRecordService('stored@example.com');
    await service.recordCommunicationEvent(
      customerId,
      event('EMAIL', 'GRANTED'),
    );
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ contact_point_id: 'cp-1' }),
      }),
    );
  });

  describe('history', () => {
    it('reports has_contact_point per row', async () => {
      const findMany = vi
        .fn()
        .mockResolvedValue([
          consentRow({ id: 'with', contact_point_id: 'cp-1' }),
          consentRow({ id: 'without', contact_point_id: null }),
        ]);
      const { service } = buildConsentServiceMocks({
        transaction: vi.fn(),
        customerConsent: { findMany, count: vi.fn().mockResolvedValue(2) },
      });

      const result = await service.listCommunicationHistory(
        customerId,
        controllerId,
      );

      expect(result.data.map((r) => [r.id, r.has_contact_point])).toEqual([
        ['with', true],
        ['without', false],
      ]);
    });
  });
});
