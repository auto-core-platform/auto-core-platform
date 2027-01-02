import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  mergeOrderCustomFields,
  requireOrderCustomFields,
} from './workshop-order-custom-fields.js';
import {
  AuditLogAction,
  Prisma,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
  CustomFieldEntity,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { SiteContextService } from '../site/site-context.service.js';
import type { CreateWorkshopOrderDto } from './dto/create-workshop-order.dto.js';
import type { WorkshopOrderWithRelations } from './workshop-order.helpers.js';
import {
  LIVE_ORDER_STATUSES,
  ORDER_WITH_RELATIONS,
} from './workshop-intake-query.helpers.js';
import { validateStockPrepVehicle } from './workshop-intake-vehicle.helpers.js';
import { executeCreateOrder } from './workshop-intake-insert.helpers.js';
import { assertWorkshopCreditAcknowledged } from './workshop-credit-limit.js';
import { checkPayerBlock } from './workshop-payer-block.helpers.js';
import { resolveCreateAdvisors } from './workshop-service-advisor.js';
import {
  assertCanCreatePickerlOrder,
  pickerlOrderMatch,
} from './workshop-pickerl.helpers.js';
import type { WorkshopIntakeServices } from './workshop-intake-update.helpers.js';
import { assertCustomerCompleteForOrder } from '../customer/customer-order-identity.js';
import {
  resolveOrderPayer,
  type PayerSource,
} from '../invoices/payer/order-payer.js';
import {
  assertCustomerNotBlocked,
  isCustomerBlockedForAction,
  type CustomerBlockSubject,
} from '../customer/customer-block.helpers.js';

export function validateCreateOrderInput(
  dto: CreateWorkshopOrderDto,
  isScheduled: boolean,
  omitIntakeValues = false,
): void {
  // A phone-booked §57a order is opened before the car is there: the real intake records km and fuel.
  // An estimate-only order (AUT-1918) has no intake at all.
  const phoneBookedPickerl = dto.createPickerlTask && !dto.pickerlWithIntake;
  if (isScheduled || phoneBookedPickerl || omitIntakeValues) {
    return;
  }
  // Nobody measures the fuel level of a stock prep; it is not invented by the caller.
  const fuelLevelRequired = dto.purpose !== WorkshopOrderPurpose.STOCK_PREP;
  // AUT-3912: a value ticked "not readable" is not required.
  if (
    (dto.odometer === undefined && !dto.odometerUnreadable) ||
    (fuelLevelRequired &&
      dto.fuelLevel === undefined &&
      !dto.fuelLevelUnreadable)
  ) {
    throw new BadRequestException(
      fuelLevelRequired
        ? 'odometer and fuelLevel are required'
        : 'odometer is required',
    );
  }
}

async function validateCustomerPrerequisite(
  prisma: PrismaService | Prisma.TransactionClient,
  tenantId: string,
  customerId?: string,
) {
  if (!customerId) {
    throw new BadRequestException('customerId is required');
  }
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, tenant_id: tenantId },
  });
  if (!customer) {
    throw new NotFoundException(`Customer ${customerId} not found`);
  }
  return customer;
}

export async function validateCreatePrerequisites(
  prisma: PrismaService | Prisma.TransactionClient,
  tenantId: string,
  dto: CreateWorkshopOrderDto,
  purpose: WorkshopOrderPurpose,
  /** AUT-2479: no order for a customer with an incomplete invoice identity (names, Straße, PLZ, Ort). */
  requireCompleteCustomer = true,
) {
  const vehicle = await prisma.vehicle.findFirst({
    where: { id: dto.vehicleId, tenant_id: tenantId },
  });
  if (!vehicle) {
    throw new NotFoundException(`Vehicle ${dto.vehicleId} not found`);
  }

  let customer = null;
  if (purpose === WorkshopOrderPurpose.CUSTOMER_REPAIR) {
    customer = await validateCustomerPrerequisite(
      prisma,
      tenantId,
      dto.customerId,
    );
    if (requireCompleteCustomer) {
      assertCustomerCompleteForOrder(customer);
    }
  } else {
    validateStockPrepVehicle(vehicle);
  }

  return { vehicle, customer };
}

