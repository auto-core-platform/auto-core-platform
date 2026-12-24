import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { createGlobalValidationPipe } from '../../src/common/index.js';
import { PdfStorage } from '../../src/common/pdf/pdf-storage.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import { WorkshopEstimatePdfRenderer } from '../../src/workshop/workshop-estimate-pdf.renderer.js';
import { createInMemoryPdfArchive } from './in-memory-pdf-archive.js';

export function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}

/**
 * Turns the customer estimate send on; the boot check needs the approval base with it, so call this before the app
 * compiles. Returns the function that puts both back.
 */
export function enableEstimateSend(): () => void {
  const previousSendFlag = process.env.CUSTOMER_ESTIMATE_SEND_ENABLED;
  const previousApprovalBaseUrl = process.env.ESTIMATE_APPROVAL_BASE_URL;
  process.env.ESTIMATE_APPROVAL_BASE_URL = 'https://portal.example.at';
  process.env.CUSTOMER_ESTIMATE_SEND_ENABLED = 'true';
  return () => {
    restoreEnv('CUSTOMER_ESTIMATE_SEND_ENABLED', previousSendFlag);
    restoreEnv('ESTIMATE_APPROVAL_BASE_URL', previousApprovalBaseUrl);
  };
}

/** The app with the estimate render and storage stubbed; a send queues the archive, which stays off Chromium and GCS. */
export async function createEstimateTestApp(
  archiveName: string,
): Promise<INestApplication> {
  const moduleFixture: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(PdfStorage)
    .useValue(createInMemoryPdfArchive(archiveName))
    .overrideProvider(WorkshopEstimatePdfRenderer)
    .useValue({
      render: async () => Buffer.from('%PDF-1.4 workshop estimate stub'),
    })
    .compile();
  const app = moduleFixture.createNestApplication();
  app.setGlobalPrefix('api');
  app.useGlobalPipes(createGlobalValidationPipe());
  await app.init();
  return app;
}

/** A new vehicle of the customer with an order and one task, ready for line items. */
export async function createOrderWithTask(params: {
  app: INestApplication;
  prisma: PrismaService;
  headers: { Authorization: string };
  tenantId: string;
  customerId: string;
}): Promise<{ orderId: string; taskId: string }> {
  const { app, prisma, headers, tenantId, customerId } = params;
  const vehicle = await prisma.vehicle.create({
    data: {
      tenant_id: tenantId,
      make: 'Skoda',
      model: 'Octavia',
      year: 2019,
      vin: `VIN-KV-${randomUUID()}`,
      customer_id: customerId,
    },
  });
  const order = await request(app.getHttpServer())
    .post('/api/workshop/orders')
    .set(headers)
    .send({
      customerId,
      vehicleId: vehicle.id,
      odometer: 90000,
      fuelLevel: 50,
      notes: 'Inspektion',
    })
    .expect(201);
  const orderId = order.body.id as string;
  const task = await request(app.getHttpServer())
    .post(`/api/workshop/orders/${orderId}/tasks`)
    .set(headers)
    .send({ title: 'Inspektion' })
    .expect(201);
  return { orderId, taskId: task.body.id as string };
}
