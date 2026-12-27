import { createHash } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import {
  addSalesSiteMembership,
  createSecretsE2eApp,
  firstLegalEntityId,
  teardownTenants,
} from './helpers/consent-e2e-setup.js';

jest.setTimeout(30000);

const PDF = Buffer.from('%PDF-1.4 synthetic consent template');

const WORDING = {
  pickerlEmail: 'Ich willige in Pickerl-Erinnerungen per E-Mail ein.',
  pickerlSms: 'Ich willige in Pickerl-Erinnerungen per SMS ein.',
  serviceEmail: 'Ich willige in Service-Erinnerungen per E-Mail ein.',
  serviceSms: 'Ich willige in Service-Erinnerungen per SMS ein.',
};

const MANIFEST = (
  [
    ['PICKERL_REMINDER', 'EMAIL', WORDING.pickerlEmail],
    ['PICKERL_REMINDER', 'SMS', WORDING.pickerlSms],
    ['SERVICE_REMINDER', 'EMAIL', WORDING.serviceEmail],
    ['SERVICE_REMINDER', 'SMS', WORDING.serviceSms],
  ] as const
).map(([purpose, channel, text_snapshot]) => ({
  pdf_field: `consent_${purpose}_${channel}`,
  kind: 'CONSENT',
  purpose,
  channel,
  required: false,
  text_snapshot,
}));

const BOTH_CHANNELS = [
  { purpose: 'PICKERL_REMINDER', channel: 'EMAIL' },
  { purpose: 'PICKERL_REMINDER', channel: 'SMS' },
  { purpose: 'SERVICE_REMINDER', channel: 'EMAIL' },
  { purpose: 'SERVICE_REMINDER', channel: 'SMS' },
];

