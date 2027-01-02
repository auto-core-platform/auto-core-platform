import { describe, expect, it, vi } from 'vitest';
import { AgentProposalStatus, CustomerType, type Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  loadSubjectContexts,
  readSubjectRefs,
} from './agent-proposal-subject-context.js';

const TENANT = 'tenant-1';
const SITES = ['site-1'];

const customer = {
  id: 'cu-1',
  type: CustomerType.PRIVATE,
  company_name: null,
  first_name: 'Stefan',
  last_name: 'Pichler',
  email: 'old@example.test',
  phone: '+43 660 1234567',
  address_street: 'Ring 1',
  address_zip: '1010',
  address_city: 'Wien',
  address_country: 'AT',
};

function buildPrisma() {
  return {
    customer: { findMany: vi.fn().mockResolvedValue([customer]) },
    vehicle: {
      findMany: vi
        .fn()
        .mockResolvedValue([
          { id: 've-1', plate: 'W 123 AB', make: 'Audi', model: 'A4' },
        ]),
    },
    workshopOrder: {
      findMany: vi
        .fn()
        .mockResolvedValue([{ id: 'wo-1', order_number: ' WO-2026-0001 ' }]),
    },
    invoice: {
      findMany: vi.fn().mockResolvedValue([
        { id: 'in-1', invoice_number: null, draft_number: 'RE-D-7' },
      ]),
    },
    bay: {
      findMany: vi.fn().mockResolvedValue([{ id: 'ba-1', name: 'Bühne 2' }]),
    },
  };
}

const proposal = (
  id: string,
  action_type: string,
  payload_json: Record<string, unknown>,
  status: AgentProposalStatus = AgentProposalStatus.PENDING,
) => ({
  id,
  action_type,
  status,
  payload_json: payload_json as Prisma.JsonObject,
});

describe('readSubjectRefs', () => {
  it('flattens changed customer fields including the address', () => {
    const refs = readSubjectRefs('customer.update', {
      customer_id: 'cu-1',
      changes: { phone: '+43 1', address: { city: 'Graz' } },
    });
    expect(refs.changedCustomerFields).toEqual(['phone', 'address.city']);
  });

  it('reads the holder from vehicle fields', () => {
    const refs = readSubjectRefs('vehicle.create', {
      fields: { owner_customer_id: 'cu-9' },
    });
    expect(refs.holderId).toBe('cu-9');
  });
});