/**
 * An order created while the active site differs from the site the client simulated against is rejected
 * (422). Without an expected site, the active site is used.
 */
export function resolveCreateSiteId(
  activeSiteId: string,
  expectedSiteId?: string,
): string {
  if (expectedSiteId && activeSiteId !== expectedSiteId) {
    throw new UnprocessableEntityException(
      'Select the site where this action was simulated before applying it',
    );
  }
  return expectedSiteId ?? activeSiteId;
}

/**
 * The live order that already carries the §57a task for this vehicle, so a repeated request is idempotent.
 * Only a §57a request is checked; any other request returns null without querying.
 */
export async function findPickerlDuplicate(
  prisma: PrismaService,
  tenantId: string,
  siteId: string,
  dto: CreateWorkshopOrderDto,
): Promise<WorkshopOrderWithRelations | null> {
  if (!dto.createPickerlTask || dto.pickerlWithIntake) {
    return null;
  }
  return prisma.workshopOrder.findFirst({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      vehicle_id: dto.vehicleId,
      status: { in: LIVE_ORDER_STATUSES },
      ...pickerlOrderMatch(tenantId),
    },
    include: ORDER_WITH_RELATIONS,
  });
}

/**
 * A live §57a order for this vehicle at another site the caller may use. Creating a second one needs an explicit
 * confirmation (`confirmPickerlOtherSite`); without it the request is rejected with the existing order named.
 */
export async function assertNoPickerlOrderAtOtherSite(
  services: Pick<WorkshopIntakeServices, 'prisma' | 'siteContext'>,
  tenantId: string,
  siteId: string,
  dto: CreateWorkshopOrderDto,
): Promise<void> {
  if (
    !dto.createPickerlTask ||
    dto.pickerlWithIntake ||
    dto.confirmPickerlOtherSite
  ) {
    return;
  }
  const authorizedSiteIds = (
    await services.siteContext.listAuthorizedSiteIds()
  ).filter((id) => id !== siteId);
  if (authorizedSiteIds.length === 0) {
    return;
  }
  const other = await services.prisma.workshopOrder.findFirst({
    where: {
      tenant_id: tenantId,
      site_id: { in: authorizedSiteIds },
      vehicle_id: dto.vehicleId,
      status: { in: LIVE_ORDER_STATUSES },
      ...pickerlOrderMatch(tenantId),
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true, order_number: true, site: { select: { name: true } } },
  });
  if (other) {
    throw new ConflictException({
      code: 'PICKERL_ORDER_AT_OTHER_SITE',
      message: 'A §57a order for this vehicle is already open at another site.',
      orderId: other.id,
      orderNumber: other.order_number,
      siteName: other.site?.name ?? '',
    });
  }
}

/**
 * A create that lost a race to a concurrent §57a request surfaces as a conflict; the order that won is returned.
 * Any other failure is not a duplicate, so it is left for the caller to rethrow.
 */
async function findPickerlDuplicateAfterConflict(
  prisma: PrismaService,
  tenantId: string,
  siteId: string,
  dto: CreateWorkshopOrderDto,
  error: unknown,
): Promise<WorkshopOrderWithRelations | null> {
  if (!(error instanceof ConflictException)) {
    return null;
  }
  return findPickerlDuplicate(prisma, tenantId, siteId, dto);
}

