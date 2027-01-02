import { jest } from '@jest/globals';
import { VehicleHuAuConversionService } from './vehicle-hu-au-conversion.service.js';

type Row = Record<string, unknown>;

const notice = (id: string, overrides: Row = {}): Row => ({
  id,
  vehicle_id: `vehicle-${id}`,
  type: 'SERVICE_DUE',
  status: 'OPEN',
  title: 'Service',
  body: null,
  due_date: new Date('2099-01-15T00:00:00.000Z'),
  due_mileage: null,
  external_ref: `ref-${id}`,
  vehicle: {
    plate: 'SYN-1',
    make: 'Synthetic',
    model: 'One',
    customer: { company_name: null, first_name: 'Ada', last_name: 'Muster' },
  },
  ...overrides,
});

function setup(options: {
  country?: 'DE' | 'AT';
  mixed?: boolean;
  candidates?: Row[];
  taken?: Row[];
}) {
  const candidates = options.candidates ?? [];
  const findMany = jest.fn(async (args: any) => {
    if (args.where.type === 'HU_AU_DUE') return options.taken ?? [];
    const ids: string[] | undefined = args.where.id?.in;
    return ids
      ? candidates.filter((row) => ids.includes(row.id as string))
      : candidates;
  });
  const vehicleNotice = {
    findMany,
    updateMany: jest.fn(async () => ({ count: 1 })),
    findFirstOrThrow: jest.fn(async (args: any) => ({
      ...candidates.find((row) => row.id === args.where.id),
      type: 'HU_AU_DUE',
    })),
  };
  const db = {
    legalEntity: {
      findMany: jest.fn(async () => [
        { id: 'le-1', country_iso: options.country ?? 'DE' },
        ...(options.mixed ? [{ id: 'le-2', country_iso: 'AT' }] : []),
      ]),
    },
    site: { findMany: jest.fn(async () => []) },
    vehicleNotice,
    auditLog: { create: jest.fn(async () => ({})) },
  };
  const prisma = {
    ...db,
    $transaction: jest.fn(async (run: (tx: typeof db) => unknown) => run(db)),
  };
  const service = new VehicleHuAuConversionService(
    prisma as never,
    { getTenantId: async () => 't-1' } as never,
  );
  return { service, vehicleNotice };
}

describe('VehicleHuAuConversionService', () => {
  it('lists nothing and converts nothing without a German legal entity', async () => {
    const { service, vehicleNotice } = setup({
      country: 'AT',
      candidates: [notice('n-1')],
    });

    await expect(service.preview()).resolves.toEqual({ data: [], total: 0 });
    await expect(service.convert(['n-1'])).resolves.toEqual({
      converted: 0,
      skipped: 1,
    });
    expect(vehicleNotice.updateMany).not.toHaveBeenCalled();
  });

  it('leaves out siteless vehicles with a §57a record only in a mixed tenant', async () => {
    const german = setup({});
    await german.service.preview();
    expect(
      JSON.stringify(german.vehicleNotice.findMany.mock.calls),
    ).not.toContain('PICKERL_57A');

    const mixed = setup({ mixed: true });
    await mixed.service.preview();
    expect(JSON.stringify(mixed.vehicleNotice.findMany.mock.calls)).toContain(
      '{"site_id":null,"inspection_records":{"none":{"inspection_type":"PICKERL_57A"}}}',
    );
  });

  it('previews the dates without the ones whose reference is already a HU/AU date', async () => {
    const { service } = setup({
      candidates: [notice('n-1'), notice('n-2')],
      taken: [{ vehicle_id: 'vehicle-n-2', external_ref: 'ref-n-2' }],
    });

    const result = await service.preview();

    expect(result.total).toBe(1);
    expect(result.data).toEqual([
      expect.objectContaining({
        notice_id: 'n-1',
        vehicle: 'Synthetic One',
        title: 'Service',
        customer_name: 'Ada Muster',
        due_date: '2099-01-15',
      }),
    ]);
  });

  it('renames the imported title, keeps a hand-written one and counts skipped picks', async () => {
    const { service, vehicleNotice } = setup({
      candidates: [notice('n-1'), notice('n-2', { title: 'TÜV' })],
    });

    await expect(service.convert(['n-1', 'n-2', 'gone'])).resolves.toEqual({
      converted: 2,
      skipped: 1,
    });
    expect(
      vehicleNotice.updateMany.mock.calls.map((call: any[]) => call[0].data),
    ).toEqual([
      { type: 'HU_AU_DUE', title: 'HU/AU' },
      { type: 'HU_AU_DUE', title: 'TÜV' },
    ]);
  });
});
