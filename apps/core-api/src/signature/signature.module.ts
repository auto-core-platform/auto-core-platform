import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { CommonModule } from '../common/common.module.js';
import { DomainEventStoreModule } from '../domain-event-store/domain-event-store.module.js';
import { AutosignModule } from '../integrations/autosign/autosign.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { PushModule } from '../push/push.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { SignatureConnectionCredentials } from './signature-connection-credentials.js';
import { SignatureConnectionHealthService } from './signature-connection-health.service.js';
import { SignatureDispatchTaskGuard } from './signature-dispatch-task.guard.js';
import { SignatureDispatchTaskService } from './signature-dispatch-task.service.js';
import { SignatureDispatchWorkerController } from './signature-dispatch-worker.controller.js';
import { SignatureDispatchService } from './signature-dispatch.service.js';
import { SignatureEvidenceRetentionService } from './signature-evidence-retention.service.js';
import { SignatureEvidenceService } from './signature-evidence.service.js';
import { SignatureFolderRefreshService } from './signature-folder-refresh.service.js';
import { SignatureObservationService } from './signature-observation.service.js';
import { SignatureReconcileService } from './signature-reconcile.service.js';
import { SignatureRefreshService } from './signature-refresh.service.js';
import { SignatureReminderService } from './signature-reminder.service.js';
import { SignatureSigningLinkService } from './signature-signing-link.service.js';
import { SignatureSignedDocumentService } from './signature-signed-document.service.js';
import { SignatureRequestController } from './signature-request.controller.js';
import { SignatureRequestService } from './signature-request.service.js';
import { SignatureSubjectHandlerRegistry } from './signature-subject-handler.js';
import { SignatureSyncService } from './signature-sync.service.js';
import { SignatureTelemetry } from './signature-telemetry.js';
import { SignatureTransitionService } from './signature-transition.service.js';

/**
 * Provider-neutral signature core (ADR-0049 §1): requests, dispatch worker, sync and reconcile crons, connection
 * health, evidence. Routes: the Cloud Tasks worker (worker secret and signed payload) and the session-authenticated
 * single-request refresh.
 */
@Module({
  imports: [
    PrismaModule,
    CommonModule,
    AuditModule,
    DomainEventStoreModule,
    AutosignModule,
    NotificationsModule,
    PushModule,
  ],
  controllers: [SignatureDispatchWorkerController, SignatureRequestController],
  providers: [
    SignatureSubjectHandlerRegistry,
    SignatureConnectionCredentials,
    SignatureTransitionService,
    SignatureEvidenceService,
    SignatureEvidenceRetentionService,
    SignatureObservationService,
    SignatureDispatchTaskService,
    SignatureDispatchTaskGuard,
    SignatureDispatchService,
    SignatureRequestService,
    SignatureSyncService,
    SignatureTelemetry,
    SignatureConnectionHealthService,
    SignatureFolderRefreshService,
    SignatureReconcileService,
    SignatureRefreshService,
    SignatureReminderService,
    SignatureSignedDocumentService,
    SignatureSigningLinkService,
  ],
  exports: [
    SignatureConnectionCredentials,
    SignatureRequestService,
    SignatureSubjectHandlerRegistry,
    SignatureConnectionHealthService,
    SignatureTransitionService,
    SignatureTelemetry,
  ],
})
export class SignatureModule {}
