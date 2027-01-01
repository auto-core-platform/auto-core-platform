import { Module } from '@nestjs/common';
import { PurchaseController } from './purchase.controller.js';
import { PurchasePartCostController } from './purchase-part-cost.controller.js';
import { PurchasePartCostService } from './purchase-part-cost.service.js';
import { SalesPickModule } from '../sales/sales-order/sales-pick.module.js';
import { PurchaseService } from './purchase.service.js';
import { PurchaseInvoiceService } from './purchase-invoice.service.js';
import { PurchaseOrderHistoryService } from './purchase-order-history.service.js';
import { PurchaseOrderListService } from './purchase-order-list.service.js';
import { PurchaseInvoiceListService } from './purchase-invoice-list.service.js';
import { ScopeContextModule } from '../auth/scope-context/scope-context.module.js';
import { PurchaseInvoiceController } from './purchase-invoice.controller.js';
import { VendorCreditNoteController } from './vendor-credit-note.controller.js';
import { VendorCreditNoteService } from './vendor-credit-note.service.js';
import { VendorUnbilledController } from './vendor-unbilled.controller.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { DashboardRealtimeModule } from '../dashboard-realtime/dashboard-realtime.module.js';

import { CommonModule } from '../common/common.module.js';
import { PurchaseInvoiceDocumentService } from './purchase-invoice-document.service.js';
import { PurchaseInvoiceLifecycleService } from './purchase-invoice-lifecycle.service.js';
import { PurchaseInvoiceHoldController } from './purchase-invoice-hold.controller.js';
import { PurchaseInvoiceHoldService } from './purchase-invoice-hold.service.js';
import { PurchaseInvoicePaymentService } from './purchase-invoice-payment.service.js';
import { PurchaseReceiptService } from './purchase-receipt.service.js';
import { PurchaseReceiptReversalService } from './purchase-receipt-reversal.service.js';
import { PurchaseProposeDraftService } from './purchase-propose-draft.service.js';
import { PartsRequisitionModule } from '../parts-requisition/parts-requisition.module.js';
import { SiteModule } from '../site/site.module.js';
import { NotificationSenderModule } from '../notifications/notification-sender.module.js';
import { PushModule } from '../push/push.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { PurchaseOrderDispatchService } from './purchase-order-dispatch.service.js';
import { PurchaseReplacementController } from './purchase-replacement.controller.js';
import { PurchaseReplacementService } from './purchase-replacement.service.js';

import { PurchaseDeliveryController } from './delivery/purchase-delivery.controller.js';
import { PurchaseDeliveryService } from './delivery/purchase-delivery.service.js';
import { DirectReceiptController } from './direct-receipt/direct-receipt.controller.js';
import { DirectReceiptService } from './direct-receipt/direct-receipt.service.js';
import { OrderFileController } from './order-file/order-file.controller.js';
import { OrderSetupController } from './order-file/order-setup.controller.js';
import { OrderFileService } from './order-file/order-file.service.js';
import { OrderSetupService } from './order-file/order-setup.service.js';
import { PartCancellationController } from './part-cancellation/part-cancellation.controller.js';
import { PartCancellationService } from './part-cancellation/part-cancellation.service.js';
import { SupplierReturnDispatchService } from './supplier-return/supplier-return-dispatch.service.js';
import { SupplierReturnReceiptService } from './supplier-return/supplier-return-receipt.service.js';
import { SupplierReturnRulesService } from './supplier-return/supplier-return-rules.service.js';
import { SupplierReturnStockService } from './supplier-return/supplier-return-stock.service.js';
import { SupplierReturnWriterService } from './supplier-return/supplier-return-writer.service.js';
import { SupplierReturnController } from './supplier-return/supplier-return.controller.js';
import { SupplierReturnService } from './supplier-return/supplier-return.service.js';
import { VehicleBillLineService } from '../vehicle-stock/bills/vehicle-bill-line.service.js';
import { VehicleLedgerService } from '../vehicle-stock/vehicle-ledger.service.js';
import { PurchaseReplenishmentController } from './replenishment/replenishment.controller.js';
import { ReplenishmentService } from './replenishment/replenishment.service.js';

@Module({
  imports: [
    CommonModule,
    InventoryModule,
    PrismaModule,
    DashboardRealtimeModule,
    PartsRequisitionModule,
    SiteModule,
    ScopeContextModule,
    NotificationSenderModule,
    AuditModule,
    PushModule,
    SalesPickModule,
  ],
  controllers: [
    DirectReceiptController,
    PurchaseReplenishmentController,
    PurchaseController,
    PurchasePartCostController,
    PurchaseReplacementController,
    PurchaseInvoiceController,
    PurchaseInvoiceHoldController,
    VendorUnbilledController,
    VendorCreditNoteController,
    OrderFileController,
    OrderSetupController,
    PartCancellationController,
    SupplierReturnController,
    PurchaseDeliveryController,
  ],
  providers: [
    PurchaseService,
    PurchasePartCostService,
    PurchaseOrderDispatchService,
    PurchaseReceiptService,
    DirectReceiptService,
    PurchaseDeliveryService,
    ReplenishmentService,
    PurchaseReplacementService,
    PurchaseReceiptReversalService,
    PurchaseInvoiceService,
    PurchaseInvoiceListService,
    PurchaseOrderListService,
    PurchaseOrderHistoryService,
    PurchaseInvoiceLifecycleService,
    VehicleLedgerService,
    VehicleBillLineService,
    PurchaseInvoiceDocumentService,
    PurchaseInvoicePaymentService,
    PurchaseInvoiceHoldService,
    VendorCreditNoteService,
    PurchaseProposeDraftService,
    OrderFileService,
    OrderSetupService,
    PartCancellationService,
    SupplierReturnService,
    SupplierReturnDispatchService,
    SupplierReturnRulesService,
    SupplierReturnReceiptService,
    SupplierReturnStockService,
    SupplierReturnWriterService,
  ],
  exports: [
    PurchaseService,
    PurchaseInvoiceService,
    PurchaseProposeDraftService,
    PurchaseReceiptService,
    VendorCreditNoteService,
  ],
})
export class PurchaseModule {}
