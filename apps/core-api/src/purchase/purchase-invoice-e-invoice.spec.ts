import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, PurchaseInvoiceStatus } from '@prisma/client';

import type { UpdatePurchaseInvoiceDto } from './dto/create-purchase-invoice.dto.js';
import {
  claimReceiptForNewBill,
  compareBankAccounts,
} from './purchase-invoice-e-invoice.js';
import { carryOverEInvoiceLines } from './purchase-invoice-e-invoice-lines.js';
import type { LineInput } from './purchase-invoice.helpers.js';
import { PurchaseInvoiceLifecycleService } from './purchase-invoice-lifecycle.service.js';
import { PurchaseInvoiceService } from './purchase-invoice.service.js';

const KNOWN = 'AT611904300234573201';
const OTHER = 'DE89370400440532013000';

describe('compareBankAccounts (AUT-4302)', () => {
  it.each([
    ['the stored account', ['at61 1904 3002 3457 3201'], KNOWN, null],
    ['no account in the file', [], KNOWN, null],
    ['another account', [OTHER], KNOWN, ['AT61', 1]],
    ['the stored and an unknown account', [KNOWN, OTHER], KNOWN, ['AT61', 1]],
    ['no stored account', [OTHER], null, [null, 1]],
  ])('%s', (_name, fileIbans, vendorIban, expected) => {
    const result = compareBankAccounts(fileIbans, vendorIban);

    expect(
      result && [
        result.vendorIban?.slice(0, 4) ?? null,
        result.unknownIbans.length,
      ],
    ).toEqual(expected);
    // Only masked numbers leave the function.
    expect(JSON.stringify(result)).not.toMatch(/\d{5}/);
  });
});

describe('carryOverEInvoiceLines (AUT-4302)', () => {
  const stored = [
    { e_invoice_line_no: 1, assignment_open: true },
    { e_invoice_line_no: 2, assignment_open: false },
    { e_invoice_line_no: null, assignment_open: false },
  ];
  const item = { description: 'Filter', quantity: 1, unitPrice: 10 };

  it('keeps known numbers, also repeated ones, and the open state that was not sent', () => {
    const lines = carryOverEInvoiceLines<LineInput>(
      [
        { ...item, eInvoiceLineNo: 1 },
        { ...item, eInvoiceLineNo: 1, assignmentOpen: false },
        { ...item, eInvoiceLineNo: 2 },
        { ...item, eInvoiceLineNo: 9, assignmentOpen: true },
        { ...item, assignmentOpen: true },
      ],
      stored,
    );

    expect(
      lines.map((line) => [line.eInvoiceLineNo, line.assignmentOpen]),
    ).toEqual([
      [1, true],
      [1, false],
      [2, false],
      [undefined, undefined],
      [undefined, undefined],
    ]);
  });
});

describe('claimReceiptForNewBill (AUT-4302)', () => {
  const findBill = jest.fn();
  const findReceipt = jest.fn();
  const executeRaw = jest.fn();
  const queryRaw = jest.fn();
  const tx = {
    $executeRaw: executeRaw,
    $queryRaw: queryRaw,
    purchaseInvoice: { findFirst: findBill },
    supplierEInvoiceReceipt: { findFirst: findReceipt },
  } as unknown as Prisma.TransactionClient;
  const claim = () =>
    claimReceiptForNewBill(
      tx,
      't-1',
      { vendorId: 'v-2', vendorInvoiceNumber: 'RE 7' },
      {
        receiptId: 'r-1',
        expectedStatus: 'VALID',
        sameSellerVendorIds: ['v-3', 'v-1', 'v-2'],
      },
    );

  beforeEach(() => {
    jest.resetAllMocks();
    findBill.mockResolvedValue(null);
    findReceipt.mockResolvedValue({
      id: 'r-1',
      tenant_id: 't-1',
      status: 'VALID',
      conflicting_receipt_id: null,
    });
  });

  it('locks the numbers of all vendors in order, then the receipt before it is read', async () => {
    await claim();

    expect(executeRaw.mock.calls.map((call) => call[1])).toEqual([
      'purchase_invoice_number:t-1:v-1',
      'purchase_invoice_number:t-1:v-2',
      'purchase_invoice_number:t-1:v-3',
    ]);
    expect(findBill.mock.calls[0][0].where).toMatchObject({
      tenant_id: 't-1',
      vendor_id: { in: ['v-1', 'v-2', 'v-3'] },
      vendor_invoice_number_normalized: 're7',
    });
    const [lock] = queryRaw.mock.invocationCallOrder;
    expect(executeRaw.mock.invocationCallOrder[2]).toBeLessThan(lock);
    expect(lock).toBeLessThan(findReceipt.mock.invocationCallOrder[0]);
  });

  it('names the bill that already has the number', async () => {
    findBill.mockResolvedValueOnce({ id: 'inv-9' });

    await expect(claim()).rejects.toMatchObject({
      response: {
        code: 'SUPPLIER_E_INVOICE_BILL_EXISTS',
        purchaseInvoiceId: 'inv-9',
      },
    });
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it.each([
    ['another status', { status: 'NEEDS_REVIEW' }, null],
    ['an active bill', { status: 'VALID' }, { id: 'inv-8' }],
  ])('rejects a receipt with %s', async (_name, receipt, bill) => {
    findReceipt.mockResolvedValue(receipt);
    findBill.mockResolvedValueOnce(null).mockResolvedValueOnce(bill);

    await expect(claim()).rejects.toMatchObject({
      response: { code: 'SUPPLIER_E_INVOICE_ALREADY_USED' },
    });
  });

  it.each([
    ['earlier', 'r-0', ['r-1', 'r-0']],
    ['later', null, ['r-1']],
  ])(
    'rejects when the %s e-invoice with the same reference has a bill',
    async (_name, conflictingId, ids) => {
      findReceipt.mockResolvedValue({
        id: 'r-1',
        tenant_id: 't-1',
        status: 'VALID',
        conflicting_receipt_id: conflictingId,
      });
      findBill
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'inv-7' });

      await expect(claim()).rejects.toMatchObject({
        response: {
          code: 'SUPPLIER_E_INVOICE_BILL_EXISTS',
          purchaseInvoiceId: 'inv-7',
        },
      });
      expect(findBill.mock.calls[2][0].where).toMatchObject({
        tenant_id: 't-1',
        supplier_e_invoice_receipt: {
          OR: [{ id: { in: ids } }, { conflicting_receipt_id: { in: ids } }],
        },
      });
    },
  );
});

