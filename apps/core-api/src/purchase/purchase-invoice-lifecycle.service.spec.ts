import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, PurchaseInvoiceStatus } from '@prisma/client';
import { PurchaseInvoiceLifecycleService } from './purchase-invoice-lifecycle.service.js';

describe('PurchaseInvoiceLifecycleService', () => {
  let service: PurchaseInvoiceLifecycleService;
  let mockPrisma: any;

  beforeEach(() => {
    mockPrisma = {
      $transaction: jest.fn().mockImplementation((cb: (tx: any) => any) => cb(mockPrisma)),
      purchaseInvoice: {
        findFirst: jest.fn(),
        updateMany: jest.fn(),
        deleteMany: jest.fn(),
      },
      purchaseInvoiceLine: {
        count: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        deleteMany: jest.fn(),
      },
      purchaseOrderItem: {
        updateMany: jest.fn(),
      },
      purchaseInvoiceSequence: {
        upsert: jest.fn().mockResolvedValue({ current: 1 }),
      },
    };

    service = new PurchaseInvoiceLifecycleService(mockPrisma);
  });

  describe('post', () => {
    it('should throw NotFoundException if invoice does not exist', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(null);

      await expect(service.post('t-1', 'inv-1')).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException if invoice is not in DRAFT status', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        status: PurchaseInvoiceStatus.POSTED,
      });

      await expect(service.post('t-1', 'inv-1')).rejects.toThrow(
        'Only DRAFT invoices can be posted',
      );
    });

    it('should throw BadRequestException if invoice has no lines', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        status: PurchaseInvoiceStatus.DRAFT,
      });
      mockPrisma.purchaseInvoiceLine.count.mockResolvedValue(0);

      await expect(service.post('t-1', 'inv-1')).rejects.toThrow(
        'Cannot post an invoice without lines',
      );
    });

    it('should throw BadRequestException if status update fails due to race condition', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        status: PurchaseInvoiceStatus.DRAFT,
      });
      mockPrisma.purchaseInvoiceLine.count.mockResolvedValue(2);
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.post('t-1', 'inv-1')).rejects.toThrow(
        'Failed to post: Invoice is no longer in DRAFT status',
      );
    });

    it('should successfully post invoice when status is DRAFT and lines exist', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        status: PurchaseInvoiceStatus.DRAFT,
      });
      mockPrisma.purchaseInvoiceLine.count.mockResolvedValue(2);
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoiceSequence.upsert.mockResolvedValue({ current: 7 });

      const result = await service.post('t-1', 'inv-1');
      expect(result).toEqual({ success: true });
      const year = new Date().getUTCFullYear();
      expect(mockPrisma.purchaseInvoice.updateMany).toHaveBeenCalledWith({
        where: { id: 'inv-1', tenant_id: 't-1', status: PurchaseInvoiceStatus.DRAFT },
        data: {
          status: PurchaseInvoiceStatus.POSTED,
          invoice_number: expect.stringMatching(
            new RegExp(`^ER-(${year}|${year + 1})-0007$`),
          ),
        },
      });
      expect(mockPrisma.purchaseInvoiceSequence.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          update: { current: { increment: 1 } },
        }),
      );
    });

    it('keeps an already assigned internal number and does not consume the sequence', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        status: PurchaseInvoiceStatus.DRAFT,
        invoice_number: 'ER-2026-0001',
      });
      mockPrisma.purchaseInvoiceLine.count.mockResolvedValue(1);
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });

      await service.post('t-1', 'inv-1');

      expect(mockPrisma.purchaseInvoiceSequence.upsert).not.toHaveBeenCalled();
      expect(mockPrisma.purchaseInvoice.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            status: PurchaseInvoiceStatus.POSTED,
            invoice_number: 'ER-2026-0001',
          },
        }),
      );
    });
  });

  describe('post: document total (AUT-1534)', () => {
    const draft = (documentTotal: string | null) => ({
      id: 'inv-1',
      status: PurchaseInvoiceStatus.DRAFT,
      total_amount: new Prisma.Decimal('133.20'),
      document_total:
        documentTotal === null ? null : new Prisma.Decimal(documentTotal),
    });

    beforeEach(() => {
      mockPrisma.purchaseInvoiceLine.count.mockResolvedValue(1);
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
    });

    it('rejects a differing document total without acknowledgement', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(draft('140.00'));

      const error: unknown = await service
        .post('t-1', 'inv-1')
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'PURCHASE_INVOICE_TOTAL_MISMATCH',
      });
      expect(mockPrisma.purchaseInvoice.findFirst).toHaveBeenCalledWith({
        where: { id: 'inv-1', tenant_id: 't-1' },
      });
      expect(mockPrisma.purchaseInvoice.updateMany).not.toHaveBeenCalled();
    });

    it.each([
      ['differs but is acknowledged', '140.00', true],
      ['matches', '133.20', false],
      ['was not entered', null, false],
    ])('posts when the document total %s', async (_name, documentTotal, ack) => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(
        draft(documentTotal),
      );

      await expect(service.post('t-1', 'inv-1', ack)).resolves.toEqual({
        success: true,
      });
    });
  });

  describe('remove', () => {
    it('should throw BadRequestException if invoice is not locked in DRAFT status', async () => {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.remove('t-1', 'inv-1')).rejects.toThrow(
        'Invoice not found or no longer in DRAFT status',
      );
    });

    it('should rollback PO quantities and delete invoice atomically', async () => {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        lines: [
          { purchase_order_item_id: 'poi-1', quantity: 5 },
          { purchase_order_item_id: null, quantity: 2 },
        ],
      });
      mockPrisma.purchaseInvoice.deleteMany.mockResolvedValue({ count: 1 });

      const result = await service.remove('t-1', 'inv-1');
      expect(result).toEqual({ success: true });
      expect(mockPrisma.purchaseOrderItem.updateMany).toHaveBeenCalledWith({
        where: { id: 'poi-1', tenant_id: 't-1' },
        data: { quantity_invoiced: { decrement: 5 } },
      });
      expect(mockPrisma.purchaseInvoice.deleteMany).toHaveBeenCalledWith({
        where: { id: 'inv-1', tenant_id: 't-1', status: PurchaseInvoiceStatus.DRAFT },
      });
    });
  });

  describe('removeLine', () => {
    it('should throw NotFoundException if line is not found or does not belong to invoice', async () => {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoiceLine.findFirst.mockResolvedValue(null);

      await expect(service.removeLine('t-1', 'inv-1', 'line-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should decrement PO item, delete line, and update total amount', async () => {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoiceLine.findFirst.mockResolvedValue({
        id: 'line-1',
        purchase_invoice_id: 'inv-1',
        purchase_order_item_id: 'poi-1',
        quantity: 3,
      });
      mockPrisma.purchaseOrderItem.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoiceLine.deleteMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoiceLine.findMany.mockResolvedValue([
        { id: 'line-2', line_total: 100 },
      ]);

      const result = await service.removeLine('t-1', 'inv-1', 'line-1');
      expect(result).toEqual({ success: true });
      expect(mockPrisma.purchaseOrderItem.updateMany).toHaveBeenCalledWith({
        where: { id: 'poi-1', tenant_id: 't-1' },
        data: { quantity_invoiced: { decrement: 3 } },
      });
      expect(mockPrisma.purchaseInvoice.updateMany).toHaveBeenCalledWith({
        where: { id: 'inv-1', tenant_id: 't-1', status: PurchaseInvoiceStatus.DRAFT },
        data: { total_amount: 100 },
      });
    });
  });
});
