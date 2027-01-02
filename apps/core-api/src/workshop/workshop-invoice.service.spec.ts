import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { WorkshopInvoiceService } from './workshop-invoice.service.js';
import {
  mockInvoices,
  mockPrisma,
  resetWorkshopMocks,
  workshopInvoiceProvider,
  workshopPrismaProvider,
  workshopTenantProvider,
  mockSiteContext,
} from './workshop.spec.support.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';

describe('WorkshopInvoiceService', () => {
  let service: WorkshopInvoiceService;
  const domainEventStore = { appendInTx: vi.fn() };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WorkshopInvoiceService,
        workshopPrismaProvider,
        workshopInvoiceProvider,
        workshopTenantProvider,
        { provide: SiteContextService, useValue: mockSiteContext },
        { provide: DomainEventStoreService, useValue: domainEventStore },
      ],
    }).compile();

    service = module.get(WorkshopInvoiceService);
    resetWorkshopMocks();
    domainEventStore.appendInTx.mockReset();
  });

  function billingTx(order: unknown, reopened: number) {
    const workshopOrder = {
      findFirst: vi.fn().mockResolvedValue(order),
      updateMany: vi.fn().mockResolvedValue({ count: reopened }),
    };
    mockPrisma.$transaction.mockImplementation(
      (run: (tx: unknown) => unknown) => run({ workshopOrder }),
    );
    return workshopOrder;
  }

  it('reopens an invoiced order for a supplementary billing and records the status change', async () => {
    const workshopOrder = billingTx({ id: 'wo-1' }, 1);
    const siteId: string = await mockSiteContext.getSiteId();

    await expect(service.startSupplementaryBilling('wo-1')).resolves.toEqual({
      id: 'wo-1',
      status: 'COMPLETED',
    });

    expect(workshopOrder.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'wo-1', status: 'INVOICED' }),
      data: { status: 'COMPLETED', billing_round: { increment: 1 } },
    });
    expect(domainEventStore.appendInTx).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ siteId, entityId: 'wo-1' }),
    );
  });

  it('answers 409 WORKSHOP_ORDER_NOT_INVOICED for an order that is not invoiced', async () => {
    billingTx({ id: 'wo-1' }, 0);

    await expect(
      service.startSupplementaryBilling('wo-1'),
    ).rejects.toMatchObject({
      response: { code: 'WORKSHOP_ORDER_NOT_INVOICED' },
    });
    expect(domainEventStore.appendInTx).not.toHaveBeenCalled();
  });

  it('answers 404 for an order of another site or tenant', async () => {
    const workshopOrder = billingTx(null, 0);

    await expect(service.startSupplementaryBilling('wo-1')).rejects.toThrow(
      'not found',
    );
    expect(workshopOrder.updateMany).not.toHaveBeenCalled();
  });
  it('delegates invoice creation to InvoicesService', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      purpose: 'CUSTOMER_REPAIR',
    });
    mockInvoices.createDraftInvoice.mockResolvedValue({ id: 'inv-1' });

    await service.createInvoiceFromOrder('wo-1');

    expect(mockInvoices.createDraftInvoice).toHaveBeenCalledWith(
      'wo-1',
      undefined,
      undefined,
    );
  });

  it('rejects invoicing stock-prep workshop orders', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      purpose: 'STOCK_PREP',
    });

    await expect(service.createInvoiceFromOrder('wo-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(mockInvoices.createDraftInvoice).not.toHaveBeenCalled();
  });
});
