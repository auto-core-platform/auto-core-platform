import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Prisma, VehicleLedgerEntryType } from '@prisma/client';
import { BankAllocationService } from '../bank-reconciliation/bank-allocation.service.js';
import { RegisterPaymentService } from '../cash-register/payment/register-payment.service.js';
import { CreditNotesService } from '../credit-notes/credit-notes.service.js';
import { CustomerTransferPaymentService } from '../settlement/customer-transfer-payment.service.js';
import { billBookingDay } from '../vehicle-stock/bills/vehicle-purchase-bill.helpers.js';
import { VehiclePayableService } from '../vehicle-stock/payables/vehicle-payable.service.js';
import { VehicleLedgerService } from '../vehicle-stock/vehicle-ledger.service.js';
import {
  asMember,
  inClosingUntil,
  refusedInClosing,
} from './closing-permission.spec.support.js';
import { FinanceService } from './finance.service.js';
import { loadFiscalLock } from './fiscal-lock.helpers.js';
import { CustomerAdvancesService } from './receivables/customer-advances.service.js';

const NOW = new Date('2027-01-10T09:00:00.000Z');
const IN_CLOSING = '2026-12-31';
const DAY = new Date(`${IN_CLOSING}T00:00:00.000Z`);
/** Thrown by the first write of a booking: the closing month let it through. */
const BOOKED = 'booked';

type Table = Record<string, jest.Mock>;

/** December is in closing for company `le-1`; `write` is the first row the booking stores. */
function database(
  write: [table: string, method: string],
  rows: Record<string, Table> = {},
  closingUntil = IN_CLOSING,
) {
  const written = jest.fn(() => Promise.reject(new Error(BOOKED)));
  const tables: Record<string, Table> = {
    legalEntityFinanceSettings: {
      findFirst: jest.fn().mockResolvedValue(inClosingUntil(closingUntil)),
    },
    legalEntity: { findFirst: jest.fn().mockResolvedValue({ id: 'le-1' }) },
    financeSettings: {
      findFirst: jest.fn().mockResolvedValue({ lock_date: null }),
    },
    site: {
      findFirst: jest.fn().mockResolvedValue({
        legal_entity_id: 'le-1',
        legal_entity: { id: 'le-1', country_iso: 'AT' },
      }),
    },
    user: {
      findFirst: jest.fn().mockResolvedValue({ id: 'u-1' }),
      findUnique: jest.fn().mockResolvedValue({ id: 'u-1' }),
    },
    tenantMember: { findFirst: jest.fn().mockResolvedValue({ id: 'm-1' }) },
    siteMembership: { findFirst: jest.fn().mockResolvedValue({ id: 's-1' }) },
    ...rows,
  };
  tables[write[0]] = { ...tables[write[0]], [write[1]]: written };
  const db = {
    ...tables,
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'site-1', is_active: true }]),
    $executeRaw: jest.fn(),
    $transaction: jest.fn((run: (tx: unknown) => unknown) => run(db)),
  } as Record<string, unknown>;
  return { db, written };
}

const tenantContext = {
  getTenantId: () => Promise.resolve('tenant-1'),
  // The right to the document itself is checked elsewhere; here it is always given.
  getAuthenticatedUser: () => ({ role: 'ACCOUNTING', userId: 'uid-1' }),
};
const siteContext = {
  getSiteId: () => Promise.resolve('site-1'),
  listAuthorizedSiteIds: () => Promise.resolve(['site-1']),
  tryGetSite: () => Promise.resolve({ id: 'site-1' }),
};

/** The method of a service whose other dependencies the booking does not reach before its first write. */
const bare = <T extends object>(
  type: { prototype: T },
  fields: object = {},
): any => Object.assign(Object.create(type.prototype) as T, fields);

const payable = (db: object, purchase: object) => {
  const service = bare(VehiclePayableService, {
    prisma: db,
    tenantContext,
    siteContext,
  });
  service.lock = () => Promise.resolve({ site_id: 'site-1', ...purchase });
  return service;
};

const transfer = {
  tenant_id: 'tenant-1',
  legal_entity_id: 'le-1',
  booking_date: DAY,
  currency: 'EUR',
  amount: new Prisma.Decimal(-100),
  status: 'UNMATCHED',
  version: 1,
};

type Caller = {
  name: string;
  write: [string, string];
  rows?: Record<string, Table>;
  closingUntil?: string;
  book: (db: Record<string, any>, written: jest.Mock) => Promise<unknown>;
  code?: string;
};

