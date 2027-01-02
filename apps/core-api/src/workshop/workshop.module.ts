import { WorkshopEstimatePreviewThrottlerGuard } from './workshop-estimate-preview.throttling.js';
import { WorkshopLaborEntryService } from './workshop-labor-entry.service.js';
import { WorkshopNoticeTaskService } from './workshop-notice-task.service.js';
import './workshop-estimate-send-propose.preview-install.js';
import { Module, forwardRef } from '@nestjs/common';
import { CommonModule } from '../common/index.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { DocumentBrandingModule } from '../document-branding/document-branding.module.js';
import { InvoicesModule } from '../invoices/invoices.module.js';
import { OnlineBookingNotificationService } from '../online-booking/online-booking-notification.service.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { PushModule } from '../push/push.module.js';
import { DomainEventStoreModule } from '../domain-event-store/domain-event-store.module.js';
import { DomainEventConsumerModule } from '../domain-event-consumer/domain-event-consumer.module.js';
import { DomainEventConsumerRecoveryService } from '../domain-event-consumer/domain-event-consumer-recovery.service.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { VehicleStockModule } from '../vehicle-stock/vehicle-stock.module.js';
import { PartsRequisitionModule } from '../parts-requisition/parts-requisition.module.js';
import { OPENHOLIDAYS_FETCH } from './openholidays.client.js';
import { CustomerConsentModule } from '../customer-consent/customer-consent.module.js';
import { FollowUpModule } from '../follow-up/follow-up.module.js';
import { PublicEstimateApprovalController } from './public-estimate-approval/public-estimate-approval.controller.js';
import { PublicEstimateApprovalLookup } from './public-estimate-approval/public-estimate-approval.lookup.js';
import { PublicEstimateApprovalRateLimiter } from './public-estimate-approval/public-estimate-approval.rate-limit.js';
import { PublicEstimateApprovalService } from './public-estimate-approval/public-estimate-approval.service.js';
import { WorkshopPdfRenderer } from './workshop-pdf.renderer.js';
import { WorkshopBoardService } from './workshop-board.service.js';
import { WorkshopBoardReassignService } from './workshop-board-reassign.service.js';
import { WorkshopCalendarImpactService } from './workshop-calendar-impact.service.js';
import { WorkshopHolidayChangeHooks } from './workshop-holiday-change-hooks.js';
import { WorkshopHolidayService } from './workshop-holiday.service.js';
import { WorkshopIntakeService } from './workshop-intake.service.js';
import { WorkshopOrderListService } from './workshop-order-list.service.js';
import { ScopeContextModule } from '../auth/scope-context/scope-context.module.js';
import { WorkshopInvoiceService } from './workshop-invoice.service.js';
import { WorkshopEstimateController } from './workshop-estimate.controller.js';
import { WorkshopEstimatePdfRenderer } from './workshop-estimate-pdf.renderer.js';
import { WorkshopEstimatePdfService } from './workshop-estimate-pdf.service.js';
import { WorkshopEstimateService } from './workshop-estimate.service.js';
import { WorkshopEstimateQuoteService } from './workshop-estimate-quote.service.js';
import { WorkshopEstimateCopyService } from './workshop-estimate-copy.service.js';
import { WorkshopEstimateDiscardService } from './workshop-estimate-discard.service.js';
import { WorkshopEstimateListService } from './workshop-estimate-list.service.js';
import { WorkshopEstimateFollowUpCallService } from './workshop-estimate-follow-up-call.service.js';
import { WorkshopEstimateSiteVersionListService } from './workshop-estimate-site-version-list.service.js';
import { WorkshopMechanicFindingService } from './workshop-mechanic-finding.service.js';
import { WorkshopCheckInController } from './workshop-check-in.controller.js';
import { WorkshopCheckInAddendumController } from './workshop-check-in-addendum.controller.js';
import { WorkshopCheckInAddendumService } from './workshop-check-in-addendum.service.js';
import { WorkshopCheckInProtocolController } from './workshop-check-in-protocol.controller.js';
import { WorkshopCheckInProtocolService } from './workshop-check-in-protocol.service.js';
import { NotificationSenderModule } from '../notifications/notification-sender.module.js';
import { WorkshopCheckInService } from './workshop-check-in.service.js';
import {
  WorkshopRepairOrderController,
  WorkshopRepairOrderTermsController,
} from './workshop-repair-order.controller.js';
import { WorkshopRepairOrderService } from './workshop-repair-order.service.js';
import { WorkshopRepairOrderTermsService } from './workshop-repair-order-terms.service.js';
import { WorkshopCheckInMediaService } from './workshop-check-in-media.service.js';
import { WorkshopCheckInOrphanUploadCleanupService } from './workshop-check-in-orphan-upload-cleanup.service.js';
import { SignatureModule } from '../signature/signature.module.js';
import { WorkshopDeclinedWorkController } from './workshop-declined-work.controller.js';
import { WorkshopDeclinedWorkService } from './workshop-declined-work.service.js';
import { WorkshopEstimatePartialApprovalService } from './workshop-estimate-partial-approval.service.js';
import { WorkshopEstimateSignatureService } from './workshop-estimate-signature.service.js';
import { WorkshopEstimateSignatureOptionsService } from './workshop-estimate-signature-options.service.js';
import { AutosignModule } from '../integrations/autosign/autosign.module.js';
import { EstimateSignatureHandler } from './estimate-signature.handler.js';
import { WorkshopEstimateApprovalService } from './workshop-estimate-approval.service.js';
import { WorkshopEstimateRevocationService } from './workshop-estimate-revocation.service.js';
import { DistanceContractService } from './distance-contract/distance-contract.service.js';
import { PublicWithdrawalService } from './distance-contract/public-withdrawal.service.js';
import {
  CodeWithdrawalTextSource,
  WithdrawalTextSource,
} from './distance-contract/withdrawal-text.source.js';
import { WorkshopEstimateConfirmationService } from './workshop-estimate-confirmation.service.js';
import { WorkshopEstimateDecidedConsumerService } from './workshop-estimate-decided-consumer.service.js';
import { WorkshopEstimateDecidedConsumerWorkerController } from './workshop-estimate-decided-consumer.worker.controller.js';
import { WorkshopEstimateDecisionTriageService } from './workshop-estimate-decision-triage.service.js';
import { WorkshopEstimateOverrunService } from './workshop-estimate-overrun.service.js';
import { WorkshopOverrunNoticeService } from './workshop-overrun-notice.service.js';
import { WorkshopExtraWorkResolutionService } from './workshop-extra-work-resolution.service.js';
import { WorkshopWaitingTasksService } from './workshop-waiting-tasks.service.js';
import { WorkshopWaitingTasksController } from './workshop-waiting-tasks.controller.js';
import { WorkshopAppointmentConfirmationController } from './workshop-appointment-confirmation.controller.js';
import { WorkshopAppointmentConfirmationPreviewService } from './workshop-appointment-confirmation-preview.service.js';
import { WorkshopAppointmentConfirmationService } from './workshop-appointment-confirmation.service.js';
import { WorkshopCarAwayController } from './workshop-car-away.controller.js';
import { WorkshopCarAwayService } from './workshop-car-away.service.js';
import { WorkshopOrderHandoverController } from './workshop-order-handover.controller.js';
import { WorkshopOrderHandoverService } from './workshop-order-handover.service.js';
import { WorkshopOrderDocumentController } from './workshop-order-document.controller.js';
import { WorkshopOrderDocumentService } from './workshop-order-document.service.js';
import { VehicleDocumentService } from '../vehicle-document/vehicle-document.service.js';
import { VehicleDocumentStorage } from '../vehicle-document/vehicle-document.storage.js';
import { WorkshopPayerApprovalController } from './workshop-payer-approval.controller.js';
import { WorkshopPayerApprovalService } from './workshop-payer-approval.service.js';
import { WorkshopOrderReadyEmailController } from './workshop-order-ready-email.controller.js';
import { WorkshopOrderReadyEmailService } from './workshop-order-ready-email.service.js';
import { WorkshopOrderCustomerContactController } from './workshop-order-customer-contact.controller.js';
import { WorkshopOrderCustomerContactService } from './workshop-order-customer-contact.service.js';
import { WorkshopOrderRescheduleNoticeController } from './workshop-order-reschedule-notice.controller.js';
import { WorkshopOrderRescheduleNoticeService } from './workshop-order-reschedule-notice.service.js';
import { AuditModule } from '../audit/audit.module.js';
import { WorkshopPdfService } from './workshop-pdf.service.js';
import { WorkshopPickPartsService } from './workshop-pick-parts.service.js';
import { WorkshopPlannerService } from './workshop-planner.service.js';
import { WorkshopPublicAppointmentSlotService } from './workshop-public-appointment-slot.service.js';
import { WorkshopScheduleService } from './workshop-schedule.service.js';
import { WorkshopSettingsService } from './workshop-settings.service.js';
import { WorkshopSiteCopyService } from './workshop-site-copy.service.js';
import { WorkshopTaskService } from './workshop-task.service.js';
import { WorkshopCatalogLineService } from './workshop-catalog-line.service.js';
import { WorkshopController } from './workshop.controller.js';
import { WorkshopOrderServiceAdvisorController } from './workshop-order-service-advisor.controller.js';
import { WorkshopOrderServiceAdvisorService } from './workshop-order-service-advisor.service.js';
import { WorkshopOrdersController } from './workshop-orders.controller.js';
import { WorkshopCreditLimitController } from './workshop-credit-limit.controller.js';
import { WorkshopCreditLimitService } from './workshop-credit-limit.service.js';
import { WorkshopOrderPdfController } from './workshop-order-pdf.controller.js';
import { WorkshopOrderTasksController } from './workshop-order-tasks.controller.js';
import { WorkshopHolidayController } from './workshop-holidays.controller.js';
import { WorkshopSettingsController } from './workshop-settings.controller.js';
import { WorkshopPlannerController } from './workshop-planner.controller.js';
import { WorkshopPartLineActionsService } from './workshop-part-line-actions.service.js';
import { WorkshopCoreLineService } from './workshop-core-line.service.js';
import { WorkshopPartRequestsService } from './workshop-part-requests.service.js';
import { WorkshopCapacityController } from './workshop-capacity.controller.js';
import { WorkshopCapacityService } from './workshop-capacity.service.js';
import { WorkshopInspectionService } from './workshop-inspection.service.js';
import { WorkshopKpiReportsController } from './workshop-kpi-reports.controller.js';
import { WorkshopKpiReportsService } from './workshop-kpi-reports.service.js';
import { WorkshopKpiPersonReportController } from './workshop-kpi-person-report.controller.js';
import { WorkshopKpiPersonReportService } from './workshop-kpi-person-report.service.js';
import { WorkshopKpiTargetsController } from './workshop-kpi-targets.controller.js';
import { WorkshopKpiTargetsService } from './workshop-kpi-targets.service.js';
import { RegistrationIntakeModule } from '../registration-intake/registration-intake.module.js';
import { LoanerVehiclesModule } from '../loaner-vehicles/loaner-vehicles.module.js';
import { WorkshopBookingPackageService } from './workshop-booking-package.service.js';
import { WorkshopOrderCompletionService } from './workshop-order-completion.service.js';
import { WorkshopEstimateSendProposeService } from './workshop-estimate-send-propose.service.js';
import { WorkshopPositionPlanService } from './workshop-position-plan.service.js';
import { MechanicMediaStorage } from '../mechanic/mechanic-media.storage.js';
import { MechanicMcpModule } from '../mechanic/mechanic-mcp.module.js';
import { McpWorkshopOrderDetailReadService } from '../mcp/mcp-workshop-order-detail.read.service.js';
import { InspectionCatalogModule } from '../inspection-catalog/inspection-catalog.module.js';
import { InspectionMeasurementModule } from '../inspection-measurement/inspection-measurement.module.js';
import { EffectiveCapabilitiesModule } from '../common/country-pack/effective-capabilities.module.js';
import { CustomFieldsModule } from '../custom-fields/custom-fields.module.js';
@Module({
  imports: [
    PrismaModule,
    CustomFieldsModule,
    ScopeContextModule,
    InspectionCatalogModule,
    InspectionMeasurementModule,
    EffectiveCapabilitiesModule,
    LoanerVehiclesModule,
    NotificationsModule,
    PushModule,
    DomainEventStoreModule,
    DomainEventConsumerModule,
    DocumentBrandingModule,
    InvoicesModule,
    InventoryModule,
    CommonModule,
    VehicleStockModule,
    PartsRequisitionModule,
    AuditModule,
    forwardRef(() => RegistrationIntakeModule),
    MechanicMcpModule,
    FollowUpModule,
    CustomerConsentModule,
    SignatureModule,
    AutosignModule,
    NotificationSenderModule,
  ],
  controllers: [
    PublicEstimateApprovalController,
    WorkshopHolidayController,
    WorkshopSettingsController,
    WorkshopPlannerController,
    WorkshopCapacityController,
    WorkshopController,
    WorkshopOrdersController,
    WorkshopCreditLimitController,
    WorkshopOrderServiceAdvisorController,
    WorkshopOrderTasksController,
    WorkshopOrderPdfController,
    WorkshopKpiReportsController,
    WorkshopKpiPersonReportController,
    WorkshopKpiTargetsController,
    WorkshopEstimateController,
    WorkshopDeclinedWorkController,
    WorkshopWaitingTasksController,
    WorkshopOrderReadyEmailController,
    WorkshopOrderCustomerContactController,
    WorkshopOrderHandoverController,
    WorkshopCarAwayController,
    WorkshopPayerApprovalController,
    WorkshopOrderDocumentController,
    WorkshopOrderRescheduleNoticeController,
    WorkshopAppointmentConfirmationController,
    WorkshopCheckInController,
    WorkshopCheckInProtocolController,
    WorkshopCheckInAddendumController,
    WorkshopRepairOrderController,
    WorkshopRepairOrderTermsController,
    WorkshopEstimateDecidedConsumerWorkerController,
  ],
  providers: [
    // AUT-3784: stateless; OnlineBookingModule imports this module, so it cannot be imported back.
    OnlineBookingNotificationService,
    PublicEstimateApprovalService,
    PublicWithdrawalService,
    DistanceContractService,
    { provide: WithdrawalTextSource, useClass: CodeWithdrawalTextSource },
    PublicEstimateApprovalLookup,
    PublicEstimateApprovalRateLimiter,
    WorkshopEstimateService,
    WorkshopEstimatePreviewThrottlerGuard,
    WorkshopEstimateQuoteService,
    WorkshopEstimateCopyService,
    WorkshopEstimateDiscardService,
    WorkshopEstimateListService,
    WorkshopEstimateFollowUpCallService,
    WorkshopEstimateSiteVersionListService,
    WorkshopMechanicFindingService,
    WorkshopCheckInService,
    WorkshopCheckInProtocolService,
    WorkshopCheckInAddendumService,
    WorkshopRepairOrderService,
    WorkshopRepairOrderTermsService,
    WorkshopCheckInMediaService,
    WorkshopCheckInOrphanUploadCleanupService,
    MechanicMediaStorage,
    WorkshopEstimateApprovalService,
    WorkshopEstimatePartialApprovalService,
    WorkshopDeclinedWorkService,
    WorkshopEstimateRevocationService,
    WorkshopEstimateSignatureService,
    WorkshopEstimateSignatureOptionsService,
    EstimateSignatureHandler,
    WorkshopEstimateDecidedConsumerService,
    WorkshopEstimateConfirmationService,
    WorkshopEstimateDecisionTriageService,
    DomainEventConsumerRecoveryService,
    WorkshopEstimateOverrunService,
    WorkshopOverrunNoticeService,
    WorkshopExtraWorkResolutionService,
    WorkshopWaitingTasksService,
    WorkshopNoticeTaskService,
    WorkshopLaborEntryService,
    WorkshopOrderReadyEmailService,
    WorkshopOrderCustomerContactService,
    WorkshopOrderHandoverService,
    WorkshopCarAwayService,
    WorkshopPayerApprovalService,
    VehicleDocumentStorage,
    VehicleDocumentService,
    WorkshopOrderDocumentService,
    WorkshopOrderRescheduleNoticeService,
    WorkshopAppointmentConfirmationService,
    WorkshopAppointmentConfirmationPreviewService,
    WorkshopEstimatePdfService,
    WorkshopEstimatePdfRenderer,
    WorkshopIntakeService,
    WorkshopCreditLimitService,
    WorkshopOrderListService,
    WorkshopOrderServiceAdvisorService,
    WorkshopTaskService,
    WorkshopInspectionService,
    WorkshopCatalogLineService,
    WorkshopPickPartsService,
    WorkshopPartRequestsService,
    WorkshopPartLineActionsService,
    WorkshopCoreLineService,
    WorkshopBoardService,
    WorkshopBoardReassignService,
    WorkshopInvoiceService,
    WorkshopPdfService,
    WorkshopPdfRenderer,
    WorkshopSettingsService,
    WorkshopHolidayService,
    WorkshopHolidayChangeHooks,
    WorkshopSiteCopyService,
    WorkshopCalendarImpactService,
    WorkshopPlannerService,
    WorkshopPublicAppointmentSlotService,
    WorkshopCapacityService,
    WorkshopScheduleService,
    WorkshopKpiReportsService,
    WorkshopKpiPersonReportService,
    WorkshopKpiTargetsService,
    WorkshopBookingPackageService,
    WorkshopOrderCompletionService,
    WorkshopEstimateSendProposeService,
    WorkshopPositionPlanService,
    McpWorkshopOrderDetailReadService,
    { provide: OPENHOLIDAYS_FETCH, useValue: fetch },
  ],
  exports: [
    WorkshopHolidayChangeHooks,
    WorkshopSettingsService,
    WorkshopScheduleService,
    WorkshopIntakeService,
    WorkshopBookingPackageService,
    WorkshopOrderCompletionService,
    WorkshopEstimateSendProposeService,
    WorkshopPositionPlanService,
    WorkshopTaskService,
    WorkshopBoardService,
    WorkshopKpiReportsService,
    WorkshopPlannerService,
    WorkshopPublicAppointmentSlotService,
    WorkshopOrderReadyEmailService,
    WorkshopEstimateDecisionTriageService,
    WorkshopMechanicFindingService,
    MechanicMcpModule,
    McpWorkshopOrderDetailReadService,
    WorkshopEstimateService,
    WorkshopEstimateApprovalService,
    WorkshopEstimatePreviewThrottlerGuard,
    WorkshopEstimateListService,
    WorkshopEstimateSiteVersionListService,
    WorkshopCheckInService,
    WorkshopCheckInMediaService,
    WorkshopInspectionService,
    WorkshopPickPartsService,
  ],
})
export class WorkshopModule {}
