import { Module, OnModuleInit } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { VehicleCostResponseInterceptor } from './vehicle-cost-response.interceptor.js';
import { ScopeContextModule } from '../auth/scope-context/scope-context.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { InvoicesModule } from '../invoices/invoices.module.js';
import { CreditNotesModule } from '../credit-notes/credit-notes.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { CommonModule } from '../common/index.js';
import { EffectiveCapabilitiesModule } from '../common/country-pack/effective-capabilities.module.js';
import { DocumentBrandingModule } from '../document-branding/document-branding.module.js';
import { Autoscout24DmsModule } from '../vehicle/listing-export/autoscout24-dms.module.js';
import { KaufvertragPdfRenderer } from './kaufvertrag/kaufvertrag-pdf.renderer.js';
import { KaufvertragPdfArchiveService } from './kaufvertrag/kaufvertrag-pdf.archive.service.js';
import { KaufvertragPdfSnapshotService } from './kaufvertrag/kaufvertrag-pdf.snapshot.service.js';
import { VehicleSaleKaufvertragPdfService } from './kaufvertrag/kaufvertrag-pdf.service.js';
import { AnkaufvertragArchiveService } from './ankaufvertrag/ankaufvertrag-archive.service.js';
import { AnkaufvertragController } from './ankaufvertrag/ankaufvertrag.controller.js';
import { AnkaufvertragService } from './ankaufvertrag/ankaufvertrag.service.js';
import { PushModule } from '../push/push.module.js';
import { VehicleArrivalController } from './arrival/vehicle-arrival.controller.js';
import { VehicleArrivalService } from './arrival/vehicle-arrival.service.js';
import { VehicleTransportClaimService } from './arrival/vehicle-transport-claim.service.js';
import { VehicleCostService } from './vehicle-cost.service.js';
import { StockPrepFeeCostController } from './stock-prep-fee-cost.controller.js';
import { StockPrepFeeCostService } from './stock-prep-fee-cost.service.js';
import { VehicleLedgerService } from './vehicle-ledger.service.js';
import { VehicleOrderController } from './orders/vehicle-order.controller.js';
import { VehicleOrderService } from './orders/vehicle-order.service.js';
import { VehicleOrderCustomerService } from './orders/vehicle-order-customer.service.js';
import { VehicleOrderDocumentService } from './orders/vehicle-order-document.service.js';
import { VehiclePurchaseService } from './vehicle-purchase.service.js';
import { VehiclePurchaseReversalService } from './vehicle-purchase-reversal.service.js';
import { VehiclePurchaseTaxService } from './vehicle-purchase-tax.service.js';
import { VehiclePurchaseOpeningService } from './vehicle-purchase-opening.service.js';
import { VehicleSaleTaxService } from './vehicle-sale-tax.service.js';
import { VehicleSaleFinancingService } from './financing/vehicle-sale-financing.service.js';
import { VehicleSaleNovaService } from './lines/vehicle-sale-nova.service.js';
import { NovaCalculationService } from '../vehicle/nova-calculation.service.js';
import { VehicleSaleInternalOrderService } from './lines/vehicle-sale-internal-order.service.js';
import { VehicleSaleAccessoryService } from './lines/vehicle-sale-accessory.service.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { VehicleSaleLineService } from './lines/vehicle-sale-line.service.js';
import { VehiclePurchaseController } from './vehicle-purchase.controller.js';
import { VehicleLoanController } from './loan/vehicle-loan.controller.js';
import { VehicleLoanLetterService } from './loan/vehicle-loan-letter.service.js';
import { VehicleLoanService } from './loan/vehicle-loan.service.js';
import { VehiclePayableContractService } from './payables/vehicle-payable-contract.service.js';
import { VehiclePayableController } from './payables/vehicle-payable.controller.js';
import { VehiclePayableService } from './payables/vehicle-payable.service.js';
import { VehiclePurchaseBillController } from './bills/vehicle-purchase-bill.controller.js';
import { VehiclePurchaseBillService } from './bills/vehicle-purchase-bill.service.js';
import { VehicleNovaStatusController } from './nova-status/vehicle-nova-status.controller.js';
import { VehicleNovaStatusService } from './nova-status/vehicle-nova-status.service.js';
import { VehicleSaleService } from './vehicle-sale.service.js';
import { VehicleCostVisibility } from './vehicle-cost-visibility.js';
import { VehicleSaleController } from './vehicle-sale.controller.js';
import { VehicleSaleTransitionService } from './vehicle-sale-transition.service.js';
import { VehicleSaleFinalizeService } from './vehicle-sale-finalize.service.js';
import { VehicleBillLineService } from './bills/vehicle-bill-line.service.js';
import { VehicleSaleReversalService } from './vehicle-sale-reversal.service.js';
import { VehicleSaleTradeInReturnService } from './vehicle-sale-trade-in-return.service.js';
import { VehicleSaleTradeInService } from './vehicle-sale-trade-in.service.js';
import { TradeInRevaluationApplyService } from './trade-in-revaluation/trade-in-revaluation-apply.service.js';
import { TradeInRevaluationController } from './trade-in-revaluation/trade-in-revaluation.controller.js';
import { TradeInRevaluationService } from './trade-in-revaluation/trade-in-revaluation.service.js';
import { TradeInStatementService } from './trade-in-revaluation/trade-in-statement.service.js';
import { VehicleSaleCancelService } from './vehicle-sale-cancel.service.js';
import { GewaehrleistungDueContactService } from './gewaehrleistung/gewaehrleistung-due-contact.service.js';
import { CustomerConsentModule } from '../customer-consent/customer-consent.module.js';
import { GewaehrleistungDueListReadService } from './gewaehrleistung/gewaehrleistung-due-list.read.js';
import { GewaehrleistungDueCursorListService } from './gewaehrleistung/gewaehrleistung-due-cursor-list.service.js';
import { VehicleStockQueryService } from './vehicle-stock-query.service.js';
import { VehicleStockController } from './vehicle-stock.controller.js';
import { VehicleStockMoveService } from './vehicle-stock-move.service.js';
import { VehicleStockReportsService } from './vehicle-stock-reports.service.js';
import { VehicleMarginVatCorrectionsService } from './vehicle-margin-vat-corrections.service.js';
import { VehicleTestDriveController } from './test-drive/vehicle-test-drive.controller.js';
import { VehicleTestDriveService } from './test-drive/vehicle-test-drive.service.js';
import {
  GcsVehicleMediaStorage,
  VEHICLE_MEDIA_STORAGE,
} from './vehicle-media/vehicle-media.storage.js';
import { VehicleMediaService } from './vehicle-media/vehicle-media.service.js';
import { VehicleMediaController } from './vehicle-media/vehicle-media.controller.js';
import {
  getVehicleMediaPurgeStorage,
  registerVehicleMediaPurgeStorage,
} from './vehicle-media/vehicle-media-purge.registry.js';

