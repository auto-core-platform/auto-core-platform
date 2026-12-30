import { createHash, randomUUID } from 'node:crypto';
import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  CashBusinessCase,
  CashCounterparty,
  CashMovementState,
  CashRegisterState,
  CashTenderKind,
  LegalEntityCountry,
  PaymentStatus,
  Prisma,
  RegisterOutageKind,
  type CashMovement,
  type CashRegister,
} from '@prisma/client';
import { usesCashRegister } from '../../settlement/settlement-register-gate.js';
import { withAtSignBody } from '../austria/at-sign-body.js';
import { lockFinanceSettingsAndAssertOpen } from '../../finance/fiscal-lock.helpers.js';
import {
  computeInvoiceBalance,
  invoiceBalanceSelect,
} from '../../finance/receivables/invoice-balance.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  assertSafeCovers,
  assertTillCovers,
  cashOf,
} from '../movements/cash-balance.js';
import { assertSettlementInvoiceSlice } from '../../settlement/settlement-snapshot.validation.js';
import {
  lockSitesAndAssertActive,
  lockSitesBeforeFinanceSettings,
} from '../../site/document-retarget.helpers.js';
import { CashActorService } from '../cash-actor.service.js';
import { assertDayBeforeClosed, countRunning } from '../cash-day.js';
import { CashAuthorizationService } from '../cash-authorization.service.js';
import {
  GERMAN_TSE_PROVIDER,
  TseProviderError,
  type GermanTseProvider,
} from '../germany/german-tse.types.js';
import type {
  CorrectRegisterPaymentDto,
  LateEntryDto,
  OpenRegisterPaymentDto,
  PayRegisterPaymentDto,
  RegisterPaymentDto,
  RegisterPaymentListDto,
  RegisterPaymentOpenedDto,
} from './dto/register-payment.dto.js';
import {
  allocateTenders,
  needsAmlConfirmation,
  readTenders,
  type InvoiceShare,
  type TenderShare,
  type Tenders,
} from './payment-allocation.js';
import type { ReceiptSnapshot } from './receipt-snapshot.js';
import {
  RegisterContextService,
  type RegisterActor,
} from './register-context.service.js';
import {
  earlierCash,
  paymentInvoiceSelect,
} from './register-payment-options.service.js';
import {
  hasReceipt,
  MOVEMENT_VIEW_INCLUDE,
  toRegisterPaymentDto,
} from './register-payment.view.js';
import { RegisterSigningService } from './register-signing.service.js';
import { storedTransaction, tseRef } from './register-tse.js';

/** Payments carry no VAT on the register: VAT key 5 (0 %) of the export. */
const PAYMENT_VAT_KEY = 5;

const LIST_SIZE = 50;

type Tx = Prisma.TransactionClient;
type PaymentInvoice = Prisma.InvoiceGetPayload<{
  select: ReturnType<typeof paymentInvoiceSelect>;
}>;

function alreadyFinished() {
  return new ConflictException({
    code: 'REGISTER_PAYMENT_ALREADY_FINISHED',
    message: 'This payment is already finished.',
  });
}

function notCorrectable(code = 'REGISTER_PAYMENT_NOT_CORRECTABLE') {
  return new ConflictException({
    code,
    message: 'This entry cannot be corrected.',
  });
}

function invalid(code: string, message: string) {
  return new UnprocessableEntityException({ code, message });
}

/** Austria stores the request with the receipt, so that a later send is the same. */
function forSigning(
  movement: CashMovement,
  time: Date,
  snapshot: ReceiptSnapshot,
): ReceiptSnapshot {
  return movement.country === LegalEntityCountry.AT
    ? withAtSignBody(snapshot, movement.number, time)
    : snapshot;
}

/** Same body, same hash: a repeated request is answered with the first result. */
function requestHash(dto: PayRegisterPaymentDto): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        dto.lines.map((line) => [line.invoiceId, line.amount]),
        dto.cashAmount,
        dto.cardAmount,
        dto.cashGiven ?? null,
        dto.lateEntry?.paperNumber ?? null,
        dto.lateEntry?.paperTime ?? null,
      ]),
    )
    .digest('hex');
}

