import { Injectable, NotFoundException } from '@nestjs/common';
import { AgentProposalStatus } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { MechanicMediaStorage } from '../mechanic/mechanic-media.storage.js';
import { proposedFindingLineItemSchema } from '../mechanic/mechanic-finding-propose.schema.js';
import { MECHANIC_FINDING_ACTION_TYPE } from '../mechanic/mechanic-finding.constants.js';
import {
  isTextOnlyMechanicFinding,
  readCreatedTaskId,
} from '../mechanic/mechanic-finding-payload.util.js';
import { findSentMechanicFindingMediaIdsForOrder } from '../mechanic/mechanic-latest-finding.js';
import { mechanicFindingMediaPurposeFilter } from './workshop-media-purpose.helpers.js';
import type {
  WorkshopMechanicFindingDto,
  WorkshopMechanicFindingLineItemDto,
  WorkshopMechanicFindingListResponseDto,
} from './dto/workshop-mechanic-finding.dto.js';
import { assertEstimateRole } from './workshop-estimate-scope.js';

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

const ACCEPTED_STATUSES: readonly AgentProposalStatus[] = [
  AgentProposalStatus.APPROVED,
  AgentProposalStatus.EXECUTED,
];

type FindingRow = {
  id: string;
  status: AgentProposalStatus;
  payload_json: unknown;
  preview_json: unknown;
};

function acceptedFindingTaskId(proposal: FindingRow): string | null {
  return ACCEPTED_STATUSES.includes(proposal.status) &&
    isTextOnlyMechanicFinding(
      MECHANIC_FINDING_ACTION_TYPE,
      proposal.payload_json,
    )
    ? readCreatedTaskId(proposal.preview_json)
    : null;
}

function parseProposedLineItems(
  value: unknown,
): WorkshopMechanicFindingLineItemDto[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((entry) => {
    const parsed = proposedFindingLineItemSchema.safeParse(entry);
    return parsed.success
      ? [
          {
            ...parsed.data,
            labor_operation_id: parsed.data.labor_operation_id ?? null,
          },
        ]
      : [];
  });
}

