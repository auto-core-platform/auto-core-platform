import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { createArticleHandlers } from './articles/article-handlers.js';
import { createTransferHandlers } from './articles/transfer-handlers.js';
import { ScannerWriteService } from './scanner-write.service.js';
import { ScannerDuplicateWritesService } from './admin/scanner-duplicate-writes.service.js';
import { ScannerTransferService } from './articles/scanner-transfer.service.js';
import { InventoryModule } from '../../inventory/inventory.module.js';
import { createDepotHandlers } from './depot/depot-handlers.js';
import { ScannerDepotReadService } from './depot/depot-read.service.js';
import { ScannerDepotWriteService } from './depot/depot-write.service.js';
import { createInventoryHandlers } from './inventory/inventory-handlers.js';
import { ScannerInventoryReadService } from './inventory/inventory-read.service.js';
import { ScannerInventoryWriteService } from './inventory/inventory-write.service.js';
import { createOrderHandlers } from './orders/order-handlers.js';
import { ScannerOrderReadService } from './orders/order-read.service.js';
import { ScannerOrderWriteService } from './orders/order-write.service.js';
import { ScannerSalesOrderWriteService } from './orders/order-sales-write.service.js';
import { SalesOrderModule } from '../../sales/sales-order/sales-order.module.js';
import { PurchaseModule } from '../../purchase/purchase.module.js';
import { WorkshopModule } from '../../workshop/workshop.module.js';
import { createAcceptingHandlers } from './accepting/accepting-handlers.js';
import { ScannerAcceptingReadService } from './accepting/accepting-read.service.js';
import { ScannerAcceptingWriteService } from './accepting/accepting-write.service.js';
import { ScannerReceiptReversalService } from './accepting/scanner-receipt-reversal.service.js';
import { createPickingHandlers } from './picking/picking-handlers.js';
import { ScannerPickingReadService } from './picking/picking-read.service.js';
import { ScannerPickingWriteService } from './picking/picking-write.service.js';
import { createStoringHandlers } from './storing/storing-handlers.js';
import { ScannerStoringReadService } from './storing/storing-read.service.js';
import { ScannerStoringWriteService } from './storing/storing-write.service.js';
import { TyreStorageModule } from '../../tyre-storage/tyre-storage.module.js';
import { ScannerArticleReadService } from './articles/scanner-article-read.service.js';
import { AuditModule } from '../../audit/audit.module.js';
import { ScannerIntegrationController } from './admin/scanner-integration.controller.js';
import { ScannerIntegrationService } from './admin/scanner-integration.service.js';
import { CommonModule } from '../../common/common.module.js';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { AutoscanSoapController } from './soap/autoscan-soap.controller.js';
import { AutoscanSoapService } from './soap/autoscan-soap.service.js';
import { SoapBodyMiddleware } from './soap/soap-body.middleware.js';
import { ScannerLocaleService } from './soap/scanner-locale.service.js';
import {
  SCANNER_OPERATION_HANDLERS,
  type ScannerOperationHandler,
} from './soap/scanner-operation-handler.js';
import { ScannerAuthGuard } from './scanner-auth.guard.js';
import { ScannerAuthService } from './scanner-auth.service.js';
import { ScannerLookupService } from './scanner-lookup.service.js';
import { ScannerRequestLogInterceptor } from './scanner-request-log.interceptor.js';
import { ScannerRequestLogService } from './scanner-request-log.service.js';
import { ScannerRequestResolver } from './scanner-request-resolver.service.js';
import { ScannerSiteRunner } from './scanner-site-runner.service.js';

/**
 * autoscan scanner integration foundation (ADR-0044 section 2): auth guard, request log and the resolver for
 * installation, user link, module flag and permission. The SOAP endpoint (AS-1b) is `soap/`.
 */
@Module({
  imports: [
    PrismaModule,
    CommonModule,
    AuditModule,
    InventoryModule,
    TyreStorageModule,
    WorkshopModule,
    PurchaseModule,
    SalesOrderModule,
  ],
  controllers: [AutoscanSoapController, ScannerIntegrationController],
  providers: [
    ScannerIntegrationService,
    AutoscanSoapService,
    ScannerLocaleService,
    ScannerArticleReadService,
    ScannerTransferService,
    ScannerWriteService,
    ScannerDuplicateWritesService,
    ScannerDepotReadService,
    ScannerDepotWriteService,
    ScannerOrderReadService,
    ScannerOrderWriteService,
    ScannerSalesOrderWriteService,
    ScannerInventoryReadService,
    ScannerInventoryWriteService,
    ScannerAcceptingReadService,
    ScannerAcceptingWriteService,
    ScannerReceiptReversalService,
    ScannerStoringReadService,
    ScannerStoringWriteService,
    ScannerPickingReadService,
    ScannerPickingWriteService,
    // Operation tickets add their handlers here (ADR-0044 section 13).
    {
      provide: SCANNER_OPERATION_HANDLERS,
      useFactory: (
        runner: ScannerSiteRunner,
        reader: ScannerArticleReadService,
        transfers: ScannerTransferService,
        depotReader: ScannerDepotReadService,
        depotWriter: ScannerDepotWriteService,
        orderReader: ScannerOrderReadService,
        orderWriter: ScannerOrderWriteService,
        inventoryReader: ScannerInventoryReadService,
        inventoryWriter: ScannerInventoryWriteService,
        acceptingReader: ScannerAcceptingReadService,
        acceptingWriter: ScannerAcceptingWriteService,
        storingReader: ScannerStoringReadService,
        storingWriter: ScannerStoringWriteService,
        pickingReader: ScannerPickingReadService,
        pickingWriter: ScannerPickingWriteService,
        locales: ScannerLocaleService,
      ): ScannerOperationHandler[] => [
        ...createArticleHandlers(runner, reader),
        ...createTransferHandlers(runner, reader, transfers),
        ...createDepotHandlers(runner, depotReader, depotWriter),
        ...createOrderHandlers(runner, orderReader, orderWriter, locales),
        ...createInventoryHandlers(runner, inventoryReader, inventoryWriter),
        ...createAcceptingHandlers(
          runner,
          acceptingReader,
          acceptingWriter,
          locales,
        ),
        ...createStoringHandlers(runner, storingReader, storingWriter, locales),
        ...createPickingHandlers(runner, pickingReader, pickingWriter, locales),
      ],
      inject: [
        ScannerSiteRunner,
        ScannerArticleReadService,
        ScannerTransferService,
        ScannerDepotReadService,
        ScannerDepotWriteService,
        ScannerOrderReadService,
        ScannerOrderWriteService,
        ScannerInventoryReadService,
        ScannerInventoryWriteService,
        ScannerAcceptingReadService,
        ScannerAcceptingWriteService,
        ScannerStoringReadService,
        ScannerStoringWriteService,
        ScannerPickingReadService,
        ScannerPickingWriteService,
        ScannerLocaleService,
      ],
    },
    ScannerLookupService,
    ScannerAuthService,
    ScannerAuthGuard,
    ScannerRequestLogService,
    ScannerRequestLogInterceptor,
    ScannerRequestResolver,
    ScannerSiteRunner,
  ],
  // The guard and the interceptor are instantiated in the module of the controller that uses them, so their
  // dependencies are exported with them.
  exports: [
    ScannerAuthGuard,
    ScannerAuthService,
    ScannerRequestLogService,
    ScannerRequestLogInterceptor,
    ScannerRequestResolver,
    ScannerSiteRunner,
  ],
})
export class ScannerModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(SoapBodyMiddleware).forRoutes(AutoscanSoapController);
  }
}
