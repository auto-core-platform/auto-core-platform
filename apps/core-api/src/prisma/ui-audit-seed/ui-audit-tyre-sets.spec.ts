import { evaluateTyreWheel } from '../../tyre-measurement/tyre-evaluation.js';
import { jest } from '@jest/globals';
import { LocationType } from '@prisma/client';
import { LocationService } from '../../inventory/location.service.js';
import { TyreStorageService } from '../../tyre-storage/tyre-storage.service.js';
import type { UiAuditSeedContext } from './ui-audit-context.js';
import type { UiAuditMasterData } from './ui-audit-master-data.js';
import {
  TYRE_SETS,
  seedUiAuditTyreSets,
  tyreSetWheels,
} from './ui-audit-loaner-tyre.js';

describe('UI audit tyre sets (AUT-2110)', () => {
  // Fixed date: the DOT age of the seeded sets must not drift with the calendar.
  const asOf = new Date('2026-12-07T10:00:00.000Z');
  const statusOf = (key: string) => {
    const set = TYRE_SETS.find((candidate) => candidate.key === key);
    if (!set) throw new Error(`unknown set ${key}`);
    return tyreSetWheels(set).map(
      (wheel) =>
        evaluateTyreWheel(wheel, {
          country: 'AT',
          weightClass: 'UP_TO_3500_KG',
          asOf,
        }).status,
    );
  };

  it('gives every set four measured wheels with a valid DOT', () => {
    for (const set of TYRE_SETS) {
      const wheels = tyreSetWheels(set);
      expect(wheels.map((wheel) => wheel.position)).toEqual([
        'FL',
        'FR',
        'RL',
        'RR',
      ]);
      expect(wheels.every((wheel) => wheel.dot === set.dot)).toBe(true);
    }
  });

  it.each([
    ['UIA-RS-01', ['GOOD']],
    ['UIA-RS-02', ['RECOMMENDED', 'URGENT']],
    ['UIA-RS-03', ['RECOMMENDED']],
    ['UIA-RS-04', ['GOOD']],
  ])('evaluates %s worst status to one of %j', (key, allowed) => {
    const order = ['GOOD', 'RECOMMENDED', 'URGENT'];
    const worst = statusOf(key)
      .filter((status): status is NonNullable<typeof status> => !!status)
      .reduce((a, b) => (order.indexOf(b) > order.indexOf(a) ? b : a));
    expect(allowed).toContain(worst);
  });

  it('has a set with the traffic light "Erneuerung empfohlen"', () => {
    expect(statusOf('UIA-RS-03')).toContain('RECOMMENDED');
  });

  it('has a winter set below 4 mm with a DOT older than 6 years', () => {
    const winter = TYRE_SETS.find((set) => set.key === 'UIA-RS-02');
    expect(winter?.season).toBe('WINTER');
    expect(winter?.tread).toBeLessThan(4);
    const year = 2000 + Number(winter?.dot.slice(2));
    expect(asOf.getFullYear() - year).toBeGreaterThan(6);
  });

  it('spreads the sets over two shelves and has one set on the car', () => {
    expect(new Set(TYRE_SETS.map((set) => set.shelf))).toEqual(
      new Set(['RL-A', 'RL-B']),
    );
    expect(TYRE_SETS.filter((set) => set.onVehicle)).toHaveLength(1);
  });
});

const TENANT = 'tenant-1';
const SITE = 'site-main';

type Run = {
  existingShelves: string[];
  existingSets: Record<string, string>;
};

function buildSeed(run: Run) {
  const shelfId = (code: string) => `loc-${code}`;
  const storageLocation = {
    findFirst: jest.fn(
      async (args: {
        where: { code: string };
      }): Promise<{ id: string } | null> => {
        const { code } = args.where;
        if (code === 'WH-TIRE-01') return { id: 'loc-hotel' };
        return run.existingShelves.includes(code)
          ? { id: shelfId(code) }
          : null;
      },
    ),
  };
  const tyreSet = {
    findFirst: jest.fn(async (args: { where: { idempotency_key: string } }) => {
      const status = run.existingSets[args.where.idempotency_key];
      return status
        ? { id: `set-${args.where.idempotency_key}`, status }
        : null;
    }),
    update: jest.fn(async () => ({})),
  };
  const tyreStorageSettings = { upsert: jest.fn(async () => ({})) };
  const prisma = { storageLocation, tyreSet, tyreStorageSettings };
  const locations = {
    create: jest.fn(async (dto: { code: string }) => ({
      id: shelfId(dto.code),
    })),
  };
  const tyres = {
    createIdempotent: jest.fn(async (_dto: unknown, key: string) => ({
      response: { id: `set-${key}` },
    })),
    checkOut: jest.fn(async () => ({})),
  };
  const services = new Map<unknown, unknown>([
    [LocationService, locations],
    [TyreStorageService, tyres],
  ]);
  const ctx = {
    app: { get: (token: unknown) => services.get(token) },
    prisma,
    tenantId: TENANT,
    sites: { main: SITE, graz: 'site-graz' },
    admin: { firebaseUid: 'fb', email: 'a@b.c', role: 'ADMIN' },
    log: jest.fn(),
  } as unknown as UiAuditSeedContext;
  const master = {
    vehicles: Object.fromEntries(
      ['golf', 'octavia', 'transporter', 'yaris'].map((key) => [
        key,
        { id: `veh-${key}`, customerId: `cust-${key}` },
      ]),
    ),
  } as unknown as UiAuditMasterData;
  return { ctx, master, prisma, locations, tyres };
}