describe('PurchaseInvoiceService: bill with an e-invoice (AUT-4302)', () => {
  let service: PurchaseInvoiceService;
  let prisma: any;

  const bill = (overrides: object = {}) => ({
    id: 'inv-1',
    vendor_id: 'v-1',
    vendor_invoice_number: 'RE-7',
    legal_entity_id: null,
    legal_entity: null,
    supplier_e_invoice_receipt_id: 'r-1',
    supplier_e_invoice_receipt: { legal_entity_id: 'le-1' },
    lines: [
      {
        purchase_order_item_id: null,
        description: 'Filter',
        quantity: new Prisma.Decimal(1),
        e_invoice_line_no: 1,
        assignment_open: true,
      },
    ],
    ...overrides,
  });
  const change = (
    overrides: Partial<UpdatePurchaseInvoiceDto> = {},
  ): UpdatePurchaseInvoiceDto => ({
    vendorId: 'v-1',
    vendorInvoiceNumber: 'RE-7',
    invoiceDate: '2026-09-01',
    dueDate: '2026-09-30',
    documentTotal: 5,
    items: [
      {
        description: 'Filter',
        quantity: 1,
        unitPrice: 10,
        taxRate: 20,
        eInvoiceLineNo: 1,
      },
    ],
    ...overrides,
  });

  beforeEach(() => {
    prisma = {
      $transaction: jest.fn((run: (tx: unknown) => unknown) => run(prisma)),
      $executeRaw: jest.fn(),
      $queryRaw: jest.fn().mockResolvedValue([]),
      vendor: { findFirst: jest.fn().mockResolvedValue({ id: 'v-1' }) },
      accountingExport: { findFirst: jest.fn().mockResolvedValue(null) },
      legalEntity: {
        findFirst: jest.fn(({ where }: { where: { id: string } }) =>
          Promise.resolve({ id: where.id, country_iso: 'AT' }),
        ),
      },
      site: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
        findMany: jest
          .fn()
          .mockResolvedValue([
            { legal_entity_id: 'le-1' },
            { legal_entity_id: 'le-2' },
          ]),
      },
      purchaseOrderItem: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn(),
      },
      purchaseInvoice: {
        findFirst: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      purchaseInvoiceLine: {
        count: jest.fn().mockResolvedValue(0),
        createMany: jest.fn(),
        deleteMany: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      purchaseReceipt: { findMany: jest.fn().mockResolvedValue([]) },
    };
    service = new PurchaseInvoiceService(
      prisma,
      { getTenantId: jest.fn().mockResolvedValue('t-1') } as any,
      new PurchaseInvoiceLifecycleService(prisma, {} as any),
      {} as any,
      {
        getSiteId: jest.fn().mockResolvedValue('site-1'),
        listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']),
      } as any,
    );
  });

  it.each([
    ['supplier', { vendorId: 'v-2' }],
    ['bill number', { vendorInvoiceNumber: 'RE-8' }],
    ['company', { legalEntityId: 'le-2' }],
  ])('update rejects another %s', async (_name, overrides) => {
    prisma.purchaseInvoice.findFirst
      .mockResolvedValueOnce({ id: 'inv-1' })
      .mockResolvedValueOnce(bill());

    await expect(
      service.update('inv-1', change(overrides)),
    ).rejects.toMatchObject({
      response: { code: 'PURCHASE_INVOICE_E_INVOICE_FIELD_LOCKED' },
    });
    expect(prisma.purchaseInvoiceLine.deleteMany).not.toHaveBeenCalled();
  });

  it('update gives a bill without a company the one of the e-invoice and keeps file total and open line', async () => {
    prisma.purchaseInvoice.findFirst
      .mockResolvedValueOnce({ id: 'inv-1' })
      .mockResolvedValueOnce(bill())
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'inv-1', lines: [] });

    await service.update('inv-1', change({ legalEntityId: 'le-1' }));

    const { data } = prisma.purchaseInvoice.updateMany.mock.calls.at(-1)[0];
    expect(data.legal_entity_id).toBe('le-1');
    expect(data).not.toHaveProperty('document_total');
    expect(prisma.purchaseInvoiceLine.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          e_invoice_line_no: 1,
          assignment_open: true,
        }),
      ],
    });
  });

  it('update rejects a new order line of a site the caller may not use', async () => {
    prisma.purchaseInvoice.findFirst
      .mockResolvedValueOnce({ id: 'inv-1' })
      .mockResolvedValueOnce(bill())
      .mockResolvedValueOnce(null);
    const [item] = change().items;

    await expect(
      service.update(
        'inv-1',
        change({ items: [{ ...item, purchaseOrderItemId: 'poi-1' }] }),
      ),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.purchaseOrderItem.count).toHaveBeenCalledWith({
      where: {
        tenant_id: 't-1',
        id: { in: ['poi-1'] },
        purchase_order: { site_id: { in: ['site-1'] } },
      },
    });
  });

  it('assignLegalEntity accepts only the company of the e-invoice, and none attached meanwhile', async () => {
    prisma.purchaseInvoice.findFirst.mockResolvedValueOnce(
      bill({ status: PurchaseInvoiceStatus.POSTED }),
    );
    await expect(
      service.assignLegalEntity('inv-1', 'le-2'),
    ).rejects.toMatchObject({
      response: { code: 'PURCHASE_INVOICE_E_INVOICE_FIELD_LOCKED' },
    });

    prisma.purchaseInvoice.findFirst.mockResolvedValueOnce(
      bill({
        status: PurchaseInvoiceStatus.POSTED,
        supplier_e_invoice_receipt_id: null,
        supplier_e_invoice_receipt: null,
      }),
    );
    prisma.purchaseInvoice.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.assignLegalEntity('inv-1', 'le-2')).rejects.toThrow(
      ConflictException,
    );
    expect(
      prisma.purchaseInvoice.updateMany.mock.calls[0][0].where,
    ).toMatchObject({ supplier_e_invoice_receipt_id: null });
  });

  it('copyAsDraft claims the e-invoice again for the company that received it', async () => {
    const create = jest
      .spyOn(service, 'create')
      .mockResolvedValue({ id: 'inv-2' } as any);
    const source = bill({
      status: PurchaseInvoiceStatus.CANCELLED,
      reversals: [],
      invoice_date: new Date('2026-09-01T00:00:00.000Z'),
      due_date: new Date('2026-09-30T00:00:00.000Z'),
    });
    prisma.purchaseInvoice.findFirst.mockResolvedValueOnce(source);

    await service.copyAsDraft('inv-1');

    const [dto, options] = create.mock.calls[0];
    expect(dto.legalEntityId).toBe('le-1');
    expect(dto.items[0]).toMatchObject({
      eInvoiceLineNo: 1,
      assignmentOpen: true,
    });
    expect(options).toEqual({
      keepInvoiceDate: true,
      eInvoice: { receiptId: 'r-1', sameSellerVendorIds: [] },
    });
  });

  it('findOne returns the totals and warnings of the e-invoice, but not the file content', async () => {
    prisma.purchaseInvoice.findFirst.mockResolvedValueOnce({
      ...bill({ status: PurchaseInvoiceStatus.POSTED }),
      total_amount: new Prisma.Decimal('120.00'),
      vendor: { iban: KNOWN },
      vendorCreditNotes: [],
      reversals: [],
      holds: [],
      payments: [],
      lines: [],
      supplier_e_invoice_receipt: {
        grand_total: new Prisma.Decimal('125.00'),
        content: {
          payeeIbans: [OTHER],
          prepaidAmount: '25.00',
          payableAmount: '100.00',
        },
      },
    });

    const detail = await service.findOne('inv-1');

    expect(detail).not.toHaveProperty('supplier_e_invoice_receipt');
    expect(detail.e_invoice).toMatchObject({
      receipt_id: 'r-1',
      file_total: '125.00',
      difference: '5.00',
      difference_kind: 'REASON_REQUIRED',
      prepaid_amount: '25.00',
      payable_amount: '100.00',
      bank_mismatch: {
        unknown_ibans: [expect.stringMatching(/^DE89\*+3000$/)],
      },
    });
  });
});
