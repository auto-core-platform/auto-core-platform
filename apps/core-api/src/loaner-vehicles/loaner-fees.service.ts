import { Inject, Injectable } from '@nestjs/common';
import { CostBearer, Prisma, SalesOrderStatus } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { resolveSalesOrderTaxPolicy } from '../sales/helpers/sales-order-update.helpers.js';
import { convertGrossUnitPriceToNet } from '../invoices/invoice-snapshot-v2.js';
import { loanerFeePayerOf } from '../invoices/payer/who-pays.js';
import { canReadCustomerData } from '../permissions/customer-read-access.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SalesOrderService } from '../sales/sales-order/sales-order.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  LOANER_FEE_DESCRIPTION,
  loadLoanerFeeVatRate,
} from '../workshop/workshop-loaner-fee.helpers.js';
import { getLoanerNow } from './loaner-clock.js';
import {
  buildOpenLoanerChargeWhere,
  buildOpenLoanerFeeWhere,
  buildOpenRentalFeeWhere,
} from './loaner-fee.helpers.js';
import { LOANER_NON_TAXABLE_REASON } from './loaner-charge.rules.js';
import { LoanerVehiclesAuthorization } from './loaner-vehicles.authorization.js';
import {
  formatLoanerPeriodBound,
  loanerFeeNotCustomerBorneException,
  loanerFeeNotOpenException,
} from './loaner.errors.js';
import { mapLoanerBooking } from './loaner.mapper.js';

const FEE_INCLUDE = {
  customer: {
    select: {
      id: true,
      first_name: true,
      last_name: true,
      company_name: true,
    },
  },
  loaner_vehicle: {
    select: { id: true, display_name: true, site_id: true },
  },
  workshop_order: { select: { id: true, order_number: true } },
  fee_sales_order: { select: { id: true, status: true } },
} as const;

/** The booking with only its charges that are still to be billed. */
const feeInclude = (tenantId: string) => ({
  ...FEE_INCLUDE,
  charges: {
    where: buildOpenLoanerChargeWhere(tenantId),
    include: { fee_sales_order: { select: { id: true, status: true } } },
    orderBy: { createdAt: 'asc' as const },
  },
});

/** Amounts and bearer of one open loan. Further charges are always borne by the customer. */
function describeOpenCost(
  row: {
    fee_quantity_days: number | null;
    fee_unit_price_cents: number | null;
    fee_cost_bearer: CostBearer | null;
    charges: readonly { amount_cents: number }[];
  },
  rentalOpen: boolean,
  withAmounts: boolean,
) {
  const rentalCents = rentalOpen
    ? (row.fee_quantity_days ?? 0) * (row.fee_unit_price_cents ?? 0)
    : 0;
  const costBearer =
    (rentalOpen ? row.fee_cost_bearer : null) ?? CostBearer.CUSTOMER;
  const house = costBearer !== CostBearer.CUSTOMER;
  return {
    costBearer,
    customerBillable: !house || row.charges.length > 0,
    ...(withAmounts && {
      amountCents: row.charges.reduce(
        (sum, charge) => sum + charge.amount_cents,
        rentalCents,
      ),
      // Days the house or the manufacturer bears, apart from the customer's charges.
      ...(house && { houseAmountCents: rentalCents }),
    }),
  };
}

/** The loaner cost that did not go onto a workshop order: list it, invoice it once, or waive it. */
const LOANER_FEE_CREDIT_REASON =
  'Automatic: loaner fee for a use that already happened';

