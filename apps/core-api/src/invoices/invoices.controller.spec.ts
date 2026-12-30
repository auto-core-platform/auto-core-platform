import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Logger,
  NotFoundException,
  type ExecutionContext,
} from '@nestjs/common';
import { jest } from '@jest/globals';
import { Test, TestingModule } from '@nestjs/testing';
import { Readable } from 'node:stream';
import { InvoiceStatus } from '@prisma/client';
import type { PdfStreamResult } from './invoice-pdf-archive.helpers.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';

const mockCaptureException = jest.fn();
jest.unstable_mockModule('@sentry/node', () => ({
  captureException: mockCaptureException,
}));

const Sentry = await import('@sentry/node');
const { InvoicesController } = await import('./invoices.controller.js');
const { InvoicesService } = await import('./invoices.service.js');
const { InvoicePdfService } = await import('./invoice-pdf.service.js');
const { InvoicePreviewService } = await import('./invoice-preview.service.js');
const { InvoicePreviewThrottlerGuard } =
  await import('./invoice-preview.throttling.js');
const { OrderCostBearerSummaryService } =
  await import('./order-cost-bearer-summary.service.js');
const { WarrantyPayerOptionsService } =
  await import('./warranty-payer-options.service.js');
const { TenantContextService } =
  await import('../common/services/tenant-context.service.js');
const { EInvoiceArchiveReader } =
  await import('../e-invoice/e-invoice-archive.reader.js');
const { InvoiceTaxCaseService } =
  await import('./tax-case/invoice-tax-case.service.js');
const { InternalOrderCloseService } =
  await import('./internal-order-close.service.js');

