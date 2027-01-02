import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { CommonModule } from '../common/index.js';
import { CustomerCreateIdempotencyService } from '../customer/customer-create-idempotency.service.js';
import { DocumentBrandingModule } from '../document-branding/document-branding.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { WarrantyApprovalController } from './warranty-approval.controller.js';
import { WarrantyApprovalService } from './warranty-approval.service.js';
import { WarrantyAnswerService } from './warranty-answer.service.js';
import { WarrantyClaimFieldsService } from './warranty-claim-fields.service.js';
import { WarrantyFieldsController } from './warranty-fields.controller.js';
import { WarrantySettingService } from './warranty-setting.service.js';
import { VehicleDocumentStorage } from '../vehicle-document/vehicle-document.storage.js';
import { WarrantyClaimDocumentController } from './warranty-claim-document.controller.js';
import { WarrantyClaimDocumentService } from './warranty-claim-document.service.js';
import { WarrantyClaimController } from './warranty-claim.controller.js';
import { WarrantyClaimOverviewController } from './warranty-claim-overview.controller.js';
import { WarrantyClaimOverviewService } from './warranty-claim-overview.service.js';
import { WarrantyClaimPdfRenderer } from './warranty-claim-pdf.renderer.js';
import { WarrantyClaimPdfService } from './warranty-claim-pdf.service.js';
import { WarrantyClaimService } from './warranty-claim.service.js';
import { WarrantyClaimSiteListService } from './warranty-claim-site-list.service.js';
import { WarrantyClaimStore } from './warranty-claim.store.js';
import { WarrantyClaimDecisionService } from './warranty-claim-decision.service.js';

@Module({
  imports: [PrismaModule, AuditModule, CommonModule, DocumentBrandingModule],
  controllers: [
    WarrantyClaimController,
    WarrantyClaimOverviewController,
    WarrantyClaimDocumentController,
    WarrantyApprovalController,
    WarrantyFieldsController,
  ],
  providers: [
    CustomerCreateIdempotencyService,
    WarrantyApprovalService,
    WarrantyClaimStore,
    WarrantyClaimService,
    WarrantyClaimDecisionService,
    WarrantyClaimDocumentService,
    VehicleDocumentStorage,
    WarrantyClaimSiteListService,
    WarrantyClaimOverviewService,
    WarrantyClaimPdfService,
    WarrantyClaimPdfRenderer,
    WarrantyClaimFieldsService,
    WarrantySettingService,
    WarrantyAnswerService,
  ],
  exports: [WarrantyClaimService, WarrantyClaimSiteListService],
})
export class WarrantyClaimModule {}
