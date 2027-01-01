import { describe, expect, it, jest } from '@jest/globals';
import { attachEstimateListContact } from './workshop-estimate-list-contact.js';
import { NO_ESTIMATE_DEVIATION } from './workshop-estimate-list-deviation.js';
import type { WorkshopEstimateListBaseRow } from './dto/workshop-estimate-list-page.dto.js';

const NOW = new Date('2026-12-14T10:00:00.000Z');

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
  created_at: '2026-12-10T10:00:00.000Z',
  sent_at: null,
  valid_until: null,
  decided_at: null,
  total_gross: null,
  ...NO_ESTIMATE_DEVIATION,
});

type State = 'GRANTED' | 'UNKNOWN' | 'BLOCKED';

function setup(options: { state: State; requested?: boolean }) {
  const customerFindMany = jest
    .fn<(args: object) => Promise<object[]>>()
    .mockResolvedValue([
      {
        id: 'c1',
        phone: ' +43 660 1 ',
        further_phones: [{ phone: '0316 555123', kind: 'WORK', note: null }],
      },
      { id: 'c2', phone: null, further_phones: [] },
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
    .fn<(tenantId: string, ids: string[]) => Promise<Map<string, State>>>()
    .mockResolvedValue(
      new Map<string, State>([
        ['c1', options.state],
        ['c2', 'UNKNOWN'],
      ]),
    );
  const versionFindMany = jest
    .fn<(args: object) => Promise<object[]>>()
    .mockResolvedValue(
      ['v1', 'v2', 'v3'].map((id) => ({
        id,
        estimate: { requested_by_customer: options.requested ?? true },
      })),
    );
  const questionFindMany = jest
    .fn<(args: object) => Promise<object[]>>()
    .mockResolvedValue([
      { workshop_estimate_version_id: 'v2', text: 'Kundenfrage: A' },
    ]);
  const db = {
    customer: { findMany: customerFindMany },
    followUpEntry: { findMany: entryFindMany },
    staffTask: { findMany: questionFindMany },
    workshopEstimateVersion: { findMany: versionFindMany },
  };
  return { db, customerFindMany, entryFindMany, questionFindMany, loadConsent };
}

describe('attachEstimateListContact (AUT-1929)', () => {
  it('adds phone, call permission and the current follow-up entry per row, scoped by tenant', async () => {
    const { db, customerFindMany, entryFindMany, loadConsent } = setup({
      state: 'GRANTED',
    });

    const rows = await attachEstimateListContact(
      db as never,
      { loadPhoneContactStateByCustomerIds: loadConsent },
      'tenant-1',
      'site-1',
      [baseRow('v1', 'c1'), baseRow('v2', 'c2'), baseRow('v3', null)],
      NOW,
    );

    expect(rows[0]).toMatchObject({
      customer_phone: '+43 660 1',
      further_phones: [{ phone: '0316 555123', kind: 'WORK', note: null }],
      phone_contact: 'GRANTED',
      phone_consent_allowed: true,
      follow_up: {
        outcome: 'NO_ANSWER',
        status: 'IN_PROGRESS',
        note: 'Mailbox',
        actor_name: 'Max Muster',
      },
    });
    // "Unknown" is allowed for the follow-up of a requested estimate (AUT-2539).
    expect(rows[1]).toMatchObject({
      customer_phone: null,
      phone_contact: 'UNKNOWN',
      phone_consent_allowed: true,
      follow_up_call_block_reason: null,
      follow_up: null,
    });
    expect(rows[2]).toMatchObject({
      customer_phone: null,
      phone_consent_allowed: false,
      follow_up_call_block_reason: 'CONTACT_BLOCKED',
    });
    expect(customerFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1', id: { in: ['c1', 'c2'] } },
        select: { id: true, phone: true, further_phones: true },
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

  it('adds the customer questions of each version, scoped by tenant (AUT-3887)', async () => {
    const { db, questionFindMany, loadConsent } = setup({ state: 'GRANTED' });

    const rows = await attachEstimateListContact(
      db as never,
      { loadPhoneContactStateByCustomerIds: loadConsent },
      'tenant-1',
      'site-1',
      [baseRow('v1', 'c1'), baseRow('v2', 'c2')],
      NOW,
    );

    expect(rows.map((row) => row.customer_questions)).toEqual([
      [],
      ['Kundenfrage: A'],
    ]);
    expect(questionFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          workshop_estimate_version_id: { in: ['v1', 'v2'] },
        },
      }),
    );
  });

  it('keeps the call permission off for a blocked customer', async () => {
    const { db, loadConsent } = setup({ state: 'BLOCKED' });

    const rows = await attachEstimateListContact(
      db as never,
      { loadPhoneContactStateByCustomerIds: loadConsent },
      'tenant-1',
      'site-1',
      [baseRow('v1', 'c1')],
      NOW,
    );

    expect(rows[0].customer_phone).toBe('+43 660 1');
    expect(rows[0].phone_contact).toBe('BLOCKED');
    expect(rows[0].phone_consent_allowed).toBe(false);
    expect(rows[0].follow_up_call_block_reason).toBe('CONTACT_BLOCKED');
  });

  it('blocks the call of an estimate the customer did not ask for, also for an unknown customer', async () => {
    const { db, loadConsent } = setup({ state: 'UNKNOWN', requested: false });

    const rows = await attachEstimateListContact(
      db as never,
      { loadPhoneContactStateByCustomerIds: loadConsent },
      'tenant-1',
      'site-1',
      [baseRow('v1', 'c1')],
      NOW,
    );

    expect(rows[0]).toMatchObject({
      requested_by_customer: false,
      // Not allowed for this purpose, but not blocked either: the list shows no "do not call" badge (AUT-2534).
      phone_contact: 'UNKNOWN',
      phone_consent_allowed: false,
      follow_up_call_block_reason: 'NOT_REQUESTED',
    });
  });

  it('blocks the call once the validity is over, and after 30 days without validity', async () => {
    const { db, loadConsent } = setup({ state: 'UNKNOWN' });

    const rows = await attachEstimateListContact(
      db as never,
      { loadPhoneContactStateByCustomerIds: loadConsent },
      'tenant-1',
      'site-1',
      [
        {
          ...baseRow('v1', 'c1'),
          valid_until: '2026-12-01T00:00:00.000Z',
        },
        {
          ...baseRow('v2', 'c1'),
          created_at: new Date(NOW.getTime() - 31 * 86_400_000).toISOString(),
        },
      ],
      NOW,
    );

    expect(rows.map((row) => row.follow_up_call_block_reason)).toEqual([
      'WINDOW_PASSED',
      'WINDOW_PASSED',
    ]);
  });

  it('reads nothing for an empty page', async () => {
    const { db, customerFindMany, loadConsent } = setup({ state: 'GRANTED' });

    await expect(
      attachEstimateListContact(
        db as never,
        { loadPhoneContactStateByCustomerIds: loadConsent },
        'tenant-1',
        'site-1',
        [],
      ),
    ).resolves.toEqual([]);
    expect(customerFindMany).not.toHaveBeenCalled();
  });
});
