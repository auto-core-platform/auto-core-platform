import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { WorkshopEstimatePdfRenderer } from '../src/workshop/workshop-estimate-pdf.renderer.js';
import { createInMemoryPdfArchive } from './support/in-memory-pdf-archive.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const SEND_FLAG = 'CUSTOMER_ESTIMATE_SEND_ENABLED';
/** Customer pays: labor 100 net plus half of the goodwill line of 100 net, with 20 % VAT. */
const CUSTOMER_GROSS = '180.00';

/**
 * AUT-3872: warranty and goodwill lines are not extra cost. The estimates list, the order card and the stored
 * overrun state price the order with the same customer share as the approved estimate.
 */
describe('Workshop estimate deviation with cost bearers (AUT-3872 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let token: string;
  let otherToken: string;
  let orderId: string;
  let taskId: string;
  let versionId: string;
  let previousSendFlag: string | undefined;
  let previousApprovalBaseUrl: string | undefined;

  const api = () => request(app.getHttpServer());
  const auth = (bearer = token) => ({ Authorization: `Bearer ${bearer}` });
  const lineItemsPath = () =>
    `/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`;

  const list = (query: Record<string, string> = {}, bearer = token) =>
    api()
      .get('/api/workshop/estimates')
      .set(auth(bearer))
      .query(query)
      .expect(200);

  /** The order card: the estimate of the order with its live deviation. */
  async function card() {
    const res = await api()
      .get(`/api/workshop/orders/${orderId}/estimates`)
      .set(auth())
      .expect(200);
    return res.body.data[0];
  }

  const storedOverrun = () =>
    prisma.workshopEstimateOverrun.findFirst({
      where: {
        tenant_id: tenantId,
        workshop_estimate_version_id: versionId,
      },
    });

  beforeAll(async () => {
    previousSendFlag = process.env[SEND_FLAG];
    previousApprovalBaseUrl = process.env.ESTIMATE_APPROVAL_BASE_URL;
    process.env.ESTIMATE_APPROVAL_BASE_URL = 'https://portal.example.at';
    process.env[SEND_FLAG] = 'true';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PdfStorage)
      .useValue(createInMemoryPdfArchive('e2e-estimate-bearer-archive'))
      .overrideProvider(WorkshopEstimatePdfRenderer)
      .useValue({ render: async () => Buffer.from('%PDF-1.4 estimate stub') })
      .compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();

    basePrisma = app.get<PrismaService>(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'aut-3872');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    token = createTestAuthToken(app.get(AuthService), tenant);
    const other = await createTestTenant(basePrisma, 'aut-3872-other');
    otherTenantId = other.tenantId;
    otherToken = createTestAuthToken(app.get(AuthService), other);
    await seedReadySellerAndAccountingProfile(prisma, tenantId);
    await prisma.financeSettings.upsert({
      where: { tenant_id: tenantId },
      update: { split_invoicing_enabled: true },
      create: {
        tenant_id: tenantId,
        fiscal_year_start_month: 1,
        next_invoice_number: 1001,
        invoice_prefix: 'RE-3872-',
        next_sales_order_number: 1001,
        sales_order_prefix: 'SO-3872-',
        next_workshop_order_number: 1,
        workshop_order_prefix: 'WO-3872-',
        split_invoicing_enabled: true,
      },
    });

    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Anna',
        last_name: 'Beispiel',
        email: `aut3872-${randomUUID()}@example.com`,
        type: 'PRIVATE',
        address_street: 'Hauptstraße 2',
        address_zip: '8010',
        address_city: 'Graz',
        address_country: 'AT',
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        vin: `VIN-3872-${randomUUID()}`,
        customer_id: customer.id,
      },
    });
    const order = await api()
      .post('/api/workshop/orders')
      .set(auth())
      .send({
        customerId: customer.id,
        vehicleId: vehicle.id,
        odometer: 120000,
        fuelLevel: 40,
      })
      .expect(201);
    orderId = order.body.id as string;
    const task = await api()
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set(auth())
      .send({ title: 'Service' })
      .expect(201);
    taskId = task.body.id as string;
    const line = (itemNo: string, unitPrice: number) => ({
      type: 'LABOR',
      itemNo,
      description: itemNo,
      qty: 1,
      unitPrice,
    });
    await api()
      .patch(lineItemsPath())
      .set(auth())
      .send({
        expectedLineItemsVersion: 0,
        items: [
          line('CUSTOMER', 100),
          { ...line('WARRANTY', 200), costBearer: 'WARRANTY' },
          {
            ...line('GOODWILL', 100),
            costBearer: 'GOODWILL',
            customerSharePct: 50,
          },
        ],
      })
      .expect(200);

    const created = await api()
      .post(`/api/workshop/orders/${orderId}/estimates`)
      .set(auth())
      .expect(201);
    versionId = created.body.versions[0].id as string;
    await api()
      .post(`/api/workshop/estimates/${versionId}/send`)
      .set(auth())
      .expect(200);
    await api()
      .post(`/api/workshop/estimates/${versionId}/approve-advisor`)
      .set(auth())
      .send({
        decision: 'APPROVED',
        channel: 'PHONE',
        amount_quoted_gross: CUSTOMER_GROSS,
        note: 'Telefonisch bestätigt.',
      })
      .expect(201);
  });

  afterAll(async () => {
    if (previousSendFlag === undefined) delete process.env[SEND_FLAG];
    else process.env[SEND_FLAG] = previousSendFlag;
    if (previousApprovalBaseUrl === undefined) {
      delete process.env.ESTIMATE_APPROVAL_BASE_URL;
    } else {
      process.env.ESTIMATE_APPROVAL_BASE_URL = previousApprovalBaseUrl;
    }
    // The approval leaves consumer deliveries that would block the tenant's domain events.
    await prisma.domainEventConsumerDelivery.deleteMany({
      where: { tenant_id: tenantId },
    });
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await cleanupTestTenantGraph(basePrisma, otherTenantId);
    await teardownTestApp(app, basePrisma);
  });

  it('shows no deviation for the unchanged estimate, with the same current total in list and card', async () => {
    const rows = (await list()).body.data;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      version_id: versionId,
      current_total_gross: CUSTOMER_GROSS,
      deviates: false,
    });
    const estimate = await card();
    expect(estimate).toMatchObject({
      current_total_gross: CUSTOMER_GROSS,
      deviates: false,
    });
    expect(estimate.overrun ?? null).toBeNull();
    expect((await list({ deviating: 'true' })).body.data).toEqual([]);
  });

  it('recalculates a wrongly stored deviation, only within its tenant', async () => {
    await prisma.workshopEstimateOverrun.deleteMany({
      where: { tenant_id: tenantId },
    });
    await prisma.workshopEstimateOverrun.create({
      data: {
        tenant_id: tenantId,
        workshop_estimate_version_id: versionId,
        detected_at: new Date(),
        approved_total_gross: CUSTOMER_GROSS,
        detected_total_gross: '480.00',
        total_over_threshold: true,
        new_work_lines: true,
        is_open: true,
      },
    });

    expect((await list({ deviating: 'true' }, otherToken)).body.data).toEqual(
      [],
    );
    expect(await storedOverrun()).toMatchObject({ is_open: true });

    expect((await list({ deviating: 'true' })).body.data).toEqual([]);
    const row = await storedOverrun();
    expect(row).toMatchObject({
      total_over_threshold: false,
      new_work_lines: false,
      is_open: false,
    });
    expect(row?.detected_total_gross.toFixed(2)).toBe(CUSTOMER_GROSS);
  });

  it('reports the deviation once a line is switched to the customer after the approval', async () => {
    const lines = await prisma.workshopTaskLineItem.findMany({
      where: { tenant_id: tenantId, workshop_task_id: taskId },
    });
    const task = await prisma.workshopTask.findFirstOrThrow({
      where: { id: taskId, tenant_id: tenantId },
    });
    await api()
      .patch(lineItemsPath())
      .set(auth())
      .send({
        expectedLineItemsVersion: task.line_items_version,
        items: lines.map((line) => ({
          id: line.id,
          type: line.type,
          itemNo: line.item_no,
          description: line.description,
          qty: Number(line.quantity),
          unitPrice: Number(line.unit_price),
          costBearer:
            line.item_no === 'WARRANTY' ? 'CUSTOMER' : line.cost_bearer,
          customerSharePct:
            line.customer_share_pct === null
              ? null
              : Number(line.customer_share_pct),
        })),
      })
      .expect(200);

    // The write alone keeps the stored state: 180 plus the 200 net line now paid by the customer.
    const stored = await storedOverrun();
    expect(stored).toMatchObject({ total_over_threshold: true, is_open: true });
    expect(stored?.detected_total_gross.toFixed(2)).toBe('420.00');
    const rows = (await list({ deviating: 'true' })).body.data;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      version_id: versionId,
      current_total_gross: '420.00',
      deviates: true,
    });
    expect(await card()).toMatchObject({
      current_total_gross: '420.00',
      deviates: true,
    });
  });
});