describe('InvoicesController', () => {
  let controller: InstanceType<typeof InvoicesController>;
  let invoicesService: {
    createDraftInvoice: jest.Mock<(orderId: string) => Promise<unknown>>;
    issueInvoice: jest.Mock<(invoiceId: string) => Promise<unknown>>;
    updateDiscounts: jest.Mock<
      (invoiceId: string, dto: unknown) => Promise<unknown>
    >;
  };
  let invoicePdfService: {
    requestGeneration: jest.Mock<
      (invoiceId: string, params: { targetBaseUrl: string }) => Promise<unknown>
    >;
    generateNow: jest.Mock<(invoiceId: string) => Promise<unknown>>;
    getPdf: jest.Mock<(invoiceId: string) => Promise<PdfStreamResult>>;
  };

  const originalTargetBaseUrl = process.env.CLOUD_TASKS_TARGET_BASE_URL;

  beforeEach(async () => {
    invoicesService = {
      createDraftInvoice: jest.fn<(orderId: string) => Promise<unknown>>(),
      issueInvoice: jest.fn<(invoiceId: string) => Promise<unknown>>(),
      updateDiscounts:
        jest.fn<(invoiceId: string, dto: unknown) => Promise<unknown>>(),
    };

    invoicePdfService = {
      requestGeneration:
        jest.fn<
          (
            invoiceId: string,
            params: { targetBaseUrl: string },
          ) => Promise<unknown>
        >(),
      generateNow: jest.fn<(invoiceId: string) => Promise<unknown>>(),
      getPdf: jest.fn<(invoiceId: string) => Promise<PdfStreamResult>>(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [InvoicesController],
      providers: [
        { provide: InvoicesService, useValue: invoicesService },
        { provide: InvoicePdfService, useValue: invoicePdfService },
        { provide: InvoicePreviewService, useValue: { getPreview: jest.fn() } },
        {
          provide: OrderCostBearerSummaryService,
          useValue: { getSummary: jest.fn() },
        },
        {
          provide: WarrantyPayerOptionsService,
          useValue: { getOptions: jest.fn() },
        },
        {
          provide: TenantContextService,
          useValue: { setTenantIdForWorker: jest.fn() },
        },
        { provide: PermissionResolver, useValue: {} },
        {
          provide: EInvoiceArchiveReader,
          useValue: { legalPdf: jest.fn(async () => null) },
        },
        { provide: InvoiceTaxCaseService, useValue: {} },
        { provide: InternalOrderCloseService, useValue: { close: jest.fn() } },
      ],
    })
      .overrideGuard(InvoicePreviewThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(InvoicesController);
    jest.clearAllMocks();
  });

  afterEach(() => {
    if (originalTargetBaseUrl === undefined) {
      delete process.env.CLOUD_TASKS_TARGET_BASE_URL;
    } else {
      process.env.CLOUD_TASKS_TARGET_BASE_URL = originalTargetBaseUrl;
    }
  });

  describe('createDraft', () => {
    it('delegates draft invoice creation with workshopOrderId', async () => {
      const mockInvoice = {
        id: 'inv-123',
        status: InvoiceStatus.DRAFT,
        workshop_order_id: 'wo-456',
      };
      invoicesService.createDraftInvoice.mockResolvedValue(mockInvoice);

      const result = await controller.createDraft({
        workshopOrderId: 'wo-456',
      });

      expect(result).toBe(mockInvoice);
      expect(invoicesService.createDraftInvoice).toHaveBeenCalledWith(
        'wo-456',
        undefined,
        undefined,
      );
    });
  });

  describe('updateDiscounts', () => {
    it('delegates discount update with invoice id and dto', async () => {
      const dto = {
        lineItems: [
          {
            id: 'line-1',
            discountType: 'PERCENTAGE' as const,
            discountValue: 10,
          },
        ],
      };
      const mockUpdatedInvoice = { id: 'inv-123', status: InvoiceStatus.DRAFT };
      invoicesService.updateDiscounts.mockResolvedValue(mockUpdatedInvoice);

      const result = await controller.updateDiscounts('inv-123', dto);

      expect(result).toBe(mockUpdatedInvoice);
      expect(invoicesService.updateDiscounts).toHaveBeenCalledWith(
        'inv-123',
        dto,
      );
    });

    it('Scenario 5: denies access (403) when caller lacks invoice.issue permission', async () => {
      const resolver = new PermissionResolver({
        tenantMember: {
          findFirst: jest
            .fn<() => Promise<object | null>>()
            .mockResolvedValue({ role: 'TECH', demo_access_expires_at: null }),
        },
      } as never);
      const guard = new PermissionGuard(resolver);
      const context = {
        getClass: () => InvoicesController,
        getHandler: () => InvoicesController.prototype.updateDiscounts,
        switchToHttp: () => ({
          getRequest: () => ({
            user: {
              userId: 'firebase-uid-1',
              tenantId: 'tenant-1',
              role: 'TECH',
            },
            method: 'PATCH',
            path: '/api/invoices/inv-123/discounts',
          }),
        }),
      } as unknown as ExecutionContext;

      await expect(guard.canActivate(context)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it.each(['getTaxCase', 'setTaxCase'] as const)(
      'denies a technician the tax case handler %s (403)',
      async (handler) => {
        const resolver = new PermissionResolver({
          tenantMember: {
            findFirst: jest
              .fn<() => Promise<object | null>>()
              .mockResolvedValue({
                role: 'TECH',
                demo_access_expires_at: null,
              }),
          },
        } as never);
        const context = {
          getClass: () => InvoicesController,
          getHandler: () => InvoicesController.prototype[handler],
          switchToHttp: () => ({
            getRequest: () => ({
              user: {
                userId: 'firebase-uid-1',
                tenantId: 'tenant-1',
                role: 'TECH',
              },
              method: handler === 'getTaxCase' ? 'GET' : 'PUT',
              path: '/api/invoices/inv-123/tax-case',
            }),
          }),
        } as unknown as ExecutionContext;

        await expect(
          new PermissionGuard(resolver).canActivate(context),
        ).rejects.toThrow(ForbiddenException);
      },
    );
  });

  describe('issue', () => {
    it('delegates invoice issuance with invoice id', async () => {
      const mockIssuedInvoice = {
        id: 'inv-123',
        status: InvoiceStatus.ISSUED,
        invoice_number: 'RE-2026-0001',
      };
      invoicesService.issueInvoice.mockResolvedValue(mockIssuedInvoice);

      const result = await controller.issue('inv-123');

      expect(result).toBe(mockIssuedInvoice);
      expect(invoicesService.issueInvoice).toHaveBeenCalledWith('inv-123');
    });
  });

  describe('generatePdf', () => {
    it('uses configured CLOUD_TASKS_TARGET_BASE_URL when available', async () => {
      process.env.CLOUD_TASKS_TARGET_BASE_URL =
        'https://tasks.autocore.internal';
      const expectedResponse = {
        mode: 'enqueued',
        invoiceId: 'inv-123',
        taskId: 'task-999',
      };
      invoicePdfService.requestGeneration.mockResolvedValue(expectedResponse);

      const result = await controller.generatePdf('inv-123');

      expect(result).toBe(expectedResponse);
      expect(invoicePdfService.requestGeneration).toHaveBeenCalledWith(
        'inv-123',
        {
          targetBaseUrl: 'https://tasks.autocore.internal',
        },
      );
    });

    it('defaults targetBaseUrl to empty string when CLOUD_TASKS_TARGET_BASE_URL is not set', async () => {
      delete process.env.CLOUD_TASKS_TARGET_BASE_URL;
      const expectedResponse = {
        mode: 'generated',
        invoiceId: 'inv-123',
        bucket: 'bucket-1',
        key: 'invoices/inv-123.pdf',
        generatedAt: new Date(),
      };
      invoicePdfService.requestGeneration.mockResolvedValue(expectedResponse);

      const result = await controller.generatePdf('inv-123');

      expect(result).toBe(expectedResponse);
      expect(invoicePdfService.requestGeneration).toHaveBeenCalledWith(
        'inv-123',
        {
          targetBaseUrl: '',
        },
      );
    });
  });

  describe('generatePdfWorker', () => {
    it('successfully runs generateNow without error', async () => {
      invoicePdfService.generateNow.mockResolvedValue(undefined);

      await expect(
        controller.generatePdfWorker('inv-123'),
      ).resolves.toBeUndefined();
      expect(invoicePdfService.generateNow).toHaveBeenCalledWith('inv-123');
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('swallows non-retryable 4xx HttpException and captures Sentry warning', async () => {
      const notFoundError = new NotFoundException('Invoice not found');
      invoicePdfService.generateNow.mockRejectedValue(notFoundError);
      const warnSpy = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => {});

      await expect(
        controller.generatePdfWorker('inv-123'),
      ).resolves.toBeUndefined();

      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining(
          'Dropping non-retryable invoice PDF worker error (invoiceId=inv-123): Invoice not found',
        ),
      );
      expect(Sentry.captureException).toHaveBeenCalledWith(notFoundError, {
        level: 'warning',
        tags: { invoiceId: 'inv-123', operation: 'pdf.worker' },
      });
      warnSpy.mockRestore();
    });

    it('swallows 400 BadRequestException as non-retryable error', async () => {
      const badRequestError = new BadRequestException(
        'Only ISSUED invoices can be rendered as PDF',
      );
      invoicePdfService.generateNow.mockRejectedValue(badRequestError);
      const warnSpy = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => {});

      await expect(
        controller.generatePdfWorker('inv-123'),
      ).resolves.toBeUndefined();

      expect(Sentry.captureException).toHaveBeenCalledWith(badRequestError, {
        level: 'warning',
        tags: { invoiceId: 'inv-123', operation: 'pdf.worker' },
      });
      warnSpy.mockRestore();
    });

    it('rethrows 5xx HttpException so worker task can retry', async () => {
      const serverError = new HttpException(
        'Upstream PDF service failure',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
      invoicePdfService.generateNow.mockRejectedValue(serverError);

      await expect(controller.generatePdfWorker('inv-123')).rejects.toThrow(
        serverError,
      );
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('rethrows generic Error so worker task can retry', async () => {
      const genericError = new Error('Database connection failed');
      invoicePdfService.generateNow.mockRejectedValue(genericError);

      await expect(controller.generatePdfWorker('inv-123')).rejects.toThrow(
        genericError,
      );
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });
  });

  describe('getPdf', () => {
    it('returns StreamableFile with sanitized filename and default application/pdf content type', async () => {
      const stream = Readable.from(['pdf content']);
      invoicePdfService.getPdf.mockResolvedValue({
        filename: 'invoice-RE-2026-0001.pdf',
        contentType: 'application/pdf',
        contentLength: 1024,
        stream,
      });

      const result = await controller.getPdf('inv-123');

      expect(invoicePdfService.getPdf).toHaveBeenCalledWith('inv-123');
      expect(result.getStream()).toBe(stream);
      expect(result.getHeaders()).toEqual({
        type: 'application/pdf',
        disposition: 'inline; filename="invoice-RE-2026-0001.pdf"',
        length: 1024,
      });
    });

    it('sanitizes quotes and newlines in filenames to underscores', async () => {
      const stream = Readable.from(['pdf content']);
      invoicePdfService.getPdf.mockResolvedValue({
        filename: 'invoice"test\r\nunsafe.pdf',
        contentType: 'application/pdf',
        contentLength: null,
        stream,
      });

      const result = await controller.getPdf('inv-123');

      expect(result.getHeaders()).toEqual({
        type: 'application/pdf',
        disposition: 'inline; filename="invoice_test_unsafe.pdf"',
        length: undefined,
      });
    });

    it('defaults contentType to application/pdf when empty or falsy', async () => {
      const stream = Readable.from(['pdf content']);
      invoicePdfService.getPdf.mockResolvedValue({
        filename: 'invoice.pdf',
        contentType: '',
        contentLength: null,
        stream,
      });

      const result = await controller.getPdf('inv-123');

      expect(result.getHeaders().type).toBe('application/pdf');
    });
  });
});
