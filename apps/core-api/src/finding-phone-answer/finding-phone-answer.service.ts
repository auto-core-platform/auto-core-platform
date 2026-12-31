import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  AgentProposalStatus,
  Prisma,
  WorkshopApproverKind,
  WorkshopTaskStatus,
} from '@prisma/client';
import { AgentProposalService } from '../agent-proposal/agent-proposal.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { DryRunService } from '../dry-run/dry-run.service.js';
import { DryRunStorage } from '../dry-run/dry-run.storage.js';
import { MECHANIC_FINDING_ACTION_TYPE } from '../mechanic/mechanic-finding.constants.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { WorkshopEstimateApprovalService } from '../workshop/workshop-estimate-approval.service.js';
import {
  buildWorkshopEstimateLines,
  buildWorkshopEstimateTotals,
  collectEstimateSourceLines,
} from '../workshop/workshop-estimate-lines.helpers.js';
import { findOrderInScope } from '../workshop/workshop-estimate-order-access.js';
import { loadEstimatePricing } from '../workshop/workshop-estimate-pricing.js';
import { resolveEstimateRecipient } from '../workshop/workshop-estimate-recipient.js';
import {
  resolveEstimateScope,
  type EstimateScope,
} from '../workshop/workshop-estimate-scope.js';
import { WorkshopEstimateService } from '../workshop/workshop-estimate.service.js';
import { WorkshopTaskService } from '../workshop/workshop-task.service.js';
import type {
  ApproveFindingByPhoneDto,
  FindingPhoneApprovalResponseDto,
  FindingPhonePreviewDto,
  FindingPhonePreviewResponseDto,
} from './finding-phone-answer.dto.js';

/**
 * AUT-4737: the customer's answer to a mechanic finding on the phone. The preview is the approval path run in a
 * rolled-back transaction, so the dialog shows exactly the total that would be frozen.
 */
@Injectable()
export class FindingPhoneAnswerService {
  private readonly logger = new Logger(FindingPhoneAnswerService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(DryRunService) private readonly dryRun: DryRunService,
    @Inject(AgentProposalService)
    private readonly proposals: AgentProposalService,
    @Inject(WorkshopTaskService) private readonly tasks: WorkshopTaskService,
    @Inject(WorkshopEstimateService)
    private readonly estimates: WorkshopEstimateService,
    @Inject(WorkshopEstimateApprovalService)
    private readonly approvals: WorkshopEstimateApprovalService,
  ) {}

  async preview(
    orderId: string,
    proposalId: string,
    dto: FindingPhonePreviewDto,
  ): Promise<FindingPhonePreviewResponseDto> {
    const scope = await this.scope();
    const { result } = await this.dryRun.executeInRollbackTransaction(() =>
      this.prisma.$transaction(async (tx) => {
        const taskId = await this.openFindingTaskId(
          tx,
          scope,
          orderId,
          proposalId,
        );
        const current = await this.orderTotal(tx, scope, orderId);
        await this.addLines(orderId, taskId, dto);
        const next = await this.orderTotal(tx, scope, orderId);
        return {
          current_total_gross: current,
          new_total_gross: next,
          extra_gross: new Prisma.Decimal(next).minus(current).toFixed(2),
          ...(await this.approver(tx, scope, orderId)),
          task_waiting:
            (await tx.workshopTask.count({
              where: {
                id: taskId,
                tenant_id: scope.tenantId,
                status: WorkshopTaskStatus.WAITING_CUSTOMER,
              },
            })) > 0,
        };
      }),
    );
    return result;
  }

  async approve(
    orderId: string,
    proposalId: string,
    dto: ApproveFindingByPhoneDto,
  ): Promise<FindingPhoneApprovalResponseDto> {
    const scope = await this.scope();
    // Every service below runs on this one transaction, so a refusal saves nothing.
    const approved = await this.prisma.$transaction((tx) =>
      DryRunStorage.run({ isDryRun: false, tx }, async () => {
        const taskId = await this.openFindingTaskId(
          tx,
          scope,
          orderId,
          proposalId,
        );
        // The work and its price are on the finding's own task (AUT-4825).
        await this.proposals.approveProposal(proposalId, {
          createFindingTask: false,
        });
        await this.addLines(orderId, taskId, dto);
        const result = await this.approvals.approveByPhoneInTx(tx, {
          orderId,
          expectedTotalGross: dto.expected_total_gross,
          amountGross: dto.amount_gross,
          customerName: dto.customer_name,
          channel: dto.channel,
          decidedAt: dto.decided_at,
          note: dto.note,
          approvalNumber: dto.approval_number,
        });
        if (dto.resume_task) await this.resumeTask(tx, scope, taskId);
        return result;
      }),
    );
    await this.approvals.afterPhoneApproval(
      scope.tenantId,
      approved.versionId,
      approved.confirmationId,
    );
    await this.requestPdf(approved.versionId);
    return {
      version_id: approved.versionId,
      total_gross: approved.totalGross,
    };
  }

