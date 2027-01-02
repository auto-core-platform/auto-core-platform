import { ConflictException } from '@nestjs/common';
import {
  FakeWithdrawalTextSource,
  fakeSeller,
} from './distance-contract.spec.support.js';
import { DistanceContractService } from './distance-contract.service.js';
import { earliestWorkStart } from './earliest-work-start.js';

const service = new DistanceContractService(new FakeWithdrawalTextSource());

const snapshot = {
  customer: { type: 'PRIVATE' },
  seller: fakeSeller(),
} as never;

const remote = {
  status: 'INTAKE',
  intake_channel: 'REMOTE_ONLY',
  customer: {
    id: 'customer-1',
    email: 'erika@example.at',
    contact_email_ok: true,
  },
};

function tx(order: unknown = remote) {
  return {
    workshopOrder: { findFirstOrThrow: jest.fn().mockResolvedValue(order) },
    workshopDistanceContract: { create: jest.fn().mockResolvedValue({}) },
  };
}

function shownSha(): string {
  const online = service.mode(snapshot, remote as never);
  if (online.mode !== 'DISTANCE') {
    throw new Error('expected a distance contract');
  }
  return online.texts.sha256;
}

function assertOrderable(
  client: ReturnType<typeof tx>,
  input: { textSha256?: string; earlyStartRequested?: boolean },
  from = service,
) {
  return from.assertOrderableInTx(client as never, {
    tenantId: 'tenant-1',
    orderId: 'order-1',
    snapshot,
    textSha256: input.textSha256,
    earlyStartRequested: input.earlyStartRequested,
  });
}

describe('DistanceContractService (AUT-4239)', () => {
  const previous = process.env.CUSTOMER_ESTIMATE_SEND_ENABLED;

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

  it('reads the order of the tenant and returns the terms shown', async () => {
    const client = tx();

    const terms = await assertOrderable(client, { textSha256: shownSha() });

    expect(terms?.earlyStartRequested).toBe(false);
    expect(terms?.texts.version).toBe('fake-v1');
    expect(client.workshopOrder.findFirstOrThrow).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'order-1', tenant_id: 'tenant-1' },
      }),
    );
  });

  it('records the early start only when it was ticked', async () => {
    const terms = await assertOrderable(tx(), {
      textSha256: shownSha(),
      earlyStartRequested: true,
    });

    expect(terms?.earlyStartRequested).toBe(true);
  });

  it.each([undefined, 'a'.repeat(64)])(
    'refuses the order with text checksum %s',
    async (textSha256) => {
      await expect(assertOrderable(tx(), { textSha256 })).rejects.toMatchObject(
        {
          response: { code: 'ESTIMATE_WITHDRAWAL_TEXT_CHANGED' },
        },
      );
    },
  );

  it('asks for nothing when the car arrived meanwhile', async () => {
    const client = tx({ ...remote, status: 'IN_PROGRESS' });

    await expect(assertOrderable(client, {})).resolves.toBeNull();
  });

  it('keeps a remote order blocked without texts', async () => {
    const blocked = new DistanceContractService({ find: () => null });

    await expect(
      assertOrderable(tx(), { textSha256: shownSha() }, blocked),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(assertOrderable(tx(), {}, blocked)).rejects.toMatchObject({
      response: { code: 'ESTIMATE_ORDER_REMOTE_ONLY' },
    });
  });

  it('writes the texts, their checksum, the checkbox and the end of the period as evidence', async () => {
    const client = tx();
    const terms = await assertOrderable(client, { textSha256: shownSha() });
    const concludedAt = new Date('2027-01-04T10:00:00.000Z');

    await service.recordInTx(client as never, {
      ...terms!,
      tenantId: 'tenant-1',
      approvalId: 'approval-1',
      orderId: 'order-1',
      countryIso: 'AT',
      shownLanguage: 'en',
      timeZone: 'Europe/Vienna',
      concludedAt,
    });

    const { data } = client.workshopDistanceContract.create.mock.calls[0][0];
    expect(data).toMatchObject({
      tenant_id: 'tenant-1',
      approval_id: 'approval-1',
      workshop_order_id: 'order-1',
      concluding_customer_id: 'customer-1',
      country_iso: 'AT',
      text_version: 'fake-v1',
      text_sha256: terms!.texts.sha256,
      shown_language: 'en',
      early_start_requested: false,
      concluded_at: concludedAt,
      withdrawal_ends_at: new Date('2027-01-18T23:00:00.000Z'),
    });
    expect(data.texts).toEqual({
      version: 'fake-v1',
      de: terms!.texts.de,
      en: terms!.texts.en,
    });
  });
});

describe('earliestWorkStart (AUT-4239)', () => {
  const now = new Date('2027-01-05T08:00:00.000Z');
  const input = {
    tenantId: 'tenant-1',
    siteId: 'site-1',
    orderId: 'order-1',
    now,
  };

  it('asks only for a running contract without early start and withdrawal, latest end first', async () => {
    const findFirst = jest.fn().mockResolvedValue({
      withdrawal_ends_at: new Date('2027-01-18T23:00:00.000Z'),
    });

    await expect(
      earliestWorkStart(
        { workshopDistanceContract: { findFirst } } as never,
        input,
      ),
    ).resolves.toEqual(new Date('2027-01-18T23:00:00.000Z'));
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        workshop_order_id: 'order-1',
        workshop_order: { site_id: 'site-1' },
        approval: { revoked_at: null },
        early_start_requested: false,
        withdrawn_at: null,
        withdrawal_ends_at: { gt: now },
      },
      orderBy: { withdrawal_ends_at: 'desc' },
      select: { withdrawal_ends_at: true },
    });
  });

  it('holds nothing back without such a contract', async () => {
    await expect(
      earliestWorkStart(
        {
          workshopDistanceContract: {
            findFirst: jest.fn().mockResolvedValue(null),
          },
        } as never,
        input,
      ),
    ).resolves.toBeNull();
  });
});