/** AUT-4489: take and correct payments at a German register (spec, slice 3). */
@Injectable()
export class RegisterPaymentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registers: RegisterContextService,
    private readonly actors: CashActorService,
    private readonly authorization: CashAuthorizationService,
    private readonly signing: RegisterSigningService,
    @Inject(GERMAN_TSE_PROVIDER)
    private readonly tse: GermanTseProvider,
  ) {}

  /** "Kassieren": the movement is stored and the TSE starts recording at once. */
  async open(
    siteId: string,
    registerId: string,
    dto: OpenRegisterPaymentDto,
  ): Promise<RegisterPaymentOpenedDto> {
    const { actor, register } = await this.registers.atRegister(
      siteId,
      registerId,
    );
    await this.registers.assertTakesPayments(actor, register);
    const existing = await this.byKey(actor.tenantId, dto.idempotencyKey);
    if (existing) {
      if (
        existing.register_id !== register.id ||
        existing.signing_state !== CashMovementState.DRAFT
      ) {
        throw alreadyFinished();
      }
      return this.opened(existing);
    }
    await assertDayBeforeClosed(this.prisma, register);
    await this.assertInvoicesAtSite(actor, siteId, dto.invoiceIds);
    return this.opened(await this.start(actor, register, dto.idempotencyKey));
  }

  async pay(
    siteId: string,
    movementId: string,
    dto: PayRegisterPaymentDto,
  ): Promise<RegisterPaymentDto> {
    const movement = await this.movement(siteId, movementId);
    const { actor, register } = await this.registers.atRegister(
      siteId,
      movement.register_id,
    );
    const hash = requestHash(dto);
    if (movement.signing_state !== CashMovementState.DRAFT) {
      return this.replay(actor.tenantId, movement, hash);
    }
    await this.registers.assertTakesPayments(actor, register);
    const shares = dto.lines.map((line) => ({
      invoiceId: line.invoiceId,
      amount: new Prisma.Decimal(line.amount),
    }));
    const tenders = readTenders(shares, dto);
    const parts = allocateTenders(shares, tenders.cash);
    const cashierName = await this.actors.nameOf(actor.tenantId, actor.userId);
    const stored = await this.prisma.$transaction(async (tx) => {
      const current = await this.lockMovement(tx, actor, register, movement);
      if (current !== CashMovementState.DRAFT) return false;
      await this.assertNotCounting(tx, register);
      const invoices = await this.lockedInvoices(tx, actor, siteId, shares);
      await this.assertAmlChecked(tx, actor.tenantId, parts, dto.amlConfirmed);
      await this.book(tx, {
        actor,
        register,
        movement,
        dto,
        hash,
        tenders,
        parts,
        shares,
        invoices,
        cashierName,
      });
      return true;
    });
    if (!stored) {
      return this.replay(
        actor.tenantId,
        await this.movement(siteId, movementId),
        hash,
      );
    }
    await this.signing.sign(actor.tenantId, movement.id);
    return this.view(actor.tenantId, movement.id);
  }

  /** Dialog closed or idle: no money was taken. The movement keeps its number. */
  async cancel(
    siteId: string,
    movementId: string,
  ): Promise<RegisterPaymentDto> {
    const movement = await this.movement(siteId, movementId);
    const { actor, register } = await this.registers.atRegister(
      siteId,
      movement.register_id,
    );
    if (
      movement.signing_state !== CashMovementState.CANCELLED &&
      !(await this.abandon(actor.tenantId, register, movement.id))
    ) {
      throw alreadyFinished();
    }
    return this.view(actor.tenantId, movement.id);
  }

  /** CANCELLED in ACP even when the TSE cannot be told. */
  async abandon(
    tenantId: string,
    register: CashRegister,
    movementId: string,
  ): Promise<boolean> {
    const { count } = await this.prisma.cashMovement.updateMany({
      where: {
        id: movementId,
        tenant_id: tenantId,
        signing_state: CashMovementState.DRAFT,
      },
      data: {
        signing_state: CashMovementState.CANCELLED,
        ended_at: new Date(),
      },
    });
    if (count === 0) return false;
    try {
      // Austria opens nothing at the provider before the money is taken.
      if (register.country === LegalEntityCountry.DE) {
        await this.tse.cancelTransaction(tseRef(register), movementId);
      }
    } catch (error) {
      if (!(error instanceof TseProviderError)) throw error;
    }
    return true;
  }

  /** AUT-4499, Austria: a signed receipt with 0.00, for example for an inspection. */
  async zeroReceipt(
    siteId: string,
    registerId: string,
    idempotencyKey: string,
  ): Promise<RegisterPaymentDto> {
    const { actor, register } = await this.registers.atRegister(
      siteId,
      registerId,
    );
    await this.registers.assertTakesPayments(actor, register);
    if (register.country !== LegalEntityCountry.AT) {
      throw invalid(
        'CASH_REGISTER_NOT_AVAILABLE',
        'A zero receipt exists only in Austria.',
      );
    }
    const { key, movement: existing } = await this.requestKey(
      actor.tenantId,
      idempotencyKey,
    );
    if (existing && existing.signing_state !== CashMovementState.DRAFT) {
      const snapshot = existing.request_body as ReceiptSnapshot | null;
      if (existing.register_id !== register.id || !snapshot?.zeroReceipt) {
        throw alreadyFinished();
      }
      return this.view(actor.tenantId, existing.id);
    }
    const movement = existing ?? (await this.start(actor, register, key));
    const cashierName = await this.actors.nameOf(actor.tenantId, actor.userId);
    await this.prisma.$transaction(async (tx) => {
      const current = await this.lockMovement(tx, actor, register, movement);
      if (current !== CashMovementState.DRAFT) return;
      const snapshot = await this.snapshot(tx, {
        register,
        cashierName,
        invoices: [],
        tenders: [],
        change: null,
      });
      const endedAt = new Date();
      await tx.cashMovement.update({
        where: { id: movement.id, tenant_id: actor.tenantId },
        data: {
          signing_state: CashMovementState.PENDING,
          ended_at: endedAt,
          request_hash: createHash('sha256').update('zero').digest('hex'),
          request_body: forSigning(movement, endedAt, {
            ...snapshot,
            zeroReceipt: true,
          }),
        },
      });
    });
    await this.signing.sign(actor.tenantId, movement.id);
    return this.view(actor.tenantId, movement.id);
  }

  /** A new signed counter entry with a reason; the original stays as it is. */
  async correct(
    siteId: string,
    movementId: string,
    dto: CorrectRegisterPaymentDto,
  ): Promise<RegisterPaymentDto> {
    const original = await this.movement(siteId, movementId);
    await this.authorization.clearCorrection(
      siteId,
      original.register_id,
      original.id,
    );
    const { actor, register } = await this.registers.atRegister(
      siteId,
      original.register_id,
    );
    const { key, movement: existing } = await this.requestKey(
      actor.tenantId,
      dto.idempotencyKey,
    );
    if (existing?.corrects_movement_id === original.id) {
      return this.view(actor.tenantId, existing.id);
    }
    await this.registers.assertRecordsCash(actor, register);
    await this.assertCorrectable(actor.tenantId, original);
    // Refuse before a draft exists; checked again under the lock.
    const tenders = await this.prisma.cashMovementTender.findMany({
      where: { tenant_id: actor.tenantId, movement_id: original.id },
    });
    await assertTillCovers(
      this.prisma,
      actor.tenantId,
      register.id,
      cashOf(tenders).negated(),
    );
    const correction = await this.start(actor, register, key);
    const cashierName = await this.actors.nameOf(actor.tenantId, actor.userId);
    try {
      await this.prisma.$transaction((tx) =>
        this.bookCorrection(tx, {
          actor,
          register,
          original,
          correction,
          reason: dto.reason.trim(),
          cashierName,
        }),
      );
    } catch (error) {
      await this.abandon(actor.tenantId, register, correction.id);
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw notCorrectable('REGISTER_PAYMENT_ALREADY_CORRECTED');
      }
      throw error;
    }
    // A no-op for a correction that needs no signature.
    await this.signing.sign(actor.tenantId, correction.id);
    return this.view(actor.tenantId, correction.id);
  }

  /** The register entries of one invoice, newest first. */
  async listForInvoice(
    siteId: string,
    invoiceId: string,
  ): Promise<RegisterPaymentListDto> {
    const { tenantId, site } = await this.registers.site(siteId);
    const invoice = await this.prisma.invoice.findFirst({
      where: { id: invoiceId, tenant_id: tenantId, site_id: siteId },
      select: {
        ...invoiceBalanceSelect(tenantId),
        site: { select: { timezone: true } },
        customer: { select: { email: true } },
      },
    });
    if (!invoice) throw new NotFoundException('Invoice not found');
    const rows = await this.prisma.cashMovement.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        signing_state: {
          in: [
            CashMovementState.PENDING,
            CashMovementState.SIGNED,
            CashMovementState.UNSIGNED_TSE_FAILURE,
            CashMovementState.UNSIGNED_REPLAY_PENDING,
          ],
        },
        lines: {
          some: {
            OR: [
              { invoice_id: invoiceId },
              { credit_note: { original_invoice_id: invoiceId } },
            ],
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: LIST_SIZE,
      include: MOVEMENT_VIEW_INCLUDE,
    });
    return {
      data: rows.map(toRegisterPaymentDto),
      usesRegister: await usesCashRegister(this.prisma, {
        tenantId,
        siteId,
        mode: site.legal_entity.rksv_mode,
      }),
      outstanding: computeInvoiceBalance(invoice).outstanding.toFixed(2),
      siteTimezone: invoice.site?.timezone ?? 'Europe/Berlin',
      customerEmail: invoice.customer.email,
    };
  }

  async view(
    tenantId: string,
    movementId: string,
  ): Promise<RegisterPaymentDto> {
    return toRegisterPaymentDto(
      await this.prisma.cashMovement.findFirstOrThrow({
        where: { id: movementId, tenant_id: tenantId },
        include: MOVEMENT_VIEW_INCLUDE,
      }),
    );
  }

  async one(siteId: string, movementId: string): Promise<RegisterPaymentDto> {
    const movement = await this.movement(siteId, movementId);
    return this.view(movement.tenant_id, movement.id);
  }

  /** A movement of another tenant or site is not found. */
  async movement(siteId: string, movementId: string): Promise<CashMovement> {
    const { tenantId } = await this.registers.site(siteId);
    const movement = await this.prisma.cashMovement.findFirst({
      where: { id: movementId, tenant_id: tenantId, site_id: siteId },
    });
    if (!movement) throw new NotFoundException('Cash movement not found');
    return movement;
  }

  /**
   * AUT-4490: a refused booking leaves a CANCELLED draft that keeps its key for good. Nothing was
   * booked, so a retry of the same request is stored under the next free key.
   */
  async requestKey(tenantId: string, idempotencyKey: string) {
    for (let attempt = 1; ; attempt++) {
      const key =
        attempt === 1 ? idempotencyKey : `${idempotencyKey}~${attempt}`;
      const movement = await this.byKey(tenantId, key);
      const refused =
        movement?.signing_state === CashMovementState.CANCELLED &&
        !movement.request_hash;
      if (!refused) return { key, movement };
    }
  }

  private byKey(tenantId: string, idempotencyKey: string) {
    return this.prisma.cashMovement.findFirst({
      where: { tenant_id: tenantId, idempotency_key: idempotencyKey },
    });
  }

  private opened(movement: CashMovement): RegisterPaymentOpenedDto {
    return {
      id: movement.id,
      number: movement.number,
      tseAvailable:
        movement.country === LegalEntityCountry.AT ||
        !!(movement.tse_data as { start?: unknown } | null)?.start,
    };
  }

  private replay(
    tenantId: string,
    movement: CashMovement,
    hash: string,
  ): Promise<RegisterPaymentDto> {
    if (movement.request_hash !== hash) throw alreadyFinished();
    return this.view(tenantId, movement.id);
  }

  /**
   * The DRAFT with its number, then the start of the TSE transaction (revision 1). An Austrian
   * cash movement is no sale and never reaches a provider.
   */
  async start(
    actor: RegisterActor,
    register: CashRegister,
    idempotencyKey: string,
    /** The count difference is booked while the register is locked for it. */
    { duringCount = false } = {},
  ): Promise<CashMovement> {
    const id = randomUUID();
    const draft = await this.prisma.$transaction(async (tx) => {
      // One number at a time per register; a number is never used again.
      await lockSitesAndAssertActive(tx, actor.tenantId, [register.site_id]);
      // Taking a register out of use holds the same lock (AUT-4687).
      const usable = await tx.cashRegister.findFirst({
        where: {
          id: register.id,
          tenant_id: actor.tenantId,
          state: { not: CashRegisterState.DECOMMISSIONED },
        },
        select: { id: true },
      });
      if (!usable) {
        throw invalid(
          'REGISTER_PAYMENT_TSE_NOT_CONFIGURED',
          'The TSE of this register is not set up.',
        );
      }
      if (!duringCount) await this.assertNotCounting(tx, register);
      const last = await tx.cashMovement.aggregate({
        where: { tenant_id: actor.tenantId, register_id: register.id },
        _max: { number: true },
      });
      return tx.cashMovement.create({
        data: {
          id,
          tenant_id: actor.tenantId,
          site_id: register.site_id,
          register_id: register.id,
          country: register.country,
          number: (last._max.number ?? 0) + 1,
          user_id: actor.userId,
          started_at: new Date(),
          idempotency_key: idempotencyKey,
        },
      });
    });
    return register.country === LegalEntityCountry.DE
      ? this.startTse(register, draft)
      : draft;
  }

  /** AUT-4491: between the count and the closing nothing is booked. */
  private async assertNotCounting(tx: Tx, register: CashRegister) {
    const current = await tx.cashRegister.findFirstOrThrow({
      where: { id: register.id, tenant_id: register.tenant_id },
      select: { closing_started_at: true },
    });
    if (countRunning(current)) {
      throw new ConflictException({
        code: 'REGISTER_CLOSING_IN_PROGRESS',
        message: 'The till is being counted. Wait until the day is closed.',
      });
    }
  }

  private async startTse(
    register: CashRegister,
    draft: CashMovement,
  ): Promise<CashMovement> {
    try {
      const started = await this.tse.startTransaction(
        tseRef(register),
        draft.id,
      );
      return await this.prisma.cashMovement.update({
        where: { id: draft.id, tenant_id: draft.tenant_id },
        data: { tse_data: { start: storedTransaction(started) } },
      });
    } catch (error) {
      if (!(error instanceof TseProviderError)) throw error;
      // Wrong environment or no keys: refused before any money is taken.
      if (
        error.kind === 'environment_mismatch' ||
        error.kind === 'not_configured'
      ) {
        await this.abandon(draft.tenant_id, register, draft.id);
        throw error.kind === 'environment_mismatch'
          ? invalid(
              'REGISTER_PAYMENT_TSE_ENVIRONMENT',
              'The TSE environment does not match the register.',
            )
          : invalid(
              'REGISTER_PAYMENT_TSE_NOT_CONFIGURED',
              'The TSE of this register is not set up.',
            );
      }
      // Not reachable: the dialog stays usable, "Bezahlt" tries the start again.
      return draft;
    }
  }

  private async assertInvoicesAtSite(
    actor: RegisterActor,
    siteId: string,
    invoiceIds: string[],
  ) {
    const found = await this.prisma.invoice.findMany({
      where: {
        tenant_id: actor.tenantId,
        site_id: siteId,
        id: { in: invoiceIds },
      },
      select: { customer_id: true },
    });
    if (
      found.length !== invoiceIds.length ||
      new Set(found.map((row) => row.customer_id)).size !== 1
    ) {
      throw this.mixed();
    }
  }

  private mixed() {
    return invalid(
      'REGISTER_PAYMENT_CUSTOMER_MIXED',
      'All invoices must belong to the same customer and site.',
    );
  }

  /** Locks in the order of the other payment paths; returns the state now. */
  async lockMovement(
    tx: Tx,
    actor: RegisterActor,
    register: CashRegister,
    movement: CashMovement,
  ): Promise<CashMovementState> {
    await lockSitesBeforeFinanceSettings(tx, actor.tenantId, [
      register.site_id,
    ]);
    await lockFinanceSettingsAndAssertOpen(
      tx,
      actor.tenantId,
      new Date(),
      register.legal_entity_id,
    );
    // A no-op write holds the row, so closing the dialog cannot cancel while money is booked.
    const held = await tx.cashMovement.updateMany({
      where: {
        id: movement.id,
        tenant_id: actor.tenantId,
        signing_state: CashMovementState.DRAFT,
      },
      data: { signing_state: CashMovementState.DRAFT },
    });
    if (held.count === 1) return CashMovementState.DRAFT;
    const current = await tx.cashMovement.findFirstOrThrow({
      where: { id: movement.id, tenant_id: actor.tenantId },
      select: { signing_state: true },
    });
    return current.signing_state;
  }

  /** The open balances, read under the site lock: two users cannot settle the same one. */
  private async lockedInvoices(
    tx: Tx,
    actor: RegisterActor,
    siteId: string,
    shares: InvoiceShare[],
  ): Promise<PaymentInvoice[]> {
    const rows = await tx.invoice.findMany({
      where: {
        tenant_id: actor.tenantId,
        site_id: siteId,
        legal_entity_id: actor.site.legal_entity_id,
        id: { in: shares.map((share) => share.invoiceId) },
      },
      select: paymentInvoiceSelect(actor.tenantId),
    });
    if (
      rows.length !== shares.length ||
      new Set(rows.map((row) => row.customer_id)).size !== 1
    ) {
      throw this.mixed();
    }
    return shares.map((share) => {
      const invoice = rows.find((row) => row.id === share.invoiceId)!;
      assertSettlementInvoiceSlice(invoice as never, actor.site.legal_entity, {
        cashRegister: true,
      });
      const balance = computeInvoiceBalance(invoice);
      if (balance.pending.gt(0)) {
        throw new ConflictException({
          code: 'SETTLEMENT_NOT_IN_SLICE',
          message: 'A payment of this invoice is still open.',
        });
      }
      if (share.amount.gt(balance.outstanding)) {
        throw invalid(
          'SETTLEMENT_AMOUNT_EXCEEDS_OUTSTANDING',
          'The amount exceeds the open amount.',
        );
      }
      return invoice;
    });
  }

  async assertAmlChecked(
    tx: Tx,
    tenantId: string,
    parts: TenderShare[],
    confirmed: boolean | undefined,
  ) {
    if (confirmed) return;
    const earlier = await earlierCash(
      tx,
      tenantId,
      parts.map((part) => part.invoiceId),
    );
    if (needsAmlConfirmation(parts, earlier)) {
      throw invalid(
        'CASH_AML_CONFIRMATION_REQUIRED',
        'Confirm that the money laundering duties were checked.',
      );
    }
  }

  /** Lines, tenders and PENDING payments; only then does the movement leave DRAFT. */
  private async book(
    tx: Tx,
    input: {
      actor: RegisterActor;
      register: CashRegister;
      movement: CashMovement;
      dto: PayRegisterPaymentDto;
      hash: string;
      tenders: Tenders;
      parts: TenderShare[];
      shares: InvoiceShare[];
      invoices: PaymentInvoice[];
      cashierName: string | null;
    },
  ) {
    const { actor, register, movement, dto, tenders, shares, invoices } = input;
    const where = {
      tenant_id: actor.tenantId,
      site_id: register.site_id,
      movement_id: movement.id,
    };
    await tx.cashMovementLine.createMany({
      data: shares.map((share) => ({
        ...where,
        business_case: CashBusinessCase.FORDERUNGSAUFLOESUNG,
        vat_key: PAYMENT_VAT_KEY,
        amount: share.amount,
        invoice_id: share.invoiceId,
      })),
    });
    const tenderRows = [
      { kind: CashTenderKind.CASH, amount: tenders.cash },
      { kind: CashTenderKind.CARD, amount: tenders.card },
    ].filter((row) => row.amount.gt(0));
    await tx.cashMovementTender.createMany({
      data: tenderRows.map((row) => ({ ...where, ...row })),
    });
    const snapshot = await this.snapshot(tx, {
      register,
      cashierName: input.cashierName,
      invoices: shares.map((share, index) => ({
        number: invoices[index].invoice_number ?? '',
        date: invoices[index].date.toISOString(),
        amount: share.amount.toFixed(2),
      })),
      tenders: tenderRows,
      change: tenders.cash.gt(0) ? tenders : null,
      late: dto.lateEntry,
    });
    const endedAt = new Date();
    await tx.cashMovement.update({
      where: { id: movement.id, tenant_id: actor.tenantId },
      data: {
        signing_state: CashMovementState.PENDING,
        ended_at: endedAt,
        request_hash: input.hash,
        request_body: forSigning(movement, endedAt, snapshot),
        reason: dto.lateEntry?.reason,
        original_time: dto.lateEntry && new Date(dto.lateEntry.paperTime),
        original_receipt_number: dto.lateEntry?.paperNumber,
      },
    });
    await tx.payment.createMany({
      data: input.parts.map((part, index) => ({
        tenant_id: actor.tenantId,
        invoice_id: part.invoiceId,
        site_id: register.site_id,
        legal_entity_id: register.legal_entity_id,
        recorded_by_user_id: actor.userId,
        status: PaymentStatus.PENDING,
        method: part.kind,
        amount: part.amount,
        currency: 'EUR',
        idempotency_key: `${movement.idempotency_key}:${index + 1}`,
        request_hash: input.hash,
        cash_movement_id: movement.id,
        // Status to restore when a correction reverses the payment.
        bank_reopen_status: invoices.find((row) => row.id === part.invoiceId)!
          .status,
      })),
    });
    if (dto.lateEntry) await this.logAcpOutage(tx, register, dto.lateEntry);
  }

  private async logAcpOutage(
    tx: Tx,
    register: CashRegister,
    late: LateEntryDto,
  ) {
    const [started, ended] = [late.outageStart, late.outageEnd].map(
      (value) => new Date(value),
    );
    if (ended < started || ended > new Date()) {
      throw invalid(
        'REGISTER_PAYMENT_AMOUNT_INVALID',
        'The outage times are not possible.',
      );
    }
    await tx.registerOutage.create({
      data: {
        tenant_id: register.tenant_id,
        site_id: register.site_id,
        register_id: register.id,
        kind: RegisterOutageKind.ACP,
        started_at: started,
        ended_at: ended,
        reason: late.reason,
      },
    });
  }

  async snapshot(
    tx: Tx,
    input: {
      register: CashRegister;
      cashierName: string | null;
      invoices: ReceiptSnapshot['invoices'];
      tenders: { kind: CashTenderKind; amount: Prisma.Decimal }[];
      change: Tenders | null;
      late?: LateEntryDto;
      correction?: ReceiptSnapshot['correction'];
    },
  ): Promise<ReceiptSnapshot> {
    const entity = await tx.legalEntity.findFirstOrThrow({
      where: {
        id: input.register.legal_entity_id,
        tenant_id: input.register.tenant_id,
      },
    });
    return {
      company: {
        name: entity.name,
        addressStreet: entity.address_street ?? '',
        addressZip: entity.address_zip ?? '',
        addressCity: entity.address_city ?? '',
        taxNumber: entity.tax_number,
        vatId: entity.vat_id,
      },
      registerSerial: input.register.serial_number ?? '',
      env: input.register.env,
      cashierName: input.cashierName,
      invoices: input.invoices,
      tenders: input.tenders.map((tender) => ({
        kind: tender.kind,
        amount: tender.amount.toFixed(2),
      })),
      cashGiven: input.change?.cashGiven.toFixed(2) ?? null,
      change: input.change?.change.toFixed(2) ?? null,
      paper: input.late
        ? { time: input.late.paperTime, number: input.late.paperNumber }
        : null,
      correction: input.correction ?? null,
    };
  }

  async assertCorrectable(tenantId: string, original: CashMovement) {
    if (
      (!hasReceipt(original.signing_state) &&
        original.signing_state !== CashMovementState.NOT_REQUIRED) ||
      original.corrects_movement_id !== null ||
      // One half of a transfer between registers: move the money back instead.
      original.counterparty === CashCounterparty.REGISTER
    ) {
      throw notCorrectable();
    }
    // A count difference is put right by the next count.
    const difference = await this.prisma.cashMovementLine.findFirst({
      where: {
        tenant_id: tenantId,
        movement_id: original.id,
        business_case: CashBusinessCase.DIFFERENZ_SOLL_IST,
      },
      select: { id: true },
    });
    if (difference) throw notCorrectable();
    const earlier = await this.prisma.cashMovement.findFirst({
      where: { tenant_id: tenantId, corrects_movement_id: original.id },
      select: { id: true },
    });
    if (earlier) throw notCorrectable('REGISTER_PAYMENT_ALREADY_CORRECTED');
  }

  /** The same business cases, VAT keys and payment kinds with reversed signs; no payment rows. */
  async bookCorrection(
    tx: Tx,
    input: {
      actor: RegisterActor;
      register: CashRegister;
      original: CashMovement;
      correction: CashMovement;
      reason: string;
      cashierName: string | null;
      /** AUT-4491: a corrected payment kind checks the till after the new payment. */
      methodFix?: { takesBackClosingId: string | null };
    },
  ) {
    const { actor, register, original, correction } = input;
    await this.lockMovement(tx, actor, register, correction);
    const scope = { tenant_id: actor.tenantId, movement_id: original.id };
    const lines = await tx.cashMovementLine.findMany({
      where: scope,
      include: { invoice: { select: { invoice_number: true, date: true } } },
    });
    const tenders = await tx.cashMovementTender.findMany({ where: scope });
    const where = {
      tenant_id: actor.tenantId,
      site_id: register.site_id,
      movement_id: correction.id,
    };
    await tx.cashMovementLine.createMany({
      data: lines.map((line) => ({
        ...where,
        business_case: line.business_case,
        vat_key: line.vat_key,
        vat_rate: line.vat_rate,
        amount: line.amount.negated(),
        invoice_id: line.invoice_id,
        credit_note_id: line.credit_note_id,
        old_document_number: line.old_document_number,
        old_document_date: line.old_document_date,
        old_document_customer_name: line.old_document_customer_name,
        accounting_credit_note_number: line.accounting_credit_note_number,
        accounting_credit_note_date: line.accounting_credit_note_date,
      })),
    });
    const reversed = tenders.map((tender) => ({
      kind: tender.kind,
      amount: tender.amount.negated(),
    }));
    await tx.cashMovementTender.createMany({
      data: reversed.map((row) => ({ ...where, ...row })),
    });
    if (!input.methodFix) {
      await assertTillCovers(tx, actor.tenantId, register.id, cashOf(reversed));
    }
    if (original.counterparty === CashCounterparty.SAFE) {
      await this.mirrorSafeEntry(tx, actor, original, correction, {
        userName: input.cashierName,
      });
    }
    const frozen = original.request_body as ReceiptSnapshot | null;
    const snapshot =
      frozen &&
      (await this.snapshot(tx, {
        register,
        cashierName: input.cashierName,
        invoices: frozen.invoices.map((entry) => ({
          ...entry,
          amount: new Prisma.Decimal(entry.amount).negated().toFixed(2),
        })),
        tenders: reversed,
        change: null,
        correction: { number: original.number, reason: input.reason },
      }));
    const endedAt = new Date();
    await tx.cashMovement.update({
      where: { id: correction.id, tenant_id: actor.tenantId },
      data: {
        signing_state:
          original.signing_state === CashMovementState.NOT_REQUIRED
            ? CashMovementState.NOT_REQUIRED
            : CashMovementState.PENDING,
        ended_at: endedAt,
        reason: input.reason,
        corrects_movement_id: original.id,
        takes_back_closing_id: input.methodFix?.takesBackClosingId,
        counterparty: original.counterparty,
        request_hash: createHash('sha256').update(original.id).digest('hex'),
        request_body: snapshot
          ? forSigning(correction, endedAt, snapshot)
          : Prisma.DbNull,
      },
    });
  }

  private async mirrorSafeEntry(
    tx: Tx,
    actor: RegisterActor,
    original: CashMovement,
    correction: CashMovement,
    by: { userName: string | null },
  ) {
    const entry = await tx.cashSafeEntry.findFirstOrThrow({
      where: { tenant_id: actor.tenantId, movement_id: original.id },
    });
    await assertSafeCovers(
      tx,
      actor.tenantId,
      entry.site_id,
      entry.amount.negated(),
    );
    await tx.cashSafeEntry.create({
      data: {
        tenant_id: actor.tenantId,
        site_id: entry.site_id,
        kind: entry.kind,
        amount: entry.amount.negated(),
        movement_id: correction.id,
        user_id: actor.userId,
        user_name: by.userName,
        idempotency_key: `correction:${correction.id}`,
      },
    });
  }
}
