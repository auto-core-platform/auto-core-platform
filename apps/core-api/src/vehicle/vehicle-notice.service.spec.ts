import { describe, expect, it, vi } from 'vitest';
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { VehicleNoticeStatus, VehicleNoticeType } from '@prisma/client';
import { vehicleNoticeSearchWhere } from './vehicle-notice-search.js';
import {
  VEHICLE_NOTICE_ERROR_CODES,
  VehicleNoticeService,
} from './vehicle-notice.service.js';

const tenantId = 'tenant-1';
const vehicleId = 'vehicle-1';
const noticeId = 'notice-1';

function noticeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: noticeId,
    tenant_id: tenantId,
    vehicle_id: vehicleId,
    type: VehicleNoticeType.CAMPAIGN,
    title: 'Airbag inflator',
    body: null,
    status: VehicleNoticeStatus.OPEN,
    due_date: null,
    due_mileage: null,
    external_ref: 'CAMP-1',
    source: 'LEGACY_IMPORT',
    resolved_at: null,
    resolved_workshop_order_id: null,
    resolved_workshop_order: null,
    resolution_reason: null,
    resolution_note: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function buildService(role: string | undefined = 'OWNER') {
  const tx = {
    vehicleNotice: {
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      findFirst: vi.fn(),
    },
    workshopOrder: { findFirst: vi.fn() },
    auditLog: { create: vi.fn() },
  };
  const prisma = {
    vehicle: { findFirst: vi.fn().mockResolvedValue({ id: vehicleId }) },
    vehicleNotice: {
      findMany: vi.fn(),
      count: vi.fn(),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    workshopOrder: { findMany: vi.fn().mockResolvedValue([]) },
    $transaction: vi.fn((cb: (t: typeof tx) => unknown) => cb(tx)),
  };
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue(tenantId),
    getAuthenticatedUser: vi
      .fn()
      .mockReturnValue(role ? { userId: 'user-1', role } : null),
  };
  const service = new VehicleNoticeService(
    prisma as never,
    tenantContext as never,
  );
  return { service, prisma, tx };
}

