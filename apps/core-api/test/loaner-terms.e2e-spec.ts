import { TenantMemberRole } from '@prisma/client';
import { useLoanerSuite } from './helpers/loaner-suite.js';
import { createRoleBearer } from './helpers/role-session.js';
import {
  cleanupTestTenantGraph,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';

/** A 1x1 PNG, the smallest valid signature. */
const SIGNATURE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/** AUT-3992: versioned loan terms, signed protocols and the damage claim deadline. */
describe('Loaner terms and signed protocol (e2e)', () => {
  const suite = useLoanerSuite({ label: 'loaner-terms', plate: 'W-TERM1' });
  const { api, book } = suite;
  let legalEntityId: string;

  beforeEach(async () => {
    const { prisma, tenant, siteId } = suite.context;
    legalEntityId = (
      await prisma.site.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId, id: siteId },
      })
    ).legal_entity_id;
  });

  const termsBody = (overrides: Record<string, unknown> = {}) => ({
    legalEntityId,
    language: 'de',
    body: 'Fahrer: {drivers}. Vignette: {vignette}. Speicherung {retentionMonths} Monate.',
    deductibleCents: 80_000,
    vignette: true,
    casco: false,
    ...overrides,
  });

  const approve = (overrides: Record<string, unknown> = {}, token?: string) =>
    api('post', '/api/workshop/loaner-terms', token).send(termsBody(overrides));

  const handOver = (protocol: Record<string, unknown> = {}) =>
    suite.handOver({}, protocol);

  const returnLoan = (id: string, extra: Record<string, unknown> = {}) =>
    api('post', `/api/workshop/loaner-bookings/${id}/return`).send({
      odometerIn: 1100,
      fuelIn: 80,
      ...extra,
    });

  const protocol = (id: string, token?: string) =>
    api('get', `/api/workshop/loaner-bookings/${id}/protocol`, token);

  const sign = (
    id: string,
    extra: Record<string, unknown> = {},
    token?: string,
  ) =>
    api('post', `/api/workshop/loaner-bookings/${id}/signatures`, token).send({
      phase: 'HANDOVER',
      signedByName: 'Erika Muster',
      signature: SIGNATURE,
      deductibleAcknowledged: true,
      ...extra,
    });

  it('keeps the text of the version that applied at hand-over', async () => {
    await approve().expect(201);
    const id = await handOver({
      drivers: [
        { isCustomer: true, licenceNoExpiry: true },
        {
          name: 'Max Muster',
          addressStreet: 'Ring 2',
          addressZip: '8010',
          addressCity: 'Graz',
          licenceNoExpiry: true,
        },
      ],
    });
    await approve({ body: 'Neuer Text' }).expect(201);

    const { body } = await protocol(id).expect(200);
    expect(body.terms).toMatchObject({ version: 1, deductibleCents: 80_000 });
    expect(body.terms.text).toContain('demo customer, Teststraße 1, 1010 Wien');
    expect(body.terms.text).toContain('Max Muster, Ring 2, 8010 Graz');
    expect(body.terms.text).toContain('Speicherung 13 Monate');
    const current = await api(
      'get',
      `/api/workshop/loaner-terms?legalEntityId=${legalEntityId}`,
    ).expect(200);
    expect(current.body.current).toMatchObject({
      version: 2,
      body: 'Neuer Text',
    });
  });

  it('has no terms and no deductible until a version is approved', async () => {
    const id = await handOver();

    const { body } = await protocol(id).expect(200);
    expect(body.terms).toBeNull();
    expect(body.signatures).toEqual([]);
  });

  it('signs once after acknowledging the deductible and returns the stored PDF', async () => {
    await approve().expect(201);
    const reserved = await book();
    await sign(reserved).expect(400);
    await api('post', `/api/workshop/loaner-bookings/${reserved}/hand-over`)
      .send({
        odometerOut: 1000,
        fuelOut: 80,
        driverLicenceChecked: true,
        drivers: [{ isCustomer: true, licenceNoExpiry: true }],
      })
      .expect(201);

    const missingAck = await sign(reserved, {
      deductibleAcknowledged: false,
    }).expect(400);
    expect(missingAck.body.code).toBe('LOANER_DEDUCTIBLE_ACK_REQUIRED');
    const invalid = await sign(reserved, {
      signature: 'data:image/png;base64,AAAA',
    }).expect(400);
    expect(invalid.body.code).toBe('LOANER_SIGNATURE_INVALID');

    const signed = await sign(reserved).expect(201);
    expect(signed.body.signatures).toEqual([
      expect.objectContaining({
        phase: 'HANDOVER',
        signedByName: 'Erika Muster',
      }),
    ]);
    const twice = await sign(reserved).expect(409);
    expect(twice.body.code).toBe('LOANER_PROTOCOL_ALREADY_SIGNED');

    const pdf = await api(
      'get',
      `/api/workshop/loaner-bookings/${reserved}/signatures/HANDOVER/pdf`,
    )
      .responseType('blob')
      .expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    await api(
      'get',
      `/api/workshop/loaner-bookings/${reserved}/signatures/RETURN/pdf`,
    ).expect(404);
  });

  it('signs the return and returns its stored PDF', async () => {
    await approve().expect(201);
    const id = await handOver();
    await returnLoan(id).expect(201);

    const signed = await sign(id, {
      phase: 'RETURN',
      deductibleAcknowledged: undefined,
    }).expect(201);
    expect(signed.body.signatures).toEqual([
      expect.objectContaining({ phase: 'RETURN' }),
    ]);
    const pdf = await api(
      'get',
      `/api/workshop/loaner-bookings/${id}/signatures/RETURN/pdf`,
    )
      .responseType('blob')
      .expect(200);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('sets the claim deadline and one reminder task for a damaged return', async () => {
    const { prisma, tenant, customerId } = suite.context;
    const id = await handOver();
    const returned = await returnLoan(id, {
      damageNotesIn: 'Kratzer hinten',
    }).expect(201);

    // AT, free loan: written notice within 30 days of the return day in Vienna.
    const day = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Vienna',
    }).format(new Date(returned.body.returnedAt as string));
    const due = new Date(`${day}T00:00:00.000Z`);
    due.setUTCDate(due.getUTCDate() + 30);
    expect(returned.body.damageClaimDueOn).toBe(due.toISOString().slice(0, 10));
    expect(returned.body.damageClaimRule).toBe('AT_NOTIFY_30_DAYS');
    const tasks = await prisma.staffTask.findMany({
      where: { tenant_id: tenant.tenantId, customer_id: customerId },
    });
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.text).toContain('W-TERM1');
    due.setUTCDate(due.getUTCDate() - 7);
    expect(tasks[0]?.due_on).toEqual(due);
  });

  it('sets no deadline for a return without damage', async () => {
    const { prisma, tenant } = suite.context;
    const id = await handOver();
    const returned = await returnLoan(id).expect(201);

    expect(returned.body.damageClaimDueOn).toBeNull();
    await expect(
      prisma.staffTask.count({ where: { tenant_id: tenant.tenantId } }),
    ).resolves.toBe(0);
  });

  it('erases signed protocols and frozen texts with the customer', async () => {
    const { prisma, tenant, customerId } = suite.context;
    await approve().expect(201);
    const id = await handOver();
    await sign(id).expect(201);
    await returnLoan(id).expect(201);

    await api('post', `/api/customers/${customerId}/erase`)
      .send({})
      .expect(201);
    await expect(
      prisma.loanerProtocolSignature.count({
        where: { tenant_id: tenant.tenantId },
      }),
    ).resolves.toBe(0);
    const booking = await prisma.loanerBooking.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, id },
    });
    expect(booking.terms_snapshot).toBeNull();
  });

  it('rejects roles without the permission with 403', async () => {
    const { app, basePrisma, tenant, siteId } = suite.context;
    await approve().expect(201);
    const id = await handOver();
    const tech = await createRoleBearer(
      app,
      basePrisma,
      tenant,
      siteId,
      TenantMemberRole.TECH,
    );
    const sales = await createRoleBearer(
      app,
      basePrisma,
      tenant,
      siteId,
      TenantMemberRole.SALES,
    );

    await protocol(id, tech).expect(403);
    await sign(id, {}, tech).expect(403);
    await api(
      'get',
      `/api/workshop/loaner-bookings/${id}/signatures/HANDOVER/pdf`,
      tech,
    ).expect(403);
    await approve({}, sales).expect(403);
    // Accounting may view the loan, but who drives is only for who may edit it.
    const accounting = await createRoleBearer(
      app,
      basePrisma,
      tenant,
      siteId,
      TenantMemberRole.ACCOUNTING,
    );
    const viewed = await protocol(id, accounting).expect(200);
    expect(viewed.body.terms.text).not.toContain('Teststraße');
    await api(
      'get',
      `/api/workshop/loaner-bookings/${id}/signatures/HANDOVER/pdf`,
      accounting,
    ).expect(403);
    await api(
      'get',
      `/api/workshop/loaner-terms?legalEntityId=${legalEntityId}`,
      tech,
    ).expect(403);
  });

  it('hides protocols of another tenant', async () => {
    const { basePrisma, authService } = suite.context;
    const id = await handOver();
    const other = await createTestTenant(basePrisma, 'loaner-terms-other');
    const token = createTestAuthToken(authService, other);
    try {
      await protocol(id, token).expect(404);
      await sign(id, {}, token).expect(404);
      await approve({}, token).expect(404);
    } finally {
      await cleanupTestTenantGraph(basePrisma, other.tenantId).catch(
        () => undefined,
      );
    }
  });
});
