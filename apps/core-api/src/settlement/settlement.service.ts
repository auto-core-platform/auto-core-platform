import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  FiscalReceiptState,
  FiscalReceiptType,
  InvoiceStatus,
  LegalEntityCountry,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  RksvMode,
  type FiscalRegisterEnv,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../common/utils/status-transition.js';
import {
  computeInvoiceBalance,
  computeInvoiceCredit,
  invoiceBalanceSelect,
  type InvoiceBalanceInput,
} from '../finance/receivables/invoice-balance.js';
import { lockFinanceSettingsAndAssertOpen } from '../finance/fiscal-lock.helpers.js';
import { lockSitesBeforeFinanceSettings } from '../site/document-retarget.helpers.js';
import {
  assertSiteReadAccess,
  requireActiveCurrentUser,
} from '../site/site.authorization.js';
import { SiteContextService } from '../site/site-context.service.js';
import { viennaToday } from '../finance/receivables/receivables-bucket.js';
import {
  assertPaymentWarningsConfirmed,
  paymentDateWarnings,
  paymentFieldError,
  receiptNumberWarnings,
} from './payment-checks.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { FiskalyAccountRef } from '../common/fiskaly/fiskaly-credentials.js';
import type { FiskalySignAtProvider } from './fiskaly-sign-at.types.js';
import { FISKALY_SIGN_AT_PROVIDER } from './fiskaly-sign-at.types.js';
import { FiskalySignAtHttpAdapter } from './fiskaly-sign-at-http.adapter.js';
import {
  buildCancellationSignRequestBody,
  buildNormalSignRequestBody,
} from './settlement-sign-body.builder.js';
import {
  resolveSettlementAmount,
  assertSettlementInvoiceSlice,
  fiscalisationBlocker,
} from './settlement-snapshot.validation.js';
import { BANK_USER_NAME_SELECT } from '../bank-reconciliation/bank-user-display-name.js';
import { hashSettlementRecordRequest } from './settlement-request-hash.js';
import { loadBadDebtHistory } from './bad-debt-history.js';
import { SETTLEMENT_ERROR_CODES } from './settlement.constants.js';
import {
  mapPaymentHistoryItem,
  mapSettlementResponse,
} from './settlement.mapper.js';
import { loadReversalActorNames } from './payment-history.js';
import type { RecordSettlementDto } from './dto/record-settlement.dto.js';
import type { ReconcileSettlementDto } from './dto/record-settlement.dto.js';
import {
  assertRegisterTakesPayments,
  registerBlocker,
  usesCashRegister,
} from './settlement-register-gate.js';
import type { CancelFiscalReceiptDto } from './dto/record-settlement.dto.js';
import {
  isDefiniteProviderRejection,
  isProviderHttpSuccess,
  isProviderRateLimited,
  isProviderTransportFailure,
  hasUnfinishedPayment,
  markCancellationSignedAndReverse,
  openFiscalReceiptWhere,
  markFiscalReceiptRejected,
  markFiscalReceiptSignedAndPaid,
  markFiscalReceiptUnknown,
  assertProductiveReceiptEnv,
  fiskalyAccount,
  providerErrorCode,
} from './settlement-provider.helpers.js';
import {
  FISKALY_SIGN_AT_PROVIDER_ID,
  SETTLEABLE_INVOICE_STATUSES,
} from './settlement.constants.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';

const PROVIDER_SIGN_RETRY_DELAYS_MS = [200, 400, 800];

