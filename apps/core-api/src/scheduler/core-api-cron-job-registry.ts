import type { Type } from '@nestjs/common';
import { RegisterRecoveryService } from '../cash-register/payment/register-recovery.service.js';
import { GermanExportJob } from '../cash-register/germany/export/german-export.job.js';
import { RegisterDutiesService } from '../cash-register/austria/register-duties.service.js';
import { Autoscout24DmsDeactivationRetryService } from '../vehicle/listing-export/autoscout24-dms/autoscout24-dms-deactivation-retry.service.js';
import { SignatureEvidenceRetentionService } from '../signature/signature-evidence-retention.service.js';
import { SignatureReconcileService } from '../signature/signature-reconcile.service.js';
import { SignatureSyncService } from '../signature/signature-sync.service.js';
import { CustomerConsentRetentionService } from '../customer-consent/customer-consent-retention.service.js';
import { CustomerNoteRetentionService } from '../customer/notes/customer-note-retention.service.js';
import { DocumentBrandingExtractionRecoveryService } from '../document-branding/document-branding-extraction-recovery.service.js';
import { DocumentBrandingUploadRecoveryRunner } from '../document-branding/document-branding-upload-recovery.runner.js';
import { DomainEventConsumerRecoveryService } from '../domain-event-consumer/domain-event-consumer-recovery.service.js';
import { EInvoicePublicationService } from '../e-invoice/e-invoice-publication.service.js';
import { HrAttendanceSchedulerService } from '../hr/hr-attendance-scheduler.service.js';
import { ImportRecoveryService } from '../import/import-recovery.service.js';
import { ImportRetentionService } from '../import/import-retention.service.js';
import { ImportUploadRetentionService } from '../import/import-upload-retention.service.js';
import { GuardedPriceOpsJobService } from '../inventory/guarded-price/guarded-price-ops-job.service.js';
import { LandingDemoAccessCleanupService } from '../landing-demo-access/landing-demo-access.cleanup.service.js';
import { WebhookDeliveryRunnerService } from '../public-api/webhooks/webhook-delivery-runner.service.js';
import { MechanicSchedulerService } from '../mechanic/mechanic-scheduler.service.js';
import { NotificationOutboxRecoveryService } from '../notifications/notification-outbox-recovery.service.js';
import { NotificationOutboxRetentionService } from '../notifications/notification-outbox-retention.service.js';
import { OnlineBookingRequestExpiryService } from '../online-booking/online-booking-request-expiry.service.js';
import { OnlineBookingRetentionService } from '../online-booking/online-booking-retention.service.js';
import { PushDeviceCleanupService } from '../push/push-device-cleanup.service.js';
import { RegistrationIntakeBytePurgeService } from '../registration-intake/registration-intake-byte-purge.service.js';
import { StockTransferReservationExpiryService } from '../stock-transfer/stock-transfer-reservation-expiry.service.js';
import { RegistrationIntakeExpiryService } from '../registration-intake/registration-intake-expiry.service.js';
import { WorkshopCheckInOrphanUploadCleanupService } from '../workshop/workshop-check-in-orphan-upload-cleanup.service.js';
import { WorkshopCommandSessionRetentionService } from '../workshop-command/workshop-command-session-retention.service.js';
import { CORE_API_CRON_JOB_NAMES } from './core-api-cron-job-names.js';
import type { CoreApiCronJobName } from './core-api-cron-job-name.js';
import type { CoreApiCronJobRunner } from './core-api-cron-job-runner.js';

export const CORE_API_CRON_JOB_RUNNER_TYPES = {
  'autoscout24-dms-deactivation-retry': Autoscout24DmsDeactivationRetryService,
  'autosign-evidence-purge': SignatureEvidenceRetentionService,
  'cash-register-duties': RegisterDutiesService,
  'autosign-signature-reconcile': SignatureReconcileService,
  'autosign-signature-sync': SignatureSyncService,
  'cash-movement-recovery': RegisterRecoveryService,
  'customer-consent-proof-purge': CustomerConsentRetentionService,
  'customer-note-retention-purge': CustomerNoteRetentionService,
  'document-branding-extraction-recovery':
    DocumentBrandingExtractionRecoveryService,
  'document-branding-upload-recovery': DocumentBrandingUploadRecoveryRunner,
  'domain-event-consumer-recovery': DomainEventConsumerRecoveryService,
  'e-invoice-publication': EInvoicePublicationService,
  'german-register-export': GermanExportJob,
  'hr-shift-close': HrAttendanceSchedulerService,
  'import-job-row-purge': ImportRetentionService,
  'import-job-upload-purge': ImportUploadRetentionService,
  'import-job-worker-recovery': ImportRecoveryService,
  'inventory-price-ops-job': GuardedPriceOpsJobService,
  'landing-demo-access-cleanup': LandingDemoAccessCleanupService,
  'mechanic-shift-close': MechanicSchedulerService,
  'notification-outbox-recovery': NotificationOutboxRecoveryService,
  'notification-outbox-body-purge': NotificationOutboxRetentionService,
  'online-booking-request-expiry': OnlineBookingRequestExpiryService,
  'online-booking-request-retention': OnlineBookingRetentionService,
  'push-device-cleanup': PushDeviceCleanupService,
  'registration-intake-byte-purge': RegistrationIntakeBytePurgeService,
  'registration-intake-expiry': RegistrationIntakeExpiryService,
  'stock-transfer-reservation-expiry': StockTransferReservationExpiryService,
  'webhook-delivery-runner': WebhookDeliveryRunnerService,
  'workshop-check-in-orphan-upload-cleanup':
    WorkshopCheckInOrphanUploadCleanupService,
  'workshop-command-session-purge': WorkshopCommandSessionRetentionService,
} satisfies Record<CoreApiCronJobName, Type<CoreApiCronJobRunner>>;

function assertCronJobRegistryExhaustive(): void {
  for (const name of CORE_API_CRON_JOB_NAMES) {
    if (!CORE_API_CRON_JOB_RUNNER_TYPES[name]) {
      throw new Error(`Missing core-api cron runner for "${name}"`);
    }
  }
}

assertCronJobRegistryExhaustive();
