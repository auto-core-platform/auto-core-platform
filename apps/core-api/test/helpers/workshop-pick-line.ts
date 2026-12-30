import { PrismaService } from '../../src/prisma/prisma.service.js';
import { createWorkshopVehicle } from './workshop-invoicing-suite.js';

/** An order in progress with one part line of 2 pieces waiting to be picked. */
export async function createPendingPickLine(
  prisma: PrismaService,
  input: {
    tenantId: string;
    siteId: string;
    customerId: string;
    orderNumber: string;
    sku: string;
    partName: string;
  },
) {
  const { tenantId, siteId, customerId, orderNumber, sku, partName } = input;
  const order = await prisma.workshopOrder.create({
    data: {
      tenant_id: tenantId,
      site_id: siteId,
      order_number: orderNumber,
      status: 'IN_PROGRESS',
      customer_id: customerId,
      vehicle_id: await createWorkshopVehicle(prisma, customerId),
    },
  });
  const task = await prisma.workshopTask.create({
    data: { tenant_id: tenantId, workshop_order_id: order.id, title: 'Brakes' },
  });
  const item = await prisma.catalogItem.create({
    data: {
      tenant_id: tenantId,
      sku,
      name: partName,
      cost_price: 10,
      retail_price: 20,
    },
  });
  const line = await prisma.workshopTaskLineItem.create({
    data: {
      tenant_id: tenantId,
      workshop_task_id: task.id,
      type: 'PART',
      part_execution_status: 'PENDING_PICK',
      item_no: item.sku,
      description: item.name,
      quantity: 2,
      unit_price: 20,
      catalog_item_id: item.id,
    },
  });
  return { order, item, line };
}