@Injectable()
export class WorkshopMechanicFindingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly mediaStorage: MechanicMediaStorage,
  ) {}

  async listForOrder(
    orderId: string,
  ): Promise<WorkshopMechanicFindingListResponseDto> {
    assertEstimateRole(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();

    const order = await this.prisma.workshopOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      select: { id: true },
    });
    if (!order) {
      throw new NotFoundException('Workshop order not found');
    }

    const proposals = await this.prisma.agentProposal.findMany({
      where: {
        tenant_id: tenantId,
        action_type: MECHANIC_FINDING_ACTION_TYPE,
        payload_json: {
          path: ['workshop_order_id'],
          equals: orderId,
        },
        status: {
          in: [
            AgentProposalStatus.PENDING,
            AgentProposalStatus.APPROVED,
            AgentProposalStatus.EXECUTED,
            // AUT-4737: a finding the customer declined stays on the order.
            AgentProposalStatus.REJECTED,
          ],
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    const mediaIds = new Set<string>();
    const parsed = proposals
      .map((proposal) => {
        const dto = this.parseFindingPayload(proposal);
        if (dto) {
          for (const item of dto.media) {
            mediaIds.add(item.id);
          }
        }
        return dto ? { proposal, dto } : null;
      })
      .filter(
        (
          entry,
        ): entry is {
          proposal: (typeof proposals)[number];
          dto: Omit<
            WorkshopMechanicFindingDto,
            'media' | 'mechanic_name' | 'created_task_id'
          > & {
            mechanic_employee_id: string | null;
            media: Array<{
              id: string;
              mime_type: string;
              caption: string | null;
            }>;
          };
        } => entry !== null,
      );

    // Every task photo of the order, also those no finding carries (AUT-4463).
    const jobMedia = await this.prisma.workshopMedia.findMany({
      where: {
        tenant_id: tenantId,
        workshop_order_id: orderId,
        workshop_task_id: { not: null },
        purpose: mechanicFindingMediaPurposeFilter(),
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        workshop_task_id: true,
        caption: true,
        mime_type: true,
      },
    });
    const sentIds = new Set(
      await findSentMechanicFindingMediaIdsForOrder(
        this.prisma,
        tenantId,
        orderId,
      ),
    );
    for (const row of jobMedia) {
      mediaIds.add(row.id);
    }

    const readUrlByMediaId = await this.loadReadUrls(tenantId, [...mediaIds]);

    const mechanicNames = await this.loadMechanicNames(
      tenantId,
      parsed.map((entry) => entry.dto.mechanic_employee_id),
    );

    const createdTaskIds = await this.loadCreatedTaskIds(
      tenantId,
      orderId,
      proposals,
    );

    const data: WorkshopMechanicFindingDto[] = parsed.map(
      ({ proposal, dto }) => ({
        proposal_id: proposal.id,
        trace_id: proposal.trace_id,
        status: proposal.status,
        workshop_task_id: dto.workshop_task_id,
        finding_text: dto.finding_text,
        mechanic_name:
          mechanicNames.get(dto.mechanic_employee_id ?? '') ?? null,
        summary: dto.summary,
        proposed_line_items: dto.proposed_line_items,
        created_task_id: createdTaskIds.get(proposal.id) ?? null,
        created_at: proposal.createdAt.toISOString(),
        media: dto.media.map((item) => ({
          ...item,
          read_url: readUrlByMediaId.get(item.id) ?? '',
        })),
      }),
    );

    return {
      data,
      job_media: jobMedia.map((row) => ({
        id: row.id,
        workshop_task_id: row.workshop_task_id as string,
        mime_type: row.mime_type,
        caption: row.caption,
        read_url: readUrlByMediaId.get(row.id) ?? '',
        sent_as_finding: sentIds.has(row.id),
      })),
    };
  }

  private parseFindingPayload(proposal: { payload_json: unknown }): {
    workshop_task_id: string;
    finding_text: string;
    mechanic_employee_id: string | null;
    summary: string | null;
    proposed_line_items: WorkshopMechanicFindingLineItemDto[];
    media: Array<{ id: string; mime_type: string; caption: string | null }>;
  } | null {
    const payload = asRecord(proposal.payload_json);
    const finding = asRecord(payload.finding);
    const taskId =
      typeof payload.workshop_task_id === 'string'
        ? payload.workshop_task_id
        : '';
    const text = typeof finding.text === 'string' ? finding.text : '';
    const mediaRaw = Array.isArray(finding.media) ? finding.media : [];
    const media = mediaRaw
      .map((entry) => asRecord(entry))
      .filter((entry) => typeof entry.id === 'string')
      .map((entry) => ({
        id: entry.id as string,
        mime_type:
          typeof entry.mime_type === 'string'
            ? entry.mime_type
            : 'application/octet-stream',
        caption:
          typeof entry.caption === 'string'
            ? entry.caption
            : entry.caption === null
              ? null
              : null,
      }));

    if (!taskId || !text) {
      return null;
    }

    return {
      workshop_task_id: taskId,
      finding_text: text,
      mechanic_employee_id:
        typeof payload.mechanic_employee_id === 'string'
          ? payload.mechanic_employee_id
          : null,
      media,
      summary: typeof finding.summary === 'string' ? finding.summary : null,
      proposed_line_items: parseProposedLineItems(
        finding.proposed_line_items ?? payload.proposed_line_items,
      ),
    };
  }

  /**
   * Created task per finding. Clients can write the preview, so only tasks of this order count; a deleted one drops
   * out too.
   */
  private async loadCreatedTaskIds(
    tenantId: string,
    orderId: string,
    proposals: FindingRow[],
  ): Promise<Map<string, string>> {
    const linked = proposals.flatMap((proposal) => {
      const taskId = acceptedFindingTaskId(proposal);
      return taskId ? [{ proposalId: proposal.id, taskId }] : [];
    });
    if (linked.length === 0) {
      return new Map();
    }
    const rows = await this.prisma.workshopTask.findMany({
      where: {
        tenant_id: tenantId,
        workshop_order_id: orderId,
        id: { in: linked.map((link) => link.taskId) },
      },
      select: { id: true },
    });
    const existing = new Set(rows.map((row) => row.id));
    return new Map(
      linked
        .filter((link) => existing.has(link.taskId))
        .map((link) => [link.proposalId, link.taskId]),
    );
  }

  private async loadMechanicNames(
    tenantId: string,
    ids: Array<string | null>,
  ): Promise<Map<string, string>> {
    const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
    if (wanted.length === 0) {
      return new Map();
    }
    const rows = await this.prisma.employee.findMany({
      where: { tenant_id: tenantId, id: { in: wanted } },
      select: { id: true, name: true },
    });
    return new Map(rows.map((row) => [row.id, row.name]));
  }

  private async loadReadUrls(
    tenantId: string,
    mediaIds: string[],
  ): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    if (mediaIds.length === 0) {
      return result;
    }

    const rows = await this.prisma.workshopMedia.findMany({
      where: { tenant_id: tenantId, id: { in: mediaIds } },
      select: {
        id: true,
        storage_bucket: true,
        storage_key: true,
        mime_type: true,
      },
    });

    await Promise.all(
      rows.map(async (row) => {
        try {
          const url = await this.mediaStorage.generateSignedReadUrl(
            row.storage_bucket,
            row.storage_key,
            row.mime_type,
          );
          result.set(row.id, url);
        } catch {
          result.set(row.id, '');
        }
      }),
    );

    return result;
  }
}
