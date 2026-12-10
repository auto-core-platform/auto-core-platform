import type { VehiclePersistenceService } from './vehicle-persistence.service.js';
import { VehiclePickerlDueService } from './vehicle-pickerl-due.service.js';

describe('VehiclePickerlDueService', () => {
  const tenantId = 'tenant-1';
  const siteId = 'site-1';
  const today = new Date('2026-10-13T12:00:00.000Z');
  let persistence: {
    findPickerlCandidates: jest.Mock;
    findOpenPickerlOrders: jest.Mock;
    findPickerlContactLogs: jest.Mock;
    findPickerlHiddenVehicles: jest.Mock;
  };
  let service: VehiclePickerlDueService;
  let pickerlBarriers: {
    loadBarrierFlagsByVehicleIds: jest.Mock;
  };
  let customerConsent: {
    loadPhonePickerlConsentByCustomerIds: jest.Mock;
    revokePhonePickerlConsents: jest.Mock;
  };
  let auditService: {
    recordTenantMutation: jest.Mock;
  };
  let prisma: {
    vehicle: { findFirst: jest.Mock };
    tenantMember: { findFirst: jest.Mock };
    pickerlHiddenVehicle: {
      upsert: jest.Mock;
      findFirst: jest.Mock;
      deleteMany: jest.Mock;
    };
    $transaction: jest.Mock;
  };

  const overdueVehicle = {
    id: 'vehicle-overdue',
    make: 'Audi',
    model: 'A4',
    plate: 'W-1',
    vin: null,
    inventory_role: 'CUSTOMER',
    first_registration_date: new Date('2015-03-01T00:00:00.000Z'),
    identity_resolution_generation: 'generation-1',
    identity_resolution_token: 'token-1',
    customer: null,
    inspection_records: [
      {
        inspected_on: new Date('2024-09-01T00:00:00.000Z'),
        plaketten_valid_until_year: 2025,
        plaketten_valid_until_month: 8,
      },
    ],
  };

  const unknownVehicle = {
    ...overdueVehicle,
    id: 'vehicle-unknown',
    first_registration_date: null,
    inspection_records: [],
  };

  beforeEach(() => {
    persistence = {
      findPickerlCandidates: jest.fn(),
      findOpenPickerlOrders: jest.fn(),
      findPickerlContactLogs: jest.fn().mockResolvedValue([]),
      findPickerlHiddenVehicles: jest.fn().mockResolvedValue([]),
    };
    pickerlBarriers = {
      loadBarrierFlagsByVehicleIds: jest.fn().mockResolvedValue(new Map()),
    };
    customerConsent = {
      loadPhonePickerlConsentByCustomerIds: jest.fn().mockResolvedValue(new Map()),
      revokePhonePickerlConsents: jest.fn(),
    };
    auditService = {
      recordTenantMutation: jest.fn(),
    };
    prisma = {
      vehicle: { findFirst: jest.fn() },
      tenantMember: { findFirst: jest.fn() },
      pickerlHiddenVehicle: {
        upsert: jest.fn(),
        findFirst: jest.fn(),
        deleteMany: jest.fn(),
      },
      $transaction: jest.fn(),
    };
    service = new VehiclePickerlDueService(
      persistence as unknown as VehiclePersistenceService,
      pickerlBarriers as never,
      prisma as never,
      customerConsent as never,
      auditService as never,
    );
  });

  describe('listDue', () => {
    it('loads candidates through the tenant-scoped customer where clause', async () => {
      persistence.findPickerlCandidates.mockResolvedValue([]);

      await service.listDue({}, { tenantId, authorizedSiteIds: [siteId] }, today);

      expect(persistence.findPickerlCandidates).toHaveBeenCalledWith({
        tenant_id: tenantId,
        inventory_role: 'CUSTOMER',
      });
    });

    it('orders overdue vehicles before unknown ones and strips identity resolution state', async () => {
      persistence.findPickerlCandidates.mockResolvedValue([
        unknownVehicle,
        overdueVehicle,
      ]);

      const rows = await service.listDue(
        {},
        { tenantId, authorizedSiteIds: [siteId] },
        today,
      );

      expect(rows.map((row) => row.id)).toEqual([
        'vehicle-overdue',
        'vehicle-unknown',
      ]);
      expect(rows[0].pickerl_due.status).toBe('OVERDUE');
      expect(rows[0]).not.toHaveProperty('identity_resolution_generation');
      expect(rows[0]).not.toHaveProperty('identity_resolution_token');
    });

    it('keeps only rows matching the requested status', async () => {
      persistence.findPickerlCandidates.mockResolvedValue([
        unknownVehicle,
        overdueVehicle,
      ]);

      const rows = await service.listDue(
        { status: 'UNKNOWN' },
        { tenantId, authorizedSiteIds: [siteId] },
        today,
      );

      expect(rows.map((row) => row.id)).toEqual(['vehicle-unknown']);
    });
  });

  describe('hidden vehicles (AUT-1810)', () => {
    const scope = { tenantId, authorizedSiteIds: [siteId] };
    const hiddenRow = {
      vehicle_id: 'vehicle-overdue',
      reason: 'DEREGISTERED',
      note: 'abgemeldet',
      due_month: '2025-08',
      customer_id: null,
      hidden_at: new Date('2026-10-01T08:00:00.000Z'),
      hidden_by_member: {
        user: { firstName: 'Anna', lastName: 'Berger', email: 'a@example.test' },
      },
    };

    beforeEach(() => {
      persistence.findPickerlCandidates.mockResolvedValue([
        overdueVehicle,
        unknownVehicle,
      ]);
    });

    it('leaves hidden vehicles out of the default list and the export rows', async () => {
      persistence.findPickerlHiddenVehicles.mockResolvedValue([hiddenRow]);

      const rows = await service.listDue({}, scope, today);

      expect(persistence.findPickerlHiddenVehicles).toHaveBeenCalledWith(
        tenantId,
        ['vehicle-overdue', 'vehicle-unknown'],
      );
      expect(rows.map((row) => row.id)).toEqual(['vehicle-unknown']);
    });

    it('lists only hidden vehicles with reason and actor for hidden=only', async () => {
      persistence.findPickerlHiddenVehicles.mockResolvedValue([hiddenRow]);

      const rows = await service.listDue({ hidden: 'only' }, scope, today);

      expect(rows.map((row) => row.id)).toEqual(['vehicle-overdue']);
      expect(rows[0].pickerl_hidden).toEqual({
        reason: 'DEREGISTERED',
        note: 'abgemeldet',
        hidden_at: '2026-10-01T08:00:00.000Z',
        hidden_by: 'Anna Berger',
      });
    });

    it('shows the vehicle again after a new plaque moved the due month', async () => {
      persistence.findPickerlHiddenVehicles.mockResolvedValue([
        { ...hiddenRow, due_month: '2024-08' },
      ]);

      const visible = await service.listDue({}, scope, today);
      const hidden = await service.listDue({ hidden: 'only' }, scope, today);

      expect(visible.map((row) => row.id)).toContain('vehicle-overdue');
      expect(hidden).toEqual([]);
    });

    it('shows the vehicle again after a keeper change', async () => {
      persistence.findPickerlHiddenVehicles.mockResolvedValue([
        { ...hiddenRow, customer_id: 'customer-old' },
      ]);

      const visible = await service.listDue({}, scope, today);

      expect(visible.map((row) => row.id)).toContain('vehicle-overdue');
    });

    it('hides a vehicle tenant-scoped with reason, due month and actor, and audits it', async () => {
      prisma.vehicle.findFirst.mockResolvedValue(overdueVehicle);
      prisma.tenantMember.findFirst.mockResolvedValue({
        id: 'member-1',
        user: { firstName: 'Anna', lastName: 'Berger', email: 'a@example.test' },
      });
      prisma.$transaction.mockImplementation(
        async (callback: (tx: unknown) => unknown) =>
          callback({ pickerlHiddenVehicle: prisma.pickerlHiddenVehicle }),
      );
      prisma.pickerlHiddenVehicle.upsert.mockImplementation(
        async (args: { create: Record<string, unknown> }) => ({
          ...args.create,
          vehicle_id: 'vehicle-overdue',
          hidden_by_member_id: 'member-1',
        }),
      );

      const result = await service.hideVehicle(
        'vehicle-overdue',
        { reason: 'SOLD_OR_OTHER_KEEPER', note: 'verkauft' },
        { tenantId, userId: 'uid-1' },
      );

      expect(prisma.vehicle.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'vehicle-overdue', tenant_id: tenantId },
        }),
      );
      const upsert = prisma.pickerlHiddenVehicle.upsert.mock.calls[0][0];
      expect(upsert.where).toEqual({
        tenant_id_vehicle_id: {
          tenant_id: tenantId,
          vehicle_id: 'vehicle-overdue',
        },
      });
      expect(upsert.create).toMatchObject({
        tenant_id: tenantId,
        reason: 'SOLD_OR_OTHER_KEEPER',
        note: 'verkauft',
        due_month: '2025-08',
        customer_id: null,
        hidden_by_member_id: 'member-1',
      });
      expect(auditService.recordTenantMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'PickerlHiddenVehicle',
          source: 'PICKERL_HIDE',
        }),
        expect.anything(),
      );
      expect(result).toMatchObject({
        reason: 'SOLD_OR_OTHER_KEEPER',
        note: 'verkauft',
        hidden_by: 'Anna Berger',
      });
    });

    it('rejects hiding a vehicle of another tenant with 404', async () => {
      prisma.vehicle.findFirst.mockResolvedValue(null);

      await expect(
        service.hideVehicle(
          'foreign',
          { reason: 'OTHER_WORKSHOP' },
          { tenantId, userId: 'uid-1' },
        ),
      ).rejects.toThrow('Vehicle not found.');
      expect(prisma.pickerlHiddenVehicle.upsert).not.toHaveBeenCalled();
    });

    it('un-hides tenant-scoped and answers 404 when the vehicle is not hidden', async () => {
      prisma.pickerlHiddenVehicle.findFirst.mockResolvedValueOnce({
        id: 'hide-1',
      });
      await service.unhideVehicle('vehicle-overdue', { tenantId });
      expect(prisma.pickerlHiddenVehicle.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: tenantId, vehicle_id: 'vehicle-overdue' },
        }),
      );
      expect(prisma.pickerlHiddenVehicle.deleteMany).toHaveBeenCalledWith({
        where: { tenant_id: tenantId, id: 'hide-1' },
      });

      prisma.pickerlHiddenVehicle.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.unhideVehicle('vehicle-overdue', { tenantId }),
      ).rejects.toThrow('Vehicle is not hidden.');
    });
  });

  describe('findDuePage', () => {
    const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

    it('returns the requested page with the newest open order per vehicle', async () => {
      persistence.findOpenPickerlOrders.mockResolvedValue([
        { id: 'order-new', order_number: 'WO-2', vehicle_id: 'c' },
        { id: 'order-old', order_number: 'WO-1', vehicle_id: 'c' },
      ]);

      const result = await service.findDuePage(
        rows,
        { page: 2, pageSize: 2 },
        { tenantId, activeSiteId: siteId },
      );

      expect(persistence.findOpenPickerlOrders).toHaveBeenCalledWith(
        tenantId,
        siteId,
        ['c'],
      );
      expect(result).toEqual({
        data: [
          {
            id: 'c',
            open_pickerl_order: { id: 'order-new', order_number: 'WO-2' },
          },
        ],
        meta: { total: 3, page: 2, pageSize: 2, pageCount: 2 },
      });
    });

    it('does not look up open orders without an active site', async () => {
      const result = await service.findDuePage(
        rows,
        { page: 1, pageSize: 2 },
        { tenantId, activeSiteId: null },
      );

      expect(persistence.findOpenPickerlOrders).not.toHaveBeenCalled();
      expect(result.data).toEqual([
        { id: 'a', open_pickerl_order: null },
        { id: 'b', open_pickerl_order: null },
      ]);
    });

    it('does not look up open orders for an empty page', async () => {
      const result = await service.findDuePage(
        rows,
        { page: 5, pageSize: 2 },
        { tenantId, activeSiteId: siteId },
      );

      expect(persistence.findOpenPickerlOrders).not.toHaveBeenCalled();
      expect(result.data).toEqual([]);
      expect(result.meta).toEqual({ total: 3, page: 5, pageSize: 2, pageCount: 2 });
    });
  });
});
