import { describe, expect, it, vi } from 'vitest';
import { TypstRenderError } from '../pdf-typst/typst-render.error.js';
import { PdfWorkerController } from './pdf-worker.controller.js';

describe('PdfWorkerController render errors', () => {
  const generateNow = vi.fn<() => Promise<unknown>>();
  const service = { generateNow } as never;
  const controller = new PdfWorkerController(
    service,
    service,
    service,
    service,
    service,
    service,
    service,
    { buildHybrid: generateNow } as never,
    { getTenantId: () => Promise.resolve('tenant-1') } as never,
    service,
  );

  const tasks: [string, () => Promise<void>][] = [
    ['invoice', () => controller.generateInvoicePdf('id-1')],
    ['credit note', () => controller.generateCreditNotePdf('id-1')],
    ['workshop order', () => controller.generateWorkshopOrderPdf('id-1')],
    ['estimate', () => controller.generateWorkshopEstimatePdf('id-1')],
    ['warranty claim', () => controller.generateWarrantyClaimPdf('o-1', 'c-1')],
    ['tyre receipt', () => controller.generateTyreReceiptPdf('id-1')],
    ['Kaufvertrag', () => controller.generateKaufvertragPdf('id-1')],
    ['e-invoice hybrid', () => controller.generateEInvoiceHybrid('id-1')],
    ['dunning notice', () => controller.generateDunningNoticePdf('id-1')],
  ];

  it.each(tasks)('drops the %s task on a permanent error', async (_n, run) => {
    generateNow.mockRejectedValue(
      new TypstRenderError('INVALID_SNAPSHOT', 'unsupported character', '→'),
    );

    await expect(run()).resolves.toBeUndefined();
  });

  it.each(tasks)('retries the %s task after a timeout', async (_n, run) => {
    generateNow.mockRejectedValue(new TypstRenderError('TIMEOUT', 'deadline'));

    await expect(run()).rejects.toMatchObject({ code: 'TIMEOUT' });
  });
});
