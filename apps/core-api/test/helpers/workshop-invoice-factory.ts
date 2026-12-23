import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

export type WorkshopInvoice = {
  id: string;
  date: string;
  total_gross: string;
  items: Array<{ id: string }>;
};

/** Creates a workshop order with one done labor task and a draft invoice; issues it unless `issue` is false. */
export async function createWorkshopInvoiceViaApi(
  app: INestApplication,
  authToken: string,
  {
    customerId,
    vehicleId,
    issue = true,
    unitPrice = 50,
  }: {
    customerId: string;
    vehicleId: string;
    issue?: boolean;
    unitPrice?: number;
  },
) {
  const orderRes = await request(app.getHttpServer())
    .post('/api/workshop/orders')
    .set('Authorization', `Bearer ${authToken}`)
    .send({
      customerId,
      vehicleId,
      odometer: 120000,
      fuelLevel: 40,
      notes: 'workshop invoice factory',
    })
    .expect(201);

  const taskRes = await request(app.getHttpServer())
    .post(`/api/workshop/orders/${orderRes.body.id}/tasks`)
    .set('Authorization', `Bearer ${authToken}`)
    .send({ title: 'Brake service' })
    .expect(201);

  await request(app.getHttpServer())
    .patch(
      `/api/workshop/orders/${orderRes.body.id}/tasks/${taskRes.body.id}/line-items`,
    )
    .set('Authorization', `Bearer ${authToken}`)
    .send({
      expectedLineItemsVersion: 0,
      items: [
        {
          type: 'LABOR',
          itemNo: 'LAB-FACTORY',
          description: 'Brake labor',
          qty: 2,
          unitPrice,
        },
      ],
    })
    .expect(200);

  await request(app.getHttpServer())
    .patch(`/api/workshop/orders/${orderRes.body.id}/tasks/${taskRes.body.id}`)
    .set('Authorization', `Bearer ${authToken}`)
    .send({ status: 'DONE' })
    .expect(200);

  const draftRes = await request(app.getHttpServer())
    .post('/api/invoices/drafts')
    .set('Authorization', `Bearer ${authToken}`)
    .send({ workshopOrderId: orderRes.body.id })
    .expect(201);

  if (!issue) return draftRes.body as WorkshopInvoice;

  const finalizedRes = await request(app.getHttpServer())
    .patch(`/api/invoices/${draftRes.body.id}/issue`)
    .set('Authorization', `Bearer ${authToken}`)
    .expect(200);

  return finalizedRes.body as WorkshopInvoice;
}
