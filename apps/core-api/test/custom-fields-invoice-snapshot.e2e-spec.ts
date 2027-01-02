import { INestApplication } from '@nestjs/common';
import { CustomFieldEntity, CustomFieldType } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { installTypst } from '../src/pdf-typst/typst-pdf.spec.support.js';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
  type VehicleStockSuite,
} from './helpers/vehicle-stock-suite.js';
import { createWorkshopInvoiceViaApi } from './helpers/workshop-invoice-factory.js';
import { seedInvoiceReadyCustomer } from './invoice-snapshot-v2-test-utils.js';

type Block = {
  source_type: string;
  source_id: string;
  fields: Array<Record<string, unknown>>;
};

describe('Custom fields frozen on issued invoices (e2e, AUT-4285)', () => {
  let suite: VehicleStockSuite;
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let sequence = 0;

  const api = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${suite.authToken}` });
  const unique = () => `${Date.now()}-${++sequence}`;

  beforeAll(async () => {
    installTypst();
    suite = await createVehicleStockSuite();
    ({ app, prisma, tenantId } = suite);
    // Same position for the order and vehicle fields; keys against the order of creation (CF22).
    await define(CustomFieldEntity.VEHICLE, 'aaa_flotte', 1, 'Fleet number');
    await define(CustomFieldEntity.WORKSHOP_ORDER, 'zeta', 1, 'Zeta');
    await define(CustomFieldEntity.WORKSHOP_ORDER, 'mitte', 1);
    await define(CustomFieldEntity.CUSTOMER, 'kundennummer', 7, 'Customer no.');
    await define(CustomFieldEntity.CUSTOMER, 'intern', 0, undefined, false);
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  function define(
    entity: CustomFieldEntity,
    key: string,
    position: number,
    labelEn?: string,
    print = true,
  ) {
    return prisma.customFieldDefinition.create({
      data: {
        tenant_id: tenantId,
        entity,
        key,
        label: `Feld ${key}`,
        label_en: labelEn,
        type: CustomFieldType.TEXT,
        sort_order: position,
        purpose: 'Test',
        print_on_invoice: print,
      },
    });
  }

  async function createCustomer(values: Record<string, string> = {}) {
    const customer = await seedInvoiceReadyCustomer(suite.basePrisma, tenantId);
    await prisma.customer.update({
      where: { id: customer.id },
      data: { custom_fields: values },
    });
    return customer.id;
  }

  async function createVehicle(customerId: string, fleet: string) {
    const created = await api()
      .post('/api/vehicles')
      .set(auth())
      .send({
        customer_id: customerId,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        plate: `W-${unique().slice(-6)}`,
        custom_fields: { aaa_flotte: fleet },
      })
      .expect(201);
    return created.body.id as string;
  }

  /** A workshop draft invoice of a new customer and vehicle, with values on all three records. */
  async function createWorkshopDraft(values: Record<string, string> = {}) {
    const customerId = await createCustomer({
      kundennummer: 'K-1',
      intern: 'nicht drucken',
    });
    const vehicleId = await createVehicle(customerId, 'FL-1');
    const draft = await createWorkshopInvoiceViaApi(app, suite.authToken, {
      customerId,
      vehicleId,
      issue: false,
    });
    const { workshop_order_id } = await prisma.invoice.findFirstOrThrow({
      where: { id: draft.id },
      select: { workshop_order_id: true },
    });
    const orderId = workshop_order_id!;
    await setOrderValues(orderId, { zeta: 'Z-1', mitte: 'M-1', ...values });
    return { invoiceId: draft.id, orderId, customerId, vehicleId };
  }

  const setOrderValues = (orderId: string, values: Record<string, string>) =>
    prisma.workshopOrder.update({
      where: { id: orderId },
      data: { custom_fields: values },
    });

  const issue = (invoiceId: string) =>
    api().patch(`/api/invoices/${invoiceId}/issue`).set(auth()).expect(200);

  async function storedSnapshot(invoiceId: string) {
    const { snapshot } = await prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
      select: { snapshot: true },
    });
    return snapshot as unknown as { custom_field_blocks?: Block[] };
  }

  const blocksOf = async (invoiceId: string) =>
    (await storedSnapshot(invoiceId)).custom_field_blocks ?? [];

  const printed = (blocks: Block[]) =>
    blocks.map((block) => [
      block.source_type,
      block.source_id,
      block.fields.map((field) => field.value),
    ]);

  it('CF22: WHEN order and vehicle fields have the same position THEN order fields come first, then vehicle fields, ties sorted by key', async () => {
    const { invoiceId, orderId, customerId, vehicleId } =
      await createWorkshopDraft();

    await issue(invoiceId);

    expect(await blocksOf(invoiceId)).toEqual([
      {
        source_type: 'CUSTOMER',
        source_id: customerId,
        fields: [
          {
            key: 'kundennummer',
            type: 'TEXT',
            value: 'K-1',
            label: 'Feld kundennummer',
            formatted: 'K-1',
            order: 7,
          },
        ],
      },
      {
        source_type: 'WORKSHOP_ORDER',
        source_id: orderId,
        fields: [
          expect.objectContaining({ key: 'mitte', value: 'M-1', order: 1 }),
          expect.objectContaining({ key: 'zeta', value: 'Z-1', order: 1 }),
        ],
      },
      {
        source_type: 'VEHICLE',
        source_id: vehicleId,
        fields: [expect.objectContaining({ key: 'aaa_flotte', value: 'FL-1' })],
      },
    ]);
    const auditRows = JSON.stringify(
      await prisma.auditLog.findMany({ where: { entity_id: invoiceId } }),
    );
    expect(auditRows).toContain('custom_field_blocks');
    expect(auditRows).not.toMatch(/K-1|M-1|Z-1|FL-1/);
  });

  it('CF22: WHEN a down payment invoice of the order is issued THEN it freezes the same blocks', async () => {
    const { orderId } = await createWorkshopDraft();
    await prisma.invoice.deleteMany({ where: { workshop_order_id: orderId } });

    const asked = await api()
      .post('/api/down-payments')
      .set(auth())
      .send({ workshopOrderId: orderId, amount: 10 })
      .expect(201);

    expect(
      (await blocksOf(asked.body.invoiceId)).map((block) => block.source_type),
    ).toEqual(['CUSTOMER', 'WORKSHOP_ORDER', 'VEHICLE']);
  });

  it('CF26: WHEN a parts sale and a vehicle sale are issued THEN both show customer fields, only the vehicle sale shows vehicle fields', async () => {
    const customerId = await createCustomer({ kundennummer: 'K-26' });
    const partsVehicleId = await createVehicle(customerId, 'FL-PARTS');
    const order = await api()
      .post('/api/sales-orders')
      .set(auth())
      .send({
        customer_id: customerId,
        // A parts sale prints no vehicle fields, even when it names a vehicle.
        vehicle_id: partsVehicleId,
        items: [
          {
            description: 'Bremsbelag',
            quantity: 1,
            unit_price: 100,
            tax_rate: 20,
          },
        ],
      })
      .expect(201);
    await prisma.salesOrder.updateMany({
      where: { id: order.body.id },
      data: { status: 'CONFIRMED' },
    });
    const draft = await api()
      .post(`/api/sales-orders/${order.body.id}/create-invoice`)
      .set(auth())
      .expect(201);
    await api()
      .put(`/api/sales/invoices/${draft.body.id}/finalize`)
      .set(auth())
      .expect(200);

    const { received } = await suite.createAndReceive({
      vin: vin('CF26'),
      sellerType: 'VENDOR',
    });
    await prisma.vehicle.update({
      where: { id: received.vehicle_id },
      data: { custom_fields: { aaa_flotte: 'FL-SOLD' } },
    });
    const sale = await api()
      .post('/api/vehicle-sales')
      .set(auth())
      .send({
        vehicle_id: received.vehicle_id,
        customer_id: customerId,
        sale_price: 12000,
      })
      .expect(201);
    const finalized = await api()
      .post(`/api/vehicle-sales/${sale.body.id}/finalize`)
      .set(auth())
      .expect(201);

    expect(printed(await blocksOf(draft.body.id))).toEqual([
      ['CUSTOMER', customerId, ['K-26']],
    ]);
    expect(printed(await blocksOf(finalized.body.invoice.id))).toEqual([
      ['CUSTOMER', customerId, ['K-26']],
      ['VEHICLE', received.vehicle_id, ['FL-SOLD']],
    ]);
  });

  it('CF35: WHEN a warranty or goodwill invoice is issued for an order with printable fields THEN it shows none of them', async () => {
    const payerId = await createCustomer({ kundennummer: 'K-PAYER' });
    await prisma.financeSettings.update({
      where: { tenant_id: tenantId },
      data: { split_invoicing_enabled: true },
    });
    for (const cost_bearer of ['WARRANTY', 'GOODWILL']) {
      await api()
        .put('/api/finance/cost-bearer-payers')
        .set(auth())
        .send({ cost_bearer, payer_customer_id: payerId })
        .expect(200);
    }
    const customerId = await createCustomer({ kundennummer: 'K-35' });
    const vehicleId = await createVehicle(customerId, 'FL-35');
    const order = await api()
      .post('/api/workshop/orders')
      .set(auth())
      .send({
        customerId,
        vehicleId,
        odometer: 1000,
        fuelLevel: 50,
        custom_fields: { zeta: 'Z-35' },
      })
      .expect(201);
    const tasks = `/api/workshop/orders/${order.body.id}/tasks`;
    for (const costBearer of ['CUSTOMER', 'WARRANTY', 'GOODWILL']) {
      const task = await api()
        .post(tasks)
        .set(auth())
        .send({ title: costBearer })
        .expect(201);
      await api()
        .patch(`${tasks}/${task.body.id}/line-items`)
        .set(auth())
        .send({
          expectedLineItemsVersion: 0,
          items: [
            {
              type: 'LABOR',
              itemNo: costBearer,
              description: costBearer,
              qty: 1,
              unitPrice: 50,
            },
          ],
        })
        .expect(200);
      await api()
        .patch(`${tasks}/${task.body.id}`)
        .set(auth())
        .send({ status: 'DONE', costBearer })
        .expect(200);
    }
    await api()
      .post('/api/invoices/drafts')
      .set(auth())
      .send({ workshopOrderId: order.body.id })
      .expect(201);
    const drafts = await prisma.invoice.findMany({
      where: { workshop_order_id: order.body.id },
      orderBy: { cost_bearer: 'asc' },
    });

    const blocks: Array<[string, number]> = [];
    for (const draft of drafts) {
      await issue(draft.id);
      blocks.push([draft.cost_bearer, (await blocksOf(draft.id)).length]);
    }

    expect(blocks).toEqual([
      ['CUSTOMER', 3],
      ['WARRANTY', 0],
      ['GOODWILL', 0],
    ]);
  });

  it('CF39: WHEN an English invoice contains a field without an English label THEN the German label is printed and frozen, and the invoice is issued', async () => {
    const { invoiceId, customerId } = await createWorkshopDraft();
    await prisma.customer.update({
      where: { id: customerId },
      data: { preferred_language: 'en' },
    });

    await issue(invoiceId);
    await prisma.customFieldDefinition.updateMany({
      where: { tenant_id: tenantId, key: 'mitte' },
      data: { label_en: 'Added later' },
    });

    const labels = (await blocksOf(invoiceId)).flatMap((block) =>
      block.fields.map((field) => field.label),
    );
    expect(labels).toEqual([
      'Customer no.',
      'Feld mitte',
      'Zeta',
      'Fleet number',
    ]);
    await prisma.customFieldDefinition.updateMany({
      where: { tenant_id: tenantId, key: 'mitte' },
      data: { label_en: null },
    });
  });

  it('CF41: WHEN a vehicle gets a new owner and a new value while an order of the old owner is open THEN the invoice of the old order shows no vehicle fields', async () => {
    const changeOwner = async (vehicleId: string, customerId: string) => {
      const vehicle = `/api/vehicles/${vehicleId}`;
      await api()
        .patch(vehicle)
        .set(auth())
        .send({ customer_id: customerId })
        .expect(200);
      await api()
        .patch(vehicle)
        .set(auth())
        .send({ custom_fields: { aaa_flotte: 'FL-NEU' } })
        .expect(200);
    };
    const changed = await createWorkshopDraft();
    const returned = await createWorkshopDraft();

    await changeOwner(changed.vehicleId, await createCustomer());
    await changeOwner(returned.vehicleId, await createCustomer());
    await changeOwner(returned.vehicleId, returned.customerId);

    for (const draft of [changed, returned]) {
      await issue(draft.invoiceId);
      expect(
        (await blocksOf(draft.invoiceId)).map((block) => block.source_type),
      ).toEqual(['CUSTOMER', 'WORKSHOP_ORDER']);
    }
  });
});