@Injectable()
export class SettlementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly dashboardRealtime: DashboardRealtimeService,
    @Inject(FISKALY_SIGN_AT_PROVIDER)
    private readonly fiskalyProvider: FiskalySignAtProvider,
    private readonly permissions: PermissionResolver,
  ) {}

  async getSettlement(invoiceId: string) {
    const { tenantId, siteId } = await this.resolveScope();
    const invoice = await this.loadInvoiceForSite(tenantId, siteId, invoiceId);
    await this.assertSettlementAccess(tenantId, siteId, 'read');
    const legalEntity = await this.prisma.legalEntity.findFirst({
      where: {
        tenant_id: tenantId,
        id: invoice.legal_entity_id ?? '',
      },
      select: { rksv_mode: true, country_iso: true },
    });
    const site = await this.prisma.site.findFirst({
      where: { tenant_id: tenantId, id: siteId },
      select: { timezone: true },
    });
    const paymentScope = {
      tenant_id: tenantId,
      invoice_id: invoiceId,
      site_id: siteId,
    };
    // AUT-2542: a reversed payment never counts as the invoice's payment.
    // AUT-2945: credit payouts and offsets are history rows, never the invoice's payment. So is a trade-in (AUT-3583).
    const findPayment = (filter: Prisma.PaymentWhereInput) =>
      this.prisma.payment.findFirst({
        where: {
          ...paymentScope,
          status: { not: PaymentStatus.REVERSED },
          method: {
            notIn: [
              PaymentMethod.CREDIT_REFUND,
              PaymentMethod.CREDIT_OFFSET,
              PaymentMethod.TRADE_IN_OFFSET,
              PaymentMethod.PURCHASE_OFFSET,
            ],
          },
          // AUT-4444: a deposit credited at issue is history, never the invoice's payment.
          vehicle_deposits: { none: {} },
          ...filter,
        },
        orderBy: { createdAt: 'desc' },
        include: {
          fiscal_receipts: {
            where: { tenant_id: tenantId },
            orderBy: { createdAt: 'asc' },
          },
          recorded_by_user: {
            select: { firstName: true, lastName: true, email: true },
          },
        },
      });
    const [payment, bankPayments] = await Promise.all([
      // A payment with an open receipt comes first, so it stays reconcilable.
      findPayment(openFiscalReceiptWhere(tenantId)).then(
        (open) => open ?? findPayment({}),
      ),
      this.prisma.payment.findMany({
        // History: every bank allocation and cash/card part payment, plus reversed payments of any method (AUT-2542).
        where: {
          ...paymentScope,
          OR: [
            { method: PaymentMethod.BANK_TRANSFER },
            { method: PaymentMethod.TRADE_IN_OFFSET },
            {
              method: {
                in: [
                  PaymentMethod.CREDIT_REFUND,
                  PaymentMethod.CREDIT_OFFSET,
                  PaymentMethod.PURCHASE_OFFSET,
                ],
              },
            },
            {
              method: { in: [PaymentMethod.CASH, PaymentMethod.CARD] },
              status: {
                in: [PaymentStatus.SETTLED, PaymentStatus.SETTLED_EXTERNAL],
              },
            },
            { status: PaymentStatus.REVERSED },
          ],
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          status: true,
          method: true,
          amount: true,
          currency: true,
          external_receipt_number: true,
          external_receipt_date: true,
          bank_transaction_id: true,
          transfer_date: true,
          transfer_reference: true,
          reversal_reason: true,
          payout_way: true,
          cash_movement_id: true,
          createdAt: true,
          vehicle_deposits: { select: { id: true }, take: 1 },
          write_off: {
            select: {
              id: true,
              reason: true,
              amount: true,
              net: true,
              tax: true,
              booked_on: true,
              reversed_on: true,
              createdAt: true,
              created_by_user: { select: BANK_USER_NAME_SELECT },
              legal_entity: { select: { name: true, vat_id: true } },
            },
          },
          fiscal_receipts: {
            where: {
              tenant_id: tenantId,
              receipt_type: FiscalReceiptType.NORMAL,
              state: FiscalReceiptState.SIGNED,
            },
            select: { response_body: true },
          },
          // Internal references only: never remitter name, IBAN or reference text (third-party payers, AUT-2633).
          bank_transaction: {
            select: { booking_date: true, bank_ref: true, status: true },
          },
        },
      }),
    ]);
    const settlement = {
      ...mapSettlementResponse(invoice, payment, {
        rksvMode: legalEntity?.rksv_mode,
        siteTimezone: site?.timezone,
      }),
      outstanding: computeInvoiceBalance(invoice).outstanding.toFixed(2),
      // AUT-4237: written off as bad debt; money for it is still accepted.
      badDebtOpen: computeInvoiceBalance(invoice).badDebt.toFixed(2),
      // An unpaid down payment invoice has no VAT booked yet, so nothing can be written off.
      badDebtPossible: !invoice.down_payment,
      badDebts: await loadBadDebtHistory(this.prisma, tenantId, invoiceId),
      // AUT-2945: credit of this invoice, the cap for a payout or offset.
      invoiceCredit: computeInvoiceCredit(
        computeInvoiceBalance(invoice),
      ).toFixed(2),
      ...(await this.cashRegisterState(tenantId, siteId, invoice, legalEntity)),
    };
    if (!bankPayments.length) return settlement;
    const reversedBy = await loadReversalActorNames(
      this.prisma,
      tenantId,
      bankPayments,
    );
    return {
      ...settlement,
      bankPayments: bankPayments.map((row) =>
        mapPaymentHistoryItem(row, invoice, reversedBy.get(row.id)),
      ),
    };
  }

  /**
   * Whether cash and card go through ACP's register screen, and why they cannot at all
   * (AUT-4344: told before anyone types, not only on submit).
   */
  private async cashRegisterState(
    tenantId: string,
    siteId: string,
    invoice: { snapshot: Prisma.JsonValue },
    legalEntity: {
      rksv_mode: RksvMode;
      country_iso: LegalEntityCountry;
    } | null,
  ) {
    if (!legalEntity) {
      return { usesCashRegister: false, fiscalisationBlocker: null };
    }
    const scope = { tenantId, siteId, mode: legalEntity.rksv_mode };
    const usesRegister = await usesCashRegister(this.prisma, scope);
    // The register refers to the invoice, so VAT rates do not matter to it (AUT-4499).
    const blocker = usesRegister
      ? null
      : fiscalisationBlocker(invoice.snapshot, legalEntity);
    return {
      usesCashRegister: usesRegister,
      fiscalisationBlocker:
        blocker ?? (await registerBlocker(this.prisma, scope)),
    };
  }

  /** A register that is not ready says why; a ready one sends the cashier to its screen. */
  private async assertNotAtCashRegister(
    tenantId: string,
    siteId: string,
    mode: RksvMode,
  ) {
    const scope = { tenantId, siteId, mode };
    if (mode !== RksvMode.REQUIRED_ACP_RKSV) return;
    if (!(await usesCashRegister(this.prisma, scope))) return;
    await assertRegisterTakesPayments(this.prisma, scope);
    throw new UnprocessableEntityException({
      code: SETTLEMENT_ERROR_CODES.FISCAL_PATH_DISABLED,
      message: 'Take this payment at the cash register.',
    });
  }

  async recordSettlement(invoiceId: string, dto: RecordSettlementDto) {
    const { tenantId, siteId } = await this.resolveScope();
    await this.assertSettlementAccess(tenantId, siteId, 'collect');
    const invoice = await this.loadInvoiceForSite(tenantId, siteId, invoiceId);

    const legalEntity = await this.prisma.legalEntity.findFirstOrThrow({
      where: {
        tenant_id: tenantId,
        id: invoice.legal_entity_id ?? '',
      },
    });

    const existingByKey = await this.prisma.payment.findFirst({
      where: { tenant_id: tenantId, idempotency_key: dto.idempotencyKey },
      include: { fiscal_receipts: { orderBy: { createdAt: 'asc' } } },
    });
    if (existingByKey) {
      if (existingByKey.invoice_id !== invoiceId) {
        throw new ConflictException({
          code: SETTLEMENT_ERROR_CODES.IDEMPOTENCY_MISMATCH,
          message:
            'This idempotency key was already used with a different invoice.',
        });
      }
      // A replay is matched against the amount that request collected, not the
      // current outstanding amount (which is 0 once the first request paid it).
      const replayHash = this.settlementRequestHash({
        invoice,
        dto,
        mode: legalEntity.rksv_mode,
        amount: dto.amount ?? existingByKey.amount.toFixed(2),
      });
      if (existingByKey.request_hash !== replayHash) {
        throw new ConflictException({
          code: SETTLEMENT_ERROR_CODES.IDEMPOTENCY_MISMATCH,
          message:
            'This idempotency key was already used with a different request body.',
        });
      }
      if (
        existingByKey.status === PaymentStatus.PENDING ||
        existingByKey.status === PaymentStatus.UNKNOWN
      ) {
        const openReceipt = existingByKey.fiscal_receipts.find(
          (receipt) =>
            receipt.state === FiscalReceiptState.PENDING ||
            receipt.state === FiscalReceiptState.UNKNOWN,
        );
        if (openReceipt) {
          await this.syncOpenFiscalReceipt(
            tenantId,
            siteId,
            invoice,
            existingByKey,
            openReceipt,
          );
        }
      }
      const refreshed = await this.prisma.payment.findFirstOrThrow({
        where: { id: existingByKey.id, tenant_id: tenantId },
        include: { fiscal_receipts: { orderBy: { createdAt: 'asc' } } },
      });
      return mapSettlementResponse(invoice, refreshed, {
        rksvMode: legalEntity.rksv_mode,
      });
    }

    // AUT-4499: once the site has a register, payments are taken there and signed by reference.
    await this.assertNotAtCashRegister(tenantId, siteId, legalEntity.rksv_mode);

    assertSettlementInvoiceSlice(invoice, legalEntity);

    // AUT-4488: the TSE register takes no payment until it can sign one (AUT-4489).
    if (
      legalEntity.rksv_mode === RksvMode.OFF ||
      legalEntity.rksv_mode === RksvMode.UNKNOWN ||
      legalEntity.rksv_mode === RksvMode.REQUIRED_ACP_TSE
    ) {
      throw new UnprocessableEntityException({
        code: SETTLEMENT_ERROR_CODES.FISCAL_PATH_DISABLED,
        message: 'Fiscal settlement path is disabled for this legal entity.',
      });
    }

    await this.assertNoOpenPayment(this.prisma, tenantId, invoiceId);

    resolveSettlementAmount(invoice, dto.amount);

    const recordedBy = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );

    if (legalEntity.rksv_mode === RksvMode.REQUIRED_EXTERNAL_KASSE) {
      return this.recordExternalSettlement({
        tenantId,
        invoice,
        dto,
        recordedByUserId: recordedBy.id,
        rksvMode: legalEntity.rksv_mode,
      });
    }

    return this.recordRksvSettlement({
      tenantId,
      invoice,
      dto,
      recordedByUserId: recordedBy.id,
      rksvMode: legalEntity.rksv_mode,
    });
  }

  async reconcileSettlement(invoiceId: string, dto: ReconcileSettlementDto) {
    const { tenantId, siteId } = await this.resolveScope();
    await this.assertSettlementAccess(tenantId, siteId);
    const invoice = await this.loadInvoiceForSite(tenantId, siteId, invoiceId);
    const legalEntity = await this.prisma.legalEntity.findFirst({
      where: {
        tenant_id: tenantId,
        id: invoice.legal_entity_id ?? '',
      },
      select: { rksv_mode: true },
    });
    const payment = await this.prisma.payment.findFirst({
      where: {
        tenant_id: tenantId,
        invoice_id: invoiceId,
        idempotency_key: dto.idempotencyKey,
      },
      include: { fiscal_receipts: { orderBy: { createdAt: 'asc' } } },
    });
    if (!payment) {
      throw new NotFoundException('Settlement attempt not found');
    }
    const openReceipt = payment.fiscal_receipts.find(
      (receipt) =>
        receipt.state === FiscalReceiptState.PENDING ||
        receipt.state === FiscalReceiptState.UNKNOWN,
    );
    if (!openReceipt) {
      throw new UnprocessableEntityException({
        code: SETTLEMENT_ERROR_CODES.SETTLEMENT_NOT_IN_SLICE,
        message: 'No PENDING or UNKNOWN fiscal receipt to reconcile.',
      });
    }
    await this.syncOpenFiscalReceipt(
      tenantId,
      siteId,
      invoice,
      payment,
      openReceipt,
    );
    const refreshed = await this.prisma.payment.findFirstOrThrow({
      where: { id: payment.id, tenant_id: tenantId },
      include: { fiscal_receipts: { orderBy: { createdAt: 'asc' } } },
    });
    return mapSettlementResponse(invoice, refreshed, {
      rksvMode: legalEntity?.rksv_mode,
    });
  }

  async cancelFiscalReceipt(
    fiscalReceiptId: string,
    dto: CancelFiscalReceiptDto,
  ) {
    const { tenantId, siteId } = await this.resolveScope();
    await this.assertSettlementAccess(tenantId, siteId);

    const original = await this.prisma.fiscalReceipt.findFirst({
      where: { id: fiscalReceiptId, tenant_id: tenantId },
      include: {
        payment: { include: { invoice: true, fiscal_receipts: true } },
        fiscal_register: true,
      },
    });
    if (!original || !original.payment.invoice.site_id) {
      throw new NotFoundException('Fiscal receipt not found');
    }
    if (original.payment.invoice.site_id !== siteId) {
      throw new NotFoundException('Fiscal receipt not found');
    }
    const invoice = await this.loadInvoiceForSite(
      tenantId,
      siteId,
      original.payment.invoice_id,
    );
    const legalEntity = await this.prisma.legalEntity.findFirst({
      where: {
        tenant_id: tenantId,
        id: invoice.legal_entity_id ?? '',
      },
      select: { rksv_mode: true },
    });
    if (original.receipt_type !== FiscalReceiptType.NORMAL) {
      throw new UnprocessableEntityException({
        code: SETTLEMENT_ERROR_CODES.SETTLEMENT_NOT_IN_SLICE,
        message: 'Only a NORMAL fiscal receipt can be cancelled.',
      });
    }
    if (original.state !== FiscalReceiptState.SIGNED) {
      throw new UnprocessableEntityException({
        code: SETTLEMENT_ERROR_CODES.FISCAL_RECEIPT_UNKNOWN,
        message:
          'Cancellation is not allowed while the original receipt is unfinished.',
      });
    }

    const register = original.fiscal_register;
    if (!register || register.provider_state !== 'INITIALIZED') {
      throw new UnprocessableEntityException({
        code: SETTLEMENT_ERROR_CODES.FISCAL_REGISTER_MISSING,
        message: 'Fiscal register is not initialized.',
      });
    }
    this.assertRegisterLegalEntity(register, invoice);

    const existingByCancelKey = await this.prisma.fiscalReceipt.findFirst({
      where: {
        tenant_id: tenantId,
        sign_idempotency_key: dto.idempotencyKey,
      },
      include: {
        payment: {
          include: {
            invoice: true,
            fiscal_receipts: { orderBy: { createdAt: 'asc' } },
          },
        },
      },
    });
    if (existingByCancelKey) {
      if (
        existingByCancelKey.payment_id !== original.payment_id ||
        existingByCancelKey.payment.invoice_id !== invoice.id ||
        existingByCancelKey.payment.invoice.site_id !== siteId
      ) {
        throw new ConflictException({
          code: SETTLEMENT_ERROR_CODES.IDEMPOTENCY_MISMATCH,
          message:
            'This cancellation idempotency key belongs to a different receipt.',
        });
      }
      if (
        existingByCancelKey.state === FiscalReceiptState.PENDING ||
        existingByCancelKey.state === FiscalReceiptState.UNKNOWN
      ) {
        await this.syncOpenFiscalReceipt(
          tenantId,
          siteId,
          invoice,
          existingByCancelKey.payment,
          existingByCancelKey,
        );
      }
      const payment = await this.prisma.payment.findFirstOrThrow({
        where: { id: existingByCancelKey.payment_id, tenant_id: tenantId },
        include: { fiscal_receipts: { orderBy: { createdAt: 'asc' } } },
      });
      return mapSettlementResponse(invoice, payment, {
        rksvMode: legalEntity?.rksv_mode,
      });
    }

    this.assertAcpRksvLiveAvailable();
    await this.assertRegisterCredentials(register);

    const providerReceiptId = randomUUID();
    const requestBody = buildCancellationSignRequestBody({
      invoiceId: original.payment.invoice_id,
      invoiceNumber: original.payment.invoice.invoice_number ?? '',
      paymentId: original.payment_id,
      grossAmount: original.payment.amount,
      method: original.payment.method,
      originalReceiptId: original.provider_receipt_id,
    });

    const allocated = await this.prisma.$transaction(async (tx) => {
      // Same site lock as payments: none can slip past this open Storno.
      await lockSitesBeforeFinanceSettings(tx, tenantId, [register.site_id]);
      await lockFinanceSettingsAndAssertOpen(
        tx,
        tenantId,
        // AUT-2907: the cancelled payment's booking day (signing day) counts, not the invoice date.
        original.createdAt,
        original.payment.invoice.legal_entity_id,
      );
      await this.lockFiscalRegister(tx, tenantId, register.site_id);

      const openCancellation = await tx.fiscalReceipt.findFirst({
        where: {
          tenant_id: tenantId,
          payment_id: original.payment_id,
          receipt_type: FiscalReceiptType.CANCELLATION,
          state: {
            in: [
              FiscalReceiptState.PENDING,
              FiscalReceiptState.UNKNOWN,
              FiscalReceiptState.SIGNED,
            ],
          },
        },
      });
      if (openCancellation) {
        throw new ConflictException({
          code: SETTLEMENT_ERROR_CODES.CANCELLATION_ALREADY_OPEN,
          message: 'A cancellation is already open for this payment.',
        });
      }

      return tx.fiscalReceipt.create({
        data: {
          tenant_id: tenantId,
          payment_id: original.payment_id,
          fiscal_register_id: register.id,
          provider_receipt_id: providerReceiptId,
          receipt_type: FiscalReceiptType.CANCELLATION,
          state: FiscalReceiptState.PENDING,
          request_body: requestBody as Prisma.InputJsonValue,
          sign_idempotency_key: dto.idempotencyKey,
          original_fiscal_receipt_id: original.id,
        },
      });
    });

    await this.invokeProviderSign({
      tenantId,
      siteId: register.site_id,
      invoiceId: original.payment.invoice_id,
      paymentId: original.payment_id,
      fiscalReceiptId: allocated.id,
      account: fiskalyAccount(register),
      cashRegisterId: register.provider_cash_register_id,
      providerReceiptId,
      requestBody,
      isCancellation: true,
      registerEnv: register.env,
    });

    const payment = await this.prisma.payment.findFirstOrThrow({
      where: { id: original.payment_id, tenant_id: tenantId },
      include: { fiscal_receipts: { orderBy: { createdAt: 'asc' } } },
    });
    return mapSettlementResponse(invoice, payment, {
      rksvMode: legalEntity?.rksv_mode,
    });
  }

  private async recordExternalSettlement(params: {
    tenantId: string;
    invoice: Prisma.InvoiceGetPayload<object> & InvoiceBalanceInput;
    dto: RecordSettlementDto;
    recordedByUserId: string;
    rksvMode: RksvMode;
  }) {
    if (params.dto.externalReceiptNumber === '') {
      throw paymentFieldError(
        'SETTLEMENT_RECEIPT_NUMBER_REQUIRED',
        'externalReceiptNumber',
        'The external receipt number must not be blank.',
      );
    }
    if (!params.dto.externalReceiptNumber || !params.dto.externalReceiptDate) {
      throw new UnprocessableEntityException({
        code: SETTLEMENT_ERROR_CODES.SETTLEMENT_NOT_IN_SLICE,
        message:
          'External receipt number and date are required for REQUIRED_EXTERNAL_KASSE.',
      });
    }
    if (params.dto.method !== 'CASH' && params.dto.method !== 'CARD') {
      throw new UnprocessableEntityException({
        code: SETTLEMENT_ERROR_CODES.SETTLEMENT_NOT_IN_SLICE,
        message: 'Invalid settlement method.',
      });
    }

    const receiptDay = params.dto.externalReceiptDate.slice(0, 10);
    if (receiptDay > viennaToday()) {
      throw paymentFieldError(
        'SETTLEMENT_RECEIPT_DATE_IN_FUTURE',
        'externalReceiptDate',
        'The receipt date cannot be in the future.',
      );
    }

    const result = await this.prisma.$transaction(async (tx) => {
      // Serializes all payments of the site, so the open amount read below holds.
      await lockSitesBeforeFinanceSettings(tx, params.tenantId, [
        params.invoice.site_id!,
      ]);
      await lockFinanceSettingsAndAssertOpen(
        tx,
        params.tenantId,
        // AUT-2907: the payment day counts (external receipt date), not the invoice date.
        new Date(params.dto.externalReceiptDate!),
        params.invoice.legal_entity_id,
      );
      await this.assertNoOpenPayment(tx, params.tenantId, params.invoice.id);
      const { amount, settlesInvoice } = await this.readSettlementAmount(
        tx,
        params.tenantId,
        params.invoice.id,
        params.dto.amount,
      );
      // AUT-3327: read under the site lock, so two bookings see each other.
      assertPaymentWarningsConfirmed(
        [
          ...paymentDateWarnings(receiptDay, params.invoice.date_day),
          ...(await receiptNumberWarnings(
            tx,
            {
              tenantId: params.tenantId,
              siteId: params.invoice.site_id!,
              invoiceId: params.invoice.id,
            },
            params.dto.externalReceiptNumber!,
          )),
        ],
        params.dto.confirmWarnings,
      );
      const payment = await tx.payment.create({
        data: {
          tenant_id: params.tenantId,
          invoice_id: params.invoice.id,
          site_id: params.invoice.site_id!,
          legal_entity_id: params.invoice.legal_entity_id!,
          recorded_by_user_id: params.recordedByUserId,
          status: PaymentStatus.SETTLED_EXTERNAL,
          method: params.dto.method,
          amount,
          currency: 'EUR',
          idempotency_key: params.dto.idempotencyKey,
          request_hash: this.settlementRequestHash({
            invoice: params.invoice,
            dto: params.dto,
            mode: params.rksvMode,
            amount: amount.toFixed(2),
          }),
          external_receipt_number: params.dto.externalReceiptNumber,
          external_receipt_date: new Date(params.dto.externalReceiptDate!),
          // Status to restore when the payment is reversed (AUT-3319).
          bank_reopen_status: params.invoice.status,
        },
      });
      if (settlesInvoice) {
        await guardedStatusUpdate(bindStatusUpdateMany(tx.invoice), {
          id: params.invoice.id,
          tenantId: params.tenantId,
          from: { in: [...SETTLEABLE_INVOICE_STATUSES] },
          to: InvoiceStatus.PAID,
          conflictMessage:
            'Invoice was already transitioned by another request',
        });
      }
      return payment;
    });

    const invoice = await this.prisma.invoice.findFirstOrThrow({
      where: { id: params.invoice.id, tenant_id: params.tenantId },
    });
    const payment = await this.prisma.payment.findFirstOrThrow({
      where: { id: result.id, tenant_id: params.tenantId },
      include: { fiscal_receipts: true },
    });
    return mapSettlementResponse(invoice, payment, {
      rksvMode: params.rksvMode,
    });
  }

  private async recordRksvSettlement(params: {
    tenantId: string;
    invoice: Prisma.InvoiceGetPayload<object> & InvoiceBalanceInput;
    dto: RecordSettlementDto;
    recordedByUserId: string;
    rksvMode: RksvMode;
  }) {
    this.assertAcpRksvLiveAvailable();

    if (params.dto.externalReceiptNumber || params.dto.externalReceiptDate) {
      throw new UnprocessableEntityException({
        code: SETTLEMENT_ERROR_CODES.SETTLEMENT_NOT_IN_SLICE,
        message:
          'External receipt fields are not allowed on the ACP RKSV path.',
      });
    }

    // AUT-4498: checked start receipt first, and no test register in production.
    await assertRegisterTakesPayments(this.prisma, {
      tenantId: params.tenantId,
      siteId: params.invoice.site_id!,
      mode: params.rksvMode,
    });

    const register = await this.prisma.fiscalRegister.findFirst({
      where: {
        tenant_id: params.tenantId,
        site_id: params.invoice.site_id!,
        provider: FISKALY_SIGN_AT_PROVIDER_ID,
      },
    });
    if (!register || register.provider_state !== 'INITIALIZED') {
      throw new UnprocessableEntityException({
        code: SETTLEMENT_ERROR_CODES.FISCAL_REGISTER_MISSING,
        message: 'An initialized fiscal register is required for this site.',
      });
    }
    this.assertRegisterLegalEntity(register, params.invoice);
    await this.assertRegisterCredentials(register);

    const paymentId = randomUUID();
    const providerReceiptId = randomUUID();

    const allocated = await this.prisma.$transaction(async (tx) => {
      // Same site lock as transfers and external Kasse: no over-collection.
      await lockSitesBeforeFinanceSettings(tx, params.tenantId, [
        register.site_id,
      ]);
      await lockFinanceSettingsAndAssertOpen(
        tx,
        params.tenantId,
        // AUT-2907: the cash payment is booked today, not on the invoice date.
        new Date(),
        params.invoice.legal_entity_id,
      );
      await this.lockFiscalRegister(tx, params.tenantId, register.site_id);
      await this.assertNoOpenPayment(tx, params.tenantId, params.invoice.id);
      const { amount } = await this.readSettlementAmount(
        tx,
        params.tenantId,
        params.invoice.id,
        params.dto.amount,
      );
      const requestBody = buildNormalSignRequestBody({
        invoiceId: params.invoice.id,
        invoiceNumber: params.invoice.invoice_number ?? '',
        paymentId,
        grossAmount: amount,
        method: params.dto.method,
      });
      const payment = await tx.payment.create({
        data: {
          id: paymentId,
          tenant_id: params.tenantId,
          invoice_id: params.invoice.id,
          site_id: params.invoice.site_id!,
          legal_entity_id: params.invoice.legal_entity_id!,
          recorded_by_user_id: params.recordedByUserId,
          status: PaymentStatus.PENDING,
          method: params.dto.method,
          amount,
          currency: 'EUR',
          idempotency_key: params.dto.idempotencyKey,
          request_hash: this.settlementRequestHash({
            invoice: params.invoice,
            dto: params.dto,
            mode: params.rksvMode,
            amount: amount.toFixed(2),
          }),
          // Status to restore when the invoice is open again (AUT-4237: a write-off taken back).
          bank_reopen_status: params.invoice.status,
        },
      });
      const fiscalReceipt = await tx.fiscalReceipt.create({
        data: {
          tenant_id: params.tenantId,
          payment_id: payment.id,
          fiscal_register_id: register.id,
          provider_receipt_id: providerReceiptId,
          receipt_type: FiscalReceiptType.NORMAL,
          state: FiscalReceiptState.PENDING,
          request_body: requestBody as Prisma.InputJsonValue,
        },
      });
      return { payment, fiscalReceipt, requestBody };
    });

    await this.invokeProviderSign({
      tenantId: params.tenantId,
      siteId: register.site_id,
      invoiceId: params.invoice.id,
      paymentId: allocated.payment.id,
      fiscalReceiptId: allocated.fiscalReceipt.id,
      account: fiskalyAccount(register),
      cashRegisterId: register.provider_cash_register_id,
      providerReceiptId,
      requestBody: allocated.requestBody,
      isCancellation: false,
      registerEnv: register.env,
    });

    const invoice = await this.prisma.invoice.findFirstOrThrow({
      where: { id: params.invoice.id, tenant_id: params.tenantId },
    });
    const payment = await this.prisma.payment.findFirstOrThrow({
      where: { id: allocated.payment.id, tenant_id: params.tenantId },
      include: { fiscal_receipts: { orderBy: { createdAt: 'asc' } } },
    });
    return mapSettlementResponse(invoice, payment, {
      rksvMode: params.rksvMode,
    });
  }

  private async invokeProviderSign(params: {
    tenantId: string;
    siteId: string;
    invoiceId: string;
    paymentId: string;
    fiscalReceiptId: string;
    account: FiskalyAccountRef;
    cashRegisterId: string;
    providerReceiptId: string;
    requestBody: Record<string, unknown>;
    isCancellation: boolean;
    registerEnv: FiscalRegisterEnv;
  }) {
    const result = await this.signReceiptWithRateLimitRetry({
      account: params.account,
      cashRegisterId: params.cashRegisterId,
      receiptId: params.providerReceiptId,
      body: params.requestBody,
    });
    const touchPayment = !params.isCancellation;

    if (isProviderHttpSuccess(result)) {
      assertProductiveReceiptEnv(params.registerEnv, result.body);
      await this.prisma.$transaction(async (tx) => {
        if (params.isCancellation) {
          await markCancellationSignedAndReverse(tx, {
            tenantId: params.tenantId,
            invoiceId: params.invoiceId,
            paymentId: params.paymentId,
            fiscalReceiptId: params.fiscalReceiptId,
            response: result.body,
            providerHttpStatus: result.status,
            providerRequestId: result.requestId,
          });
        } else {
          await markFiscalReceiptSignedAndPaid(tx, {
            tenantId: params.tenantId,
            invoiceId: params.invoiceId,
            paymentId: params.paymentId,
            fiscalReceiptId: params.fiscalReceiptId,
            response: result.body,
            providerHttpStatus: result.status,
            providerRequestId: result.requestId,
            providerErrorCode: providerErrorCode(result),
          });
        }
      });
      return;
    }

    if (isDefiniteProviderRejection(result)) {
      await this.prisma.$transaction(async (tx) => {
        await markFiscalReceiptRejected(tx, {
          tenantId: params.tenantId,
          paymentId: params.paymentId,
          fiscalReceiptId: params.fiscalReceiptId,
          response: result.kind === 'http' ? result.body : null,
          providerHttpStatus: result.kind === 'http' ? result.status : 400,
          providerRequestId:
            result.kind === 'http' ? result.requestId : undefined,
          providerErrorCode: providerErrorCode(result),
          touchPayment,
        });
      });
      if (!touchPayment) {
        this.emitFiscalReceiptRealtime(params.tenantId, params.siteId, {
          fiscalReceiptId: params.fiscalReceiptId,
          status: FiscalReceiptState.REJECTED,
        });
      }
      return;
    }

    if (
      isProviderTransportFailure(result) ||
      (result.kind === 'http' &&
        (result.status >= 500 || result.status === 408))
    ) {
      await this.prisma.$transaction(async (tx) => {
        await markFiscalReceiptUnknown(tx, {
          tenantId: params.tenantId,
          paymentId: params.paymentId,
          fiscalReceiptId: params.fiscalReceiptId,
          touchPayment,
        });
      });
      if (!touchPayment) {
        this.emitFiscalReceiptRealtime(params.tenantId, params.siteId, {
          fiscalReceiptId: params.fiscalReceiptId,
          status: FiscalReceiptState.UNKNOWN,
        });
      }
    }
  }

  private async signReceiptWithRateLimitRetry(params: {
    account: FiskalyAccountRef;
    cashRegisterId: string;
    receiptId: string;
    body: Record<string, unknown>;
  }) {
    let result = await this.fiskalyProvider.signReceipt(params);
    for (const delayMs of PROVIDER_SIGN_RETRY_DELAYS_MS) {
      if (!isProviderRateLimited(result)) {
        return result;
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      result = await this.fiskalyProvider.signReceipt(params);
    }
    return result;
  }

  private emitFiscalReceiptRealtime(
    tenantId: string,
    siteId: string,
    params: { fiscalReceiptId: string; status: string },
  ): void {
    this.dashboardRealtime.emitEntityUpdated(tenantId, {
      type: 'FISCAL_RECEIPT',
      action: 'UPDATED',
      entityId: params.fiscalReceiptId,
      siteId,
      status: params.status,
    });
  }

  private assertAcpRksvLiveAvailable(): void {
    if (
      this.fiskalyProvider instanceof FiskalySignAtHttpAdapter &&
      !this.fiskalyProvider.isLiveConfigured()
    ) {
      throw new UnprocessableEntityException({
        code: SETTLEMENT_ERROR_CODES.ACP_RKSV_UNAVAILABLE,
        message: 'ACP RKSV live signing is not configured in this environment.',
      });
    }
  }

  /** Refuse before a receipt row exists that no key could ever sign. */
  private async assertRegisterCredentials(register: {
    tenant_id: string;
    credentials_secret_ref: string | null;
  }): Promise<void> {
    if (
      this.fiskalyProvider instanceof FiskalySignAtHttpAdapter &&
      !(await this.fiskalyProvider.hasCredentials(fiskalyAccount(register)))
    ) {
      throw new UnprocessableEntityException({
        code: SETTLEMENT_ERROR_CODES.ACP_RKSV_UNAVAILABLE,
        message: 'ACP RKSV credentials are not configured for this register.',
      });
    }
  }

  private async syncOpenFiscalReceipt(
    tenantId: string,
    siteId: string,
    invoice: { id: string; legal_entity_id: string | null },
    payment: { id: string },
    fiscalReceipt: {
      id: string;
      provider_receipt_id: string;
      request_body: Prisma.JsonValue;
      fiscal_register_id: string;
      receipt_type: FiscalReceiptType;
    },
  ) {
    this.assertAcpRksvLiveAvailable();
    const register = await this.prisma.fiscalRegister.findFirst({
      where: { id: fiscalReceipt.fiscal_register_id, tenant_id: tenantId },
    });
    if (!register) {
      throw new UnprocessableEntityException({
        code: SETTLEMENT_ERROR_CODES.FISCAL_REGISTER_MISSING,
        message: 'Fiscal register binding is missing.',
      });
    }
    this.assertRegisterLegalEntity(register, invoice);
    const touchPayment =
      fiscalReceipt.receipt_type !== FiscalReceiptType.CANCELLATION;

    const retrieve = await this.fiskalyProvider.retrieveReceipt({
      account: fiskalyAccount(register),
      cashRegisterId: register.provider_cash_register_id,
      receiptId: fiscalReceipt.provider_receipt_id,
    });

    if (isProviderHttpSuccess(retrieve)) {
      assertProductiveReceiptEnv(register.env, retrieve.body);
      await this.prisma.$transaction(async (tx) => {
        if (fiscalReceipt.receipt_type === FiscalReceiptType.CANCELLATION) {
          await markCancellationSignedAndReverse(tx, {
            tenantId,
            invoiceId: invoice.id,
            paymentId: payment.id,
            fiscalReceiptId: fiscalReceipt.id,
            response: retrieve.body,
            providerHttpStatus: retrieve.status,
            providerRequestId: retrieve.requestId,
          });
        } else {
          await markFiscalReceiptSignedAndPaid(tx, {
            tenantId,
            invoiceId: invoice.id,
            paymentId: payment.id,
            fiscalReceiptId: fiscalReceipt.id,
            response: retrieve.body,
            providerHttpStatus: retrieve.status,
            providerRequestId: retrieve.requestId,
          });
        }
      });
      return;
    }

    if (
      retrieve.kind === 'http' &&
      retrieve.status === 404 &&
      providerErrorCode(retrieve) === 'E_RECEIPT_NOT_FOUND'
    ) {
      const put = await this.signReceiptWithRateLimitRetry({
        account: fiskalyAccount(register),
        cashRegisterId: register.provider_cash_register_id,
        receiptId: fiscalReceipt.provider_receipt_id,
        body: fiscalReceipt.request_body as Record<string, unknown>,
      });
      if (isProviderHttpSuccess(put)) {
        assertProductiveReceiptEnv(register.env, put.body);
        const putRequestId = put.requestId;
        await this.prisma.$transaction(async (tx) => {
          if (fiscalReceipt.receipt_type === FiscalReceiptType.CANCELLATION) {
            await markCancellationSignedAndReverse(tx, {
              tenantId,
              invoiceId: invoice.id,
              paymentId: payment.id,
              fiscalReceiptId: fiscalReceipt.id,
              response: put.body,
              providerHttpStatus: put.status,
              providerRequestId: putRequestId,
            });
          } else {
            await markFiscalReceiptSignedAndPaid(tx, {
              tenantId,
              invoiceId: invoice.id,
              paymentId: payment.id,
              fiscalReceiptId: fiscalReceipt.id,
              response: put.body,
              providerHttpStatus: put.status,
              providerRequestId: putRequestId,
            });
          }
        });
      } else if (isDefiniteProviderRejection(put)) {
        await this.prisma.$transaction(async (tx) => {
          await markFiscalReceiptRejected(tx, {
            tenantId,
            paymentId: payment.id,
            fiscalReceiptId: fiscalReceipt.id,
            response: put.kind === 'http' ? put.body : null,
            providerHttpStatus: put.kind === 'http' ? put.status : 400,
            providerRequestId: put.kind === 'http' ? put.requestId : undefined,
            providerErrorCode: providerErrorCode(put),
            touchPayment,
          });
        });
        if (!touchPayment) {
          this.emitFiscalReceiptRealtime(tenantId, siteId, {
            fiscalReceiptId: fiscalReceipt.id,
            status: FiscalReceiptState.REJECTED,
          });
        }
      } else if (
        isProviderTransportFailure(put) ||
        (put.kind === 'http' && (put.status >= 500 || put.status === 408))
      ) {
        await this.prisma.$transaction(async (tx) => {
          await markFiscalReceiptUnknown(tx, {
            tenantId,
            paymentId: payment.id,
            fiscalReceiptId: fiscalReceipt.id,
            touchPayment,
          });
        });
        if (!touchPayment) {
          this.emitFiscalReceiptRealtime(tenantId, siteId, {
            fiscalReceiptId: fiscalReceipt.id,
            status: FiscalReceiptState.UNKNOWN,
          });
        }
      }
      return;
    }

    if (
      retrieve.kind === 'http' &&
      retrieve.status === 404 &&
      providerErrorCode(retrieve) === 'E_CASH_REGISTER_NOT_FOUND'
    ) {
      return;
    }

    if (
      isProviderTransportFailure(retrieve) ||
      (retrieve.kind === 'http' &&
        (retrieve.status >= 500 || retrieve.status === 408))
    ) {
      return;
    }
  }

  private async lockFiscalRegister(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
  ): Promise<void> {
    // eslint-disable-next-line no-restricted-syntax -- Serialize RKSV signing with tenant-qualified fiscal_registers row lock.
    await tx.$queryRaw`
      SELECT id FROM fiscal_registers
      WHERE tenant_id = ${tenantId} AND site_id = ${siteId}
      FOR UPDATE
    `;
  }

  private async resolveScope(): Promise<{ tenantId: string; siteId: string }> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    return { tenantId, siteId };
  }

  private async assertSettlementAccess(
    tenantId: string,
    siteId: string,
    mode: 'read' | 'collect' | 'manage' = 'manage',
  ) {
    const user = this.tenantContext.getAuthenticatedUser();
    // Role permissions are enforced by PermissionGuard (operation table) on
    // the controllers. Collecting needs the member's record permission
    // (AUT-3326); reconcile and cancel additionally need a tenant admin role.
    const allowed =
      mode === 'collect'
        ? (await this.permissions.resolveUser(user))?.permissions.has(
            'invoice.settlement.record',
          ) === true
        : mode === 'read'
          ? !!user
          : !!user && (user.role === 'OWNER' || user.role === 'ADMIN');
    if (!allowed) {
      throw new ForbiddenException('Settlement access is required.');
    }
    await assertSiteReadAccess(
      this.prisma,
      this.tenantContext,
      tenantId,
      siteId,
    );
  }

  private assertRegisterLegalEntity(
    register: { legal_entity_id: string },
    invoice: { legal_entity_id: string | null },
  ): void {
    if (
      !invoice.legal_entity_id ||
      register.legal_entity_id !== invoice.legal_entity_id
    ) {
      throw new UnprocessableEntityException({
        code: SETTLEMENT_ERROR_CODES.FISCAL_REGISTER_LEGAL_ENTITY_MISMATCH,
        message:
          'Fiscal register legal entity does not match the invoice seller.',
      });
    }
  }

  private async loadInvoiceForSite(
    tenantId: string,
    siteId: string,
    invoiceId: string,
  ) {
    const { credit_notes, payments, write_offs } =
      invoiceBalanceSelect(tenantId);
    const invoice = await this.prisma.invoice.findFirst({
      where: { id: invoiceId, tenant_id: tenantId, site_id: siteId },
      include: {
        credit_notes,
        payments,
        write_offs,
        down_payment: { select: { id: true } },
      },
    });
    if (!invoice) {
      throw new NotFoundException('Invoice not found');
    }
    return invoice;
  }

  /** An unsigned payment or an open Storno must be reconciled before the next one. */
  private async assertNoOpenPayment(
    db: Prisma.TransactionClient | PrismaService,
    tenantId: string,
    invoiceId: string,
  ) {
    if (await hasUnfinishedPayment(db, tenantId, invoiceId)) {
      throw new UnprocessableEntityException({
        code: SETTLEMENT_ERROR_CODES.SETTLEMENT_NOT_IN_SLICE,
        message: 'An open settlement already exists for this invoice.',
      });
    }
  }

  /**
   * Fresh read inside the write transaction (after the locks) so a credit note
   * or payment booked after the outer read is taken into account.
   */
  private async readSettlementAmount(
    tx: Prisma.TransactionClient,
    tenantId: string,
    invoiceId: string,
    requested: string | undefined,
  ) {
    const fresh = await tx.invoice.findFirstOrThrow({
      where: { id: invoiceId, tenant_id: tenantId },
      select: invoiceBalanceSelect(tenantId),
    });
    const amount = resolveSettlementAmount(fresh, requested);
    return {
      amount,
      settlesInvoice: amount.gte(computeInvoiceBalance(fresh).outstanding),
    };
  }

  private settlementRequestHash(params: {
    invoice: { id: string; currency: string | null };
    dto: RecordSettlementDto;
    mode: RksvMode;
    amount: string;
  }): string {
    return hashSettlementRecordRequest({
      invoiceId: params.invoice.id,
      method: params.dto.method,
      // A requested part amount may read "700" or "700.5": hash the stored form.
      amount: new Prisma.Decimal(params.amount).toFixed(2),
      currency: params.invoice.currency ?? 'EUR',
      mode: params.mode,
      externalReceiptNumber: params.dto.externalReceiptNumber,
      externalReceiptDate: params.dto.externalReceiptDate,
    });
  }
}
