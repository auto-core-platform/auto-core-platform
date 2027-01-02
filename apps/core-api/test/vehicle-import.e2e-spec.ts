import { ImportEntityType, type Prisma } from '@prisma/client';
import request from 'supertest';
import { settleInlineImportWorkers } from '../src/import/import-dispatch.js';
import {
  createImportTestClient,
  setupImportE2eSuite,
} from './helpers/import-e2e-suite.js';

describe('Vehicle import rows outside the value range (e2e, AUT-3479)', () => {
  const suite = setupImportE2eSuite('vehicle-import-range');
  const client = createImportTestClient(suite, {
    entityType: ImportEntityType.VEHICLE,
    sourceSystem: 'legacy-dms',
    headers: ['external_id', 'make', 'model', 'year', 'plate', 'mileage'],
    auditEntityTypes: ['Vehicle'],
  });

  const row = (no: number, mileage = String(no * 1000)) => ({
    external_id: `V-${no}`,
    make: 'VW',
    model: 'Golf',
    year: '2020',
    plate: `W-TEST${no}`,
    mileage,
  });
  const fourRows = [row(1), row(2), row(3), row(4)];
  const dryRun = (rows: Record<string, string>[]) =>
    client.dryRun(rows, { allow_missing_vin: true });

  const vehicleCount = () =>
    suite.prisma.vehicle.count({
      where: { tenant_id: suite.tenant.tenantId },
    });

  /** A plan stored before the dry run checked the range, or a failing write. */
  const patchPlannedRow = async (
    jobId: string,
    patch: Record<string, unknown>,
  ) => {
    const where = {
      tenant_id: suite.tenant.tenantId,
      import_job_id: jobId,
      row_no: 3,
    };
    const planned = await suite.prisma.importJobRow.findFirstOrThrow({ where });
    await suite.prisma.importJobRow.updateMany({
      where,
      data: {
        normalized_json: {
          ...(planned.normalized_json as Record<string, string>),
          ...patch,
        } as Prisma.InputJsonValue,
      },
    });
  };

  const post = (path: string, bearer = suite.token) =>
    request(suite.app.getHttpServer())
      .post(`/api/imports/${path}`)
      .set('Authorization', `Bearer ${bearer}`);

  it('reports an implausible mileage in the dry run and imports the other rows', async () => {
    const job = await dryRun([row(1), row(2), row(3, '9999999999'), row(4)]);

    expect(job.totals).toMatchObject({ create: 3, error: 1 });
    const rows = await client.rowsOf(job.id);
    expect(rows[2]).toMatchObject({
      action: 'ERROR',
      errors: [{ code: 'IMPORT_MILEAGE_INVALID', field: 'mileage' }],
    });

    await client.applyJob(job.id);
    expect(await vehicleCount()).toBe(3);
  });

  it('fails only the row whose write is out of range', async () => {
    const job = await dryRun(fourRows);
    await patchPlannedRow(job.id, { mileage: 9999999999 });

    const applied = await client.applyJob(job.id);

    expect(applied.totals).toMatchObject({ create: 3, error: 1 });
    const rows = await client.rowsOf(job.id);
    expect(rows[2]).toMatchObject({
      action: 'ERROR',
      errors: [{ code: 'NUMERIC_VALUE_OUT_OF_RANGE' }],
    });
    expect(await vehicleCount()).toBe(3);
  });

  it('shows the written rows of an aborted import and undoes exactly those', async () => {
    const job = await dryRun(fourRows);
    await patchPlannedRow(job.id, { first_registration_date: 'not-a-date' });

    await post(`${job.id}/apply`);
    await settleInlineImportWorkers();

    const stored = await suite.prisma.importJob.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, id: job.id },
    });
    expect(stored.status).toBe('FAILED');
    const rows = await client.rowsOf(job.id);
    expect(rows.map((entry) => entry.entity_id !== null)).toEqual([
      true,
      true,
      false,
      false,
    ]);

    const failed = await request(suite.app.getHttpServer())
      .get(`/api/imports/${job.id}`)
      .set('Authorization', `Bearer ${suite.token}`)
      .expect(200);
    expect(failed.body).toMatchObject({
      written: { create: 2, update: 0 },
      undoable: true,
    });

    await post(`${job.id}/undo/preview`, suite.otherToken).expect(404);
    const preview = await post(`${job.id}/undo/preview`).expect(200);
    expect(preview.body).toMatchObject({
      status: 'ELIGIBLE',
      canUndo: true,
      counts: { total: 2, toDelete: 2, blocked: 0 },
    });

    await post(`${job.id}/undo`).send({ confirmedEntityIds: [] }).expect(200);
    const undone = await suite.prisma.importJob.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, id: job.id },
    });
    expect(undone.status).toBe('UNDONE');
    expect(await vehicleCount()).toBe(0);
  });
});

