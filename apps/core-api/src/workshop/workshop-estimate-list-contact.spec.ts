import { describe, expect, it, jest } from '@jest/globals';
import { attachEstimateListContact } from './workshop-estimate-list-contact.js';
import { NO_ESTIMATE_DEVIATION } from './workshop-estimate-list-deviation.js';
import type { WorkshopEstimateListBaseRow } from './dto/workshop-estimate-list-page.dto.js';

const baseRow = (
  versionId: string,
  customerId: string | null,
): WorkshopEstimateListBaseRow => ({
  version_id: versionId,
  estimate_number: 'KV-2026-0001',
  version: 1,
  status: 'SENT',
  order_id: 'order-1',
  order_number: 'WO-1',
  customer_id: customerId,
  customer_name: 'Anna Beispiel',
  vehicle_plate: 'W-1',
  created_at: '2026-09-30T10:00:00.000Z',
  sent_at: null,
  valid_until: null,
  decided_at: null,
  total_gross: null,
  ...NO_ESTIMATE_DEVIATION,
});

function setup(options: { consent: boolean }) {
  const customerFindMany = jest
    .fn<(args: object) => Promise<{ id: string; phone: string | null }[]>>()
    .mockResolvedValue([
      { id: 'c1', phone: ' +43 660 1 ' },
      { id: 'c2', phone: null },
    ]);
  const entryFindMany = jest
    .fn<(args: object) => Promise<object[]>>()
    .mockResolvedValue([
      {
        id: 'f1',
        workshop_estimate_version_id: 'v1',
        outcome: 'NO_ANSWER',
        status: 'IN_PROGRESS',
        note: 'Mailbox',
        follow_up_on: null,
        created_at: new Date('2026-12-09T10:00:00.000Z'),
        is_current: true,
        actor_member: {
          user: { firstName: 'Max', lastName: 'Muster', email: 'm@x.at' },
        },
      },
    ]);
  const loadConsent = jest
    .fn<(tenantId: string, ids: string[]) => Promise<Map<string, boolean>>>()
    .mockResolvedValue(new Map([['c1', options.consent]]));
  const db = {
    customer: { findMany: customerFindMany },
    followUpEntry: { findMany: entryFindMany },
  };
  return { db, customerFindMany, entryFindMany, loadConsent };
}

describe('attachEstimateListContact (AUT-1929)', () => {
  it('adds phone, call permission and the current follow-up entry per row, scoped by tenant', async () => {
    const { db, customerFindMany, entryFindMany, loadConsent } = setup({
      consent: true,
    });

    const rows = await attachEstimateListContact(
      db as never,
      { loadPhonePickerlConsentByCustomerIds: loadConsent },
      'tenant-1',
      [baseRow('v1', 'c1'), baseRow('v2', 'c2'), baseRow('v3', null)],
    );

    expect(rows[0]).toMatchObject({
      customer_phone: '+43 660 1',
      phone_consent_allowed: true,
      follow_up: {
        outcome: 'NO_ANSWER',
        status: 'IN_PROGRESS',
        note: 'Mailbox',
        actor_name: 'Max Muster',
      },
    });
    expect(rows[1]).toMatchObject({
      customer_phone: null,
      phone_consent_allowed: false,
      follow_up: null,
    });
    expect(rows[2]).toMatchObject({
      customer_phone: null,
      phone_consent_allowed: false,
    });
    expect(customerFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1', id: { in: ['c1', 'c2'] } },
      }),
    );
    expect(entryFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          is_current: true,
        }),
      }),
    );
  });

  it('keeps the call permission off without consent', async () => {
    const { db, loadConsent } = setup({ consent: false });

    const rows = await attachEstimateListContact(
      db as never,
      { loadPhonePickerlConsentByCustomerIds: loadConsent },
      'tenant-1',
      [baseRow('v1', 'c1')],
    );

    expect(rows[0].customer_phone).toBe('+43 660 1');
    expect(rows[0].phone_consent_allowed).toBe(false);
  });

  it('reads nothing for an empty page', async () => {
    const { db, customerFindMany, loadConsent } = setup({ consent: true });

    await expect(
      attachEstimateListContact(
        db as never,
        { loadPhonePickerlConsentByCustomerIds: loadConsent },
        'tenant-1',
        [],
      ),
    ).resolves.toEqual([]);
    expect(customerFindMany).not.toHaveBeenCalled();
  });
});
