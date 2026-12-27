import { Injectable, NotFoundException } from '@nestjs/common';
import {
  AuditLogAction,
  Prisma,
  VehiclePurchasePaymentMethod,
  VehiclePurchaseSellerType,
} from '@prisma/client';
import { AuditService } from '../../audit/audit.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { lockFinanceSettingsAndAssertOpen } from '../../finance/fiscal-lock.helpers.js';
import { viennaToday } from '../../finance/receivables/receivables-bucket.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { requireCancelReason } from '../../purchase/purchase-invoice-payment.helpers.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { requireActiveCurrentUser } from '../../site/site.authorization.js';
import {
  bookInvoiceOffset,
  listOffsetInvoices,
  reverseInvoiceOffset,
  type OffsetScope,
} from './vehicle-payable-offset.js';
import {
  VEHICLE_PAYABLE_ERROR_CODES,
  allowedPaymentMethods,
  rejectPayment,
  resolvePayment,
  summarizePayable,
  type PaymentRequest,
} from './vehicle-payable.helpers.js';
import {
  expectsSupplierBill,
  includedVat,
} from '../bills/vehicle-purchase-bill.helpers.js';
import { loadSiteVatRate } from '../vehicle-sale-vat.js';
import {
  toPayableBill,
  toPayableContract,
  toPayableLoan,
  toPayablePayments,
  toPayableRow,
} from './vehicle-payable.mapper.js';
import {
  isBookedAsBill,
  loadBilledSellerInvoiceKeys,
  loadPayablePurchases,
  lockPurchaseRow,
  type PayablePurchase,
} from './vehicle-payable.queries.js';

const DEFAULT_PAGE_SIZE = 10;

type Scope = { tenantId: string; siteIds: string[] };
type Db = Prisma.TransactionClient | PrismaService;