@Module({
  imports: [
    ScopeContextModule,
    PrismaModule,
    InvoicesModule,
    AuditModule,
    CommonModule,
    EffectiveCapabilitiesModule,
    DocumentBrandingModule,
    Autoscout24DmsModule,
    CustomerConsentModule,
    PushModule,
    InventoryModule,
    CreditNotesModule,
  ],
  controllers: [
    VehiclePurchaseController,
    VehicleOrderController,
    AnkaufvertragController,
    VehiclePayableController,
    VehicleLoanController,
    VehiclePurchaseBillController,
    VehicleSaleController,
    TradeInRevaluationController,
    VehicleStockController,
    VehicleNovaStatusController,
    VehicleMediaController,
    VehicleArrivalController,
    StockPrepFeeCostController,
    VehicleTestDriveController,
  ],
  providers: [
    VehicleCostVisibility,
    { provide: APP_INTERCEPTOR, useClass: VehicleCostResponseInterceptor },
    VehicleLedgerService,
    VehicleCostService,
    StockPrepFeeCostService,
    VehiclePurchaseService,
    VehicleOrderService,
    VehicleOrderCustomerService,
    VehicleOrderDocumentService,
    VehiclePurchaseReversalService,
    VehiclePurchaseTaxService,
    VehiclePurchaseOpeningService,
    VehiclePayableService,
    VehiclePayableContractService,
    VehicleLoanService,
    VehicleLoanLetterService,
    VehiclePurchaseBillService,
    VehicleBillLineService,
    VehicleNovaStatusService,
    VehicleSaleTaxService,
    VehicleSaleLineService,
    VehicleSaleNovaService,
    NovaCalculationService,
    VehicleSaleFinancingService,
    VehicleSaleInternalOrderService,
    VehicleSaleAccessoryService,
    VehicleSaleService,
    VehicleSaleTransitionService,
    VehicleSaleFinalizeService,
    VehicleSaleTradeInService,
    TradeInRevaluationService,
    TradeInRevaluationApplyService,
    TradeInStatementService,
    VehicleSaleCancelService,
    VehicleSaleReversalService,
    VehicleSaleTradeInReturnService,
    KaufvertragPdfRenderer,
    KaufvertragPdfSnapshotService,
    KaufvertragPdfArchiveService,
    VehicleSaleKaufvertragPdfService,
    AnkaufvertragArchiveService,
    AnkaufvertragService,
    VehicleStockQueryService,
    GewaehrleistungDueCursorListService,
    GewaehrleistungDueListReadService,
    GewaehrleistungDueContactService,
    VehicleStockMoveService,
    VehicleStockReportsService,
    VehicleMarginVatCorrectionsService,
    GcsVehicleMediaStorage,
    { provide: VEHICLE_MEDIA_STORAGE, useExisting: GcsVehicleMediaStorage },
    VehicleMediaService,
    VehicleArrivalService,
    VehicleTransportClaimService,
    VehicleTestDriveService,
  ],
  exports: [
    VehicleBillLineService,
    VehicleCostVisibility,
    VehicleLedgerService,
    VehicleSaleService,
    VehicleStockReportsService,
    VEHICLE_MEDIA_STORAGE,
  ],
})
export class VehicleStockModule implements OnModuleInit {
  constructor(private readonly vehicleMediaStorage: GcsVehicleMediaStorage) {}

  onModuleInit(): void {
    if (!getVehicleMediaPurgeStorage()) {
      registerVehicleMediaPurgeStorage(this.vehicleMediaStorage);
    }
  }
}
