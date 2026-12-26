import { EInvoiceIssuanceService } from '../e-invoice/e-invoice-issuance.service.js';
import { ordinaryEInvoiceIssuance } from '../e-invoice/e-invoice-issuance.spec.support.js';
import { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import { jest as esmJest } from '@jest/globals';
import { ConflictException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  CustomerType,
  InvoiceStatus,
  Prisma,
  WorkshopOrderStatus,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { AuditService } from '../audit/audit.service.js';
import { FinanceService } from '../finance/finance.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { InvoiceSnapshotCommitService } from './invoice-snapshot-commit.service.js';
import { invoiceNumberTableMocks } from '../finance/legal-entity-finance-settings.spec.support.js';

esmJest.unstable_mockModule('./invoice-draft-staleness.helpers.js', () => ({
  loadLockedOrderForDraft: async () => ({ id: 'wo-1', status: 'COMPLETED' }),
  assertDraftMatchesOrder: async () => undefined,
  executeRegenerateDraftInvoice: async () => undefined,
  executeDiscardDraftInvoice: async () => undefined,
}));

const { InvoicesService } = await import('./invoices.service.js');

function expectNoIdentityResolutionState(vehicleView: unknown) {
  expect(vehicleView).not.toHaveProperty('identity_resolution_generation');
  expect(vehicleView).not.toHaveProperty('identity_resolution_token');
}

describe('InvoicesService', () => {
  let service: InstanceType<typeof InvoicesService>;

  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    invoiceDownPayment: { findMany: jest.fn().mockResolvedValue([]) },
    invoice: {
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(),
      findFirst: jest.fn(),
      updateMany: jest.fn(),
    },
    financeSettings: {
      findFirst: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn(),
    },
    revenueGroup: { findMany: jest.fn().mockResolvedValue([]) },
    ...invoiceNumberTableMocks(),
    invoiceItem: {
      updateMany: jest.fn(),
    },
    workshopOrder: {
      findFirst: jest.fn(),
      updateMany: jest.fn(),
    },
    workshopEstimate: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
    // AUT-4624: a blocked payer is looked up for an exception recorded on the order.
    auditLog: { findMany: jest.fn().mockResolvedValue([]) },
    site: {
      findFirst: jest.fn(),
    },
    invoiceSequence: {
      upsert: jest.fn(),
    },
  };

  const mockPrisma = {
    $transaction: jest.fn(async (callback: (client: typeof tx) => unknown) =>
      callback(tx),
    ),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        InvoicesService,
        {
          provide: DomainEventStoreService,
          useValue: { appendInTx: jest.fn() },
        },
        { provide: PrismaService, useValue: mockPrisma },
        {
          provide: FinanceService,
          useValue: { validateTransactionDate: jest.fn() },
        },
        {
          provide: AuditService,
          useValue: { recordTenantMutation: jest.fn() },
        },
        {
          provide: TenantContextService,
          useValue: {
            getTenantId: jest.fn().mockResolvedValue('tenant-1'),
            getAuthenticatedUser: jest
              .fn()
              .mockReturnValue({ userId: 'user-1' }),
          },
        },
        {
          provide: SiteContextService,
          useValue: {
            getSiteId: jest.fn().mockResolvedValue('site-1'),
            listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']),
          },
        },
        {
          provide: EInvoiceIssuanceService,
          useValue: ordinaryEInvoiceIssuance(),
        },
        {
          provide: InvoiceSnapshotCommitService,
          useValue: {
            lockCommitmentContext: jest.fn().mockResolvedValue({
              tenantId: 'tenant-1',
              ownership: { siteId: 'site-1', legalEntityId: 'le-1' },
            }),
            lockInvoiceRow: jest.fn().mockResolvedValue(undefined),
            prepareV2Snapshot: jest.fn().mockResolvedValue({
              snapshot: { schema_version: 2 },
              ownership: { siteId: 'site-1', legalEntityId: 'le-1' },
              dueDate: new Date('2026-04-15'),
              supplyFrom: new Date('2026-04-01'),
              supplyTo: new Date('2026-04-01'),
            }),
            persistV2Snapshot: jest.fn().mockResolvedValue(undefined),
          },
        },
      ],
    }).compile();

    service = module.get(InvoicesService);
    jest.clearAllMocks();
  });

  const draftInvoice = {
    id: 'inv-1',
    status: InvoiceStatus.DRAFT,
    workshop_order_id: 'wo-1',
    invoice_number: null,
    date: new Date('2026-04-01'),
    due_date: new Date('2026-04-15'),
    total_net: new Prisma.Decimal(100),
    total_tax: new Prisma.Decimal(20),
    total_gross: new Prisma.Decimal(120),
    notes: null,
    tax_mode: null,
    items: [],
    customer: {
      type: CustomerType.PRIVATE,
      company_name: null,
      first_name: 'Ada',
      last_name: 'Lovelace',
      email: null,
      phone: null,
      vat_id: null,
      address_street: null,
      address_city: null,
      address_zip: null,
      address_country: null,
    },
    vehicle: null,
    workshop_order: { id: 'wo-1', status: WorkshopOrderStatus.COMPLETED },
  };

  const vehicle = {
    id: 'vehicle-1',
    make: 'Audi',
    model: 'A4',
    year: 2020,
    engine_code: null,
    vin: 'VIN-1',
    plate: 'PLATE-1',
    identity_resolution_generation: 'generation-1',
    identity_resolution_token: 'token-1',
  };

  it('does not expose identity resolution state from created draft invoice vehicles', async () => {
    tx.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-1',
      site_id: 'site-1',
      customer_id: 'customer-1',
      vehicle_id: 'vehicle-1',
      notes: null,
      status: WorkshopOrderStatus.COMPLETED,
      invoices: [],
      tasks: [
        {
          line_items: [
            {
              description: 'Labor',
              quantity: new Prisma.Decimal(1),
              unit_price: new Prisma.Decimal(100),
            },
          ],
        },
      ],
    });
    tx.site.findFirst.mockResolvedValue({
      id: 'site-1',
      legal_entity_id: 'le-1',
    });
    tx.invoice.create.mockResolvedValue({
      ...draftInvoice,
      vehicle,
    });

    const result = await service.createDraftInvoice('wo-1');

    expectNoIdentityResolutionState(result.vehicle);
  });

  it('does not expose identity resolution state from issued invoice vehicles', async () => {
    const invoiceWithVehicle = { ...draftInvoice, vehicle };
    tx.invoice.findFirst
      .mockResolvedValueOnce(invoiceWithVehicle)
      .mockResolvedValueOnce(invoiceWithVehicle)
      .mockResolvedValueOnce({
        ...invoiceWithVehicle,
        status: InvoiceStatus.ISSUED,
        invoice_number: 'RE-2026-0001',
      });
    tx.invoice.updateMany.mockResolvedValue({ count: 1 });
    tx.invoiceSequence.upsert.mockResolvedValue({ current: 1 });
    tx.workshopOrder.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.issueInvoice('inv-1');

    expectNoIdentityResolutionState(result.vehicle);
  });

  it('returns 409 when issuing a stale DRAFT invoice', async () => {
    tx.invoice.findFirst.mockResolvedValue(draftInvoice);
    tx.invoice.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.issueInvoice('inv-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(tx.invoice.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'inv-1',
        tenant_id: 'tenant-1',
        status: InvoiceStatus.DRAFT,
      },
      data: { status: InvoiceStatus.ISSUED },
    });
    expect(tx.workshopOrder.updateMany).not.toHaveBeenCalled();
  });

  it('returns 409 when the workshop order is no longer COMPLETED', async () => {
    tx.invoice.findFirst
      .mockResolvedValueOnce(draftInvoice)
      .mockResolvedValueOnce(draftInvoice);
    tx.invoice.updateMany.mockResolvedValue({ count: 1 });
    tx.invoiceSequence.upsert.mockResolvedValue({ current: 1 });
    tx.workshopOrder.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.issueInvoice('inv-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(tx.workshopOrder.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'wo-1',
        tenant_id: 'tenant-1',
        status: WorkshopOrderStatus.COMPLETED,
      },
      data: { status: WorkshopOrderStatus.INVOICED },
    });
  });

  it('rejects issuing a workshop invoice when customer has block_level = INVOICING without override', async () => {
    const blockedInvoice = {
      ...draftInvoice,
      customer: {
        id: 'cust-1',
        block_level: 'INVOICING',
        block_reason: 'Offene Rechnung',
      },
    };
    tx.invoice.findFirst
      .mockResolvedValueOnce(blockedInvoice)
      .mockResolvedValueOnce(blockedInvoice);

    await expect(service.issueInvoice('inv-1')).rejects.toMatchObject({
      status: 400,
      response: { code: 'CUSTOMER_BLOCKED_INVOICING' },
    });
    expect(tx.invoice.updateMany).not.toHaveBeenCalled();
  });
});