export async function authorizeAndResolveCreateSite(
  services: {
    tenantContext: TenantContextService;
    siteContext: SiteContextService;
  },
  dto: CreateWorkshopOrderDto,
  expectedSiteId: string | undefined,
): Promise<string> {
  if (dto.createPickerlTask) {
    assertCanCreatePickerlOrder(
      services.tenantContext.getAuthenticatedUser()?.role,
    );
  }
  const activeSiteId = await services.siteContext.getSiteId();
  return resolveCreateSiteId(activeSiteId, expectedSiteId);
}

async function recordBlockedOrderOverride(
  services: { auditService?: WorkshopIntakeServices['auditService'] },
  customer: CustomerBlockSubject | null,
  dto: CreateWorkshopOrderDto,
  authUser: { role?: string | null; userId?: string | null } | undefined,
  orderId: string,
  tx?: Prisma.TransactionClient,
): Promise<void> {
  if (
    !customer ||
    !isCustomerBlockedForAction(customer.block_level, 'ORDERS')
  ) {
    return;
  }
  await assertCustomerNotBlocked({
    customer,
    action: 'ORDERS',
    override: {
      overrideCustomerBlock: dto.overrideCustomerBlock,
      blockOverrideReason: dto.blockOverrideReason,
    },
    userRole: authUser?.role,
    userId: authUser?.userId,
    auditService: services.auditService,
    tx,
    targetEntityType: 'WorkshopOrder',
    targetEntityId: orderId,
    auditAction: tx ? AuditLogAction.CREATE : AuditLogAction.UPDATE,
  });
}

/** The appointment may already hold values, so the sent keys are merged into them. */
async function writeTakenOverCustomFields(
  services: Pick<WorkshopIntakeServices, 'auditService' | 'customFields'>,
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    siteId: string;
    id: string;
    incoming: Record<string, unknown>;
  },
): Promise<void> {
  const { tenantId, siteId, id, incoming } = params;
  const merged = await mergeOrderCustomFields({
    tx,
    customFields: requireOrderCustomFields(services.customFields),
    auditService: services.auditService,
    scope: { tenantId, siteId, id },
    incoming,
    expected: undefined,
  });
  await tx.workshopOrder.updateMany({
    where: { id, tenant_id: tenantId, site_id: siteId },
    data: { custom_fields: merged },
  });
}

