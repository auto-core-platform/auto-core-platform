import { describe, expect, it, vi } from 'vitest';
import {
  assertOrderFieldsNotStale,
  expectedFieldsWhere,
} from './workshop-order-field-conflict.helpers.js';

const scope = { id: 'wo-1', tenantId: 'tenant-1', siteId: 'site-1' };

function client(...found: unknown[]) {
  const findFirst = vi.fn();
  for (const row of found) findFirst.mockResolvedValueOnce(row);
  return { workshopOrder: { findFirst } } as never;
}

describe('expectedFieldsWhere', () => {
  it('adds nothing when the client sent no known value', () => {
    expect(expectedFieldsWhere({ notes: 'x' })).toEqual({});
  });

  it('compares the workshop note like the other texts (AUT-3207)', () => {
    expect(expectedFieldsWhere({ expectedWorkshopNote: 'alt' })).toEqual({
      AND: [{ workshop_note: 'alt' }],
    });
    expect(expectedFieldsWhere({ expectedWorkshopNote: '' })).toEqual({
      AND: [{ OR: [{ workshop_note: null }, { workshop_note: '' }] }],
    });
  });

  it('compares the service adviser and refuses a closed order only when the person changes (AUT-4906)', () => {
    expect(
      expectedFieldsWhere({
        serviceAdvisorId: 'emp-2',
        expectedServiceAdvisorId: null,
      }),
    ).toEqual({
      AND: [
        { service_advisor_id: null },
        { status: { notIn: ['INVOICED', 'CANCELLED'] } },
      ],
    });
  });

  it('matches NULL and empty text alike and compares only the sent fields', () => {
    expect(
      expectedFieldsWhere({
        expectedNotes: '',
        expectedReportedIssue: 'Bremsen',
        expectedPriority: null,
        expectedPickupPromisedAt: '2031-03-04T15:00:00.000Z',
      }),
    ).toEqual({
      AND: [
        { reported_issue: 'Bremsen' },
        { OR: [{ notes: null }, { notes: '' }] },
        { priority: null },
        { pickup_promised_at: new Date('2031-03-04T15:00:00.000Z') },
      ],
    });
  });
});

describe('assertOrderFieldsNotStale', () => {
  const dto = { expectedNotes: 'old' };

  it('throws 409 with its own code when the order no longer holds the known value', async () => {
    await expect(
      assertOrderFieldsNotStale(client({ id: 'wo-1' }, null), scope, dto),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'WORKSHOP_ORDER_FIELD_STALE' },
    });
  });

  it.each([
    ['the order is gone', [null]],
    ['the known value still matches', [{ id: 'wo-1' }, { id: 'wo-1' }]],
  ])('returns when %s', async (_name, found) => {
    await expect(
      assertOrderFieldsNotStale(client(...found), scope, dto),
    ).resolves.toBeUndefined();
  });

  it('reads nothing without a known value', async () => {
    await expect(
      assertOrderFieldsNotStale({} as never, scope, {}),
    ).resolves.toBeUndefined();
  });
});
