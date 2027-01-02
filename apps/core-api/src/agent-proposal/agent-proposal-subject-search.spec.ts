import { beforeEach, describe, expect, it } from 'vitest';
import {
  createAgentProposalSpecHarness,
  tenantId,
} from './agent-proposal.spec.support.js';
import {
  findSubjectSearchWhere,
  payloadMatchesSubject,
} from './agent-proposal-subject-search.js';

describe('findSubjectSearchWhere (AUT-2801)', () => {
  let prisma: ReturnType<typeof createAgentProposalSpecHarness>['mockPrisma'];

  beforeEach(() => {
    prisma = createAgentProposalSpecHarness().mockPrisma;
    prisma.agentProposal.findMany.mockResolvedValue([]);
  });

  const row = (
    id: string,
    action_type: string,
    payload_json: Record<string, unknown>,
  ) => ({ id, action_type, payload_json });

  it('adds no condition when nothing matches', async () => {
    await expect(
      findSubjectSearchWhere(prisma, tenantId, 'gibtesnicht'),
    ).resolves.toEqual([]);
    expect(prisma.customer.findMany).not.toHaveBeenCalled();
    expect(prisma.invoice.findMany).not.toHaveBeenCalled();
  });

  it('matches payload text and records that a proposal references', async () => {
    prisma.agentProposal.findMany.mockResolvedValue([
      row('p-new', 'customer.create', { fields: { last_name: 'Grabner' } }),
      row('p-customer', 'customer.update', { customer_id: 'c-1' }),
      row('p-owner', 'vehicle.create', {
        fields: { owner_customer_id: 'c-1' },
      }),
      row('p-handover', 'registration_intake.apply', {
        ownership_correction: { next_customer_id: 'c-1' },
      }),
      row('p-vehicle', 'vehicle.update', { vehicle_id: 'v-1' }),
      row('p-invoice', 'invoice.finalize', { invoice_id: 'i-1' }),
      row('p-other', 'customer.update', { customer_id: 'c-2' }),
    ]);
    prisma.customer.findMany.mockResolvedValue([{ id: 'c-1' }]);
    prisma.vehicle.findMany.mockResolvedValue([{ id: 'v-1' }]);
    prisma.invoice.findMany.mockResolvedValue([{ id: 'i-1' }]);

    const where = await findSubjectSearchWhere(prisma, tenantId, 'Grabner');

    expect(where).toEqual([
      {
        id: {
          in: [
            'p-new',
            'p-customer',
            'p-owner',
            'p-handover',
            'p-vehicle',
            'p-invoice',
          ],
        },
      },
    ]);
    expect(prisma.customer.findMany.mock.calls[0][0].where.id).toEqual({
      in: ['c-1', 'c-2'],
    });
    for (const model of [
      prisma.agentProposal,
      prisma.customer,
      prisma.vehicle,
      prisma.invoice,
    ]) {
      expect(model.findMany.mock.calls[0][0].where.tenant_id).toBe(tenantId);
    }
    for (const model of [prisma.customer, prisma.vehicle, prisma.invoice]) {
      expect(model.findMany.mock.calls[0][0].take).toBeUndefined();
    }
  });

  it('reads the whole filtered history in batches', async () => {
    const firstBatch = Array.from({ length: 1000 }, (_, index) =>
      row(`p-${index}`, 'customer.create', {}),
    );
    prisma.agentProposal.findMany
      .mockResolvedValueOnce(firstBatch)
      .mockResolvedValueOnce([
        row('p-old', 'customer.create', { last_name: 'Grabner' }),
      ]);

    const where = await findSubjectSearchWhere(prisma, tenantId, 'Grabner', {
      status: 'REJECTED',
    });

    expect(where).toEqual([{ id: { in: ['p-old'] } }]);
    expect(prisma.agentProposal.findMany.mock.calls[1][0]).toMatchObject({
      where: { status: 'REJECTED', tenant_id: tenantId },
      cursor: { id: 'p-999' },
      skip: 1,
    });
  });

  it('compares plates without spaces and hyphens', async () => {
    prisma.agentProposal.findMany.mockResolvedValue([
      row('p-vehicle', 'vehicle.update', { vehicle_id: 'v-1' }),
    ]);

    await findSubjectSearchWhere(prisma, tenantId, 'w-24225 a');

    expect(prisma.vehicle.findMany.mock.calls[0][0].where.OR).toEqual(
      expect.arrayContaining([{ plate_normalized: { contains: 'W24225A' } }]),
    );
  });

  it.each([
    [
      { fields: { first_name: 'Greta', last_name: 'Grabner' } },
      'grabner greta',
    ],
    [{ changes: { company_name: 'Grabner GmbH' } }, 'Grabner'],
    [{ customer: { name: 'Tina Termin' } }, 'termin'],
    [{ holder: { first_name: 'Greta', last_name: 'Grabner' } }, 'Grabner'],
    [{ fields: { plate: 'W 24225 A' } }, 'W24225A'],
    [{ vehicle: { plate: 'G-555 XY' } }, 'g 555 xy'],
    [{ plate: 'W 24224 A' }, 'w-24224-a'],
    [{ vin: 'TMBJC7NS5N8224224' }, 'n8224224'],
  ])('finds %j by %s', (payload, q) => {
    expect(payloadMatchesSubject(payload, q)).toBe(true);
  });

  it.each([
    [{ fields: { first_name: 'Greta' } }, 'Greta Grabner'],
    [{ fields: { plate: 'W 24225 A' } }, 'W 1'],
    [{ description: 'Grabner' }, 'Grabner'],
    [null, 'Grabner'],
  ])('does not match %j by %s', (payload, q) => {
    expect(payloadMatchesSubject(payload, q)).toBe(false);
  });
});
