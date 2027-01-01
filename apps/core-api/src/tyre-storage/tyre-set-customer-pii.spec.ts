import { canReadCustomerData } from '../permissions/customer-read-access.js';
import type { PermissionResolver } from '../permissions/permission-resolver.js';
import { toMcpTyreSetRow } from '../mcp/mcp-compliance-read.mapper.js';
import { mcpListTyreSets } from '../mcp/mcp-compliance-read.tyre-sets.js';
import { mcpComplianceReadOutputSchemas } from '../mcp/mcp-tool-output-schemas.compliance-reads.js';
import { dueForSwapCsvLine } from './tyre-storage-csv.helpers.js';
import { TyreSetCursorListService } from './tyre-set-cursor-list.service.js';
import { TyreSetListReadService } from './tyre-set-list-read.service.js';
import { toTyreSetListRowDto } from './tyre-set-list.mapper.js';
import { TyreStorageService } from './tyre-storage.service.js';

const PII_KEYS = [
  'customerId',
  'customerName',
  'customerPhone',
  'customerFurtherPhones',
  'customerEmail',
] as const;

function row(): any {
  return {
    id: 'set-1',
    number: 'TS-000007',
    tenant_id: 't1',
    site_id: 's1',
    customer_id: 'cust-1',
    vehicle_id: 'veh-1',
    location_id: null,
    label: 'Winter',
    season: 'WINTER',
    tyre_count: 4,
    rim_type: null,
    brand: null,
    model: null,
    dimension: null,
    dot_codes: [],
    tread_depth_mm_json: null,
    condition_notes: null,
    status: 'IN_STORAGE',
    stored_since: null,
    planned_swap_on: null,
    swap_reminded_at: null,
    bin_label: null,
    storage_fee_period: null,
    updatedAt: new Date(),
    events: [],
    customer: {
      first_name: 'Test',
      last_name: 'Kunde',
      phone: '+43 660 0000000',
      further_phones: [{ phone: '+43 660 0000001', kind: 'WORK', note: null }],
      email: 'kunde@example.test',
    },
    vehicle: { plate: 'W-TEST1' },
    location: null,
  };
}

function expectNoPii(value: unknown) {
  const json = JSON.stringify(value);
  for (const key of PII_KEYS) {
    expect(json).not.toContain(`"${key}"`);
  }
  expect(json).not.toContain('+43 660');
  expect(json).not.toContain('kunde@example.test');
  expect(json).not.toContain('Test Kunde');
}

/** Authenticated user of the call; the legacy role adapter decides when no resolver is wired. */
function tenantContext(role: string) {
  return {
    getTenantId: jest.fn().mockResolvedValue('t1'),
    getAuthenticatedUser: jest
      .fn()
      .mockReturnValue({ userId: 'u1', tenantId: 't1', role }),
  } as never;
}

function resolverWith(permissions: string[]): PermissionResolver {
  return {
    resolve: jest.fn().mockResolvedValue({
      role: null,
      permissions: new Set(permissions),
    }),
  } as unknown as PermissionResolver;
}

