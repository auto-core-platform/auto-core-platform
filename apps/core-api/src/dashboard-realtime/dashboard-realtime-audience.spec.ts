import { describe, expect, it, vi } from 'vitest';
import type { DashboardEntityType } from './dashboard-events.types.js';
import {
  ENTITY_AUDIENCE,
  applySocketRooms,
  desiredSocketRooms,
  planEntityDelivery,
} from './dashboard-realtime-audience.js';

/** Exhaustive on purpose: a new DashboardEntityType fails the typecheck here until its audience is decided. */
const EXPECTED_TECH_VISIBLE: Record<DashboardEntityType, boolean> = {
  PURCHASE_ORDER: false,
  PURCHASE_INVOICE: false,
  WORKSHOP_ORDER: true,
  WORKSHOP_TASK: true,
  WORKSHOP_TASK_LINE_ITEM: true,
  WORKSHOP_MEDIA: true,
  LABOR_ENTRY: true,
  SALES_ORDER: false,
  CATALOG_ITEM: false,
  CUSTOMER: false,
  VENDOR: false,
  VEHICLE: false,
  VEHICLE_PURCHASE: false,
  VEHICLE_SALE: false,
  ATTENDANCE_EVENT: true,
  LEAVE_REQUEST: true,
  EMPLOYEE_WORK_SCHEDULE: false,
  PARTS_RESERVATION: true,
  PARTS_REQUISITION: true,
  INVOICE: false,
  CREDIT_NOTE: false,
  PAYMENT: false,
  FISCAL_RECEIPT: false,
  SAVED_VIEW: false,
  TYRE_SET: false,
  WORKSHOP_BOOKING_REQUEST: false,
  LOANER_VEHICLE: false,
  LOANER_BOOKING: false,
  EMPLOYEE: false,
  BANK_TRANSACTION: false,
  REVENUE_GROUP: false,
  INVENTORY_STOCK: false,
  STORAGE_LOCATION: false,
  INVENTORY_COUNT: false,
  BAY: false,
  SITE: false,
  CUSTOMER_NOTE: false,
  SIGNATURE_REQUEST: false,
  ESTIMATE: false,
  WORKSHOP_CAPACITY: false,
  LEGACY_OPEN_ITEM_SNAPSHOT: false,
};

const HR_TYPES: DashboardEntityType[] = [
  'ATTENDANCE_EVENT',
  'LEAVE_REQUEST',
  'EMPLOYEE_WORK_SCHEDULE',
  'EMPLOYEE',
];

