import { AgentPolicyTier } from '@prisma/client';
import { AgentPolicyService } from '../../agent-policy/agent-policy.service.js';
import { AgentProposalService } from '../../agent-proposal/agent-proposal.service.js';
import { runAs, service, type UiAuditSeedContext } from './ui-audit-context.js';
import type { UiAuditMasterData } from './ui-audit-master-data.js';

/**
 * Tenant rules that make both actions land in the supervision queue: `workshop_order.add_line`
 * is AUTO up to 500 EUR on the platform, `customer.update` is PROPOSE but disabled by default.
 */
export const UI_AUDIT_PROPOSE_ACTIONS = [
  'workshop_order.add_line',
  'customer.update',
] as const;

type LineProposal = {
  orderKey: string;
  /** Zero-based task position (by sequence) the line goes to; defaults to the first task. */
  taskIndex?: number;
  item_no: string;
  description: string;
  type: 'PART' | 'LABOR' | 'FEE';
  quantity: number;
  unit_price_cents: number;
};

export async function seedUiAuditAgent(
  ctx: UiAuditSeedContext,
  master: UiAuditMasterData,
  orderIds: Record<string, string>,
): Promise<void> {
  await ensureProposeRules(ctx);
  // "prisma db seed" creates no proposals; any existing one means this step already ran.
  const existing = await ctx.prisma.agentProposal.count({
    where: { tenant_id: ctx.tenantId },
  });
  if (existing > 0) {
    ctx.log('agent: proposals already present, skipped');
    return;
  }
  const proposals = service(ctx, AgentProposalService);
  const submitLine = async (line: LineProposal) => {
    const orderId = orderIds[line.orderKey];
    const task = await ctx.prisma.workshopTask.findFirst({
      where: { tenant_id: ctx.tenantId, workshop_order_id: orderId },
      orderBy: { sequence: 'asc' },
      skip: line.taskIndex ?? 0,
      select: { id: true, line_items_version: true },
    });
    if (!task)
      throw new Error(`Order ${line.orderKey} has no task for a line proposal`);
    return proposals.submitPendingAction({
      action_type: 'workshop_order.add_line',
      payload_json: {
        workshop_order_id: orderId,
        workshop_task_id: task.id,
        expected_line_items_version: task.line_items_version,
        line_item: {
          type: line.type,
          item_no: line.item_no,
          description: line.description,
          quantity: line.quantity,
          unit_price_cents: line.unit_price_cents,
        },
      },
    });
  };
  const submitCustomerUpdate = (customerId: string, phone: string) =>
    proposals.submitPendingAction({
      action_type: 'customer.update',
      payload_json: { customer_id: customerId, phone },
    });

  // Open proposals, created through the real submit path (simulation + trace log).
  await submitLine({
    orderKey: 'UIA-WO-03',
    type: 'PART',
    item_no: 'BS-VA-2',
    description: 'Bremsscheiben vorne (Verschleißgrenze erreicht)',
    quantity: 2,
    unit_price_cents: 8990,
  });
  await submitLine({
    orderKey: 'UIA-WO-04',
    type: 'LABOR',
    item_no: 'AW',
    description: 'Innenraumfilter erneuern',
    quantity: 0.3,
    unit_price_cents: 12800,
  });
  await submitCustomerUpdate(master.customers.pichler, '+43 664 9876543');
  // AUT-2224: second open line on UIA-WO-03 for a different task, so the order group with
  // bulk approval shows. Same-task lines would clash on the task version (AUT-2220).
  await submitLine({
    orderKey: 'UIA-WO-03',
    taskIndex: 1,
    type: 'FEE',
    item_no: 'PLK',
    description: 'Prüfplakette Ersatz',
    quantity: 1,
    unit_price_cents: 450,
  });
  // AUT-2224: open line on the Graz order; the site context decides, so submit it at GRZ.
  await runAs(ctx, ctx.sites.graz, () =>
    submitLine({
      orderKey: 'UIA-WO-08',
      type: 'PART',
      item_no: 'BF-DOT4',
      description: 'Bremsflüssigkeit DOT 4 nachfüllen',
      quantity: 1,
      unit_price_cents: 1490,
    }),
  );

  // Decided proposals: approved (executed), rejected, expired.
  const approved = await submitLine({
    orderKey: 'UIA-WO-09',
    type: 'FEE',
    item_no: 'GEB',
    description: 'Batterieentsorgung',
    quantity: 1,
    unit_price_cents: 590,
  });
  await proposals.approveProposal(approved.id);
  const rejected = await submitCustomerUpdate(
    master.customers.moser,
    '+43 1 2345678',
  );
  await proposals.rejectProposal(rejected.id, {
    reason: 'Telefonnummer vom Kunden nicht bestätigt',
  });
  const expired = await submitLine({
    orderKey: 'UIA-WO-03',
    type: 'PART',
    item_no: 'BFL-DOT4',
    description: 'Bremsflüssigkeit DOT 4, 1 l',
    quantity: 1,
    unit_price_cents: 1890,
  });
  // Proposals expire lazily: the list read marks every proposal past `expires_at` as EXPIRED.
  await ctx.prisma.agentProposal.updateMany({
    where: { id: expired.id, tenant_id: ctx.tenantId },
    data: { expires_at: new Date(Date.now() - 24 * 60 * 60 * 1000) },
  });
  await proposals.listProposals({});

  // HUMAN_ONLY actions cannot be submitted for approval; the supervisor create path records them.
  await proposals.createProposal({
    action_type: 'invoice.finalize',
    tier: AgentPolicyTier.HUMAN_ONLY,
    payload_json: {
      workshop_order_id: orderIds['UIA-WO-05'],
      reason: 'Auftrag abgeschlossen',
    },
    preview_json: {
      summary: 'Rechnung für abgeschlossenen Werkstattauftrag finalisieren',
    },
  });
  await seedTenantWideProposals(ctx, master, proposals);
  ctx.log(
    'agent: 12 proposals (8 open incl. order group, Graz line and tenant-wide vehicle/discount, 2 HUMAN_ONLY open, approved, rejected, expired)',
  );
}

