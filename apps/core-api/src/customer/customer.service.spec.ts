import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Test, TestingModule } from '@nestjs/testing';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { REVEAL_CUSTOMER_PHONES } from './customer-phones.js';
import { CustomerService } from './customer.service.js';
import { SiteContextService } from '../site/site-context.service.js';

describe('CustomerService', () => {
  let service: CustomerService;

  const registrationDocumentIntake = {
    findMany: jest.fn().mockResolvedValue([]),
    updateMany: jest.fn().mockResolvedValue({ count: 0 }),
  };
  const customer = {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn().mockResolvedValue([]),
    count: jest.fn().mockResolvedValue(0),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    delete: jest.fn(),
    deleteMany: jest.fn(),
  };
  const customerConsentUnsubscribeToken = {
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
  };
  const customerCommunicationState = {
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
  };
  const customerDunningBlock = {
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
  };
  const httpIdempotencyKey = {
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
  };
  const pickerlContactLog = {
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
  };
  const staffTask = {
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
  };
  const customerNote = {
    count: jest.fn(),
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
  };
  const signatureRequest = {
    findMany: jest.fn().mockResolvedValue([]),
    updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    count: jest.fn().mockResolvedValue(0),
  };
  const signatureRequestEvent = {
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
  };
  const auditLog = {
    findMany: jest.fn().mockResolvedValue([]),
    create: jest.fn().mockResolvedValue({ id: 'audit-1' }),
  };
  const mockGetAuthenticatedUser = jest.fn().mockReturnValue({
    id: 'user-1',
    role: 'SALES',
  });
  const tenantContext = {
    getTenantId: jest.fn().mockResolvedValue('tenant-1'),
    getAuthenticatedUser: mockGetAuthenticatedUser,
  };
  const mockPrisma = {
    site: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
    },
    customerMerge: { findFirst: jest.fn() },
    partsPriceGroup: { findFirst: jest.fn() },
    tenant: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ counter_collective_billing_enabled: false }),
    },
    registrationDocumentIntake,
    customer,
    auditLog,
    externalIdMapping: { findMany: jest.fn().mockResolvedValue([]) },
    customerConsentUnsubscribeToken,
    customerCommunicationState,
    customerDunningBlock,
    httpIdempotencyKey,
    pickerlContactLog,
    customerNote,
    staffTask,
    signatureRequest,
    signatureRequestEvent,
    $transaction: jest.fn(
      async (
        fn: (tx: {
          registrationDocumentIntake: typeof registrationDocumentIntake;
          customer: typeof customer;
          auditLog: typeof auditLog;
          customerConsentUnsubscribeToken: typeof customerConsentUnsubscribeToken;
          customerCommunicationState: typeof customerCommunicationState;
          customerDunningBlock: typeof customerDunningBlock;
          httpIdempotencyKey: typeof httpIdempotencyKey;
          pickerlContactLog: typeof pickerlContactLog;
          customerNote: typeof customerNote;
          staffTask: typeof staffTask;
          signatureRequest: typeof signatureRequest;
          signatureRequestEvent: typeof signatureRequestEvent;
          $queryRaw: jest.Mock;
        }) => Promise<unknown>,
      ) =>
        fn({
          registrationDocumentIntake,
          customer,
          auditLog,
          customerConsentUnsubscribeToken,
          customerCommunicationState,
          customerDunningBlock,
          httpIdempotencyKey,
          pickerlContactLog,
          customerNote,
          staffTask,
          signatureRequest,
          signatureRequestEvent,
          // The row lock of a customer write (AUT-4447).
          $queryRaw: jest.fn().mockResolvedValue([]),
        }),
    ),
    salesOrder: { count: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    invoice: { count: jest.fn() },
    dunningNotice: { count: jest.fn().mockResolvedValue(0) },
    workshopOrder: {
      count: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
    },
    vehicle: { count: jest.fn() },
    vehiclePurchase: { count: jest.fn() },
    vehicleSale: { count: jest.fn() },
    vehicleDeposit: { count: jest.fn() },
    customerAdvance: { count: jest.fn() },
    workshopTask: { count: jest.fn() },
    vehicleOrder: { count: jest.fn().mockResolvedValue(0) },
    vehicleSaleFinancing: { count: jest.fn().mockResolvedValue(0) },
    vehicleTestDrive: { count: jest.fn().mockResolvedValue(0) },
    salesDelivery: { count: jest.fn().mockResolvedValue(0) },
    customerContactPoint: { count: jest.fn() },
    customerConsent: { count: jest.fn() },
    vehicleParty: { count: jest.fn() },
    loanerBooking: { count: jest.fn() },
    tyreSet: { count: jest.fn() },
    legacyDocument: { count: jest.fn() },
    costBearerPayer: { count: jest.fn().mockResolvedValue(0) },
    customerPrivacyNoticeReceipt: { count: jest.fn().mockResolvedValue(0) },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CustomerService,
        { provide: PrismaService, useValue: mockPrisma },
        {
          provide: TenantContextService,
          useValue: tenantContext,
        },
        {
          provide: SiteContextService,
          useValue: {
            listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']),
          },
        },
      ],
    }).compile();

    service = module.get<CustomerService>(CustomerService);
    jest.clearAllMocks();
    tenantContext.getTenantId.mockResolvedValue('tenant-1');
    mockGetAuthenticatedUser.mockReturnValue({
      id: 'user-1',
      role: 'SALES',
    });
    mockPrisma.customerContactPoint.count.mockResolvedValue(0);
    mockPrisma.vehicleParty.count.mockResolvedValue(0);
    mockPrisma.costBearerPayer.count.mockResolvedValue(0);
    mockPrisma.workshopTask.count.mockResolvedValue(0);
    mockPrisma.customerPrivacyNoticeReceipt.count.mockResolvedValue(0);
    signatureRequest.count.mockResolvedValue(0);
    signatureRequest.findMany.mockResolvedValue([]);
    mockPrisma.customerConsent.count.mockResolvedValue(0);
    mockPrisma.customerNote.count.mockResolvedValue(0);
    customer.findMany.mockResolvedValue([]);
    mockPrisma.externalIdMapping.findMany.mockResolvedValue([]);
  });

  it('searches exact legacy customer numbers across source companies within the tenant', async () => {
    mockPrisma.externalIdMapping.findMany.mockResolvedValue([
      { entity_id: 'customer-1' },
      { entity_id: 'customer-2' },
    ]);

    await service.findAll('00123');

    expect(mockPrisma.externalIdMapping.findMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        entity_type: 'CUSTOMER',
        external_id: '00123',
      },
      select: { entity_id: true },
    });
    expect(customer.findMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: 'tenant-1',
      OR: expect.arrayContaining([
        { id: { in: ['customer-1', 'customer-2'] } },
      ]),
    });
  });

  it('searches plate, VIN, phone and full names like the cursor list', async () => {
    await service.findAll('W-12345AB');

    const where = JSON.stringify(customer.findMany.mock.calls[0][0].where);
    expect(where).toContain('"tenant_id":"tenant-1"');
    expect(where).toContain('"plate_normalized":{"contains":"W12345AB"}');
    expect(where).toContain('"vehicles":{"some":{"tenant_id":"tenant-1"');
  });

  it('loads legacy customer numbers for the whole page in one lookup', async () => {
    customer.findMany.mockResolvedValue([
      { id: 'customer-1' },
      { id: 'customer-2' },
    ]);
    customer.count.mockResolvedValue(2);
    mockPrisma.externalIdMapping.findMany.mockResolvedValue([
      {
        entity_id: 'customer-1',
        source_system: 'legacy_system:company_a',
        external_id: '00123',
      },
      {
        entity_id: 'customer-2',
        source_system: 'legacy_system:company_b',
        external_id: '00123',
      },
    ]);

    const result = await service.findAll({ skip: 0, take: 25 });

    expect(result.data).toEqual([
      {
        id: 'customer-1',
        legacy_ids: [
          { source_system: 'legacy_system:company_a', external_id: '00123' },
        ],
      },
      {
        id: 'customer-2',
        legacy_ids: [
          { source_system: 'legacy_system:company_b', external_id: '00123' },
        ],
      },
    ]);
    expect(mockPrisma.externalIdMapping.findMany).toHaveBeenCalledTimes(1);
    expect(
      mockPrisma.externalIdMapping.findMany.mock.calls[0][0].where,
    ).toEqual({
      tenant_id: 'tenant-1',
      entity_type: 'CUSTOMER',
      entity_id: { in: ['customer-1', 'customer-2'] },
    });
  });

  it('returns every source number on customer detail without exposing mapping internals', async () => {
    customer.findFirst.mockResolvedValue({
      id: 'customer-1',
      further_phones: [],
      vehicles: [],
      workshop_orders: [],
      invoices: [],
    });
    mockPrisma.externalIdMapping.findMany.mockResolvedValue([
      {
        entity_id: 'customer-1',
        source_system: 'legacy_system:company_a',
        external_id: '00123',
      },
      {
        entity_id: 'customer-1',
        source_system: 'legacy_system:company_b',
        external_id: '00456',
      },
    ]);

    const result = await service.findOne('customer-1');

    expect(result).toHaveProperty('legacy_ids', [
      { source_system: 'legacy_system:company_a', external_id: '00123' },
      { source_system: 'legacy_system:company_b', external_id: '00456' },
    ]);
  });

  it('does not expose identity resolution state from customer detail vehicles', async () => {
    const vehicle = {
      id: 'vehicle-1',
      identity_resolution_generation: 'generation-1',
      identity_resolution_token: 'token-1',
    };
    mockPrisma.customer.findFirst.mockResolvedValue({
      id: 'customer-1',
      further_phones: [],
      vehicles: [vehicle],
      sales_orders: [],
      workshop_orders: [{ vehicle }],
      invoices: [],
    });
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.invoice.count.mockResolvedValue(0);

    const result = await service.findOne('customer-1');

    const [firstVehicle] = result.vehicles ?? [];
    const [firstOrder] = result.workshop_orders ?? [];
    expect(firstVehicle).not.toHaveProperty('identity_resolution_generation');
    expect(firstVehicle).not.toHaveProperty('identity_resolution_token');
    expect(firstOrder.vehicle).not.toHaveProperty(
      'identity_resolution_generation',
    );
    expect(firstOrder.vehicle).not.toHaveProperty('identity_resolution_token');
  });

  it('returns paginated history metadata for workshop orders and invoices', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({
      id: 'customer-1',
      further_phones: [],
      vehicles: [],
      sales_orders: [],
      workshop_orders: [],
      invoices: [],
    });
    mockPrisma.workshopOrder.count.mockResolvedValue(45);
    mockPrisma.invoice.count.mockResolvedValue(12);

    const result = await service.findOne('customer-1', {
      historyPage: 2,
      historyLimit: 10,
    });

    expect(mockPrisma.customer.findFirst).toHaveBeenCalledWith({
      where: { id: 'customer-1', tenant_id: 'tenant-1' },
      include: expect.objectContaining({
        sales_orders: expect.objectContaining({ skip: 10, take: 10 }),
        workshop_orders: expect.objectContaining({ skip: 10, take: 10 }),
        invoices: expect.objectContaining({ skip: 10, take: 10 }),
      }),
      omit: { counter_collective_billing: true, ...REVEAL_CUSTOMER_PHONES },
    });
    expect(result.workshop_orders_meta).toEqual({
      page: 2,
      pageSize: 10,
      totalCount: 45,
      pageCount: 5,
      hasMore: true,
    });
    expect(result.invoices_meta).toEqual({
      page: 2,
      pageSize: 10,
      totalCount: 12,
      pageCount: 2,
      hasMore: false,
    });
  });

  it('redacts unauthorized dealer operational fields from customer vehicles', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({
      id: 'customer-1',
      further_phones: [],
      vehicles: [
        {
          id: 'vehicle-1',
          make: 'Volkswagen',
          model: 'Golf',
          year: 2020,
          inventory_role: 'USED',
          stock_status: 'IN_STOCK',
          location_id: 'lot-site-2',
          location: { id: 'lot-site-2', site_id: 'site-2' },
          reserved_for_customer_id: 'customer-2',
          reserved_for_customer: { id: 'customer-2' },
        },
      ],
      sales_orders: [],
      workshop_orders: [],
      invoices: [],
    });
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.invoice.count.mockResolvedValue(0);

    const result = await service.findOne('customer-1');
    const [vehicle] = result.vehicles ?? [];

    expect(vehicle.location_id ?? null).toBeNull();
    expect(vehicle.site_id ?? null).toBeNull();
    expect(vehicle).toMatchObject({ location: null });
    expect(vehicle.stock_status ?? null).toBeNull();
    expect(vehicle.inventory_role ?? null).toBeNull();
    expect(vehicle.reserved_for_customer_id ?? null).toBeNull();
    expect(vehicle).toMatchObject({ reserved_for_customer: null });
  });

  it('scopes customer detail histories and counts to authorized sites', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({
      id: 'customer-1',
      further_phones: [],
      vehicles: [],
      sales_orders: [],
      workshop_orders: [],
      invoices: [],
    });
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.invoice.count.mockResolvedValue(0);

    await service.findOne('customer-1');

    expect(mockPrisma.customer.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          sales_orders: expect.objectContaining({
            where: { site_id: { in: ['site-1'] }, invoice_only: false },
          }),
          workshop_orders: expect.objectContaining({
            where: { site_id: { in: ['site-1'] } },
          }),
        }),
      }),
    );
    expect(mockPrisma.workshopOrder.count).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        customer_id: 'customer-1',
        site_id: { in: ['site-1'] },
      },
    });
  });

  it('loads open orders with a server-side status filter, independent of the history page', async () => {
    const openWorkshop = { id: 'wo-7', status: 'INTAKE', vehicle: null };
    mockPrisma.customer.findFirst.mockResolvedValue({
      id: 'customer-1',
      further_phones: [],
      vehicles: [],
      sales_orders: [],
      workshop_orders: [],
      invoices: [],
    });
    mockPrisma.workshopOrder.count.mockResolvedValue(45);
    mockPrisma.invoice.count.mockResolvedValue(0);
    mockPrisma.workshopOrder.findMany.mockResolvedValue([openWorkshop]);
    mockPrisma.salesOrder.findMany.mockResolvedValue([
      { id: 'so-1', status: 'CONFIRMED' },
    ]);

    const result = await service.findOne('customer-1');

    expect(mockPrisma.workshopOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          customer_id: 'customer-1',
          site_id: { in: ['site-1'] },
          status: { notIn: ['INVOICED', 'CANCELLED'] },
        },
      }),
    );
    expect(mockPrisma.salesOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          customer_id: 'customer-1',
          site_id: { in: ['site-1'] },
          // DELIVERED is not in the list: it is still to be invoiced (AUT-4530).
          status: { notIn: ['INVOICED', 'CANCELLED', 'QUOTE_REJECTED'] },
          invoice_only: false,
        },
      }),
    );
    expect(result.open_workshop_orders).toEqual([openWorkshop]);
    expect(result.open_sales_orders).toEqual([
      { id: 'so-1', status: 'CONFIRMED' },
    ]);
  });

  it('answers an old link of a merged customer with the target record', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue(null);
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.invoice.count.mockResolvedValue(0);
    mockPrisma.customerMerge.findFirst.mockResolvedValueOnce({
      target_customer_id: 'target',
    });

    await expect(service.findOne('merged')).rejects.toThrow(NotFoundException);
    expect(mockPrisma.customer.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'target' }),
      }),
    );
  });

  it('throws not found when customer detail lookup misses', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue(null);
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.invoice.count.mockResolvedValue(0);

    await expect(service.findOne('missing')).rejects.toThrow(NotFoundException);
  });

  it('deletes dependent customer rows, including the dunning block, before the customer', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({ id: 'c-1' });
    mockPrisma.salesOrder.count.mockResolvedValue(0);
    mockPrisma.invoice.count.mockResolvedValue(0);
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.vehicle.count.mockResolvedValue(0);
    mockPrisma.vehiclePurchase.count.mockResolvedValue(0);
    mockPrisma.vehicleSale.count.mockResolvedValue(0);
    mockPrisma.customer.deleteMany.mockResolvedValue({ count: 1 });

    await service.remove('c-1');

    expect(customerCommunicationState.deleteMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', customer_id: 'c-1' },
    });
    expect(customerConsentUnsubscribeToken.deleteMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', customer_id: 'c-1' },
    });
    expect(customerDunningBlock.deleteMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', customer_id: 'c-1' },
    });
    expect(
      customerDunningBlock.deleteMany.mock.invocationCallOrder[0],
    ).toBeLessThan(customer.deleteMany.mock.invocationCallOrder[0]);
    // The Idempotency-Key replay record goes with the customer (AUT-2621).
    expect(httpIdempotencyKey.deleteMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        scope: 'customers.create',
        resource_id: 'c-1',
      },
    });
  });

  it('deletes customer when no linked business records exist', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({ id: 'c-1' });
    mockPrisma.salesOrder.count.mockResolvedValue(0);
    mockPrisma.invoice.count.mockResolvedValue(0);
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.vehicle.count.mockResolvedValue(0);
    mockPrisma.vehiclePurchase.count.mockResolvedValue(0);
    mockPrisma.vehicleSale.count.mockResolvedValue(0);
    mockPrisma.customer.deleteMany.mockResolvedValue({ id: 'c-1', count: 1 });

    await service.remove('c-1');

    expect(customer.deleteMany).toHaveBeenCalledWith({
      where: { id: 'c-1', tenant_id: 'tenant-1' },
    });
  });

  it('blocks delete when orders/invoices/workshop orders are linked', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({ id: 'c-1' });
    mockPrisma.salesOrder.count.mockResolvedValue(1);
    mockPrisma.invoice.count.mockResolvedValue(0);
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.vehicle.count.mockResolvedValue(0);
    mockPrisma.vehiclePurchase.count.mockResolvedValue(0);
    mockPrisma.vehicleSale.count.mockResolvedValue(0);

    await expect(service.remove('c-1')).rejects.toThrow(BadRequestException);
  });

  it('blocks delete when vehicle purchases or sales are linked', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({ id: 'c-1' });
    mockPrisma.salesOrder.count.mockResolvedValue(0);
    mockPrisma.invoice.count.mockResolvedValue(0);
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.vehicle.count.mockResolvedValue(0);
    mockPrisma.vehiclePurchase.count.mockResolvedValue(1);
    mockPrisma.vehicleSale.count.mockResolvedValue(0);

    await expect(service.remove('c-1')).rejects.toThrow(BadRequestException);
  });

  it('blocks delete of the customer or invoice recipient of a delivery (AUT-4530)', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({ id: 'c-1' });
    mockPrisma.salesOrder.count.mockResolvedValue(0);
    mockPrisma.invoice.count.mockResolvedValue(0);
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.vehicle.count.mockResolvedValue(0);
    mockPrisma.vehiclePurchase.count.mockResolvedValue(0);
    mockPrisma.vehicleSale.count.mockResolvedValue(0);
    mockPrisma.salesDelivery.count.mockResolvedValueOnce(1);

    await expect(service.remove('c-1')).rejects.toThrow(BadRequestException);
    expect(mockPrisma.salesDelivery.count).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        OR: [{ customer_id: 'c-1' }, { recipient_customer_id: 'c-1' }],
      },
    });
  });

  it('blocks delete when vehicles are linked', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({ id: 'c-1' });
    mockPrisma.salesOrder.count.mockResolvedValue(0);
    mockPrisma.invoice.count.mockResolvedValue(0);
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.vehicle.count.mockResolvedValue(2);
    mockPrisma.vehiclePurchase.count.mockResolvedValue(0);
    mockPrisma.vehicleSale.count.mockResolvedValue(0);

    await expect(service.remove('c-1')).rejects.toThrow(BadRequestException);
  });

  it('blocks delete with a 409 when vehicle parties reference the customer', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({ id: 'c-1' });
    mockPrisma.salesOrder.count.mockResolvedValue(0);
    mockPrisma.invoice.count.mockResolvedValue(0);
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.vehicle.count.mockResolvedValue(0);
    mockPrisma.vehiclePurchase.count.mockResolvedValue(0);
    mockPrisma.vehicleSale.count.mockResolvedValue(0);
    mockPrisma.vehicleParty.count.mockResolvedValue(1);

    const error = await service
      .remove('c-1')
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConflictException);
    expect(error).toMatchObject({
      response: { code: 'CUSTOMER_HAS_VEHICLE_PARTIES' },
    });
    expect(mockPrisma.vehicleParty.count).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', customer_id: 'c-1' },
    });
  });

  describe('remove with signature and payer references (AUT-2817)', () => {
    beforeEach(() => {
      mockPrisma.customer.findFirst.mockResolvedValue({ id: 'c-1' });
      for (const model of [
        mockPrisma.salesOrder,
        mockPrisma.invoice,
        mockPrisma.workshopOrder,
        mockPrisma.vehicle,
        mockPrisma.vehiclePurchase,
        mockPrisma.vehicleSale,
        mockPrisma.customerConsent,
        mockPrisma.loanerBooking,
        mockPrisma.tyreSet,
        mockPrisma.legacyDocument,
        mockPrisma.customerNote,
        mockPrisma.vehicleDeposit,
        mockPrisma.customerAdvance,
      ]) {
        model.count.mockResolvedValue(0);
      }
      mockPrisma.customer.deleteMany.mockResolvedValue({ count: 1 });
    });

    it('blocks delete while a workshop task names the customer as payer (AUT-4587)', async () => {
      mockPrisma.workshopTask.count.mockResolvedValue(1);
      await expect(service.remove('c-1')).rejects.toMatchObject({
        response: { code: 'CUSTOMER_IS_COST_BEARER_PAYER' },
      });
      expect(mockPrisma.workshopTask.count).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-1', payer_customer_id: 'c-1' },
      });
    });

    it('blocks delete while a vehicle deposit names the customer (AUT-4444)', async () => {
      mockPrisma.vehicleDeposit.count.mockResolvedValue(1);
      await expect(service.remove('c-1')).rejects.toMatchObject({
        response: { code: 'CUSTOMER_HAS_ACTIVE_REFERENCES' },
      });
      expect(mockPrisma.vehicleDeposit.count).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-1', customer_id: 'c-1' },
      });
      expect(customer.deleteMany).not.toHaveBeenCalled();
    });

    it('blocks delete while customer credit names the customer (AUT-2925)', async () => {
      mockPrisma.customerAdvance.count.mockResolvedValue(1);
      await expect(service.remove('c-1')).rejects.toMatchObject({
        response: { code: 'CUSTOMER_HAS_ACTIVE_REFERENCES' },
      });
      expect(mockPrisma.customerAdvance.count).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-1', customer_id: 'c-1' },
      });
    });

    it('blocks delete with CUSTOMER_IS_COST_BEARER_PAYER, scoped to the tenant', async () => {
      mockPrisma.costBearerPayer.count.mockResolvedValue(1);
      await expect(service.remove('c-1')).rejects.toMatchObject({
        response: { code: 'CUSTOMER_IS_COST_BEARER_PAYER' },
      });
      expect(mockPrisma.costBearerPayer.count).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-1', payer_customer_id: 'c-1' },
      });
      expect(customer.deleteMany).not.toHaveBeenCalled();
    });

    it('blocks delete with CUSTOMER_HAS_SIGNATURE_PROOF for a signed request', async () => {
      signatureRequest.count.mockResolvedValue(1);
      await expect(service.remove('c-1')).rejects.toMatchObject({
        response: { code: 'CUSTOMER_HAS_SIGNATURE_PROOF' },
      });
      expect(signatureRequest.count).toHaveBeenCalledWith({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          customer_id: 'c-1',
        }),
      });
      expect(signatureRequest.deleteMany).not.toHaveBeenCalled();
      expect(customer.deleteMany).not.toHaveBeenCalled();
    });

    it('blocks delete with CUSTOMER_HAS_SIGNATURE_PROOF for a privacy receipt', async () => {
      mockPrisma.customerPrivacyNoticeReceipt.count.mockResolvedValue(1);
      await expect(service.remove('c-1')).rejects.toMatchObject({
        response: { code: 'CUSTOMER_HAS_SIGNATURE_PROOF' },
      });
      expect(
        mockPrisma.customerPrivacyNoticeReceipt.count,
      ).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-1', customer_id: 'c-1' },
      });
    });

    it('ends open unsigned requests with the delete', async () => {
      signatureRequest.findMany.mockResolvedValue([{ id: 'sr-1' }]);
      await expect(service.remove('c-1')).resolves.toEqual({ id: 'c-1' });
      expect(signatureRequest.findMany).toHaveBeenCalledWith({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          customer_id: 'c-1',
          status: { not: 'SIGNED' },
          legal_hold: false,
        }),
        select: { id: true },
      });
      expect(signatureRequestEvent.deleteMany).toHaveBeenCalledWith({
        where: {
          tenant_id: 'tenant-1',
          signature_request_id: { in: ['sr-1'] },
        },
      });
      expect(signatureRequest.deleteMany).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-1', id: { in: ['sr-1'] } },
      });
      expect(customer.deleteMany).toHaveBeenCalled();
    });
  });

  it('throws not found when customer does not exist', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue(null);
    await expect(service.remove('missing')).rejects.toThrow(NotFoundException);
  });

  it('blocks delete with CUSTOMER_RETENTION_BLOCKS_DELETE when retained notes exist', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({ id: 'c-1' });
    mockPrisma.salesOrder.count.mockResolvedValue(0);
    mockPrisma.invoice.count.mockResolvedValue(0);
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.vehicle.count.mockResolvedValue(0);
    mockPrisma.vehiclePurchase.count.mockResolvedValue(0);
    mockPrisma.vehicleSale.count.mockResolvedValue(0);
    mockPrisma.customerNote.count.mockResolvedValue(1);

    const error = await service
      .remove('c-1')
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(BadRequestException);
    expect(error).toMatchObject({
      response: { code: 'CUSTOMER_RETENTION_BLOCKS_DELETE' },
    });
    expect(mockPrisma.customerNote.count).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        customer_id: 'c-1',
        deleted_at: null,
        retain_until: { gte: expect.any(Date) },
      },
    });
  });

  it('rejects a nameless customer on create with CUSTOMER_NAME_REQUIRED and writes nothing', async () => {
    await expect(
      service.create({ first_name: '', last_name: '   ' }),
    ).rejects.toMatchObject({
      response: {
        code: 'CUSTOMER_NAME_REQUIRED',
        field: 'first_name',
        field_issues: [
          { field: 'first_name', code: 'blank' },
          { field: 'last_name', code: 'blank' },
        ],
      },
    });
    await expect(
      service.create({ first_name: 'Max', last_name: '' }),
    ).rejects.toMatchObject({
      response: {
        code: 'CUSTOMER_NAME_REQUIRED',
        field_issues: [{ field: 'last_name', code: 'blank' }],
      },
    });
    await expect(
      service.create({ type: 'COMPANY', first_name: 'Max', last_name: 'M' }),
    ).rejects.toMatchObject({
      response: { code: 'CUSTOMER_NAME_REQUIRED', field: 'company_name' },
    });
    expect(mockPrisma.customer.create).not.toHaveBeenCalled();
  });

  it('AUT-4311: creates a customer with an address another customer already uses', async () => {
    mockPrisma.customer.create.mockResolvedValueOnce({ id: 'c-2' });

    await expect(
      service.create({
        first_name: 'Petra',
        last_name: 'Pendler',
        email: 'familie@example.at',
      }),
    ).resolves.toMatchObject({ id: 'c-2' });
    expect(mockPrisma.customer.create.mock.calls.at(-1)?.[0]).toMatchObject({
      data: { email: 'familie@example.at', tenant_id: 'tenant-1' },
    });
  });

  it('rejects blanking the last name of a customer without a first name on update', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({
      id: 'c-1',
      type: 'PRIVATE',
      first_name: '',
      last_name: 'Muster',
    });

    await expect(
      service.update('c-1', { last_name: '  ' }),
    ).rejects.toMatchObject({
      response: { code: 'CUSTOMER_NAME_REQUIRED' },
    });
    expect(mockPrisma.customer.update).not.toHaveBeenCalled();
  });

  it('rejects switching to company without a company name on update', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({
      id: 'c-1',
      type: 'PRIVATE',
      company_name: null,
      first_name: 'Max',
      last_name: 'Muster',
    });

    await expect(
      service.update('c-1', { type: 'COMPANY' }),
    ).rejects.toMatchObject({
      response: { code: 'CUSTOMER_NAME_REQUIRED', field: 'company_name' },
    });
  });

  it('clears company_name and vat_id when a company turns private (AUT-2672)', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({
      id: 'c-1',
      type: 'COMPANY',
      company_name: 'Pilot GmbH',
      first_name: 'Max',
      last_name: 'Muster',
      address_country: 'AT',
      vat_id: 'ATU12345678',
    });
    mockPrisma.customer.update.mockResolvedValue({ id: 'c-1' });

    await service.update('c-1', { type: 'PRIVATE' });

    expect(mockPrisma.customer.update).toHaveBeenCalledWith({
      where: { id: 'c-1' },
      data: expect.objectContaining({
        type: 'PRIVATE',
        company_name: null,
        vat_id: null,
      }),
    });
  });

  it('refuses an AT zip of letters on update and changes nothing (AUT-2672)', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({
      id: 'c-1',
      type: 'PRIVATE',
      first_name: 'Max',
      last_name: 'Muster',
      address_country: 'AT',
      address_zip: '1010',
    });

    await expect(
      service.update('c-1', { address_zip: 'ABCD' }),
    ).rejects.toMatchObject({
      response: {
        field_issues: [{ field: 'address_zip', code: 'invalid_zip' }],
      },
    });
    expect(mockPrisma.customer.update).not.toHaveBeenCalled();
  });

  it('names the country when its change breaks the stored zip (AUT-2672)', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({
      id: 'c-1',
      type: 'PRIVATE',
      first_name: 'Max',
      last_name: 'Muster',
      address_country: 'AT',
      address_zip: '1010',
    });

    await expect(
      service.update('c-1', { address_country: 'DE' }),
    ).rejects.toMatchObject({
      response: {
        field_issues: [
          { field: 'address_zip', code: 'invalid_zip' },
          { field: 'address_country', code: 'invalid_zip_for_country' },
        ],
      },
    });
    expect(mockPrisma.customer.update).not.toHaveBeenCalled();
  });

  it('rejects invalid customer vat_id on create with stable code', async () => {
    await expect(
      service.create({
        first_name: 'Max',
        last_name: 'Mustermann',
        address_country: 'AT',
        vat_id: 'invalid',
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'CUSTOMER_VAT_ID_INVALID',
        field: 'vat_id',
      },
    });
    expect(mockPrisma.customer.create).not.toHaveBeenCalled();
  });

  it('rejects invalid vat_id on create without a country like AT', async () => {
    await expect(
      service.create({
        type: 'COMPANY',
        company_name: 'Pilot customer GmbH',
        vat_id: 'invalid',
      }),
    ).rejects.toMatchObject({
      response: { code: 'CUSTOMER_VAT_ID_INVALID', field: 'vat_id' },
    });
    expect(mockPrisma.customer.create).not.toHaveBeenCalled();
  });

  it('accepts a valid AT vat_id on create without a country', async () => {
    mockPrisma.customer.create.mockResolvedValue({ id: 'c-1' });

    await service.create({
      type: 'COMPANY',
      company_name: 'Pilot customer GmbH',
      vat_id: 'ATU12345675',
    });

    expect(mockPrisma.customer.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ vat_id: 'ATU12345675' }),
    });
  });

  describe('company country of a new customer (AUT-4404)', () => {
    const companies = [
      { country: 'AT', zip: '1010', vatId: 'ATU12345675', other: '10115' },
      { country: 'DE', zip: '10115', vatId: 'DE123456789', other: '1010' },
    ];
    const company = (country: string) =>
      mockPrisma.site.findFirst.mockResolvedValueOnce({
        legal_entity: { country_iso: country },
      });

    it.each(companies)(
      'stores $country and checks ZIP and UID against it when none is sent',
      async ({ country, zip, vatId }) => {
        company(country);
        mockPrisma.customer.create.mockResolvedValue({ id: 'c-1' });

        await service.create({
          type: 'COMPANY',
          company_name: 'Pilot customer GmbH',
          address_zip: zip,
          vat_id: vatId,
        });

        expect(mockPrisma.customer.create).toHaveBeenCalledWith({
          data: expect.objectContaining({ address_country: country }),
        });
      },
    );

    it.each(companies)(
      'refuses a ZIP of another format for a company in $country',
      async ({ country, other }) => {
        company(country);

        await expect(
          service.create({
            type: 'COMPANY',
            company_name: 'Pilot customer GmbH',
            address_zip: other,
          }),
        ).rejects.toMatchObject({
          response: {
            field_issues: [{ field: 'address_zip', code: 'invalid_zip' }],
          },
        });
        expect(mockPrisma.customer.create).not.toHaveBeenCalled();
      },
    );

    it('keeps the chosen country over the company country', async () => {
      mockPrisma.customer.create.mockResolvedValue({ id: 'c-1' });

      await service.create({
        type: 'COMPANY',
        company_name: 'Pilot customer GmbH',
        address_country: 'DE',
        address_zip: '10115',
      });

      expect(mockPrisma.customer.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ address_country: 'DE' }),
      });
    });

    it('leaves the stored country of an existing customer on update', async () => {
      mockPrisma.customer.findFirst.mockResolvedValue({
        id: 'c-1',
        type: 'PRIVATE',
        last_name: 'Muster',
        address_country: 'AT',
        address_zip: '1010',
        vat_id: null,
      });
      mockPrisma.customer.update.mockResolvedValue({ id: 'c-1' });

      await service.update('c-1', { address_city: 'Wien' });

      expect(mockPrisma.customer.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.not.objectContaining({
            address_country: expect.anything(),
          }),
        }),
      );
    });
  });

  it('rejects invalid vat_id on update for a customer without a country', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({
      id: 'c-1',
      address_country: null,
      vat_id: null,
    });

    await expect(
      service.update('c-1', { vat_id: 'invalid' }),
    ).rejects.toMatchObject({
      response: { code: 'CUSTOMER_VAT_ID_INVALID', field: 'vat_id' },
    });
    expect(mockPrisma.customer.update).not.toHaveBeenCalled();
  });

  it('normalizes valid AT vat_id on create', async () => {
    mockPrisma.customer.create.mockResolvedValue({ id: 'c-1' });

    await service.create({
      first_name: 'Max',
      last_name: 'Mustermann',
      address_country: 'AT',
      vat_id: ' atu12345678 ',
    });

    expect(mockPrisma.customer.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        vat_id: 'ATU12345678',
        tenant_id: 'tenant-1',
      }),
    });
  });

  it('clears vat_id on update when inline editor sends empty string', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({
      id: 'c-1',
      address_country: 'AT',
      vat_id: 'ATU12345678',
    });
    mockPrisma.customer.update.mockResolvedValue({ id: 'c-1' });

    await service.update('c-1', { vat_id: '' });

    expect(mockPrisma.customer.update).toHaveBeenCalledWith({
      where: { id: 'c-1' },
      data: expect.objectContaining({ vat_id: null }),
    });
  });

  it('withdraws the email confirmation when the update changes the address', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({
      id: 'c-1',
      address_country: 'AT',
      vat_id: null,
      email: 'a@example.at',
    });
    mockPrisma.customer.update.mockResolvedValue({ id: 'c-1' });

    await service.update('c-1', { email: 'typo@example.at' });

    expect(mockPrisma.customer.update).toHaveBeenCalledWith({
      where: { id: 'c-1' },
      data: expect.objectContaining({
        email: 'typo@example.at',
        contact_email_ok: false,
      }),
    });
  });

  it('keeps the email confirmation when the address is unchanged, or when the update sets the flag', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({
      id: 'c-1',
      address_country: 'AT',
      vat_id: null,
      email: 'a@example.at',
    });
    mockPrisma.customer.update.mockResolvedValue({ id: 'c-1' });

    await service.update('c-1', { email: 'a@example.at' });
    expect(mockPrisma.customer.update.mock.calls[0][0].data).not.toHaveProperty(
      'contact_email_ok',
    );

    await service.update('c-1', {
      email: 'typo@example.at',
      contact_email_ok: true,
    });
    expect(mockPrisma.customer.update).toHaveBeenLastCalledWith({
      where: { id: 'c-1' },
      data: expect.objectContaining({ contact_email_ok: true }),
    });
  });

  it('clears vat_id on update when null is sent', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({
      id: 'c-1',
      address_country: 'AT',
      vat_id: 'ATU12345678',
    });
    mockPrisma.customer.update.mockResolvedValue({ id: 'c-1' });

    await service.update('c-1', { vat_id: null as unknown as string });

    expect(mockPrisma.customer.update).toHaveBeenCalledWith({
      where: { id: 'c-1' },
      data: expect.objectContaining({ vat_id: null }),
    });
  });

  it('allows unrelated updates when stored vat_id is legacy invalid', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({
      id: 'c-1',
      address_country: 'AT',
      vat_id: 'LEGACY',
      phone: null,
      further_phones: [],
    });
    mockPrisma.customer.update.mockResolvedValue({ id: 'c-1' });

    await service.update('c-1', { phone: '123' });

    expect(mockPrisma.customer.update).toHaveBeenCalledWith({
      where: { id: 'c-1' },
      data: expect.objectContaining({ phone: '123', phone_digits: '123' }),
      omit: REVEAL_CUSTOMER_PHONES,
    });
  });

  describe('several phone numbers (AUT-4905)', () => {
    const work = { phone: '0316 555123', kind: 'WORK', note: 'Büro' } as const;
    const mobile = { phone: '0664 1234567', kind: null, note: null } as const;

    beforeEach(() => {
      mockPrisma.customer.findFirst.mockResolvedValue({
        id: 'c-1',
        address_country: 'AT',
        vat_id: null,
        phone: mobile.phone,
        phone_kind: null,
        phone_note: null,
        // jsonb does not keep the key order.
        further_phones: [{ note: 'Büro', kind: 'WORK', phone: work.phone }],
      });
      mockPrisma.customer.update.mockReset();
      mockPrisma.customer.update.mockImplementation(({ data }) =>
        Promise.resolve({ id: 'c-1', ...data }),
      );
    });

    it('writes the list, which wins over a phone in the same edit, and answers without the hidden columns', async () => {
      const result = await service.update('c-1', {
        phone: '0699 9999999',
        phone_numbers: [work, mobile],
      });

      const [{ data }] = mockPrisma.customer.update.mock.calls[0];
      expect(data).toMatchObject({
        phone: '0316 555123',
        phone_digits: '0316555123',
        phone_kind: 'WORK',
        phone_note: 'Büro',
        further_phones: [mobile],
        further_phone_digits: ' 06641234567 ',
      });
      expect(data).not.toHaveProperty('phone_numbers');
      expect(result).toMatchObject({ phone: '0316 555123' });
      expect(result).not.toHaveProperty('further_phones');
      expect(result).not.toHaveProperty('phone_note');
    });

    it('keeps the further numbers when only the preferred one changes', async () => {
      await service.update('c-1', { phone: '0699 9999999' });

      const [{ data }] = mockPrisma.customer.update.mock.calls[0];
      expect(data).toMatchObject({
        phone: '0699 9999999',
        further_phones: [work],
        further_phone_digits: ' 0316555123 ',
      });
    });

    it('accepts the list its editor saw and refuses a stale one', async () => {
      const save = (seen: object[]) =>
        service.update('c-1', {
          phone_numbers: [work, mobile],
          expected_values: { phone_numbers: seen },
        });

      await expect(save([mobile, work])).resolves.toMatchObject({ id: 'c-1' });
      mockPrisma.customer.update.mockClear();
      await expect(save([mobile])).rejects.toMatchObject({
        response: { code: 'CUSTOMER_FIELD_CONFLICT' },
      });
      expect(mockPrisma.customer.update).not.toHaveBeenCalled();
    });
  });

  it('validates stored vat_id when address_country changes', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({
      id: 'c-1',
      address_country: 'CH',
      vat_id: 'LEGACY',
    });

    await expect(
      service.update('c-1', { address_country: 'AT' }),
    ).rejects.toMatchObject({
      response: {
        code: 'CUSTOMER_VAT_ID_INVALID',
        field: 'vat_id',
      },
    });
    expect(mockPrisma.customer.update).not.toHaveBeenCalled();
  });

  it('normalizes vat_id on update', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({
      id: 'c-1',
      address_country: 'AT',
      vat_id: null,
    });
    mockPrisma.customer.update.mockResolvedValue({ id: 'c-1' });

    await service.update('c-1', { vat_id: ' atu 1234 5678 ' });

    expect(mockPrisma.customer.update).toHaveBeenCalledWith({
      where: { id: 'c-1' },
      data: expect.objectContaining({ vat_id: 'ATU12345678' }),
    });
  });

  describe('customer block_level and block_reason (AUT-639)', () => {
    it.each(['SALES', 'TECH', 'ACCOUNTANT', 'DEMO', undefined])(
      'rejects block_level edit with 403 for role %s',
      async (role) => {
        tenantContext.getAuthenticatedUser.mockReturnValue(
          role ? { userId: 'u-1', role } : undefined,
        );
        mockPrisma.customer.findFirst.mockResolvedValue({
          id: 'c-1',
          address_country: 'AT',
          vat_id: null,
          block_level: 'NONE',
          block_reason: null,
        });

        await expect(
          service.update('c-1', {
            block_level: 'INVOICING',
            block_reason: 'Offene Rechnung',
          }),
        ).rejects.toMatchObject({
          status: 403,
          response: { code: 'CUSTOMER_BLOCK_FORBIDDEN' },
        });
        expect(mockPrisma.customer.update).not.toHaveBeenCalled();
      },
    );

    it.each(['OWNER', 'ADMIN'])(
      'allows %s to set block_level and block_reason',
      async (role) => {
        tenantContext.getAuthenticatedUser.mockReturnValue({
          userId: 'u-1',
          role,
        });
        mockPrisma.customer.findFirst.mockResolvedValue({
          id: 'c-1',
          address_country: 'AT',
          vat_id: null,
          block_level: 'NONE',
          block_reason: null,
        });
        mockPrisma.customer.update.mockResolvedValue({
          id: 'c-1',
          block_level: 'ALL',
          block_reason: 'Zahlungsverzug',
        });

        await service.update('c-1', {
          block_level: 'ALL',
          block_reason: 'Zahlungsverzug',
        });

        expect(mockPrisma.customer.update).toHaveBeenCalledWith({
          where: { id: 'c-1' },
          data: expect.objectContaining({
            block_level: 'ALL',
            block_reason: 'Zahlungsverzug',
          }),
        });
      },
    );

    it('clears a submitted block_reason when OWNER creates a customer with block_level NONE', async () => {
      tenantContext.getAuthenticatedUser.mockReturnValue({
        userId: 'u-1',
        role: 'OWNER',
      });
      mockPrisma.customer.create.mockResolvedValue({ id: 'c-1' });

      await service.create({
        first_name: 'Berta',
        last_name: 'Blockiert',
        block_level: 'NONE',
        block_reason: 'Zahlungsverzug',
      });

      expect(mockPrisma.customer.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          block_level: 'NONE',
          block_reason: null,
        }),
      });
    });

    it('clears block_reason when OWNER resets block_level to NONE', async () => {
      tenantContext.getAuthenticatedUser.mockReturnValue({
        userId: 'u-1',
        role: 'OWNER',
      });
      mockPrisma.customer.findFirst.mockResolvedValue({
        id: 'c-1',
        address_country: 'AT',
        vat_id: null,
        block_level: 'INVOICING',
        block_reason: 'Offene Rechnung',
      });
      mockPrisma.customer.update.mockResolvedValue({
        id: 'c-1',
        block_level: 'NONE',
        block_reason: null,
      });

      await service.update('c-1', {
        block_level: 'NONE',
        block_reason: 'Offene Rechnung',
      });

      expect(mockPrisma.customer.update).toHaveBeenCalledWith({
        where: { id: 'c-1' },
        data: expect.objectContaining({
          block_level: 'NONE',
          block_reason: null,
        }),
      });
    });
  });

  describe('findAll upper bound (AUT-1581)', () => {
    it('limits findMany to at most 100 rows when no skip/take is passed', async () => {
      mockPrisma.customer.findMany.mockResolvedValue([]);
      mockPrisma.customer.count.mockResolvedValue(0);

      await service.findAll();
      await service.findAll({ where: {} }, undefined, 'all');
      await service.findAll('Mustermann');

      expect(mockPrisma.customer.findMany).toHaveBeenCalledTimes(3);
      for (const [args] of mockPrisma.customer.findMany.mock.calls) {
        expect(args.take).toBeLessThanOrEqual(100);
        expect(args.take).toBeDefined();
      }
    });

    it('clamps an oversized take and bounds a skip-only query', async () => {
      mockPrisma.customer.findMany.mockResolvedValue([]);
      mockPrisma.customer.count.mockResolvedValue(0);

      await service.findAll({ skip: 0, take: 5000 });
      await service.findAll({ skip: 10 });

      expect(mockPrisma.customer.findMany.mock.calls[0][0].take).toBe(100);
      expect(mockPrisma.customer.findMany.mock.calls[1][0].take).toBe(100);
    });

    it('keeps an explicit take from the caller', async () => {
      mockPrisma.customer.findMany.mockResolvedValue([]);
      mockPrisma.customer.count.mockResolvedValue(0);

      await service.findAll({ skip: 0, take: 25 });

      expect(mockPrisma.customer.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({ skip: 0, take: 25 }),
      );
    });
  });

  describe('legacy restriction filter and lift (AUT-632)', () => {
    it('hides legacy-restricted customers by default in findAll and shows them when restricted=true', async () => {
      mockPrisma.customer.findMany.mockResolvedValue([]);
      mockPrisma.customer.count.mockResolvedValue(0);

      await service.findAll(undefined, undefined);
      expect(mockPrisma.customer.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            legacy_restricted_at: null,
          }),
        }),
      );

      await service.findAll(undefined, undefined, 'true');
      expect(mockPrisma.customer.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            legacy_restricted_at: { not: null },
          }),
        }),
      );
    });

    it('lifts legacy_restricted_at and writes an AuditLog entry for advisor roles', async () => {
      const restrictedAt = new Date('2026-11-01T00:00:00.000Z');
      mockPrisma.customer.findFirst
        .mockResolvedValueOnce({ id: 'c-restricted' })
        .mockResolvedValueOnce({
          id: 'c-restricted',
          legacy_restricted_at: restrictedAt,
          legacy_restricted_reason: 'GDPR_INACTIVE_3Y',
        })
        .mockResolvedValueOnce({
          id: 'c-restricted',
          legacy_restricted_at: null,
          legacy_restricted_reason: null,
        });
      mockPrisma.customer.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.liftLegacyRestriction('c-restricted');
      expect(result.legacy_restricted_at).toBeNull();
      expect(mockPrisma.customer.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'c-restricted',
          tenant_id: 'tenant-1',
          legacy_restricted_at: { not: null },
        },
        data: {
          legacy_restricted_at: null,
          legacy_restricted_reason: null,
        },
      });
      expect(mockPrisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          tenant_id: 'tenant-1',
          entity_type: 'Customer',
          entity_id: 'c-restricted',
          after: expect.objectContaining({
            legacy_restricted_at: null,
            legacy_restricted_reason: null,
          }),
        }),
      });
    });

    it.each(['ACCOUNTING', 'TECH', 'DEMO'])(
      'forbids %s from lifting legacy restriction (403)',
      async (role) => {
        mockGetAuthenticatedUser.mockReturnValue({ id: 'user-2', role });
        await expect(
          service.liftLegacyRestriction('c-restricted'),
        ).rejects.toThrow(ForbiddenException);
      },
    );

    it('forbids API keys from lifting legacy restriction (403)', async () => {
      mockGetAuthenticatedUser.mockReturnValue({
        userId: 'key-1',
        apiKeyId: 'key-1',
        role: 'ADMIN',
      });
      await expect(
        service.liftLegacyRestriction('c-restricted'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('throws NotFoundException when lifting a customer outside the caller tenant', async () => {
      mockPrisma.customer.findFirst.mockResolvedValue(null);
      await expect(
        service.liftLegacyRestriction('c-other-tenant'),
      ).rejects.toThrow(NotFoundException);
    });
  });
  describe('default bill-to customer (AUT-638)', () => {
    const BILL_TO_ID = '11111111-1111-4111-8111-111111111111';

    it('persists a valid default bill-to on update', async () => {
      customer.findFirst
        .mockResolvedValueOnce({ id: 'c-1', address_country: 'AT' })
        .mockResolvedValueOnce({
          id: BILL_TO_ID,
          default_bill_to_customer_id: null,
        })
        .mockResolvedValueOnce({ id: 'c-1' }); // read under the row lock
      customer.count.mockResolvedValue(0);
      customer.update.mockResolvedValue({ id: 'c-1' });

      await service.update('c-1', { default_bill_to_customer_id: BILL_TO_ID });

      expect(customer.findFirst).toHaveBeenNthCalledWith(2, {
        where: { id: BILL_TO_ID, tenant_id: 'tenant-1' },
        select: { id: true, default_bill_to_customer_id: true },
      });
      expect(customer.update).toHaveBeenCalledWith({
        where: { id: 'c-1' },
        data: expect.objectContaining({
          default_bill_to_customer_id: BILL_TO_ID,
        }),
      });
    });

    it('clears the default bill-to with null without a lookup', async () => {
      customer.findFirst.mockResolvedValue({ id: 'c-1' });
      customer.update.mockResolvedValue({ id: 'c-1' });

      await service.update('c-1', { default_bill_to_customer_id: null });

      expect(customer.findFirst).toHaveBeenCalledTimes(2); // the customer, twice: no lookup
      expect(customer.update).toHaveBeenCalledWith({
        where: { id: 'c-1' },
        data: expect.objectContaining({ default_bill_to_customer_id: null }),
      });
    });

    it('rejects the customer itself as bill-to', async () => {
      customer.findFirst.mockResolvedValueOnce({ id: 'c-1' });

      await expect(
        service.update('c-1', { default_bill_to_customer_id: 'c-1' }),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_BILL_TO_SELF' },
      });
      expect(customer.update).not.toHaveBeenCalled();
    });

    it('rejects a bill-to that has its own bill-to (chain)', async () => {
      customer.findFirst
        .mockResolvedValueOnce({ id: 'c-1' })
        .mockResolvedValueOnce({
          id: BILL_TO_ID,
          default_bill_to_customer_id: 'c-9',
        });

      await expect(
        service.update('c-1', { default_bill_to_customer_id: BILL_TO_ID }),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_BILL_TO_CHAIN' },
      });
      expect(customer.update).not.toHaveBeenCalled();
    });

    it('rejects a customer that is already the bill-to of others (chain)', async () => {
      customer.findFirst
        .mockResolvedValueOnce({ id: 'c-1' })
        .mockResolvedValueOnce({
          id: BILL_TO_ID,
          default_bill_to_customer_id: null,
        });
      customer.count.mockResolvedValue(2);

      await expect(
        service.update('c-1', { default_bill_to_customer_id: BILL_TO_ID }),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_BILL_TO_CHAIN' },
      });
    });

    it('rejects a bill-to customer of another tenant (not found in tenant)', async () => {
      customer.findFirst
        .mockResolvedValueOnce({ id: 'c-1' })
        .mockResolvedValueOnce(null);

      await expect(
        service.update('c-1', { default_bill_to_customer_id: BILL_TO_ID }),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_BILL_TO_NOT_FOUND' },
      });
      expect(customer.update).not.toHaveBeenCalled();
    });

    it('validates the bill-to on create', async () => {
      customer.findFirst.mockResolvedValueOnce(null);

      await expect(
        service.create({
          first_name: 'A',
          last_name: 'B',
          default_bill_to_customer_id: BILL_TO_ID,
        }),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_BILL_TO_NOT_FOUND' },
      });
      expect(customer.create).not.toHaveBeenCalled();
    });

    it('blocks delete with a 409 when an order names the customer as bill-to', async () => {
      customer.findFirst.mockResolvedValue({ id: 'c-1' });
      mockPrisma.salesOrder.count.mockResolvedValue(0);
      mockPrisma.invoice.count.mockResolvedValue(0);
      mockPrisma.workshopOrder.count.mockImplementation(
        async (args: { where: { bill_to_customer_id?: string } }) =>
          args.where.bill_to_customer_id === 'c-1' ? 1 : 0,
      );
      mockPrisma.vehicle.count.mockResolvedValue(0);
      mockPrisma.vehiclePurchase.count.mockResolvedValue(0);
      mockPrisma.vehicleSale.count.mockResolvedValue(0);

      const error = await service
        .remove('c-1')
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ConflictException);
      expect(error).toMatchObject({
        response: { code: 'CUSTOMER_IS_BILL_TO' },
      });
      expect(mockPrisma.workshopOrder.count).toHaveBeenCalledWith({
        where: {
          tenant_id: 'tenant-1',
          bill_to_customer_id: 'c-1',
        },
      });
      expect(customer.deleteMany).not.toHaveBeenCalled();
      mockPrisma.workshopOrder.count.mockReset();
    });
  });
  describe('remove: tenant-wide reference checks (AUT-1579)', () => {
    const zeroAll = () => {
      for (const m of [
        mockPrisma.salesOrder,
        mockPrisma.invoice,
        mockPrisma.workshopOrder,
        mockPrisma.vehicle,
        mockPrisma.vehiclePurchase,
        mockPrisma.vehicleSale,
        mockPrisma.vehicleParty,
        mockPrisma.loanerBooking,
        mockPrisma.tyreSet,
        mockPrisma.legacyDocument,
      ]) {
        m.count.mockResolvedValue(0);
      }
      mockPrisma.customer.findFirst.mockResolvedValue({ id: 'c-1' });
    };

    afterEach(() => {
      for (const m of [
        mockPrisma.salesOrder,
        mockPrisma.workshopOrder,
        mockPrisma.vehiclePurchase,
        mockPrisma.vehicleSale,
        mockPrisma.loanerBooking,
        mockPrisma.tyreSet,
        mockPrisma.legacyDocument,
      ]) {
        m.count.mockReset();
      }
    });

    it('counts delete blockers without a site_id filter', async () => {
      zeroAll();
      mockPrisma.customer.deleteMany.mockResolvedValue({ count: 1 });

      await service.remove('c-1');

      const tenantWhere = { tenant_id: 'tenant-1', customer_id: 'c-1' };
      expect(mockPrisma.salesOrder.count).toHaveBeenCalledWith({
        where: tenantWhere,
      });
      expect(mockPrisma.vehiclePurchase.count).toHaveBeenCalledWith({
        where: tenantWhere,
      });
      expect(mockPrisma.vehicleSale.count).toHaveBeenCalledWith({
        where: tenantWhere,
      });
      expect(mockPrisma.workshopOrder.count).toHaveBeenCalledWith({
        where: tenantWhere,
      });
      expect(mockPrisma.workshopOrder.count).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-1', bill_to_customer_id: 'c-1' },
      });
      expect(mockPrisma.loanerBooking.count).toHaveBeenCalledWith({
        where: tenantWhere,
      });
      expect(mockPrisma.tyreSet.count).toHaveBeenCalledWith({
        where: tenantWhere,
      });
      expect(mockPrisma.legacyDocument.count).toHaveBeenCalledWith({
        where: {
          tenant_id: 'tenant-1',
          OR: [{ customer_id: 'c-1' }, { bill_to_customer_id: 'c-1' }],
        },
      });
    });

    it.each([
      ['salesOrder'],
      ['invoice'],
      ['workshopOrder'],
      ['vehiclePurchase'],
      ['vehicleSale'],
      ['loanerBooking'],
      ['tyreSet'],
      ['legacyDocument'],
    ] as const)(
      'blocks delete with CUSTOMER_HAS_ACTIVE_REFERENCES for %s in any site',
      async (model) => {
        zeroAll();
        if (model === 'workshopOrder') {
          mockPrisma.workshopOrder.count.mockImplementation(
            async (args: { where: { customer_id?: string } }) =>
              args.where.customer_id === 'c-1' ? 1 : 0,
          );
        } else {
          mockPrisma[model].count.mockResolvedValue(1);
        }

        const error = await service
          .remove('c-1')
          .catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(BadRequestException);
        expect(error).toMatchObject({
          response: { code: 'CUSTOMER_HAS_ACTIVE_REFERENCES' },
        });
        const message = (error as BadRequestException).message;
        expect(message).toMatch(/Block the customer .*or use GDPR erasure/);
        expect(message).not.toMatch(/archive|deactivate/i);
        expect(mockPrisma.customer.deleteMany).not.toHaveBeenCalled();
      },
    );
  });

  it.each([
    ['de', /Sperren Sie ihn \(Vollsperre\) oder nutzen Sie die DSGVO-Löschung/],
    ['en', /Block it \(All blocked\) or use GDPR erasure/],
  ] as const)(
    'names block or GDPR erasure, not archive, for CUSTOMER_HAS_ACTIVE_REFERENCES in %s',
    (language, expected) => {
      const catalogue = JSON.parse(
        readFileSync(
          fileURLToPath(
            new URL(
              `../../../../locales/${language}/errors.json`,
              import.meta.url,
            ),
          ),
          'utf8',
        ),
      ) as { codes: Record<string, string> };
      const text = catalogue.codes.CUSTOMER_HAS_ACTIVE_REFERENCES;
      expect(text).toMatch(expected);
      expect(text).not.toMatch(/archiv|deaktiv|deactivate/i);
    },
  );
});
