import { Module } from '@nestjs/common';
import { PurchaseController } from './purchase.controller.js';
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

import { OrderFileController } from './order-file/order-file.controller.js';
import { OrderSetupController } from './order-file/order-setup.controller.js';
import { OrderFileService } from './order-file/order-file.service.js';
import { OrderSetupService } from './order-file/order-setup.service.js';

import { PartCancellationController } from './cancellation/part-cancellation.controller.js';
import { PartCancellationContext } from './cancellation/part-cancellation.context.js';
import { PartCancellationService } from './cancellation/part-cancellation.service.js';
import { PartCancellationRequestService } from './cancellation/part-cancellation-request.service.js';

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
    PurchaseController,
    PurchaseInvoiceController,
    VendorUnbilledController,
    VendorCreditNoteController,
    OrderFileController,
    OrderSetupController,
    PartCancellationController,
  ],
  providers: [
    PurchaseService,
    PurchaseOrderDispatchService,
    PurchaseReceiptService,
    PurchaseReceiptReversalService,
    PurchaseInvoiceService,
    PurchaseInvoiceListService,
    PurchaseOrderListService,
    PurchaseOrderHistoryService,
    PurchaseInvoiceLifecycleService,
    PurchaseInvoiceDocumentService,
    PurchaseInvoicePaymentService,
    VendorCreditNoteService,
    PurchaseProposeDraftService,
    OrderFileService,
    OrderSetupService,
    PartCancellationContext,
    PartCancellationService,
    PartCancellationRequestService,
  ],
  exports: [
    PurchaseService,
    PurchaseProposeDraftService,
    PurchaseReceiptService,
  ],
})
export class PurchaseModule {}
