import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  setupAccountingInvoiceSuite,
  type AccountingInvoiceSuite,
} from './helpers/accounting-invoice-suite.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(120000);

/**
 * AUT-3206: the order page accepts a finding with proposed lines by approving it and then saving the lines.
 * The approval pins the task's line version, so the other order closes the finding as FAILED.
 */
describe('Accepting a mechanic finding with proposed lines (e2e, AUT-3206)', () => {
  let suite: AccountingInvoiceSuite;
  /** One order for all cases: a vehicle holds only one live order. */
  let orderId: string;

  const server = () => request(suite.app.getHttpServer());
  const owner = () => ({ Authorization: `Bearer ${suite.authToken}` });

  beforeAll(async () => {
    suite = await setupAccountingInvoiceSuite('aut3206', 'AT');
    const order = await server()
      .post('/api/workshop/orders')
      .set(owner())
      .send({
        customerId: suite.customerId,
        vehicleId: suite.vehicleId,
        odometer: 1000,
        fuelLevel: 40,
        notes: 'aut3206',
      })
      .expect(201);
    orderId = order.body.id;
  });

  afterAll(async () => {
    await teardownTestApp(suite.app);
  });

  /** A task with a pending finding that proposes one part line, pinned to the task's current line version. */
  async function seedFinding() {
    const task = await server()
      .post(`/api/workshop/orders/${orderId}/tasks`)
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
          workshop_order_id: orderId,
          workshop_task_id: taskId,
          site_id: suite.siteId,
          finding: {
            text: 'Traggelenk links ausgeschlagen',
            media: [],
            line_items_version: version,
            proposed_line_items: [
              {
                type: 'PART',
                item_no: 'TG-1',
                description: 'Traggelenk',
                quantity: 1,
                unit_price_cents: 8900,
              },
            ],
          },
        },
        preview_json: { execution_context: { site_id: suite.siteId } },
        tier: 'PROPOSE',
        status: 'PENDING',
      },
    });

    return {
      proposalId: proposal.id,
      approve: () =>
        server()
          .post(`/api/agent-proposals/${proposal.id}/approve`)
          .set(owner()),
      saveLines: () =>
        server()
          .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
          .set(owner())
          .send({
            expectedLineItemsVersion: version,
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

    await finding.approve().expect(200);
    await finding.saveLines().expect(200);

    expect(await statusOf(finding.proposalId)).toBe('EXECUTED');
    expect(await finding.lineNumbers()).toEqual(['TG-1']);
  });

  it('WHEN the lines are saved first THEN the approval is refused and the finding is FAILED', async () => {
    const finding = await seedFinding();

    await finding.saveLines().expect(200);
    await finding.approve().expect(409);

    expect(await statusOf(finding.proposalId)).toBe('FAILED');
  });
});
