import {
  ConflictException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  PaymentMethod,
  PaymentStatus,
  Prisma,
  VehicleSaleStatus,
  VehicleTradeInRevaluationStatus,
} from '@prisma/client';
import { computeInvoiceBalance } from '../../finance/receivables/invoice-balance.js';
import { isInvoiceSnapshotV2 } from '../../invoices/invoice-snapshot-v2.validation.js';
import { TypstRenderer } from '../../pdf-typst/typst-renderer.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { VEHICLE_SALE_TRADE_IN_LOAN_AMOUNT_UNKNOWN } from '../loan/vehicle-loan.queries.js';
import {
  loanAmountMissing,
  loanSplit,
} from './trade-in-revaluation.helpers.js';
import { loadTradeInSale } from './trade-in-revaluation.query.js';
import { TradeInRevaluationService } from './trade-in-revaluation.service.js';
import {
  buildTradeInStatementDocument,
  type TradeInStatementFacts,
} from './trade-in-statement.document.js';

/** AUT-4602: the statement of the new open amount, rendered on demand; nothing is stored. */
@Injectable()
export class TradeInStatementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly revaluations: TradeInRevaluationService,
    private readonly renderer: TypstRenderer,
  ) {}

  async render(saleId: string): Promise<{ pdf: Buffer; filename: string }> {
    const scope = await this.revaluations.scope();
    const facts = await this.facts(scope, saleId);
    const pdf = await this.renderer.render({
      tenantId: scope.tenantId,
      ...buildTradeInStatementDocument(scope.tenantId, facts),
    });
    return { pdf, filename: `Aufstellung-${facts.invoiceNumber}.pdf` };
  }

  async facts(
    scope: Awaited<ReturnType<TradeInRevaluationService['scope']>>,
    saleId: string,
  ): Promise<TradeInStatementFacts> {
    const { sale, purchase: current } = await loadTradeInSale(
      this.prisma,
      scope,
      saleId,
    );
    const where = { tenant_id: scope.tenantId };
    const change = await this.prisma.vehicleTradeInRevaluation.findFirst({
      where: {
        ...where,
        vehicle_sale_id: saleId,
        status: VehicleTradeInRevaluationStatus.APPLIED,
        invoiced: true,
      },
      orderBy: [{ applied_at: 'desc' }, { id: 'desc' }],
      include: {
        vehicle_purchase: {
          include: { loan: { select: { bank: true, amount: true } } },
        },
      },
    });
    const invoice = await this.findInvoice(scope.tenantId, sale.invoice?.id);
    const snapshot = invoice?.snapshot;
    if (
      sale.status !== VehicleSaleStatus.INVOICED ||
      !change ||
      !isInvoiceSnapshotV2(snapshot)
    ) {
      throw noStatement();
    }
    if (loanAmountMissing(current)) {
      throw new UnprocessableEntityException({
        code: VEHICLE_SALE_TRADE_IN_LOAN_AMOUNT_UNKNOWN,
        message: 'The loan amount of the trade-in car is not known yet.',
      });
    }
    const balance = computeInvoiceBalance(sale.invoice!);
    const offset = await this.prisma.payment.aggregate({
      where: {
        ...where,
        invoice_id: sale.invoice!.id,
        method: PaymentMethod.TRADE_IN_OFFSET,
        status: PaymentStatus.SETTLED,
      },
      _sum: { amount: true },
    });
    const value = offset._sum.amount ?? new Prisma.Decimal(0);
    const purchase = change.vehicle_purchase;
    return {
      invoiceNumber: sale.invoice!.invoice_number ?? '',
      invoiceDate: invoice!.date.toISOString().slice(0, 10),
      statementDate: new Date(),
      dealer: snapshot.seller.name,
      customer: customerName(snapshot.customer),
      vehicle: `${purchase.year} ${purchase.make} ${purchase.model} · ${purchase.vin ?? ''}`,
      invoiceTotal: balance.gross.toFixed(2),
      printedValue: printedTradeInValue(snapshot),
      agreedValue: value.toFixed(2),
      otherPayments: balance.paid.sub(value).toFixed(2),
      openAmount: balance.outstanding.toFixed(2),
      reason: change.reason,
      loan: agreedLoanSplit(purchase, change.new_value),
    };
  }

  private findInvoice(tenantId: string, invoiceId: string | undefined) {
    if (!invoiceId) return null;
    return this.prisma.invoice.findFirst({
      where: { tenant_id: tenantId, id: invoiceId },
      select: { date: true, snapshot: true },
    });
  }
}

function noStatement(): ConflictException {
  return new ConflictException({
    code: 'VEHICLE_TRADE_IN_VALUE_NOT_CHANGEABLE',
    message: 'There is no changed trade-in value on this invoice.',
  });
}

function customerName(customer: {
  company_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
}): string {
  return (
    customer.company_name ||
    `${customer.first_name} ${customer.last_name}`.trim()
  );
}

function printedTradeInValue(snapshot: {
  in_kind_offset?: { amount: string } | null;
}): string {
  return snapshot.in_kind_offset?.amount ?? '0.00';
}

/** A trade-in that was taken out has no value left to split with the bank. */
function agreedLoanSplit(
  purchase: Parameters<typeof loanSplit>[0],
  value: Prisma.Decimal,
) {
  return value.gt(0) ? loanSplit(purchase, value) : null;
}