/** Payables of received vehicle purchases (AUT-4417): list, payments, offset and their cancellation. */
@Injectable()
export class VehiclePayableService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly audit: AuditService,
  ) {}

  private async scope(): Promise<Scope> {
    const [tenantId, siteIds] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.listAuthorizedSiteIds(),
    ]);
    return { tenantId, siteIds };
  }

  /** The scope of a write and the active user who does it. */
  private async actor() {
    const scope = await this.scope();
    const { id: userId } = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      scope.tenantId,
    );
    return { scope, userId };
  }

  /** One write on a payable: a transaction that holds the lock of its purchase. */
  private async writeLocked(
    id: string,
    now: Date,
    apply: (write: {
      tx: Prisma.TransactionClient;
      scope: Scope;
      userId: string;
      purchase: PayablePurchase;
    }) => Promise<void>,
  ): Promise<void> {
    const { scope, userId } = await this.actor();
    await this.prisma.$transaction(async (tx) => {
      const purchase = await this.lock(tx, scope, id, now);
      await apply({ tx, scope, userId, purchase });
    });
  }

  async list(
    query: { status?: 'open' | 'all'; page?: number; pageSize?: number },
    now = new Date(),
  ) {
    const scope = await this.scope();
    const purchases = await loadPayablePurchases(this.prisma, scope);
    const keys = await loadBilledSellerInvoiceKeys(
      this.prisma,
      scope.tenantId,
      purchases,
    );
    const rows = purchases.map((purchase) =>
      toPayableRow(purchase, isBookedAsBill(keys, purchase), now),
    );
    let open = new Prisma.Decimal(0);
    let overdue = new Prisma.Decimal(0);
    let openCount = 0;
    for (const row of rows) {
      if (row.status !== 'OPEN') continue;
      open = open.plus(row.open_amount);
      openCount += 1;
      if (row.is_overdue) overdue = overdue.plus(row.open_amount);
    }
    const listed =
      query.status === 'all'
        ? rows
        : rows.filter(
            (row) => row.status === 'OPEN' || row.status === 'REFUND_DUE',
          );
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
    return {
      data: listed.slice((page - 1) * pageSize, page * pageSize),
      meta: {
        total: listed.length,
        page,
        pageSize,
        pageCount: Math.ceil(listed.length / pageSize),
      },
      summary: {
        open_amount: open.toFixed(2),
        open_count: openCount,
        overdue_amount: overdue.toFixed(2),
      },
    };
  }

  async findOne(id: string, now = new Date()) {
    const scope = await this.scope();
    const purchase = await this.load(this.prisma, scope, id);
    const keys = await loadBilledSellerInvoiceKeys(
      this.prisma,
      scope.tenantId,
      [purchase],
    );
    const bookedAsBill = isBookedAsBill(keys, purchase);
    const row = toPayableRow(purchase, bookedAsBill, now);
    const methods = await this.methodsFor(scope.tenantId, purchase);
    const offsetScope =
      Number(row.seller_open_amount) > 0 && methods.includes('OFFSET')
        ? await this.offsetScope(this.prisma, scope, purchase)
        : null;
    const canEnterBill =
      !bookedAsBill && !purchase.supplier_bill && expectsSupplierBill(purchase);
    return {
      ...row,
      payments: toPayablePayments(purchase),
      offset_invoices: offsetScope
        ? await listOffsetInvoices(this.prisma, offsetScope)
        : [],
      methods: Number(row.seller_open_amount) > 0 ? methods : [],
      contract: toPayableContract(purchase),
      bill: toPayableBill(purchase),
      can_enter_bill: canEnterBill,
      included_vat: canEnterBill
        ? await this.includedVatOf(scope.tenantId, purchase)
        : null,
      open_loan: toPayableLoan(purchase),
    };
  }

  private async includedVatOf(
    tenantId: string,
    purchase: PayablePurchase,
  ): Promise<string> {
    const rate = await loadSiteVatRate(
      this.prisma,
      tenantId,
      purchase.site_id!,
    );
    return includedVat(
      purchase.purchase_price,
      purchase.tax_basis,
      rate,
    ).toFixed(2);
  }

  async record(id: string, request: PaymentRequest, now = new Date()) {
    await this.writeLocked(id, now, async ({ tx, scope, userId, purchase }) => {
      const keys = await loadBilledSellerInvoiceKeys(tx, scope.tenantId, [
        purchase,
      ]);
      const summary = summarizePayable(
        purchase,
        isBookedAsBill(keys, purchase),
        now,
      );
      if (summary.status !== 'OPEN') {
        rejectPayment(
          VEHICLE_PAYABLE_ERROR_CODES.NOT_PAYABLE,
          'This purchase has no open amount.',
        );
      }
      if (summary.amountUnknown) {
        rejectPayment(
          VEHICLE_PAYABLE_ERROR_CODES.LOAN_AMOUNT_UNKNOWN,
          'The loan amount of the bank is not known yet.',
        );
      }
      // AUT-4601: the seller gets at most their own part; the loan goes to the bank.
      const payment = resolvePayment(request, {
        open: summary.sellerOpen,
        allowed: await this.methodsFor(scope.tenantId, purchase, tx),
        today: viennaToday(now),
      });
      const offsetScope = await this.offsetScope(tx, scope, purchase);
      await lockFinanceSettingsAndAssertOpen(
        tx,
        scope.tenantId,
        payment.paidAt,
        offsetScope.legalEntityId,
      );
      const invoicePaymentId =
        request.method === VehiclePurchasePaymentMethod.OFFSET
          ? await this.offset(tx, offsetScope, request.invoiceId, {
              amount: payment.amount,
              paidAt: payment.paidAt,
              userId,
              purchaseNumber: purchase.purchase_number,
            })
          : null;
      const created = await tx.vehiclePurchasePayment.create({
        data: {
          tenant_id: scope.tenantId,
          vehicle_purchase_id: purchase.id,
          paid_at: payment.paidAt,
          method: request.method,
          amount: payment.amount,
          receipt_number: payment.receiptNumber,
          note: payment.note,
          invoice_payment_id: invoicePaymentId,
          recorded_by_user_id: userId,
        },
      });
      await this.recordAudit(tx, AuditLogAction.CREATE, userId, purchase.id, {
        payment_id: created.id,
        method: request.method,
        amount: payment.amount.toFixed(2),
      });
    });
    return this.findOne(id, now);
  }

  /** AUT-4601: the payment to the bank, entered by hand. ACP moves no money. */
  async payBank(id: string, paidAt: string, now = new Date()) {
    await this.writeLocked(id, now, async ({ tx, scope, userId, purchase }) => {
      const { loan } = purchase;
      if (!loan?.amount) {
        rejectPayment(
          VEHICLE_PAYABLE_ERROR_CODES.LOAN_NOT_RECORDED,
          'Record the open financing with its amount first.',
        );
      }
      if (
        purchase.payments.some((entry) => entry.to_bank && !entry.cancelled_at)
      ) {
        rejectPayment(
          VEHICLE_PAYABLE_ERROR_CODES.BANK_ALREADY_PAID,
          'The bank is already paid.',
        );
      }
      if (purchase.payable_cancelled_at) {
        rejectPayment(
          VEHICLE_PAYABLE_ERROR_CODES.NOT_PAYABLE,
          'This purchase has no open amount.',
        );
      }
      const day = paidAt.slice(0, 10);
      if (day > viennaToday(now)) {
        rejectPayment(
          VEHICLE_PAYABLE_ERROR_CODES.DATE_INVALID,
          'The payment date must not be in the future.',
        );
      }
      const date = new Date(`${day}T00:00:00.000Z`);
      const { legalEntityId } = await this.offsetScope(tx, scope, purchase);
      await lockFinanceSettingsAndAssertOpen(
        tx,
        scope.tenantId,
        date,
        legalEntityId,
      );
      const created = await tx.vehiclePurchasePayment.create({
        data: {
          tenant_id: scope.tenantId,
          vehicle_purchase_id: purchase.id,
          paid_at: date,
          method: VehiclePurchasePaymentMethod.BANK_TRANSFER,
          to_bank: true,
          amount: loan.amount,
          note: `${loan.bank}, ${loan.contract_number}`,
          recorded_by_user_id: userId,
        },
      });
      await this.recordAudit(tx, AuditLogAction.CREATE, userId, purchase.id, {
        payment_id: created.id,
        to_bank: true,
        amount: loan.amount.toFixed(2),
      });
    });
    return this.findOne(id, now);
  }

  async cancelPayment(
    id: string,
    paymentId: string,
    reason: string,
    now = new Date(),
  ) {
    const trimmed = requireCancelReason(reason);
    const { scope, userId } = await this.actor();
    await this.prisma.$transaction(async (tx) => {
      const purchase = await this.lock(tx, scope, id, now);
      const payment = purchase.payments.find((entry) => entry.id === paymentId);
      if (!payment)
        throw new NotFoundException({
          code: 'VEHICLE_PAYABLE_PAYMENT_NOT_FOUND',
          message: 'Payment not found',
        });
      const claimed = await tx.vehiclePurchasePayment.updateMany({
        where: {
          id: paymentId,
          tenant_id: scope.tenantId,
          cancelled_at: null,
        },
        data: {
          cancelled_at: now,
          cancelled_by_user_id: userId,
          cancel_reason: trimmed,
        },
      });
      if (claimed.count === 0) {
        rejectPayment(
          VEHICLE_PAYABLE_ERROR_CODES.ALREADY_CANCELLED,
          'The payment is already cancelled.',
        );
      }
      await lockFinanceSettingsAndAssertOpen(
        tx,
        scope.tenantId,
        payment.paid_at,
        (await this.offsetScope(tx, scope, purchase)).legalEntityId,
      );
      if (payment.invoice_payment_id) {
        await reverseInvoiceOffset(
          tx,
          scope.tenantId,
          payment.invoice_payment_id,
          trimmed,
          now,
        );
      }
      await this.recordAudit(tx, AuditLogAction.UPDATE, userId, purchase.id, {
        payment_id: paymentId,
        cancel_reason: trimmed,
      });
    });
    return this.findOne(id, now);
  }

  private async load(
    db: Db,
    scope: Scope,
    id: string,
  ): Promise<PayablePurchase> {
    const [purchase] = await loadPayablePurchases(db, { ...scope, id });
    if (!purchase)
      throw new NotFoundException({
        code: 'VEHICLE_PAYABLE_NOT_FOUND',
        message: 'Vehicle payable not found',
      });
    return purchase;
  }

  /** Touch-lock: parallel payments of one purchase serialize here, so the open amount cannot be paid twice. */
  private async lock(
    tx: Prisma.TransactionClient,
    scope: Scope,
    id: string,
    now: Date,
  ): Promise<PayablePurchase> {
    const found = await this.load(tx, scope, id);
    await lockPurchaseRow(tx, scope.tenantId, found, now);
    return this.load(tx, scope, id);
  }

  private async legalEntityOf(db: Db, tenantId: string, siteId: string) {
    const site = await db.site.findFirst({
      where: { id: siteId, tenant_id: tenantId },
      select: {
        legal_entity: { select: { id: true, country_iso: true } },
      },
    });
    if (!site)
      throw new NotFoundException({
        code: 'VEHICLE_STOCK_SITE_NOT_FOUND',
        message: 'Site not found',
      });
    return site.legal_entity;
  }

  private async methodsFor(
    tenantId: string,
    purchase: PayablePurchase,
    db: Db = this.prisma,
  ) {
    const entity = await this.legalEntityOf(db, tenantId, purchase.site_id!);
    return allowedPaymentMethods(
      entity.country_iso,
      purchase.seller_type === VehiclePurchaseSellerType.CUSTOMER,
    );
  }

  private async offsetScope(
    db: Db,
    scope: Scope,
    purchase: PayablePurchase,
  ): Promise<OffsetScope> {
    const entity = await this.legalEntityOf(
      db,
      scope.tenantId,
      purchase.site_id!,
    );
    return {
      tenantId: scope.tenantId,
      siteIds: scope.siteIds,
      customerId: purchase.customer_id ?? '',
      legalEntityId: entity.id,
    };
  }

  private async offset(
    tx: Prisma.TransactionClient,
    offsetScope: OffsetScope,
    invoiceId: string | undefined,
    input: Omit<Parameters<typeof bookInvoiceOffset>[2], 'invoiceId'>,
  ) {
    if (!offsetScope.customerId || !invoiceId) {
      rejectPayment(
        VEHICLE_PAYABLE_ERROR_CODES.OFFSET_TARGET_INVALID,
        'This invoice cannot be offset.',
      );
    }
    return bookInvoiceOffset(tx, offsetScope, { ...input, invoiceId });
  }

  private recordAudit(
    tx: Prisma.TransactionClient,
    action: AuditLogAction,
    userId: string,
    purchaseId: string,
    after: Record<string, unknown>,
  ) {
    return this.audit.recordTenantMutation(
      {
        entityType: 'VehiclePurchase',
        entityId: purchaseId,
        action,
        actorUserId: userId,
        source: 'vehicle-payable',
        before: null,
        after,
        diff: after,
      },
      tx,
    );
  }
}
