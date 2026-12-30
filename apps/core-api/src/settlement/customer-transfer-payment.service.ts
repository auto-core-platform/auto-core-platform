import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { assertBankReconciliationRole } from '../bank-reconciliation/bank-access.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { lockFinanceSettingsAndAssertOpen } from '../finance/fiscal-lock.helpers.js';
import {
  computeInvoiceBalance,
  invoiceBalanceSelect,
} from '../finance/receivables/invoice-balance.js';
import { viennaToday } from '../finance/receivables/receivables-bucket.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { calendarDateInTimeZone } from '../sales/helpers/invoice-number.helpers.js';
import { lockSitesBeforeFinanceSettings } from '../site/document-retarget.helpers.js';
import { SiteContextService } from '../site/site-context.service.js';
import { requireActiveCurrentUser } from '../site/site.authorization.js';
import type {
  CustomerTransferCandidatesDto,
  CustomerTransferResultDto,
  RecordCustomerTransferDto,
  TransferAllocationDto,
} from './dto/customer-transfer-payment.dto.js';
import {
  assertPaymentWarningsConfirmed,
  paymentDateWarnings,
  paymentFieldError,
} from './payment-checks.js';
import {
  SETTLEABLE_INVOICE_STATUSES,
  SETTLEMENT_ERROR_CODES,
} from './settlement.constants.js';
import { openFiscalReceiptWhere } from './settlement-provider.helpers.js';
import {
  bookTransferLine,
  resolveTransferScope,
} from './transfer-payment.booking.js';
import {
  TRANSFER_ERROR_CODES,
  transferBadRequest,
} from './transfer-payment.errors.js';

type Line = { invoiceId: string; amount: Prisma.Decimal };

type Booking = {
  tenantId: string;
  siteId: string;
  customerId: string;
  dto: RecordCustomerTransferDto;
  lines: Line[];
  hash: string;
};

/** Each invoice once, each share positive, and the shares add up to the transfer. */
function toLines(amount: string, allocations: TransferAllocationDto[]): Line[] {
  const lines = allocations
    .map((allocation) => ({
      invoiceId: allocation.invoiceId,
      amount: new Prisma.Decimal(allocation.amount).toDecimalPlaces(2),
    }))
    // A fixed order, so the request hash and the booking do not depend on the order of the client.
    .sort((a, b) => a.invoiceId.localeCompare(b.invoiceId));
  if (new Set(lines.map((line) => line.invoiceId)).size !== lines.length) {
    throw transferBadRequest(
      TRANSFER_ERROR_CODES.TRANSFER_ALLOCATION_INVALID,
      'An invoice may appear only once.',
    );
  }
  if (lines.some((line) => !line.amount.gt(0))) {
    throw transferBadRequest(
      TRANSFER_ERROR_CODES.TRANSFER_AMOUNT_INVALID,
      'Every share must be greater than zero.',
    );
  }
  const total = lines.reduce(
    (sum, line) => sum.plus(line.amount),
    new Prisma.Decimal(0),
  );
  if (!total.equals(new Prisma.Decimal(amount).toDecimalPlaces(2))) {
    throw transferBadRequest(
      TRANSFER_ERROR_CODES.TRANSFER_ALLOCATION_SUM_MISMATCH,
      'The shares do not add up to the amount.',
    );
  }
  return lines;
}

function requestHash(
  customerId: string,
  dto: RecordCustomerTransferDto,
  lines: Line[],
) {
  return createHash('sha256')
    .update(
      JSON.stringify({
        customerId,
        bookingDate: dto.bookingDate,
        reference: dto.reference,
        lines: lines.map((line) => [line.invoiceId, line.amount.toFixed(2)]),
      }),
    )
    .digest('hex');
}

/** One key per payment row, since the key is unique per tenant. */
const lineKey = (idempotencyKey: string, invoiceId: string) =>
  `${idempotencyKey}:${invoiceId}`;

