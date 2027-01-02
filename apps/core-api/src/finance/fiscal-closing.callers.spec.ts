import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest';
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

type Table = Record<string, Mock>;

/** December is in closing for company `le-1`; `write` is the first row the booking stores. */
function database(
  write: [table: string, method: string],
  rows: Record<string, Table> = {},
  closingUntil = IN_CLOSING,
) {
  const written = vi.fn(() => Promise.reject(new Error(BOOKED)));
  const tables: Record<string, Table> = {
    legalEntityFinanceSettings: {
      findFirst: vi.fn().mockResolvedValue(inClosingUntil(closingUntil)),
    },
    legalEntity: { findFirst: vi.fn().mockResolvedValue({ id: 'le-1' }) },
    financeSettings: {
      findFirst: vi.fn().mockResolvedValue({ lock_date: null }),
    },
    site: {
      findFirst: vi.fn().mockResolvedValue({
        legal_entity_id: 'le-1',
        legal_entity: { id: 'le-1', country_iso: 'AT' },
      }),
    },
    user: {
      findFirst: vi.fn().mockResolvedValue({ id: 'u-1' }),
      findUnique: vi.fn().mockResolvedValue({ id: 'u-1' }),
    },
    tenantMember: { findFirst: vi.fn().mockResolvedValue({ id: 'm-1' }) },
    siteMembership: { findFirst: vi.fn().mockResolvedValue({ id: 's-1' }) },
    ...rows,
  };
  tables[write[0]] = { ...tables[write[0]], [write[1]]: written };
  const db = {
    ...tables,
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'site-1', is_active: true }]),
    $executeRaw: vi.fn(),
    $transaction: vi.fn((run: (tx: unknown) => unknown) => run(db)),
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

const none = {} as never;

/** A car bought with an open loan; `payments` are those already made. */
const carPurchase = (payments: object[]) => ({
  findMany: vi.fn().mockResolvedValue([
    {
      id: 'p-1',
      site_id: 'site-1',
      customer_id: null,
      payable_cancelled_at: null,
      loan: { amount: new Prisma.Decimal(5), bank: 'B', contract_number: '1' },
      payments,
    },
  ]),
  updateMany: vi.fn().mockResolvedValue({ count: 1 }),
});

const payables = (db: object, recordTenantMutation: Mock = vi.fn()) =>
  new VehiclePayableService(
    db as never,
    tenantContext as never,
    siteContext as never,
    { recordTenantMutation } as never,
  );

/** The least an issued invoice keeps; the credit only reads its date and lines. */
const issuedSnapshot = {
  schema_version: 2,
  document_kind: 'INVOICE',
  site_id: 'site-1',
  legal_entity_id: 'le-1',
  currency: 'EUR',
  seller: { name: 'Erste GmbH' },
  items: [{ id: 'item-1', quantity: '1', net: '10', tax: '2', gross: '12' }],
  tax_breakdown: [],
  total_net: '10',
  total_tax: '2',
  total_gross: '12',
  snapshot_created_at: '2026-12-01T10:00:00.000Z',
};

const draftCredit = {
  id: 'cn-1',
  status: 'DRAFT',
  version: 1,
  site_id: 'site-1',
  legal_entity_id: 'le-1',
  original_invoice_id: 'inv-1',
  date: DAY,
  reason: 'x',
  items: [],
};

const bankRows = (transfer: object): Record<string, Table> => ({
  financeSettings: {
    findFirst: vi.fn().mockResolvedValue({
      lock_date: null,
      bank_reconciliation_enabled: true,
    }),
  },
  tenantMember: { findFirst: vi.fn().mockResolvedValue({ user_id: 'u-1' }) },
  siteMembership: {
    findMany: vi
      .fn()
      .mockResolvedValue([
        { site_id: 'site-1', site: { legal_entity_id: 'le-1' } },
      ]),
  },
  bankTransaction: { findFirst: vi.fn().mockResolvedValue(transfer) },
  payment: { findMany: vi.fn().mockResolvedValue([]) },
  invoice: { findMany: vi.fn().mockResolvedValue([]) },
});

/** The bank service over the two services that write the payments of supplier bills. */
const bank = (db: object, written: Mock) =>
  new BankAllocationService(
    db as never,
    tenantContext as never,
    {
      allocations: vi.fn().mockResolvedValue([]),
      confirm: written,
      reverse: written,
    } as never,
    {
      resolve: () => Promise.resolve({ permissions: new Set<string>() }),
    } as never,
    { isBooked: () => Promise.resolve(false), book: written } as never,
  );

