import { AgentProposalStatus } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { MechanicLatestFindingDto } from './dto/mechanic-task-detail.dto.js';
import { isFindingWorkApproved } from './mechanic-finding-customer-approval.js';
import { MECHANIC_FINDING_ACTION_TYPE } from './mechanic-finding.constants.js';
import { readCreatedTaskId } from './mechanic-finding-payload.util.js';

/** Statuses in which the advisor has answered a finding. */
const ANSWERED_STATUSES: readonly AgentProposalStatus[] = [
  AgentProposalStatus.APPROVED,
  AgentProposalStatus.EXECUTED,
  AgentProposalStatus.REJECTED,
];

function readFindingText(payload: unknown): string {
  const finding = (payload as { finding?: { text?: unknown } } | null)?.finding;
  return typeof finding?.text === 'string' ? finding.text.trim() : '';
}

/** Latest finding proposal (any status) the mechanic sent for a task, tenant-scoped. */
export async function findLatestMechanicFinding(
  prisma: PrismaService,
  tenantId: string,
  taskId: string,
  orderId: string,
): Promise<MechanicLatestFindingDto | null> {
  const row = (await prisma.agentProposal.findFirst({
    where: {
      tenant_id: tenantId,
      action_type: MECHANIC_FINDING_ACTION_TYPE,
      payload_json: { path: ['workshop_task_id'], equals: taskId },
    },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      status: true,
      createdAt: true,
      payload_json: true,
      preview_json: true,
      reason: true,
    },
  })) as {
    id: string;
    status: AgentProposalStatus;
    createdAt: Date;
    payload_json: unknown;
    preview_json: unknown;
    reason: string | null;
  } | null;
  if (!row) {
    return null;
  }
  return {
    proposalId: row.id,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    text: readFindingText(row.payload_json),
    // Only the advisor's own words: the reason of a failed execution is a technical message.
    reason:
      row.status === AgentProposalStatus.REJECTED
        ? row.reason?.trim() || null
        : null,
    customerApproved:
      row.status !== AgentProposalStatus.REJECTED &&
      row.status !== AgentProposalStatus.FAILED &&
      (await isFindingWorkApproved(prisma, {
        tenantId,
        taskId,
        orderId,
        findingSentAt: row.createdAt,
        createdTaskId: readCreatedTaskId(row.preview_json),
      })),
  };
}

/** Ids of the tasks whose newest finding the advisor answered, in one read for the whole queue. */
export async function findTasksWithAnsweredFinding(
  prisma: PrismaService,
  tenantId: string,
  taskIds: readonly string[],
): Promise<Set<string>> {
  if (taskIds.length === 0) return new Set();
  const rows = (await prisma.agentProposal.findMany({
    where: {
      tenant_id: tenantId,
      action_type: MECHANIC_FINDING_ACTION_TYPE,
      OR: taskIds.map((taskId) => ({
        payload_json: { path: ['workshop_task_id'], equals: taskId },
      })),
    },
    orderBy: { createdAt: 'desc' },
    select: { status: true, payload_json: true },
  })) as { status: AgentProposalStatus; payload_json: unknown }[];
  const newest = new Map<string, AgentProposalStatus>();
  for (const row of rows) {
    const taskId = (row.payload_json as { workshop_task_id: string })
      .workshop_task_id;
    if (!newest.has(taskId)) newest.set(taskId, row.status);
  }
  return new Set(
    [...newest]
      .filter(([, status]) => ANSWERED_STATUSES.includes(status))
      .map(([taskId]) => taskId),
  );
}

function readFindingMediaIds(payload: unknown): string[] {
  const media = (payload as { finding?: { media?: unknown } } | null)?.finding
    ?.media;
  if (!Array.isArray(media)) {
    return [];
  }
  return media.flatMap((entry) => {
    const id = (entry as { id?: unknown } | null)?.id;
    return typeof id === 'string' && id.length > 0 ? [id] : [];
  });
}

async function findSentMediaIds(
  prisma: PrismaService,
  tenantId: string,
  scopeKey: 'workshop_task_id' | 'workshop_order_id',
  scopeId: string,
): Promise<string[]> {
  const rows = (await prisma.agentProposal.findMany({
    where: {
      tenant_id: tenantId,
      action_type: MECHANIC_FINDING_ACTION_TYPE,
      status: { not: 'REJECTED' },
      payload_json: { path: [scopeKey], equals: scopeId },
    },
    select: { payload_json: true },
  })) as { payload_json: unknown }[];
  return [
    ...new Set(rows.flatMap((row) => readFindingMediaIds(row.payload_json))),
  ];
}

/** Media ids already carried by a finding of this task (rejected ones excluded), tenant-scoped. */
export function findSentMechanicFindingMediaIds(
  prisma: PrismaService,
  tenantId: string,
  taskId: string,
): Promise<string[]> {
  return findSentMediaIds(prisma, tenantId, 'workshop_task_id', taskId);
}

/** The same for all tasks of one order (office view, AUT-4463). */
export function findSentMechanicFindingMediaIdsForOrder(
  prisma: PrismaService,
  tenantId: string,
  orderId: string,
): Promise<string[]> {
  return findSentMediaIds(prisma, tenantId, 'workshop_order_id', orderId);
}
