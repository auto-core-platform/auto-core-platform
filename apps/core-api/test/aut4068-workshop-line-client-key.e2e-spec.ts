import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  createWorkshopInvoicingSuite,
  createWorkshopVehicle,
  disposeWorkshopInvoicingSuite,
  type WorkshopInvoicingSuite,
} from './helpers/workshop-invoicing-suite.js';
import { createE2eTenant } from './helpers/e2e-suite.js';
import { cleanupTestTenantGraph } from './tenant-test-utils.js';

jest.setTimeout(120000);

/** AUT-4068: a new line carries a key of the browser, so sending it again never adds a second line. */
describe('Workshop line client keys (e2e, AUT-4068)', () => {
  let suite: WorkshopInvoicingSuite;
  let foreign: Pick<
    WorkshopInvoicingSuite,
    'app' | 'prisma' | 'tenantId' | 'authToken' | 'customerId'
  >;

  beforeAll(async () => {
    suite = await createWorkshopInvoicingSuite();
    // A second suite would truncate the first one's rows, so the foreign tenant is added by hand.
    const other = await createE2eTenant(suite.app, suite.basePrisma);
    const customer = await other.prisma.customer.create({
      data: {
        tenant_id: other.tenantId,
        first_name: 'Foreign',
        last_name: 'Customer',
        type: 'PRIVATE',
        address_street: 'Werkstattstraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      },
    });
    foreign = { ...other, app: suite.app, customerId: customer.id };
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(suite.basePrisma, foreign.tenantId);
    await disposeWorkshopInvoicingSuite(suite);
  });

  const server = () => request(suite.app.getHttpServer());

  async function createTask(at: typeof foreign) {
    const auth = { Authorization: `Bearer ${at.authToken}` };
    const order = await request(at.app.getHttpServer())
      .post('/api/workshop/orders')
      .set(auth)
      .send({
        customerId: at.customerId,
        vehicleId: await createWorkshopVehicle(at.prisma, at.customerId),
        odometer: 1000,
        fuelLevel: 40,
        notes: 'aut4068',
      })
      .expect(201);
    const task = await request(at.app.getHttpServer())
      .post(`/api/workshop/orders/${order.body.id}/tasks`)
      .set(auth)
      .send({ title: 'Bremsen' })
      .expect(201);
    const taskId = task.body.id as string;
    return {
      taskId,
      path: `/api/workshop/orders/${order.body.id}/tasks/${taskId}/line-items`,
      auth,
    };
  }

  async function stockedPart() {
    const { id: siteId } = await suite.prisma.site.findFirstOrThrow({
      where: { tenant_id: suite.tenantId },
    });
    const tag = randomUUID().slice(0, 8);
    const bin = await suite.prisma.storageLocation.create({
      data: {
        tenant_id: suite.tenantId,
        site_id: siteId,
        code: `bin-${tag}`,
        name: 'bin',
        type: 'bin',
      },
    });
    const article = await suite.prisma.catalogItem.create({
      data: {
        tenant_id: suite.tenantId,
        sku: `AUT4068-${tag}`,
        name: `Part ${tag}`,
        cost_price: 10,
        retail_price: 40,
      },
    });
    await suite.prisma.inventoryStock.create({
      data: {
        tenant_id: suite.tenantId,
        catalog_item_id: article.id,
        site_id: siteId,
        location_id: bin.id,
        quantity_on_hand: 10,
      },
    });
    return article;
  }

  async function newPart(qty = 1) {
    const article = await stockedPart();
    return {
      clientKey: randomUUID(),
      type: 'PART',
      itemNo: article.sku,
      description: article.name,
      qty,
      unitPrice: 40,
      catalogItemId: article.id,
    };
  }

  const storedLines = (taskId: string) =>
    suite.prisma.workshopTaskLineItem.findMany({
      where: { tenant_id: suite.tenantId, workshop_task_id: taskId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

  const reservations = (taskId: string) =>
    suite.prisma.partsReservation.findMany({
      where: {
        tenant_id: suite.tenantId,
        workshop_task_line_item: { workshop_task_id: taskId },
      },
    });

  const save = (
    target: { path: string; auth: { Authorization: string } },
    version: number,
    items: object[],
  ) =>
    server()
      .patch(target.path)
      .set(target.auth)
      .send({ expectedLineItemsVersion: version, items });

  it('WHEN three parts are saved one after the other THEN there are three lines and three reservations', async () => {
    const target = await createTask(suite);
    const parts = [await newPart(), await newPart(), await newPart()];
    // The second and third save send the lines the earlier ones created by their key, which is their id.
    const saved = ({ clientKey, ...line }: (typeof parts)[number]) => ({
      ...line,
      id: clientKey,
    });

    await save(target, 0, [parts[0]]).expect(200);
    await save(target, 1, [saved(parts[0]), parts[1]]).expect(200);
    await save(target, 2, [saved(parts[0]), saved(parts[1]), parts[2]]).expect(
      200,
    );

    const lines = await storedLines(target.taskId);
    expect(lines.map((line) => line.id)).toEqual(
      parts.map((part) => part.clientKey),
    );
    const held = await reservations(target.taskId);
    expect(held.map((row) => row.status)).toEqual(['OPEN', 'OPEN', 'OPEN']);
  });

  it('WHEN the same new line is sent again THEN it is updated and no second line or reservation appears', async () => {
    const target = await createTask(suite);
    const part = await newPart();

    await save(target, 0, [part]).expect(200);
    await save(target, 1, [part]).expect(200);
    expect((await reservations(target.taskId)).length).toBe(1);
    await save(target, 2, [{ ...part, qty: 3 }]).expect(200);

    const lines = await storedLines(target.taskId);
    expect(lines.map((line) => [line.id, Number(line.quantity)])).toEqual([
      [part.clientKey, 3],
    ]);
    const held = await reservations(target.taskId);
    expect(held.map((row) => row.status)).not.toContain('CANCELLED');
    expect(held.reduce((sum, row) => sum + Number(row.quantity), 0)).toBe(3);
  });

  it('WHEN one save names a key twice THEN it is refused and nothing is written', async () => {
    const target = await createTask(suite);
    const part = await newPart();

    await save(target, 0, [part, part]).expect(422);

    expect(await storedLines(target.taskId)).toEqual([]);
  });

  it('WHEN another tenant sends the key of a line THEN that line is not touched', async () => {
    const mine = await createTask(suite);
    const part = await newPart();
    await save(mine, 0, [part]).expect(200);
    const other = await createTask(foreign);

    const response = await request(foreign.app.getHttpServer())
      .patch(other.path)
      .set(other.auth)
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            clientKey: part.clientKey,
            type: 'LABOR',
            itemNo: 'LAB',
            description: 'Foreign',
            qty: 9,
            unitPrice: 1,
          },
        ],
      });

    expect(response.status).toBe(422);
    const lines = await storedLines(mine.taskId);
    expect(
      lines.map((line) => [line.description, Number(line.quantity)]),
    ).toEqual([[part.description, 1]]);
  });
});