  private scope(): Promise<EstimateScope> {
    return resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
  }

  private async openFindingTaskId(
    tx: Prisma.TransactionClient,
    scope: EstimateScope,
    orderId: string,
    proposalId: string,
  ): Promise<string> {
    const finding = await tx.agentProposal.findFirst({
      where: {
        id: proposalId,
        tenant_id: scope.tenantId,
        action_type: MECHANIC_FINDING_ACTION_TYPE,
        payload_json: { path: ['workshop_order_id'], equals: orderId },
      },
      select: { status: true, payload_json: true },
    });
    const taskId = (finding?.payload_json as { workshop_task_id?: unknown })
      ?.workshop_task_id;
    if (!finding || typeof taskId !== 'string') {
      throw new NotFoundException('Finding not found');
    }
    if (finding.status !== AgentProposalStatus.PENDING) {
      throw new ConflictException({
        code: 'ESTIMATE_DECISION_CONFLICT',
        message: 'This finding was already answered.',
      });
    }
    return taskId;
  }

  private async addLines(
    orderId: string,
    taskId: string,
    dto: FindingPhonePreviewDto,
  ): Promise<void> {
    if (!dto.line_items || dto.line_items_version === undefined) return;
    await this.tasks.replaceTaskLineItems(orderId, taskId, {
      items: dto.line_items,
      expectedLineItemsVersion: dto.line_items_version,
    });
  }

  private async orderTotal(
    tx: Prisma.TransactionClient,
    scope: EstimateScope,
    orderId: string,
  ): Promise<string> {
    const order = await findOrderInScope(tx, scope, orderId);
    const lines = buildWorkshopEstimateLines(
      collectEstimateSourceLines(order.tasks),
      await loadEstimatePricing(tx, scope.tenantId, scope.siteId),
    );
    return new Prisma.Decimal(
      buildWorkshopEstimateTotals(lines).total_gross,
    ).toFixed(2);
  }

  private async approver(
    tx: Prisma.TransactionClient,
    scope: EstimateScope,
    orderId: string,
  ) {
    const order = await findOrderInScope(tx, scope, orderId);
    const person = resolveEstimateRecipient(order);
    const payer = order.approver_kind === WorkshopApproverKind.PAYER;
    const row = await tx.workshopOrder.findFirst({
      where: { id: orderId, tenant_id: scope.tenantId, site_id: scope.siteId },
      select: { callback_phone: true, payer_approval_number: true },
    });
    return {
      approver_name: personLabel(person),
      // The callback number of the order belongs to its customer, not to another approver.
      approver_phone: approverPhone(
        person,
        order.customer?.id,
        row?.callback_phone,
      ),
      approval_number_required: payer,
      approval_number: payer ? (row?.payer_approval_number ?? null) : null,
    };
  }

  private async resumeTask(
    tx: Prisma.TransactionClient,
    scope: EstimateScope,
    taskId: string,
  ): Promise<void> {
    await tx.workshopTask.updateMany({
      where: {
        id: taskId,
        tenant_id: scope.tenantId,
        status: WorkshopTaskStatus.WAITING_CUSTOMER,
      },
      data: { status: WorkshopTaskStatus.PAUSED },
    });
  }

  /** The approval is committed; a PDF that cannot be queued now can be requested from the card. */
  private async requestPdf(versionId: string): Promise<void> {
    try {
      await this.estimates.requestVersionPdf(versionId);
    } catch (error) {
      this.logger.warn(
        `Could not queue the estimate PDF: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }
  }
}

type Approver =
  | {
      id: string;
      company_name: string | null;
      first_name: string | null;
      last_name: string | null;
      phone: string | null;
    }
  | null
  | undefined;

function personLabel(person: Approver): string {
  if (!person) return '';
  if (person.company_name) return person.company_name;
  return [person.first_name, person.last_name].filter(Boolean).join(' ');
}

function approverPhone(
  person: Approver,
  customerId: string | undefined,
  callbackPhone: string | null | undefined,
): string | null {
  if (!person) return null;
  const own = person.id === customerId ? callbackPhone : null;
  return own || person.phone || null;
}