const callers: Caller[] = [
  {
    name: 'customer credit note',
    write: ['creditNote', 'create'],
    book: async (_db, written) => {
      await bare(CreditNotesService).assertCreditDatesAllowed(
        _db,
        'tenant-1',
        DAY,
        '2026-12-01',
        'Europe/Vienna',
        'le-1',
      );
      await written();
    },
  },
  {
    name: 'bank transfer of a customer for several invoices',
    write: ['payment', 'create'],
    rows: {
      customer: { findFirst: jest.fn().mockResolvedValue({ id: 'c-1' }) },
      payment: { findFirst: jest.fn().mockResolvedValue(null) },
      invoice: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'inv-1',
            date_day: new Date('2026-12-01'),
            legal_entity_id: 'le-1',
          },
        ]),
        // The first read of the booking itself.
        findFirst: jest.fn(() => Promise.reject(new Error(BOOKED))),
      },
    },
    book: (db) =>
      new CustomerTransferPaymentService(
        db as never,
        tenantContext as never,
        siteContext as never,
      ).record('c-1', {
        idempotencyKey: 'key-1',
        amount: '10.00',
        bookingDate: IN_CLOSING,
        reference: 'x',
        allocations: [{ invoiceId: 'inv-1', amount: '10.00' }],
        confirmWarnings: true,
      }),
  },
  {
    name: 'payment of the bank loan of a car',
    write: ['vehiclePurchasePayment', 'create'],
    book: (db) =>
      payable(db, {
        loan: {
          amount: new Prisma.Decimal(5),
          bank: 'B',
          contract_number: '1',
        },
        payments: [],
      }).payBank('p-1', IN_CLOSING, NOW),
  },
  {
    name: 'cancelled payment of a car',
    write: ['auditLog', 'create'],
    rows: {
      vehiclePurchasePayment: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    },
    book: (db, written) => {
      const service = payable(db, {
        payments: [{ id: 'pay-1', paid_at: DAY }],
      });
      service.recordAudit = written;
      return service.cancelPayment('p-1', 'pay-1', 'x', NOW);
    },
  },
  {
    name: 'vehicle cost',
    write: ['vehicleLedgerEntry', 'create'],
    rows: {
      vehicle: { findFirst: jest.fn().mockResolvedValue({ id: 'v-1' }) },
    },
    book: (db) =>
      new VehicleLedgerService(
        db as never,
        new FinanceService(
          db as never,
          tenantContext as never,
          siteContext as never,
        ),
        tenantContext as never,
      ).append({
        vehicleId: 'v-1',
        entryType: VehicleLedgerEntryType.ADJUSTMENT,
        amount: new Prisma.Decimal(100),
        postingDate: DAY,
        legalEntityId: undefined,
      }),
  },
  {
    name: 'bank matching of a collective debit',
    write: ['bankTransaction', 'updateMany'],
    book: (db, written) =>
      bare(BankAllocationService, {
        collective: { isBooked: () => Promise.resolve(false), book: written },
      }).bookCollective(
        { tx: db, transfer, access: { tenantId: 'tenant-1' }, payments: [] },
        { expectedVersion: 1 },
        false,
      ),
  },
  {
    name: 'undone bank matching',
    write: ['bankTransaction', 'updateMany'],
    code: 'BANK_PERIOD_LOCKED',
    book: (db, written) =>
      bare(BankAllocationService, {
        payables: { reverse: written },
      }).reverseDebit(
        { tx: db, transfer, access: { tenantId: 'tenant-1' }, payments: [] },
        {},
      ),
  },
  // These book today: the day is closed only when the closing date is set while they wait for the lock.
  {
    name: 'counter payment',
    write: ['cashMovement', 'updateMany'],
    closingUntil: '2027-01-10',
    book: (db) =>
      bare(RegisterPaymentService).lockMovement(
        db,
        { tenantId: 'tenant-1' },
        { site_id: 'site-1', legal_entity_id: 'le-1' },
        { id: 'move-1' },
      ),
  },
  {
    name: 'paid back customer credit',
    write: ['customerAdvance', 'updateMany'],
    closingUntil: '2027-01-10',
    rows: {
      customerAdvance: {
        findFirst: jest.fn().mockResolvedValue({
          legal_entity_id: 'le-1',
          remaining_amount: new Prisma.Decimal(5),
        }),
      },
      siteMembership: {
        findFirst: jest.fn().mockResolvedValue({ id: 's-1' }),
        findMany: jest.fn().mockResolvedValue([{ site_id: 'site-1' }]),
      },
    },
    book: (db) =>
      bare(CustomerAdvancesService, { prisma: db, tenantContext }).payBack(
        'a-1',
        { reference: 'x' },
      ),
  },
];

describe('bookings into a month in closing (AUT-4900)', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it.each(callers)(
    '$name: refused without the permission',
    async ({ write, rows, closingUntil, book, code }) => {
      const { db, written } = database(write, rows, closingUntil);
      await expect(
        asMember('SALES', () => book(db, written)),
      ).rejects.toMatchObject(
        code
          ? { response: expect.objectContaining({ code }) }
          : refusedInClosing(closingUntil ?? IN_CLOSING),
      );
      expect(written).not.toHaveBeenCalled();
    },
  );

  it.each(callers)(
    '$name: booked with the permission',
    async ({ write, rows, closingUntil, book }) => {
      const { db, written } = database(write, rows, closingUntil);
      await expect(
        asMember('ACCOUNTING', () => book(db, written)),
      ).rejects.toThrow(BOOKED);
    },
  );

  const proposedCarBillDay = async (role: string) => {
    const { db } = database(['vehiclePurchaseBill', 'create']);
    const lock = await asMember(role, () =>
      loadFiscalLock(db as never, 'tenant-1', 'le-1'),
    );
    return billBookingDay('2026-12-15', lock);
  };

  it('proposes the first open day for a car bill without the permission', async () => {
    await expect(proposedCarBillDay('SALES')).resolves.toBe('2027-01-01');
  });

  it('keeps the date of a car bill with the permission', async () => {
    await expect(proposedCarBillDay('ACCOUNTING')).resolves.toBe('2026-12-15');
  });

  it('no service reads the two dates beside the rule', () => {
    const root = join(process.cwd(), 'src');
    const readers = globSync('**/*.ts', { cwd: root })
      .map((file) => file.replaceAll('\\', '/'))
      .filter((file) => !/^finance\/|spec|generated/.test(file))
      .filter((file) =>
        /lock_date: true|closing_date: true|load(LegalEntity|Primary)PeriodDates/.test(
          readFileSync(join(root, file), 'utf8'),
        ),
      );
    expect(readers).toEqual([]);
  });
});
