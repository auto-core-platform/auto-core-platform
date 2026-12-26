import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';

/** What a suite creates in `beforeAll`; read on each call. */
type SuiteContext = {
  app: INestApplication;
  prisma: PrismaService;
  tenantId: string;
  token: string;
  customerId: string;
};

/** The requests every suite on workshop order lines needs. */
export function workshopOrderRequests(context: () => SuiteContext) {
  const api = () => request(context().app.getHttpServer());
  const asAdmin = (req: request.Test) =>
    req.set('Authorization', `Bearer ${context().token}`);

  return {
    api,
    asAdmin,

    /** An order with one task and no lines yet. */
    async orderWithTask() {
      const { prisma, tenantId, customerId } = context();
      const vehicle = await prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          vin: `WVW${randomUUID().replace(/-/g, '').slice(0, 14).toUpperCase()}`,
          make: 'VW',
          model: 'Golf',
          year: 2022,
          customer_id: customerId,
        },
      });
      const order = await asAdmin(api().post('/api/workshop/orders'))
        .send({
          customerId,
          vehicleId: vehicle.id,
          odometer: 1000,
          fuelLevel: 50,
        })
        .expect(201);
      const orderId = order.body.id as string;
      const task = await asAdmin(
        api().post(`/api/workshop/orders/${orderId}/tasks`),
      )
        .send({ title: 'Service' })
        .expect(201);
      return { orderId, taskId: task.body.id as string };
    },

    patchLines: (
      orderId: string,
      taskId: string,
      expectedLineItemsVersion: number,
      items: unknown[],
    ) =>
      asAdmin(
        api().patch(
          `/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`,
        ),
      ).send({ expectedLineItemsVersion, items }),

    storedLines: (taskId: string) =>
      context().prisma.workshopTaskLineItem.findMany({
        where: { workshop_task_id: taskId },
        orderBy: { item_no: 'asc' },
      }),

    /** These suites have no stock: a part counts as issued, so the task can be completed. */
    async completeTask(orderId: string, taskId: string) {
      await context().prisma.workshopTaskLineItem.updateMany({
        where: { workshop_task_id: taskId, type: 'PART' },
        data: { part_execution_status: 'CONSUMED' },
      });
      await asAdmin(
        api().patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`),
      )
        .send({ status: 'DONE', estimateOverrideReason: 'Synthetic approval' })
        .expect(200);
    },

    createDraft: (orderId: string) =>
      asAdmin(api().post('/api/invoices/drafts')).send({
        workshopOrderId: orderId,
      }),
  };
}
