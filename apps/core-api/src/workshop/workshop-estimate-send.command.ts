import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { NotificationCloudTasksService } from '../notifications/notification-cloud-tasks.service.js';
import type { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { WorkshopEstimateVersionDetailDto } from './dto/workshop-estimate-response.dto.js';
import { isCustomerEstimateSendEnabled } from './workshop-estimate.constants.js';
import { parseApprovalBaseUrl } from './workshop-estimate-approval-token.helpers.js';
import { wakeUpAfterCommit } from './workshop-estimate-email-queue.js';
import type { WorkshopEstimatePdfService } from './workshop-estimate-pdf.service.js';
import { queueEstimatePdfAfterSend } from './workshop-estimate-after-send.js';
import { readWorkshopEstimateVersion } from './workshop-estimate-read.js';
import type { EstimateScope } from './workshop-estimate-scope.js';
import {
  assertEstimateRole,
  findActorUserId,
} from './workshop-estimate-scope.js';
import type { EstimateSendOptions } from './workshop-estimate-send.options.js';
import type { WorkshopEstimateSignatureService } from './workshop-estimate-signature.service.js';
import { commitSendVersionInTx } from './workshop-estimate-send.transaction.js';
import { mapEstimateWriteError } from './workshop-estimate-write-errors.js';

export type SendWorkshopEstimateVersionDeps = {
  prisma: PrismaService;
  tenantContext: TenantContextService;
  outbox: NotificationOutboxService;
  wakeUps: NotificationCloudTasksService;
  pdf: WorkshopEstimatePdfService;
  scope: EstimateScope;
  signatures?: WorkshopEstimateSignatureService;
};

/** An unknown version is a 404 before the send flag is looked at, so a disabled send never reads as 503 for it (AUT-2538). */
async function assertEstimateVersionExists(
  deps: SendWorkshopEstimateVersionDeps,
  versionId: string,
): Promise<void> {
  const found = await deps.prisma.workshopEstimateVersion.findFirst({
    where: {
      id: versionId,
      tenant_id: deps.scope.tenantId,
      estimate: { site_id: deps.scope.siteId },
    },
    select: { id: true },
  });
  if (!found) {
    throw new NotFoundException({
      code: 'ESTIMATE_VERSION_NOT_FOUND',
      message: 'Workshop estimate version not found',
    });
  }
}

export async function sendWorkshopEstimateVersion(
  deps: SendWorkshopEstimateVersionDeps,
  versionId: string,
  options: EstimateSendOptions,
): Promise<WorkshopEstimateVersionDetailDto> {
  assertEstimateRole(deps.tenantContext);
  // One approval path per send: the customer never gets a link and a signature request (ADR-0049 §3.2).
  if (options.signature && options.notifyCustomerByEmail) {
    throw new BadRequestException({
      code: 'ESTIMATE_SEND_CHANNEL_CONFLICT',
      message:
        'A signature send cannot also email the approval link. Choose one.',
    });
  }
  await assertEstimateVersionExists(deps, versionId);
  if (options.signature) {
    if (!deps.signatures) {
      throw new ServiceUnavailableException({
        code: 'AUTOSIGN_NOT_CONFIGURED',
        message: 'autosign signatures are not available.',
      });
    }
    await deps.signatures.assertMayRequest();
  }
  if (!isCustomerEstimateSendEnabled()) {
    throw new ServiceUnavailableException({
      code: 'ESTIMATE_SEND_DISABLED',
      message:
        'Sending estimates to customers is disabled until the legal copy is approved.',
    });
  }
  const approvalBaseUrl = options.notifyCustomerByEmail
    ? parseApprovalBaseUrl(process.env.ESTIMATE_APPROVAL_BASE_URL)
    : null;
  if (options.notifyCustomerByEmail && approvalBaseUrl === null) {
    throw new ServiceUnavailableException({
      code: 'ESTIMATE_APPROVAL_LINK_UNAVAILABLE',
      message:
        'The approval link base is not configured, so the estimate cannot be emailed.',
    });
  }

  const sentByUserId = await findActorUserId({
    prisma: deps.prisma,
    tenantContext: deps.tenantContext,
    tenantId: deps.scope.tenantId,
  });
  const committed = await deps.prisma
    .$transaction((tx) =>
      commitSendVersionInTx(tx, {
        scope: deps.scope,
        versionId,
        options,
        approvalBaseUrl,
        sentByUserId,
        outbox: deps.outbox,
        signatures: deps.signatures,
      }),
    )
    .catch(mapEstimateWriteError);

  await queueEstimatePdfAfterSend(deps.pdf, deps.scope, versionId);
  if (committed.outboxId !== null) {
    await wakeUpAfterCommit(
      deps.wakeUps,
      committed.outboxId,
      deps.scope.tenantId,
    );
  }
  if (committed.signatureRequest) {
    await deps.signatures?.enqueueDispatch(committed.signatureRequest);
  }
  return readWorkshopEstimateVersion(deps.prisma, deps.scope, versionId);
}
