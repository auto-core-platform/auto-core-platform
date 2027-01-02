import { describe, expect, it, vi } from 'vitest';
import { TransactionType } from '@prisma/client';
import { loadSiteCutoverDays } from './site-cutover-day.js';

const NOW = new Date('2027-06-15T10:00:00.000Z');
const SITE = { id: 'site-1', timezone: 'Europe/Vienna' };

type Booked = {
  openings?: string[];
  firstBooking?: string;
  firstIssue?: string;
};

function setup({ openings = [], firstBooking, firstIssue }: Booked) {
  const first = (instant?: string) =>
    instant
      ? [{ site_id: SITE.id, _min: { createdAt: new Date(instant) } }]
      : [];
  const groupBy = vi.fn(
    ({ where }: { where: { type?: TransactionType | object } }) => {
      if (where.type === TransactionType.INITIAL_BALANCE) {
        return Promise.resolve(
          openings.map((day) => ({
            site_id: SITE.id,
            reference_id: `migration-opening:${day}`,
          })),
        );
      }
      return Promise.resolve(first(where.type ? firstIssue : firstBooking));
    },
  );
  const load = async (timezone = SITE.timezone) =>
    (
      await loadSiteCutoverDays(
        { inventoryTransaction: { groupBy } } as never,
        'tenant-1',
        [{ ...SITE, timezone }],
        NOW,
      )
    ).get(SITE.id);
  return { groupBy, load };
}

describe('loadSiteCutoverDays (AUT-4904)', () => {
  it('takes the latest opening before the first issue', async () => {
    const { groupBy, load } = setup({
      openings: ['2027-01-01', '2027-01-05'],
      firstBooking: '2027-01-01T08:00:00.000Z',
      firstIssue: '2027-01-10T08:00:00.000Z',
    });
    await expect(load()).resolves.toBe('2027-01-05');
    for (const [query] of groupBy.mock.calls) {
      expect(query.where).toMatchObject({
        tenant_id: 'tenant-1',
        site_id: { in: [SITE.id] },
      });
    }
  });

  it('is not moved by a second opening after the first issue', async () => {
    const { load } = setup({
      openings: ['2027-01-01', '2027-03-01'],
      firstBooking: '2027-01-01T08:00:00.000Z',
      firstIssue: '2027-01-10T08:00:00.000Z',
    });
    await expect(load()).resolves.toBe('2027-01-10');
  });

  it('is today when the opening is dated in the future', async () => {
    const { load } = setup({
      openings: ['2027-07-01'],
      firstBooking: '2027-06-14T08:00:00.000Z',
    });
    await expect(load()).resolves.toBe('2027-06-15');
  });

  it('is the site-local day of the first booking without an opening', async () => {
    const { load } = setup({ firstBooking: '2027-01-01T23:30:00.000Z' });
    await expect(load()).resolves.toBe('2027-01-02');
    await expect(load('UTC')).resolves.toBe('2027-01-01');
  });

  it('is missing for a site without any booking', async () => {
    await expect(setup({}).load()).resolves.toBeUndefined();
  });
});
