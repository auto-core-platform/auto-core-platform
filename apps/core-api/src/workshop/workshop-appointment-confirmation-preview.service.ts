import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { WorkshopOrderPurpose, type Prisma } from '@prisma/client';
import { createEmailTranslator } from '../common/i18n/email-i18n.js';
import { resolveCustomerDocumentLanguage } from '../common/i18n/customer-document-language.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  PreviewAppointmentConfirmationDto,
  WorkshopAppointmentMailPreviewDto,
} from './dto/workshop-appointment-mail-preview.dto.js';
import { buildAppointmentConfirmationEmail } from './workshop-appointment-confirmation-email.js';
import {
  APPOINTMENT_ORDER_SELECT,
  appointmentVisit,
  loadAppointmentSeller,
  pickupOfAppointment,
} from './workshop-appointment-mail.load.js';
import type { AppointmentVisit } from './workshop-appointment-mail.js';
import { planBringTime } from './workshop-bring-plan.js';
import { effectiveBringAt } from './workshop-bring-time.js';
import {
  assertBackOfficeRole,
  resolveEstimateScope,
} from './workshop-estimate-scope.js';

type Scope = { tenantId: string; siteId: string };

const EMPTY: WorkshopAppointmentMailPreviewDto = { subject: null, text: null };

/** The confirmation mail of a visit that is still being booked, built like the sent one (AUT-4132). */
@Injectable()
export class WorkshopAppointmentConfirmationPreviewService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
  ) {}

  async preview(
    dto: PreviewAppointmentConfirmationDto,
  ): Promise<WorkshopAppointmentMailPreviewDto> {
    assertBackOfficeRole(
      this.tenantContext,
      'Previewing an appointment confirmation',
    );
    const scope = await resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
    return this.prisma.$transaction(async (tx) => {
      const booking = dto.orderId
        ? await existingBooking(tx, scope, dto.orderId)
        : await newBooking(tx, scope, dto);
      const seller = await loadAppointmentSeller(tx, scope);
      if (!seller || !booking.customer) return EMPTY;
      const start = new Date(dto.startAt);
      const bring = await planBringTime({
        tx,
        ...scope,
        orderId: dto.orderId,
        purpose: booking.purpose,
        start,
        existing: booking.existing,
        request: {
          bringAt: dto.bringAt,
          customerWaits: dto.customerWaits,
          keyDrop: dto.keyDrop,
          allowBringOverLimit: true,
        },
      });
      const columns = 'bring_at' in bring ? bring : booking.existing;
      const built = buildAppointmentConfirmationEmail({
        customer: booking.customer,
        visit: { ...booking.visit, keyDrop: columns?.key_drop },
        workshop: seller.workshop,
        orderNumber:
          booking.orderNumber ?? newOrderNumberLabel(booking, seller),
        startAt: effectiveBringAt({
          bring_at: columns?.bring_at,
          scheduled_start_at: start,
        }),
        pickupAt: pickupOfAppointment({
          pickup_promised_at: dto.pickupPromisedAt
            ? new Date(dto.pickupPromisedAt)
            : booking.pickupPromisedAt,
          scheduled_start_at: start,
        }),
        timeZone: seller.timeZone,
        tenantDefaultLocale: seller.locale,
      });
      return built.ok
        ? { subject: built.draft.subject, text: built.draft.text }
        : EMPTY;
    });
  }
}

type Booking = {
  orderNumber: string | null;
  purpose: WorkshopOrderPurpose;
  customer: Prisma.WorkshopOrderGetPayload<{
    select: typeof APPOINTMENT_ORDER_SELECT;
  }>['customer'];
  visit: AppointmentVisit;
  existing: Parameters<typeof planBringTime>[0]['existing'];
  pickupPromisedAt: Date | null;
};

async function existingBooking(
  tx: Prisma.TransactionClient,
  scope: Scope,
  orderId: string,
): Promise<Booking> {
  const order = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: scope.tenantId, site_id: scope.siteId },
    select: {
      ...APPOINTMENT_ORDER_SELECT,
      purpose: true,
      bring_at_manual: true,
      customer_waits: true,
    },
  });
  if (!order) throw new NotFoundException('Workshop order not found');
  return {
    orderNumber: order.order_number,
    purpose: order.purpose,
    customer: order.customer,
    visit: appointmentVisit(order),
    existing: order,
    pickupPromisedAt: order.pickup_promised_at,
  };
}

async function newBooking(
  tx: Prisma.TransactionClient,
  scope: Scope,
  dto: PreviewAppointmentConfirmationDto,
): Promise<Booking> {
  if (!dto.vehicleId) {
    throw new BadRequestException('orderId or vehicleId is required');
  }
  const vehicle = await tx.vehicle.findFirst({
    where: { id: dto.vehicleId, tenant_id: scope.tenantId },
    select: {
      make: true,
      model: true,
      plate: true,
      customer: APPOINTMENT_ORDER_SELECT.customer,
    },
  });
  if (!vehicle) throw new NotFoundException('Vehicle not found');
  const type = dto.appointmentTypeId
    ? await tx.workshopAppointmentType.findFirst({
        where: { id: dto.appointmentTypeId, tenant_id: scope.tenantId },
        select: { name: true },
      })
    : null;
  return {
    orderNumber: null,
    purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
    customer: vehicle.customer,
    visit: {
      orderId: 'preview',
      vehicle,
      reportedIssue: dto.reportedIssue,
      taskTitles: type ? [type.name] : [],
    },
    existing: null,
    pickupPromisedAt: null,
  };
}

/** A new order has no number yet; the preview says so instead of inventing one. */
function newOrderNumberLabel(
  booking: Booking,
  seller: { locale: 'de' | 'en' },
): string {
  const language = resolveCustomerDocumentLanguage(
    { preferred_language: booking.customer?.preferred_language ?? null },
    seller.locale,
  );
  return createEmailTranslator(language)(
    'customer.appointmentDetails.newOrderNumber',
  );
}
