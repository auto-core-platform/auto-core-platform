import {
  BadRequestException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InvoiceStatus, InvoiceTaxMode, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  loadTenantDefaultLocale,
  resolveCustomerDocumentLanguage,
} from '../common/i18n/customer-document-language.js';
import { createPdfTranslator } from '../common/i18n/pdf-i18n.js';
import { assertCustomerNotBlocked } from '../customer/customer-block.helpers.js';
import { assertEInvoiceIssuanceAllowed } from '../e-invoice/e-invoice-issuance.gate.js';
import { computeInvoiceBalance } from '../finance/receivables/invoice-balance.js';
import {
  DOWN_PAYMENT_E_INVOICE_UNSUPPORTED,
  DOWN_PAYMENT_EXCEEDS_TOTAL,
  DOWN_PAYMENT_MONEY_STATUSES,
  openDownPaymentWhere,
  receivedMoney,
  type DownPaymentSource,
} from '../invoices/down-payment-settlement.js';
import { altteilVatText } from '../invoices/core-lines.js';
import { coreTax } from '../invoices/invoice-snapshot-v2.js';
import { InvoiceSnapshotCommitService } from '../invoices/invoice-snapshot-commit.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { generateInvoiceNumber } from '../sales/helpers/invoice-number.helpers.js';
import { SiteContextService } from '../site/site-context.service.js';
import { settleSalePartPayments } from '../vehicle-stock/vehicle-sale-deposit-settlement.js';
import {
  downPaymentLines,
  requestedGross,
  splitByRate,
  splitRest,
  type DownPaymentPart,
} from './down-payment-amount.js';
import {
  loadDownPaymentOrder,
  type DownPaymentOrder,
} from './down-payment-source.js';
import type {
  CreateDownPaymentDto,
  DownPaymentDto,
  DownPaymentListDto,
  DownPaymentSourceDto,
} from './dto/down-payment.dto.js';

export const DOWN_PAYMENT_AMOUNT_INVALID = 'DOWN_PAYMENT_AMOUNT_INVALID';

const sum = (values: Prisma.Decimal[]) =>
  values.reduce((total, value) => total.add(value), new Prisma.Decimal(0));

/** Exactly one of the three orders. */
function sourceOf(input: DownPaymentSourceDto): DownPaymentSource {
  const sources: DownPaymentSource[] = [
    ...(input.salesOrderId ? [{ sales_order_id: input.salesOrderId }] : []),
    ...(input.workshopOrderId
      ? [{ workshop_order_id: input.workshopOrderId }]
      : []),
    ...(input.vehicleSaleId ? [{ vehicle_sale_id: input.vehicleSaleId }] : []),
  ];
  if (sources.length !== 1) {
    throw new BadRequestException('Name exactly one order.');
  }
  return sources[0];
}

const identityOf = (source: DownPaymentSource) => ({
  sales_order_id: null,
  workshop_order_id: null,
  vehicle_sale_id: null,
  ...source,
});

/** The asked amount, or the reservation deposit when none is named; never more than the order is worth. */
function downPaymentGross(
  order: DownPaymentOrder,
  dto: CreateDownPaymentDto,
  alreadyAsked: Prisma.Decimal,
): { gross: Prisma.Decimal; fromDeposit: boolean; completes: boolean } {
  const total = sum(order.rates.map((part) => part.gross));
  const asked = requestedGross(dto, total);
  const gross = asked ?? order.deposit?.amount ?? null;
  if (!gross || gross.lte(0)) {
    throw new UnprocessableEntityException({
      code: DOWN_PAYMENT_AMOUNT_INVALID,
      message: 'Enter an amount or a percentage above zero.',
    });
  }
  if (alreadyAsked.add(gross).gt(total)) {
    throw new UnprocessableEntityException({
      code: DOWN_PAYMENT_EXCEEDS_TOTAL,
      message:
        'The down payments would be higher than the order. Add the order lines first or lower the amount.',
    });
  }
  return {
    gross,
    fromDeposit: asked === null,
    completes: alreadyAsked.add(gross).eq(total),
  };
}

type AskedLine = {
  tax_rate: Prisma.Decimal;
  unit_price: Prisma.Decimal;
  gross_unit_price: Prisma.Decimal | null;
  core_value_net: Prisma.Decimal | null;
};

