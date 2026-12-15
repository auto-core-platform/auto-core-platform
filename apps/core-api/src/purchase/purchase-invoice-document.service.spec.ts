import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { PurchaseInvoiceStatus } from '@prisma/client';
import { PurchaseInvoiceDocumentService } from './purchase-invoice-document.service.js';
import { PURCHASE_DOCUMENT_MAX_BYTES } from './purchase-invoice-document.helpers.js';

const PDF = Buffer.from('%PDF-1.4 supplier bill');

describe('PurchaseInvoiceDocumentService (AUT-1538)', () => {
  let prisma: {
    purchaseInvoice: { findFirst: jest.Mock; updateMany: jest.Mock };
  };
  let storage: {
    publishImmutableObject: jest.Mock;
    getPdfStream: jest.Mock;
  };
  let service: PurchaseInvoiceDocumentService;

  beforeEach(() => {
    process.env.INVOICE_PDF_BUCKET = 'bucket-1';
    prisma = {
      purchaseInvoice: {
        findFirst: jest.fn().mockResolvedValue({
          status: PurchaseInvoiceStatus.DRAFT,
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    storage = {
      publishImmutableObject: jest.fn().mockResolvedValue({}),
      getPdfStream: jest.fn(),
    };
    service = new PurchaseInvoiceDocumentService(
      prisma as never,
      { getTenantId: jest.fn().mockResolvedValue('t-1') } as never,
      storage as never,
    );
  });

  it('stores a PDF under the tenant scope and records it on the draft', async () => {
    const info = await service.upload('inv-1', {
      originalname: 'Rechnung.pdf',
      buffer: PDF,
    });

    expect(info).toMatchObject({
      filename: 'Rechnung.pdf',
      contentType: 'application/pdf',
      sizeBytes: PDF.length,
    });
    const key = storage.publishImmutableObject.mock.calls[0][0].key as string;
    expect(key).toMatch(
      /^purchase-invoices\/t-1\/inv-1\/document-[0-9a-f]{64}\.pdf$/,
    );
    expect(prisma.purchaseInvoice.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'inv-1',
          tenant_id: 't-1',
          status: PurchaseInvoiceStatus.DRAFT,
        },
        data: expect.objectContaining({
          document_storage_bucket: 'bucket-1',
          document_storage_key: key,
        }),
      }),
    );
  });

  it('adopts the existing object when the same file is uploaded again', async () => {
    storage.publishImmutableObject.mockRejectedValue({ code: 412 });
    await expect(
      service.upload('inv-1', { originalname: 'a.pdf', buffer: PDF }),
    ).resolves.toMatchObject({ contentType: 'application/pdf' });
  });

  it('refuses a posted bill and never touches storage', async () => {
    prisma.purchaseInvoice.findFirst.mockResolvedValue({
      status: PurchaseInvoiceStatus.POSTED,
    });
    await expect(
      service.upload('inv-1', { originalname: 'a.pdf', buffer: PDF }),
    ).rejects.toThrow(ConflictException);
    await expect(
      service.upload('inv-1', { originalname: 'a.pdf', buffer: PDF }),
    ).rejects.toEqual(
      expect.objectContaining({
        response: expect.objectContaining({ code: 'PURCHASE_DOCUMENT_LOCKED' }),
      }),
    );
    expect(storage.publishImmutableObject).not.toHaveBeenCalled();
  });

  it('refuses when the bill was posted between check and write', async () => {
    prisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.upload('inv-1', { originalname: 'a.pdf', buffer: PDF }),
    ).rejects.toThrow(ConflictException);
  });

  it('404s for a bill of another tenant', async () => {
    prisma.purchaseInvoice.findFirst.mockResolvedValue(null);
    await expect(
      service.upload('inv-1', { originalname: 'a.pdf', buffer: PDF }),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.purchaseInvoice.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'inv-1', tenant_id: 't-1' } }),
    );
  });

  it.each([
    ['missing', undefined, BadRequestException, 'PURCHASE_DOCUMENT_REQUIRED'],
    [
      'oversized',
      {
        originalname: 'big.pdf',
        buffer: Buffer.alloc(PURCHASE_DOCUMENT_MAX_BYTES + 1),
      },
      PayloadTooLargeException,
      'PURCHASE_DOCUMENT_TOO_LARGE',
    ],
    [
      'unsupported',
      { originalname: 'x.pdf', buffer: Buffer.from('MZ not a pdf') },
      UnsupportedMediaTypeException,
      'PURCHASE_DOCUMENT_TYPE_UNSUPPORTED',
    ],
  ])('rejects a %s file', async (_name, file, error, code) => {
    await expect(service.upload('inv-1', file)).rejects.toThrow(error);
    await expect(service.upload('inv-1', file)).rejects.toEqual(
      expect.objectContaining({ response: expect.objectContaining({ code }) }),
    );
    expect(storage.publishImmutableObject).not.toHaveBeenCalled();
  });

  it('streams the stored document of the tenant', async () => {
    prisma.purchaseInvoice.findFirst.mockResolvedValue({
      document_storage_bucket: 'bucket-1',
      document_storage_key: 'k',
      document_filename: 'a.pdf',
      document_content_type: 'application/pdf',
    });
    storage.getPdfStream.mockResolvedValue({
      stream: 'stream',
      contentType: null,
      contentLength: 5,
    });
    await expect(service.download('inv-1')).resolves.toEqual({
      stream: 'stream',
      filename: 'a.pdf',
      contentType: 'application/pdf',
      contentLength: 5,
    });
    expect(storage.getPdfStream).toHaveBeenCalledWith({
      bucket: 'bucket-1',
      key: 'k',
    });
  });

  it('404s when the bill has no document', async () => {
    prisma.purchaseInvoice.findFirst.mockResolvedValue({
      document_storage_key: null,
    });
    await expect(service.download('inv-1')).rejects.toThrow(NotFoundException);
  });
});
