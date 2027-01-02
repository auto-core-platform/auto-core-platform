import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import {
  createImportTestClient,
  setupImportE2eSuite,
} from './helpers/import-e2e-suite.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';

const SOURCE = 'synthetic-import';
const HEADERS = [
  'external_id',
  'vehicle_external_id',
  'kind',
  'due_date',
  'external_ref',
  'notes',
];
const VEHICLE_HEADERS = ['external_id', 'vin', 'make', 'model', 'year'];
const VEHICLE_ROW = {
  external_id: 'VEHICLE-001',
  vin: 'ZZZ00000000004309',
  make: 'Synthetic',
  model: 'Model One',
  year: '2020',
};

/** The 15th of the month `offset` months from today, so the due state does not depend on the date. */
function dayInMonth(offset: number): string {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 15),
  )
    .toISOString()
    .slice(0, 10);
}

function dueRow(
  kind: 'HU_AU' | 'SERVICE',
  dueDate: string,
  externalRef = `SYN-${kind}`,
): Record<string, string> {
  return {
    external_id: `DUE-${externalRef}-${kind}`,
    vehicle_external_id: 'VEHICLE-001',
    kind,
    due_date: dueDate,
    external_ref: externalRef,
    notes: 'Synthetic schedule',
  };
}

describe('German HU/AU due dates (e2e)', () => {
  // suite.tenant is the German workshop, suite.otherTenant the Austrian one.
  const suite = setupImportE2eSuite('aut4309-huau');
  const due = createImportTestClient(suite, {
    entityType: 'VEHICLE_DUE_DATE',
    sourceSystem: SOURCE,
    headers: HEADERS,
    auditEntityTypes: ['VehicleNotice'],
  });
  const vehicles = createImportTestClient(suite, {
    entityType: 'VEHICLE',
    sourceSystem: SOURCE,
    headers: VEHICLE_HEADERS,
    auditEntityTypes: ['Vehicle'],
  });
  let germanVehicleId: string;
  let austrianVehicleId: string;

  beforeEach(async () => {
    await createTenantAwarePrisma(
      suite.basePrisma,
      suite.tenant.tenantId,
    ).legalEntity.updateMany({
      where: { tenant_id: suite.tenant.tenantId },
      data: { country_iso: 'DE' },
    });
    germanVehicleId = await importVehicle(suite.tenant.tenantId, suite.token);
    austrianVehicleId = await importVehicle(
      suite.otherTenant.tenantId,
      suite.otherToken,
    );
  });

  async function importVehicle(
    tenantId: string,
    bearer: string,
  ): Promise<string> {
    const prisma = createTenantAwarePrisma(suite.basePrisma, tenantId);
    await prisma.importSource.create({
      data: { tenant_id: tenantId, key: SOURCE, label: 'Synthetic Import' },
    });
    const job = await vehicles.dryRun([VEHICLE_ROW], {}, bearer);
    await vehicles.applyJob(job.id, bearer);
    const vehicle = await prisma.vehicle.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    return vehicle.id;
  }

  async function importDue(rows: Record<string, string>[], bearer?: string) {
    const job = await due.dryRun(rows, {}, bearer ?? suite.token);
    return due.applyJob(job.id, bearer ?? suite.token);
  }

  function get(path: string, bearer = suite.token) {
    return request(suite.app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${bearer}`);
  }

  function convert(noticeIds: string[], authorization?: string) {
    return request(suite.app.getHttpServer())
      .post('/api/vehicles/hu-au/service-dates/convert')
      .set('Authorization', authorization ?? `Bearer ${suite.token}`)
      .send({ notice_ids: noticeIds });
  }

  function germanVehicle() {
    return suite.prisma.vehicle.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, id: germanVehicleId },
    });
  }

  function notices(tenantId = suite.tenant.tenantId) {
    return createTenantAwarePrisma(
      suite.basePrisma,
      tenantId,
    ).vehicleNotice.findMany({
      where: { tenant_id: tenantId },
      orderBy: { external_ref: 'asc' },
    });
  }

  it('lists an imported HU/AU date in the due list and on the vehicle, as entered', async () => {
    const entered = dayInMonth(-1);
    await importDue([dueRow('HU_AU', entered)]);

    expect(await notices()).toEqual([
      expect.objectContaining({ type: 'HU_AU_DUE', title: 'HU/AU' }),
    ]);
    const vehicle = await germanVehicle();
    expect(vehicle.hu_au_applies).toBe(true);
    expect(vehicle.hu_au_due_date?.toISOString().slice(0, 10)).toBe(entered);

    const list = await get('/api/vehicles/pickerl-due?status=OVERDUE').expect(
      200,
    );
    expect(list.body.data).toEqual([
      expect.objectContaining({
        id: germanVehicleId,
        pickerl_due: expect.objectContaining({
          rule_id: 'de-hu-au',
          status: 'OVERDUE',
          next_suggestion: null,
        }),
      }),
    ]);
    const detail = await get(`/api/vehicles/${germanVehicleId}`).expect(200);
    expect(detail.body.pickerl_due).toMatchObject({ rule_id: 'de-hu-au' });
    expect(detail.body.open_due_dates).toEqual([
      expect.objectContaining({ title: 'HU/AU', due_date: entered }),
    ]);
  });

  it('marks a performed HU/AU done and takes the vehicle off the list', async () => {
    await importDue([dueRow('HU_AU', dayInMonth(-1))]);
    const [notice] = await notices();

    await request(suite.app.getHttpServer())
      .post(`/api/vehicles/${germanVehicleId}/notices/${notice.id}/resolve`)
      .set('Authorization', `Bearer ${suite.token}`)
      // Without a workshop order the dialog asks for a reason.
      .send({ status: 'DONE', resolution_reason: 'OTHER' })
      .expect(201);

    expect((await germanVehicle()).hu_au_due_date).toBeNull();
    const list = await get('/api/vehicles/pickerl-due?status=OVERDUE').expect(
      200,
    );
    expect(list.body.data).toEqual([]);
  });

  it('drops the HU/AU state when the date is resolved and when the workshop stops being German', async () => {
    await importDue([dueRow('HU_AU', dayInMonth(1))]);
    const [notice] = await notices();

    await suite.prisma.vehicleNotice.updateMany({
      where: { tenant_id: suite.tenant.tenantId, id: notice.id },
      data: { status: 'DONE' },
    });
    expect((await germanVehicle()).hu_au_due_date).toBeNull();

    // A vehicle at a site follows the change of that site's legal entity too.
    await suite.prisma.vehicle.updateMany({
      where: { tenant_id: suite.tenant.tenantId, id: germanVehicleId },
      data: {
        site_id: await resolveTestMainSiteId(
          suite.basePrisma,
          suite.tenant.tenantId,
        ),
      },
    });
    expect((await germanVehicle()).hu_au_applies).toBe(true);
    await suite.prisma.legalEntity.updateMany({
      where: { tenant_id: suite.tenant.tenantId },
      data: { country_iso: 'AT' },
    });
    expect((await germanVehicle()).hu_au_applies).toBe(false);
  });

  it('rejects HU_AU for an Austrian workshop and leaves its Pickerl list on §57a', async () => {
    const job = await due.dryRun(
      [dueRow('HU_AU', dayInMonth(1))],
      {},
      suite.otherToken,
    );
    expect(job.totals).toMatchObject({ create: 0, error: 1 });
    expect(await notices(suite.otherTenant.tenantId)).toEqual([]);

    const detail = await get(
      `/api/vehicles/${austrianVehicleId}`,
      suite.otherToken,
    ).expect(200);
    expect(detail.body.pickerl_due?.rule_id).not.toBe('de-hu-au');
    const refused = await get(
      '/api/vehicles/hu-au/service-dates',
      suite.otherToken,
    ).expect(403);
    expect(refused.body.code).toBe('CAPABILITY_UNAVAILABLE');
  });

  it('previews imported SERVICE dates, converts the picked one with an audit row and replays cleanly', async () => {
    const huRow = dueRow('SERVICE', dayInMonth(1), 'SYN-HU');
    const oilRow = dueRow('SERVICE', dayInMonth(2), 'SYN-OIL');
    await importDue([huRow, oilRow]);
    const [hu, oil] = await notices();

    const preview = await get('/api/vehicles/hu-au/service-dates').expect(200);
    expect(preview.body.total).toBe(2);
    expect(
      preview.body.data.map((row: { notice_id: string }) => row.notice_id),
    ).toEqual([hu.id, oil.id]);
    expect((await notices()).map((notice) => notice.type)).toEqual([
      'SERVICE_DUE',
      'SERVICE_DUE',
    ]);

    const result = await convert([hu.id]).expect(201);
    expect(result.body).toEqual({ converted: 1, skipped: 0 });
    expect((await notices()).map((notice) => notice.type)).toEqual([
      'HU_AU_DUE',
      'SERVICE_DUE',
    ]);
    expect(
      (await germanVehicle()).hu_au_due_date?.toISOString().slice(0, 10),
    ).toBe(huRow.due_date);
    const logs = await suite.prisma.auditLog.findMany({
      where: {
        tenant_id: suite.tenant.tenantId,
        entity_type: 'VehicleNotice',
        entity_id: hu.id,
        action: 'UPDATE',
      },
    });
    expect(logs).toHaveLength(1);
    expect(logs[0].before).toMatchObject({ type: 'SERVICE_DUE' });
    expect(logs[0].after).toMatchObject({ type: 'HU_AU_DUE' });

    expect((await convert([hu.id]).expect(201)).body).toEqual({
      converted: 0,
      skipped: 1,
    });
    const replay = await due.dryRun(
      [huRow, oilRow],
      { update_existing: true },
      suite.token,
    );
    expect(replay.totals).toMatchObject({
      create: 0,
      update: 0,
      skip: 2,
      error: 0,
    });
  });

  it('keeps a SERVICE date out of the conversion when its reference already is a HU/AU date', async () => {
    // Only data from outside the import can hold both: the import treats the two as one reference.
    await importDue([dueRow('SERVICE', dayInMonth(1), 'SYN-SAME')]);
    const [service] = await notices();
    await suite.prisma.vehicleNotice.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        vehicle_id: germanVehicleId,
        type: 'HU_AU_DUE',
        title: 'HU/AU',
        due_date: new Date(dayInMonth(3)),
        external_ref: 'SYN-SAME',
        source: 'LEGACY_IMPORT',
      },
    });

    const preview = await get('/api/vehicles/hu-au/service-dates').expect(200);
    expect(preview.body).toEqual({ data: [], total: 0 });
    expect((await convert([service.id]).expect(201)).body).toEqual({
      converted: 0,
      skipped: 1,
    });
  });

  it('leaves a siteless §57a vehicle out when an Austrian company without a site exists', async () => {
    await importDue([dueRow('SERVICE', dayInMonth(1))]);
    const [service] = await notices();
    const tenantId = suite.tenant.tenantId;
    await createTenantAwarePrisma(suite.basePrisma, tenantId).legalEntity.create({
      data: { tenant_id: tenantId, name: 'Synthetic Austrian seller', country_iso: 'AT' },
    });
    expect((await germanVehicle()).site_id).toBeNull();
    await suite.prisma.vehicleInspectionRecord.create({
      data: {
        tenant_id: tenantId,
        vehicle_id: germanVehicleId,
        inspection_type: 'PICKERL_57A',
        inspected_on: new Date(dayInMonth(-11)),
        plaketten_valid_until_year: new Date().getUTCFullYear() + 1,
        plaketten_valid_until_month: 6,
      },
    });

    const preview = await get('/api/vehicles/hu-au/service-dates').expect(200);
    expect(preview.body).toEqual({ data: [], total: 0 });
    expect((await convert([service.id]).expect(201)).body).toEqual({
      converted: 0,
      skipped: 1,
    });
  });

  it('refuses the conversion to a technician', async () => {
    const technician = await createMemberBearer(
      suite.basePrisma,
      suite.app.get(AuthService),
      suite.tenant,
      'TECH',
    );
    await convert(['00000000-0000-4000-8000-000000000000'], technician).expect(
      403,
    );
    await request(suite.app.getHttpServer())
      .get('/api/vehicles/hu-au/service-dates')
      .set('Authorization', technician)
      .expect(403);
  });
});
