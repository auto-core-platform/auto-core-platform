import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { DEFAULT_DOCUMENT_BRAND_THEME } from '../src/document-branding/theme-v1.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createWorkshopInvoicingSuite,
  createWorkshopVehicle,
  disposeWorkshopInvoicingSuite,
} from './helpers/workshop-invoicing-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';

describe('Document branding footer follows the legal entity (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let authToken: string;
  let legalEntityId: string;
  let customerId: string;
  let otherTenant: TestTenantResult;

  beforeAll(async () => {
    ({
      app,
      basePrisma,
      prisma,
      tenantId,
      authToken,
      legalEntityId,
      customerId,
    } = await createWorkshopInvoicingSuite());
    otherTenant = await createTestTenant(basePrisma, 'aut3401-other');
  });

  afterAll(async () => {
    await prisma.payment.deleteMany({ where: { tenant_id: tenantId } });
    await cleanupTestTenantGraph(basePrisma, otherTenant.tenantId).catch(
      () => undefined,
    );
    await disposeWorkshopInvoicingSuite({ app, basePrisma, prisma, tenantId });
  });

  const api = () => request(app.getHttpServer());
  const asAdmin = (test: request.Test) =>
    test.set('Authorization', `Bearer ${authToken}`);
  const brandingUrl = () =>
    `/api/legal-entities/${legalEntityId}/document-branding`;

  async function moveTo(street: string) {
    await asAdmin(api().patch(`/api/legal-entities/${legalEntityId}`))
      .send({ addressStreet: street })
      .expect(200);
  }

  async function confirmFooter(footerText: string) {
    const profile = await asAdmin(api().get(brandingUrl())).expect(200);
    const draft = await asAdmin(api().put(`${brandingUrl()}/draft`))
      .send({
        expectedRevision: profile.body.revision,
        theme: { ...DEFAULT_DOCUMENT_BRAND_THEME, footerText },
      })
      .expect(200);
    await asAdmin(api().post(`${brandingUrl()}/confirm`))
      .set('Idempotency-Key', `aut3401-${draft.body.revision}`)
      .send({ expectedRevision: draft.body.revision })
      .expect(200);
  }

  async function issueInvoice(): Promise<string> {
    const vehicleId = await createWorkshopVehicle(prisma, customerId);
    const order = await asAdmin(api().post('/api/workshop/orders'))
      .send({ customerId, vehicleId, odometer: 1000, fuelLevel: 40 })
      .expect(201);
    const task = await asAdmin(
      api().post(`/api/workshop/orders/${order.body.id}/tasks`),
    )
      .send({ title: 'Service' })
      .expect(201);
    const taskUrl = `/api/workshop/orders/${order.body.id}/tasks/${task.body.id}`;
    await asAdmin(api().patch(`${taskUrl}/line-items`))
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'LABOR',
            itemNo: 'LAB-001',
            description: 'Labor',
            qty: 1,
            unitPrice: 80,
          },
        ],
      })
      .expect(200);
    await asAdmin(api().patch(taskUrl)).send({ status: 'DONE' }).expect(200);
    const draft = await asAdmin(api().post('/api/invoices/drafts'))
      .send({ workshopOrderId: order.body.id })
      .expect(201);
    await asAdmin(api().patch(`/api/invoices/${draft.body.id}/issue`)).expect(
      200,
    );
    return draft.body.id as string;
  }

  async function printedFooter(invoiceId: string): Promise<string> {
    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId, tenant_id: tenantId },
      select: { snapshot: true },
    });
    return (
      invoice.snapshot as { branding: { tokens: { footer_text: string } } }
    ).branding.tokens.footer_text;
  }

  it('freezes resolved placeholders into each issued invoice', async () => {
    await moveTo('Landstraße 12');
    await confirmFooter('{anschrift}');
    const before = await issueInvoice();

    await moveTo('Neue Straße 5');
    const after = await issueInvoice();

    expect(await printedFooter(before)).toContain('Landstraße 12');
    expect(await printedFooter(after)).toContain('Neue Straße 5');
  });

  it('keeps reporting a footer with the old street until it is replaced', async () => {
    await moveTo('Landstraße 12');
    await confirmFooter('Werkstatt · Landstraße 12');
    const before = await issueInvoice();
    await moveTo('Neue Straße 5');

    // A second read, as after a reload or for another admin, answers the same.
    for (let read = 0; read < 2; read += 1) {
      const status = await asAdmin(
        api().get(`${brandingUrl()}/footer-status`),
      ).expect(200);
      expect(status.body).toEqual({ outdated: true });
    }

    const updated = await asAdmin(
      api().post(`${brandingUrl()}/footer-update`),
    ).expect(200);
    expect(updated.body.activeTheme.footerText).toBe(
      'Werkstatt · Neue Straße 5',
    );
    const status = await asAdmin(
      api().get(`${brandingUrl()}/footer-status`),
    ).expect(200);
    expect(status.body).toEqual({ outdated: false });

    expect(await printedFooter(before)).toBe('Werkstatt · Landstraße 12');
    expect(await printedFooter(await issueInvoice())).toBe(
      'Werkstatt · Neue Straße 5',
    );
  });

  it('hides the entity from another tenant and refuses non-admins', async () => {
    const auth = app.get<AuthService>(AuthService);
    const foreign = `Bearer ${createTestAuthToken(auth, otherTenant)}`;
    await api()
      .get(`${brandingUrl()}/footer-status`)
      .set('Authorization', foreign)
      .expect(404);
    await api()
      .post(`${brandingUrl()}/footer-update`)
      .set('Authorization', foreign)
      .expect(404);

    await createTenantAwarePrisma(
      basePrisma,
      otherTenant.tenantId,
    ).tenantMember.updateMany({
      where: { tenant_id: otherTenant.tenantId },
      data: { role: 'TECH' },
    });
    const tech = `Bearer ${createTestAuthToken(auth, otherTenant, { role: 'TECH' })}`;
    await api()
      .get(`${brandingUrl()}/footer-status`)
      .set('Authorization', tech)
      .expect(403);
    await api()
      .post(`${brandingUrl()}/footer-update`)
      .set('Authorization', tech)
      .expect(403);
  });
});
