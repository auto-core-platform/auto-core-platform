import { loadExceptedCustomerIds } from '../customer/customer-block-exception.helpers.js';
import type { CustomerBlockSubject } from '../customer/customer-block.helpers.js';
import { findTaskIdsWithPickerlChecklist } from './workshop-pickerl.helpers.js';
import {
  loadBayRequirement,
  type BayRequirement,
  type RequirementTask,
} from './workshop-planner.bay-requirement.js';
import { loadWorkshopOrderVatRates } from './workshop-order-vat-rates.js';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import { CatalogItemDefaultLocationService } from '../inventory/catalog-item-default-location.service.js';
import { InventoryValuationService } from '../inventory/inventory-valuation.service.js';
import { LedgerService } from '../inventory/ledger.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PartsRequisitionService } from '../parts-requisition/parts-requisition.service.js';
import type { AbortWorkshopOrderDto } from './dto/abort-workshop-order.dto.js';
import type { CancelWorkshopOrderDto } from './dto/cancel-workshop-order.dto.js';
import type { UndoWorkshopIntakeDto } from './dto/undo-workshop-intake.dto.js';
import {
  executeGetIntakeUndoStatus,
  executeUndoIntake,
} from './workshop-order-intake-undo.helpers.js';
import { executeAbortWorkshopOrder } from './workshop-order-abort.helpers.js';
import type { CreateWorkshopOrderDto } from './dto/create-workshop-order.dto.js';
import { assertVehicleYear } from '../vehicle/vehicle-year.validation.js';
import type { RegisterIntakeDto } from './dto/register-intake.dto.js';
import type { UpdateWorkshopOrderDto } from './dto/update-workshop-order.dto.js';
import type { UndoWorkshopOrderNotesDto } from './dto/undo-workshop-order-notes.dto.js';
import { ImportEntityType, type Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { RequestContextService } from '../common/services/request-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { resolveOwnPersonFilter } from '../employee/responsible-employee.js';
import {
  attachLegacyIds,
  type LegacyId,
} from '../import/import-external-id.store.js';
import { originalOrderNumbers } from '../import/open-workshop-order-import.types.js';
import { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import { buildPayerProposal } from './workshop-payer-proposal.js';
import { normalizeWorkshopOrder } from './workshop-order.helpers.js';
import {
  computeWorkshopLaborSummary,
  runningStartsByTask,
  sumTrackedHoursByTask,
} from './workshop-labor-summary.helpers.js';
import { WorkshopScheduleService } from './workshop-schedule.service.js';
import { WorkshopOrderReadyEmailService } from './workshop-order-ready-email.service.js';
import { WorkshopPositionPlanService } from './workshop-position-plan.service.js';
import {
  executeCancelWorkshopOrder,
  executeCreateWorkshopOrder,
  executeFindAllWorkshopOrders,
  type FindAllWorkshopOrdersParams,
  executeFindOneWorkshopOrder,
  executeGetCancelPreview,
  executeRegisterIntake,
  executeSearchWorkshop,
  executeUpdateOrder,
  executeUndoWorkshopOrderNotes,
  generateNextWorkshopOrderNumber,
  type WorkshopIntakeServices,
} from './workshop-intake.helpers.js';
import { loadCancelledByName } from './workshop-order-cancelled-by.js';
import { executeReopenCancelledOrder } from './workshop-order-reopen.helpers.js';
import { findSimilarIntakeHits } from './workshop-search-suggestions.js';
import { executeGetPartyChangeStatus } from './workshop-order-party-change.helpers.js';
import { loadIntakeValueChanges } from './workshop-intake-values-history.helpers.js';
import { loadOrderHistory } from './workshop-order-history.helpers.js';
import { findLastKnownOdometer } from './workshop-odometer.helpers.js';
import { findVehicleOpenOrders } from './workshop-vehicle-open-orders.helpers.js';
import {
  executePickList,
  type PickListParams,
} from './workshop-pick-list.helpers.js';
import {
  loadPickApprovals,
  type PickApproval,
} from './workshop-pick-approval.js';
import { WorkshopEstimateSignatureService } from './workshop-estimate-signature.service.js';

import { VehicleDocumentService } from '../vehicle-document/vehicle-document.service.js';
import { OnlineBookingNotificationService } from '../online-booking/online-booking-notification.service.js';
import {
  loadOrderApprovalLimitCheck,
  type ApprovalLimitCheck,
} from './workshop-approval-limit.js';
import { CustomFieldsService } from '../custom-fields/custom-fields.service.js';
import { loadOrderCustomFields } from './workshop-order-custom-fields.js';

@Injectable()
export class WorkshopIntakeService {
  private readonly prisma: PrismaService;
  private readonly tenantContext: TenantContextService;
  private readonly siteContext: SiteContextService;
  private readonly scheduleService: WorkshopScheduleService;
  private readonly partsRequisitionService: PartsRequisitionService;
  private readonly domainEventStore: DomainEventStoreService;
  private readonly requestContext: RequestContextService;
  private readonly readyEmail: WorkshopOrderReadyEmailService;
  private readonly positionPlan: WorkshopPositionPlanService;
  private readonly auditService?: AuditService;
  private readonly defaultLocations?: CatalogItemDefaultLocationService;
  private readonly estimateSignatures?: WorkshopEstimateSignatureService;
  private readonly bookingNotifications: OnlineBookingNotificationService;
  private readonly ledger: LedgerService;
  private readonly valuation: InventoryValuationService;
  private readonly vehicleDocuments?: VehicleDocumentService;
  private readonly outbox?: NotificationOutboxService;
  private readonly customFields?: CustomFieldsService;

  constructor(
    @Inject(PrismaService) prisma: PrismaService,
    @Inject(TenantContextService) tenantContext: TenantContextService,
    @Inject(SiteContextService) siteContext: SiteContextService,
    scheduleService: WorkshopScheduleService,
    partsRequisitionService: PartsRequisitionService,
    domainEventStore: DomainEventStoreService,
    requestContext: RequestContextService,
    readyEmail: WorkshopOrderReadyEmailService,
    positionPlan: WorkshopPositionPlanService,
    bookingNotifications: OnlineBookingNotificationService,
    ledger: LedgerService,
    valuation: InventoryValuationService,
    @Optional() auditService?: AuditService,
    @Optional() defaultLocations?: CatalogItemDefaultLocationService,
    @Optional() estimateSignatures?: WorkshopEstimateSignatureService,
    @Optional() vehicleDocuments?: VehicleDocumentService,
    @Optional() outbox?: NotificationOutboxService,
    @Optional() customFields?: CustomFieldsService,
  ) {
    this.customFields = customFields;
    this.prisma = prisma;
    this.tenantContext = tenantContext;
    this.siteContext = siteContext;
    this.scheduleService = scheduleService;
    this.partsRequisitionService = partsRequisitionService;
    this.domainEventStore = domainEventStore;
    this.requestContext = requestContext;
    this.readyEmail = readyEmail;
    this.positionPlan = positionPlan;
    this.bookingNotifications = bookingNotifications;
    this.ledger = ledger;
    this.valuation = valuation;
    this.auditService = auditService;
    this.defaultLocations = defaultLocations;
    this.estimateSignatures = estimateSignatures;
    this.vehicleDocuments = vehicleDocuments;
    this.outbox = outbox;
  }

  private getServices(): WorkshopIntakeServices {
    return {
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
      scheduleService: this.scheduleService,
      partsRequisitionService: this.partsRequisitionService,
      domainEventStore: this.domainEventStore,
      requestContext: this.requestContext,
      ledger: this.ledger,
      valuation: this.valuation,
      positionPlan: this.positionPlan,
      auditService: this.auditService,
      defaultLocations: this.defaultLocations,
      estimateSignatures: this.estimateSignatures,
      bookingNotifications: this.bookingNotifications,
      vehicleDocuments: this.vehicleDocuments,
      outbox: this.outbox,
      customFields: this.customFields,
    };
  }

  private async generateOrderNumber(
    tx?: Prisma.TransactionClient,
  ): Promise<string> {
    const services = this.getServices();
    const tenantId = await services.tenantContext.getTenantId();
    return generateNextWorkshopOrderNumber(tx ?? services.prisma, tenantId);
  }

  async register(dto: RegisterIntakeDto) {
    assertVehicleYear(dto.year);
    const services = this.getServices();
    const tenantId = await services.tenantContext.getTenantId();
    return executeRegisterIntake(services.prisma, tenantId, dto);
  }

  async payerProposal(vehicleId: string, customerId: string) {
    const services = this.getServices();
    const tenantId = await services.tenantContext.getTenantId();
    return buildPayerProposal(services.prisma, tenantId, vehicleId, customerId);
  }

  async create(dto: CreateWorkshopOrderDto) {
    const order = await executeCreateWorkshopOrder(
      this.getServices(),
      dto,
      (tx) => this.generateOrderNumber(tx),
    );
    return {
      ...normalizeWorkshopOrder(order),
      ...(await this.loadCustomFields(order.id)),
    };
  }

  private async loadCustomFields(orderId: string) {
    return loadOrderCustomFields(
      this.prisma,
      this.customFields,
      await this.tenantContext.getTenantId(),
      orderId,
    );
  }

  /** AUT-1918: INTAKE order for an estimate; odometer and fuel level stay unset. */
  async createForEstimate(dto: CreateWorkshopOrderDto) {
    const order = await executeCreateWorkshopOrder(
      this.getServices(),
      dto,
      (tx) => this.generateOrderNumber(tx),
      undefined,
      true,
    );
    return normalizeWorkshopOrder(order);
  }

  async createAtSite(
    dto: CreateWorkshopOrderDto,
    siteId: string,
    requireCompleteCustomer = true,
  ) {
    const order = await executeCreateWorkshopOrder(
      this.getServices(),
      dto,
      (tx) => this.generateOrderNumber(tx),
      siteId,
      false,
      requireCompleteCustomer,
    );
    return normalizeWorkshopOrder(order);
  }

  async findAll(params: FindAllWorkshopOrdersParams) {
    const services = this.getServices();
    const tenantId = await services.tenantContext.getTenantId();
    const siteId = await services.siteContext.getSiteId();
    const serviceAdvisorIds =
      params.serviceAdvisorIds &&
      (await resolveOwnPersonFilter(
        services.prisma,
        services.tenantContext.getAuthenticatedUser(),
        tenantId,
        params.serviceAdvisorIds,
      ));
    return executeFindAllWorkshopOrders(services.prisma, tenantId, siteId, {
      ...params,
      serviceAdvisorIds,
    });
  }

  /** AUT-2051: pick-eligible orders only, filtered, sorted and paged in the database. */
  async pickList(params: PickListParams) {
    const services = this.getServices();
    const tenantId = await services.tenantContext.getTenantId();
    const siteId = await services.siteContext.getSiteId();
    return executePickList(services.prisma, tenantId, siteId, params);
  }

  async lastOdometer(vehicleId: string) {
    const services = this.getServices();
    const tenantId = await services.tenantContext.getTenantId();
    const siteId = await services.siteContext.getSiteId();
    return findLastKnownOdometer(services.prisma, tenantId, siteId, vehicleId);
  }

  async vehicleOpenOrders(vehicleId: string) {
    const services = this.getServices();
    const tenantId = await services.tenantContext.getTenantId();
    const siteId = await services.siteContext.getSiteId();
    return findVehicleOpenOrders(
      services.prisma,
      { tenantId, siteId, vehicleId },
      () => services.siteContext.listAuthorizedSiteIds(),
    );
  }

  async intakeChanges(id: string) {
    return loadIntakeValueChanges(this.getServices(), id);
  }

  async history(id: string) {
    return loadOrderHistory(this.getServices(), id);
  }

  async partyChangeStatus(id: string) {
    return executeGetPartyChangeStatus(this.getServices(), id);
  }

  async vatRates(id: string) {
    const services = this.getServices();
    const tenantId = await services.tenantContext.getTenantId();
    const siteId = await services.siteContext.getSiteId();
    return loadWorkshopOrderVatRates(services.prisma, { tenantId, siteId }, id);
  }

  async findOne(id: string) {
    const services = this.getServices();
    const tenantId = await services.tenantContext.getTenantId();
    const siteId = await services.siteContext.getSiteId();
    const order = await executeFindOneWorkshopOrder(
      services.prisma,
      tenantId,
      siteId,
      id,
      services.defaultLocations,
      () => services.siteContext.listAuthorizedSiteIds(),
    );
    const ready_email_notice = await this.readyEmail.loadNoticeForOrder(
      tenantId,
      siteId,
      id,
    );
    const {
      tasks,
      legacy_ids,
      approvalLimitCheck,
      block_exception_customer_ids,
      pick_approval,
      bayRequirement,
      custom_fields,
    } = await this.withDetailExtras(order);
    return {
      ...order,
      tasks,
      legacy_ids,
      approvalLimitCheck,
      pick_approval,
      ...(bayRequirement && { bayRequirement }),
      ...(custom_fields && { custom_fields }),
      labor_summary: computeWorkshopLaborSummary(tasks),
      ready_email_notice,
      block_exception_customer_ids,
    };
  }

  /**
   * AUT-2468: clocked time is shown as "Ist" when no actual hours were entered by hand. AUT-631: an imported
   * order shows its number of the old system. AUT-3204: whether a §57a task has its checklist. Every endpoint
   * whose response the web writes into the order detail cache adds these, so an edit never drops them.
   */
  private async withDetailExtras<
    T extends {
      id: string;
      site_id?: string | null;
      approval_limit_cents?: number | null;
      cancelled_by?: string | null;
      payer_approval_date?: Date | null;
      payer_approval_limit_cents?: number | null;
      tasks?: Array<{ id: string } & RequirementTask>;
      customer?: CustomerBlockSubject | null;
      bill_to_customer?: CustomerBlockSubject | null;
    },
  >(
    order: T,
  ): Promise<
    Omit<T, 'tasks'> & {
      approvalLimitCheck: ApprovalLimitCheck | null;
      pick_approval: PickApproval | null;
      legacy_ids: LegacyId[];
      block_exception_customer_ids: string[];
      bayRequirement?: BayRequirement;
      cancelledByName: string | null;
      custom_fields?: Record<string, string | number | boolean>;
      tasks: Array<
        NonNullable<T['tasks']>[number] & {
          trackedHours: number;
          runningStartedAt: string[];
          has_pickerl_checklist: boolean;
        }
      >;
    }
  > {
    const services = this.getServices();
    const tenantId = await services.tenantContext.getTenantId();
    const orderTasks = order.tasks ?? [];
    const [{ legacy_ids }] = await attachLegacyIds(
      services.prisma,
      { tenantId, entityType: ImportEntityType.OPEN_WORKSHOP_ORDER },
      [{ id: order.id }],
    );
    const laborEntries = await services.prisma.laborEntry.findMany({
      where: {
        tenant_id: tenantId,
        workshop_task_id: { in: orderTasks.map((task) => task.id) },
      },
      select: { workshop_task_id: true, started_at: true, ended_at: true },
    });
    const trackedHours = sumTrackedHoursByTask(laborEntries);
    const runningStarts = runningStartsByTask(laborEntries);
    const withChecklist = await findTaskIdsWithPickerlChecklist(
      services.prisma,
      tenantId,
      orderTasks,
    );
    const approvalLimitCheck = await loadOrderApprovalLimitCheck(
      services.prisma,
      tenantId,
      order,
    );
    const pickApprovals = order.site_id
      ? await loadPickApprovals(
          services.prisma,
          tenantId,
          order.site_id,
          order.id,
        )
      : null;
    const bayRequirement = await loadBayRequirement(
      services.prisma,
      tenantId,
      orderTasks,
    );
    return {
      ...order,
      ...(await this.loadCustomFields(order.id)),
      ...(bayRequirement && { bayRequirement }),
      approvalLimitCheck,
      cancelledByName: await loadCancelledByName(
        services.prisma,
        tenantId,
        order.cancelled_by,
      ),
      pick_approval: pickApprovals?.get(order.id) ?? null,
      block_exception_customer_ids: await loadExceptedCustomerIds(
        services.prisma,
        tenantId,
        order,
      ),
      legacy_ids: originalOrderNumbers(legacy_ids),
      tasks: orderTasks.map((task) => ({
        ...task,
        trackedHours: trackedHours.get(task.id) ?? 0,
        runningStartedAt: runningStarts.get(task.id) ?? [],
        has_pickerl_checklist: withChecklist.has(task.id),
      })),
    };
  }

  async updateOrder(id: string, dto: UpdateWorkshopOrderDto) {
    const updated = await executeUpdateOrder(this.getServices(), id, dto);
    return this.withDetailExtras(normalizeWorkshopOrder(updated));
  }

  async undoOrderNotes(id: string, dto: UndoWorkshopOrderNotesDto) {
    const updated = await executeUndoWorkshopOrderNotes(
      this.getServices(),
      id,
      dto,
    );
    return this.withDetailExtras(normalizeWorkshopOrder(updated));
  }

  async getIntakeUndoStatus(id: string) {
    return executeGetIntakeUndoStatus(this.getServices(), id);
  }

  /** AUT-3915: an accepted appointment goes back to SCHEDULED, as it was before intake. */
  async undoIntake(id: string, dto: UndoWorkshopIntakeDto) {
    const restored = await executeUndoIntake(this.getServices(), id, dto);
    return this.withDetailExtras(normalizeWorkshopOrder(restored));
  }

  async getCancelPreview(id: string) {
    return executeGetCancelPreview(this.getServices(), id);
  }

  /** AUT-1159: SCHEDULED or INTAKE order without started work; writes `workshop_order.cancelled.v1`. */
  async cancelOrder(id: string, dto?: Partial<CancelWorkshopOrderDto>) {
    const cancelled = await executeCancelWorkshopOrder(
      this.getServices(),
      id,
      dto,
    );
    return this.withDetailExtras(normalizeWorkshopOrder(cancelled));
  }

  /** AUT-4028: takes a cancellation back and names what could not be restored. */
  async reopenCancelledOrder(id: string) {
    const { order, conflicts } = await executeReopenCancelledOrder(
      this.getServices(),
      id,
    );
    return {
      order: await this.withDetailExtras(normalizeWorkshopOrder(order)),
      conflicts,
    };
  }

  /** AUT-3202: ends a started order with a reason, billing nothing or the clocked time. */
  async abortOrder(id: string, dto: AbortWorkshopOrderDto) {
    const aborted = await executeAbortWorkshopOrder(
      this.getServices(),
      id,
      dto,
    );
    return this.withDetailExtras(normalizeWorkshopOrder(aborted));
  }

  async search(query: string) {
    const services = this.getServices();
    const tenantId = await services.tenantContext.getTenantId();
    const siteId = await services.siteContext.getSiteId();
    return executeSearchWorkshop(services.prisma, tenantId, siteId, query, () =>
      findSimilarIntakeHits(services.prisma, {
        tenantId,
        siteId,
        role: services.tenantContext.getAuthenticatedUser()?.role ?? '',
        query,
      }),
    );
  }
}