describe('loadSubjectContexts', () => {
  it('resolves names, current values and scopes every lookup to the tenant', async () => {
    const prisma = buildPrisma();
    const contexts = await loadSubjectContexts(
      prisma as unknown as PrismaService,
      TENANT,
      SITES,
      [
        proposal('p-1', 'customer.update', {
          customer_id: 'cu-1',
          changes: { phone: '+43 660 1112233' },
        }),
        proposal('p-2', 'workshop.booking_package', {
          customer_id: 'cu-1',
          vehicle_id: 've-1',
          bay_id: 'ba-1',
        }),
        proposal('p-3', 'invoice.create_draft_from_workshop_order', {
          workshop_order_id: 'wo-1',
        }),
        proposal('p-4', 'vehicle.create', {
          fields: { owner_customer_id: 'cu-1' },
        }),
        proposal('p-5', 'credit_note.create', { invoice_id: 'in-1' }),
      ],
    );

    expect(contexts.get('p-1')?.customer).toEqual({
      id: 'cu-1',
      label: 'Stefan Pichler',
    });
    expect(contexts.get('p-1')?.customer_current).toEqual({
      phone: '+43 660 1234567',
    });
    expect(contexts.get('p-2')).toMatchObject({
      vehicle: { id: 've-1', label: 'Audi A4 · W 123 AB' },
      bay_name: 'Bühne 2',
    });
    expect(contexts.get('p-3')?.order).toEqual({
      id: 'wo-1',
      label: 'WO-2026-0001',
    });
    expect(contexts.get('p-4')?.holder?.label).toBe('Stefan Pichler');
    expect(contexts.get('p-5')?.invoice?.label).toBe('RE-D-7');
    expect(prisma.workshopOrder.findMany.mock.calls[0][0].where.site_id).toEqual(
      { in: SITES },
    );
    for (const model of [
      prisma.customer,
      prisma.vehicle,
      prisma.workshopOrder,
      prisma.invoice,
      prisma.bay,
    ]) {
      expect(model.findMany).toHaveBeenCalledTimes(1);
      expect(model.findMany.mock.calls[0][0].where.tenant_id).toBe(TENANT);
    }
  });

  it('skips proposals without readable subjects and queries nothing', async () => {
    const prisma = buildPrisma();
    const contexts = await loadSubjectContexts(
      prisma as unknown as PrismaService,
      TENANT,
      SITES,
      [proposal('p-1', 'tax_rate.update', { rate: 20 })],
    );
    expect(contexts.size).toBe(0);
    expect(prisma.customer.findMany).not.toHaveBeenCalled();
  });

  it.each([
    AgentProposalStatus.APPROVED,
    AgentProposalStatus.EXECUTED,
    AgentProposalStatus.REJECTED,
    AgentProposalStatus.EXPIRED,
  ])('AUT-2790: %s customer.update gets the name but no current values', async (status) => {
    const prisma = buildPrisma();
    const contexts = await loadSubjectContexts(
      prisma as unknown as PrismaService,
      TENANT,
      SITES,
      [
        proposal(
          'p-1',
          'customer.update',
          { customer_id: 'cu-1', changes: { phone: '+43 660 1112233' } },
          status,
        ),
      ],
    );
    expect(contexts.get('p-1')?.customer?.label).toBe('Stefan Pichler');
    expect(contexts.get('p-1')?.customer_current).toBeNull();
  });

  it('does not look up orders without authorized sites', async () => {
    const prisma = buildPrisma();
    await loadSubjectContexts(prisma as unknown as PrismaService, TENANT, [], [
      proposal('p-1', 'invoice.create_draft_from_workshop_order', {
        workshop_order_id: 'wo-1',
      }),
    ]);
    expect(prisma.workshopOrder.findMany).not.toHaveBeenCalled();
  });

  it('leaves out ids that are not found in the tenant', async () => {
    const prisma = buildPrisma();
    prisma.customer.findMany.mockResolvedValue([]);
    const contexts = await loadSubjectContexts(
      prisma as unknown as PrismaService,
      TENANT,
      SITES,
      [proposal('p-1', 'customer.update', { customer_id: 'foreign' })],
    );
    expect(contexts.has('p-1')).toBe(false);
  });
});

describe('loadSubjectContexts for invoice.finalize', () => {
  const finalize = proposal('p-f', 'invoice.finalize', {
    workshop_order_id: 'wo-1',
  });
  const draft = (id: string, number: string) => ({
    id,
    draft_number: number,
    workshop_order_id: 'wo-1',
  });
  const load = async (drafts: ReturnType<typeof draft>[]) => {
    const prisma = buildPrisma();
    prisma.invoice.findMany.mockResolvedValue(drafts);
    const contexts = await loadSubjectContexts(
      prisma as unknown as PrismaService,
      TENANT,
      SITES,
      [finalize],
    );
    return { prisma, invoice: contexts.get('p-f')?.invoice ?? null };
  };

  it('WHEN the order has one draft invoice THEN the card links to it', async () => {
    const { prisma, invoice } = await load([draft('in-9', 'RE-D-9')]);
    expect(invoice).toEqual({ id: 'in-9', label: 'RE-D-9' });
    expect(prisma.invoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: TENANT,
          workshop_order_id: { in: ['wo-1'] },
          status: 'DRAFT',
        },
      }),
    );
  });

  it('WHEN the order has several drafts or none THEN no invoice is guessed', async () => {
    expect((await load([])).invoice).toBeNull();
    expect(
      (await load([draft('in-1', 'RE-D-1'), draft('in-2', 'RE-D-2')])).invoice,
    ).toBeNull();
  });
});
