import type { VehiclePersistenceService } from './vehicle-persistence.service.js';
import { VehiclePickerlDueService } from './vehicle-pickerl-due.service.js';

describe('VehiclePickerlDueService', () => {
  const tenantId = 'tenant-1';
  const siteId = 'site-1';
  const today = new Date('2026-10-13T12:00:00.000Z');
  let persistence: {
    findPickerlContactDueMonths: jest.Mock;
    findPickerlDueRankedPage: jest.Mock;
    findPickerlVehiclesByIds: jest.Mock;
    findOpenPickerlOrders: jest.Mock;
    findPickerlContactLogs: jest.Mock;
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
      findPickerlContactDueMonths: jest.fn().mockResolvedValue([]),
      findPickerlDueRankedPage: jest.fn(),
      findPickerlVehiclesByIds: jest.fn().mockResolvedValue([]),
      findOpenPickerlOrders: jest.fn(),
      findPickerlContactLogs: jest.fn().mockResolvedValue([]),
    };
    pickerlBarriers = {
      loadBarrierFlagsByVehicleIds: jest.fn().mockResolvedValue(new Map()),
    };
    customerConsent = {
      loadPhonePickerlConsentByCustomerIds: jest
        .fn()
        .mockResolvedValue(new Map()),
      revokePhonePickerlConsents: jest.fn(),
    };
    auditService = {
      recordTenantMutation: jest.fn(),
    };
    prisma = {
      vehicle: { findFirst: jest.fn() },
      tenantMember: { findFirst: jest.fn() },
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

  const scope = { tenantId, authorizedSiteIds: [siteId] };
  const page = { offset: 0, limit: 25 };

  describe('listDuePage', () => {
    it('ranks, filters and counts in the database and loads only the page vehicles', async () => {
      persistence.findPickerlDueRankedPage.mockResolvedValue({
        ids: ['vehicle-unknown', 'vehicle-overdue'],
        total: 80,
      });
      persistence.findPickerlVehiclesByIds.mockResolvedValue([
        overdueVehicle,
        unknownVehicle,
      ]);

      const { rows, total } = await service.listDuePage(
        { window: 30, status: 'UNKNOWN', contacted: 'no', contactedDays: 7 },
        scope,
        today,
        page,
      );

      expect(persistence.findPickerlContactDueMonths).toHaveBeenCalledWith(
        tenantId,
      );
      expect(persistence.findPickerlDueRankedPage).toHaveBeenCalledWith(
        tenantId,
        {
          today,
          windowEndDate: new Date('2026-11-12T23:59:59.999Z'),
          status: 'UNKNOWN',
          contacted: 'no',
          contactedDays: 7,
          search: null,
          contactedDueMonths: [],
        },
        page,
      );
      expect(persistence.findPickerlVehiclesByIds).toHaveBeenCalledWith(
        tenantId,
        ['vehicle-unknown', 'vehicle-overdue'],
      );
      expect(total).toBe(80);
      expect(rows.map((row) => row.id)).toEqual([
        'vehicle-unknown',
        'vehicle-overdue',
      ]);
    });

    it('keeps the database order and strips identity state and persisted due columns', async () => {
      persistence.findPickerlDueRankedPage.mockResolvedValue({
        ids: ['vehicle-overdue', 'vehicle-unknown'],
        total: 2,
      });
      persistence.findPickerlVehiclesByIds.mockResolvedValue([
        {
          ...unknownVehicle,
          pickerl_record_month_idx: null,
          pickerl_forced_unknown: false,
          pickerl_due_idx_legacy: null,
          pickerl_due_idx_kfg42: null,
        },
        {
          ...overdueVehicle,
          pickerl_record_month_idx: 2025 * 12 + 7,
          pickerl_forced_unknown: false,
          pickerl_due_idx_legacy: 2025 * 12 + 7,
          pickerl_due_idx_kfg42: 2025 * 12 + 7,
        },
      ]);

      const { rows } = await service.listDuePage({}, scope, today, page);

      expect(rows.map((row) => row.id)).toEqual([
        'vehicle-overdue',
        'vehicle-unknown',
      ]);
      expect(rows[0].pickerl_due.status).toBe('OVERDUE');
      expect(rows[1].pickerl_due.status).toBe('UNKNOWN');
      expect(rows[0]).not.toHaveProperty('identity_resolution_generation');
      expect(rows[0]).not.toHaveProperty('identity_resolution_token');
      expect(rows[0]).not.toHaveProperty('pickerl_record_month_idx');
      expect(rows[0]).not.toHaveProperty('pickerl_forced_unknown');
      expect(rows[0]).not.toHaveProperty('pickerl_due_idx_legacy');
      expect(rows[0]).not.toHaveProperty('pickerl_due_idx_kfg42');
    });

    it('passes the search clause to the ranking and reads contact months only for a contact filter', async () => {
      persistence.findPickerlDueRankedPage.mockResolvedValue({
        ids: [],
        total: 0,
      });

      await service.listDuePage({ search: 'W-1' }, scope, today, page);

      expect(persistence.findPickerlContactDueMonths).not.toHaveBeenCalled();
      expect(persistence.findPickerlDueRankedPage).toHaveBeenCalledWith(
        tenantId,
        expect.objectContaining({
          search: expect.objectContaining({ OR: expect.any(Array) }),
        }),
        page,
      );
    });
  });

  describe('listDueAll', () => {
    it('loads every batch until the total is reached', async () => {
      persistence.findPickerlDueRankedPage
        .mockResolvedValueOnce({ ids: ['vehicle-overdue'], total: 501 })
        .mockResolvedValueOnce({ ids: ['vehicle-unknown'], total: 501 });
      persistence.findPickerlVehiclesByIds
        .mockResolvedValueOnce([overdueVehicle])
        .mockResolvedValueOnce([unknownVehicle]);

      const rows = await service.listDueAll({}, scope, today);

      expect(persistence.findPickerlDueRankedPage).toHaveBeenNthCalledWith(
        2,
        tenantId,
        expect.anything(),
        { offset: 500, limit: 500 },
      );
      expect(rows.map((row) => row.id)).toEqual([
        'vehicle-overdue',
        'vehicle-unknown',
      ]);
    });

    it('returns an empty export for an empty list', async () => {
      persistence.findPickerlDueRankedPage.mockResolvedValue({
        ids: [],
        total: 0,
      });

      await expect(service.listDueAll({}, scope, today)).resolves.toEqual([]);
    });
  });

  describe('attachOpenOrders', () => {
    const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

    it('attaches the newest open order per vehicle', async () => {
      persistence.findOpenPickerlOrders.mockResolvedValue([
        { id: 'order-new', order_number: 'WO-2', vehicle_id: 'c' },
        { id: 'order-old', order_number: 'WO-1', vehicle_id: 'c' },
      ]);

      const data = await service.attachOpenOrders(rows, {
        tenantId,
        activeSiteId: siteId,
      });

      expect(persistence.findOpenPickerlOrders).toHaveBeenCalledWith(
        tenantId,
        siteId,
        ['a', 'b', 'c'],
      );
      expect(data[2]).toEqual({
        id: 'c',
        open_pickerl_order: { id: 'order-new', order_number: 'WO-2' },
      });
      expect(data[0].open_pickerl_order).toBeNull();
    });

    it('does not look up open orders without an active site', async () => {
      const data = await service.attachOpenOrders(rows, {
        tenantId,
        activeSiteId: null,
      });

      expect(persistence.findOpenPickerlOrders).not.toHaveBeenCalled();
      expect(data.map((row) => row.open_pickerl_order)).toEqual([
        null,
        null,
        null,
      ]);
    });

    it('does not look up open orders for an empty page', async () => {
      await expect(
        service.attachOpenOrders([], { tenantId, activeSiteId: siteId }),
      ).resolves.toEqual([]);

      expect(persistence.findOpenPickerlOrders).not.toHaveBeenCalled();
    });
  });
});