@Injectable()
export class CustomerTransferPaymentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  /** Open invoices of the customer at the active site that can take a transfer. */
  async candidates(customerId: string): Promise<CustomerTransferCandidatesDto> {
    assertBankReconciliationRole(this.tenantContext);
    const { tenantId, siteId } = await this.scope();
    await this.assertCustomer(tenantId, customerId);
    const invoices = await this.prisma.invoice.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        customer_id: customerId,
        status: { in: [...SETTLEABLE_INVOICE_STATUSES] },
      },
      select: {
        ...invoiceBalanceSelect(tenantId),
        id: true,
        invoice_number: true,
        due_date: true,
      },
      orderBy: [{ due_date: 'asc' }, { date_day: 'asc' }, { id: 'asc' }],
    });
    const open = invoices.flatMap((invoice) => {
      const balance = computeInvoiceBalance(invoice);
      return balance.outstanding.gt(0) && balance.pending.isZero()
        ? [{ invoice, outstanding: balance.outstanding }]
        : [];
    });
    const blocked = await this.prisma.payment.findMany({
      where: {
        tenant_id: tenantId,
        invoice_id: { in: open.map(({ invoice }) => invoice.id) },
        ...openFiscalReceiptWhere(tenantId),
      },
      select: { invoice_id: true },
    });
    const blockedIds = new Set(blocked.map((payment) => payment.invoice_id));
    return {
      items: open
        .filter(({ invoice }) => !blockedIds.has(invoice.id))
        .map(({ invoice, outstanding }) => ({
          invoiceId: invoice.id,
          invoiceNumber: invoice.invoice_number,
          dueDate: calendarDateInTimeZone(invoice.due_date, 'Europe/Vienna'),
          outstanding: outstanding.toFixed(2),
        })),
    };
  }

  /** Books all shares in one transaction: either every invoice gets its payment or none does. */
  async record(
    customerId: string,
    dto: RecordCustomerTransferDto,
  ): Promise<CustomerTransferResultDto> {
    assertBankReconciliationRole(this.tenantContext);
    const { tenantId, siteId } = await this.scope();
    if (dto.bookingDate > viennaToday()) {
      throw paymentFieldError(
        TRANSFER_ERROR_CODES.TRANSFER_DATE_IN_FUTURE,
        'bookingDate',
        'The transfer date cannot be in the future.',
      );
    }
    const lines = toLines(dto.amount, dto.allocations);
    const hash = requestHash(customerId, dto, lines);
    const result = { invoiceIds: lines.map((line) => line.invoiceId) };
    const isReplay = () => this.isReplay(tenantId, dto.idempotencyKey, hash);
    if (await isReplay()) return result;
    try {
      await this.book({ tenantId, siteId, customerId, dto, lines, hash });
    } catch (error) {
      // A concurrent request with the same key (double click) may have booked first.
      if (!(await isReplay())) throw error;
    }
    return result;
  }

  private scope() {
    return resolveTransferScope(
      this.prisma,
      this.tenantContext,
      this.siteContext,
    );
  }

  private async assertCustomer(tenantId: string, customerId: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, tenant_id: tenantId },
      select: { id: true },
    });
    if (!customer) throw new NotFoundException('Customer not found');
  }

  private async isReplay(
    tenantId: string,
    idempotencyKey: string,
    hash: string,
  ): Promise<boolean> {
    const booked = await this.prisma.payment.findFirst({
      where: {
        tenant_id: tenantId,
        idempotency_key: { startsWith: lineKey(idempotencyKey, '') },
      },
      select: { request_hash: true },
    });
    if (!booked) return false;
    if (booked.request_hash !== hash) {
      throw new ConflictException({
        code: SETTLEMENT_ERROR_CODES.IDEMPOTENCY_MISMATCH,
        message: 'This idempotency key was already used for another request.',
      });
    }
    return true;
  }

  private async book({
    tenantId,
    siteId,
    customerId,
    dto,
    lines,
    hash,
  }: Booking) {
    await this.assertCustomer(tenantId, customerId);
    const invoices = await this.prisma.invoice.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        customer_id: customerId,
        id: { in: lines.map((line) => line.invoiceId) },
      },
      select: { id: true, date_day: true, legal_entity_id: true },
    });
    if (invoices.length !== lines.length) {
      throw transferBadRequest(
        TRANSFER_ERROR_CODES.TRANSFER_ALLOCATION_INVALID,
        'Every invoice must belong to this customer and location.',
      );
    }
    // The newest invoice decides whether the booking date lies before an invoice.
    const newestInvoiceDay = invoices.reduce(
      (newest, invoice) =>
        invoice.date_day > newest ? invoice.date_day : newest,
      invoices[0].date_day,
    );
    const { id: userId } = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const userRole = this.tenantContext.getAuthenticatedUser()?.role ?? null;
    const legalEntityIds = new Set(
      invoices.map((invoice) => invoice.legal_entity_id),
    );
    await this.prisma.$transaction(async (tx) => {
      await lockSitesBeforeFinanceSettings(tx, tenantId, [siteId]);
      for (const legalEntityId of legalEntityIds) {
        await lockFinanceSettingsAndAssertOpen(
          tx,
          tenantId,
          new Date(dto.bookingDate),
          legalEntityId,
        );
      }
      assertPaymentWarningsConfirmed(
        paymentDateWarnings(dto.bookingDate, newestInvoiceDay),
        dto.confirmWarnings,
      );
      for (const line of lines) {
        await bookTransferLine(tx, {
          tenantId,
          siteId,
          userId,
          userRole,
          invoiceId: line.invoiceId,
          amount: line.amount,
          idempotencyKey: lineKey(dto.idempotencyKey, line.invoiceId),
          requestHash: hash,
          bookingDate: dto.bookingDate,
          reference: dto.reference,
        });
      }
    });
  }
}
