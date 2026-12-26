import request from 'supertest';
import { vin, type VehicleStockSuite } from './vehicle-stock-suite.js';

/** A received stock car with a preparation order and one task on it. */
export async function startStockPrepOrder(
  suite: VehicleStockSuite,
  tag: string,
) {
  const post = (url: string, body: object) =>
    request(suite.app.getHttpServer())
      .post(url)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .send(body)
      .expect(201);
  const { received } = await suite.createAndReceive({
    vin: vin(tag),
    sellerType: 'VENDOR',
  });
  const order = await post('/api/workshop/orders', {
    vehicleId: received.vehicle_id,
    purpose: 'STOCK_PREP',
    odometer: 80000,
  });
  const task = await post(`/api/workshop/orders/${order.body.id}/tasks`, {
    title: 'Preparation',
  });
  return {
    vehicleId: received.vehicle_id as string,
    orderId: order.body.id as string,
    taskId: task.body.id as string,
  };
}
