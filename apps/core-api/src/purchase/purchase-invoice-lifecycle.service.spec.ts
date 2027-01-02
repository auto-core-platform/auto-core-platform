import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, PurchaseInvoiceStatus } from '@prisma/client';
import { PurchaseInvoiceLifecycleService } from './purchase-invoice-lifecycle.service.js';
import {
  asMember,
  inClosingUntil,
  refusedInClosing,
} from '../finance/closing-permission.spec.support.js';

describe('PurchaseInvoiceLifecycleService', () => {
  let service: PurchaseInvoiceLifecycleService;
  let mockPrisma: any;

  beforeEach(() => {
    mockPrisma = {
      $transaction: vi
        .fn()
        .mockImplementation((cb: (tx: any) => any) => cb(mockPrisma)),
      purchaseInvoice: {
        findFirst: vi.fn(),
        findFirstOrThrow: vi.fn().mockResolvedValue({
          invoice_date: new Date('2026-12-02T00:00:00.000Z'),
        }),
        updateMany: vi.fn(),
        deleteMany: vi.fn(),
      },
      purchaseInvoicePayment: { count: vi.fn() },
      site: { findMany: vi.fn().mockResolvedValue([]) },
      vehiclePurchase: { findMany: vi.fn().mockResolvedValue([]) },
      purchaseInvoiceLine: {
        count: vi.fn(),
        findFirst: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
        deleteMany: vi.fn(),
      },
      purchaseOrderItem: {
        updateMany: vi.fn(),
      },
      inventoryRevaluation: { findMany: vi.fn().mockResolvedValue([]) },
      $queryRaw: vi.fn().mockResolvedValue([]),
      legalEntity: { findFirst: vi.fn().mockResolvedValue({ id: 'le-1' }) },
      legalEntityFinanceSettings: {
        findFirst: vi.fn().mockResolvedValue({ lock_date: null }),
      },
      purchaseInvoiceSequence: {
        upsert: vi.fn().mockResolvedValue({ current: 1 }),
      },
    };

    service = new PurchaseInvoiceLifecycleService(mockPrisma, {
      lock: vi.fn(async () => []),
      book: vi.fn(),
      takeBack: vi.fn(),
    } as any);
  });

  describe('post', () => {
    it('should throw NotFoundException if invoice does not exist', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(null);

      await expect(service.post('t-1', 'inv-1')).rejects.toThrow(
        NotFoundException,
      );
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
        invoice_date: new Date('2026-11-10T00:00:00.000Z'),
      });
      mockPrisma.purchaseInvoiceLine.count.mockResolvedValue(0);

      await expect(service.post('t-1', 'inv-1')).rejects.toThrow(
        'Cannot post an invoice without lines',
      );
    });

    it.each(['-36.00', '0.00'])(
      'rejects posting a bill with total %s (AUT-2571)',
      async (total) => {
        mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
          id: 'inv-1',
          status: PurchaseInvoiceStatus.DRAFT,
          total_amount: new Prisma.Decimal(total),
        });
        mockPrisma.purchaseInvoiceLine.count.mockResolvedValue(2);

        await expect(service.post('t-1', 'inv-1')).rejects.toMatchObject({
          response: { code: 'PURCHASE_INVOICE_TOTAL_NOT_POSITIVE' },
        });
        expect(mockPrisma.purchaseInvoice.updateMany).not.toHaveBeenCalled();
      },
    );

    it('should throw BadRequestException if status update fails due to race condition', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        status: PurchaseInvoiceStatus.DRAFT,
        invoice_date: new Date('2026-11-10T00:00:00.000Z'),
        total_amount: new Prisma.Decimal('10.00'),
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
        invoice_date: new Date('2026-11-10T00:00:00.000Z'),
        total_amount: new Prisma.Decimal('10.00'),
      });
      mockPrisma.purchaseInvoiceLine.count.mockResolvedValue(2);
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoiceSequence.upsert.mockResolvedValue({
        current: 7,
      });

      const now = new Date();
      const result = await service.post(
        't-1',
        'inv-1',
        false,
        [],
        false,
        'user-1',
        now,
      );
      expect(result).toEqual({ success: true });
      const year = new Date().getUTCFullYear();
      expect(mockPrisma.purchaseInvoice.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'inv-1',
          tenant_id: 't-1',
          status: PurchaseInvoiceStatus.DRAFT,
        },
        data: {
          status: PurchaseInvoiceStatus.POSTED,
          invoice_number: expect.stringMatching(
            new RegExp(`^ER-(${year}|${year + 1})-0007$`),
          ),
          posting_date: new Date('2026-11-10T00:00:00.000Z'),
          posted_at: now,
          posted_by_user_id: 'user-1',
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
        invoice_date: new Date('2026-11-10T00:00:00.000Z'),
        total_amount: new Prisma.Decimal('10.00'),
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
            posting_date: new Date('2026-11-10T00:00:00.000Z'),
            posted_at: expect.any(Date),
            posted_by_user_id: null,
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
    ])(
      'posts when the document total %s',
      async (_name, documentTotal, ack) => {
        mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(
          draft(documentTotal),
        );

        await expect(service.post('t-1', 'inv-1', ack)).resolves.toEqual({
          success: true,
        });
      },
    );
  });

  describe('post: rounding to the document total (AUT-3265)', () => {
    const draft = (documentTotal: string) => ({
      id: 'inv-1',
      status: PurchaseInvoiceStatus.DRAFT,
      invoice_date: new Date('2026-11-10T00:00:00.000Z'),
      total_amount: new Prisma.Decimal('120.00'),
      document_total: new Prisma.Decimal(documentTotal),
    });

    beforeEach(() => {
      mockPrisma.purchaseInvoiceLine.count.mockResolvedValue(1);
      mockPrisma.purchaseInvoiceLine.create = vi.fn();
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(draft('119.99'));
    });

    it('adds a tenant-scoped rounding line and lifts the total to the document', async () => {
      await service.post('t-1', 'inv-1', false, [], true);

      expect(mockPrisma.purchaseInvoice.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'inv-1',
          tenant_id: 't-1',
          status: PurchaseInvoiceStatus.DRAFT,
          total_amount: new Prisma.Decimal('120.00'),
        },
        data: { total_amount: new Prisma.Decimal('119.99') },
      });
      expect(mockPrisma.purchaseInvoiceLine.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          tenant_id: 't-1',
          quantity: -1,
          unit_price: new Prisma.Decimal('0.01'),
          tax_rate: 0,
          line_total: new Prisma.Decimal('-0.01'),
          is_rounding: true,
        }),
      });
    });

    it('rejects a difference above 0.05 even when rounding is asked for', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(draft('119.94'));

      await expect(
        service.post('t-1', 'inv-1', false, [], true),
      ).rejects.toThrow(ConflictException);
      expect(mockPrisma.purchaseInvoiceLine.create).not.toHaveBeenCalled();
    });

    it('rejects when the total changed while posting', async () => {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.post('t-1', 'inv-1', false, [], true),
      ).rejects.toThrow(ConflictException);
      expect(mockPrisma.purchaseInvoiceLine.create).not.toHaveBeenCalled();
    });
  });

  describe('post: bill with an e-invoice (AUT-4302)', () => {
    const line = (assignmentOpen: boolean) => ({
      quantity: new Prisma.Decimal('1'),
      unit_price: new Prisma.Decimal('100'),
      tax_code: 'DOMESTIC',
      tax_rate: new Prisma.Decimal('20'),
      is_rounding: false,
      assignment_open: assignmentOpen,
    });
    const link = (fileTotal: string, assignmentOpen = false) => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        status: PurchaseInvoiceStatus.DRAFT,
        invoice_date: new Date('2026-11-10T00:00:00.000Z'),
        total_amount: new Prisma.Decimal('120.00'),
        // Typed by hand before the file was attached; the file counts.
        document_total: new Prisma.Decimal('120.00'),
        supplier_e_invoice_receipt_id: 'receipt-1',
      });
      mockPrisma.purchaseInvoiceLine.findMany.mockResolvedValue([
        line(assignmentOpen),
      ]);
      mockPrisma.supplierEInvoiceReceipt = {
        findFirstOrThrow: vi.fn().mockResolvedValue({
          grand_total: new Prisma.Decimal(fileTotal),
          content: null,
        }),
      };
    };
    const post = (round: boolean, reason?: string) =>
      service.post(
        't-1',
        'inv-1',
        true,
        [],
        round,
        'user-1',
        new Date(),
        reason,
      );

    beforeEach(() => {
      mockPrisma.purchaseInvoiceLine.count.mockResolvedValue(1);
      mockPrisma.purchaseInvoiceLine.create = vi.fn();
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseOrderItem.findMany = vi.fn().mockResolvedValue([]);
    });

    it('locks the bill before it reads it, also without an e-invoice', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(null);

      await expect(post(false)).rejects.toThrow(NotFoundException);

      const [, table, ...values] = mockPrisma.$queryRaw.mock.calls[0];
      expect(table.strings).toEqual(['purchase_invoices']);
      expect(values[0]).toBe('t-1');
      expect(mockPrisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        mockPrisma.purchaseInvoice.findFirst.mock.invocationCallOrder[0],
      );
    });

    it.each([
      [
        'a line without a decision',
        '120.00',
        true,
        false,
        undefined,
        'PURCHASE_INVOICE_LINE_ASSIGNMENT_OPEN',
      ],
      [
        'rounding that was not asked for',
        '120.01',
        false,
        false,
        undefined,
        'PURCHASE_INVOICE_TOTAL_MISMATCH',
      ],
      [
        'a real difference without a reason',
        '125.00',
        false,
        true,
        '  ',
        'PURCHASE_INVOICE_TOTAL_REASON_REQUIRED',
      ],
    ])('rejects %s', async (_name, fileTotal, open, round, reason, code) => {
      link(fileTotal, open);

      await expect(post(round, reason)).rejects.toMatchObject({
        response: { code },
      });
      expect(mockPrisma.purchaseInvoice.updateMany).not.toHaveBeenCalled();
    });

    it('stores the reason for a real difference and adds no rounding line', async () => {
      link('125.00');

      await post(true, ' Rabatt fehlt ');

      expect(mockPrisma.purchaseInvoiceLine.create).not.toHaveBeenCalled();
      expect(mockPrisma.purchaseInvoice.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: PurchaseInvoiceStatus.POSTED,
            total_difference_reason: 'Rabatt fehlt',
          }),
        }),
      );
    });

    it('rounds to the total of the file', async () => {
      link('120.01');

      await post(true);

      expect(mockPrisma.purchaseInvoiceLine.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          line_total: new Prisma.Decimal('0.01'),
          is_rounding: true,
        }),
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
      // The order lines are locked before they change (AUT-4880).
      expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(mockPrisma.purchaseOrderItem.updateMany).toHaveBeenCalledWith({
        where: { id: 'poi-1', tenant_id: 't-1' },
        data: { quantity_invoiced: { decrement: 5 } },
      });
      expect(mockPrisma.purchaseInvoice.deleteMany).toHaveBeenCalledWith({
        where: {
          id: 'inv-1',
          tenant_id: 't-1',
          status: PurchaseInvoiceStatus.DRAFT,
        },
      });
    });
  });

  describe('removeLine', () => {
    it('should throw NotFoundException if line is not found or does not belong to invoice', async () => {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoiceLine.findFirst.mockResolvedValue(null);

      await expect(
        service.removeLine('t-1', 'inv-1', 'line-1'),
      ).rejects.toThrow(NotFoundException);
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
        { id: 'line-2', line_total: new Prisma.Decimal('0.35') },
        { id: 'line-3', line_total: new Prisma.Decimal('0.35') },
        { id: 'line-4', line_total: new Prisma.Decimal('0.35') },
      ]);

      const result = await service.removeLine('t-1', 'inv-1', 'line-1');
      expect(result).toEqual({ success: true });
      expect(mockPrisma.purchaseOrderItem.updateMany).toHaveBeenCalledWith({
        where: { id: 'poi-1', tenant_id: 't-1' },
        data: { quantity_invoiced: { decrement: 3 } },
      });
      expect(mockPrisma.purchaseInvoice.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'inv-1',
          tenant_id: 't-1',
          status: PurchaseInvoiceStatus.DRAFT,
        },
        data: { total_amount: new Prisma.Decimal('1.05') },
      });
    });
  });

  describe('fiscal lock & counter-entry (AUT-2878)', () => {
    const lockDate = new Date('2026-11-30T00:00:00.000Z');

    function postDraft(
      invoiceDate: string,
      postingDate?: string,
      settings: object = { lock_date: lockDate },
    ) {
      mockPrisma.legalEntityFinanceSettings.findFirst.mockResolvedValue(
        settings,
      );
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        status: PurchaseInvoiceStatus.DRAFT,
        invoice_date: new Date(`${invoiceDate}T00:00:00.000Z`),
        posting_date: postingDate
          ? new Date(`${postingDate}T00:00:00.000Z`)
          : null,
        total_amount: new Prisma.Decimal('10.00'),
      });
      mockPrisma.purchaseInvoiceLine.count.mockResolvedValue(1);
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      return service.post('t-1', 'inv-1');
    }

    it.each([
      [
        'a bill of an open period keeps its date',
        '2026-12-01',
        undefined,
        '2026-12-01',
      ],
      [
        'a bill of a locked period moves to the first open day (AUT-4613)',
        '2026-11-14',
        undefined,
        '2026-12-01',
      ],
      [
        'a chosen open day is booked (AUT-4613)',
        '2026-11-14',
        '2026-12-10',
        '2026-12-10',
      ],
    ])('post: %s', async (_label, invoiceDate, chosen, booked) => {
      await expect(postDraft(invoiceDate, chosen)).resolves.toEqual({
        success: true,
      });

      expect(mockPrisma.purchaseInvoice.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            posting_date: new Date(`${booked}T00:00:00.000Z`),
          }),
        }),
      );
    });

    it.each([
      [
        'a posting day in the locked period',
        '2026-11-14',
        '2026-11-30',
        { code: 'FISCAL_PERIOD_LOCKED', lockDay: '2026-11-30' },
      ],
      [
        'a posting day before the bill date',
        '2026-12-05',
        '2026-12-04',
        { code: 'PURCHASE_POSTING_DATE_BEFORE_DOCUMENT_DATE' },
      ],
    ])(
      'post refuses %s (AUT-4613)',
      async (_label, invoiceDate, chosen, error) => {
        await expect(postDraft(invoiceDate, chosen)).rejects.toMatchObject({
          response: error,
        });

        expect(mockPrisma.purchaseInvoice.updateMany).not.toHaveBeenCalled();
        expect(
          mockPrisma.legalEntityFinanceSettings.findFirst,
        ).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { tenant_id: 't-1', legal_entity_id: 'le-1' },
          }),
        );
      },
    );

    it('a bill of a month in closing: sales is refused or moved on, accounting books it there (AUT-4900)', async () => {
      const settings = inClosingUntil('2026-12-31');
      const post = (role: string, chosen?: string) =>
        asMember(role, () => postDraft('2026-12-15', chosen, settings));
      const bookedDay = () =>
        mockPrisma.purchaseInvoice.updateMany.mock.lastCall?.[0].data
          .posting_date;

      await expect(post('SALES', '2026-12-31')).rejects.toMatchObject(
        refusedInClosing('2026-12-31'),
      );
      expect(mockPrisma.purchaseInvoice.updateMany).not.toHaveBeenCalled();

      await post('SALES');
      expect(bookedDay()).toEqual(new Date('2027-01-01T00:00:00.000Z'));
      await post('ACCOUNTING', '2026-12-31');
      expect(bookedDay()).toEqual(new Date('2026-12-31T00:00:00.000Z'));
      await post('ACCOUNTING');
      expect(bookedDay()).toEqual(new Date('2026-12-15T00:00:00.000Z'));
    });

    it('cancel goes by the posting date, not the bill date (AUT-4613)', async () => {
      mockPrisma.legalEntityFinanceSettings.findFirst.mockResolvedValue({
        lock_date: lockDate,
      });
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoice.findFirstOrThrow.mockResolvedValue({
        invoice_date: new Date('2026-11-10T00:00:00.000Z'),
        posting_date: new Date('2026-12-01T00:00:00.000Z'),
      });
      mockPrisma.purchaseInvoicePayment.count.mockResolvedValue(0);
      mockPrisma.purchaseInvoiceLine.findMany.mockResolvedValue([]);

      await expect(
        service.cancel('t-1', 'u-1', 'inv-1', 'x'),
      ).resolves.toBeUndefined();
    });

    it.each([
      ['locked month', '2026-11-10T00:00:00.000Z', false],
      ['after lock date', '2026-12-02T00:00:00.000Z', true],
    ])('cancel (%s)', async (_label, dateIso, allowed) => {
      mockPrisma.legalEntityFinanceSettings.findFirst.mockResolvedValue({
        lock_date: lockDate,
      });
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoice.findFirstOrThrow.mockResolvedValue({
        invoice_date: new Date(dateIso),
      });
      mockPrisma.purchaseInvoicePayment.count.mockResolvedValue(0);
      mockPrisma.purchaseInvoiceLine.findMany.mockResolvedValue([]);

      if (allowed) {
        await expect(
          service.cancel('t-1', 'u-1', 'inv-1', 'x'),
        ).resolves.toBeUndefined();
      } else {
        await expect(
          service.cancel('t-1', 'u-1', 'inv-1', 'x'),
        ).rejects.toMatchObject({
          response: { code: 'FISCAL_PERIOD_LOCKED', lockDay: '2026-11-30' },
        });
        expect(mockPrisma.purchaseOrderItem.updateMany).not.toHaveBeenCalled();
      }
    });

    it.each([
      ['owning site entity locked', 'le-b', ['le-b'], false],
      ['primary entity locked, site entity open', 'le-1', ['le-b'], true],
      [
        'spanning two entities with one locked',
        'le-b',
        ['le-a', 'le-b'],
        false,
      ],
    ])(
      'post multi-entity: %s',
      async (_label, lockedEntity, lineEntities, allowed) => {
        mockPrisma.legalEntityFinanceSettings.findFirst.mockImplementation(
          async ({ where }: { where: { legal_entity_id: string } }) => ({
            lock_date: where.legal_entity_id === lockedEntity ? lockDate : null,
          }),
        );
        mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
          id: 'inv-1',
          status: PurchaseInvoiceStatus.DRAFT,
          invoice_date: new Date('2026-11-14T00:00:00.000Z'),
          posting_date: new Date('2026-11-14T00:00:00.000Z'),
          total_amount: new Prisma.Decimal('10.00'),
        });
        mockPrisma.purchaseInvoiceLine.findMany.mockResolvedValue(
          lineEntities.map((id) => ({
            purchase_order_item: {
              purchase_order: { site: { legal_entity_id: id } },
            },
          })),
        );
        mockPrisma.purchaseInvoiceLine.count.mockResolvedValue(1);
        mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });

        if (allowed) {
          await expect(service.post('t-1', 'inv-1')).resolves.toEqual({
            success: true,
          });
        } else {
          await expect(service.post('t-1', 'inv-1')).rejects.toMatchObject({
            response: { code: 'FISCAL_PERIOD_LOCKED' },
          });
        }
        expect(mockPrisma.legalEntity.findFirst).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['stored entity locked, primary open, no order lines', 'le-b', [], false],
      ['stored entity open, primary locked', 'le-1', [], true],
      [
        'stored entity open, site entity locked: the stored one wins, then the line is refused (AUT-4592)',
        'le-site',
        ['le-site'],
        'PURCHASE_INVOICE_RECEIPT_OF_OTHER_COMPANY',
      ],
      [
        'stored entity locked, site entity open: the stored one wins',
        'le-b',
        ['le-open'],
        false,
      ],
    ])(
      'post uses the legal entity stored on the bill: %s',
      async (_label, lockedEntity, lineEntities, allowed) => {
        const stored =
          lockedEntity === 'le-1'
            ? 'le-open'
            : lockedEntity === 'le-site'
              ? 'le-b'
              : lockedEntity;
        mockPrisma.legalEntityFinanceSettings.findFirst.mockImplementation(
          async ({ where }: { where: { legal_entity_id: string } }) => ({
            lock_date: where.legal_entity_id === lockedEntity ? lockDate : null,
          }),
        );
        mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
          id: 'inv-1',
          status: PurchaseInvoiceStatus.DRAFT,
          legal_entity_id: stored,
          invoice_date: new Date('2026-11-14T00:00:00.000Z'),
          posting_date: new Date('2026-11-14T00:00:00.000Z'),
          total_amount: new Prisma.Decimal('10.00'),
        });
        mockPrisma.purchaseInvoiceLine.findMany.mockResolvedValue(
          lineEntities.map((id) => ({
            purchase_order_item: {
              purchase_order: { site: { legal_entity_id: id } },
            },
          })),
        );
        mockPrisma.purchaseInvoiceLine.count.mockResolvedValue(1);
        mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });

        if (allowed === true) {
          await expect(service.post('t-1', 'inv-1')).resolves.toEqual({
            success: true,
          });
        } else {
          await expect(service.post('t-1', 'inv-1')).rejects.toMatchObject({
            response: { code: allowed || 'FISCAL_PERIOD_LOCKED' },
          });
        }
        const checked =
          mockPrisma.legalEntityFinanceSettings.findFirst.mock.calls.map(
            ([arg]: [
              { where: { tenant_id: string; legal_entity_id: string } },
            ]) => arg.where,
          );
        expect(checked).toEqual([
          { tenant_id: 't-1', legal_entity_id: stored },
        ]);
        expect(mockPrisma.legalEntity.findFirst).not.toHaveBeenCalled();
      },
    );

    it('post refuses a line of another company and keeps the draft (AUT-4592)', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        status: PurchaseInvoiceStatus.DRAFT,
        legal_entity_id: 'le-a',
        invoice_date: new Date('2026-11-14T00:00:00.000Z'),
        total_amount: new Prisma.Decimal('12.00'),
      });
      mockPrisma.purchaseInvoiceLine.count.mockResolvedValue(1);
      mockPrisma.purchaseInvoiceLine.findMany.mockResolvedValue([
        {
          purchase_order_item: {
            catalog_item: { name: 'Oil filter' },
            purchase_order: {
              order_number: 'PO-9',
              site: { legal_entity_id: 'le-b' },
            },
          },
        },
      ]);

      await expect(service.post('t-1', 'inv-1')).rejects.toMatchObject({
        response: {
          code: 'PURCHASE_INVOICE_RECEIPT_OF_OTHER_COMPANY',
          lines: 'Oil filter (PO-9)',
        },
      });
      expect(mockPrisma.purchaseInvoice.updateMany).not.toHaveBeenCalled();
    });

    it('cancel uses the legal entity stored on the bill', async () => {
      mockPrisma.legalEntityFinanceSettings.findFirst.mockImplementation(
        async ({ where }: { where: { legal_entity_id: string } }) => ({
          lock_date: where.legal_entity_id === 'le-b' ? lockDate : null,
        }),
      );
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      // First lookup: no active counter-entry; second: the bill's own legal entity.
      mockPrisma.purchaseInvoice.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ legal_entity_id: 'le-b' });
      mockPrisma.purchaseInvoice.findFirstOrThrow.mockResolvedValue({
        invoice_date: new Date('2026-11-10T00:00:00.000Z'),
        reverses_invoice_id: null,
      });
      mockPrisma.purchaseInvoicePayment.count.mockResolvedValue(0);
      mockPrisma.purchaseInvoiceLine.findMany.mockResolvedValue([]);

      await expect(
        service.cancel('t-1', 'u-1', 'inv-1', 'x'),
      ).rejects.toMatchObject({
        response: { code: 'FISCAL_PERIOD_LOCKED', lockDay: '2026-11-30' },
      });
    });

    it('cancel rejects a bill with an active counter-entry and releases nothing', async () => {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoice.findFirstOrThrow.mockResolvedValue({
        invoice_date: new Date('2026-12-02T00:00:00.000Z'),
        reverses_invoice_id: null,
      });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-rev-1',
      });

      await expect(
        service.cancel('t-1', 'u-1', 'inv-1', 'x'),
      ).rejects.toMatchObject({
        response: { code: 'PURCHASE_INVOICE_ALREADY_REVERSED' },
      });
      expect(mockPrisma.purchaseOrderItem.updateMany).not.toHaveBeenCalled();
      expect(mockPrisma.purchaseInvoice.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: 't-1',
            reverses_invoice_id: 'inv-1',
            status: { not: PurchaseInvoiceStatus.CANCELLED },
          },
        }),
      );
    });

    it('cancel rejects a counter-entry itself', async () => {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoice.findFirstOrThrow.mockResolvedValue({
        invoice_date: new Date('2026-12-02T00:00:00.000Z'),
        reverses_invoice_id: 'inv-1',
      });

      await expect(
        service.cancel('t-1', 'u-1', 'inv-rev-1', 'x'),
      ).rejects.toMatchObject({
        response: { code: 'PURCHASE_INVOICE_NOT_CANCELLABLE' },
      });
      expect(mockPrisma.purchaseOrderItem.updateMany).not.toHaveBeenCalled();
    });

    it('createCounterEntry copies the legal entity and the export tax rate of each line', async () => {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoice.findFirstOrThrow.mockResolvedValue({
        id: 'inv-1',
        vendor_id: 'v-1',
        vendor_invoice_number: 'ER-IG-01',
        legal_entity_id: 'le-b',
        total_amount: new Prisma.Decimal('100.00'),
        reverses_invoice_id: null,
        lines: [
          {
            purchase_order_item_id: null,
            description: 'EU service',
            quantity: new Prisma.Decimal('1'),
            unit_price: new Prisma.Decimal('100.00'),
            tax_rate: new Prisma.Decimal('0'),
            tax_code: 'INTRA_COMMUNITY',
            export_tax_rate: new Prisma.Decimal('7'),
            line_total: new Prisma.Decimal('100.00'),
            cost_type: 'RENT',
          },
        ],
      });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(null);
      mockPrisma.purchaseInvoice.create = vi
        .fn()
        .mockResolvedValue({ id: 'inv-rev-1' });

      await service.createCounterEntry('t-1', 'inv-1', '2026-12-01', 'reason');

      const data = mockPrisma.purchaseInvoice.create.mock.calls[0][0].data;
      expect(data.legal_entity_id).toBe('le-b');
      expect(data.lines.create[0].export_tax_rate).toEqual(
        new Prisma.Decimal('7'),
      );
      expect(data.lines.create[0].cost_type).toBe('RENT');
    });

    it('createCounterEntry: creates posted negative counter-entry in open month and releases PO quantities', async () => {
      mockPrisma.legalEntityFinanceSettings.findFirst.mockResolvedValue({
        lock_date: lockDate,
      });
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoice.findFirstOrThrow.mockResolvedValue({
        id: 'inv-1',
        vendor_id: 'v-1',
        vendor_invoice_number: 'ER-NOV-01',
        total_amount: new Prisma.Decimal('120.00'),
        reverses_invoice_id: null,
        lines: [
          {
            purchase_order_item_id: 'poi-1',
            description: 'Brake pads',
            quantity: new Prisma.Decimal('2'),
            unit_price: new Prisma.Decimal('50.00'),
            tax_rate: new Prisma.Decimal('20'),
            tax_code: 'DOMESTIC',
            line_total: new Prisma.Decimal('120.00'),
          },
        ],
      });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(null);
      mockPrisma.purchaseInvoice.create = vi
        .fn()
        .mockResolvedValue({ id: 'inv-rev-1' });

      const result = await service.createCounterEntry(
        't-1',
        'inv-1',
        '2026-12-01',
        '  Zahlendreher  ',
        new Date('2026-12-02T08:00:00.000Z'),
        'user-1',
      );
      expect(mockPrisma.purchaseInvoice.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            createdAt: new Date('2026-12-02T08:00:00.000Z'),
            created_by_user_id: 'user-1',
            posted_at: new Date('2026-12-02T08:00:00.000Z'),
            posted_by_user_id: 'user-1',
          }),
        }),
      );
      expect(result).toEqual({ id: 'inv-rev-1' });
      expect(mockPrisma.purchaseInvoice.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            tenant_id: 't-1',
            vendor_id: 'v-1',
            vendor_invoice_number: 'STORNO-ER-NOV-01',
            status: PurchaseInvoiceStatus.POSTED,
            invoice_date: new Date('2026-12-01T00:00:00.000Z'),
            total_amount: new Prisma.Decimal('-120.00'),
            reverses_invoice_id: 'inv-1',
            cancel_reason: 'Zahlendreher',
          }),
        }),
      );
      expect(mockPrisma.purchaseOrderItem.updateMany).toHaveBeenCalledWith({
        where: { id: 'poi-1', tenant_id: 't-1' },
        data: { quantity_invoiced: { decrement: new Prisma.Decimal('2') } },
      });
    });

    it('createCounterEntry: 422 FISCAL_PERIOD_LOCKED when target date is also in the locked month', async () => {
      mockPrisma.legalEntityFinanceSettings.findFirst.mockResolvedValue({
        lock_date: lockDate,
      });
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoice.findFirstOrThrow.mockResolvedValue({
        id: 'inv-1',
        vendor_id: 'v-1',
        vendor_invoice_number: 'ER-NOV-01',
        total_amount: new Prisma.Decimal('120.00'),
        reverses_invoice_id: null,
        lines: [],
      });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(null);
      mockPrisma.purchaseInvoice.create = vi.fn();

      await expect(
        service.createCounterEntry(
          't-1',
          'inv-1',
          '2026-11-20',
          'Zahlendreher',
        ),
      ).rejects.toMatchObject({
        response: { code: 'FISCAL_PERIOD_LOCKED', lockDay: '2026-11-30' },
      });
      expect(mockPrisma.purchaseInvoice.create).not.toHaveBeenCalled();
      expect(mockPrisma.purchaseOrderItem.updateMany).not.toHaveBeenCalled();
    });

    it.each([
      [
        'blank reason',
        '2026-12-01',
        '   ',
        'PURCHASE_INVOICE_CANCEL_REASON_REQUIRED',
      ],
      [
        'invalid date',
        '2026-02-30',
        'reason',
        'PURCHASE_INVOICE_COUNTER_ENTRY_DATE_INVALID',
      ],
    ])(
      'createCounterEntry: rejects %s before transaction',
      async (_label, date, reason, code) => {
        await expect(
          service.createCounterEntry('t-1', 'inv-1', date, reason),
        ).rejects.toMatchObject({
          response: { code },
        });
        expect(mockPrisma.$transaction).not.toHaveBeenCalled();
      },
    );

    it('createCounterEntry: rejects already reversed bill with ALREADY_REVERSED', async () => {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoice.findFirstOrThrow.mockResolvedValue({
        id: 'inv-1',
        reverses_invoice_id: null,
        lines: [],
      });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'existing-rev',
      });

      await expect(
        service.createCounterEntry('t-1', 'inv-1', '2026-12-01', 'reason'),
      ).rejects.toMatchObject({
        response: { code: 'PURCHASE_INVOICE_ALREADY_REVERSED' },
      });
    });

    it('createCounterEntry: rejects a bill with active payments with HAS_PAYMENTS', async () => {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoice.findFirstOrThrow.mockResolvedValue({
        id: 'inv-1',
        reverses_invoice_id: null,
        lines: [],
      });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(null);
      mockPrisma.purchaseInvoicePayment.count.mockResolvedValue(1);
      mockPrisma.purchaseInvoice.create = vi.fn();

      await expect(
        service.createCounterEntry('t-1', 'inv-1', '2026-12-01', 'reason'),
      ).rejects.toMatchObject({
        response: { code: 'PURCHASE_INVOICE_HAS_PAYMENTS' },
      });
      expect(mockPrisma.purchaseInvoice.create).not.toHaveBeenCalled();
    });

    it('createCounterEntry: rejects reversing a counter-entry with NOT_REVERSIBLE', async () => {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoice.findFirstOrThrow.mockResolvedValue({
        id: 'inv-rev-1',
        reverses_invoice_id: 'inv-1',
        lines: [],
      });

      await expect(
        service.createCounterEntry('t-1', 'inv-rev-1', '2026-12-01', 'reason'),
      ).rejects.toMatchObject({
        response: { code: 'PURCHASE_INVOICE_NOT_REVERSIBLE' },
      });
    });
  });

  describe('cancel (AUT-1539)', () => {
    const now = new Date('2026-12-09T10:00:00.000Z');

    it('cancels a posted bill with reason, user and time and releases the order quantities', async () => {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoicePayment.count.mockResolvedValue(0);
      // The AUT-4595 price query (order lines received without a price) finds none here.
      mockPrisma.purchaseInvoiceLine.findMany.mockImplementation(
        ({ where }: { where: Record<string, unknown> }) =>
          Promise.resolve(
            where.purchase_order_item
              ? []
              : [
                  { purchase_order_item_id: 'poi-1', quantity: 4 },
                  { purchase_order_item_id: null, quantity: 1 },
                ],
          ),
      );

      await service.cancel('t-1', 'u-1', 'inv-1', '  Zahlendreher  ', now);

      expect(mockPrisma.purchaseOrderItem.updateMany).toHaveBeenCalledTimes(1);
      expect(mockPrisma.purchaseOrderItem.updateMany).toHaveBeenCalledWith({
        where: { id: 'poi-1', tenant_id: 't-1' },
        data: { quantity_invoiced: { decrement: 4 } },
      });
      expect(mockPrisma.purchaseInvoice.updateMany).toHaveBeenLastCalledWith({
        where: {
          id: 'inv-1',
          tenant_id: 't-1',
          status: PurchaseInvoiceStatus.POSTED,
        },
        data: {
          status: PurchaseInvoiceStatus.CANCELLED,
          cancelled_at: now,
          cancelled_by_user_id: 'u-1',
          cancel_reason: 'Zahlendreher',
        },
      });
    });

    it('rejects a blank reason before touching the bill', async () => {
      await expect(
        service.cancel('t-1', 'u-1', 'inv-1', '   '),
      ).rejects.toMatchObject({
        response: { code: 'PURCHASE_INVOICE_CANCEL_REASON_REQUIRED' },
      });
      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it('404 when the bill is not in this tenant', async () => {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 0 });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(null);

      await expect(
        service.cancel('t-1', 'u-1', 'foreign', 'x'),
      ).rejects.toThrow(NotFoundException);
      expect(mockPrisma.purchaseInvoice.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: 't-1' }),
        }),
      );
    });

    it('rejects drafts, paid and already cancelled bills with NOT_CANCELLABLE', async () => {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 0 });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({ id: 'inv-1' });

      await expect(
        service.cancel('t-1', 'u-1', 'inv-1', 'x'),
      ).rejects.toMatchObject({
        response: { code: 'PURCHASE_INVOICE_NOT_CANCELLABLE' },
      });
      expect(mockPrisma.purchaseOrderItem.updateMany).not.toHaveBeenCalled();
    });

    it('rejects a bill with active payments with HAS_PAYMENTS', async () => {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoicePayment.count.mockResolvedValue(1);

      await expect(
        service.cancel('t-1', 'u-1', 'inv-1', 'x'),
      ).rejects.toMatchObject({
        response: { code: 'PURCHASE_INVOICE_HAS_PAYMENTS' },
      });
      expect(mockPrisma.purchaseOrderItem.updateMany).not.toHaveBeenCalled();
    });
  });
});
