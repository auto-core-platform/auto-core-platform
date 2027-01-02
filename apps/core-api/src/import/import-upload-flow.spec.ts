import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Readable } from 'node:stream';
import { ForbiddenException } from '@nestjs/common';
import { ImportEntityType, ImportJobStatus } from '@prisma/client';
import {
  ACTOR_AUTH_UID,
  ACTOR_EMAIL,
  JOB_ID,
  SOURCE_SYSTEM,
  TENANT_ID,
  csvUpload,
  dryRunParams,
  importJobRecord,
  setupImportCollaborators,
  setupImportHarness,
} from './import.service.spec.support.js';

const CUSTOMER_CSV = 'Kunden-Nr;Vorname;Nachname\nK-1;Anna;Berger\n';
const CUSTOMER_MAPPING = {
  external_id: 'Kunden-Nr',
  first_name: 'Vorname',
  last_name: 'Nachname',
};
const OBJECT_KEY = 'tenant-1/job-1/source.csv';

/**
 * Focused spec for the upload-flow collaborator. The facade specs already cover
 * the sync dry-run guards and the persisted job, so this covers the two paths
 * that are the collaborator's own: the background branch and the stored-upload
 * entry point.
 */
describe('ImportUploadFlow', () => {
  const h = setupImportHarness();
  const c = setupImportCollaborators(h);

  describe('background dry run over the sync size limit', () => {
    beforeEach(() => {
      process.env.IMPORT_SYNC_MAX_FILE_BYTES = '40';
      process.env.CLOUD_TASKS_TARGET_BASE_URL = 'http://127.0.0.1:3000/api/';
      h.cloudTasks.isEnabled.mockReturnValue(true);
      h.cloudTasks.enqueueImportWorker.mockResolvedValue(undefined);
      h.fileStorage.openReadStream.mockReturnValue(
        Readable.from([Buffer.from(CUSTOMER_CSV)]),
      );
      h.prisma.importJob.findFirst.mockResolvedValue(
        importJobRecord({
          status: ImportJobStatus.APPLYING,
          worker_claim_seq: 0,
          worker_recovery_seq: 0,
          options_json: {
            worker: {
              phase: 'dry_run',
              lease_token: 'lease-bg',
              lease_until: new Date(0).toISOString(),
              processed_rows: 0,
              started_at: new Date().toISOString(),
            },
          },
        }),
      );
    });

    afterEach(() => {
      delete process.env.IMPORT_SYNC_MAX_FILE_BYTES;
      delete process.env.CLOUD_TASKS_TARGET_BASE_URL;
    });

    it('stores the upload, creates an APPLYING job and enqueues a dry-run worker', async () => {
      const result = await c.uploadFlow.createDryRunFromUpload(
        dryRunParams(ImportEntityType.CUSTOMER, CUSTOMER_CSV, {
          file: csvUpload(CUSTOMER_CSV, 'kunden.csv'),
          mappingJson: CUSTOMER_MAPPING,
        }),
      );

      expect(h.fileStorage.storeUpload).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: TENANT_ID,
          fileName: 'kunden.csv',
        }),
      );
      expect(h.prisma.importJob.create.mock.calls[0][0].data).toMatchObject({
        tenant_id: TENANT_ID,
        status: ImportJobStatus.APPLYING,
        totals_json: { rows: 1, create: 0, update: 0, skip: 0, error: 0 },
        options_json: expect.objectContaining({
          upload: expect.objectContaining({
            headers: ['Kunden-Nr', 'Vorname', 'Nachname'],
          }),
          worker: expect.objectContaining({ phase: 'dry_run' }),
        }),
      });
      expect(h.cloudTasks.enqueueImportWorker).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: TENANT_ID,
          jobId: JOB_ID,
          phase: 'dry_run',
        }),
      );
      expect(result).toMatchObject({ status: ImportJobStatus.APPLYING });
    });

    it('deletes the stored upload when the background job cannot be created', async () => {
      h.prisma.importJob.create.mockRejectedValue(new Error('db down'));
      h.fileStorage.deleteUpload.mockResolvedValue(undefined);

      await expect(
        c.uploadFlow.createDryRunFromUpload(
          dryRunParams(ImportEntityType.CUSTOMER, CUSTOMER_CSV, {
            mappingJson: CUSTOMER_MAPPING,
          }),
        ),
      ).rejects.toThrow('db down');

      expect(h.fileStorage.deleteUpload).toHaveBeenCalledWith({
        object_key: OBJECT_KEY,
      });
      expect(h.cloudTasks.enqueueImportWorker).not.toHaveBeenCalled();
    });
  });

  describe('row limit of the part history files (AUT-4904)', () => {
    const csv = `part_number;site_code;month;quantity\n${'A-1;MAIN;11/2026;1\n'.repeat(20_001)}`;
    const upload = (
      entityType: ImportEntityType,
      mappingJson: Record<string, string>,
    ) =>
      c.uploadFlow.createDryRunFromUpload(
        dryRunParams(entityType, csv, { mappingJson }),
      );

    beforeEach(() => {
      process.env.CLOUD_TASKS_TARGET_BASE_URL = 'http://127.0.0.1:3000/api/';
      h.cloudTasks.isEnabled.mockReturnValue(true);
      h.cloudTasks.enqueueImportWorker.mockResolvedValue(undefined);
      h.fileStorage.openReadStream.mockImplementation(() =>
        Readable.from([Buffer.from(csv)]),
      );
      h.prisma.importJob.findFirst.mockResolvedValue(
        importJobRecord({ status: ImportJobStatus.APPLYING }),
      );
      const noRows = { findMany: vi.fn().mockResolvedValue([]) };
      h.prisma.site = { ...h.prisma.site, ...noRows };
      h.prisma.catalogItemStockLevel = noRows;
    });

    afterEach(() => {
      delete process.env.CLOUD_TASKS_TARGET_BASE_URL;
    });

    it('checks 20,001 months in the background although the file is small', async () => {
      await upload(ImportEntityType.PART_SITE_MONTHLY_QUANTITY, {
        part_number: 'part_number',
        site_code: 'site_code',
        month: 'month',
        quantity: 'quantity',
      });

      expect(h.prisma.importJob.create.mock.calls[0][0].data).toMatchObject({
        status: ImportJobStatus.APPLYING,
        totals_json: { rows: 20_001 },
      });
      expect(h.cloudTasks.enqueueImportWorker).toHaveBeenCalledWith(
        expect.objectContaining({ phase: 'dry_run' }),
      );
    });

    it('checks the same file of another type in the request', async () => {
      await upload(ImportEntityType.PART_SITE_SETTING, {
        part_number: 'part_number',
        site_code: 'site_code',
        min_stock: 'quantity',
      });

      expect(h.prisma.importJob.create.mock.calls[0][0].data).toMatchObject({
        status: ImportJobStatus.DRY_RUN_DONE,
        totals_json: { rows: 20_001 },
      });
      expect(h.cloudTasks.enqueueImportWorker).not.toHaveBeenCalled();
    });
  });

  describe('background number format with a padded price header (AUT-3475)', () => {
    const csv = 'external_id;code;name;Stundensatz \nPG-1;A;Standard;1.200\n';
    const mappingJson = {
      external_id: 'external_id',
      code: 'code',
      name: 'name',
      hourly_rate: 'Stundensatz',
    };
    const upload = (optionsJson: Record<string, unknown>) =>
      c.uploadFlow.createDryRunFromUpload(
        dryRunParams(ImportEntityType.LABOR_PRICE_GROUP, csv, {
          mappingJson,
          optionsJson,
        }),
      );

    beforeEach(() => {
      process.env.IMPORT_SYNC_MAX_FILE_BYTES = '40';
      process.env.CLOUD_TASKS_TARGET_BASE_URL = 'http://127.0.0.1:3000/api/';
      h.cloudTasks.isEnabled.mockReturnValue(true);
      h.cloudTasks.enqueueImportWorker.mockResolvedValue(undefined);
      h.fileStorage.openReadStream.mockImplementation(() =>
        Readable.from([Buffer.from(csv)]),
      );
      h.fileStorage.deleteUpload.mockResolvedValue(undefined);
      h.prisma.importJob.findFirst.mockResolvedValue(
        importJobRecord({ status: ImportJobStatus.APPLYING }),
      );
    });

    afterEach(() => {
      delete process.env.IMPORT_SYNC_MAX_FILE_BYTES;
      delete process.env.CLOUD_TASKS_TARGET_BASE_URL;
    });

    it('refuses a doubtful value and deletes the stored upload', async () => {
      await expect(upload({})).rejects.toMatchObject({
        response: {
          code: 'IMPORT_AMBIGUOUS_NUMBER_FORMAT',
          value: '1.200',
          column: 'Stundensatz',
        },
      });

      expect(h.fileStorage.deleteUpload).toHaveBeenCalled();
      expect(h.prisma.importJob.create).not.toHaveBeenCalled();
    });

    it('notes the column on the job after the choice and keeps the headers verbatim', async () => {
      await upload({ ambiguous_number_reading: 'thousands' });

      expect(h.prisma.importJob.create.mock.calls[0][0].data).toMatchObject({
        options_json: expect.objectContaining({
          thousands_dot_fields: ['hourly_rate'],
          upload: expect.objectContaining({
            headers: ['external_id', 'code', 'name', 'Stundensatz '],
          }),
        }),
      });
    });

    it.each([
      [5, '1.200;90'],
      [6, '90;1.200'],
    ])(
      'checks the repeated column picked at position %i of a re-imported error report (AUT-3483)',
      async (position, prices) => {
        const report = `row_no;external_id;code;name;Stundensatz;Stundensatz;error_field;error_message;error_code\n1;PG-1;A;Standard;${prices};;;\n`;
        h.fileStorage.openReadStream.mockImplementation(() =>
          Readable.from([Buffer.from(report)]),
        );
        const uploadReport = (optionsJson: Record<string, unknown>) =>
          c.uploadFlow.createDryRunFromUpload(
            dryRunParams(ImportEntityType.LABOR_PRICE_GROUP, report, {
              mappingJson: {
                ...mappingJson,
                hourly_rate: `Stundensatz (Spalte ${position})`,
              },
              optionsJson,
            }),
          );

        await expect(uploadReport({})).rejects.toMatchObject({
          response: {
            code: 'IMPORT_AMBIGUOUS_NUMBER_FORMAT',
            value: '1.200',
            column: `Stundensatz (Spalte ${position})`,
          },
        });
        await uploadReport({ ambiguous_number_reading: 'thousands' });

        const created = h.prisma.importJob.create.mock.calls.at(-1)?.[0];
        expect(created).toMatchObject({
          data: {
            options_json: { thousands_dot_fields: ['hourly_rate'] },
          },
        });
      },
    );
  });

  describe('cutover date and unknown options (AUT-4307)', () => {
    const csv =
      'external_id;part_external_id;site_code;bin_code;quantity;unit_cost\nS-1;P-1;W;A-1;2;12,50\n';
    const mappingJson = Object.fromEntries(
      [
        'external_id',
        'part_external_id',
        'site_code',
        'bin_code',
        'quantity',
        'unit_cost',
      ].map((field) => [field, field]),
    );
    const upload = (optionsJson: Record<string, unknown>) =>
      c.uploadFlow.createDryRunFromUpload(
        dryRunParams(ImportEntityType.STOCK_OPENING_BALANCE, csv, {
          mappingJson,
          optionsJson,
        }),
      );

    it.each([
      [{ cutover_date: '31.12.2026' }, 'IMPORT_INVALID_CUTOVER_DATE'],
      [{ cut_over_date: '2026-12-31' }, 'IMPORT_UNKNOWN_OPTIONS'],
    ])('refuses %o before any job exists', async (optionsJson, code) => {
      await expect(upload(optionsJson)).rejects.toMatchObject({
        response: { code },
      });
      expect(h.prisma.importJob.create).not.toHaveBeenCalled();
      expect(h.fileStorage.storeUpload).not.toHaveBeenCalled();
    });

    it('stores the cutover date of the option on the job', async () => {
      const noRows = { findMany: vi.fn().mockResolvedValue([]) };
      h.prisma.site = { ...h.prisma.site, ...noRows };
      h.prisma.externalIdMapping = { ...h.prisma.externalIdMapping, ...noRows };
      h.prisma.storageLocation = noRows;

      await upload({ cutover_date: '2026-12-31' });

      expect(h.prisma.importJob.create.mock.calls[0][0].data).toMatchObject({
        options_json: expect.objectContaining({ cutover_date: '2026-12-31' }),
      });
    });
  });

  it('rejects a non-admin stored upload before the entity-type check', async () => {
    h.tenantContext.getAuthenticatedUser.mockReturnValue({
      userId: ACTOR_AUTH_UID,
      role: 'TECH',
      email: ACTOR_EMAIL,
    });

    await expect(
      c.uploadFlow.createDryRunFromStoredUpload({
        jobId: JOB_ID,
        ref: { object_key: OBJECT_KEY },
        fileName: 'kunden.csv',
        entityType: ImportEntityType.PART,
        sourceSystem: SOURCE_SYSTEM,
        mappingJson: CUSTOMER_MAPPING,
        optionsJson: {},
        fileSha256: 'sha-fixture',
        rowCount: 1,
      }),
    ).rejects.toThrow(ForbiddenException);

    expect(h.prisma.importJob.create).not.toHaveBeenCalled();
    expect(h.cloudTasks.enqueueImportWorker).not.toHaveBeenCalled();
  });
});
