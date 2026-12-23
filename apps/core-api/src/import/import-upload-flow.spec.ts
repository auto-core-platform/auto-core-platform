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
