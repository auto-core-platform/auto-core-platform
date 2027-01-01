import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';
import {
  INestApplication,
  NotFoundException,
} from '@nestjs/common';
import request from 'supertest';
import { Readable } from 'node:stream';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { WorkshopPdfService } from '../src/workshop/workshop-pdf.service.js';
import { signPdfTaskPayload } from '../src/common/index.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  createTestAuthToken,
  createTestTenant,
  cleanupTestTenantGraph,
} from './tenant-test-utils.js';

const WORKER_SECRET = 'workshop-pdf-e2e-worker-secret';
const WORKSHOP_ORDER_ID = '11111111-1111-4111-a111-111111111111';

describe('Workshop PDF endpoints (e2e)', () => {
  let app: INestApplication;
  let authToken: string;
  let prisma: PrismaService;
  let tenantId: string;

  const mockPdfService = {
    requestGeneration: jest.fn(),
    getPdf: jest.fn(),
    generateNow: jest.fn(),
  };

  beforeAll(async () => {
    process.env.CLOUD_TASKS_WORKER_SECRET = WORKER_SECRET;

    app = await createE2eApp((builder) =>
      builder.overrideProvider(WorkshopPdfService).useValue(mockPdfService),
    );
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    const testTenant = await createTestTenant(prisma, 'workshop-pdf');
    tenantId = testTenant.tenantId;
    authToken = createTestAuthToken(app.get(AuthService), testTenant);
  });

  afterEach(async () => {
    if (tenantId) {
      await cleanupTestTenantGraph(prisma, tenantId);
      tenantId = '';
    }
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  it('returns ready JSON when workshop PDF generation finishes inline', async () => {
    mockPdfService.requestGeneration.mockResolvedValue({
      mode: 'generated',
      workshopOrderId: WORKSHOP_ORDER_ID,
    });

    await request(app.getHttpServer())
      .post(`/api/workshop/orders/${WORKSHOP_ORDER_ID}/pdf`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201)
      .expect({
        message: 'PDF is ready',
        enqueued: false,
      });
  });

  it('returns enqueued JSON when workshop PDF generation is queued', async () => {
    mockPdfService.requestGeneration.mockResolvedValue({
      mode: 'enqueued',
      workshopOrderId: WORKSHOP_ORDER_ID,
      taskId: 'task-123',
    });

    await request(app.getHttpServer())
      .post(`/api/workshop/orders/${WORKSHOP_ORDER_ID}/pdf`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201)
      .expect({
        message: 'PDF generation enqueued',
        enqueued: true,
        taskId: 'task-123',
      });
  });

  it('streams workshop PDFs with an application/pdf content type', async () => {
    mockPdfService.getPdf.mockResolvedValue({
      filename: 'job-card-WO-1.pdf',
      contentType: 'application/pdf',
      contentLength: 7,
      stream: Readable.from(Buffer.from('pdfdata')),
    });

    await request(app.getHttpServer())
      .get(`/api/workshop/orders/${WORKSHOP_ORDER_ID}/pdf`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200)
      .expect('Content-Type', /application\/pdf/);
  });

  it('returns 404 when the workshop PDF is not generated yet', async () => {
    mockPdfService.getPdf.mockRejectedValue(
      new NotFoundException('Workshop PDF is not generated yet'),
    );

    await request(app.getHttpServer())
      .get(`/api/workshop/orders/${WORKSHOP_ORDER_ID}/pdf`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(404);
  });

  it('runs the worker when the signed payload tenant matches the header', async () => {
    mockPdfService.generateNow.mockResolvedValue({
      workshopOrderId: WORKSHOP_ORDER_ID,
    });
    const payload = signPdfTaskPayload(
      {
        kind: 'workshop-order',
        resourceId: WORKSHOP_ORDER_ID,
        tenantId,
      },
      WORKER_SECRET,
    );

    await request(app.getHttpServer())
      .post(`/api/workshop/orders/${WORKSHOP_ORDER_ID}/pdf/worker`)
      .set('x-cloud-tasks-secret', WORKER_SECRET)
      .set('x-tenant-id', tenantId)
      .send(payload)
      .expect(204);

    expect(mockPdfService.generateNow).toHaveBeenCalledWith(WORKSHOP_ORDER_ID);
  });

  it('rejects the worker when x-cloud-tasks-secret is invalid', async () => {
    const payload = signPdfTaskPayload(
      {
        kind: 'workshop-order',
        resourceId: WORKSHOP_ORDER_ID,
        tenantId,
      },
      WORKER_SECRET,
    );

    await request(app.getHttpServer())
      .post(`/api/workshop/orders/${WORKSHOP_ORDER_ID}/pdf/worker`)
      .set('x-cloud-tasks-secret', 'wrong-secret')
      .set('x-tenant-id', tenantId)
      .send(payload)
      .expect(401);

    expect(mockPdfService.generateNow).not.toHaveBeenCalled();
  });

  it('rejects the worker when x-tenant-id differs from the signed payload tenant', async () => {
    const payload = signPdfTaskPayload(
      {
        kind: 'workshop-order',
        resourceId: WORKSHOP_ORDER_ID,
        tenantId,
      },
      WORKER_SECRET,
    );

    await request(app.getHttpServer())
      .post(`/api/workshop/orders/${WORKSHOP_ORDER_ID}/pdf/worker`)
      .set('x-cloud-tasks-secret', WORKER_SECRET)
      .set('x-tenant-id', '00000000-0000-0000-0000-000000000099')
      .send(payload)
      .expect(403);

    expect(mockPdfService.generateNow).not.toHaveBeenCalled();
  });
});