describe('Customer consent grants from the template (e2e, AUT-2832)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;
  let admin: string;
  let otherAdmin: string;
  let sales: string;
  let tech: string;
  let accounting: string;
  let controllerId: string;
  let versionId: string;
  let customerSeq = 0;

  beforeAll(async () => {
    app = await createSecretsE2eApp();
    basePrisma = app.get(PrismaService);
    const authService = app.get(AuthService);
    tenantA = await createTestTenant(basePrisma, 'cgrant-a');
    tenantB = await createTestTenant(basePrisma, 'cgrant-b');
    admin = `Bearer ${createTestAuthToken(authService, tenantA)}`;
    otherAdmin = `Bearer ${createTestAuthToken(authService, tenantB)}`;
    sales = await createMemberBearer(basePrisma, authService, tenantA, 'SALES');
    tech = await createMemberBearer(basePrisma, authService, tenantA, 'TECH');
    accounting = await createMemberBearer(
      basePrisma,
      authService,
      tenantA,
      'ACCOUNTING',
    );
    prisma = createTenantAwarePrisma(basePrisma, tenantA.tenantId);
    controllerId = await firstLegalEntityId(prisma, tenantA.tenantId);
    await addSalesSiteMembership(
      basePrisma,
      prisma,
      tenantA.tenantId,
      await resolveTestMainSiteId(basePrisma, tenantA.tenantId),
    );
    const template = await prisma.privacyDeclarationTemplate.create({
      data: {
        tenant_id: tenantA.tenantId,
        legal_entity_id: controllerId,
        customer_type: 'PRIVATE',
      },
    });
    versionId = (
      await prisma.privacyDeclarationTemplateVersion.create({
        data: {
          tenant_id: tenantA.tenantId,
          template_id: template.id,
          version_number: 1,
          status: 'PUBLISHED',
          requires_resign: false,
          notice_text_version: 'dse-v1',
          consent_text_version: 'einw-v1',
          pdf_file_name: 'dse.pdf',
          pdf_size_bytes: PDF.length,
          pdf_sha256: createHash('sha256').update(PDF).digest('hex'),
          pdf_bytes: PDF,
          field_manifest: MANIFEST,
          published_at: new Date(),
        },
      })
    ).id;
  });

  afterAll(async () => {
    await teardownTenants(app, basePrisma, [tenantA, tenantB]);
  });

  async function newCustomer(
    contact: { email?: string | null; phone?: string | null } = {},
    type: 'PRIVATE' | 'COMPANY' = 'PRIVATE',
  ): Promise<string> {
    customerSeq += 1;
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantA.tenantId,
        type,
        first_name: 'Sample',
        last_name: `Customer ${customerSeq}`,
        email:
          contact.email === undefined
            ? `grant-${customerSeq}-${Date.now()}@example.com`
            : contact.email,
        phone: contact.phone === undefined ? '+43 660 1234567' : contact.phone,
      },
    });
    return customer.id;
  }

  const texts = (customerId: string, bearer: string) =>
    request(app.getHttpServer())
      .get(`/api/customers/${customerId}/consent-texts`)
      .set('Authorization', bearer);

  const grant = (
    customerId: string,
    bearer: string,
    body: Record<string, unknown> = {},
  ) =>
    request(app.getHttpServer())
      .post(`/api/customers/${customerId}/consent-grants`)
      .set('Authorization', bearer)
      .send({
        controller_legal_entity_id: controllerId,
        expected_revision: 0,
        idempotency_key: `key-${customerId}`,
        template_version_id: versionId,
        grants: BOTH_CHANNELS,
        ...body,
      });

  const ledger = (customerId: string) =>
    prisma.customerConsent.findMany({
      where: { tenant_id: tenantA.tenantId, customer_id: customerId },
      orderBy: [{ purpose: 'asc' }, { channel: 'asc' }],
    });

  it('returns the published wording and version of the controller', async () => {
    const res = await texts(await newCustomer(), admin).expect(200);
    expect(res.body.templateVersionId).toBe(versionId);
    expect(res.body.textVersion).toBe('einw-v1');
    expect(res.body.texts).toContainEqual({
      purpose: 'PICKERL_REMINDER',
      channel: 'SMS',
      text: WORDING.pickerlSms,
    });
  });

  it('returns no template when none is published for the customer type', async () => {
    const res = await texts(await newCustomer({}, 'COMPANY'), admin).expect(
      200,
    );
    expect(res.body).toEqual({
      templateVersionId: null,
      textVersion: null,
      texts: [],
    });
  });

  it('records several purposes and channels in one call with the template text, version and tenant', async () => {
    const customerId = await newCustomer();
    const res = await grant(customerId, sales).expect(201);
    expect(res.body).toEqual({ revision: 4, recorded: 4 });

    const rows = await ledger(customerId);
    expect(rows).toHaveLength(4);
    for (const row of rows) {
      expect(row).toMatchObject({
        tenant_id: tenantA.tenantId,
        status: 'GRANTED',
        basis: 'CONSENT',
        source: 'PROFILE',
        text_version: 'einw-v1',
        evidence: { template_version_id: versionId },
      });
      expect(row.contact_point_id).not.toBeNull();
    }
    expect(
      rows.find((r) => r.purpose === 'SERVICE_REMINDER' && r.channel === 'SMS')
        ?.text_snapshot,
    ).toBe(WORDING.serviceSms);
  });

  it('writes nothing twice when the same request is repeated', async () => {
    const customerId = await newCustomer();
    await grant(customerId, admin).expect(201);
    const replay = await grant(customerId, admin).expect(201);
    expect(replay.body).toEqual({ revision: 4, recorded: 4 });
    expect(await ledger(customerId)).toHaveLength(4);
  });

  it('writes nothing when one channel has no address', async () => {
    const customerId = await newCustomer({ phone: null });
    const res = await grant(customerId, admin).expect(400);
    expect(res.body.code).toBe('CONSENT_CONTACT_POINT_REQUIRED');
    expect(await ledger(customerId)).toHaveLength(0);
  });

  it('rejects a purpose and channel without template text', async () => {
    const customerId = await newCustomer();
    await grant(customerId, admin, {
      grants: [{ purpose: 'NEWSLETTER', channel: 'EMAIL' }],
    }).expect(400);
    expect(await ledger(customerId)).toHaveLength(0);
  });

  it('rejects a template version that is not the published one', async () => {
    const customerId = await newCustomer();
    await grant(customerId, admin, {
      template_version_id: '00000000-0000-4000-8000-000000000000',
    }).expect(409);
    expect(await ledger(customerId)).toHaveLength(0);
  });

  it('rejects a stale revision', async () => {
    const customerId = await newCustomer();
    await grant(customerId, admin, { expected_revision: 3 }).expect(409);
    expect(await ledger(customerId)).toHaveLength(0);
  });

  it('isolates tenants', async () => {
    const customerId = await newCustomer();
    await texts(customerId, otherAdmin).expect(404);
    await grant(customerId, otherAdmin, {
      controller_legal_entity_id: undefined,
    }).expect(404);
    expect(await ledger(customerId)).toHaveLength(0);
  });

  it('refuses roles without consent access with 403', async () => {
    const customerId = await newCustomer();
    for (const bearer of [tech, accounting]) {
      await texts(customerId, bearer).expect(403);
      await grant(customerId, bearer).expect(403);
    }
    expect(await ledger(customerId)).toHaveLength(0);
  });

  describe('changed contact data (AUT-4700)', () => {
    const newEmail = () => `changed-${Date.now()}-${customerSeq}@example.com`;

    const changeEmail = (customerId: string, email: string) =>
      request(app.getHttpServer())
        .patch(`/api/customers/${customerId}`)
        .set('Authorization', admin)
        .send({ email })
        .expect(200);

    const emailAllowed = async (customerId: string) => {
      const res = await request(app.getHttpServer())
        .get(`/api/customers/${customerId}/communication-preferences`)
        .set('Authorization', sales)
        .expect(200);
      return res.body.preferences.find(
        (row: { channel: string; purpose: string }) =>
          row.channel === 'EMAIL' && row.purpose === 'SERVICE_REMINDER',
      ).allowed as boolean;
    };

    const pending = (customerId: string, bearer: string) =>
      request(app.getHttpServer())
        .get(`/api/customers/${customerId}/new-address-consent?field=email`)
        .set('Authorization', bearer);

    const confirm = (customerId: string, bearer: string, address: string) =>
      request(app.getHttpServer())
        .post(`/api/customers/${customerId}/new-address-consent`)
        .set('Authorization', bearer)
        .send({ field: 'email', address });

    /** A customer with e-mail consents for `email`. */
    async function consented(email: string) {
      const customerId = await newCustomer({ email });
      await grant(customerId, sales).expect(201);
      return customerId;
    }

    it('counts a consent only for its address, and again after changing back', async () => {
      const email = newEmail();
      const customerId = await consented(email);
      expect(await emailAllowed(customerId)).toBe(true);

      await changeEmail(customerId, `other-${email}`);
      expect(await emailAllowed(customerId)).toBe(false);

      await changeEmail(customerId, email.toUpperCase());
      expect(await emailAllowed(customerId)).toBe(true);
    });

    it('records the agreement for the new address once', async () => {
      const email = newEmail();
      const customerId = await consented(email);
      await changeEmail(customerId, `other-${email}`);

      const asked = await pending(customerId, sales).expect(200);
      expect(asked.body.pending).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            purpose: 'SERVICE_REMINDER',
            channel: 'EMAIL',
          }),
        ]),
      );
      const saved = await confirm(customerId, sales, `other-${email}`).expect(
        201,
      );
      expect(saved.body).toEqual({ recorded: 2 });
      expect(await emailAllowed(customerId)).toBe(true);

      const again = await confirm(customerId, sales, `other-${email}`).expect(
        201,
      );
      expect(again.body).toEqual({ recorded: 0 });
    });

    it('asks nothing for a customer without consent', async () => {
      const res = await pending(await newCustomer(), sales).expect(200);
      expect(res.body).toEqual({ pending: [] });
    });

    it('refuses an answer for an address that is no longer stored', async () => {
      const customerId = await consented(newEmail());
      await confirm(customerId, sales, 'stale@example.com').expect(409);
    });

    it('refuses other roles with 403 and another tenant with 404', async () => {
      const email = newEmail();
      const customerId = await consented(email);
      for (const bearer of [tech, accounting]) {
        await pending(customerId, bearer).expect(403);
        await confirm(customerId, bearer, email).expect(403);
      }
      await pending(customerId, otherAdmin).expect(404);
      await confirm(customerId, otherAdmin, email).expect(404);
    });
  });
});