/**
 * AUT-2224: tenant-wide proposals without a site. They have no PROPOSE-tier submit path with an
 * executor here, so the supervisor create path records them (like `invoice.finalize` above).
 */
async function seedTenantWideProposals(
  ctx: UiAuditSeedContext,
  master: UiAuditMasterData,
  proposals: AgentProposalService,
) {
  const salesOrder = await ctx.prisma.salesOrder.findFirst({
    where: { tenant_id: ctx.tenantId },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (!salesOrder)
    throw new Error('agent: no sales order for a discount proposal');
  await proposals.createProposal({
    action_type: 'vehicle.create',
    payload_json: {
      customer_id: master.customers.pichler,
      make: 'Skoda',
      model: 'Kodiaq',
      plate: 'W 24224 A',
      vin: 'TMBJC7NS5N8224224',
    },
    preview_json: { summary: 'Neues Fahrzeug für Kunden anlegen' },
  });
  await proposals.createProposal({
    action_type: 'sales_order.apply_discount',
    payload_json: {
      sales_order_id: salesOrder.id,
      discount_percent: 5,
      reason: 'Treuerabatt für Stammkunden',
    },
    preview_json: { summary: '5 % Rabatt auf Kundenauftrag gewähren' },
  });
  await proposals.createProposal({
    action_type: 'payment.refund_customer',
    tier: AgentPolicyTier.HUMAN_ONLY,
    payload_json: {
      customer_id: master.customers.moser,
      amount_cents: 4500,
      reason: 'Doppelt bezahlte Rechnung',
    },
    preview_json: { summary: 'Zahlung an Kunden zurückerstatten' },
  });
}

async function ensureProposeRules(ctx: UiAuditSeedContext) {
  const policies = service(ctx, AgentPolicyService);
  for (const actionType of UI_AUDIT_PROPOSE_ACTIONS) {
    const rule = await ctx.prisma.agentPolicyRule.findFirst({
      where: { tenant_id: ctx.tenantId, action_type: actionType },
      orderBy: { version: 'desc' },
      select: { tier: true, enabled: true },
    });
    if (rule?.tier === AgentPolicyTier.PROPOSE && rule.enabled) continue;
    await policies.upsertRule(actionType, {
      tier: AgentPolicyTier.PROPOSE,
      enabled: true,
    });
  }
}
