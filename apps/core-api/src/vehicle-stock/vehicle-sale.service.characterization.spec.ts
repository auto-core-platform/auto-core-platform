import { ordinaryEInvoiceIssuance } from '../e-invoice/e-invoice-issuance.spec.support.js';
import {
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditLogAction,
  Prisma,
  VehicleAcquisitionKind,
  VehicleInventoryRole,
  VehicleListingDesiredState,
  VehicleListingExportState,
  VehiclePurchaseSellerType,
  VehiclePurchaseStatus,
  VehicleSaleStatus,
  VehicleStockStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { InvoiceSnapshotCommitService } from '../invoices/invoice-snapshot-commit.service.js';
import { VehicleLedgerService } from './vehicle-ledger.service.js';
import { VehicleSaleService } from './vehicle-sale.service.js';
import { VehicleSaleTransitionService } from './vehicle-sale-transition.service.js';
import { VehicleSaleFinalizeService } from './vehicle-sale-finalize.service.js';
import { AuditService } from '../audit/audit.service.js';
import { RequestContextService } from '../common/services/request-context.service.js';
import { Autoscout24DmsListingPushService } from '../vehicle/listing-export/autoscout24-dms/autoscout24-dms-listing-push.service.js';
import type { CreateVehicleSaleDto } from './dto/create-vehicle-sale.dto.js';
import type { PatchVehicleSaleDto } from './dto/patch-vehicle-sale.dto.js';
import type { CorrectGewaehrleistungSnapshotDto } from './dto/correct-gewaehrleistung-snapshot.dto.js';
import { calendarYearInVienna } from '../workshop/workshop-estimate-number.helpers.js';
import { invoiceNumberTableMocks } from '../finance/legal-entity-finance-settings.spec.support.js';

/**
 * Characterizes the public sale flows (create, draft update, correction, finalize) before and
 * after the service is split. Assertions name the guard order, error text and persisted writes,
 * so a refactor that changes any of them fails here.
 */
describe('VehicleSaleService characterization', () => {
  const tenantId = 'tenant-1';
  const vehicleId = 'vehicle-1';
  const saleId = 'sale-1';
  const customerId = 'customer-1';
  const year = new Date().getFullYear();
  // Invoices are numbered by the Vienna year, which starts an hour before the UTC year.
  const invoiceYear = calendarYearInVienna(new Date());

  const makePrisma = () => ({
    employee: {
      findFirst: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(1),
    },
    vehicleDeposit: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
    },
    vehicleSale: {
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn(),
      update: jest.fn(),
      create: jest.fn(),
    },
    vehicleSaleLine: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      create: jest.fn(),
    },
    vehicle: {
      findFirst: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    vehicleParty: { findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
    vehicleInspectionRecord: { findFirst: jest.fn().mockResolvedValue(null) },
    vehiclePurchase: {
      findFirst: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
    },
    vehiclePurchaseLoan: { findFirst: jest.fn().mockResolvedValue(null) },
    vehicleListing: { findFirst: jest.fn().mockResolvedValue(null) },
    vehicleListingChannel: { update: jest.fn() },
    customer: { findFirst: jest.fn() },
    tenant: { findFirst: jest.fn().mockResolvedValue(null) },
    loanerBooking: { findFirst: jest.fn().mockResolvedValue(null) },
    workshopOrder: { count: jest.fn(), findFirst: jest.fn() },
    vehicleLedgerEntry: { findMany: jest.fn() },
    invoiceSequence: { upsert: jest.fn() },
    invoiceDownPayment: { findMany: jest.fn().mockResolvedValue([]) },
    invoice: {
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(),
      updateMany: jest.fn(),
    },
    user: { findFirst: jest.fn() },
    payment: { create: jest.fn() },
    ...invoiceNumberTableMocks(),
    site: { findFirst: jest.fn().mockResolvedValue(null) },
    financeSettings: {
      upsert: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    revenueGroup: { findMany: jest.fn().mockResolvedValue([]) },

    $queryRaw: jest.fn(),
    $transaction: jest.fn(),
  });

  let service: VehicleSaleService;
  let transitions: VehicleSaleTransitionService;
  let finalizer: VehicleSaleFinalizeService;
  let prisma: ReturnType<typeof makePrisma>;
  let ledger: { listForVehicle: jest.Mock; append: jest.Mock };
  let auditService: { recordTenantMutation: jest.Mock };
  let snapshotCommit: Record<string, jest.Mock>;

  /** Resolves with the error a rejected call throws, and fails the test when the call succeeds. */
  const rejectionOf = (work: Promise<unknown>): Promise<unknown> =>
    work.then(
      () => {
        throw new Error('expected the call to reject');
      },
      (error: unknown) => error,
    );

  const vehicleFixture = (overrides: Record<string, unknown> = {}) => ({
    id: vehicleId,
    make: 'Peugeot',
    model: '308',
    year: 2024,
    vin: 'VIN-1',
    inventory_role: VehicleInventoryRole.USED,
    stock_status: VehicleStockStatus.IN_STOCK,
    stock_received_at: new Date('2026-09-01T00:00:00.000Z'),
    first_registration_date: new Date('2020-01-01T00:00:00.000Z'),
    reserved_for_customer_id: null,
    location: { site_id: 'site-1' },
    ...overrides,
  });

  const customerFixture = () => ({
    id: customerId,
    type: 'PRIVATE',
    first_name: 'Ada',
    last_name: 'Lovelace',
  });

  const saleFixture = (overrides: Record<string, unknown> = {}) => ({
    id: saleId,
    tenant_id: tenantId,
    site_id: 'site-1',
    vehicle_id: vehicleId,
    customer_id: customerId,
    status: VehicleSaleStatus.DRAFT,
    sale_price: new Prisma.Decimal(10000),
    trade_in_purchase_id: null,
    contract_concluded_at: new Date('2026-10-02T00:00:00.000Z'),
    handed_over_at: new Date('2026-10-08T00:00:00.000Z'),
    buyer_is_consumer: true,
    gewaehrleistung_shortened_negotiated: false,
    gewaehrleistung_note: null,
    vehicle: vehicleFixture(),
    customer: customerFixture(),
    lines: [],
    ...overrides,
  });

  const tradeInFixture = (overrides: Record<string, unknown> = {}) => ({
    id: 'purchase-1',
    tenant_id: tenantId,
    site_id: 'site-1',
    status: VehiclePurchaseStatus.RECEIVED,
    acquisition_kind: VehicleAcquisitionKind.TRADE_IN,
    seller_type: VehiclePurchaseSellerType.CUSTOMER,
    customer_id: customerId,
    vin: 'TRADE-VIN-1',
    make: 'Skoda',
    model: 'Octavia',
    year: 2019,
    first_registration_date: new Date('2019-03-01T00:00:00.000Z'),
    purchase_price: new Prisma.Decimal(2000),
    ...overrides,
  });

  const createDto = (overrides: Record<string, unknown> = {}) =>
    ({
      vehicle_id: vehicleId,
      customer_id: customerId,
      sale_price: 10000,
      ...overrides,
    }) as unknown as CreateVehicleSaleDto;

  /**
   * Primes every write the finalize transaction makes. The sale is read three times: the initial
   * read, the locked draft read, and the posted read after the guarded status update.
   */
  const primeFinalize = (
    sale: ReturnType<typeof saleFixture>,
    options: {
      purchase?: ReturnType<typeof tradeInFixture> | null;
      stockGuardCount?: number;
      invoiceNumberCount?: number;
    } = {},
  ) => {
    prisma.vehicleSale.findFirst
      .mockResolvedValueOnce(sale)
      .mockResolvedValueOnce(sale)
      .mockResolvedValueOnce(sale);
    prisma.vehicle.findFirst.mockResolvedValue(sale.vehicle);
    prisma.customer.findFirst.mockResolvedValue(sale.customer);
    prisma.workshopOrder.count.mockResolvedValue(0);
    prisma.vehicleLedgerEntry.findMany.mockResolvedValue([
      {
        entry_type: 'PURCHASE',
        amount: new Prisma.Decimal('8000'),
        posting_date: new Date(),
        reversal_of_id: null,
        vehicle_sale_id: null,
      },
    ]);
    prisma.site.findFirst.mockResolvedValue({
      legal_entity: { country_iso: 'AT' },
    });
    prisma.vehicleSale.updateMany.mockResolvedValue({ count: 1 });
    // setOwnerInTx: a vehicle without an OWNER party yet.
    prisma.vehicleParty.findMany.mockResolvedValue([]);
    prisma.vehicleParty.create.mockImplementation(async ({ data }) => data);
    // The tax case is looked up by vehicle, the trade-in by its id.
    prisma.vehiclePurchase.findFirst.mockImplementation(async ({ where }) =>
      where.vehicle_id ? null : (options.purchase ?? null),
    );
    prisma.invoiceSequence.upsert.mockResolvedValue({ current: 1 });
    prisma.invoice.create.mockImplementation(async ({ data }) => ({
      id: 'invoice-1',
      ...data,
      items: [],
      customer: sale.customer,
      vehicle: sale.vehicle,
    }));
    prisma.invoice.updateMany.mockResolvedValue({
      count: options.invoiceNumberCount ?? 1,
    });
    // The row lock is a vehicle write too; only the stock write can find the car gone.
    prisma.vehicle.updateMany.mockImplementation((args: unknown) => {
      const { data } = args as { data: { stock_status?: null } };
      const count =
        data.stock_status === null ? (options.stockGuardCount ?? 1) : 1;
      return Promise.resolve({ count });
    });
  };

  beforeEach(() => {
    prisma = makePrisma();
    prisma.$queryRaw.mockResolvedValue([{ id: 'site-1', is_active: true }]);
    prisma.$transaction.mockImplementation(
      async (callback: (tx: typeof prisma) => Promise<unknown>) =>
        callback(prisma),
    );
    prisma.financeSettings.update.mockResolvedValue({
      next_vehicle_sale_number: 2,
    });
    ledger = {
      listForVehicle: jest.fn().mockResolvedValue([]),
      append: jest.fn(),
    };
    snapshotCommit = {
      lockCommitmentContext: jest.fn().mockResolvedValue({
        tenantId,
        ownership: { siteId: 'site-1', legalEntityId: 'le-1' },
      }),
      lockInvoiceRow: jest.fn().mockResolvedValue(undefined),
      prepareV2Snapshot: jest.fn().mockResolvedValue({
        snapshot: { schema_version: 2 },
        ownership: { siteId: 'site-1', legalEntityId: 'le-1' },
        supplyTo: new Date(),
      }),
      persistV2Snapshot: jest.fn().mockResolvedValue(undefined),
    };
    auditService = { recordTenantMutation: jest.fn() };
    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue(tenantId),
      getAuthenticatedUser: jest.fn().mockReturnValue({ userId: 'fb-user-1' }),
    };
    const siteContext = {
      getSiteId: jest.fn().mockResolvedValue('site-1'),
      listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']),
    };
    const requestContext = { getSource: jest.fn().mockReturnValue('API') };
    const autoscout24DmsPush = {
      deactivateAfterVehicleSale: jest.fn().mockResolvedValue(undefined),
    };
    service = new VehicleSaleService(
      prisma as unknown as PrismaService,
      tenantContext as unknown as TenantContextService,
      siteContext as unknown as SiteContextService,
      ledger as unknown as VehicleLedgerService,
    );
    transitions = new VehicleSaleTransitionService(
      prisma as unknown as PrismaService,
      tenantContext as unknown as TenantContextService,
      siteContext as unknown as SiteContextService,
      service,
      auditService as unknown as AuditService,
      requestContext as unknown as RequestContextService,
    );
    finalizer = new VehicleSaleFinalizeService(
      prisma as unknown as PrismaService,
      tenantContext as unknown as TenantContextService,
      siteContext as unknown as SiteContextService,
      service,
      ledger as unknown as VehicleLedgerService,
      snapshotCommit as unknown as InvoiceSnapshotCommitService,
      auditService as unknown as AuditService,
      requestContext as unknown as RequestContextService,
      autoscout24DmsPush as unknown as Autoscout24DmsListingPushService,
      ordinaryEInvoiceIssuance(),
    );
  });

  describe('create guards', () => {
    it('refuses a vehicle that is not dealer stock', async () => {
      prisma.vehicle.findFirst.mockResolvedValue(
        vehicleFixture({ inventory_role: VehicleInventoryRole.CUSTOMER }),
      );
      const error = await rejectionOf(service.create(createDto()));
      expect(error).toBeInstanceOf(ConflictException);
      expect(error).toMatchObject({ message: 'Vehicle is not dealer stock' });
    });

    it.each([VehicleInventoryRole.NEW, VehicleInventoryRole.DEMO])(
      'AUT-3579: accepts a %s vehicle as sellable dealer stock',
      async (inventory_role) => {
        prisma.vehicle.findFirst.mockResolvedValue(
          vehicleFixture({ inventory_role }),
        );
        prisma.workshopOrder.count.mockResolvedValue(0);
        prisma.customer.findFirst.mockResolvedValue(customerFixture());
        await expect(
          service.assertSellable(tenantId, vehicleId, customerId),
        ).resolves.toMatchObject({ id: customerId });
      },
    );

    it('refuses a vehicle that is neither in stock nor reserved', async () => {
      prisma.vehicle.findFirst.mockResolvedValue(
        vehicleFixture({ stock_status: VehicleStockStatus.SOLD }),
      );
      const error = await rejectionOf(service.create(createDto()));
      expect(error).toBeInstanceOf(ConflictException);
      expect(error).toMatchObject({
        message: 'Vehicle is not available for sale',
      });
    });

    it('refuses a vehicle reserved for another buyer', async () => {
      prisma.vehicle.findFirst.mockResolvedValue(
        vehicleFixture({
          stock_status: VehicleStockStatus.RESERVED,
          reserved_for_customer_id: 'customer-2',
        }),
      );
      const error = await rejectionOf(service.create(createDto()));
      expect(error).toBeInstanceOf(ConflictException);
      expect(error).toMatchObject({
        message: 'Vehicle is reserved for a different customer',
      });
    });

    it.each([
      [
        { first_name: 'Susi', last_name: 'Sorglos', company_name: null },
        'Susi Sorglos',
      ],
      [
        {
          first_name: 'Susi',
          last_name: 'Sorglos',
          company_name: 'Sorglos GmbH',
        },
        'Sorglos GmbH',
      ],
    ])(
      'names the reserving customer %j in the error code body',
      async (reserved, customerName) => {
        prisma.vehicle.findFirst.mockResolvedValue({
          ...vehicleFixture({
            stock_status: VehicleStockStatus.RESERVED,
            reserved_for_customer_id: 'customer-2',
          }),
          reserved_for_customer: reserved,
        });
        const error = await rejectionOf(service.create(createDto()));
        expect((error as ConflictException).getResponse()).toMatchObject({
          code: 'VEHICLE_SALE_RESERVED_FOR_OTHER_CUSTOMER',
          customerName,
        });
      },
    );

    it('lets the reserved buyer past the sellability checks', async () => {
      prisma.vehicle.findFirst.mockResolvedValue(
        vehicleFixture({
          stock_status: VehicleStockStatus.RESERVED,
          reserved_for_customer_id: customerId,
          location: null,
        }),
      );
      prisma.customer.findFirst.mockResolvedValue(customerFixture());
      prisma.workshopOrder.count.mockResolvedValue(0);
      // The lot check is the first guard after sellability, so reaching it proves the buyer passed.
      const error = await rejectionOf(service.create(createDto()));
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(error).toMatchObject({
        message:
          'Vehicle is parked at a lot that does not belong to the active site',
      });
    });

    it('refuses a vehicle with an open stock-prep workshop order', async () => {
      prisma.vehicle.findFirst.mockResolvedValue(vehicleFixture());
      prisma.customer.findFirst.mockResolvedValue(customerFixture());
      prisma.workshopOrder.count.mockResolvedValue(1);
      const error = await rejectionOf(service.create(createDto()));
      expect(error).toBeInstanceOf(ConflictException);
      expect(error).toMatchObject({
        message: 'Vehicle has an open stock-prep workshop order',
      });
      expect(prisma.workshopOrder.count).toHaveBeenCalledWith({
        where: expect.objectContaining({
          tenant_id: tenantId,
          site_id: 'site-1',
          vehicle_id: vehicleId,
        }),
      });
    });

    it('refuses an unknown buyer', async () => {
      prisma.vehicle.findFirst.mockResolvedValue(vehicleFixture());
      prisma.workshopOrder.count.mockResolvedValue(0);
      prisma.customer.findFirst.mockResolvedValue(null);
      const error = await rejectionOf(service.create(createDto()));
      expect(error).toBeInstanceOf(NotFoundException);
      expect(error).toMatchObject({
        message: `Customer ${customerId} not found`,
      });
    });

    it('refuses a vehicle parked on another site lot', async () => {
      prisma.vehicle.findFirst.mockResolvedValue(
        vehicleFixture({ location: { site_id: 'site-2' } }),
      );
      prisma.customer.findFirst.mockResolvedValue(customerFixture());
      prisma.workshopOrder.count.mockResolvedValue(0);
      const error = await rejectionOf(service.create(createDto()));
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(error).toMatchObject({
        message:
          'Vehicle is parked at a lot that does not belong to the active site',
      });
    });

    it('refuses an unknown vehicle', async () => {
      prisma.vehicle.findFirst.mockResolvedValue(null);
      const error = await rejectionOf(service.create(createDto()));
      expect(error).toBeInstanceOf(NotFoundException);
      expect(error).toMatchObject({
        message: `Vehicle ${vehicleId} not found`,
      });
    });
  });

  describe('create', () => {
    it('stores a DRAFT sale for the active site with the next VS number and hides archive internals', async () => {
      prisma.vehicle.findFirst.mockResolvedValue(vehicleFixture());
      prisma.customer.findFirst.mockResolvedValue(customerFixture());
      prisma.workshopOrder.count.mockResolvedValue(0);
      prisma.vehicleSale.create.mockImplementation(async ({ data }) => ({
        id: saleId,
        status: VehicleSaleStatus.DRAFT,
        kaufvertrag_snapshot: { schema_version: 1 },
        kaufvertrag_archive_key: 'internal-key',
        ...data,
      }));

      const created = await service.create(createDto());

      expect(prisma.vehicleSale.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          tenant_id: tenantId,
          site_id: 'site-1',
          sale_number: `VS-${year}-0001`,
          vehicle_id: vehicleId,
          customer_id: customerId,
          sale_price: new Prisma.Decimal(10000),
        }),
      });
      expect(prisma.financeSettings.update).toHaveBeenCalledWith({
        where: { tenant_id: tenantId },
        data: { next_vehicle_sale_number: { increment: 1 } },
        select: { next_vehicle_sale_number: true },
      });
      expect(created).toMatchObject({
        id: saleId,
        status: VehicleSaleStatus.DRAFT,
        sale_number: `VS-${year}-0001`,
      });
      expect(created).not.toHaveProperty('kaufvertrag_snapshot');
      expect(created).not.toHaveProperty('kaufvertrag_archive_key');
    });

    it('defaults the seller to the employee of the signed-in user', async () => {
      prisma.vehicle.findFirst.mockResolvedValue(vehicleFixture());
      prisma.customer.findFirst.mockResolvedValue(customerFixture());
      prisma.workshopOrder.count.mockResolvedValue(0);
      prisma.employee.findFirst.mockResolvedValue({ id: 'employee-own' });
      prisma.vehicleSale.create.mockImplementation(async ({ data }) => data);

      await service.create(createDto());

      expect(prisma.employee.findFirst).toHaveBeenCalledWith({
        where: { tenant_id: tenantId, user_id: 'fb-user-1', is_active: true },
        select: { id: true },
      });
      expect(prisma.vehicleSale.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ seller_employee_id: 'employee-own' }),
      });
    });

    it('stores an explicitly chosen seller of the tenant', async () => {
      prisma.vehicle.findFirst.mockResolvedValue(vehicleFixture());
      prisma.customer.findFirst.mockResolvedValue(customerFixture());
      prisma.workshopOrder.count.mockResolvedValue(0);
      prisma.vehicleSale.create.mockImplementation(async ({ data }) => data);

      await service.create({
        ...createDto(),
        seller_employee_id: 'employee-2',
      });

      expect(prisma.employee.count).toHaveBeenCalledWith({
        where: { id: 'employee-2', tenant_id: tenantId, is_active: true },
      });
      expect(prisma.vehicleSale.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ seller_employee_id: 'employee-2' }),
      });
    });

    it('rejects a seller outside the tenant', async () => {
      prisma.vehicle.findFirst.mockResolvedValue(vehicleFixture());
      prisma.customer.findFirst.mockResolvedValue(customerFixture());
      prisma.workshopOrder.count.mockResolvedValue(0);
      prisma.employee.count.mockResolvedValue(0);

      await expect(
        service.create({ ...createDto(), seller_employee_id: 'foreign' }),
      ).rejects.toThrow('Seller must be an active employee of this tenant');
      expect(prisma.vehicleSale.create).not.toHaveBeenCalled();
    });
  });

  describe('findOne', () => {
    it('refuses a sale outside the authorized sites', async () => {
      prisma.vehicleSale.findFirst.mockResolvedValue(null);
      const error = await rejectionOf(service.findOne(saleId));
      expect(error).toBeInstanceOf(NotFoundException);
      expect(error).toMatchObject({
        message: `Vehicle sale ${saleId} not found`,
      });
      expect(prisma.vehicleSale.findFirst.mock.calls[0][0].where).toMatchObject(
        {
          id: saleId,
          tenant_id: tenantId,
          site_id: { in: ['site-1'] },
        },
      );
    });

    it('adds the cost basis, margin VAT and amount due previews, netting an attached trade-in', async () => {
      prisma.vehicleSale.findFirst.mockResolvedValue({
        ...saleFixture({ trade_in_purchase_id: 'purchase-1' }),
        invoice: null,
      });
      prisma.vehiclePurchase.findFirst.mockResolvedValue(tradeInFixture());
      ledger.listForVehicle.mockResolvedValue([]);

      const detail = await service.findOne(saleId);

      expect(detail).toMatchObject({
        id: saleId,
        invoice: null,
        trade_in_purchase: { id: 'purchase-1' },
      });
      expect(detail.cost_basis_preview.toFixed(2)).toBe('0.00');
      expect(detail.amount_due_preview?.toFixed(2)).toBe('8000.00');
      expect(ledger.listForVehicle).toHaveBeenCalledWith(vehicleId);
    });

    const financedSale = () => {
      prisma.vehicleSale.findFirst.mockResolvedValue({
        ...saleFixture({
          sale_price: new Prisma.Decimal(30000),
          trade_in_purchase_id: 'purchase-1',
          financing: {
            kind: 'LOAN',
            state: 'APPROVED',
            financed_amount: new Prisma.Decimal(20000),
            planned_handover_on: null,
            approval_valid_until: null,
          },
        }),
      });
      prisma.vehiclePurchase.findFirst.mockResolvedValue(
        tradeInFixture({ purchase_price: new Prisma.Decimal(10000) }),
      );
    };

    it.each<[string, { amount: Prisma.Decimal | null } | null, unknown[]]>([
      ['no loan', null, ['20000.00', '0.00', '20000.00']],
      [
        'a known loan',
        { amount: new Prisma.Decimal(6000) },
        ['26000.00', '6000.00', '20000.00'],
      ],
      [
        'a loan above the trade-in value',
        { amount: new Prisma.Decimal(12000) },
        ['30000.00', '10000.00', '20000.00'],
      ],
      ['an unknown loan amount', { amount: null }, [null, null, null]],
    ])(
      'AUT-4791: shows the same rest in amount due and financing with %s',
      async (_what, loan, [due, customer, bank]) => {
        financedSale();
        prisma.vehiclePurchaseLoan.findFirst.mockResolvedValue(loan);

        const detail = await service.findOne(saleId);

        expect(detail.amount_due_preview?.toFixed(2) ?? null).toBe(due);
        expect(detail.financing).toMatchObject({
          customer_open: customer,
          bank_open: bank,
        });
      },
    );
  });

  describe('draft and correction guards', () => {
    it.each([VehicleSaleStatus.INVOICED, VehicleSaleStatus.CANCELLED])(
      'refuses to update a %s sale',
      async (status) => {
        prisma.vehicleSale.findFirst.mockResolvedValue(saleFixture({ status }));
        const error = await rejectionOf(
          transitions.updateDraft(saleId, {
            sale_price: 1,
          }),
        );
        expect(error).toBeInstanceOf(UnprocessableEntityException);
        expect(error).toMatchObject({
          message: 'Only DRAFT sales can be updated',
          response: { code: 'VEHICLE_SALE_EDIT_NOT_DRAFT' },
        });
        expect(prisma.vehicleSale.updateMany).not.toHaveBeenCalled();
      },
    );

    it('writes a draft update guarded by the DRAFT status and returns the refreshed sale', async () => {
      const sale = { ...saleFixture(), invoice: null };
      prisma.vehicleSale.findFirst.mockResolvedValue(sale);
      prisma.vehicleSale.updateMany.mockResolvedValue({ count: 1 });

      const detail = await transitions.updateDraft(saleId, {
        sale_price: 12000,
      });

      expect(prisma.vehicleSale.updateMany).toHaveBeenCalledWith({
        where: {
          id: saleId,
          tenant_id: tenantId,
          status: VehicleSaleStatus.DRAFT,
        },
        data: expect.objectContaining({
          sale_price: new Prisma.Decimal(12000),
        }),
      });
      expect(detail).toMatchObject({ id: saleId });
    });

    it('AUT-1737: saves an unchanged seller without checking that the employee is still active', async () => {
      prisma.vehicleSale.findFirst.mockResolvedValue({
        ...saleFixture(),
        seller_employee_id: 'employee-left',
      });
      prisma.vehicleSale.updateMany.mockResolvedValue({ count: 1 });
      prisma.employee.count.mockResolvedValue(0);

      await transitions.updateDraft(saleId, {
        sale_price: 12000,
        seller_employee_id: 'employee-left',
      });

      expect(prisma.employee.count).not.toHaveBeenCalled();
      expect(prisma.vehicleSale.updateMany).toHaveBeenCalled();
    });

    it('AUT-1737: refuses a newly chosen seller that is foreign or inactive', async () => {
      prisma.vehicleSale.findFirst.mockResolvedValue(saleFixture());
      prisma.employee.count.mockResolvedValue(0);

      await expect(
        transitions.updateDraft(saleId, { seller_employee_id: 'foreign' }),
      ).rejects.toThrow('Seller must be an active employee of this tenant');
      expect(prisma.vehicleSale.updateMany).not.toHaveBeenCalled();
    });

    it('AUT-1737: clears the seller with null', async () => {
      prisma.vehicleSale.findFirst.mockResolvedValue({
        ...saleFixture(),
        seller_employee_id: 'employee-1',
      });
      prisma.vehicleSale.updateMany.mockResolvedValue({ count: 1 });

      await transitions.updateDraft(saleId, { seller_employee_id: null });

      expect(prisma.employee.count).not.toHaveBeenCalled();
      expect(prisma.vehicleSale.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ seller_employee_id: null }),
        }),
      );
    });

    it('conflicts when the guarded draft update matches no row', async () => {
      prisma.vehicleSale.findFirst.mockResolvedValue(saleFixture());
      prisma.vehicleSale.updateMany.mockResolvedValue({ count: 0 });
      const error = await rejectionOf(
        transitions.updateDraft(saleId, { sale_price: 12000 }),
      );
      expect(error).toBeInstanceOf(ConflictException);
      expect(error).toMatchObject({
        message:
          'Vehicle sale state or site changed concurrently. Please refresh.',
      });
    });

    it('only corrects the Gewaehrleistung snapshot of an invoiced sale in the caller scope', async () => {
      prisma.vehicleSale.findFirst.mockResolvedValue(null);
      const error = await rejectionOf(
        transitions.correctGewaehrleistungSnapshot(saleId, {
          reason: 'Datum korrigiert',
          buyer_is_consumer: true,
          gewaehrleistung_shortened_negotiated: false,
        }),
      );
      expect(error).toBeInstanceOf(NotFoundException);
      expect(prisma.vehicleSale.findFirst.mock.calls[0][0].where).toMatchObject(
        {
          id: saleId,
          tenant_id: tenantId,
          site_id: { in: ['site-1'] },
          status: VehicleSaleStatus.INVOICED,
        },
      );
    });

    it('refuses a buyer change while a trade-in is attached', async () => {
      prisma.vehicleSale.findFirst.mockResolvedValue(
        saleFixture({ trade_in_purchase_id: 'purchase-1' }),
      );
      prisma.vehiclePurchase.findFirst.mockResolvedValue(tradeInFixture());
      const error = await rejectionOf(
        transitions.updateDraft(saleId, {
          customer_id: 'customer-2',
        }),
      );
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(error).toMatchObject({
        message: 'Remove the trade-in before changing the buyer of this sale',
      });
    });

    it('refuses a sale price below the attached trade-in allowance on update', async () => {
      prisma.vehicleSale.findFirst.mockResolvedValue(
        saleFixture({ trade_in_purchase_id: 'purchase-1' }),
      );
      prisma.vehiclePurchase.findFirst.mockResolvedValue(tradeInFixture());
      const error = await rejectionOf(
        transitions.updateDraft(saleId, {
          sale_price: 1500,
        }),
      );
      expect(error).toMatchObject({
        response: { code: 'TRADE_IN_ALLOWANCE_INVALID' },
      });
    });

    it('refuses a Gewaehrleistung correction without a reason', async () => {
      prisma.vehicleSale.findFirst.mockResolvedValue(
        saleFixture({ status: VehicleSaleStatus.INVOICED }),
      );
      const error = await rejectionOf(
        transitions.correctGewaehrleistungSnapshot(saleId, {
          reason: '   ',
          buyer_is_consumer: true,
          gewaehrleistung_shortened_negotiated: false,
        }),
      );
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(error).toMatchObject({
        message: 'Ein Korrekturgrund ist erforderlich.',
      });
      expect(auditService.recordTenantMutation).not.toHaveBeenCalled();
    });
  });

  describe('finalize', () => {
    it('refuses to finalize an unknown sale', async () => {
      prisma.vehicleSale.findFirst.mockResolvedValue(null);
      const error = await rejectionOf(finalizer.finalize(saleId));
      expect(error).toBeInstanceOf(NotFoundException);
      expect(error).toMatchObject({
        message: `Vehicle sale ${saleId} not found`,
      });
    });

    it.each([
      ['vanished', null],
      ['was already invoiced', VehicleSaleStatus.INVOICED],
      ['was cancelled', VehicleSaleStatus.CANCELLED],
    ])(
      'refuses to finalize when the draft %s between the two reads',
      async (_label, status) => {
        // The first read has no status filter. The locked re-read only matches a DRAFT, so it finds nothing.
        prisma.vehicleSale.findFirst
          .mockResolvedValueOnce(saleFixture(status ? { status } : {}))
          .mockResolvedValueOnce(null);
        const error = await rejectionOf(finalizer.finalize(saleId));
        expect(error).toBeInstanceOf(ConflictException);
        expect(error).toMatchObject({
          message:
            'Vehicle sale state or site changed concurrently. Please refresh.',
        });
        expect(
          prisma.vehicleSale.findFirst.mock.calls[1][0].where,
        ).toMatchObject({ status: VehicleSaleStatus.DRAFT });
        expect(prisma.invoice.create).not.toHaveBeenCalled();
      },
    );

    it('deactivates marketplace listing channels when finalizing', async () => {
      const sale = saleFixture();
      primeFinalize(sale);
      prisma.vehiclePurchase.findFirst.mockResolvedValue({ id: 'purchase-1' });
      prisma.vehicleListing.findFirst.mockResolvedValue({
        id: 'listing-1',
        channels: [
          {
            id: 'channel-1',
            export_state: VehicleListingExportState.FILE_GENERATED,
          },
        ],
      });

      await finalizer.finalize(saleId);

      expect(prisma.vehicleListingChannel.update).toHaveBeenCalledWith({
        where: { tenant_id: tenantId, id: 'channel-1' },
        data: {
          desired_state: VehicleListingDesiredState.INACTIVE,
          export_state: VehicleListingExportState.REMOVAL_REQUIRED,
          removal_revision: { increment: 1 },
        },
      });
    });

    it('ends the previous OWNER, BILL_TO and LEASING on finalize (AUT-4697)', async () => {
      const sale = saleFixture();
      primeFinalize(sale);
      const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
      const party = (id: string, role: string, customer: string) => ({
        id,
        tenant_id: tenantId,
        vehicle_id: vehicleId,
        customer_id: customer,
        role,
        valid_from: day('2020-01-01'),
        valid_to: null,
        source: 'MANUAL',
        notes: null,
        createdAt: day('2020-01-01'),
      });
      const parties = [
        party('p-owner', 'OWNER', 'customer-old'),
        party('p-bill', 'BILL_TO', 'customer-payer'),
        party('p-lease', 'LEASING', 'customer-lessor'),
      ];
      // The second timeline read sees the ended OWNER, as it does in the database.
      prisma.vehicleParty.findMany
        .mockResolvedValueOnce(parties)
        .mockResolvedValueOnce([
          { ...parties[0], valid_to: day('2026-01-01') },
          parties[1],
          parties[2],
        ]);

      await finalizer.finalize(saleId);

      expect(prisma.vehicleParty.update).toHaveBeenCalledTimes(3);
      for (const id of ['p-owner', 'p-bill', 'p-lease']) {
        expect(prisma.vehicleParty.update).toHaveBeenCalledWith({
          where: { tenant_id_id: { tenant_id: tenantId, id } },
          data: { valid_to: expect.any(Date) },
        });
      }
      expect(prisma.vehicleParty.create).toHaveBeenCalledTimes(1);
      expect(prisma.vehicleParty.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          role: 'OWNER',
          customer_id: customerId,
        }),
      });
    });

    it('finalizes to INVOICED with the next RE number and retires the vehicle from stock', async () => {
      const sale = saleFixture();
      primeFinalize(sale);

      const result = await finalizer.finalize(saleId);

      expect(result).toMatchObject({
        id: saleId,
        status: VehicleSaleStatus.INVOICED,
        invoice: { invoice_number: `RE-${invoiceYear}-0001` },
      });
      expect(prisma.invoice.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          tenant_id: tenantId,
          customer_id: customerId,
          vehicle_id: vehicleId,
          vehicle_sale_id: saleId,
          site_id: 'site-1',
          legal_entity_id: 'le-1',
          tax_mode: 'MARGIN_SCHEME',
          status: 'FINALIZED',
          total_gross: new Prisma.Decimal(10000),
        }),
        include: expect.any(Object),
      });
      expect(prisma.vehicle.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({
          id: vehicleId,
          tenant_id: tenantId,
          site_id: 'site-1',
          inventory_role: VehicleInventoryRole.USED,
        }),
        data: {
          stock_status: null,
          stock_received_at: null,
          stock_cost_basis: null,
          inventory_role: VehicleInventoryRole.CUSTOMER,
          reserved_for_customer_id: null,
          reserved_until: null,
          reservation_note: null,
          reservation_deposit: null,
          reserved_at: null,
          reserved_by_user_id: null,
        },
      });
      // The buyer becomes the OWNER through the party writer; the stock write sets no customer_id.
      expect(prisma.vehicleParty.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          vehicle_id: vehicleId,
          customer_id: customerId,
          role: 'OWNER',
          source: 'MANUAL',
        }),
      });
      expect(prisma.vehicle.updateMany).toHaveBeenLastCalledWith({
        where: { id: vehicleId, tenant_id: tenantId },
        data: { customer_id: customerId },
      });
      expect(ledger.append).toHaveBeenCalledWith(
        expect.objectContaining({
          vehicleId,
          vehicleSaleId: saleId,
        }),
        prisma,
      );
    });

    it('keeps the reservation deposit on the sale and guards it at the stock write (AUT-3575)', async () => {
      const deposit = new Prisma.Decimal(1000);
      const sale = saleFixture();
      const reserved = {
        ...sale,
        vehicle: {
          ...sale.vehicle,
          reserved_for_customer_id: customerId,
          reservation_deposit: deposit,
        },
      };
      primeFinalize(reserved as unknown as ReturnType<typeof saleFixture>);

      await finalizer.finalize(saleId);

      expect(prisma.vehicleSale.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            reservation_deposit_snapshot: deposit,
          }),
        }),
      );
      expect(prisma.vehicle.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            reserved_for_customer_id: customerId,
            reservation_deposit: deposit,
          }),
        }),
      );
    });

    it('refuses to finalize when the vehicle is no longer sellable at the stock guard', async () => {
      primeFinalize(saleFixture(), { stockGuardCount: 0 });
      const error = await rejectionOf(finalizer.finalize(saleId));
      expect(error).toBeInstanceOf(ConflictException);
      expect(error).toMatchObject({ message: 'Vehicle is no longer sellable' });
    });

    it('refuses to finalize when another request already numbered the invoice', async () => {
      primeFinalize(saleFixture(), { invoiceNumberCount: 0 });
      const error = await rejectionOf(finalizer.finalize(saleId));
      expect(error).toBeInstanceOf(ConflictException);
      expect(error).toMatchObject({
        message: 'Invoice was already transitioned by another request',
      });
      expect(prisma.vehicle.updateMany).not.toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ stock_status: null }),
        }),
      );
    });

    it.each([
      ['is missing at this site', null],
      [
        'is cancelled',
        tradeInFixture({ status: VehiclePurchaseStatus.CANCELLED }),
      ],
      [
        'is not a trade-in',
        tradeInFixture({ acquisition_kind: VehicleAcquisitionKind.DIRECT }),
      ],
      [
        'was bought from a vendor',
        tradeInFixture({ seller_type: VehiclePurchaseSellerType.VENDOR }),
      ],
      [
        'belongs to another customer',
        tradeInFixture({ customer_id: 'customer-2' }),
      ],
      ['sits at another site', tradeInFixture({ site_id: 'site-2' })],
      ['has no VIN', tradeInFixture({ vin: null })],
    ])('refuses to finalize when the trade-in %s', async (_label, purchase) => {
      primeFinalize(saleFixture({ trade_in_purchase_id: 'purchase-1' }), {
        purchase,
      });
      const error = await rejectionOf(finalizer.finalize(saleId));
      expect(error).toBeInstanceOf(ConflictException);
      expect(error).toMatchObject({
        message:
          'The trade-in vehicle is no longer valid for this sale. Please refresh.',
      });
    });

    it('refuses a trade-in whose VIN is the vehicle being sold', async () => {
      primeFinalize(saleFixture({ trade_in_purchase_id: 'purchase-1' }), {
        purchase: tradeInFixture({ vin: 'VIN-1' }),
      });
      const error = await rejectionOf(finalizer.finalize(saleId));
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(error).toMatchObject({
        response: { code: 'TRADE_IN_VIN_IS_SOLD_VEHICLE' },
      });
    });

    it('refuses a trade-in allowance above the sale price', async () => {
      primeFinalize(saleFixture({ trade_in_purchase_id: 'purchase-1' }), {
        purchase: tradeInFixture({ purchase_price: new Prisma.Decimal(20000) }),
      });
      const error = await rejectionOf(finalizer.finalize(saleId));
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(error).toMatchObject({
        response: { code: 'TRADE_IN_ALLOWANCE_INVALID' },
      });
    });

    it('books the trade-in as part payment of the full price and audits it', async () => {
      primeFinalize(saleFixture({ trade_in_purchase_id: 'purchase-1' }), {
        purchase: tradeInFixture(),
      });

      const result = await finalizer.finalize(saleId);

      expect(result).toMatchObject({
        status: VehicleSaleStatus.INVOICED,
        invoice: { invoice_number: `RE-${invoiceYear}-0001` },
      });
      const invoiceData = prisma.invoice.create.mock.calls[0][0].data;
      expect(invoiceData.total_gross.toFixed(2)).toBe('10000.00');
      expect(snapshotCommit.prepareV2Snapshot).toHaveBeenCalledWith(
        expect.objectContaining({
          inKindOffset: expect.objectContaining({
            amount: new Prisma.Decimal(2000),
          }),
        }),
      );
      expect(prisma.payment.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          tenant_id: 'tenant-1',
          invoice_id: 'invoice-1',
          method: 'TRADE_IN_OFFSET',
          status: 'SETTLED',
          amount: new Prisma.Decimal(2000),
        }),
      });
      expect(result.invoice.status).toBe('FINALIZED');
      expect(auditService.recordTenantMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'VehicleSale',
          entityId: saleId,
          action: AuditLogAction.UPDATE,
          before: null,
          after: expect.objectContaining({
            invoice_number: `RE-${invoiceYear}-0001`,
            trade_in_purchase_id: 'purchase-1',
            sale_price: '10000.00',
            trade_in_allowance: '2000.00',
            amount_due: '8000.00',
          }),
          diff: { status: VehicleSaleStatus.INVOICED },
        }),
        prisma,
      );
    });

    it('marks the invoice paid when the trade-in covers the whole price', async () => {
      primeFinalize(saleFixture({ trade_in_purchase_id: 'purchase-1' }), {
        purchase: tradeInFixture({ purchase_price: new Prisma.Decimal(10000) }),
      });

      const result = await finalizer.finalize(saleId);

      expect(result.invoice.status).toBe('PAID');
      // A later credit note reversal reopens to FINALIZED, which the margin report reads.
      expect(prisma.payment.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ bank_reopen_status: 'FINALIZED' }),
        }),
      );
      expect(prisma.invoice.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'PAID' }),
        }),
      );
    });
  });
});