export async function executeCreateWorkshopOrder(
  services: Pick<
    WorkshopIntakeServices,
    | 'prisma'
    | 'tenantContext'
    | 'siteContext'
    | 'scheduleService'
    | 'domainEventStore'
    | 'requestContext'
    | 'positionPlan'
    | 'auditService'
    | 'customFields'
  >,
  dto: CreateWorkshopOrderDto,
  generateOrderNumber: (tx: Prisma.TransactionClient) => Promise<string>,
  expectedSiteId?: string,
  omitIntakeValues = false,
  requireCompleteCustomer = true,
): Promise<WorkshopOrderWithRelations & { bill_to_source?: PayerSource }> {
  const tenantId = await services.tenantContext.getTenantId();
  const siteId = await authorizeAndResolveCreateSite(
    services,
    dto,
    expectedSiteId,
  );
  const purpose = dto.purpose ?? WorkshopOrderPurpose.CUSTOMER_REPAIR;
  const isScheduled = dto.status === WorkshopOrderStatus.SCHEDULED;

  validateCreateOrderInput(dto, isScheduled, omitIntakeValues);
  const { vehicle, customer } = await validateCreatePrerequisites(
    services.prisma,
    tenantId,
    dto,
    purpose,
    requireCompleteCustomer,
  );

  const payer = await resolveOrderPayer(
    services.prisma,
    tenantId,
    dto,
    customer,
  );

  const authUser =
    customer &&
    (isCustomerBlockedForAction(customer.block_level, 'ORDERS') ||
      dto.overrideCustomerBlock ||
      dto.blockOverrideReason !== undefined)
      ? services.tenantContext.getAuthenticatedUser()
      : undefined;

  if (customer) {
    await assertCustomerNotBlocked({
      customer,
      action: 'ORDERS',
      override: {
        overrideCustomerBlock: dto.overrideCustomerBlock,
        blockOverrideReason: dto.blockOverrideReason,
      },
      userRole: authUser?.role,
      userId: authUser?.userId,
      targetEntityType: 'WorkshopOrder',
      targetEntityId: customer.id,
    });
  }

  const existingPickerlOrder = await findPickerlDuplicate(
    services.prisma,
    tenantId,
    siteId,
    dto,
  );
  if (existingPickerlOrder) {
    await recordBlockedOrderOverride(
      services,
      customer,
      dto,
      authUser,
      existingPickerlOrder.id,
    );
    return existingPickerlOrder;
  }

  await assertNoPickerlOrderAtOtherSite(services, tenantId, siteId, dto);
  const advisors = await resolveCreateAdvisors(services, tenantId, isScheduled);

  // AUT-4283: one invalid value refuses the whole create, before anything is written.
  const customFields =
    dto.custom_fields === undefined
      ? undefined
      : await requireOrderCustomFields(
          services.customFields,
        ).prepareEntityCustomFieldsWrite(
          CustomFieldEntity.WORKSHOP_ORDER,
          {},
          dto.custom_fields,
        );

  // A take-over keeps the payer of the appointment unless the request names one.
  let tookOver = false;
  try {
    const traceId = services.requestContext.getTraceId();
    const positionPlan = services.positionPlan;
    return await services.prisma.$transaction(async (tx) => {
      const created = await executeCreateOrder({
        tx,
        tenantId,
        siteId,
        dto,
        purpose,
        vehicleId: vehicle.id,
        isScheduled,
        scheduleService: services.scheduleService,
        generateOrderNumber,
        domainEventStore: services.domainEventStore,
        traceId,
        billToCustomerId: payer.billToCustomerId,
        ...advisors,
        customFields,
        mergeCustomFields:
          dto.custom_fields === undefined
            ? undefined
            : (client, orderId) =>
                writeTakenOverCustomFields(services, client, {
                  tenantId,
                  siteId,
                  id: orderId,
                  incoming: dto.custom_fields ?? {},
                }),
        afterPromoteScheduledOrder: async (client, orderId) => {
          tookOver = true;
          await positionPlan?.fulfillDeferredReservationsOnIntake(
            client,
            tenantId,
            siteId,
            orderId,
          );
        },
      });

      // AUT-4624: covers a new order and a taken-over appointment; a refusal rolls both back.
      const recordPayerException = await checkPayerBlock({
        db: tx,
        tenantId,
        payerId: created.bill_to_customer_id,
        customerId: created.customer_id,
        orderId: created.id,
        override: dto,
        getUser: () => services.tenantContext.getAuthenticatedUser(),
      });

      // AUT-4907: taking over the appointment releases its work; a new walk-in order has no work yet.
      if (tookOver) {
        await assertWorkshopCreditAcknowledged({
          tx,
          tenantId,
          siteId,
          orderId: created.id,
          reason: dto.creditLimitReason,
          firebaseUid: services.tenantContext.getAuthenticatedUser()?.userId,
          auditService: services.auditService,
        });
      }

      await recordBlockedOrderOverride(
        services,
        customer,
        dto,
        authUser,
        created.id,
        tx,
      );
      await recordPayerException({
        orderId: created.id,
        auditService: services.auditService,
        tx,
        action: AuditLogAction.CREATE,
      });
      return tookOver && payer.source !== 'EXPLICIT'
        ? created
        : { ...created, bill_to_source: payer.source };
    });
  } catch (error) {
    const duplicate = await findPickerlDuplicateAfterConflict(
      services.prisma,
      tenantId,
      siteId,
      dto,
      error,
    );
    if (duplicate) {
      await recordBlockedOrderOverride(
        services,
        customer,
        dto,
        authUser,
        duplicate.id,
      );
      return duplicate;
    }
    throw error;
  }
}
