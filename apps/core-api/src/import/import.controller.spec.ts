import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Readable, Writable } from 'node:stream';
import express, { type Request, type Response } from 'express';
import { ImportEntityType, ImportRowAction } from '@prisma/client';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { ImportController } from './import.controller.js';
import { ImportService } from './import.service.js';
import { ImportDirectUploadService } from './import-direct-upload.service.js';
import { ImportMappingProfileService } from './import-mapping-profile.service.js';
import { ImportSourceService } from './import-source.service.js';
import { ImportUndoPreviewService } from './import-undo.preview.service.js';
import { ImportUndoService } from './import-undo.service.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';

describe('ImportController', () => {
  let controller: ImportController;

  const mockImportService = {
    createDryRunFromUpload: vi.fn(),
    getJob: vi.fn(),
    listJobRows: vi.fn(),
    downloadErrorRowsCsv: vi.fn(),
    applyJob: vi.fn(),
    applyJobHttp: vi.fn(),
    getTemplate: vi.fn(),
    listEntityTypes: vi.fn(),
  };

  const mockMappingProfileService = {
    listProfiles: vi.fn(),
    createProfile: vi.fn(),
  };

  const mockDirectUploadService = {
    start: vi.fn(),
    finalize: vi.fn(),
  };

  const mockImportSourceService = {
    listSources: vi.fn(),
    createSource: vi.fn(),
    updateSource: vi.fn(),
    deleteSource: vi.fn(),
    assertSourceExists: vi.fn(),
  };

  const mockImportUndoPreviewService = {
    previewUndo: vi.fn(),
  };

  const mockImportUndoService = {
    undoJob: vi.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ImportController],
      providers: [
        { provide: ImportService, useValue: mockImportService },
        {
          provide: ImportMappingProfileService,
          useValue: mockMappingProfileService,
        },
        {
          provide: ImportDirectUploadService,
          useValue: mockDirectUploadService,
        },
        {
          provide: ImportSourceService,
          useValue: mockImportSourceService,
        },
        {
          provide: ImportUndoPreviewService,
          useValue: mockImportUndoPreviewService,
        },
        {
          provide: ImportUndoService,
          useValue: mockImportUndoService,
        },
      ],
    })
      .overrideGuard(PermissionGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<ImportController>(ImportController);
    vi.clearAllMocks();
  });

  describe('createDryRun', () => {
    it('accepts SUPPLIER_PRICE_LIST entity type', async () => {
      const file = {
        buffer: Buffer.from(
          'Lieferanten-Artikelnummer;Beschreibung;Einkaufspreis\nART-1;Filter;10.50',
        ),
        originalname: 'prices.csv',
        size: 100,
      } as Express.Multer.File;

      mockImportService.createDryRunFromUpload.mockResolvedValue({
        id: 'job-1',
      });

      const uploadRequest = {};
      const result = await controller.createDryRun(
        uploadRequest as never,
        file,
        'SUPPLIER_PRICE_LIST',
        'vendor-uuid',
        JSON.stringify({ supplier_article_no: 'Lieferanten-Artikelnummer' }),
        JSON.stringify({ create_new_catalog_items: true }),
      );

      expect(mockImportService.createDryRunFromUpload).toHaveBeenCalledWith({
        uploadRequest,
        file,
        entityType: ImportEntityType.SUPPLIER_PRICE_LIST,
        sourceSystem: 'vendor-uuid',
        mappingJson: { supplier_article_no: 'Lieferanten-Artikelnummer' },
        optionsJson: { create_new_catalog_items: true },
      });
      expect(result).toEqual({ id: 'job-1' });
    });

    it('rejects invalid entity type', async () => {
      const file = {
        buffer: Buffer.from('test'),
        originalname: 'test.csv',
        size: 4,
      } as Express.Multer.File;

      await expect(
        controller.createDryRun(
          {} as never,
          file,
          'UNKNOWN_TYPE',
          'source',
          '{}',
          '{}',
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('downloadErrors', () => {
    it.each([
      ['en-US,en;q=0.9,de;q=0.5', 'en'],
      ['en;q=0.4,de-AT;q=0.8', 'de'],
      ['fr', undefined],
      [undefined, undefined],
    ])('negotiates %s before streaming the CSV', async (header, locale) => {
      const req = Object.create(express.request) as Request;
      req.headers = header ? { 'accept-language': header } : {};
      const chunks: Buffer[] = [];
      const res = Object.assign(
        new Writable({
          write(chunk, _encoding, callback) {
            chunks.push(Buffer.from(chunk));
            callback();
          },
        }),
        { setHeader: vi.fn() },
      );
      mockImportService.downloadErrorRowsCsv.mockResolvedValue(
        Readable.from([
          '\uFEFFrow_no;Source ID;error_field;error_message;error_code\r\n',
        ]),
      );
      await controller.downloadErrors('job-1', req, res as unknown as Response);
      expect(mockImportService.downloadErrorRowsCsv).toHaveBeenCalledWith(
        'job-1',
        locale,
      );
      expect(Buffer.concat(chunks).toString('utf8')).toContain(
        '\uFEFFrow_no;Source ID;',
      );
      expect(res.setHeader).toHaveBeenCalledWith(
        'Cache-Control',
        'private, no-store',
      );
    });
  });

  describe('downloadTemplateCsv', () => {
    it.each([
      ImportEntityType.CUSTOMER,
      ImportEntityType.VEHICLE,
      ImportEntityType.PART,
      ImportEntityType.VENDOR,
    ])('prefixes the %s template with a UTF-8 BOM', (entityType) => {
      mockImportService.getTemplate.mockReturnValue({
        entity_type: entityType,
        fields: [],
        csv: 'Kunden-Nr;Straße\n',
      });
      const res = { setHeader: vi.fn(), send: vi.fn() };

      controller.downloadTemplateCsv(entityType, res as unknown as Response);

      const sent = res.send.mock.calls[0][0] as string;
      expect(Buffer.from(sent, 'utf8').subarray(0, 3)).toEqual(
        Buffer.from([0xef, 0xbb, 0xbf]),
      );
      expect(sent.slice(1)).toBe('Kunden-Nr;Straße\n');
    });
  });

  describe('getTemplate', () => {
    it('supports SUPPLIER_PRICE_LIST template', async () => {
      mockImportService.getTemplate.mockReturnValue({
        entity_type: ImportEntityType.SUPPLIER_PRICE_LIST,
        fields: [],
        csv: 'header',
      });

      const result = controller.getTemplate('SUPPLIER_PRICE_LIST');
      expect(mockImportService.getTemplate).toHaveBeenCalledWith(
        ImportEntityType.SUPPLIER_PRICE_LIST,
      );
      expect(result.entity_type).toBe(ImportEntityType.SUPPLIER_PRICE_LIST);
    });
  });

  describe('listRows', () => {
    it('forwards no filters unchanged when called without parameters', () => {
      controller.listRows('job-1');

      expect(mockImportService.listJobRows).toHaveBeenCalledWith('job-1', {
        page: undefined,
        limit: undefined,
        action: undefined,
        hasErrors: false,
      });
    });

    it('forwards valid page, limit, action and hasErrors', () => {
      controller.listRows('job-1', '2', '50', 'UPDATE', 'true');

      expect(mockImportService.listJobRows).toHaveBeenCalledWith('job-1', {
        page: 2,
        limit: 50,
        action: ImportRowAction.UPDATE,
        hasErrors: true,
      });
    });

    it.each(Object.values(ImportRowAction))('accepts action %s', (action) => {
      controller.listRows('job-1', undefined, undefined, action);

      expect(mockImportService.listJobRows).toHaveBeenCalledWith(
        'job-1',
        expect.objectContaining({ action }),
      );
    });

    it.each(['abc', '0', '-1', '1.5', 'Infinity'])(
      'rejects page=%s with 400',
      (page) => {
        expect(() => controller.listRows('job-1', page)).toThrow(
          BadRequestException,
        );
        expect(mockImportService.listJobRows).not.toHaveBeenCalled();
      },
    );

    it.each(['abc', '0', '-1', '1.5', 'Infinity', '201'])(
      'rejects limit=%s with 400',
      (limit) => {
        expect(() => controller.listRows('job-1', '1', limit)).toThrow(
          BadRequestException,
        );
        expect(mockImportService.listJobRows).not.toHaveBeenCalled();
      },
    );

    it('rejects an unknown action with 400', () => {
      expect(() =>
        controller.listRows('job-1', undefined, undefined, 'FOO'),
      ).toThrow(BadRequestException);
      expect(mockImportService.listJobRows).not.toHaveBeenCalled();
    });
  });

  describe('listEntityTypes', () => {
    it('wraps the registry entries from the service in a data envelope', () => {
      const entries = [
        {
          entity_type: ImportEntityType.CUSTOMER,
          wizard: true,
          required_fields: ['external_id'],
        },
      ];
      mockImportService.listEntityTypes.mockReturnValue(entries);

      expect(controller.listEntityTypes()).toEqual({ data: entries });
      expect(mockImportService.listEntityTypes).toHaveBeenCalledTimes(1);
    });
  });

  describe('apply', () => {
    it('forwards apply options body and returns 202 when the job is queued', async () => {
      mockImportService.applyJobHttp.mockResolvedValue({
        httpStatus: 202,
        job: { id: 'job-1', status: 'APPLYING' },
      });
      const res = { status: vi.fn() };

      const body = {
        accept_all_price_jumps: true,
        accepted_row_numbers: [1, 2],
      };

      const result = await controller.apply('job-1', body, res as never);

      expect(mockImportService.applyJobHttp).toHaveBeenCalledWith(
        'job-1',
        body,
      );
      expect(res.status).toHaveBeenCalledWith(202);
      expect(result).toEqual({ id: 'job-1', status: 'APPLYING' });
    });

    it('returns 200 when an applied job has nothing left to retry', async () => {
      mockImportService.applyJobHttp.mockResolvedValue({
        httpStatus: 200,
        job: { id: 'job-1', status: 'APPLIED' },
      });
      const res = { status: vi.fn() };

      const result = await controller.apply('job-1', undefined, res as never);

      expect(mockImportService.applyJobHttp).toHaveBeenCalledWith(
        'job-1',
        undefined,
      );
      expect(res.status).toHaveBeenCalledWith(200);
      expect(result).toEqual({ id: 'job-1', status: 'APPLIED' });
    });
  });

  describe('direct upload', () => {
    it('starts a signed upload for the request body', async () => {
      mockDirectUploadService.start.mockResolvedValue({
        upload_id: 'upload-1',
      });
      const body = { fileName: 'big.csv', size: 64 * 1024 * 1024 };

      await expect(controller.startDirectUpload(body)).resolves.toEqual({
        upload_id: 'upload-1',
      });
      expect(mockDirectUploadService.start).toHaveBeenCalledWith(body);
    });

    it('finalizes a staged upload with trimmed source system and options', async () => {
      mockDirectUploadService.finalize.mockResolvedValue({ id: 'job-1' });
      const body = {
        fileName: 'big.csv',
        size: 64 * 1024 * 1024,
        entityType: ImportEntityType.CUSTOMER,
        sourceSystem: '  legacy-dms  ',
        mapping: { external_id: 'Kunden-Nr' },
        options: { update_existing: true },
      };

      await expect(
        controller.finalizeDirectUpload('upload-1', body),
      ).resolves.toEqual({ id: 'job-1' });
      expect(mockDirectUploadService.finalize).toHaveBeenCalledWith({
        uploadId: 'upload-1',
        fileName: 'big.csv',
        size: 64 * 1024 * 1024,
        entityType: ImportEntityType.CUSTOMER,
        sourceSystem: 'legacy-dms',
        mapping: { external_id: 'Kunden-Nr' },
        options: { update_existing: true },
      });
    });
  });
});
