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

  it('adds no condition when nothing matches', async () => {
    await expect(
      findSubjectSearchWhere(prisma, tenantId, 'gibtesnicht'),
    ).resolves.toEqual([]);
    expect(prisma.invoice.findMany).not.toHaveBeenCalled();
  });

  it('matches payload text and records that a proposal references', async () => {
    prisma.agentProposal.findMany.mockResolvedValue([
      { id: 'p-new', payload_json: { fields: { last_name: 'Grabner' } } },
      { id: 'p-other', payload_json: { fields: { last_name: 'Moser' } } },
    ]);
    prisma.customer.findMany.mockResolvedValue([{ id: 'c-1' }]);
    prisma.vehicle.findMany.mockResolvedValue([{ id: 'v-1' }]);
    prisma.invoice.findMany.mockResolvedValue([{ id: 'i-1' }]);

    const where = await findSubjectSearchWhere(prisma, tenantId, 'Grabner');

    expect(where).toEqual(
      expect.arrayContaining([
        { id: { in: ['p-new'] } },
        { payload_json: { path: ['customer_id'], equals: 'c-1' } },
        {
          payload_json: {
            path: ['changes', 'owner_customer_id'],
            equals: 'c-1',
          },
        },
        { payload_json: { path: ['vehicle_id'], equals: 'v-1' } },
        { payload_json: { path: ['invoice_id'], equals: 'i-1' } },
      ]),
    );
    for (const model of [
      prisma.agentProposal,
      prisma.customer,
      prisma.vehicle,
      prisma.invoice,
    ]) {
      expect(model.findMany.mock.calls[0][0].where.tenant_id).toBe(tenantId);
    }
  });

  it('compares plates without spaces and hyphens', async () => {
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
