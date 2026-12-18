import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { CommonModule } from '../common/common.module.js';
import { DomainEventStoreModule } from '../domain-event-store/domain-event-store.module.js';
import { AutosignModule } from '../integrations/autosign/autosign.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { SignatureConnectionCredentials } from './signature-connection-credentials.js';
import { SignatureDispatchTaskGuard } from './signature-dispatch-task.guard.js';
import { SignatureDispatchTaskService } from './signature-dispatch-task.service.js';
import { SignatureDispatchWorkerController } from './signature-dispatch-worker.controller.js';
import { SignatureDispatchService } from './signature-dispatch.service.js';
import { SignatureEvidenceService } from './signature-evidence.service.js';
import { SignatureObservationService } from './signature-observation.service.js';
import { SignatureRequestService } from './signature-request.service.js';
import { SignatureSubjectHandlerRegistry } from './signature-subject-handler.js';
import { SignatureSyncService } from './signature-sync.service.js';
import { SignatureTransitionService } from './signature-transition.service.js';

/**
 * Provider-neutral signature core (ADR-0049 §1): requests, dispatch worker, sync cron, evidence. No public
 * endpoint: the only route is the Cloud Tasks worker, guarded by the worker secret and a signed payload.
 */
@Module({
  imports: [
    PrismaModule,
    CommonModule,
    AuditModule,
    DomainEventStoreModule,
    AutosignModule,
  ],
  controllers: [SignatureDispatchWorkerController],
  providers: [
    SignatureSubjectHandlerRegistry,
    SignatureConnectionCredentials,
    SignatureTransitionService,
    SignatureEvidenceService,
    SignatureObservationService,
    SignatureDispatchTaskService,
    SignatureDispatchTaskGuard,
    SignatureDispatchService,
    SignatureRequestService,
    SignatureSyncService,
  ],
  exports: [SignatureRequestService, SignatureSubjectHandlerRegistry],
})
export class SignatureModule {}