describe('entity audience (AUT-2508)', () => {
  it('has an entry for exactly the known entity types', () => {
    expect(Object.keys(ENTITY_AUDIENCE).sort()).toEqual(
      Object.keys(EXPECTED_TECH_VISIBLE).sort(),
    );
  });

  it.each(Object.entries(EXPECTED_TECH_VISIBLE))(
    '%s: TECH visibility is %s',
    (type, techVisible) => {
      expect(ENTITY_AUDIENCE[type as DashboardEntityType].techVisible).toBe(
        techVisible,
      );
    },
  );

  it('marks exactly attendance, leave and work schedule as HR types', () => {
    const hr = Object.entries(ENTITY_AUDIENCE)
      .filter(([, rule]) => rule.hr)
      .map(([type]) => type)
      .sort();
    expect(hr).toEqual([...HR_TYPES].sort());
  });

  describe('planEntityDelivery', () => {
    it('sends a site event to the site room without the TECH room', () => {
      expect(
        planEntityDelivery('t1', { type: 'INVOICE', siteId: 's1' }, ['u1']),
      ).toEqual([{ rooms: 'site_s1', except: 'tech_t1' }]);
    });

    it('never delivers WORKSHOP_TASK to TECH sockets without recipients (finding submit, AUT-2645)', () => {
      expect(
        planEntityDelivery('t1', { type: 'WORKSHOP_TASK', siteId: 's1' }),
      ).toEqual([{ rooms: 'site_s1', except: ['tech_t1', 'accounting_t1'] }]);
    });

    it('falls back to the tenant room without a site', () => {
      expect(planEntityDelivery('t1', { type: 'CUSTOMER' })).toEqual([
        { rooms: 'tenant_t1', except: 'tech_t1' },
      ]);
    });

    it('adds the TECH user rooms of the recipients for TECH-visible types only', () => {
      expect(
        planEntityDelivery('t1', { type: 'WORKSHOP_TASK', siteId: 's1' }, [
          'u1',
        ]),
      ).toEqual([
        { rooms: 'site_s1', except: ['tech_t1', 'accounting_t1'] },
        { rooms: ['techuser_s1:u1'] },
      ]);
      expect(
        planEntityDelivery('t1', { type: 'VEHICLE_SALE', siteId: 's1' }, [
          'u1',
        ]),
      ).toEqual([{ rooms: 'site_s1', except: 'tech_t1' }]);
    });

    it('sends HR types to the HR room and the recipients, never to the tenant or site room', () => {
      expect(
        planEntityDelivery('t1', { type: 'ATTENDANCE_EVENT' }, ['u1']),
      ).toEqual([{ rooms: ['hr_t1', 'techuser_u1'] }]);
      expect(
        planEntityDelivery(
          't1',
          { type: 'EMPLOYEE_WORK_SCHEDULE', siteId: 's1' },
          ['u1'],
        ),
      ).toEqual([{ rooms: ['hr_t1'] }]);
    });
  });

  describe('ACCOUNTING audience (AUT-2752)', () => {
    it('leaves the ACCOUNTING room out of a purchase order event', () => {
      expect(
        planEntityDelivery('t1', { type: 'PURCHASE_ORDER', siteId: 's1' }),
      ).toEqual([{ rooms: 'site_s1', except: ['tech_t1', 'accounting_t1'] }]);
    });

    it('keeps the ACCOUNTING room for types ACCOUNTING may read', () => {
      expect(planEntityDelivery('t1', { type: 'INVOICE' })).toEqual([
        { rooms: 'tenant_t1', except: 'tech_t1' },
      ]);
    });

    it('puts only ACCOUNTING members into the accounting room', () => {
      const base = {
        tenantId: 't1',
        userId: 'u1',
        restricted: false,
        canReadHr: false,
        siteIds: ['s1'],
      };
      expect(
        desiredSocketRooms({ ...base, accounting: true }).has('accounting_t1'),
      ).toBe(true);
      expect(desiredSocketRooms(base).has('accounting_t1')).toBe(false);
    });
  });

  describe('types added by AUT-2508 (loaner, inventory, bank, revenue group, employee)', () => {
    const SITE_TYPES: DashboardEntityType[] = [
      'LOANER_VEHICLE',
      'LOANER_BOOKING',
      'INVENTORY_STOCK',
      'STORAGE_LOCATION',
      'INVENTORY_COUNT',
      'BAY',
      'SITE',
    ];

    it('CUSTOMER_NOTE goes to the tenant room only, never to TECH (AUT-2675)', () => {
      const [delivery, ...rest] = planEntityDelivery(
        't1',
        { type: 'CUSTOMER_NOTE' },
        ['u1'],
      );
      expect(delivery).toEqual({
        rooms: 'tenant_t1',
        except: 'tech_t1',
      });
      expect(rest).toEqual([]);
    });

    it.each(SITE_TYPES)(
      '%s goes to the site room only, never to the tenant room, and never to TECH',
      (type) => {
        const [delivery, ...rest] = planEntityDelivery(
          't1',
          { type, siteId: 's1' },
          ['u1'],
        );

        expect(delivery).toMatchObject({ rooms: 'site_s1' });
        expect(String([delivery.except]).split(',')).toContain('tech_t1');
        expect(rest).toEqual([]);
      },
    );

    it.each(SITE_TYPES)(
      '%s does not reach a socket that only belongs to another site',
      (type) => {
        const [delivery] = planEntityDelivery('t1', { type, siteId: 's1' });
        const otherSite = desiredSocketRooms({
          tenantId: 't1',
          userId: 'u2',
          restricted: false,
          canReadHr: true,
          siteIds: ['s2'],
        });
        const sameSite = desiredSocketRooms({
          tenantId: 't1',
          userId: 'u3',
          restricted: false,
          canReadHr: false,
          siteIds: ['s1'],
        });

        expect(otherSite.has(String(delivery.rooms))).toBe(false);
        expect(sameSite.has(String(delivery.rooms))).toBe(true);
      },
    );

    it.each<DashboardEntityType>(['BANK_TRANSACTION', 'REVENUE_GROUP'])(
      '%s is office-only: the tenant room without the TECH room',
      (type) => {
        expect(planEntityDelivery('t1', { type }, ['u1'])).toEqual([
          { rooms: 'tenant_t1', except: 'tech_t1' },
        ]);
      },
    );

    it('delivers EMPLOYEE events only to the HR room, even for a TECH recipient', () => {
      expect(
        planEntityDelivery('t1', { type: 'EMPLOYEE', siteId: 's1' }, ['u1']),
      ).toEqual([{ rooms: ['hr_t1'] }]);
    });
  });

  describe('desiredSocketRooms', () => {
    const base = { tenantId: 't1', userId: 'u1', siteIds: ['s1', 's2'] };

    it.each([
      [
        'office without HR',
        { restricted: false, canReadHr: false },
        ['site_s1', 'site_s2', 'tenant_t1', 'user_u1'],
      ],
      [
        'office with HR',
        { restricted: false, canReadHr: true },
        ['hr_t1', 'site_s1', 'site_s2', 'tenant_t1', 'user_u1'],
      ],
      [
        'TECH',
        { restricted: true, canReadHr: false },
        [
          'site_s1',
          'site_s2',
          'tech_t1',
          'techuser_s1:u1',
          'techuser_s2:u1',
          'techuser_u1',
          'tenant_t1',
          'user_u1',
        ],
      ],
    ])('%s', (_label, flags, expected) => {
      expect([...desiredSocketRooms({ ...base, ...flags })].sort()).toEqual(
        expected,
      );
    });
  });

  describe('applySocketRooms', () => {
    it('joins missing rooms, leaves lost managed rooms and keeps foreign rooms', async () => {
      const socket = {
        rooms: new Set(['socket-1', 'site_old', 'tech_t1', 'tenant_t1']),
        join: vi.fn(),
        leave: vi.fn(),
        data: {},
      };

      await applySocketRooms(socket, new Set(['tenant_t1', 'site_new']));

      expect(socket.leave.mock.calls).toEqual([['site_old'], ['tech_t1']]);
      expect(socket.join.mock.calls).toEqual([['site_new']]);
    });
  });
});