@Injectable()
export class LoanerFeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly authorization: LoanerVehiclesAuthorization,
    private readonly salesOrders: SalesOrderService,
    @Inject(PermissionResolver)
    private readonly permissionResolver?: PermissionResolver,
  ) {}

  private scope() {
    return Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
  }

  async listOpen() {
    this.authorization.assertReadAccess();
    const [tenantId, siteId] = await this.scope();
    const canReadCustomer = await canReadCustomerData(
      this.tenantContext,
      this.permissionResolver,
    );
    const where = buildOpenLoanerFeeWhere(tenantId, siteId);
    const [rows, rentalOpen] = await Promise.all([
      this.prisma.loanerBooking.findMany({
        where,
        include: feeInclude(tenantId),
        orderBy: [{ returned_at: 'asc' }],
      }),
      this.findOpenRentalIds(tenantId, where),
    ]);
    return {
      data: rows.map((row) => {
        const open = rentalOpen.has(row.id);
        return {
          booking: mapLoanerBooking(row, canReadCustomer),
          ...describeOpenCost(row, open, canReadCustomer),
        };
      }),
    };
  }

  /** Which of the open bookings still have their days to bill. */
  private async findOpenRentalIds(
    tenantId: string,
    where: Prisma.LoanerBookingWhereInput,
  ): Promise<Set<string>> {
    const rows = await this.prisma.loanerBooking.findMany({
      where: { AND: [where, buildOpenRentalFeeWhere()], tenant_id: tenantId },
      select: { id: true },
    });
    return new Set(rows.map((row) => row.id));
  }

  private async findOpenOrThrow(tenantId: string, siteId: string, id: string) {
    const row = await this.prisma.loanerBooking.findFirst({
      where: { ...buildOpenLoanerFeeWhere(tenantId, siteId), id },
      include: feeInclude(tenantId),
    });
    if (!row) throw loanerFeeNotOpenException();
    const rentalOpen = await this.findOpenRentalIds(tenantId, {
      tenant_id: tenantId,
      id,
    });
    return { ...row, rentalOpen: rentalOpen.has(row.id) };
  }

  /**
   * One click: a counter-sale order with the open lines and its invoice draft. Lines that already sit on an
   * order (a discarded draft) are invoiced there first; the rest stays open for the next click.
   */
  async createInvoice(id: string): Promise<{ invoiceId: string }> {
    this.authorization.assertWriteAccess();
    const [tenantId, siteId] = await this.scope();
    const booking = await this.findOpenOrThrow(tenantId, siteId, id);
    const rental =
      booking.rentalOpen && booking.fee_cost_bearer === CostBearer.CUSTOMER;
    if (!rental && booking.charges.length === 0) {
      throw loanerFeeNotCustomerBorneException();
    }
    // A discarded draft leaves its order behind: invoice that one again, unless it was cancelled since.
    const placed = [
      rental ? booking.fee_sales_order : null,
      ...booking.charges.map((charge) => charge.fee_sales_order),
    ].find((order) => order && order.status !== SalesOrderStatus.CANCELLED);
    const salesOrderId =
      placed?.id ?? (await this.createFeeSalesOrder(tenantId, booking, rental));
    const invoiceId = await this.invoiceOf(tenantId, salesOrderId);
    await this.markNonTaxableLines(tenantId, invoiceId, booking.charges);
    return { invoiceId };
  }

  private async createFeeSalesOrder(
    tenantId: string,
    booking: Awaited<ReturnType<LoanerFeesService['findOpenOrThrow']>>,
    rental: boolean,
  ): Promise<string> {
    const day = (value: Date) => formatLoanerPeriodBound(value).slice(0, 10);
    const from = booking.handed_over_at ?? booking.planned_from;
    const to = booking.returned_at ?? booking.planned_to;
    // The rate includes VAT and the order stores net, at the loaner fee's VAT rate (AUT-4343).
    const siteId = booking.loaner_vehicle.site_id;
    const net = (cents: number, rate: Prisma.Decimal) =>
      Number(
        convertGrossUnitPriceToNet(new Prisma.Decimal(cents).div(100), rate),
      );
    const items = [];
    if (rental) {
      const [groupRate, policy] = await Promise.all([
        loadLoanerFeeVatRate(this.prisma, tenantId, siteId),
        resolveSalesOrderTaxPolicy(this.prisma, tenantId, siteId),
      ]);
      // A group rate the country does not have is ignored, as on workshop lines.
      const vatRate = policy.allowedRates.includes(groupRate.toNumber())
        ? groupRate
        : new Prisma.Decimal(policy.defaultRate);
      items.push({
        description: `${LOANER_FEE_DESCRIPTION} ${booking.loaner_vehicle.display_name}, ${day(from)}–${day(to)}`,
        quantity: booking.fee_quantity_days ?? 1,
        unit_price: net(booking.fee_unit_price_cents ?? 0, vatRate),
        tax_rate: vatRate.toNumber(),
      });
    }
    for (const charge of booking.charges) {
      items.push({
        description: charge.description,
        quantity: 1,
        unit_price: net(charge.amount_cents, charge.tax_rate),
        tax_rate: Number(charge.tax_rate),
      });
    }
    const order = await this.salesOrders.create({
      customer_id: loanerFeePayerOf(booking).customerId,
      items,
    });
    await this.claimOrder(tenantId, booking, rental, order.id);
    return order.id;
  }

  /** Claims the lines; a parallel request that got here first keeps its order, ours is removed. */
  private async claimOrder(
    tenantId: string,
    booking: Awaited<ReturnType<LoanerFeesService['findOpenOrThrow']>>,
    rental: boolean,
    orderId: string,
  ): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        if (rental) {
          const claimed = await tx.loanerBooking.updateMany({
            where: {
              tenant_id: tenantId,
              id: booking.id,
              fee_sales_order_id: booking.fee_sales_order_id,
              fee_waived_at: null,
            },
            data: { fee_sales_order_id: orderId },
          });
          if (claimed.count === 0) throw loanerFeeNotOpenException();
        }
        for (const charge of booking.charges) {
          const claimed = await tx.loanerCharge.updateMany({
            where: {
              tenant_id: tenantId,
              id: charge.id,
              fee_sales_order_id: charge.fee_sales_order_id,
              waived_at: null,
            },
            data: { fee_sales_order_id: orderId },
          });
          if (claimed.count === 0) throw loanerFeeNotOpenException();
        }
      });
    } catch (error) {
      await this.salesOrders.remove(orderId);
      throw error;
    }
  }

  /** The own account and the reason of a non-taxable line: a sales order cannot carry them. */
  private async markNonTaxableLines(
    tenantId: string,
    invoiceId: string,
    charges: readonly {
      description: string;
      tax_type: string;
      revenue_group_name: string | null;
    }[],
  ): Promise<void> {
    for (const charge of charges) {
      if (charge.tax_type !== 'NON_TAXABLE' || !charge.revenue_group_name) {
        continue;
      }
      const group = await this.prisma.revenueGroup.findFirst({
        where: { tenant_id: tenantId, name: charge.revenue_group_name },
        select: { id: true, name: true },
      });
      await this.prisma.invoiceItem.updateMany({
        where: {
          tenant_id: tenantId,
          invoice_id: invoiceId,
          description: charge.description,
          invoice: { status: 'DRAFT' },
        },
        data: {
          tax_reason: LOANER_NON_TAXABLE_REASON,
          revenue_group_id: group?.id ?? null,
          revenue_group_name: charge.revenue_group_name,
        },
      });
    }
  }

  private async invoiceOf(
    tenantId: string,
    salesOrderId: string,
  ): Promise<string> {
    try {
      // AUT-4520: the fee bills a use that already happened, so the credit limit
      // does not hold it back; going above it is still logged.
      const invoice = await this.salesOrders.createInvoiceFromOrder(
        salesOrderId,
        LOANER_FEE_CREDIT_REASON,
      );
      return invoice.id;
    } catch (error) {
      const existing = await this.prisma.invoice.findFirst({
        where: { tenant_id: tenantId, sales_order_id: salesOrderId },
        select: { id: true },
      });
      if (existing) return existing.id;
      throw error;
    }
  }

  async waive(id: string, reason: string): Promise<{ id: string }> {
    this.authorization.assertWriteAccess();
    const [tenantId, siteId] = await this.scope();
    const booking = await this.findOpenOrThrow(tenantId, siteId, id);
    const waivedAt = getLoanerNow();
    const [rental, charges] = await this.prisma.$transaction([
      this.prisma.loanerBooking.updateMany({
        where: {
          AND: [
            buildOpenLoanerFeeWhere(tenantId, siteId),
            buildOpenRentalFeeWhere(),
          ],
          tenant_id: tenantId,
          id,
        },
        data: { fee_waived_at: waivedAt, fee_waived_reason: reason },
      }),
      this.prisma.loanerCharge.updateMany({
        where: { ...buildOpenLoanerChargeWhere(tenantId), booking_id: id },
        data: { waived_at: waivedAt, waived_reason: reason },
      }),
    ]);
    if (rental.count + charges.count === 0) throw loanerFeeNotOpenException();
    // A discarded draft leaves its order behind; it must not be invoiced after the waiver.
    const drafts = new Set(
      [
        booking.fee_sales_order,
        ...booking.charges.map((c) => c.fee_sales_order),
      ]
        .filter((order) => order?.status === SalesOrderStatus.DRAFT)
        .map((order) => order!.id),
    );
    for (const orderId of drafts) await this.salesOrders.remove(orderId);
    return { id };
  }
}
