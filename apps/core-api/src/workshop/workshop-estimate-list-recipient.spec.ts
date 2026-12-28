import { describe, expect, it } from '@jest/globals';
import type { Prisma } from '@prisma/client';
import { attachEstimateListContact } from './workshop-estimate-list-contact.js';
import { NO_ESTIMATE_DEVIATION } from './workshop-estimate-list-deviation.js';
import { buildWorkshopEstimateCursorWhere } from './workshop-estimate-list-cursor.js';
import { toEstimateListRowDto } from './workshop-estimate-list-page.mapper.js';
import {
  mapEstimateVersionListRow,
  type SelectedEstimateVersionListRow,
} from './workshop-estimate-version-site-list.read.query.js';

const person = (id: string, first: string, last: string) => ({
  id,
  company_name: null,
  first_name: first,
  last_name: last,
});

const row = (approverKind: 'CUSTOMER' | 'PAYER' | 'CONTACT') =>
  ({
    id: 'v1',
    version: 1,
    status: 'SENT',
    createdAt: new Date(),
    sent_at: new Date(),
    valid_until: null,
    total_net: null,
    total_gross: null,
    overruns: [],
    approvals: [],
    estimate: {
      estimate_number: 'KV-1',
      workshop_order_id: 'o1',
      site_id: 's1',
      workshop_order: {
        customer_id: 'driver',
        order_number: 'WA-1',
        customer: person('driver', 'Dora', 'Fahrerin'),
        approver_kind: approverKind,
        bill_to_customer: {
          ...person('leasing', '', ''),
          company_name: 'Muster Leasing GmbH',
        },
        approver_customer: person('contact', 'Kurt', 'Kontakt'),
        vehicle: { plate: 'G-1' },
      },
    },
  }) as unknown as SelectedEstimateVersionListRow;

describe('estimates list row by approver (AUT-4588)', () => {
  it.each([
    ['CUSTOMER', 'driver', 'Dora Fahrerin'],
    ['PAYER', 'leasing', 'Muster Leasing GmbH'],
    ['CONTACT', 'contact', 'Kurt Kontakt'],
  ] as const)(
    'names whoever got the estimate for %s',
    (kind, customerId, name) => {
      const dto = toEstimateListRowDto(
        mapEstimateVersionListRow(row(kind), new Date()),
        NO_ESTIMATE_DEVIATION,
      );

      expect(dto).toMatchObject({
        customer_id: customerId,
        customer_name: name,
      });
    },
  );

  const leasingCompany = [
    {
      customer: { is: expect.anything() },
    },
    {
      approver_kind: 'PAYER',
      bill_to_customer: { is: expect.anything() },
    },
    {
      approver_kind: 'CONTACT',
      approver_customer: { is: expect.anything() },
    },
  ];

  it('filters by whoever got the estimate and by the driver', () => {
    const where = buildWorkshopEstimateCursorWhere(
      { tenantId: 'tenant-1', siteId: 's1' },
      { customerId: 'leasing' },
      'Europe/Vienna',
    );

    const match = { id: 'leasing', tenant_id: 'tenant-1' };
    expect(JSON.stringify(where)).toContain(
      JSON.stringify({
        OR: [
          { customer: { is: match } },
          { approver_kind: 'PAYER', bill_to_customer: { is: match } },
          { approver_kind: 'CONTACT', approver_customer: { is: match } },
        ],
      }),
    );
  });

  it('searches the name of whoever got the estimate and of the driver', () => {
    const where = buildWorkshopEstimateCursorWhere(
      { tenantId: 'tenant-1', siteId: 's1' },
      { search: 'Muster Leasing' },
      'Europe/Vienna',
    );

    const [, search] = where.AND as Prisma.WorkshopEstimateVersionWhereInput[];
    expect(search.OR).toContainEqual({
      estimate: { workshop_order: { OR: leasingCompany } },
    });
  });

  it('shows the phone and call block of the leasing company', async () => {
    const [mapped] = await attachEstimateListContact(
      {
        customer: {
          findMany: async () => [{ id: 'leasing', phone: '+43 316 1' }],
        },
        followUpEntry: { findMany: async () => [] },
        staffTask: { findMany: async () => [] },
        workshopEstimateVersion: { findMany: async () => [] },
      } as never,
      {
        loadPhoneContactStateByCustomerIds: async () =>
          new Map([['leasing', 'BLOCKED' as const]]),
      },
      'tenant-1',
      'site-1',
      [
        toEstimateListRowDto(
          mapEstimateVersionListRow(row('PAYER'), new Date()),
          NO_ESTIMATE_DEVIATION,
        ),
      ],
      new Date(),
    );

    expect(mapped).toMatchObject({
      customer_phone: '+43 316 1',
      phone_contact: 'BLOCKED',
      phone_consent_allowed: false,
    });
  });
});