describe('seedUiAuditTyreSets (AUT-2110)', () => {
  it('creates both shelves as customer_storage under WH-TIRE-01 and puts the sets on them', async () => {
    const { ctx, master, locations, tyres, prisma } = buildSeed({
      existingShelves: [],
      existingSets: {},
    });
    await seedUiAuditTyreSets(ctx, master);

    expect(locations.create).toHaveBeenCalledTimes(2);
    for (const code of ['RL-A', 'RL-B']) {
      expect(locations.create).toHaveBeenCalledWith(
        expect.objectContaining({
          code,
          type: LocationType.customer_storage,
          parentId: 'loc-hotel',
        }),
      );
    }
    expect(tyres.createIdempotent).toHaveBeenCalledTimes(TYRE_SETS.length);
    for (const set of TYRE_SETS) {
      expect(tyres.createIdempotent).toHaveBeenCalledWith(
        expect.objectContaining({
          locationId: `loc-${set.shelf}`,
          wheels: expect.arrayContaining([expect.anything()]),
        }),
        set.key,
      );
    }
    expect(prisma.tyreStorageSettings.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          tenant_id: TENANT,
          tyre_qr_scan_enabled: true,
          tyre_prepare_list_enabled: true,
          tyre_storage_receipt_enabled: true,
        }),
      }),
    );
    expect(tyres.checkOut).toHaveBeenCalledTimes(1);
    expect(tyres.checkOut).toHaveBeenCalledWith('set-UIA-RS-04', {});
  });

  it('scopes every lookup to the tenant', async () => {
    const { ctx, master, prisma } = buildSeed({
      existingShelves: [],
      existingSets: {},
    });
    await seedUiAuditTyreSets(ctx, master);
    for (const call of [
      ...prisma.storageLocation.findFirst.mock.calls,
      ...prisma.tyreSet.findFirst.mock.calls,
    ]) {
      expect(call[0].where).toMatchObject({ tenant_id: TENANT });
    }
    for (const call of prisma.storageLocation.findFirst.mock.calls) {
      expect(call[0].where).toMatchObject({ site_id: SITE });
    }
    expect(prisma.tyreStorageSettings.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenant_id: TENANT } }),
    );
  });

  it('changes nothing on a re-run when shelves and sets exist and the car set is already out', async () => {
    const { ctx, master, locations, tyres } = buildSeed({
      existingShelves: ['RL-A', 'RL-B'],
      existingSets: Object.fromEntries(
        TYRE_SETS.map((set) => [
          set.key,
          set.onVehicle ? 'CHECKED_OUT' : 'IN_STORAGE',
        ]),
      ),
    });
    await seedUiAuditTyreSets(ctx, master);
    expect(locations.create).not.toHaveBeenCalled();
    expect(tyres.createIdempotent).not.toHaveBeenCalled();
    expect(tyres.checkOut).not.toHaveBeenCalled();
  });

  it('checks the car set out when it exists but is still in storage', async () => {
    const { ctx, master, tyres } = buildSeed({
      existingShelves: ['RL-A', 'RL-B'],
      existingSets: Object.fromEntries(
        TYRE_SETS.map((set) => [set.key, 'IN_STORAGE']),
      ),
    });
    await seedUiAuditTyreSets(ctx, master);
    expect(tyres.createIdempotent).not.toHaveBeenCalled();
    expect(tyres.checkOut).toHaveBeenCalledTimes(1);
  });

  it('fails clearly when WH-TIRE-01 is missing', async () => {
    const { ctx, master, prisma } = buildSeed({
      existingShelves: [],
      existingSets: {},
    });
    prisma.storageLocation.findFirst.mockResolvedValueOnce(null);
    await expect(seedUiAuditTyreSets(ctx, master)).rejects.toThrow(
      'WH-TIRE-01',
    );
  });
});
