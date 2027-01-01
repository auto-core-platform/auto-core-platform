import { describe, expect, it, jest } from '@jest/globals';
import { VehicleNoticeType } from '@prisma/client';
import type { PhoneContactState } from '../customer-consent/phone-call-permission.js';
import { VehicleNoticeContactService } from './vehicle-notice-contact.service.js';

const tenantId = 'tenant-1';

const customer = {
  id: 'cust-1',
  type: 'PRIVATE',
  company_name: null,
  first_name: 'Erika',
  last_name: 'Muster',
  phone: ' +43 660 1234567 ',
  further_phones: [{ phone: '0316 555123', kind: 'WORK', note: null }],
  email: 'erika@example.test',
};

function row(type: VehicleNoticeType, customerId: string | null = 'cust-1') {
  return { type, vehicle: { customer_id: customerId } };
}

const hint = {
  block_level: 'ALL',
  block_reason: 'Zahlungsausfall',
  do_not_contact: true,
};

function build(state?: PhoneContactState, customers: object[] = [customer]) {
  const findMany = jest
    .fn<(args: object) => Promise<object[]>>()
    .mockResolvedValue(customers);
  const loadStates = jest
    .fn<
      (
        tenant: string,
        ids: string[],
        siteId: string | null,
      ) => Promise<Map<string, PhoneContactState>>
    >()
    .mockResolvedValue(new Map(state ? [['cust-1', state]] : []));
  const service = new VehicleNoticeContactService(
    { customer: { findMany } } as never,
    { getTenantId: () => Promise.resolve(tenantId) } as never,
    { loadPhoneContactStateByCustomerIds: loadStates } as never,
    {
      loadHints: (_tenant: string, rows: unknown[]) =>
        Promise.resolve(rows.map(() => hint)),
    } as never,
  );
  return { service, findMany, loadStates };
}

describe('VehicleNoticeContactService', () => {
  it('adds name, phone and e-mail, scoped to the tenant', async () => {
    const { service, findMany, loadStates } = build('GRANTED');

    const [result] = await service.withContact(
      [row(VehicleNoticeType.RECALL)],
      'site-1',
    );

    expect(result.customer).toEqual({
      id: 'cust-1',
      name: 'Erika Muster',
      phone: '+43 660 1234567',
      further_phones: [{ phone: '0316 555123', kind: 'WORK', note: null }],
      email: 'erika@example.test',
      phone_consent_allowed: true,
    });
    expect(findMany.mock.calls[0][0]).toMatchObject({
      where: { tenant_id: tenantId, id: { in: ['cust-1'] } },
      select: { phone: true, further_phones: true },
    });
    expect(loadStates).toHaveBeenCalledWith(tenantId, ['cust-1'], 'site-1');
  });

  it.each<[VehicleNoticeType, PhoneContactState | undefined, boolean]>([
    [VehicleNoticeType.RECALL, undefined, true],
    [VehicleNoticeType.RECALL, 'BLOCKED', true],
    [VehicleNoticeType.CAMPAIGN, 'GRANTED', true],
    [VehicleNoticeType.CAMPAIGN, 'UNKNOWN', false],
    [VehicleNoticeType.CAMPAIGN, 'BLOCKED', false],
  ])(
    '%s with phone state %s: call allowed %s',
    async (type, state, allowed) => {
      const { service } = build(state);

      const [result] = await service.withContact([row(type)], 'site-1');

      expect(result.customer?.phone_consent_allowed).toBe(allowed);
    },
  );

  it.each<[VehicleNoticeType, boolean]>([
    [VehicleNoticeType.RECALL, false],
    [VehicleNoticeType.CAMPAIGN, true],
  ])(
    '%s of a blocked customer: contact banned %s, block still shown',
    async (type, banned) => {
      const { service } = build('BLOCKED');

      const [result] = await service.withContact([row(type)], 'site-1');

      expect(result.customer_hint).toEqual({
        ...hint,
        do_not_contact: banned,
      });
    },
  );

  it('keeps rows without a customer and asks the database for nothing', async () => {
    const { service, findMany } = build();

    const [result] = await service.withContact(
      [row(VehicleNoticeType.RECALL, null)],
      'site-1',
    );

    expect(result.customer).toBeNull();
    expect(findMany).not.toHaveBeenCalled();
  });

  it('gives no contact for a customer of another tenant', async () => {
    const { service } = build(undefined, []);

    const [result] = await service.withContact(
      [row(VehicleNoticeType.RECALL)],
      'site-1',
    );

    expect(result.customer).toBeNull();
  });
});
