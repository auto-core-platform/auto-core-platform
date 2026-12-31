import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  setupAccountingInvoiceSuite,
  type AccountingInvoiceSuite,
} from './helpers/accounting-invoice-suite.js';
import { seedTestEmployee } from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(120000);

/**
 * AUT-3206: the order page accepts a finding with proposed lines by approving it and then saving the lines.
 * The approval pins the task's line version, so the other order closes the finding as FAILED.
 * AUT-4825: a text-only finding creates its own task in the approval instead.
 */
describe('Accepting a mechanic finding (e2e, AUT-3206, AUT-4825)', () => {
  let suite: AccountingInvoiceSuite;
  /** One order for almost all cases: a vehicle holds only one live order. */
  let orderId: string;

  const server = () => request(suite.app.getHttpServer());
  const owner = () => ({ Authorization: `Bearer ${suite.authToken}` });

  beforeAll(async () => {
    suite = await setupAccountingInvoiceSuite('aut3206', 'AT');
    orderId = await createOrder(suite.vehicleId);
  });

  afterAll(async () => {
    await teardownTestApp(suite.app);
  });

  async function createOrder(vehicleId: string): Promise<string> {
    const order = await server()
      .post('/api/workshop/orders')
      .set(owner())
      .send({
        customerId: suite.customerId,
        vehicleId,
        odometer: 1000,
        fuelLevel: 40,
        notes: 'aut3206',
      })
      .expect(201);
    return order.body.id;
  }

  const tasksOf = (id: string) =>
    suite.tenantPrisma.workshopTask.findMany({
      where: { tenant_id: suite.tenant.tenantId, workshop_order_id: id },
      select: { id: true, title: true, mechanic_notes: true },
    });

  const PROPOSED_LINE = {
    type: 'PART',
    item_no: 'TG-1',
    description: 'Traggelenk',
    quantity: 1,
    unit_price_cents: 8900,
  };

  /** A task with a pending finding, pinned to the task's current line version. It proposes one part or only text. */
  async function seedFinding({
    textOnly = false,
    onOrderId = orderId,
  }: { textOnly?: boolean; onOrderId?: string } = {}) {
    const task = await server()
      .post(`/api/workshop/orders/${onOrderId}/tasks`)
      .set(owner())
      .send({ title: 'Fahrwerk prüfen' })
      .expect(201);
    const taskId: string = task.body.id;
    const { line_items_version: version } =
      await suite.tenantPrisma.workshopTask.findFirstOrThrow({
        where: { id: taskId, tenant_id: suite.tenant.tenantId },
      });
    const proposal = await suite.tenantPrisma.agentProposal.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        trace_id: randomUUID(),
        action_type: 'workshop_order.mechanic_finding',
        payload_json: {
          workshop_order_id: onOrderId,
          workshop_task_id: taskId,
          site_id: suite.siteId,
          finding: {
            text: 'Traggelenk links ausgeschlagen',
            media: [],
            line_items_version: version,
            proposed_line_items: textOnly ? [] : [PROPOSED_LINE],
          },
        },
        preview_json: { execution_context: { site_id: suite.siteId } },
        tier: 'PROPOSE',
        status: 'PENDING',
      },
    });

    return {
      proposalId: proposal.id,
      taskId,
      approve: () =>
        server()
          .post(`/api/agent-proposals/${proposal.id}/approve`)
          .set(owner()),
      saveLines: (targetTaskId = taskId, expectedVersion = version) =>
        server()
          .patch(
            `/api/workshop/orders/${onOrderId}/tasks/${targetTaskId}/line-items`,
          )
          .set(owner())
          .send({
            expectedLineItemsVersion: expectedVersion,
            items: [
              {
                type: 'PART',
                itemNo: 'TG-1',
                description: 'Traggelenk',
                qty: 1,
                unitPrice: 89,
              },
            ],
          }),
      lineNumbers: async () =>
        (
          await suite.tenantPrisma.workshopTaskLineItem.findMany({
            where: {
              tenant_id: suite.tenant.tenantId,
              workshop_task_id: taskId,
            },
          })
        ).map((line) => line.item_no),
    };
  }

  const statusOf = async (id: string) =>
    (
      await suite.tenantPrisma.agentProposal.findFirstOrThrow({
        where: { id, tenant_id: suite.tenant.tenantId },
      })
    ).status;

  it('WHEN the finding is approved and then the lines are saved THEN it is EXECUTED and the lines are on the task', async () => {
    const finding = await seedFinding();
    const before = await tasksOf(orderId);

    await finding.approve().expect(200);
    await finding.saveLines().expect(200);

    expect(await tasksOf(orderId)).toHaveLength(before.length);

    expect(await statusOf(finding.proposalId)).toBe('EXECUTED');
    expect(await finding.lineNumbers()).toEqual(['TG-1']);
  });

  it('WHEN the lines are saved first THEN the approval is refused and the finding is FAILED', async () => {
    const finding = await seedFinding();

    await finding.saveLines().expect(200);
    await finding.approve().expect(409);

    expect(await statusOf(finding.proposalId)).toBe('FAILED');
  });

  /** The tasks that appeared on the order since `before`. */
  const newTasks = async (before: { id: string }[], id = orderId) =>
    (await tasksOf(id)).filter(
      (task) => !before.some((known) => known.id === task.id),
    );

  it('WHEN a text-only finding is approved THEN one new task carries its text and takes lines', async () => {
    const finding = await seedFinding({ textOnly: true });
    const before = await tasksOf(orderId);

    const approved = await finding.approve().expect(200);

    const created = await newTasks(before);
    expect(created).toEqual([
      {
        id: approved.body.preview_json.created_task_id,
        title: 'Traggelenk links ausgeschlagen',
        mechanic_notes: null,
      },
    ]);
    expect(approved.body.preview_json.execution_context).toEqual({
      site_id: suite.siteId,
    });
    expect(await statusOf(finding.proposalId)).toBe('EXECUTED');
    const listed = await server()
      .get(`/api/workshop/orders/${orderId}/mechanic-findings`)
      .set(owner())
      .expect(200);
    expect(listed.body.data).toContainEqual(
      expect.objectContaining({
        proposal_id: finding.proposalId,
        created_task_id: created[0].id,
      }),
    );
    await finding.saveLines(created[0].id, 0).expect(200);
  });

  it('WHEN the lines of the source task changed since the text-only finding THEN it is still accepted with one task', async () => {
    const finding = await seedFinding({ textOnly: true });
    await finding.saveLines().expect(200);
    const before = await tasksOf(orderId);

    await finding.approve().expect(200);

    expect(await newTasks(before)).toHaveLength(1);
  });

  it('WHEN two approvals of a text-only finding arrive at once THEN they create one task', async () => {
    const finding = await seedFinding({ textOnly: true });
    const before = await tasksOf(orderId);

    const answers = await Promise.all([finding.approve(), finding.approve()]);

    expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
    const [created, ...others] = await newTasks(before);
    expect(others).toEqual([]);
    expect(
      answers.map((answer) => answer.body.preview_json.created_task_id),
    ).toEqual([created.id, created.id]);
  });

  it('WHEN the source task is done THEN the approval is refused, the finding stays open and no task appears', async () => {
    const finding = await seedFinding({ textOnly: true });
    await suite.tenantPrisma.workshopTask.updateMany({
      where: { id: finding.taskId, tenant_id: suite.tenant.tenantId },
      data: { status: 'DONE' },
    });
    const before = await tasksOf(orderId);

    const refused = await finding.approve().expect(409);

    expect(refused.body.code).toBe('WORKSHOP_FINDING_TASK_CLOSED');
    expect(await statusOf(finding.proposalId)).toBe('PENDING');
    expect(await newTasks(before)).toEqual([]);
  });

  it('WHEN the order was stopped THEN single and batch approval are refused and the order stays stopped', async () => {
    const { tenantId } = suite.tenant;
    const vehicle = await suite.tenantPrisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: suite.customerId,
        make: 'VW',
        model: 'Polo',
        year: 2021,
        vin: `WVWZZZ6RZ7Y${Date.now().toString().slice(-6)}`,
      },
    });
    const stoppedId = await createOrder(vehicle.id);
    const finding = await seedFinding({ textOnly: true, onOrderId: stoppedId });
    const mechanic = await seedTestEmployee(suite.tenantPrisma, {
      tenantId,
      name: 'Mechanic AUT-4825',
      role: 'MECHANIC',
    });
    await suite.tenantPrisma.workshopTask.updateMany({
      where: { id: finding.taskId, tenant_id: tenantId },
      data: { status: 'IN_PROGRESS' },
    });
    await suite.tenantPrisma.workshopOrder.updateMany({
      where: { id: stoppedId, tenant_id: tenantId },
      data: { status: 'IN_PROGRESS' },
    });
    await suite.tenantPrisma.laborEntry.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: finding.taskId,
        employee_id: mechanic.id,
        started_at: new Date(Date.now() - 60 * 60 * 1000),
      },
    });
    await server()
      .post(`/api/workshop/orders/${stoppedId}/abort`)
      .set(owner())
      .send({
        reason: 'Kunde holt das Auto ab',
        charge: 'TIME',
        hourlyRate: 100,
        timeLineLabel: 'Arbeitszeit',
      })
      .expect(200);
    const before = await tasksOf(stoppedId);

    const refused = await finding.approve().expect(409);
    const batch = await server()
      .post('/api/agent-proposals/batch-apply')
      .set(owner())
      .send({ ids: [finding.proposalId] })
      .expect(200);

    expect(refused.body.code).toBe('WORKSHOP_FINDING_ORDER_CLOSED');
    expect(batch.body.results).toEqual([
      expect.objectContaining({
        status: 'failed',
        error_code: 'WORKSHOP_FINDING_ORDER_CLOSED',
      }),
    ]);
    const order = await suite.tenantPrisma.workshopOrder.findFirstOrThrow({
      where: { id: stoppedId, tenant_id: tenantId },
      select: { status: true, aborted_at: true },
    });
    expect(order).toEqual({
      status: 'COMPLETED',
      aborted_at: expect.any(Date),
    });
    expect(await statusOf(finding.proposalId)).toBe('PENDING');
    expect(await newTasks(before, stoppedId)).toEqual([]);
  });
});