/** What a down payment invoice already asked for, per line. */
function askedPart(line: AskedLine): DownPaymentPart {
  const core = coreTax(line.core_value_net, line.tax_rate);
  return {
    rate: line.tax_rate,
    gross: (line.gross_unit_price ?? line.unit_price).add(core),
    net: line.unit_price,
    coreTax: core,
  };
}

/** The one that completes the order takes what is left; `taken` names the earlier parts for it. */
function partsOf(
  order: DownPaymentOrder,
  gross: Prisma.Decimal,
  taken: DownPaymentPart[] | null,
): DownPaymentPart[] {
  const rest = taken && splitRest(order.rates, taken);
  return rest ?? splitByRate(gross, order.rates);
}

/** The margin VAT contained in this part of the sale price (AT: 4,800 sold, 3,600 bought, 2,400 down: 100). */
function marginShare(order: DownPaymentOrder, gross: Prisma.Decimal) {
  if (!order.margin) return undefined;
  const total = sum(order.rates.map((part) => part.gross));
  return {
    ...order.margin,
    margin_tax: new Prisma.Decimal(order.margin.margin_tax)
      .mul(gross)
      .div(total)
      .toFixed(2),
  };
}

function invoiceLines(
  tenantId: string,
  order: DownPaymentOrder,
  parts: DownPaymentPart[],
  description: string,
) {
  const margin = order.taxMode === InvoiceTaxMode.MARGIN_SCHEME;
  return downPaymentLines(parts, margin).map((line) => ({
    tenant_id: tenantId,
    description: line.core_value_net
      ? altteilVatText(line.core_value_net, null)
      : description,
    quantity: new Prisma.Decimal(1),
    ...line,
    ...order.revenueGroup,
  }));
}

