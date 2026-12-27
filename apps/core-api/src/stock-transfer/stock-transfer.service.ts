import { Inject, Injectable } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { AtpService } from '../inventory/atp.service.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { LedgerService } from '../inventory/ledger.service.js';
import { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PushNotifierService } from '../push/push-notifier.service.js';
import type {
  AcceptReturnStockTransferDto,
  ApproveStockTransferDto,
  CancelStockTransferDto,
  CreateStockTransferDto,
  FoundStockTransferDto,
  ReceiveStockTransferDto,
  RejectStockTransferDto,
  ReturnStockTransferDto,
  ShipStockTransferDto,
  UpdateStockTransferDto,
  WriteOffStockTransferDto,
} from './dto/stock-transfer.dto.js';
import type { StockTransferAcceptReturnService } from './stock-transfer-accept-return.service.js';
import { SerializedStockTransfer } from './stock-transfer-serializer.js';
import { wireStockTransferServiceForUnitTest } from './stock-transfer-service.test-wiring.js';
import { StockTransferMutationService } from './stock-transfer-mutation.service.js';
import { StockTransferQueryService } from './stock-transfer-query.service.js';
import type { StockTransferClarificationService } from './stock-transfer-clarification.service.js';
import type { StockTransferEditService } from './stock-transfer-edit.service.js';

@Injectable()
export class StockTransferService {
  private readonly queryService: StockTransferQueryService;
  private readonly mutationService: StockTransferMutationService;
  private readonly acceptReturnService: StockTransferAcceptReturnService;
  private readonly clarificationService: StockTransferClarificationService;
  private readonly editService: StockTransferEditService;

  constructor(
    @Inject(PrismaService) prisma: PrismaService,
    @Inject(TenantContextService) tenantContext: TenantContextService,
    @Inject(LedgerService) ledgerService: LedgerService,
    realtimeService: DashboardRealtimeService,
    notificationOutbox: NotificationOutboxService,
    pushNotifier: PushNotifierService,
    @Inject(AtpService) atpService: AtpService,
  ) {
    const wired = wireStockTransferServiceForUnitTest(
      prisma,
      tenantContext,
      ledgerService,
      realtimeService,
      notificationOutbox,
      pushNotifier,
      atpService,
    );
    this.queryService = wired.queryService;
    this.mutationService = wired.mutationService;
    this.acceptReturnService = wired.acceptReturnService;
    this.clarificationService = wired.clarificationService;
    this.editService = wired.editService;
  }

  list(workshopOrderId?: string): Promise<SerializedStockTransfer[]> {
    return this.queryService.list(workshopOrderId);
  }

  countOpenSteps(siteId: string): Promise<{ count: number }> {
    return this.queryService.countOpenSteps(siteId);
  }

  detail(id: string): Promise<SerializedStockTransfer> {
    return this.queryService.detail(id);
  }

  create(dto: CreateStockTransferDto): Promise<SerializedStockTransfer> {
    return this.mutationService.create(dto);
  }

  update(
    id: string,
    dto: UpdateStockTransferDto,
  ): Promise<SerializedStockTransfer> {
    return this.editService.update(id, dto);
  }

  approve(
    id: string,
    dto: ApproveStockTransferDto,
  ): Promise<SerializedStockTransfer> {
    return this.mutationService.approve(id, dto);
  }

  reject(
    id: string,
    dto: RejectStockTransferDto,
  ): Promise<SerializedStockTransfer> {
    return this.mutationService.reject(id, dto);
  }

  cancel(
    id: string,
    dto: CancelStockTransferDto,
  ): Promise<SerializedStockTransfer> {
    return this.mutationService.cancel(id, dto);
  }

  ship(
    id: string,
    dto: ShipStockTransferDto,
  ): Promise<SerializedStockTransfer> {
    return this.mutationService.ship(id, dto);
  }

  receive(
    id: string,
    dto: ReceiveStockTransferDto,
  ): Promise<SerializedStockTransfer> {
    return this.mutationService.receive(id, dto);
  }

  returnTransfer(
    id: string,
    dto: ReturnStockTransferDto,
  ): Promise<SerializedStockTransfer> {
    return this.mutationService.returnTransfer(id, dto);
  }

  found(
    id: string,
    dto: FoundStockTransferDto,
  ): Promise<SerializedStockTransfer> {
    return this.clarificationService.found(id, dto);
  }

  writeOff(
    id: string,
    dto: WriteOffStockTransferDto,
  ): Promise<SerializedStockTransfer> {
    return this.clarificationService.writeOff(id, dto);
  }

  acceptReturn(
    id: string,
    dto: AcceptReturnStockTransferDto,
  ): Promise<SerializedStockTransfer> {
    return this.acceptReturnService.acceptReturn(id, dto);
  }
}
