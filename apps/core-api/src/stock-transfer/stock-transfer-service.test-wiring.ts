import type { AtpService } from '../inventory/atp.service.js';
import type { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { InventoryCountCostService } from '../inventory-count/inventory-count-cost.service.js';
import type { LedgerService } from '../inventory/ledger.service.js';
import type { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import type { PushNotifierService } from '../push/push-notifier.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import { StockTransferAcceptReturnService } from './stock-transfer-accept-return.service.js';
import { StockTransferAccessService } from './stock-transfer-access.service.js';
import { StockTransferClarificationService } from './stock-transfer-clarification.service.js';
import { StockTransferCommandService } from './stock-transfer-command.service.js';
import { StockTransferCommitService } from './stock-transfer-commit.service.js';
import { StockTransferEditService } from './stock-transfer-edit.service.js';
import { StockTransferRemainderService } from './stock-transfer-remainder.service.js';
import { StockTransferLedgerPostingService } from './stock-transfer-ledger-posting.service.js';
import { StockTransferMutationService } from './stock-transfer-mutation.service.js';
import { StockTransferQueryService } from './stock-transfer-query.service.js';
import { StockTransferSiteLockService } from './stock-transfer-site-lock.service.js';

/** Unit-test wiring that mirrors the pre-split StockTransferService constructor. */
export function wireStockTransferServiceForUnitTest(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  ledgerService: LedgerService,
  realtimeService: DashboardRealtimeService,
  notificationOutbox: NotificationOutboxService,
  pushNotifier: PushNotifierService,
  atpService: AtpService,
  costService: InventoryCountCostService = new InventoryCountCostService(),
): {
  queryService: StockTransferQueryService;
  mutationService: StockTransferMutationService;
  acceptReturnService: StockTransferAcceptReturnService;
  clarificationService: StockTransferClarificationService;
  editService: StockTransferEditService;
} {
  const accessService = new StockTransferAccessService(prisma, tenantContext);
  const queryService = new StockTransferQueryService(prisma, accessService);
  const siteLockService = new StockTransferSiteLockService();
  const ledgerPostingService = new StockTransferLedgerPostingService(
    ledgerService,
    costService,
  );
  const commandService = new StockTransferCommandService(
    prisma,
    accessService,
    queryService,
  );
  const commitService = new StockTransferCommitService(
    prisma,
    tenantContext,
    realtimeService,
    notificationOutbox,
    pushNotifier,
  );
  const remainderService = new StockTransferRemainderService(
    tenantContext,
    queryService,
    commitService,
    atpService,
  );
  const editService = new StockTransferEditService(
    tenantContext,
    accessService,
    queryService,
    siteLockService,
    commitService,
  );
  const mutationService = new StockTransferMutationService(
    accessService,
    queryService,
    siteLockService,
    ledgerPostingService,
    commandService,
    commitService,
    remainderService,
    atpService,
  );
  const acceptReturnService = new StockTransferAcceptReturnService(
    accessService,
    queryService,
    siteLockService,
    ledgerPostingService,
    commandService,
    commitService,
  );
  const clarificationService = new StockTransferClarificationService(
    accessService,
    queryService,
    siteLockService,
    ledgerPostingService,
    commandService,
    commitService,
  );
  return {
    queryService,
    mutationService,
    acceptReturnService,
    clarificationService,
    editService,
  };
}