const debit = {
  id: 'bt-1',
  is_credit: false,
  is_return_debit: false,
  tenant_id: 'tenant-1',
  legal_entity_id: 'le-1',
  booking_date: DAY,
  currency: 'EUR',
  amount: new Prisma.Decimal(100),
  status: 'UNMATCHED',
  version: 1,
};

type Caller = {
  name: string;
  write: [string, string];
  rows?: Record<string, Table>;
  closingUntil?: string;
  book: (db: object, written: Mock) => Promise<unknown>;
  code?: string;
};

const callers: Caller[] = [
  {
    name: 'customer credit note',
    write: ['creditNote', 'updateMany'],
    rows: {
      creditNote: {
        findFirst: vi.fn().mockResolvedValue(draftCredit),
        findMany: vi.fn().mockResolvedValue([]),
      },
      invoice: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'inv-1',
          items: [],
          snapshot: { ...issuedSnapshot, date: '2026-12-01' },
        }),
      },
    },
    book: (db) =>
      new CreditNotesService(
        db as never,
        tenantContext as never,
        none,
        none,
        none,
        none,
      ).updateDraft('cn-1', { expectedVersion: 1, date: IN_CLOSING }),
  },
  {
    name: 'bank transfer of a customer for several invoices',
    write: ['payment', 'create'],
    rows: {
      customer: { findFirst: vi.fn().mockResolvedValue({ id: 'c-1' }) },
      payment: { findFirst: vi.fn().mockResolvedValue(null) },
      invoice: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'inv-1',
            date_day: new Date('2026-12-01'),
            legal_entity_id: 'le-1',
          },
        ]),
        // The first read of the booking itself.
        findFirst: vi.fn(() => Promise.reject(new Error(BOOKED))),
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
    rows: { vehiclePurchase: carPurchase([]) },
    book: (db) => payables(db).payBank('p-1', IN_CLOSING, NOW),
  },
  {
    name: 'cancelled payment of a car',
    write: ['auditLog', 'create'],
    rows: {
      vehiclePurchase: carPurchase([{ id: 'pay-1', paid_at: DAY }]),
      vehiclePurchasePayment: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    },
    book: (db, written) =>
      payables(db, written).cancelPayment('p-1', 'pay-1', 'Irrtum', NOW),
  },
  {
    name: 'vehicle cost',
    write: ['vehicleLedgerEntry', 'create'],
    rows: {
      vehicle: { findFirst: vi.fn().mockResolvedValue({ id: 'v-1' }) },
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
    name: 'bank matching of a supplier bill',
    write: ['purchaseInvoicePayment', 'create'],
    rows: bankRows(debit),
    book: (db, written) =>
      bank(db, written).confirm('bt-1', {
        expectedVersion: 1,
        invoiceId: 'bill-1',
      }),
  },
  {
    name: 'bank matching of a collective debit',
    write: ['purchaseInvoicePayment', 'create'],
    rows: bankRows(debit),
    book: (db, written) =>
      bank(db, written).confirmCollective('bt-1', {
        expectedVersion: 1,
      } as never),
  },
  {
    name: 'undone bank matching',
    write: ['purchaseInvoicePayment', 'updateMany'],
    rows: bankRows({ ...debit, status: 'MATCHED' }),
    code: 'BANK_PERIOD_LOCKED',
    book: (db, written) =>
      bank(db, written).undo('bt-1', { expectedVersion: 1 }),
  },
  // These book today: the day is closed only when the closing date is set while they wait for the lock.
  {
    name: 'counter payment',
    write: ['cashMovement', 'updateMany'],
    closingUntil: '2027-01-10',
    book: (db) =>
      new RegisterPaymentService(
        db as never,
        none,
        none,
        none,
        none,
        none,
      ).lockMovement(
        db as never,
        { tenantId: 'tenant-1' } as never,
        { site_id: 'site-1', legal_entity_id: 'le-1' } as never,
        { id: 'move-1' } as never,
      ),
  },
  {
    name: 'paid back customer credit',
    write: ['customerAdvance', 'updateMany'],
    closingUntil: '2027-01-10',
    rows: {
      customerAdvance: {
        findFirst: vi.fn().mockResolvedValue({
          legal_entity_id: 'le-1',
          remaining_amount: new Prisma.Decimal(5),
        }),
      },
      siteMembership: {
        findFirst: vi.fn().mockResolvedValue({ id: 's-1' }),
        findMany: vi.fn().mockResolvedValue([{ site_id: 'site-1' }]),
      },
    },
    book: (db) =>
      new CustomerAdvancesService(db as never, tenantContext as never).payBack(
        'a-1',
        { reference: 'x' },
      ),
  },
];

describe('bookings into a month in closing (AUT-4900)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
  });
  afterEach(() => {
    vi.useRealTimers();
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
