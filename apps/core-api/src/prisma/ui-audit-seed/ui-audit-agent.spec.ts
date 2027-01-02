import { describe, expect, it, vi } from 'vitest';
import { AgentPolicyTier } from '@prisma/client';
import { AgentPolicyService } from '../../agent-policy/agent-policy.service.js';
import { AgentProposalService } from '../../agent-proposal/agent-proposal.service.js';
import { seedUiAuditAgent } from './ui-audit-agent.js';
import type { UiAuditSeedContext } from './ui-audit-context.js';
import type { UiAuditMasterData } from './ui-audit-master-data.js';

type SubmitCall = {
  action_type: string;
  payload_json: Record<string, unknown>;
};
type CreateCall = {
  action_type: string;
  tier?: AgentPolicyTier;
  payload_json: Record<string, unknown>;
};

const ORDER_KEYS = [
  'UIA-WO-03',
  'UIA-WO-04',
  'UIA-WO-05',
  'UIA-WO-08',
  'UIA-WO-09',
];

function build(existingProposals: number) {
  const submitted: SubmitCall[] = [];
  const created: CreateCall[] = [];
  const taskIdsByOrder = new Map<string, string[]>();
  const proposals = {
    submitPendingAction: vi.fn((dto: SubmitCall) => {
      submitted.push(dto);
      return Promise.resolve({ id: `p-${submitted.length}` });
    }),
    createProposal: vi.fn((dto: CreateCall) => {
      created.push(dto);
      return Promise.resolve({ id: `c-${created.length}` });
    }),
    approveProposal: vi.fn().mockResolvedValue({}),
    rejectProposal: vi.fn().mockResolvedValue({}),
    listProposals: vi.fn().mockResolvedValue([]),
  };
  const policies = { upsertRule: vi.fn().mockResolvedValue({}) };
  const prisma = {
    agentProposal: {
      count: vi.fn().mockResolvedValue(existingProposals),
      updateMany: vi.fn().mockResolvedValue({}),
    },
    agentPolicyRule: { findFirst: vi.fn().mockResolvedValue(null) },
    salesOrder: { findFirst: vi.fn().mockResolvedValue({ id: 'so-1' }) },
    workshopTask: {
      findFirst: vi.fn(
        (args: { where: { workshop_order_id: string }; skip?: number }) => {
          const ids = ['task-a', 'task-b'].map(
            (id) => `${args.where.workshop_order_id}:${id}`,
          );
          taskIdsByOrder.set(args.where.workshop_order_id, ids);
          const id = ids[args.skip ?? 0];
          return Promise.resolve(id ? { id, line_items_version: 1 } : null);
        },
      ),
    },
  };
  const log = vi.fn();
  const ctx = {
    tenantId: 't1',
    sites: { main: 'site-main', graz: 'site-graz' },
    admin: { firebaseUid: 'u1', email: 'a@b.c', role: 'ADMIN' },
    log,
    prisma,
    app: {
      get: (token: unknown) =>
        token === AgentProposalService
          ? proposals
          : token === AgentPolicyService
            ? policies
            : undefined,
    },
  } as unknown as UiAuditSeedContext;
  const master = {
    customers: { pichler: 'cust-pichler', moser: 'cust-moser' },
  } as unknown as UiAuditMasterData;
  const orderIds = Object.fromEntries(ORDER_KEYS.map((k) => [k, `order:${k}`]));
  return { ctx, master, orderIds, submitted, created, log, proposals };
}

describe('ui-audit-agent seed (AUT-2224)', () => {
  it('seeds an order group: two open lines on one order for different tasks', async () => {
    const h = build(0);
    await seedUiAuditAgent(h.ctx, h.master, h.orderIds);
    const wo03 = h.submitted.filter(
      (call) => call.payload_json.workshop_order_id === 'order:UIA-WO-03',
    );
    const tasks = wo03.map((call) => call.payload_json.workshop_task_id);
    expect(tasks).toEqual(
      expect.arrayContaining([
        'order:UIA-WO-03:task-a',
        'order:UIA-WO-03:task-b',
      ]),
    );
    const plaque = wo03.find(
      (call) =>
        (call.payload_json.line_item as { item_no: string }).item_no === 'PLK',
    );
    expect(plaque?.payload_json.workshop_task_id).toBe(
      'order:UIA-WO-03:task-b',
    );
  });

  it('seeds an open line for the Graz order', async () => {
    const h = build(0);
    await seedUiAuditAgent(h.ctx, h.master, h.orderIds);
    expect(
      h.submitted.some(
        (call) =>
          call.action_type === 'workshop_order.add_line' &&
          call.payload_json.workshop_order_id === 'order:UIA-WO-08',
      ),
    ).toBe(true);
  });

  it('seeds tenant-wide vehicle.create, sales_order.apply_discount and a HUMAN_ONLY refund without a site', async () => {
    const h = build(0);
    await seedUiAuditAgent(h.ctx, h.master, h.orderIds);
    const byAction = Object.fromEntries(
      h.created.map((call) => [call.action_type, call]),
    );
    expect(byAction['vehicle.create'].payload_json).toMatchObject({
      customer_id: 'cust-pichler',
    });
    expect(byAction['sales_order.apply_discount'].payload_json).toMatchObject({
      sales_order_id: 'so-1',
    });
    expect(byAction['vehicle.create'].tier).toBe(AgentPolicyTier.HUMAN_ONLY);
    expect(byAction['sales_order.apply_discount'].tier).toBe(
      AgentPolicyTier.HUMAN_ONLY,
    );
    expect(byAction['payment.refund_customer'].tier).toBe(
      AgentPolicyTier.HUMAN_ONLY,
    );
    expect(
      Object.values(byAction)
        .filter((call) => call.action_type !== 'invoice.finalize')
        .some((call) => 'workshop_order_id' in call.payload_json),
    ).toBe(false);
    expect(h.log).toHaveBeenCalledWith(expect.stringContaining('12 proposals'));
  });

  it('is idempotent: existing proposals skip the whole step', async () => {
    const h = build(3);
    await seedUiAuditAgent(h.ctx, h.master, h.orderIds);
    expect(h.proposals.submitPendingAction).not.toHaveBeenCalled();
    expect(h.proposals.createProposal).not.toHaveBeenCalled();
    expect(h.log).toHaveBeenCalledWith(
      'agent: proposals already present, skipped',
    );
  });
});