@Injectable()
export class DownPaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly snapshotCommit: InvoiceSnapshotCommitService,
    private readonly auditService: AuditService,
  ) {}

  async list(query: DownPaymentSourceDto): Promise<DownPaymentListDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    const rows = await this.prisma.invoiceDownPayment.findMany({
      where: {
        tenant_id: tenantId,
        ...sourceOf(query),
        invoice: { site_id: { in: siteIds } },
      },
      include: {
        invoice: {
          include: {
            payments: {
              where: { status: { in: DOWN_PAYMENT_MONEY_STATUSES } },
              select: { amount: true, status: true },
            },
          },
        },
        settled_invoice: {
          select: { invoice_number: true, fully_credited_at: true },
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return {
      items: rows.map((row): DownPaymentDto => {
        const deducted =
          row.settled_invoice && !row.settled_invoice.fully_credited_at;
        const cancelled =
          row.invoice.fully_credited_at !== null ||
          row.invoice.status === InvoiceStatus.CANCELLED;
        const margin = row.invoice.tax_mode === InvoiceTaxMode.MARGIN_SCHEME;
        return {
          id: row.id,
          invoiceId: row.invoice_id,
          number: row.invoice.invoice_number!,
          date: row.invoice.date.toISOString().slice(0, 10),
          // A margin down payment shows no VAT (the internal share stays on the invoice row).
          net: (margin
            ? row.invoice.total_gross
            : row.invoice.total_net
          ).toFixed(2),
          tax: margin ? '0.00' : row.invoice.total_tax.toFixed(2),
          gross: row.invoice.total_gross.toFixed(2),
          received: receivedMoney(row.invoice.payments).toFixed(2),
          paid: computeInvoiceBalance(row.invoice).paid.toFixed(2),
          status: cancelled
            ? 'CANCELLED'
            : deducted
              ? 'DEDUCTED'
              : row.invoice.status === InvoiceStatus.PAID
                ? 'PAID'
                : 'OPEN',
          deductedOnNumber: deducted
            ? row.settled_invoice!.invoice_number
            : null,
        };
      }),
    };
  }

  async create(dto: CreateDownPaymentDto): Promise<DownPaymentDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const authUser = this.tenantContext.getAuthenticatedUser?.();
    const source = sourceOf(dto);
    const id = await this.prisma.$transaction(async (tx) => {
      const context = await this.snapshotCommit.lockCommitmentContext(
        tx,
        tenantId,
        identityOf(source),
        null,
      );
      const { siteId, legalEntityId } = context.ownership;
      const order = await loadDownPaymentOrder(tx, tenantId, source, siteId);
      const open = await tx.invoiceDownPayment.findMany({
        where: openDownPaymentWhere(tenantId, source),
        include: {
          invoice: {
            select: {
              total_gross: true,
              items: {
                select: {
                  tax_rate: true,
                  unit_price: true,
                  gross_unit_price: true,
                  core_value_net: true,
                },
              },
            },
          },
        },
      });
      const { gross, fromDeposit, completes } = downPaymentGross(
        order,
        dto,
        sum(open.map((row) => row.invoice.total_gross)),
      );
      await assertCustomerNotBlocked({
        customer: order.customer,
        action: 'INVOICING',
        userRole: authUser?.role,
        userId: authUser?.userId,
        auditService: this.auditService,
        tx,
        targetEntityType: 'Invoice',
        targetEntityId: Object.values<string>(source)[0],
      });

      const locale = resolveCustomerDocumentLanguage(
        order.customer,
        await loadTenantDefaultLocale(tx, tenantId),
      );
      const description = createPdfTranslator(locale)(
        'invoice.downPaymentLine',
        { reference: order.reference },
      );
      const taken = completes
        ? open.flatMap((row) => row.invoice.items.map(askedPart))
        : null;
      const lines = invoiceLines(
        tenantId,
        order,
        partsOf(order, gross, taken),
        description,
      );
      const margin = marginShare(order, gross);
      // A margin invoice shows no VAT, but its row carries the margin VAT like every margin sale.
      const tax = margin
        ? new Prisma.Decimal(margin.margin_tax)
        : gross.sub(sum(lines.map((line) => line.line_total)));
      const date = context.issueDate!;
      // Before a number is allocated (ADR-0054 §4): a down payment invoice cannot be written structured yet.
      const structured = await assertEInvoiceIssuanceAllowed(tx, {
        tenantId,
        legalEntityId,
        customer: order.customer,
        supplyDate: date,
        taxMode: order.taxMode,
      });
      if (structured) {
        throw new UnprocessableEntityException({
          code: DOWN_PAYMENT_E_INVOICE_UNSUPPORTED,
          message:
            'This customer needs an e-invoice. Down payments cannot be one yet.',
        });
      }
      const created = await tx.invoice.create({
        data: {
          tenant_id: tenantId,
          customer_id: order.customer.id,
          vehicle_id: order.vehicle?.id ?? null,
          site_id: siteId,
          legal_entity_id: legalEntityId,
          currency: 'EUR',
          tax_mode: order.taxMode,
          status: InvoiceStatus.FINALIZED,
          invoice_number: null,
          date,
          due_date: date,
          total_net: gross.sub(tax),
          total_tax: tax,
          total_gross: gross,
          items: { create: lines },
        },
        include: { items: { orderBy: { position: 'asc' } } },
      });
      // The row carries no order column; the snapshot reads the order through the in-memory copy.
      const prepared = await this.snapshotCommit.prepareV2Snapshot({
        tx,
        tenantId,
        invoice: {
          ...created,
          ...identityOf(source),
          customer: order.customer,
          vehicle: order.vehicle,
        },
        margin,
        commitmentContext: context,
        lockInvoiceRow: false,
        downPaymentDocument: true,
      });
      const number = await generateInvoiceNumber(tx, tenantId, {
        siteId,
        legalEntityId,
      });
      await tx.invoice.updateMany({
        where: { id: created.id, tenant_id: tenantId },
        data: { invoice_number: number },
      });
      await this.snapshotCommit.persistV2Snapshot(
        tx,
        tenantId,
        created.id,
        prepared,
      );
      const row = await tx.invoiceDownPayment.create({
        data: { tenant_id: tenantId, invoice_id: created.id, ...source },
      });
      if (fromDeposit) {
        await settleSalePartPayments(tx, {
          tenantId,
          invoice: { id: created.id, status: InvoiceStatus.FINALIZED },
          ownership: context.ownership,
          deposit: order.deposit,
          hasPartPayment: false,
          amountDue: gross,
        });
      }
      return row.id;
    });
    const { items } = await this.list(dto);
    return items.find((item) => item.id === id)!;
  }
}
