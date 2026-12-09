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
      findPickerlCandidates: jest.fn(),
      findOpenPickerlOrders: jest.fn(),
      findPickerlContactLogs: jest.fn().mockResolvedValue([]),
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

    describe('follow-up (AUT-1813)', () => {
      const contactLog = (followUp: string | null, note: string | null) => ({
        vehicle_id: 'vehicle-overdue',
        due_month: '2025-08',
        contacted_at: new Date('2026-10-01T08:00:00.000Z'),
        created_at: new Date('2026-10-01T08:00:00.000Z'),
        channel: 'PHONE',
        outcome: null,
        note,
        follow_up_on: followUp ? new Date(`${followUp}T00:00:00.000Z`) : null,
        actor_member: null,
      });
      const scope = { tenantId, authorizedSiteIds: [siteId] };

      it('exposes note and follow-up day of the latest contact', async () => {
        persistence.findPickerlCandidates.mockResolvedValue([overdueVehicle]);
        persistence.findPickerlContactLogs.mockResolvedValue([
          contactLog('2026-10-20', 'Kunde ruft nach dem Urlaub zurück'),
        ]);

        const [row] = await service.listDue({}, scope, today);

        expect(row.last_contact_note).toBe('Kunde ruft nach dem Urlaub zurück');
        expect(row.follow_up_on).toBe('2026-10-20');
      });

      it('filters follow-up due: day <= today in Vienna, others and rows without follow-up drop out', async () => {
        persistence.findPickerlCandidates.mockResolvedValue([overdueVehicle]);

        persistence.findPickerlContactLogs.mockResolvedValue([contactLog('2026-10-13', null)]);
        await expect(
          service.listDue({ followUp: 'due' }, scope, today),
        ).resolves.toHaveLength(1);

        persistence.findPickerlContactLogs.mockResolvedValue([contactLog('2026-10-14', null)]);
        await expect(
          service.listDue({ followUp: 'due' }, scope, today),
        ).resolves.toHaveLength(0);

        persistence.findPickerlContactLogs.mockResolvedValue([contactLog(null, 'x')]);
        await expect(
          service.listDue({ followUp: 'due' }, scope, today),
        ).resolves.toHaveLength(0);
      });

      it('uses the Vienna day at the UTC midnight boundary', async () => {
        persistence.findPickerlCandidates.mockResolvedValue([overdueVehicle]);
        persistence.findPickerlContactLogs.mockResolvedValue([contactLog('2026-10-14', null)]);
        // 22:30 UTC on 13.10. is already 14.10. in Vienna (UTC+2).
        const lateEvening = new Date('2026-10-13T22:30:00.000Z');

        await expect(
          service.listDue({ followUp: 'due' }, scope, lateEvening),
        ).resolves.toHaveLength(1);
      });
    });
  });

  describe('recordContact follow-up (AUT-1813)', () => {
    const contactScope = { tenantId, userId: null };

    beforeEach(() => {
      prisma.vehicle.findFirst.mockResolvedValue({
        ...overdueVehicle,
        customer_id: null,
      });
      prisma.$transaction.mockImplementation(
        (fn: (tx: unknown) => Promise<unknown>) =>
          fn({
            pickerlContactLog: {
              create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
                Promise.resolve({
                  ...data,
                  created_at: new Date(),
                  contacted_at: new Date(),
                }),
              ),
            },
          }),
      );
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('rejects a follow-up date in the past with PICKERL_FOLLOW_UP_IN_PAST', async () => {
      jest.useFakeTimers({ now: new Date('2026-10-13T12:00:00.000Z') });

      await expect(
        service.recordContact(
          'vehicle-overdue',
          { no_consent_reason: 'CUSTOMER_CALLED', follow_up_on: '2026-10-12' },
          contactScope,
        ),
      ).rejects.toMatchObject({
        response: { code: 'PICKERL_FOLLOW_UP_IN_PAST' },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects an impossible calendar date', async () => {
      await expect(
        service.recordContact(
          'vehicle-overdue',
          { no_consent_reason: 'CUSTOMER_CALLED', follow_up_on: '2099-02-31' },
          contactScope,
        ),
      ).rejects.toMatchObject({
        response: { code: 'PICKERL_FOLLOW_UP_IN_PAST' },
      });
    });

    it('stores note and a follow-up of today or later, scoped by tenant', async () => {
      jest.useFakeTimers({ now: new Date('2026-10-13T12:00:00.000Z') });

      const result = await service.recordContact(
        'vehicle-overdue',
        {
          no_consent_reason: 'CUSTOMER_CALLED',
          note: 'Nach dem Urlaub anrufen',
          follow_up_on: '2026-10-13',
        },
        contactScope,
      );

      expect(result.note).toBe('Nach dem Urlaub anrufen');
      expect(result.follow_up_on).toBe('2026-10-13');
      expect(auditService.recordTenantMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          after: expect.objectContaining({
            note: 'Nach dem Urlaub anrufen',
            follow_up_on: '2026-10-13',
          }),
        }),
        expect.anything(),
      );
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
