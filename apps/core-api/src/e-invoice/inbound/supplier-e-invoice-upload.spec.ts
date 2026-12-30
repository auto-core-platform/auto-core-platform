import { describe, expect, it } from '@jest/globals';
import { Readable } from 'node:stream';
import type { Request } from 'express';
import {
  pdfWithAttachments,
  ublInvoice,
} from '../../../test/support/supplier-e-invoice-samples.js';
import {
  boundedMemoryStorage,
  checkSupplierUpload,
  SUPPLIER_E_INVOICE_MAX_BYTES,
  supplierFilename,
} from './supplier-e-invoice-upload.js';

const upload = (buffer: Buffer, size = buffer.length) => ({
  originalname: 'rechnung.txt',
  buffer,
  size,
});

function store(chunks: Buffer[], maxBytes: number) {
  const file = { stream: Readable.from(chunks) } as Express.Multer.File;
  return new Promise((resolve, reject) => {
    boundedMemoryStorage(maxBytes)._handleFile(
      {} as Request,
      file,
      (error, info) => (error ? reject(error as Error) : resolve(info)),
    );
  });
}

describe('supplier e-invoice upload (AUT-4301)', () => {
  it('takes the type from the content', () => {
    expect(checkSupplierUpload(upload(ublInvoice()))).toEqual({
      mediaType: 'application/xml',
    });
    expect(checkSupplierUpload(upload(pdfWithAttachments()))).toEqual({
      mediaType: 'application/pdf',
    });
  });

  it.each([
    ['SUPPLIER_E_INVOICE_FILE_EMPTY', upload(Buffer.alloc(0))],
    [
      'SUPPLIER_E_INVOICE_FILE_TOO_LARGE',
      upload(Buffer.alloc(0), SUPPLIER_E_INVOICE_MAX_BYTES + 1),
    ],
    ['SUPPLIER_E_INVOICE_FILE_TYPE_UNSUPPORTED', upload(Buffer.from('text'))],
  ])('rejects one file with %s', (errorCode, file) => {
    expect(checkSupplierUpload(file)).toEqual({ errorCode });
  });

  it('drops the bytes of a file that is too large and keeps its size', async () => {
    const chunks = [Buffer.from('abc'), Buffer.from('def')];
    await expect(store(chunks, 6)).resolves.toEqual({
      buffer: Buffer.from('abcdef'),
      size: 6,
    });
    await expect(store(chunks, 5)).resolves.toEqual({
      buffer: Buffer.alloc(0),
      size: 6,
    });
  });

  it('keeps umlauts and drops the path of a file name', () => {
    const originalname = Buffer.from('C:\\tmp\\Müller "1".pdf').toString(
      'latin1',
    );
    expect(supplierFilename({ ...upload(Buffer.alloc(1)), originalname })).toBe(
      'Müller 1.pdf',
    );
  });
});
