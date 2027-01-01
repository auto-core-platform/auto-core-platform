import { HttpException, HttpStatus } from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  TenantMemberRole,
  type Prisma,
} from '@prisma/client';
import type { AuditService } from '../../audit/audit.service.js';
import { loadTenantDefaultLocale } from '../../common/i18n/customer-document-language.js';
import { resolveTaskAssignee } from '../../staff-task/responsible-person.js';
import { fromDayString, siteClock } from '../../staff-task/staff-task.time.js';
import { ESTIMATE_APPROVAL_ERRORS } from './public-estimate-approval.constants.js';

/** Open and answered questions one estimate version can collect. Bounds the tasks a leaked link could create. */
export const ESTIMATE_QUESTIONS_PER_VERSION = 20;

const TASK_PREFIX = {
  de: 'Kundenfrage zu',
  en: 'Customer question on',
};

/**
 * Files a customer question as a task for the service advisor of the order, or for whoever sent the version when the
 * advisor cannot take it today (AUT-3887, AUT-4906): they get the in-app notice of an assignment, and the estimate and
 * order show the question. Without either the task goes to the owners. The version keeps its status.
 */
export async function createEstimateQuestionTask(
  tx: Prisma.TransactionClient,
  audit: AuditService,
  input: { tenantId: string; versionId: string; question: string; now: Date },
): Promise<void> {
  const { tenantId, versionId } = input;
  const version = await tx.workshopEstimateVersion.findFirstOrThrow({
    where: { tenant_id: tenantId, id: versionId },
    select: {
      sent_by_user_id: true,
      estimate: {
        select: {
          estimate_number: true,
          site_id: true,
          site: { select: { timezone: true } },
          workshop_order_id: true,
          workshop_order: {
            select: { customer_id: true, service_advisor_id: true },
          },
        },
      },
    },
  });
  const asked = await tx.staffTask.count({
    where: { tenant_id: tenantId, workshop_estimate_version_id: versionId },
  });
  if (asked >= ESTIMATE_QUESTIONS_PER_VERSION) {
    throw new HttpException(
      ESTIMATE_APPROVAL_ERRORS.questionLimit,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
  const { estimate } = version;
  const assignee = await resolveTaskAssignee(tx, {
    tenantId,
    siteId: estimate.site_id,
    timeZone: estimate.site.timezone,
    employeeId: estimate.workshop_order.service_advisor_id,
    now: input.now,
    fallbackUserId: version.sent_by_user_id,
  });
  const locale = await loadTenantDefaultLocale(tx, tenantId);
  const task = await tx.staffTask.create({
    data: {
      tenant_id: tenantId,
      site_id: estimate.site_id,
      workshop_order_id: estimate.workshop_order_id,
      workshop_estimate_version_id: versionId,
      customer_id: estimate.workshop_order.customer_id,
      text: `${TASK_PREFIX[locale]} ${estimate.estimate_number}: ${input.question}`,
      due_on: fromDayString(siteClock(estimate.site.timezone, input.now).day),
      ...(assignee
        ? {
            assignee_member_id: assignee.memberId,
            unread_member_ids: [assignee.memberId],
          }
        : { assignee_role: TenantMemberRole.OWNER }),
    },
  });
  await audit.recordTenantMutation(
    {
      entityType: 'StaffTask',
      entityId: task.id,
      action: AuditLogAction.CREATE,
      actorType: AuditActorType.SYSTEM,
      source: 'public-estimate-approval',
      after: {
        status: task.status,
        kind: task.kind,
        priority: task.priority,
        due_on: task.due_on.toISOString().slice(0, 10),
      },
    },
    tx,
  );
}
