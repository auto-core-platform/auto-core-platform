import { INVOICE_ITEM_LINE_ORDER } from '../sales/helpers/document-line-order.js';
import { jest as esmJest } from '@jest/globals';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { InvoiceStatus, WorkshopOrderStatus } from '@prisma/client';
import { invoiceNumberTableMocks } from '../finance/legal-entity-finance-settings.spec.support.js';

esmJest.unstable_mockModule('./invoice-draft-staleness.helpers.js', () => ({
  loadLockedOrderForDraft: async () => ({ id: 'wo-1', status: 'COMPLETED' }),
  assertDraftMatchesOrder: async () => undefined,
  executeRegenerateDraftInvoice: async () => undefined,
  executeDiscardDraftInvoice: async () => undefined,
}));

const {
  assertInvoiceEligibleForIssue,
  assertOrderCompletedForIssue,
  executeIssueInvoice,
} = await import('./invoice-issue.helpers.js');

describe('invoice-issue.helpers', () => {
  describe('assertOrderCompletedForIssue (AUT-4051)', () => {
    it('throws 409 with its own code for a reopened order', () => {
      expect(() =>
        assertOrderCompletedForIssue({
          status: WorkshopOrderStatus.IN_PROGRESS,
        }),
      ).toThrow(
        expect.objectContaining({
          status: 409,
          response: expect.objectContaining({
            code: 'INVOICE_ISSUE_ORDER_NOT_COMPLETED',
          }),
        }),
      );
    });

    it('passes for a completed order', () => {
      expect(() =>
        assertOrderCompletedForIssue({ status: WorkshopOrderStatus.COMPLETED }),
      ).not.toThrow();
    });
  });

  describe('assertInvoiceEligibleForIssue', () => {
    it('throws BadRequestException when invoice has no workshop_order_id', () => {
      expect(() =>
        assertInvoiceEligibleForIssue({
          status: InvoiceStatus.DRAFT,
          workshop_order_id: null,
        }),
      ).toThrow(BadRequestException);
    });

    it('throws 409 INVOICE_NOT_DRAFT when invoice status is not DRAFT', () => {
      expect(() =>
        assertInvoiceEligibleForIssue({
          status: InvoiceStatus.ISSUED,
          workshop_order_id: 'wo-1',
        }),
      ).toThrow(
        expect.objectContaining({
          status: 409,
          response: expect.objectContaining({ code: 'INVOICE_NOT_DRAFT' }),
        }),
      );
    });

    it('throws BadRequestException when invoice has no source document', () => {
      expect(() =>
        assertInvoiceEligibleForIssue({
          status: InvoiceStatus.DRAFT,
          workshop_order_id: null,
          sales_order_id: null,
          vehicle_sale_id: null,
        }),
      ).toThrow(BadRequestException);
    });

    it('passes when invoice has a valid source document', () => {
      expect(() =>
        assertInvoiceEligibleForIssue({
          status: InvoiceStatus.DRAFT,
          workshop_order_id: 'wo-1',
          sales_order_id: null,
          vehicle_sale_id: null,
        }),
      ).not.toThrow();
    });
  });

  describe('executeIssueInvoice', () => {
    const mockSnapshotCommit = {
      lockCommitmentContext: jest.fn().mockResolvedValue({
        tenantId: 'tenant-1',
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

    const mockTx = {
      invoiceDownPayment: { findMany: jest.fn().mockResolvedValue([]) },
      invoice: {
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn(),
        updateMany: jest.fn(),
      },
      workshopOrder: {
        updateMany: jest.fn(),
      },
      workshopEstimate: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      ...invoiceNumberTableMocks(),
      financeSettings: { updateMany: jest.fn(), findFirst: jest.fn() },
      invoiceSequence: {
        upsert: jest.fn(),
      },
    };

    beforeEach(() => {
      jest.clearAllMocks();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('throws NotFoundException when invoice does not exist', async () => {
      mockTx.invoice.findFirst.mockResolvedValue(null);

      await expect(
        executeIssueInvoice(mockTx as any, {
          authorizedSiteIds: ['site-1'],
          tenantId: 'tenant-1',
          invoiceId: 'inv-not-found',
          snapshotCommit: mockSnapshotCommit as any,
          domainEventStore: { appendInTx: jest.fn() },
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('AUT-2424: looks the draft up only within authorized sites and consumes no number for other locations', async () => {
      mockTx.invoice.findFirst.mockResolvedValue(null);

      await expect(
        executeIssueInvoice(mockTx as any, {
          authorizedSiteIds: ['site-a'],
          tenantId: 'tenant-1',
          invoiceId: 'inv-site-b',
          snapshotCommit: mockSnapshotCommit as any,
          domainEventStore: { appendInTx: jest.fn() },
        }),
      ).rejects.toThrow(NotFoundException);

      expect(mockTx.invoice.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'inv-site-b',
            tenant_id: 'tenant-1',
            site_id: { in: ['site-a'] },
          },
        }),
      );
      expect(mockSnapshotCommit.lockInvoiceRow).not.toHaveBeenCalled();
    });

    it('reloads invoice header and items after lockInvoiceRow before preparing snapshot', async () => {
      jest.useFakeTimers({ now: new Date('2026-12-06T10:00:00.000Z') });
      const initialDraft = {
        id: 'inv-1',
        tenant_id: 'tenant-1',
        status: InvoiceStatus.DRAFT,
        workshop_order_id: 'wo-1',
        invoice_number: null,
        global_discount_type: null,
        items: [],
        customer: { id: 'cust-1' },
        vehicle: null,
        workshop_order: { id: 'wo-1' },
      };

      const reloadedDraftWithDiscounts = {
        ...initialDraft,
        global_discount_type: 'PERCENTAGE',
        global_discount_value: '10.00',
      };

      const issuedInvoice = {
        ...reloadedDraftWithDiscounts,
        status: InvoiceStatus.ISSUED,
        invoice_number: 'RE-2026-0005',
      };

      mockTx.invoice.findFirst
        .mockResolvedValueOnce(initialDraft)
        .mockResolvedValueOnce(reloadedDraftWithDiscounts)
        .mockResolvedValueOnce(issuedInvoice);
      mockTx.invoice.updateMany.mockResolvedValue({ count: 1 });
      mockTx.invoiceSequence.upsert.mockResolvedValue({ current: 5 });
      mockTx.workshopOrder.updateMany.mockResolvedValue({ count: 1 });

      const result = await executeIssueInvoice(mockTx as any, {
        authorizedSiteIds: ['site-1'],
        tenantId: 'tenant-1',
        invoiceId: 'inv-1',
        snapshotCommit: mockSnapshotCommit as any,
        domainEventStore: { appendInTx: jest.fn() },
      });

      expect(mockSnapshotCommit.lockInvoiceRow).toHaveBeenCalledWith(
        mockTx,
        'tenant-1',
        'inv-1',
      );
      expect(mockSnapshotCommit.prepareV2Snapshot).toHaveBeenCalledWith(
        expect.objectContaining({
          invoice: reloadedDraftWithDiscounts,
          lockInvoiceRow: false,
        }),
      );
      for (const call of [1, 2]) {
        expect(mockTx.invoice.findFirst).toHaveBeenNthCalledWith(
          call,
          expect.objectContaining({
            include: expect.objectContaining({
              items: {
                orderBy: INVOICE_ITEM_LINE_ORDER,
              },
            }),
          }),
        );
      }
      expect(mockSnapshotCommit.persistV2Snapshot).toHaveBeenCalled();
      expect(mockTx.invoice.updateMany).toHaveBeenCalledWith({
        where: { id: 'inv-1', tenant_id: 'tenant-1' },
        data: { invoice_number: 'RE-2026-0005' },
      });
      expect(mockTx.workshopOrder.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'wo-1',
          tenant_id: 'tenant-1',
          status: WorkshopOrderStatus.COMPLETED,
        },
        data: { status: WorkshopOrderStatus.INVOICED },
      });
      expect(result.status).toBe(InvoiceStatus.ISSUED);
      expect(result.invoice_number).toBe('RE-2026-0005');
    });

    it('keeps the order COMPLETED while another cost-bearer draft of the order is open (AUT-640)', async () => {
      const draft = {
        id: 'inv-1',
        tenant_id: 'tenant-1',
        status: InvoiceStatus.DRAFT,
        workshop_order_id: 'wo-1',
        invoice_number: null,
        cost_bearer: 'WARRANTY',
        customer_id: 'importer-1',
        items: [],
        customer: { id: 'importer-1' },
        vehicle: null,
        // bill-to differs from the importer: a warranty invoice must not trip the payer check
        workshop_order: {
          id: 'wo-1',
          customer_id: 'cust-1',
          bill_to_customer_id: null,
        },
      };
      mockTx.invoice.findFirst
        .mockResolvedValueOnce(draft)
        .mockResolvedValueOnce(draft)
        .mockResolvedValueOnce({
          ...draft,
          status: InvoiceStatus.ISSUED,
          invoice_number: 'RE-2026-0006',
        });
      mockTx.invoice.updateMany.mockResolvedValue({ count: 1 });
      mockTx.invoiceSequence.upsert.mockResolvedValue({ current: 6 });
      // The first count is the number check of the issuance, then the sibling drafts.
      mockTx.invoice.count.mockResolvedValueOnce(0).mockResolvedValueOnce(1);

      await executeIssueInvoice(mockTx as any, {
        authorizedSiteIds: ['site-1'],
        tenantId: 'tenant-1',
        invoiceId: 'inv-1',
        snapshotCommit: mockSnapshotCommit as any,
        domainEventStore: { appendInTx: jest.fn() },
      });

      expect(mockTx.invoice.count).toHaveBeenCalledWith({
        where: {
          tenant_id: 'tenant-1',
          workshop_order_id: 'wo-1',
          id: { not: 'inv-1' },
          status: InvoiceStatus.DRAFT,
        },
      });
      expect(mockTx.workshopOrder.updateMany).not.toHaveBeenCalled();
    });
  });
});
