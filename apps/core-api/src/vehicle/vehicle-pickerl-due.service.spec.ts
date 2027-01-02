import type { VehiclePersistenceService } from './vehicle-persistence.service.js';
import { VehiclePickerlDueService } from './vehicle-pickerl-due.service.js';

describe('VehiclePickerlDueService', () => {
  const tenantId = 'tenant-1';
  const siteId = 'site-1';
  const today = new Date('2026-10-13T12:00:00.000Z');
  let persistence: {
    findPickerlContactDueMonths: jest.Mock;
    findPickerlFollowUpDueMatches: jest.Mock;
    findPhoneConsentCandidateVehicles: jest.Mock;
    findPickerlDueRankedPage: jest.Mock;
    findPickerlVehiclesByIds: jest.Mock;
    findOpenPickerlOrders: jest.Mock;
    findPickerlContactLogs: jest.Mock;
    findPickerlHiddenVehicles: jest.Mock;
    findPickerlHiddenRows: jest.Mock;
  };
  let service: VehiclePickerlDueService;
  let pickerlBarriers: {
    loadBarrierFlagsByVehicleIds: jest.Mock;
  };
  let customerConsent: {
    loadPhoneConsentBySite: jest.Mock;
    loadPhoneContactStateBySite: jest.Mock;
    revokePhonePickerlConsents: jest.Mock;
  };
  let auditService: {
    recordTenantMutation: jest.Mock;
  };
  let contactHints: { loadHints: jest.Mock };
  let prisma: {
    legalEntity: { findMany: jest.Mock<any> };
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
      findPickerlContactDueMonths: jest.fn().mockResolvedValue([]),
      findPickerlFollowUpDueMatches: jest.fn().mockResolvedValue([]),
      findPhoneConsentCandidateVehicles: jest.fn().mockResolvedValue([]),
      findPickerlDueRankedPage: jest.fn(),
      findPickerlVehiclesByIds: jest.fn().mockResolvedValue([]),
      findOpenPickerlOrders: jest.fn(),
      findPickerlContactLogs: jest.fn().mockResolvedValue([]),
      findPickerlHiddenVehicles: jest.fn().mockResolvedValue([]),
      findPickerlHiddenRows: jest.fn().mockResolvedValue([]),
    };
    pickerlBarriers = {
      loadBarrierFlagsByVehicleIds: jest.fn().mockResolvedValue(new Map()),
    };
    customerConsent = {
      loadPhoneContactStateBySite: jest
        .fn()
        .mockImplementation(async (_tenant, rows) =>
          (rows as unknown[]).map(() => 'UNKNOWN'),
        ),
      loadPhoneConsentBySite: jest
        .fn()
        .mockImplementation(async (_tenant, rows) =>
          (rows as unknown[]).map(() => false),
        ),
      revokePhonePickerlConsents: jest.fn(),
    };
    auditService = {
      recordTenantMutation: jest.fn(),
    };
    prisma = {
      legalEntity: {
        findMany: jest.fn().mockResolvedValue([{ country_iso: 'AT' }]),
      },
      vehicle: { findFirst: jest.fn() },
      tenantMember: { findFirst: jest.fn() },
      pickerlHiddenVehicle: {
        upsert: jest.fn(),
        findFirst: jest.fn(),
        deleteMany: jest.fn(),
      },
      $transaction: jest.fn(),
    };
    contactHints = {
      loadHints: jest
        .fn()
        .mockImplementation(async (_tenant, rows) =>
          (rows as unknown[]).map(() => null),
        ),
    };
    service = new VehiclePickerlDueService(
      persistence as unknown as VehiclePersistenceService,
      pickerlBarriers as never,
      prisma as never,
      customerConsent as never,
      auditService as never,
      contactHints as never,
    );
  });

  const scope = {
    tenantId,
    authorizedSiteIds: [siteId],
    activeSiteId: siteId,
  };
  const page = { offset: 0, limit: 25 };

  describe('listDuePage', () => {
    // The row carries the reason twice; the embedded customer must follow the hint's permission check (AUT-3681).
    it.each<[string, string | null]>([
      ['removes', null],
      ['keeps', 'Zahlungsausfall'],
    ])(
      '%s the block reason of the embedded customer as the hint says',
      async (_name, reason) => {
        persistence.findPickerlDueRankedPage.mockResolvedValue({
          ids: ['vehicle-overdue'],
          total: 1,
        });
        persistence.findPickerlVehiclesByIds.mockResolvedValue([
          {
            ...overdueVehicle,
            customer_id: 'customer-1',
            customer: { id: 'customer-1', block_reason: 'Zahlungsausfall' },
          },
        ]);
        contactHints.loadHints.mockResolvedValue([
          { block_level: 'ALL', block_reason: reason, do_not_contact: false },
        ]);

        const { rows } = await service.listDuePage({}, scope, today, page);

        expect(rows[0]).toMatchObject({
          customer: { id: 'customer-1', block_reason: reason },
          customer_hint: { block_reason: reason },
        });
      },
    );

    it('passes exclude_unknown on to the ranking (AUT-1811)', async () => {
      persistence.findPickerlDueRankedPage.mockResolvedValue({
        ids: [],
        total: 0,
      });
      persistence.findPickerlVehiclesByIds.mockResolvedValue([]);

      await service.listDuePage(
        { exclude_unknown: 'true' },
        scope,
        today,
        page,
      );

      expect(persistence.findPickerlDueRankedPage).toHaveBeenCalledWith(
        tenantId,
        expect.objectContaining({ excludeUnknown: true }),
        page,
      );
    });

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
          excludeUnknown: false,
          contacted: 'no',
          contactedDays: 7,
          search: null,
          contactedDueMonths: [],
          hiddenVehicles: [],
          huAu: false,
          onlyHidden: false,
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

      beforeEach(() => {
        persistence.findPickerlDueRankedPage.mockResolvedValue({
          ids: ['vehicle-overdue'],
          total: 1,
        });
        persistence.findPickerlVehiclesByIds.mockResolvedValue([
          overdueVehicle,
        ]);
      });

      it('exposes note and follow-up day of the latest contact', async () => {
        persistence.findPickerlContactLogs.mockResolvedValue([
          contactLog('2026-10-20', 'Kunde ruft nach dem Urlaub zurück'),
        ]);

        const { rows } = await service.listDuePage({}, scope, today, page);

        expect(rows[0].last_contact_note).toBe(
          'Kunde ruft nach dem Urlaub zurück',
        );
        expect(rows[0].follow_up_on).toBe('2026-10-20');
      });

      it('does not read follow-up matches without the filter', async () => {
        await service.listDuePage({}, scope, today, page);

        expect(
          persistence.findPickerlFollowUpDueMatches,
        ).not.toHaveBeenCalled();
      });

      it('passes the Vienna day and the matches of the tenant to the ranking', async () => {
        const matches = [{ vehicleId: 'vehicle-overdue', dueMonth: '2025-08' }];
        persistence.findPickerlFollowUpDueMatches.mockResolvedValue(matches);

        await service.listDuePage({ followUp: 'due' }, scope, today, page);

        expect(persistence.findPickerlFollowUpDueMatches).toHaveBeenCalledWith(
          tenantId,
          '2026-10-13',
        );
        expect(persistence.findPickerlDueRankedPage).toHaveBeenCalledWith(
          tenantId,
          expect.objectContaining({
            followUpDue: true,
            followUpDueMatches: matches,
          }),
          page,
        );
      });

      it('passes only vehicles whose site may call to the ranking (AUT-1819, AUT-4700)', async () => {
        persistence.findPhoneConsentCandidateVehicles.mockResolvedValue([
          { id: 'v-1', customer_id: 'c-1', site_id: 'site-a' },
          { id: 'v-2', customer_id: 'c-2', site_id: null },
        ]);
        customerConsent.loadPhoneConsentBySite.mockResolvedValue([true, false]);

        await service.listDuePage({ phoneConsent: 'yes' }, scope, today, page);

        expect(persistence.findPickerlDueRankedPage).toHaveBeenCalledWith(
          tenantId,
          expect.objectContaining({
            phoneConsent: 'yes',
            phoneConsentVehicleIds: ['v-1'],
          }),
          page,
        );
      });

      it('does not read consent candidates without the filter (AUT-1819)', async () => {
        await service.listDuePage({}, scope, today, page);

        expect(
          persistence.findPhoneConsentCandidateVehicles,
        ).not.toHaveBeenCalled();
      });

      it('uses the Vienna day at the UTC midnight boundary', async () => {
        // 22:30 UTC on 13.10. is already 14.10. in Vienna (UTC+2).
        const lateEvening = new Date('2026-10-13T22:30:00.000Z');

        await service.listDuePage(
          { followUp: 'due' },
          scope,
          lateEvening,
          page,
        );

        expect(persistence.findPickerlFollowUpDueMatches).toHaveBeenCalledWith(
          tenantId,
          '2026-10-14',
        );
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

  describe('contact ban (AUT-3681)', () => {
    beforeEach(() => {
      prisma.vehicle.findFirst.mockResolvedValue({
        ...overdueVehicle,
        customer_id: 'customer-1',
      });
      contactHints.loadHints.mockResolvedValue([
        { block_level: 'NONE', block_reason: null, do_not_contact: true },
      ]);
    });

    it.each(['PHONE', 'EMAIL', 'SMS', 'IN_PERSON', 'POST'] as const)(
      'rejects a %s contact with PICKERL_CONTACT_BLOCKED and writes nothing',
      async (channel) => {
        await expect(
          service.recordContact(
            'vehicle-overdue',
            { channel, no_consent_reason: 'CUSTOMER_CALLED' },
            { tenantId, userId: null },
          ),
        ).rejects.toMatchObject({
          response: { code: 'PICKERL_CONTACT_BLOCKED' },
        });
        expect(prisma.$transaction).not.toHaveBeenCalled();
      },
    );
  });

  describe('contact history and open follow-up (AUT-3671)', () => {
    const contactScope = { tenantId, activeSiteId: siteId, userId: null };
    const vehicle = {
      ...overdueVehicle,
      customer_id: 'keeper-new',
      site_id: null,
    };
    const log = (
      id: string,
      customerId: string,
      followUp: string | null,
      note: string | null = null,
    ) => ({
      id,
      vehicle_id: 'vehicle-overdue',
      customer_id: customerId,
      due_month: '2025-08',
      contacted_at: new Date('2026-10-01T08:00:00.000Z'),
      channel: 'PHONE',
      outcome: 'REACHED',
      note,
      follow_up_on: followUp ? new Date(`${followUp}T00:00:00.000Z`) : null,
      actor_member: {
        user: { firstName: 'Max', lastName: 'Berater', email: 'm@test.local' },
      },
    });
    let created: Record<string, unknown>[];

    beforeEach(() => {
      jest.useFakeTimers({ now: new Date('2026-10-13T12:00:00.000Z') });
      created = [];
      prisma.vehicle.findFirst.mockResolvedValue(vehicle);
      prisma.$transaction.mockImplementation(
        (fn: (tx: unknown) => Promise<unknown>) =>
          fn({
            pickerlContactLog: {
              create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
                created.push(data);
                return Promise.resolve({ ...data, created_at: new Date() });
              }),
            },
          }),
      );
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    const record = (follow_up_on?: string | null) =>
      service.recordContact(
        'vehicle-overdue',
        { no_consent_reason: 'CUSTOMER_CALLED', follow_up_on },
        contactScope,
      );

    it('lists only contacts with the current keeper, with person, channel, result and note', async () => {
      persistence.findPickerlContactLogs.mockResolvedValue([
        log('new', 'keeper-new', '2026-10-20', 'Kommt am 8.1.'),
        log('old', 'keeper-old', '2026-10-15', 'Alter Halter'),
      ]);

      const history = await service.listContacts('vehicle-overdue', tenantId);

      expect(history).toEqual({
        data: [
          {
            id: 'new',
            contacted_at: '2026-10-01T08:00:00.000Z',
            channel: 'PHONE',
            outcome: 'REACHED',
            note: 'Kommt am 8.1.',
            follow_up_on: '2026-10-20',
            actor_name: 'Max Berater',
          },
        ],
        open_follow_up_on: '2026-10-20',
      });
      expect(persistence.findPickerlContactLogs).toHaveBeenCalledWith(
        tenantId,
        ['vehicle-overdue'],
      );
    });

    it('returns an empty history without contacts', async () => {
      await expect(
        service.listContacts('vehicle-overdue', tenantId),
      ).resolves.toEqual({ data: [], open_follow_up_on: null });
    });

    it('answers 404 for a vehicle of another tenant', async () => {
      prisma.vehicle.findFirst.mockResolvedValue(null);

      await expect(
        service.listContacts('vehicle-overdue', tenantId),
      ).rejects.toThrow('Vehicle not found.');
      expect(persistence.findPickerlContactLogs).not.toHaveBeenCalled();
    });

    it('keeps the open follow-up when the request leaves it out, also a past day', async () => {
      persistence.findPickerlContactLogs.mockResolvedValue([
        log('a', 'keeper-new', '2026-10-05'),
      ]);

      await expect(record()).resolves.toMatchObject({
        follow_up_on: '2026-10-05',
      });
      await expect(record('2026-10-05')).resolves.toMatchObject({
        follow_up_on: '2026-10-05',
      });
    });

    it('removes the follow-up with null and changes it with a new day', async () => {
      persistence.findPickerlContactLogs.mockResolvedValue([
        log('a', 'keeper-new', '2026-10-20'),
      ]);

      await expect(record(null)).resolves.toMatchObject({ follow_up_on: null });
      await expect(record('2026-11-01')).resolves.toMatchObject({
        follow_up_on: '2026-11-01',
      });
      await expect(record('2026-10-12')).rejects.toMatchObject({
        response: { code: 'PICKERL_FOLLOW_UP_IN_PAST' },
      });
    });

    it('does not take over the follow-up of a former keeper', async () => {
      persistence.findPickerlContactLogs.mockResolvedValue([
        log('old', 'keeper-old', '2026-10-20'),
      ]);

      await expect(record()).resolves.toMatchObject({ follow_up_on: null });
      expect(created[0]).toMatchObject({
        customer_id: 'keeper-new',
        follow_up_on: null,
      });
    });

    it('hides a former keeper’s contact in the list row and skips it in the filters', async () => {
      persistence.findPickerlDueRankedPage.mockResolvedValue({
        ids: ['vehicle-overdue'],
        total: 1,
      });
      persistence.findPickerlVehiclesByIds.mockResolvedValue([vehicle]);
      persistence.findPickerlContactLogs.mockResolvedValue([
        log('old', 'keeper-old', '2026-10-10', 'Alter Halter'),
      ]);

      const { rows } = await service.listDuePage(
        { followUp: 'due' },
        scope,
        today,
        page,
      );

      expect(rows[0]).toMatchObject({
        last_contacted_at: null,
        last_contact_note: null,
        follow_up_on: null,
      });
      expect(persistence.findPickerlFollowUpDueMatches).toHaveBeenCalledWith(
        tenantId,
        '2026-10-13',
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

  describe('hidden vehicles (AUT-1810)', () => {
    const hiddenRow = {
      vehicle_id: 'vehicle-overdue',
      reason: 'DEREGISTERED',
      note: 'abgemeldet',
      due_month: '2025-08',
      customer_id: null,
      hidden_at: new Date('2026-10-01T08:00:00.000Z'),
      hidden_by_member: {
        user: {
          firstName: 'Anna',
          lastName: 'Berger',
          email: 'a@example.test',
        },
      },
    };

    it('passes the tenant hides to the ranking and leaves the default list to it', async () => {
      persistence.findPickerlHiddenRows.mockResolvedValue([
        { vehicleId: 'vehicle-overdue', dueMonth: '2025-08', customerId: null },
      ]);
      persistence.findPickerlDueRankedPage.mockResolvedValue({
        ids: [],
        total: 0,
      });

      await service.listDuePage({}, scope, today, page);

      expect(persistence.findPickerlHiddenRows).toHaveBeenCalledWith(tenantId);
      expect(persistence.findPickerlDueRankedPage).toHaveBeenCalledWith(
        tenantId,
        expect.objectContaining({
          onlyHidden: false,
          hiddenVehicles: [
            {
              vehicleId: 'vehicle-overdue',
              dueMonth: '2025-08',
              customerId: null,
            },
          ],
        }),
        page,
      );
    });

    it('lists only hidden vehicles with reason and actor for hidden=only', async () => {
      persistence.findPickerlDueRankedPage.mockResolvedValue({
        ids: ['vehicle-overdue'],
        total: 1,
      });
      persistence.findPickerlVehiclesByIds.mockResolvedValue([overdueVehicle]);
      persistence.findPickerlHiddenVehicles.mockResolvedValue([hiddenRow]);

      const { rows } = await service.listDuePage(
        { hidden: 'only' },
        scope,
        today,
        page,
      );

      expect(persistence.findPickerlDueRankedPage).toHaveBeenCalledWith(
        tenantId,
        expect.objectContaining({ onlyHidden: true }),
        page,
      );
      expect(rows[0].pickerl_hidden).toEqual({
        reason: 'DEREGISTERED',
        note: 'abgemeldet',
        hidden_at: '2026-10-01T08:00:00.000Z',
        hidden_by: 'Anna Berger',
      });
    });

    it('does not label a hide that no longer counts after a new plaque', async () => {
      persistence.findPickerlDueRankedPage.mockResolvedValue({
        ids: ['vehicle-overdue'],
        total: 1,
      });
      persistence.findPickerlVehiclesByIds.mockResolvedValue([overdueVehicle]);
      persistence.findPickerlHiddenVehicles.mockResolvedValue([
        { ...hiddenRow, due_month: '2024-08' },
      ]);

      const { rows } = await service.listDuePage({}, scope, today, page);

      expect(rows[0].pickerl_hidden).toBeNull();
    });

    it('hides a vehicle tenant-scoped with reason, due month and actor, and audits it', async () => {
      prisma.vehicle.findFirst.mockResolvedValue(overdueVehicle);
      prisma.tenantMember.findFirst.mockResolvedValue({
        id: 'member-1',
        user: {
          firstName: 'Anna',
          lastName: 'Berger',
          email: 'a@example.test',
        },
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

  describe('attachOpenOrders', () => {
    const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

    it('attaches the newest open order per vehicle, including orders at other authorized sites', async () => {
      persistence.findOpenPickerlOrders.mockResolvedValue([
        {
          id: 'order-new',
          order_number: 'WO-2',
          vehicle_id: 'c',
          site_id: 'site-vienna',
          site: { name: 'Wien' },
          scheduled_start_at: new Date('2027-01-08T08:00:00.000Z'),
        },
        {
          id: 'order-old',
          order_number: 'WO-1',
          vehicle_id: 'c',
          site_id: siteId,
          site: { name: 'Graz' },
        },
      ]);

      const data = await service.attachOpenOrders(rows, {
        tenantId,
        authorizedSiteIds: [siteId, 'site-vienna'],
        activeSiteId: siteId,
      });

      expect(persistence.findOpenPickerlOrders).toHaveBeenCalledWith(
        tenantId,
        [siteId, 'site-vienna'],
        ['a', 'b', 'c'],
      );
      expect(data[2]).toEqual({
        id: 'c',
        open_pickerl_order: {
          id: 'order-new',
          order_number: 'WO-2',
          site_id: 'site-vienna',
          site_name: 'Wien',
          is_active_site: false,
          scheduled_start_at: '2027-01-08T08:00:00.000Z',
        },
      });
      expect(data[0].open_pickerl_order).toBeNull();
    });

    it('does not look up open orders without an authorized site', async () => {
      const data = await service.attachOpenOrders(rows, {
        tenantId,
        authorizedSiteIds: [],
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
        service.attachOpenOrders([], {
          tenantId,
          authorizedSiteIds: [siteId, 'site-vienna'],
          activeSiteId: siteId,
        }),
      ).resolves.toEqual([]);

      expect(persistence.findOpenPickerlOrders).not.toHaveBeenCalled();
    });
  });
});
