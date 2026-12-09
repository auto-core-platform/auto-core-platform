import type { AgentProposalStatus } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { MechanicLatestFindingDto } from './dto/mechanic-task-detail.dto.js';
import { MECHANIC_FINDING_ACTION_TYPE } from './mechanic-finding.constants.js';

function readFindingText(payload: unknown): string {
  const finding = (payload as { finding?: { text?: unknown } } | null)?.finding;
  return typeof finding?.text === 'string' ? finding.text.trim() : '';
}

/** Latest finding proposal (any status) the mechanic sent for a task, tenant-scoped. */
export async function findLatestMechanicFinding(
  prisma: PrismaService,
  tenantId: string,
  taskId: string,
): Promise<MechanicLatestFindingDto | null> {
  const row = (await prisma.agentProposal.findFirst({
    where: {
      tenant_id: tenantId,
      action_type: MECHANIC_FINDING_ACTION_TYPE,
      payload_json: { path: ['workshop_task_id'], equals: taskId },
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true, status: true, createdAt: true, payload_json: true },
  })) as {
    id: string;
    status: AgentProposalStatus;
    createdAt: Date;
    payload_json: unknown;
  } | null;
  if (!row) {
    return null;
  }
  return {
    proposalId: row.id,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    text: readFindingText(row.payload_json),
  };
}