describe('VehicleNoticeService', () => {
  describe('list', () => {
    it('returns the notices of the vehicle with the open count', async () => {
      const { service, prisma } = buildService();
      prisma.vehicleNotice.findMany.mockResolvedValue([
        noticeRow(),
        noticeRow({ id: 'notice-2', status: VehicleNoticeStatus.DONE }),
      ]);

      const result = await service.list(vehicleId);

      expect(result.open_count).toBe(1);
      expect(result.data.map((row) => row.id)).toEqual([noticeId, 'notice-2']);
      expect(prisma.vehicleNotice.findMany.mock.calls[0][0].where).toEqual({
        tenant_id: tenantId,
        vehicle_id: vehicleId,
      });
    });

    it('returns an empty list for a vehicle without notices', async () => {
      const { service, prisma } = buildService();
      prisma.vehicleNotice.findMany.mockResolvedValue([]);

      await expect(service.list(vehicleId)).resolves.toEqual({
        data: [],
        open_count: 0,
      });
    });

    it('throws NotFound for a vehicle outside the tenant', async () => {
      const { service, prisma } = buildService();
      prisma.vehicle.findFirst.mockResolvedValue(null);

      await expect(service.list(vehicleId)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('listOpen', () => {
    it('filters open campaigns and recalls by campaign code and make', async () => {
      const { service, prisma } = buildService();
      prisma.vehicleNotice.findMany
        .mockResolvedValueOnce([
          { vehicle: { make: 'Skoda', make_brand_id: null, makeBrand: null } },
          { vehicle: { make: 'Škoda', make_brand_id: null, makeBrand: null } },
          {
            vehicle: {
              make: 'Volkswagen',
              make_brand_id: null,
              makeBrand: null,
            },
          },
        ])
        .mockResolvedValueOnce([]);
      prisma.vehicleNotice.count.mockResolvedValue(0);

      const result = await service.listOpen({
        external_ref: 'camp',
        make: 'SKODA',
        page: 2,
        limit: 10,
      });

      const args = prisma.vehicleNotice.findMany.mock.calls[1][0];
      expect(prisma.vehicleNotice.findMany.mock.calls[0][0].where).toEqual({
        tenant_id: tenantId,
        status: VehicleNoticeStatus.OPEN,
        type: { in: [VehicleNoticeType.CAMPAIGN, VehicleNoticeType.RECALL] },
        vehicle: { decommissioned_at: null },
      });
      expect(args.where).toEqual({
        tenant_id: tenantId,
        status: VehicleNoticeStatus.OPEN,
        type: { in: [VehicleNoticeType.CAMPAIGN, VehicleNoticeType.RECALL] },
        external_ref: { contains: 'camp', mode: 'insensitive' },
        vehicle: {
          AND: [
            { decommissioned_at: null },
            {
              OR: [
                { make_brand_id: { in: [] } },
                { make_brand_id: null, make: { in: ['Skoda', 'Škoda'] } },
              ],
            },
          ],
        },
      });
      expect(args.skip).toBe(10);
      expect(args.take).toBe(10);
      expect(args.orderBy).toEqual([
        { type: 'desc' },
        { due_date: { sort: 'asc', nulls: 'last' } },
        { vehicle: { plate: { sort: 'asc', nulls: 'last' } } },
        { external_ref: 'asc' },
        { id: 'asc' },
      ]);
      expect(result).toEqual({
        data: [],
        total: 0,
        page: 2,
        limit: 10,
        actions: [],
        actions_total: 0,
      });
    });

    it('matches a brand-linked make like VW to Volkswagen via the brand', async () => {
      const { service, prisma } = buildService();
      prisma.vehicleNotice.findMany
        .mockResolvedValueOnce([
          {
            vehicle: {
              make: 'VW',
              make_brand_id: 7,
              makeBrand: { name: 'Volkswagen' },
            },
          },
          {
            vehicle: {
              make: 'Volkswagen',
              make_brand_id: 7,
              makeBrand: { name: 'Volkswagen' },
            },
          },
          // unlinked vehicle with the same make text: belongs to its own "VW" option
          {
            vehicle: {
              make: 'VW',
              make_brand_id: null,
              makeBrand: null,
            },
          },
          { vehicle: { make: 'Audi', make_brand_id: null, makeBrand: null } },
        ])
        .mockResolvedValueOnce([]);
      prisma.vehicleNotice.count.mockResolvedValue(0);

      await service.listOpen({ make: 'VOLKSWAGEN' });

      expect(
        prisma.vehicleNotice.findMany.mock.calls[1][0].where.vehicle,
      ).toEqual({
        AND: [
          { decommissioned_at: null },
          {
            OR: [
              { make_brand_id: { in: [7] } },
              { make_brand_id: null, make: { in: [] } },
            ],
          },
        ],
      });
    });

    it('lists makes of open actions with counts, merged across spellings', async () => {
      const { service, prisma } = buildService();
      prisma.vehicleNotice.findMany.mockResolvedValue([
        { vehicle: { make: 'Skoda', make_brand_id: null, makeBrand: null } },
        { vehicle: { make: 'Škoda', make_brand_id: null, makeBrand: null } },
        { vehicle: { make: 'VW', makeBrand: { name: 'Volkswagen' } } },
      ]);

      const result = await service.listOpenMakes();

      expect(result.data).toEqual([
        { key: 'SKODA', label: 'Skoda', count: 2 },
        { key: 'VOLKSWAGEN', label: 'Volkswagen', count: 1 },
      ]);
      expect(
        prisma.vehicleNotice.findMany.mock.calls[0][0].where,
      ).toMatchObject({ tenant_id: tenantId });
    });

    it('returns no makes when nothing is open', async () => {
      const { service, prisma } = buildService();
      prisma.vehicleNotice.findMany.mockResolvedValue([]);

      await expect(service.listOpenMakes()).resolves.toEqual({ data: [] });
    });

    it('combines make and search inside the tenant', async () => {
      const { service, prisma } = buildService();
      prisma.vehicleNotice.findMany.mockResolvedValue([]);
      prisma.vehicleNotice.count.mockResolvedValue(0);

      await service.listOpen({ make: 'VW', search: ' w-12345ab ' });

      const where = prisma.vehicleNotice.findMany.mock.calls[1][0].where;
      expect(where.tenant_id).toBe(tenantId);
      expect(where.vehicle.AND).toEqual([
        { decommissioned_at: null },
        {
          OR: [
            { make_brand_id: { in: [] } },
            { make_brand_id: null, make: { in: [] } },
          ],
        },
        vehicleNoticeSearchWhere('w-12345ab'),
      ]);
    });

    it.each([
      ['CUSTOMER', 'CUSTOMER'],
      ['STOCK', { not: 'CUSTOMER' }],
    ] as const)(
      'filters %s vehicles by inventory role inside the tenant and selects the role and customer',
      async (ownership, role) => {
        const { service, prisma } = buildService();
        prisma.vehicleNotice.findMany.mockResolvedValue([]);
        prisma.vehicleNotice.count.mockResolvedValue(0);

        await service.listOpen({ ownership });

        const args = prisma.vehicleNotice.findMany.mock.calls[0][0];
        expect(args.where.tenant_id).toBe(tenantId);
        expect(args.where.vehicle).toEqual({
          AND: [{ decommissioned_at: null }, { inventory_role: role }],
        });
        expect(args.include.vehicle.select).toMatchObject({
          inventory_role: true,
          customer_id: true,
        });
      },
    );

    it.each([
      ['W12345AB', { plate_normalized: { contains: 'W12345AB' } }],
      ['w-12345ab', { plate_normalized: { contains: 'W12345AB' } }],
      ['wvwzzz1kz', { vin: { contains: 'wvwzzz1kz', mode: 'insensitive' } }],
    ])('searches the plate or VIN branch for %s', async (search, branch) => {
      const { service, prisma } = buildService();
      prisma.vehicleNotice.findMany.mockResolvedValue([]);
      prisma.vehicleNotice.count.mockResolvedValue(0);

      await service.listOpen({ search });

      const where = prisma.vehicleNotice.findMany.mock.calls[0][0].where;
      expect(where.vehicle.AND[1].OR).toContainEqual(branch);
    });

    it.each([
      ['Mustermann', ['Mustermann']],
      ['Max Mustermann', ['Max', 'Mustermann']],
      ['Mustermann Max', ['Mustermann', 'Max']],
    ])(
      'matches the customer name words of "%s" in first or last name',
      async (search, words) => {
        const { service, prisma } = buildService();
        prisma.vehicleNotice.findMany.mockResolvedValue([]);
        prisma.vehicleNotice.count.mockResolvedValue(0);

        await service.listOpen({ search });

        const where = prisma.vehicleNotice.findMany.mock.calls[0][0].where;
        const wordFilter = (word: string) => ({
          contains: word,
          mode: 'insensitive',
        });
        expect(where.vehicle.AND[1].OR).toContainEqual({
          customer: {
            AND: words.map((word) => ({
              OR: [
                { first_name: wordFilter(word) },
                { last_name: wordFilter(word) },
                { company_name: wordFilter(word) },
                { search_key: { contains: word.toLowerCase() } },
                { email: wordFilter(word) },
              ],
            })),
          },
        });
      },
    );

    it('defaults to the first page of 50', async () => {
      const { service, prisma } = buildService();
      prisma.vehicleNotice.findMany.mockResolvedValue([]);
      prisma.vehicleNotice.count.mockResolvedValue(0);

      await service.listOpen({});

      const args = prisma.vehicleNotice.findMany.mock.calls[0][0];
      expect(args.skip).toBe(0);
      expect(args.take).toBe(50);
    });

    it('adds the newest open order of the active site per vehicle', async () => {
      const { service, prisma } = buildService();
      prisma.vehicleNotice.findMany.mockResolvedValue([
        {
          ...noticeRow({ follow_up_entries: [] }),
          vehicle: { id: vehicleId, make: 'Skoda' },
        },
        {
          ...noticeRow({
            id: 'notice-2',
            vehicle_id: 'vehicle-2',
            follow_up_entries: [],
          }),
          vehicle: { id: 'vehicle-2', make: 'Audi' },
        },
      ]);
      prisma.vehicleNotice.count.mockResolvedValue(2);
      prisma.workshopOrder.findMany.mockResolvedValue([
        {
          id: 'order-new',
          order_number: 'WO-2',
          status: 'INTAKE',
          vehicle_id: vehicleId,
        },
        {
          id: 'order-old',
          order_number: 'WO-1',
          status: 'SCHEDULED',
          vehicle_id: vehicleId,
        },
      ]);

      const result = await service.listOpen({}, 'site-1');

      const args = prisma.workshopOrder.findMany.mock.calls[0][0];
      expect(args.where).toEqual({
        tenant_id: tenantId,
        site_id: 'site-1',
        vehicle_id: { in: [vehicleId, 'vehicle-2'] },
        status: { notIn: ['COMPLETED', 'INVOICED', 'CANCELLED'] },
      });
      expect(result.data[0].open_order).toEqual({
        id: 'order-new',
        order_number: 'WO-2',
        status: 'INTAKE',
      });
      expect(result.data[1].open_order).toBeNull();
    });

    it('skips the order lookup without an active site', async () => {
      const { service, prisma } = buildService();
      prisma.vehicleNotice.findMany.mockResolvedValue([
        {
          ...noticeRow({ follow_up_entries: [] }),
          vehicle: { id: vehicleId },
        },
      ]);
      prisma.vehicleNotice.count.mockResolvedValue(1);

      const result = await service.listOpen({}, null);

      expect(prisma.workshopOrder.findMany).not.toHaveBeenCalled();
      expect(result.data[0].open_order).toBeNull();
    });
  });

  describe('listOpen states and action summary', () => {
    const base = {
      tenant_id: tenantId,
      type: { in: [VehicleNoticeType.CAMPAIGN, VehicleNoticeType.RECALL] },
    };

    it.each([
      ['DONE', { status: VehicleNoticeStatus.DONE }],
      ['DISMISSED', { status: VehicleNoticeStatus.DISMISSED }],
      [
        'PLANNED',
        {
          status: VehicleNoticeStatus.OPEN,
          resolved_workshop_order_id: { not: null },
        },
      ],
      [
        'OPEN',
        { status: VehicleNoticeStatus.OPEN, resolved_workshop_order_id: null },
      ],
    ] as const)('filters the list by state %s', async (state, expected) => {
      const { service, prisma } = buildService();
      prisma.vehicleNotice.findMany.mockResolvedValue([]);
      prisma.vehicleNotice.count.mockResolvedValue(0);

      await service.listOpen({ state, action_ref: 'UIA-30X1' });

      const args = prisma.vehicleNotice.findMany.mock.calls[0][0];
      expect(args.where).toEqual({
        ...base,
        external_ref: 'UIA-30X1',
        ...expected,
        // Unresolved cases leave retired vehicles out, the history keeps them (AUT-3642).
        ...(state === 'DONE' || state === 'DISMISSED'
          ? {}
          : { vehicle: { decommissioned_at: null } }),
      });
      expect(prisma.vehicleNotice.count.mock.calls[0][0].where).toEqual(
        args.where,
      );
    });

    it('aggregates counts per action in the database with the tenant scope', async () => {
      const { service, prisma } = buildService();
      prisma.vehicleNotice.findMany.mockResolvedValue([]);
      prisma.vehicleNotice.count.mockResolvedValue(0);
      const key = {
        external_ref: 'UIA-30X1',
        type: VehicleNoticeType.CAMPAIGN,
        title: 'Brake line',
      };
      prisma.vehicleNotice.groupBy.mockImplementation(
        (args: { by: string[] }) =>
          Promise.resolve(
            args.by.includes('status')
              ? [
                  {
                    ...key,
                    status: VehicleNoticeStatus.OPEN,
                    _count: { _all: 22 },
                    _min: { due_date: new Date('2026-12-31T00:00:00.000Z') },
                  },
                  {
                    ...key,
                    status: VehicleNoticeStatus.DONE,
                    _count: { _all: 1 },
                    _min: { due_date: null },
                  },
                  {
                    ...key,
                    status: VehicleNoticeStatus.DISMISSED,
                    _count: { _all: 1 },
                    _min: { due_date: null },
                  },
                ]
              : [{ ...key, _count: { _all: 2 } }],
          ),
      );

      const result = await service.listOpen({ make: 'VW' });

      expect(result.actions).toEqual([
        {
          ...key,
          due_date: '2026-12-31',
          total: 24,
          open: 20,
          planned: 2,
          done: 1,
          dismissed: 1,
        },
      ]);
      for (const call of prisma.vehicleNotice.groupBy.mock.calls) {
        expect(call[0].where).toMatchObject({
          tenant_id: tenantId,
          vehicle: {
            AND: [
              { decommissioned_at: null },
              {
                OR: [
                  { make_brand_id: { in: [] } },
                  { make_brand_id: null, make: { in: [] } },
                ],
              },
            ],
          },
        });
      }
    });
  });

  describe('listOpen summary scope', () => {
    const finished = {
      external_ref: 'OLD-1',
      type: VehicleNoticeType.RECALL,
      title: 'Finished recall',
    };
    const running = {
      external_ref: 'RUN-1',
      type: VehicleNoticeType.CAMPAIGN,
      title: 'Running campaign',
    };
    const mockGroups = (prisma: ReturnType<typeof buildService>['prisma']) => {
      prisma.vehicleNotice.findMany.mockResolvedValue([]);
      prisma.vehicleNotice.count.mockResolvedValue(0);
      prisma.vehicleNotice.groupBy.mockImplementation(
        (args: { by: string[] }) =>
          Promise.resolve(
            args.by.includes('status')
              ? [
                  {
                    ...finished,
                    status: VehicleNoticeStatus.DONE,
                    _count: { _all: 4 },
                    _min: { due_date: null },
                  },
                  {
                    ...running,
                    status: VehicleNoticeStatus.OPEN,
                    _count: { _all: 2 },
                    _min: { due_date: null },
                  },
                ]
              : [],
          ),
      );
    };

    it('leaves a fully resolved action out of the default summary', async () => {
      const { service, prisma } = buildService();
      mockGroups(prisma);

      const result = await service.listOpen({});

      expect(result.actions.map((a) => a.external_ref)).toEqual(['RUN-1']);
      expect(result.actions_total).toBe(1);
    });

    it('includes resolved actions when done cases are requested', async () => {
      const { service, prisma } = buildService();
      mockGroups(prisma);

      const result = await service.listOpen({ state: 'DONE' });

      expect(result.actions.map((a) => a.external_ref)).toEqual(['OLD-1']);
    });

    it('keeps the other actions in the summary when one action is selected', async () => {
      const { service, prisma } = buildService();
      mockGroups(prisma);

      await service.listOpen({ action_ref: 'RUN-1' });

      expect(
        prisma.vehicleNotice.findMany.mock.calls[0][0].where,
      ).toMatchObject({ external_ref: 'RUN-1' });
      for (const call of prisma.vehicleNotice.groupBy.mock.calls) {
        expect(call[0].where).not.toHaveProperty('external_ref');
      }
    });
  });

  describe('create', () => {
    it('creates a manual remark with an audit row', async () => {
      const { service, tx } = buildService('SALES');
      tx.vehicleNotice.create.mockResolvedValue(
        noticeRow({ type: VehicleNoticeType.REMARK, source: 'MANUAL' }),
      );

      const result = await service.create(vehicleId, {
        type: 'REMARK',
        title: '  Key is at the front desk ',
        body: '',
      } as never);

      expect(tx.vehicleNotice.create.mock.calls[0][0].data).toMatchObject({
        tenant_id: tenantId,
        vehicle_id: vehicleId,
        type: 'REMARK',
        title: 'Key is at the front desk',
        body: null,
        source: 'MANUAL',
        created_by_user_id: 'user-1',
      });
      expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
      expect(result.type).toBe('REMARK');
    });

    it.each(['TECH', 'ADVISOR', 'DEMO'])(
      'rejects the role %s with 403',
      async (role) => {
        const { service, tx } = buildService(role);

        await expect(
          service.create(vehicleId, { type: 'WARNING', title: 'x' } as never),
        ).rejects.toMatchObject({
          constructor: ForbiddenException,
          response: { code: VEHICLE_NOTICE_ERROR_CODES.WRITE_FORBIDDEN },
        });
        expect(tx.vehicleNotice.create).not.toHaveBeenCalled();
      },
    );
  });

  describe('update', () => {
    it('edits an open warning and audits the change', async () => {
      const { service, tx } = buildService();
      const before = noticeRow({ type: VehicleNoticeType.WARNING });
      tx.vehicleNotice.findFirst.mockResolvedValue(before);
      tx.vehicleNotice.update.mockResolvedValue({ ...before, title: 'New' });

      const result = await service.update(vehicleId, noticeId, {
        title: ' New ',
      });

      expect(tx.vehicleNotice.update.mock.calls[0][0].data).toEqual({
        title: 'New',
      });
      expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
      expect(result.title).toBe('New');
    });

    it('rejects editing a campaign with 422', async () => {
      const { service, tx } = buildService();
      tx.vehicleNotice.findFirst.mockResolvedValue(noticeRow());

      await expect(
        service.update(vehicleId, noticeId, { title: 'x' }),
      ).rejects.toMatchObject({
        constructor: UnprocessableEntityException,
        response: { code: VEHICLE_NOTICE_ERROR_CODES.NOT_EDITABLE },
      });
    });

    it('throws NotFound for an unknown notice', async () => {
      const { service, tx } = buildService();
      tx.vehicleNotice.findFirst.mockResolvedValue(null);

      await expect(
        service.update(vehicleId, noticeId, { title: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('resolve', () => {
    it('marks a campaign done and links the workshop order of the same vehicle', async () => {
      const { service, tx } = buildService('ADMIN');
      const before = noticeRow();
      tx.vehicleNotice.findFirst
        .mockResolvedValueOnce(before)
        .mockResolvedValueOnce({
          ...before,
          status: VehicleNoticeStatus.DONE,
          resolved_workshop_order_id: 'order-1',
        });
      tx.workshopOrder.findFirst.mockResolvedValue({ vehicle_id: vehicleId });
      tx.vehicleNotice.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.resolve(
        vehicleId,
        noticeId,
        {
          status: 'DONE',
          workshop_order_id: 'order-1',
        } as never,
        ['site-1'],
      );

      expect(tx.vehicleNotice.updateMany.mock.calls[0][0].data).toMatchObject({
        status: VehicleNoticeStatus.DONE,
        resolved_by_user_id: 'user-1',
        resolved_workshop_order_id: 'order-1',
      });
      expect(tx.workshopOrder.findFirst.mock.calls[0][0].where.site_id).toEqual(
        {
          in: ['site-1'],
        },
      );
      expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
      expect(result.status).toBe('DONE');
      expect(result.workshop_order_id).toBe('order-1');
    });

    it('rejects an order of another vehicle with 422', async () => {
      const { service, tx } = buildService();
      tx.vehicleNotice.findFirst.mockResolvedValue(noticeRow());
      tx.workshopOrder.findFirst.mockResolvedValue({ vehicle_id: 'other' });

      await expect(
        service.resolve(
          vehicleId,
          noticeId,
          {
            status: 'DONE',
            workshop_order_id: 'order-1',
          } as never,
          ['site-1'],
        ),
      ).rejects.toMatchObject({
        constructor: UnprocessableEntityException,
        response: { code: VEHICLE_NOTICE_ERROR_CODES.ORDER_VEHICLE_MISMATCH },
      });
      expect(tx.vehicleNotice.updateMany).not.toHaveBeenCalled();
    });

    it('rejects dismissing with an order link with 422', async () => {
      const { service } = buildService();

      await expect(
        service.resolve(
          vehicleId,
          noticeId,
          {
            status: 'DISMISSED',
            workshop_order_id: 'order-1',
          } as never,
          ['site-1'],
        ),
      ).rejects.toMatchObject({
        response: { code: VEHICLE_NOTICE_ERROR_CODES.DISMISS_WITH_ORDER },
      });
    });

    it('rejects an already resolved notice with 409', async () => {
      const { service, tx } = buildService();
      tx.vehicleNotice.findFirst.mockResolvedValue(
        noticeRow({ status: VehicleNoticeStatus.DONE }),
      );

      await expect(
        service.resolve(vehicleId, noticeId, { status: 'DONE' } as never, [
          'site-1',
        ]),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('rejects a lost race with 409', async () => {
      const { service, tx } = buildService();
      tx.vehicleNotice.findFirst.mockResolvedValue(noticeRow());
      tx.vehicleNotice.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.resolve(
          vehicleId,
          noticeId,
          { status: 'DISMISSED', resolution_reason: 'OTHER_DEALER' } as never,
          ['site-1'],
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('links no order when the caller sends an explicit null, even for a planned notice', async () => {
      const { service, tx } = buildService('ADMIN');
      const before = noticeRow({ resolved_workshop_order_id: 'order-9' });
      tx.vehicleNotice.findFirst
        .mockResolvedValueOnce(before)
        .mockResolvedValueOnce({
          ...before,
          status: VehicleNoticeStatus.DONE,
          resolved_workshop_order_id: null,
        });
      tx.vehicleNotice.updateMany.mockResolvedValue({ count: 1 });

      await service.resolve(
        vehicleId,
        noticeId,
        {
          status: 'DONE',
          workshop_order_id: null,
          resolution_reason: 'VEHICLE_SOLD',
        } as never,
        ['site-1'],
      );

      expect(tx.workshopOrder.findFirst).not.toHaveBeenCalled();
      expect(
        tx.vehicleNotice.updateMany.mock.calls[0][0].data
          .resolved_workshop_order_id,
      ).toBeNull();
    });
  });

  describe('resolve reason', () => {
    const reasonRequired = {
      response: { code: VEHICLE_NOTICE_ERROR_CODES.RESOLUTION_REASON_REQUIRED },
    };

    it.each([
      ['dismissing', { status: 'DISMISSED' }],
      ['done without an order', { status: 'DONE', workshop_order_id: null }],
      ['done with the default status and no planned order', { status: 'DONE' }],
    ])('requires a reason when %s', async (_name, dto) => {
      const { service, tx } = buildService('ADMIN');
      tx.vehicleNotice.findFirst.mockResolvedValue(noticeRow());

      await expect(
        service.resolve(vehicleId, noticeId, dto as never, ['site-1']),
      ).rejects.toMatchObject(reasonRequired);
      expect(tx.vehicleNotice.updateMany).not.toHaveBeenCalled();
    });

    it('stores reason and trimmed note when dismissing and writes them to the audit', async () => {
      const { service, tx } = buildService('ADMIN');
      const before = noticeRow();
      tx.vehicleNotice.findFirst
        .mockResolvedValueOnce(before)
        .mockResolvedValueOnce({
          ...before,
          status: VehicleNoticeStatus.DISMISSED,
          resolution_reason: 'NOT_AFFECTED',
          resolution_note: 'Hersteller bestätigt',
        });
      tx.vehicleNotice.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.resolve(
        vehicleId,
        noticeId,
        {
          status: 'DISMISSED',
          resolution_reason: 'NOT_AFFECTED',
          resolution_note: 'Hersteller bestätigt',
        } as never,
        ['site-1'],
      );

      expect(tx.vehicleNotice.updateMany.mock.calls[0][0]).toMatchObject({
        where: { tenant_id: tenantId },
        data: {
          resolution_reason: 'NOT_AFFECTED',
          resolution_note: 'Hersteller bestätigt',
        },
      });
      expect(tx.auditLog.create.mock.calls[0][0].data.after).toMatchObject({
        resolution_reason: 'NOT_AFFECTED',
        resolution_note: 'Hersteller bestätigt',
      });
      expect(result.resolution_reason).toBe('NOT_AFFECTED');
    });

    it('stores no reason or note when an order did the work', async () => {
      const { service, tx } = buildService('ADMIN');
      const before = noticeRow();
      tx.vehicleNotice.findFirst
        .mockResolvedValueOnce(before)
        .mockResolvedValueOnce({ ...before, status: VehicleNoticeStatus.DONE });
      tx.workshopOrder.findFirst.mockResolvedValue({ vehicle_id: vehicleId });
      tx.vehicleNotice.updateMany.mockResolvedValue({ count: 1 });

      await service.resolve(
        vehicleId,
        noticeId,
        {
          status: 'DONE',
          workshop_order_id: 'order-1',
          resolution_reason: 'OTHER',
          resolution_note: 'x',
        } as never,
        ['site-1'],
      );

      expect(tx.vehicleNotice.updateMany.mock.calls[0][0].data).toMatchObject({
        resolution_reason: null,
        resolution_note: null,
      });
    });
  });

  it.each([
    [
      'create',
      (service: VehicleNoticeService) =>
        service.create(vehicleId, { type: 'REMARK', title: 'x' } as never),
    ],
    [
      'update',
      (service: VehicleNoticeService) =>
        service.update(vehicleId, noticeId, { title: 'x' }),
    ],
    [
      'resolve',
      (service: VehicleNoticeService) =>
        service.resolve(vehicleId, noticeId, { status: 'DONE' } as never, [
          'site-1',
        ]),
    ],
  ])('rejects a non-writer role on %s with 403', async (_name, call) => {
    const { service } = buildService('TECH');

    await expect(call(service)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
