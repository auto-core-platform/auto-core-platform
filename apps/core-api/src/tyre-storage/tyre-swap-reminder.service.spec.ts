import { ForbiddenException } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { TyreStorageClock } from './tyre-storage.clock.js';
import { TyreSwapReminderService } from './tyre-swap-reminder.service.js';

const TENANT = 'tenant-1';
const SITE = 'site-1';
const NOW = new Date('2026-12-11T09:00:00.000Z');
const SET_OK = '11111111-1111-4111-8111-111111111111';
const SET_NO_MAIL = '22222222-2222-4222-8222-222222222222';
const SET_NO_CONSENT = '33333333-3333-4333-8333-333333333333';
const SET_OTHER_SITE = '44444444-4444-4444-8444-444444444444';

const SOFT_OPT_IN_EVENT = {
  purpose: 'SERVICE_REMINDER',
  channel: 'EMAIL',
  status: 'SOFT_OPT_IN',
  sequence: 1,
  basis: null,
  text_version: null,
  text_snapshot: null,
  evidence: {
    obtained_with_sale: true,
    own_similar_products: true,
    refusal_opportunity_at_collection: true,
    no_prior_refusal: true,
    own_similar_message_assessment: true,
  },
};

function customer(id: string, email: string | null) {
  return {
    id,
    type: 'PRIVATE',
    email,
    first_name: 'Anna',
    last_name: 'Muster',
    company_name: null,
    salutation: 'MS',
    title: null,
    title_suffix: null,
    letter_salutation: null,
    preferred_language: null,
  };
}

function setRow(
  id: string,
  customerId: string,
  email: string | null,
  extra: { blockLevel?: string; vehicleId?: string } = {},
) {
  return {
    id,
    label: `Winter ${id.slice(0, 2)}`,
    customer: {
      ...customer(customerId, email),
      block_level: extra.blockLevel ?? 'NONE',
    },
    vehicle_id: extra.vehicleId ?? null,
    vehicle: { plate: 'W-1A' },
  };
}

function buildService(
  options: {
    role?: string;
    booking?: boolean;
    sets?: unknown[];
    orders?: unknown[];
    reminded?: unknown[];
    created?: boolean;
  } = {},
) {
  const tx = {
    legalEntity: {
      findFirst: jest
        .fn<() => Promise<unknown>>()
        .mockResolvedValue({ id: 'le-1' }),
    },
    customer: {
      findFirst: jest.fn<() => Promise<unknown>>().mockResolvedValue({
        contact_email_ok: true,
        legacy_restricted_at: null,
        custom_fields: null,
      }),
    },
    customerCommunicationState: {
      findFirst: jest.fn<() => Promise<unknown>>().mockResolvedValue(null),
    },
    customerConsent: {
      findMany: jest
        .fn<(args: { where: { customer_id: string } }) => Promise<unknown[]>>()
        .mockImplementation(async ({ where }) =>
          where.customer_id === 'c-no-consent' ? [] : [SOFT_OPT_IN_EVENT],
        ),
    },
    tyreSet: {
      updateMany: jest
        .fn<(args: object) => Promise<unknown>>()
        .mockResolvedValue({ count: 1 }),
    },
  };
  const prisma = {
    $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
    tyreSet: {
      findMany: jest
        .fn<
          (args: {
            where: { swap_reminded_at?: unknown };
          }) => Promise<unknown[]>
        >()
        .mockImplementation(async ({ where }) =>
          where.swap_reminded_at
            ? (options.reminded ?? [])
            : (options.sets ?? [
                setRow(SET_OK, 'c-ok', 'anna@example.test'),
                setRow(SET_NO_MAIL, 'c-no-mail', null),
                setRow(SET_NO_CONSENT, 'c-no-consent', 'bob@example.test'),
              ]),
        ),
    },
    workshopOrder: {
      findMany: jest
        .fn<(args: object) => Promise<unknown[]>>()
        .mockResolvedValue(options.orders ?? []),
    },
    site: {
      findFirst: jest.fn<() => Promise<unknown>>().mockResolvedValue({
        legal_entity: { id: 'le-1', name: 'Autohaus Test' },
      }),
    },
    tenant: {
      findFirst: jest.fn<() => Promise<unknown>>().mockResolvedValue({
        online_booking_enabled: options.booking ?? true,
        default_locale: 'de',
      }),
    },
    workshopOnlineBookingSettings: {
      findFirst: jest
        .fn<() => Promise<unknown>>()
        .mockResolvedValue({ public_slug: 'shop-ab12' }),
    },
    workshopAppointmentType: {
      findFirst: jest
        .fn<() => Promise<unknown>>()
        .mockResolvedValue({ id: 'type-tyre' }),
    },
  };
  const outbox = {
    enqueueInTx: jest
      .fn<
        (
          t: unknown,
          input: { recipientKey: string },
          now?: Date,
        ) => Promise<unknown>
      >()
      .mockImplementation(async (_t, input) =>
        input.recipientKey === 'customer:c-no-consent'
          ? { blocked: true, reason: 'MARKETING_PERMISSION_MISSING' }
          : {
              blocked: false,
              id: `outbox-${input.recipientKey}`,
              created: options.created ?? true,
            },
      ),
  };
  const wakeUps = {
    enqueueWakeUp: jest
      .fn<(args: object) => Promise<void>>()
      .mockResolvedValue(),
  };
  const clock = new TyreStorageClock();
  clock.setOverride(NOW);
  const tenantContext = {
    getTenantId: jest.fn<() => Promise<string>>().mockResolvedValue(TENANT),
    getAuthenticatedUser: jest.fn(() => ({ role: options.role ?? 'SALES' })),
  };
  const siteContext = {
    getSiteId: jest.fn<() => Promise<string>>().mockResolvedValue(SITE),
  };
  const service = new TyreSwapReminderService(
    prisma as never,
    tenantContext as never,
    siteContext as never,
    outbox as never,
    wakeUps as never,
    clock,
  );
  return { service, prisma, tx, outbox, wakeUps };
}

