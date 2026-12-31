import { Injectable, NotFoundException } from '@nestjs/common';
import { LoanerBookingStatus } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type { LoanerChargeInputDto } from './dto/loaner-charge.dto.js';
import {
  createLoanerCharges,
  prepareLoanerCharges,
} from './loaner-charge.helpers.js';
import { LoanerVehiclesAuthorization } from './loaner-vehicles.authorization.js';
import { loanerChargeNotReturnedException } from './loaner.errors.js';

/** Costs of a returned loan that arrive later, e.g. a fine or a toll (AUT-3993). */
@Injectable()
export class LoanerChargesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly authorization: LoanerVehiclesAuthorization,
  ) {}

  private async findBooking(id: string) {
    this.authorization.assertWriteAccess();
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const booking = await this.prisma.loanerBooking.findFirst({
      where: { tenant_id: tenantId, id, loaner_vehicle: { site_id: siteId } },
      select: {
        status: true,
        fuel_out: true,
        fuel_in: true,
        workshop_order_id: true,
        loaner_vehicle: { select: { tank_liters: true } },
      },
    });
    if (!booking) throw new NotFoundException(`Loaner booking ${id} not found`);
    return { tenantId, siteId, booking };
  }

  async list(id: string) {
    const { tenantId } = await this.findBooking(id);
    const rows = await this.prisma.loanerCharge.findMany({
      where: { tenant_id: tenantId, booking_id: id },
      include: {
        fee_line_item: {
          select: {
            workshop_task: {
              select: { workshop_order: { select: { status: true } } },
            },
          },
        },
        fee_sales_order: { select: { invoice: { select: { id: true } } } },
      },
      orderBy: { createdAt: 'asc' },
    });
    return {
      data: rows.map((row) => {
        const onOrder =
          row.fee_line_item &&
          row.fee_line_item.workshop_task.workshop_order.status !== 'CANCELLED';
        let state: 'ORDER' | 'INVOICE' | 'WAIVED' | 'OPEN' = 'OPEN';
        if (row.waived_at) state = 'WAIVED';
        else if (row.fee_sales_order?.invoice) state = 'INVOICE';
        else if (onOrder) state = 'ORDER';
        return {
          id: row.id,
          kind: row.kind,
          description: row.description,
          amountCents: row.amount_cents,
          taxRate: Number(row.tax_rate),
          state,
          attachmentDataUrl: row.attachment_data_url ?? undefined,
          attachmentName: row.attachment_name ?? undefined,
        };
      }),
    };
  }

  async add(id: string, inputs: readonly LoanerChargeInputDto[]) {
    const { tenantId, siteId, booking } = await this.findBooking(id);
    if (
      booking.status !== LoanerBookingStatus.RETURNED ||
      booking.fuel_in === null
    ) {
      throw loanerChargeNotReturnedException();
    }
    const charges = await prepareLoanerCharges(this.prisma, {
      tenantId,
      siteId,
      inputs,
      fuel: {
        tankLiters: booking.loaner_vehicle.tank_liters,
        fuelOut: booking.fuel_out,
        fuelIn: booking.fuel_in,
      },
    });
    return this.prisma.$transaction((tx) =>
      createLoanerCharges(tx, {
        tenantId,
        siteId,
        bookingId: id,
        orderId: booking.workshop_order_id,
        charges,
      }),
    );
  }
}