describe('Vehicle import of a plate that is taken (e2e, AUT-3490)', () => {
  const suite = setupImportE2eSuite('vehicle-import-plate');
  const client = createImportTestClient(suite, {
    entityType: ImportEntityType.VEHICLE,
    sourceSystem: 'legacy-dms',
    headers: ['external_id', 'make', 'model', 'year', 'plate', 'vin'],
    auditEntityTypes: ['Vehicle'],
  });

  const row = (external_id: string, plate: string, vin = '') => ({
    external_id,
    make: 'Audi',
    model: 'A4',
    year: '2020',
    plate,
    vin,
  });
  const dryRun = (rows: Record<string, string>[]) =>
    client.dryRun(rows, { allow_missing_vin: true, update_existing: true });

  it('warns about stock and file duplicates and still imports them', async () => {
    const first = await dryRun([row('V-1', 'W-123UA')]);
    await client.applyJob(first.id);
    // Without a VIN the plate would match the stored vehicle, so that row brings one.
    const second = await dryRun([
      row('V-2', 'W-5555A'),
      row('V-3', 'w5555a'),
      row('V-4', 'w123ua', '1HGCM82633A004352'),
    ]);

    const rows = await client.rowsOf(second.id);
    expect(rows[0].warnings).toEqual([]);
    expect(rows[1].warnings).toEqual([
      expect.objectContaining({
        code: 'IMPORT_DUPLICATE_PLATE_IN_FILE',
        params: { plate: 'W5555A', row: '1' },
      }),
    ]);
    expect(rows[2]).toMatchObject({
      action: 'CREATE',
      warnings: [
        {
          code: 'IMPORT_PLATE_IN_USE_NO_VIN',
          params: { plate: 'W123UA', vehicle: 'Audi A4' },
        },
      ],
    });
    await client.applyJob(second.id);
    expect(
      await suite.prisma.vehicle.count({
        where: { tenant_id: suite.tenant.tenantId },
      }),
    ).toBe(4);
  });
});

describe('Vehicle import without a model year (e2e, AUT-4306)', () => {
  const suite = setupImportE2eSuite('vehicle-import-year');
  const client = createImportTestClient(suite, {
    entityType: ImportEntityType.VEHICLE,
    sourceSystem: 'legacy-dms',
    headers: ['external_id', 'make', 'model', 'year', 'color'],
    auditEntityTypes: ['Vehicle'],
  });

  const row = (external_id: string, year: string, color = 'Blau') => ({
    external_id,
    make: 'VW',
    model: 'Golf',
    year,
    color,
  });
  const dryRun = (rows: Record<string, string>[], fill_empty_only = false) =>
    client.dryRun(rows, {
      allow_missing_vin: true,
      update_existing: true,
      fill_empty_only,
    });

  const storedYears = async () => {
    const vehicles = await suite.prisma.vehicle.findMany({
      where: { tenant_id: suite.tenant.tenantId },
      orderBy: { color: 'asc' },
    });
    return vehicles.map((vehicle) => [vehicle.color, vehicle.year]);
  };

  it('creates it as unknown, keeps a known year and fills an unknown one', async () => {
    const created = await dryRun([
      row('V-1', '', 'A'),
      row('V-2', '2019', 'B'),
      row('V-3', '18', 'C'),
    ]);

    expect(created.totals).toMatchObject({
      create: 2,
      error: 1,
      unknown_year: 1,
    });
    await client.applyJob(created.id);
    expect(await storedYears()).toEqual([
      ['A', 0],
      ['B', 2019],
    ]);

    const emptied = await dryRun([row('V-2', '', 'B2')]);
    expect(emptied.totals).toMatchObject({ update: 1 });
    expect(emptied.totals).not.toHaveProperty('unknown_year');
    await client.applyJob(emptied.id);
    expect(await storedYears()).toEqual([
      ['A', 0],
      ['B2', 2019],
    ]);

    const filled = await dryRun([row('V-1', '2015', 'A')], true);
    expect(filled.totals).toMatchObject({ update: 1 });
    await client.applyJob(filled.id);
    expect(await storedYears()).toEqual([
      ['A', 2015],
      ['B2', 2019],
    ]);
  });
});