describe('tyre set customer data needs customer.read (AUT-2493)', () => {
  describe('canReadCustomerData', () => {
    it('is true for BACK_OFFICE roles through the legacy adapter', async () => {
      await expect(
        canReadCustomerData(tenantContext('SALES'), undefined),
      ).resolves.toBe(true);
    });

    it('is false for TECH through the legacy adapter', async () => {
      await expect(
        canReadCustomerData(tenantContext('TECH'), undefined),
      ).resolves.toBe(false);
    });

    it('follows the permission, not the role name (custom role without customer.read)', async () => {
      const ctx = tenantContext('CUSTOM');
      await expect(
        canReadCustomerData(ctx, resolverWith(['tyre.set.detail.read'])),
      ).resolves.toBe(false);
      await expect(
        canReadCustomerData(ctx, resolverWith(['customer.read'])),
      ).resolves.toBe(true);
    });

    it('is false without an authenticated user or membership', async () => {
      const anonymous = {
        getAuthenticatedUser: jest.fn().mockReturnValue(undefined),
      } as never;
      await expect(canReadCustomerData(anonymous, undefined)).resolves.toBe(
        false,
      );
      const noMembership = {
        resolve: jest.fn().mockResolvedValue(null),
      } as unknown as PermissionResolver;
      await expect(
        canReadCustomerData(tenantContext('TECH'), noMembership),
      ).resolves.toBe(false);
    });
  });

  describe('toTyreSetListRowDto', () => {
    it('keeps name, id, phone and e-mail for readers', () => {
      expect(toTyreSetListRowDto(row(), true)).toMatchObject({
        customerId: 'cust-1',
        customerName: 'Test Kunde',
        customerPhone: '+43 660 0000000',
        customerFurtherPhones: [
          { phone: '+43 660 0000001', kind: 'WORK', note: null },
        ],
        customerEmail: 'kunde@example.test',
        number: 'TS-000007',
        vehiclePlate: 'W-TEST1',
      });
    });

    it('omits the keys (not null) without permission and keeps number and plate', () => {
      const dto = toTyreSetListRowDto(row(), false);
      for (const key of PII_KEYS) {
        expect(Object.hasOwn(dto, key)).toBe(false);
      }
      expectNoPii(dto);
      expect(dto).toMatchObject({
        number: 'TS-000007',
        vehiclePlate: 'W-TEST1',
        label: 'Winter',
      });
    });

    it('cannot be called without the permission argument', () => {
      // Optional parameters widen the tuple length to 1 | 2, which would fail to compile here.
      type FlagIsRequired = Parameters<
        typeof toTyreSetListRowDto
      >['length'] extends 2
        ? true
        : false;
      const flagIsRequired: FlagIsRequired = true;
      expect(flagIsRequired).toBe(true);
      // A defaulted parameter would shorten the runtime arity.
      expect(toTyreSetListRowDto.length).toBe(2);
    });
  });

  describe('TyreStorageService', () => {
    const ownerChange = {
      id: 'event-1',
      event_type: 'OWNER_CHANGED',
      occurred_at: new Date('2029-12-01T00:00:00Z'),
      from_customer_id: 'cust-0',
      to_customer_id: 'cust-1',
    };

    function build(
      role: string,
      resolver?: PermissionResolver,
      rows: unknown[] = [row()],
      found: unknown = row(),
    ) {
      const tx = {
        storageLocation: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        tyreSet: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          findMany: jest.fn().mockResolvedValue([]),
        },
        tyreSetPreparation: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
        tyreSetDisposal: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
        tyreSetEvent: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: 'event-1' }),
        },
        site: { findFirst: jest.fn().mockResolvedValue({ id: 's1' }) },
        // The set's customer still holds the car, so a check-out needs no owner confirmation (AUT-4161).
        vehicle: {
          findFirst: jest.fn().mockResolvedValue({ customer_id: 'cust-1' }),
        },
        $queryRaw: jest.fn().mockResolvedValue([]),
      };
      const prisma = {
        storageLocation: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ id: 'loc-1', type: 'customer_storage' }),
        },
        tyreSet: {
          findFirst: jest.fn().mockResolvedValue(found),
          findMany: jest.fn().mockResolvedValue(rows),
          count: jest.fn().mockResolvedValue(1),
        },
        tyreSetPreparation: {
          findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest.fn().mockResolvedValue(null),
        },
        tyreMeasurement: { groupBy: jest.fn().mockResolvedValue([]) },
        $transaction: jest.fn(async (ops: unknown) =>
          typeof ops === 'function'
            ? (ops as (client: unknown) => unknown)(tx)
            : Promise.all(ops as Promise<unknown>[]),
        ),
        tyreStorageSettings: {
          findFirst: jest.fn().mockResolvedValue(null),
          upsert: jest.fn().mockResolvedValue({
            tenant_id: 't1',
            due_for_swap_days: 30,
          }),
        },
        user: { findUnique: jest.fn().mockResolvedValue({ locale: 'de' }) },
        site: { findUnique: jest.fn().mockResolvedValue(null) },
        workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
        customer: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'cust-0', first_name: 'Vor', last_name: 'Besitzer' },
            { id: 'cust-1', first_name: 'Test', last_name: 'Kunde' },
          ]),
        },
      } as never;
      return new TyreStorageService(
        prisma,
        tenantContext(role),
        { getSiteId: jest.fn().mockResolvedValue('s1') } as never,
        { now: () => new Date('2030-01-01T00:00:00Z') } as never,
        resolver,
      );
    }

    it('findOne for TECH returns neither name, id, phone nor e-mail', async () => {
      const result = await build('TECH').findOne('set-1');
      expectNoPii(result);
      expect(result.number).toBe('TS-000007');
      expect(result.vehiclePlate).toBe('W-TEST1');
    });

    it('findOne for a reader keeps every customer field', async () => {
      const result = await build('SALES').findOne('set-1');
      expect(result).toMatchObject({
        customerId: 'cust-1',
        customerName: 'Test Kunde',
        customerPhone: '+43 660 0000000',
        customerEmail: 'kunde@example.test',
      });
    });

    it('findOne names both owners of an owner change for readers only', async () => {
      const changed = [{ ...row(), events: [ownerChange] }];
      const reader = await build(
        'SALES',
        undefined,
        changed,
        changed[0],
      ).findOne('set-1');
      expect(reader.events?.[0]).toMatchObject({
        previousOwnerName: 'Vor Besitzer',
        newOwnerName: 'Test Kunde',
      });
      const tech = await build('TECH', undefined, changed, changed[0]).findOne(
        'set-1',
      );
      expect(tech.events?.[0]).toMatchObject({ eventType: 'OWNER_CHANGED' });
      expect(tech.events?.[0]).not.toHaveProperty('previousOwnerName');
      expect(tech.events?.[0]).not.toHaveProperty('newOwnerName');
      expect(JSON.stringify(tech)).not.toContain('Vor Besitzer');
      expectNoPii(tech);
    });

    it('findOne for a custom role without customer.read omits the fields', async () => {
      const result = await build(
        'SALES',
        resolverWith(['tyre.set.detail.read']),
      ).findOne('set-1');
      expectNoPii(result);
    });

    it('binOccupancy omits the occupant names without customer.read and keeps them for readers', async () => {
      const query = { locationId: 'loc-1', binLabel: 'A1' };
      const reader = await build('SALES').binOccupancy(query);
      expect(reader.occupants[0]).toMatchObject({
        number: 'TS-000007',
        customerName: 'Test Kunde',
      });
      const custom = await build(
        'SALES',
        resolverWith(['tyre.set.detail.read']),
      ).binOccupancy(query);
      expect(custom.occupants[0]?.number).toBe('TS-000007');
      expect(Object.hasOwn(custom.occupants[0] ?? {}, 'customerName')).toBe(
        false,
      );
      expectNoPii(custom);
    });

    it.each(['checkIn', 'checkOut', 'move'] as const)(
      '%s for TECH answers without customer fields and storage fee (AUT-4182)',
      async (action) => {
        const stored = { ...row(), storage_fee_period: '2030-W' };
        const service = build('TECH', undefined, [stored], {
          ...stored,
          status: action === 'checkIn' ? 'ON_VEHICLE' : 'IN_STORAGE',
          location_id: 'loc-1',
        });
        const result = await service[action]('set-1', { binLabel: 'B2' });
        expectNoPii(result);
        expect(Object.hasOwn(result, 'storageFeePeriod')).toBe(false);
      },
    );

    it('findOne keeps the storage fee season for the desk only (AUT-4182)', async () => {
      const stored = {
        ...row(),
        storage_fee_period: '2030-W',
        storage_fee_line: {
          workshop_task: { workshop_order: { status: 'IN_PROGRESS' } },
        },
      };
      const desk = await build('SALES', undefined, [stored], stored).findOne(
        'set-1',
      );
      expect(desk.storageFeePeriod).toBe('2030-W');
      const tech = await build('TECH', undefined, [stored], stored).findOne(
        'set-1',
      );
      expect(Object.hasOwn(tech, 'storageFeePeriod')).toBe(false);
    });

    it('refuses dispose and fee billing for TECH (AUT-4182)', async () => {
      const service = build('TECH');
      const guard = () => Promise.resolve();
      await expect(service.dispose('set-1', 'note', guard)).rejects.toThrow(
        'workshop desk roles',
      );
      await expect(
        service.revertDisposal('set-1', null, guard),
      ).rejects.toThrow('workshop desk roles');
      await expect(
        service.checkIn('set-1', { billStorageFee: true }),
      ).rejects.toThrow('workshop desk roles');
    });

    it('findByVehicle for TECH returns 200-shaped data without customer fields', async () => {
      const result = await build('TECH').findByVehicle('veh-1');
      expect(result.data).toHaveLength(1);
      expectNoPii(result);
    });

    it('findByVehicle for a reader keeps the customer fields', async () => {
      const result = await build('SALES').findByVehicle('veh-1');
      expect(result.data[0]).toMatchObject({ customerName: 'Test Kunde' });
    });

    it('list for TECH has no customer fields, for a reader it has them', async () => {
      expectNoPii(await build('TECH').list({}));
      const readers = await build('SALES').list({});
      expect(readers.data[0]).toMatchObject({
        customerEmail: 'kunde@example.test',
      });
    });

    it('due-for-swap CSV export for TECH has empty customer columns', async () => {
      const dueRow = { ...row(), planned_swap_on: new Date('2029-12-31') };
      const service = build('TECH', undefined, [dueRow]);
      const csv = await service.exportDueForSwapCsv('de');
      expect(csv).not.toContain('Test Kunde');
      expect(csv).not.toContain('+43 660');
      expect(csv).not.toContain('kunde@example.test');
      expect(csv).toContain('W-TEST1');
    });

    it('CSV line keeps the columns aligned when the customer fields are absent', () => {
      const dto = toTyreSetListRowDto(row(), false);
      const line = dueForSwapCsvLine(dto, 'Winter');
      expect(line.split(',').length).toBe(
        dueForSwapCsvLine(toTyreSetListRowDto(row(), true), 'Winter').split(',')
          .length,
      );
    });
  });

  describe('TyreSetListReadService (MCP list_tyre_sets and offset list)', () => {
    function build(role: string) {
      const prisma = {
        tyreSet: {
          findMany: jest.fn().mockResolvedValue([row()]),
          count: jest.fn().mockResolvedValue(1),
        },
        $transaction: jest.fn(async (ops: Promise<unknown>[]) =>
          Promise.all(ops),
        ),
      } as never;
      return new TyreSetListReadService(prisma, tenantContext(role), {
        getSiteId: jest.fn().mockResolvedValue('s1'),
      } as never);
    }

    it('omits the customer fields for TECH, also in the MCP row', async () => {
      const page = await build('TECH').list({});
      expectNoPii(page);
      const mcp = toMcpTyreSetRow(page.data[0]);
      for (const key of [
        'customer_id',
        'customer_name',
        'customer_phone',
        'customer_email',
      ]) {
        expect(JSON.stringify(mcp)).not.toContain(`"${key}"`);
      }
    });

    it('list_tyre_sets output of a non-reader passes the registered output schema', async () => {
      const result = await mcpListTyreSets(
        {} as never,
        build('TECH'),
        {},
        25,
        0,
      );
      expect(result.data).toHaveLength(1);
      const parsed =
        mcpComplianceReadOutputSchemas.list_tyre_sets.safeParse(result);
      expect(parsed.error?.issues ?? []).toEqual([]);
    });

    it('keeps the customer fields for a reader', async () => {
      const page = await build('SALES').list({});
      expect(toMcpTyreSetRow(page.data[0])).toMatchObject({
        customer_name: 'Test Kunde',
        customer_phone: '+43 660 0000000',
        customer_email: 'kunde@example.test',
      });
    });
  });

  describe('TyreSetCursorListService', () => {
    function build(role: string) {
      const tx = {
        tyreSet: { findMany: jest.fn().mockResolvedValue([row()]) },
      };
      const scopeContext = {
        read: jest.fn(async (_header: unknown, _op: unknown, fn: any) =>
          fn({
            tx,
            tenantId: 't1',
            siteId: 's1',
            scopeContextDigest: 'digest',
          }),
        ),
      } as never;
      const prisma = {
        tyreSetPreparation: {
          findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest.fn().mockResolvedValue(null),
        },
        tyreMeasurement: { groupBy: jest.fn().mockResolvedValue([]) },
        tyreStorageSettings: { findFirst: jest.fn().mockResolvedValue(null) },
      } as never;
      return new TyreSetCursorListService(
        scopeContext,
        prisma,
        { now: () => new Date('2030-01-01T00:00:00Z') } as never,
        tenantContext(role),
      );
    }

    it('omits the customer fields for TECH', async () => {
      const page = await build('TECH').findAllWithCursor({}, undefined);
      expect(page.data).toHaveLength(1);
      expectNoPii(page);
    });

    it('keeps the customer fields for a reader', async () => {
      const page = await build('SALES').findAllWithCursor({}, undefined);
      expect(page.data[0]).toMatchObject({ customerName: 'Test Kunde' });
    });
  });
});