describe('TyreSwapReminderService (AUT-2100)', () => {
  const previousKey = process.env.SECRET_ENCRYPTION_KEY;
  const previousFrontend = process.env.FRONTEND_URL;
  beforeAll(() => {
    process.env.FRONTEND_URL = 'https://app.example.test';
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  });
  afterAll(() => {
    if (previousFrontend === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = previousFrontend;
    if (previousKey === undefined) delete process.env.SECRET_ENCRYPTION_KEY;
    else process.env.SECRET_ENCRYPTION_KEY = previousKey;
  });

  it('previews who is sendable, who is skipped and why, with the first message', async () => {
    const { service, outbox } = buildService();

    const result = await service.preview({
      tyreSetIds: [SET_OK, SET_NO_MAIL, SET_NO_CONSENT, SET_OTHER_SITE],
    });

    expect(result.sendableIds).toEqual([SET_OK]);
    expect(result.skipped).toEqual([
      { tyreSetId: SET_NO_MAIL, reason: 'NO_EMAIL' },
      { tyreSetId: SET_NO_CONSENT, reason: 'NO_CONSENT' },
      { tyreSetId: SET_OTHER_SITE, reason: 'NOT_AVAILABLE' },
    ]);
    expect(result.sample?.text).toContain(
      'https://app.example.test/book/shop-ab12?type=type-tyre',
    );
    expect(outbox.enqueueInTx).not.toHaveBeenCalled();
  });

  it('enqueues one consent-checked marketing mail per sendable set and stamps the set', async () => {
    const { service, outbox, tx, wakeUps } = buildService();

    const result = await service.send({
      tyreSetIds: [SET_OK, SET_NO_MAIL, SET_NO_CONSENT],
    });

    expect(result.sentIds).toEqual([SET_OK]);
    expect(result.skipped).toEqual(
      expect.arrayContaining([
        { tyreSetId: SET_NO_MAIL, reason: 'NO_EMAIL' },
        { tyreSetId: SET_NO_CONSENT, reason: 'NO_CONSENT' },
      ]),
    );
    expect(outbox.enqueueInTx).toHaveBeenCalledTimes(2);
    expect(outbox.enqueueInTx).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        tenantId: TENANT,
        eventType: 'TYRE_SWAP_REMINDER',
        occurrenceId: 'c-ok:2026-12-11',
        recipientKey: 'customer:c-ok',
        sourceEntityType: 'TyreSet',
        sourceEntityId: SET_OK,
        consentPurpose: 'SERVICE_REMINDER',
        marketingUnsubscribe: expect.objectContaining({ customerId: 'c-ok' }),
      }),
      NOW,
    );
    expect(tx.tyreSet.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.tyreSet.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [SET_OK] }, tenant_id: TENANT },
      data: { swap_reminded_at: NOW },
    });
    expect(wakeUps.enqueueWakeUp).toHaveBeenCalledWith({
      outboxId: 'outbox-customer:c-ok',
      tenantId: TENANT,
    });
  });

  it('scopes the set lookup to the tenant, the active site and stored sets', async () => {
    const { service, prisma } = buildService();

    await service.preview({ tyreSetIds: [SET_OK] });

    expect(prisma.tyreSet.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: TENANT,
          site_id: SITE,
          status: 'IN_STORAGE',
          id: { in: [SET_OK] },
        },
      }),
    );
  });

  it('offers a phone appointment when online booking is off', async () => {
    const { service } = buildService({ booking: false });

    const result = await service.preview({ tyreSetIds: [SET_OK] });

    expect(result.sample?.text).not.toContain('/book/');
  });

  it.each(['TECH', 'ACCOUNTING'])(
    'refuses %s with 403 on preview and send',
    async (role) => {
      const { service, outbox } = buildService({ role });

      await expect(service.preview({ tyreSetIds: [SET_OK] })).rejects.toThrow(
        ForbiddenException,
      );
      await expect(service.send({ tyreSetIds: [SET_OK] })).rejects.toThrow(
        ForbiddenException,
      );
      expect(outbox.enqueueInTx).not.toHaveBeenCalled();
    },
  );

  it('sends one mail per customer listing all of their sets', async () => {
    const { service, outbox, tx } = buildService({
      sets: [
        setRow(SET_OK, 'c-ok', 'anna@example.test'),
        setRow(SET_NO_MAIL, 'c-ok', 'anna@example.test'),
      ],
    });

    const result = await service.send({ tyreSetIds: [SET_OK, SET_NO_MAIL] });

    expect(result).toMatchObject({
      sentIds: [SET_OK, SET_NO_MAIL],
      sentCount: 1,
      skipped: [],
    });
    expect(outbox.enqueueInTx).toHaveBeenCalledTimes(1);
    expect(outbox.enqueueInTx).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        email: expect.objectContaining({
          subject: 'Erinnerung: Reifenwechsel für 2 Reifensätze',
          text: expect.stringContaining(
            '- Winter 11 (Kennzeichen W-1A)\n- Winter 22 (Kennzeichen W-1A)',
          ),
        }),
      }),
      NOW,
    );
    expect(tx.tyreSet.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [SET_OK, SET_NO_MAIL] }, tenant_id: TENANT },
      data: { swap_reminded_at: NOW },
    });
  });

  it('skips booked, fully blocked and recently reminded customers with reason and date', async () => {
    const appointment = new Date('2026-12-14T08:00:00.000Z');
    const reminded = new Date('2026-12-09T08:00:00.000Z');
    const { service, prisma, outbox } = buildService({
      sets: [
        setRow(SET_OK, 'c-booked', 'a@example.test', { vehicleId: 'v-1' }),
        setRow(SET_NO_MAIL, 'c-blocked', 'b@example.test', {
          blockLevel: 'ALL',
        }),
        setRow(SET_NO_CONSENT, 'c-reminded', 'c@example.test'),
      ],
      orders: [
        {
          id: 'o-1',
          order_number: 'WO-1',
          vehicle_id: 'v-1',
          scheduled_start_at: appointment,
        },
      ],
      reminded: [{ customer_id: 'c-reminded', swap_reminded_at: reminded }],
    });

    const result = await service.send({
      tyreSetIds: [SET_OK, SET_NO_MAIL, SET_NO_CONSENT],
    });

    expect(result).toEqual({
      sentIds: [],
      sentCount: 0,
      skipped: [
        {
          tyreSetId: SET_OK,
          reason: 'HAS_APPOINTMENT',
          date: appointment.toISOString(),
        },
        { tyreSetId: SET_NO_MAIL, reason: 'CUSTOMER_BLOCKED' },
        {
          tyreSetId: SET_NO_CONSENT,
          reason: 'RECENTLY_REMINDED',
          date: reminded.toISOString(),
        },
      ],
    });
    expect(outbox.enqueueInTx).not.toHaveBeenCalled();
    expect(prisma.tyreSet.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: TENANT,
          swap_reminded_at: { gte: new Date('2026-11-27T09:00:00.000Z') },
        }),
      }),
    );
    expect(prisma.workshopOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: TENANT, site_id: SITE }),
      }),
    );
  });

  it('does not count or stamp a mail the outbox had already written', async () => {
    const { service, tx, wakeUps } = buildService({ created: false });

    const result = await service.send({ tyreSetIds: [SET_OK] });

    expect(result.sentIds).toEqual([]);
    expect(result.sentCount).toBe(0);
    expect(result.skipped).toContainEqual({
      tyreSetId: SET_OK,
      reason: 'RECENTLY_REMINDED',
      date: NOW.toISOString(),
    });
    expect(tx.tyreSet.updateMany).not.toHaveBeenCalled();
    expect(wakeUps.enqueueWakeUp).not.toHaveBeenCalled();
  });
});
