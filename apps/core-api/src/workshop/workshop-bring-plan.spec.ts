import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { planBringTime } from './workshop-bring-plan.js';

// Vienna is UTC+1 in January; 2027-01-11 is a Monday.
const at = (time: string) => new Date(`2027-01-11T${time}:00.000Z`);
const WORK = at('13:00'); // 14:00 local

function fakeTx(options: { limit?: number; taken?: Date[] } = {}) {
  return {
    site: {
      findFirst: vi.fn().mockResolvedValue({
        timezone: 'Europe/Vienna',
        bring_time_default: '07:30',
        bring_limit_per_quarter: options.limit ?? null,
        openingHours: [
          {
            weekday: 1,
            is_closed: false,
            open_time: '07:30',
            close_time: '17:00',
          },
        ],
      }),
    },
    workshopHoliday: { findMany: vi.fn().mockResolvedValue([]) },
    workshopOrder: {
      // The lock query asks one quarter hour, the proposal the whole day.
      findMany: vi.fn().mockResolvedValue(
        (options.taken ?? []).map((start) => ({
          bring_at: null,
          scheduled_start_at: start,
        })),
      ),
    },
    $executeRaw: vi.fn().mockResolvedValue(0),
  };
}

function plan(
  overrides: Partial<Parameters<typeof planBringTime>[0]> = {},
  tx = fakeTx(),
) {
  return planBringTime({
    tx: tx as unknown as Prisma.TransactionClient,
    tenantId: 'tenant',
    siteId: 'site',
    purpose: 'CUSTOMER_REPAIR',
    start: WORK,
    existing: null,
    request: {},
    now: at('05:00'),
    ...overrides,
  });
}

const booked = {
  scheduled_start_at: WORK,
  bring_at: at('06:30'),
  bring_at_manual: false,
  customer_waits: false,
  key_drop: false,
};

describe('planBringTime (AUT-4622)', () => {
  it('asks the customer for the start of the work when the default has passed', async () => {
    await expect(plan({ now: at('09:00') })).resolves.toMatchObject({
      bring_at: null,
    });
  });

  it('keeps a key drop booked without a typed time', async () => {
    await expect(plan({ request: { keyDrop: true } })).resolves.toMatchObject({
      bring_at: at('06:30'),
      key_drop: true,
    });
  });

  it('keeps the told time when only the key drop is ticked later', async () => {
    await expect(
      plan({
        existing: { ...booked, bring_at: null },
        request: { keyDrop: true },
        now: at('09:00'),
      }),
    ).resolves.toMatchObject({ bring_at: null, key_drop: true });
  });

  it('books the next visit without the bring time of the last one', async () => {
    const taken = { ...booked, scheduled_start_at: null, key_drop: true };
    await expect(
      plan({ existing: { ...taken, bring_at_manual: true } }),
    ).resolves.toMatchObject({ bring_at: at('06:30'), key_drop: false });
  });

  it('never proposes a quarter hour that has passed', async () => {
    // Work 11:00 local, now 10:50: its own quarter hour is full, the earlier ones are over.
    const start = at('10:00');
    const tx = fakeTx({ limit: 1, taken: [start] });
    const refused = plan({ start, now: at('09:50') }, tx);
    await expect(refused).rejects.toMatchObject({
      response: { code: 'WORKSHOP_BRING_SLOT_FULL', nextBringAt: undefined },
    });
  });

  it('offers a waiting customer no other quarter hour', async () => {
    const refused = plan(
      { request: { customerWaits: true } },
      fakeTx({ limit: 1, taken: [WORK] }),
    );
    await expect(refused).rejects.toMatchObject({
      response: { code: 'WORKSHOP_BRING_SLOT_FULL', nextBringAt: undefined },
    });
  });

  it.each([
    ['a time typed before', '2027-01-11T07:00:00.000Z', true],
    ['no own time', null, false],
  ])('undo puts back %s without asking', async (_label, previous, manual) => {
    const tx = fakeTx({ limit: 1, taken: [at('07:00'), WORK] });
    await expect(
      plan(
        {
          existing: booked,
          request: {
            restoreBringAt: previous,
            restoreBringManual: manual,
            customerWaits: false,
            keyDrop: false,
          },
        },
        tx,
      ),
    ).resolves.toEqual({
      bring_at: previous === null ? null : new Date(previous),
      bring_at_manual: manual,
      customer_waits: false,
      key_drop: false,
    });
  });
});
