import { describe, expect, it } from 'vitest';
import {
  BadRequestException,
  CallHandler,
  ExecutionContext,
  PayloadTooLargeException,
} from '@nestjs/common';
import { lastValueFrom, throwError } from 'rxjs';
import { PurchaseInvoiceDocumentUploadInterceptor } from './purchase-invoice-document-upload.interceptor.js';

describe('PurchaseInvoiceDocumentUploadInterceptor', () => {
  const run = (error: unknown) =>
    lastValueFrom(
      new PurchaseInvoiceDocumentUploadInterceptor().intercept(
        {} as ExecutionContext,
        { handle: () => throwError(() => error) } as CallHandler,
      ),
    );

  it('maps the bare multer 413 to PURCHASE_DOCUMENT_TOO_LARGE', async () => {
    await expect(
      run(new PayloadTooLargeException('File too large')),
    ).rejects.toMatchObject({
      status: 413,
      response: { code: 'PURCHASE_DOCUMENT_TOO_LARGE' },
    });
  });

  it('leaves other errors untouched', async () => {
    const other = new BadRequestException('x');
    await expect(run(other)).rejects.toBe(other);
  });
});
