import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  CashRegisterState,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  RegisterOutageKind,
} from '@prisma/client';
import {
  computeInvoiceBalance,
  invoiceBalanceSelect,
} from '../../finance/receivables/invoice-balance.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SETTLEABLE_INVOICE_STATUSES } from '../../settlement/settlement.constants.js';
import { assertSettlementInvoiceSlice } from '../../settlement/settlement-snapshot.validation.js';
import { CashActorService } from '../cash-actor.service.js';
import { CashRegisterSiteService } from '../cash-register-site.service.js';
import type { RegisterPaymentOptionsDto } from './dto/register-payment.dto.js';
import { sumOf } from './payment-allocation.js';
import { canSign } from './register-context.service.js';

const MAX_OPEN_INVOICES = 100;

type Db = Prisma.TransactionClient;

export function paymentInvoiceSelect(tenantId: string) {
  return {
    id: true,
    invoice_number: true,
    date: true,
    status: true,
    tax_mode: true,
    currency: true,
    snapshot: true,
    site_id: true,
    legal_entity_id: true,
    customer_id: true,
    ...invoiceBalanceSelect(tenantId),
  } satisfies Prisma.InvoiceSelect;
}

/** Cash taken before for these invoices, whichever path took it (money laundering reminder). */
export async function earlierCash(
  db: Db,
  tenantId: string,
  invoiceIds: string[],
): Promise<Map<string, Prisma.Decimal>> {
  const rows = await db.payment.findMany({
    where: {
      tenant_id: tenantId,
      invoice_id: { in: invoiceIds },
      method: PaymentMethod.CASH,
      status: {
        in: [
          PaymentStatus.PENDING,
          PaymentStatus.SETTLED,
          PaymentStatus.SETTLED_EXTERNAL,
        ],
      },
    },
    select: { invoice_id: true, amount: true },
  });
  return new Map(
    invoiceIds.map((id) => [
      id,
      sumOf(
        rows.filter((row) => row.invoice_id === id).map((row) => row.amount),
      ),
    ]),
  );
}

/** AUT-4489: what the cashier can choose for the invoice they started from. */
@Injectable()
export class RegisterPaymentOptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sites: CashRegisterSiteService,
    private readonly actors: CashActorService,
  ) {}

  async options(
    siteId: string,
    invoiceId: string,
  ): Promise<RegisterPaymentOptionsDto> {
    const { tenantId, site } = await this.sites.loadSite(siteId);
    const first = await this.prisma.invoice.findFirst({
      where: { id: invoiceId, tenant_id: tenantId, site_id: siteId },
      select: {
        customer_id: true,
        legal_entity_id: true,
        customer: {
          select: {
            company_name: true,
            first_name: true,
            last_name: true,
            email: true,
          },
        },
      },
    });
    if (!first) throw new NotFoundException('Invoice not found');
    const invoices = await this.prisma.invoice.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        customer_id: first.customer_id,
        legal_entity_id: first.legal_entity_id,
        status: { in: [...SETTLEABLE_INVOICE_STATUSES] },
      },
      orderBy: [{ date: 'asc' }, { id: 'asc' }],
      take: MAX_OPEN_INVOICES,
      select: paymentInvoiceSelect(tenantId),
    });
    const open = invoices.filter((invoice) =>
      this.payable(invoice, site.legal_entity),
    );
    // The invoice the cashier came from is first.
    open.sort(
      (a, b) => Number(b.id === invoiceId) - Number(a.id === invoiceId),
    );
    const cash = await earlierCash(
      this.prisma,
      tenantId,
      open.map((invoice) => invoice.id),
    );
    return {
      registers: await this.registers(tenantId, siteId),
      customerName:
        first.customer.company_name ||
        [first.customer.first_name, first.customer.last_name]
          .filter(Boolean)
          .join(' '),
      customerEmail: first.customer.email,
      invoices: open.map((invoice) => ({
        id: invoice.id,
        number: invoice.invoice_number ?? '',
        date: invoice.date.toISOString(),
        outstanding: computeInvoiceBalance(invoice).outstanding.toFixed(2),
        cashPaid: (cash.get(invoice.id) ?? new Prisma.Decimal(0)).toFixed(2),
      })),
    };
  }

  private payable(
    invoice: Prisma.InvoiceGetPayload<{
      select: ReturnType<typeof paymentInvoiceSelect>;
    }>,
    entity: Parameters<typeof assertSettlementInvoiceSlice>[1],
  ): boolean {
    const balance = computeInvoiceBalance(invoice);
    if (balance.outstanding.lte(0) || balance.pending.gt(0)) return false;
    try {
      assertSettlementInvoiceSlice(invoice as never, entity, {
        cashRegister: true,
      });
      return true;
    } catch (error) {
      if (error instanceof UnprocessableEntityException) return false;
      throw error;
    }
  }

  /** The registers of the site that can sign and that this person may take money at. */
  async registers(tenantId: string, siteId: string) {
    const registers = await this.prisma.cashRegister.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        state: { not: CashRegisterState.DECOMMISSIONED },
      },
      orderBy: [{ createdAt: 'asc' }, { name: 'asc' }],
      include: {
        users: { select: { user_id: true } },
        outages: {
          where: {
            kind: {
              in: [RegisterOutageKind.TSE, RegisterOutageKind.PROVIDER],
            },
            ended_at: null,
          },
          take: 1,
          select: { id: true },
        },
      },
    });
    // Only registers this person may take money at (the list is empty or names them).
    const userId = await this.actors.currentUserId(tenantId);
    const mine = registers.filter(
      (register) =>
        register.users.length === 0 ||
        register.users.some((entry) => entry.user_id === userId),
    );
    return mine.filter(canSign).map((register) => ({
      id: register.id,
      name: register.name,
      country: register.country,
      testEnvironment: register.env === 'TEST',
      tseDown: register.outages.length > 0,
    }));
  }
}
