import { randomUUID } from 'node:crypto';
import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  CashBusinessCase,
  CashCounterparty,
  CashSafeEntryKind,
  LegalEntityCountry,
  Prisma,
  RksvMode,
} from '@prisma/client';
import { PdfStorage } from '../../common/pdf/pdf-storage.js';
import { lockFinanceSettings } from '../../finance/fiscal-lock.helpers.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { readPurchaseDocument } from '../../purchase/purchase-invoice-document.helpers.js';
import { lockSitesBeforeFinanceSettings } from '../../site/document-retarget.helpers.js';
import { CashActorService } from '../cash-actor.service.js';
import { loadCashLimits } from '../cash-register-limits.js';
import { CashRegisterSiteService } from '../cash-register-site.service.js';
import {
  RegisterContextService,
  type RegisterActor,
} from '../payment/register-context.service.js';
import { assertSafeCovers, safeBalance } from './cash-balance.js';
import type {
  CashExpenseBookingDto,
  CashMovementResultDto,
  CashOtherIncomeDto,
  CashPrivateMovementDto,
  CashTransferDto,
  SafeBankDepositDto,
  SafeCountDto,
} from './cash-movement.dto.js';
import {
  RegisterBookingService,
  type BookingLine,
  type BookingPart,
} from './register-booking.service.js';

type Tx = Prisma.TransactionClient;

/** Cash movements carry no VAT: key 5 (0 %). An expense has the key of its voucher. */
const NO_VAT_KEY = 5;
const VAT_KEYS: Record<string, number> = {
  '19': 1,
  '20': 1,
  '7': 2,
  '10': 2,
  '13': 3,
  '0': NO_VAT_KEY,
};

function refuse(code: string, message: string) {
  return new UnprocessableEntityException({ code, message });
}

export function positive(amount: string): Prisma.Decimal {
  const value = new Prisma.Decimal(amount);
  if (value.lte(0)) {
    throw refuse(
      'REGISTER_PAYMENT_AMOUNT_INVALID',
      'The amount must be above zero.',
    );
  }
  return value;
}

/** One line and one cash tender with the same signed amount. */
function cashPart(
  businessCase: CashBusinessCase,
  amount: Prisma.Decimal,
  line: Partial<BookingLine> = {},
): Pick<BookingPart, 'lines' | 'tenders'> {
  return {
    lines: [
      { business_case: businessCase, vat_key: NO_VAT_KEY, amount, ...line },
    ],
    tenders: [{ kind: 'CASH', amount }],
  };
}

/** AUT-4490: movements that are no sale, and the safe of the site. */
@Injectable()
export class CashMovementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registers: RegisterContextService,
    private readonly sites: CashRegisterSiteService,
    private readonly actors: CashActorService,
    private readonly booking: RegisterBookingService,
    private readonly storage: PdfStorage,
  ) {}

  /** Change money, bank deposit, safe, or transfer to another till (two linked movements). */
  async transfer(
    siteId: string,
    registerId: string,
    dto: CashTransferDto,
  ): Promise<CashMovementResultDto> {
    const { actor, register } = await this.registers.atRegister(
      siteId,
      registerId,
    );
    const value = positive(dto.amount);
    const amount = dto.direction === 'OUT' ? value.negated() : value;
    const counterparty = CashCounterparty[dto.counterparty];
    const payload = [
      'transfer',
      registerId,
      dto.direction,
      dto.counterparty,
      dto.targetRegisterId ?? null,
      value.toFixed(2),
    ];
    const part = (
      at: typeof register,
      signed: Prisma.Decimal,
      group?: string,
    ): BookingPart => ({
      register: at,
      ...cashPart(CashBusinessCase.GELDTRANSIT, signed),
      data: { counterparty, transfer_group_id: group },
    });
    if (counterparty === CashCounterparty.REGISTER) {
      if (dto.direction !== 'OUT' || dto.targetRegisterId === registerId) {
        throw refuse(
          'CASH_TRANSFER_TARGET_INVALID',
          'Choose another register as the destination.',
        );
      }
      const target = await this.registers.atRegister(
        siteId,
        dto.targetRegisterId!,
      );
      const group = randomUUID();
      return {
        ids: await this.booking.record({
          actor,
          idempotencyKey: dto.idempotencyKey,
          payload,
          parts: [
            part(register, amount, group),
            part(target.register, amount.negated(), group),
          ],
        }),
      };
    }
    const toSafe = counterparty === CashCounterparty.SAFE;
    const userName = await this.actors.nameOf(actor.tenantId, actor.userId);
    return {
      ids: await this.booking.record({
        actor,
        idempotencyKey: dto.idempotencyKey,
        payload,
        parts: [part(register, amount)],
        check: toSafe
          ? (db) =>
              assertSafeCovers(db, actor.tenantId, siteId, amount.negated())
          : undefined,
        after: toSafe
          ? async (tx, [movement]) => {
              await tx.cashSafeEntry.create({
                data: {
                  tenant_id: actor.tenantId,
                  site_id: siteId,
                  kind: amount.lt(0)
                    ? CashSafeEntryKind.FROM_TILL
                    : CashSafeEntryKind.TO_TILL,
                  amount: amount.negated(),
                  movement_id: movement.id,
                  user_id: actor.userId,
                  user_name: userName,
                  idempotency_key: dto.idempotencyKey,
                },
              });
            }
          : undefined,
      }),
    };
  }

  async expense(
    siteId: string,
    registerId: string,
    dto: CashExpenseBookingDto,
    file: { originalname?: string; buffer?: Buffer } | undefined,
  ): Promise<CashMovementResultDto> {
    const { actor, register } = await this.registers.atRegister(
      siteId,
      registerId,
    );
    const value = positive(dto.amount);
    const rates =
      register.country === LegalEntityCountry.DE
        ? ['0', '7', '19']
        : ['0', '10', '13', '20'];
    if (!rates.includes(dto.vatRate)) {
      throw refuse(
        'CASH_VAT_RATE_INVALID',
        'Choose a VAT rate of the country.',
      );
    }
    const voucher = await this.storeVoucher(actor.tenantId, file);
    return {
      ids: await this.booking.record({
        actor,
        idempotencyKey: dto.idempotencyKey,
        payload: [
          'expense',
          registerId,
          value.toFixed(2),
          dto.purpose,
          dto.vatRate,
          voucher.key,
        ],
        parts: [
          {
            register,
            ...cashPart(CashBusinessCase.AUSZAHLUNG, value.negated(), {
              vat_key: VAT_KEYS[dto.vatRate],
              vat_rate: new Prisma.Decimal(dto.vatRate),
            }),
            data: {
              reason: dto.purpose,
              approval_id: await this.approvalFor(
                actor,
                registerId,
                value,
                dto.approvalId,
                dto.idempotencyKey,
              ),
              voucher_key: voucher.key,
              voucher_name: voucher.name,
              voucher_content_type: voucher.contentType,
            },
          },
        ],
      }),
    };
  }

  async otherIncome(
    siteId: string,
    registerId: string,
    dto: CashOtherIncomeDto,
  ): Promise<CashMovementResultDto> {
    const { actor, register } = await this.registers.atRegister(
      siteId,
      registerId,
    );
    const value = positive(dto.amount);
    return {
      ids: await this.booking.record({
        actor,
        idempotencyKey: dto.idempotencyKey,
        payload: ['income', registerId, value.toFixed(2), dto.reason],
        parts: [
          {
            register,
            ...cashPart(CashBusinessCase.EINZAHLUNG, value),
            data: {
              reason: dto.reason,
              approval_id: await this.approvalFor(
                actor,
                registerId,
                value,
                dto.approvalId,
                dto.idempotencyKey,
              ),
            },
          },
        ],
      }),
    };
  }

  async privateMovement(
    siteId: string,
    registerId: string,
    dto: CashPrivateMovementDto,
  ): Promise<CashMovementResultDto> {
    const { actor, register } = await this.registers.atRegister(
      siteId,
      registerId,
    );
    const owner = await this.prisma.legalEntity.findFirstOrThrow({
      where: { id: register.legal_entity_id, tenant_id: actor.tenantId },
      select: { private_owner: true },
    });
    if (!owner.private_owner) {
      throw refuse(
        'CASH_PRIVATE_NOT_ALLOWED',
        'This company has no private owner.',
      );
    }
    const value = positive(dto.amount);
    const deposit = dto.kind === 'DEPOSIT';
    return {
      ids: await this.booking.record({
        actor,
        idempotencyKey: dto.idempotencyKey,
        payload: ['private', registerId, dto.kind, value.toFixed(2)],
        parts: [
          {
            register,
            ...cashPart(
              deposit
                ? CashBusinessCase.PRIVATEINLAGE
                : CashBusinessCase.PRIVATENTNAHME,
              deposit ? value : value.negated(),
            ),
          },
        ],
      }),
    };
  }

  /** Safe to bank touches no till: an entry in the cash book without a signature. */
  async safeToBank(siteId: string, dto: SafeBankDepositDto): Promise<void> {
    const value = positive(dto.amount);
    await this.safeEntry(siteId, dto.idempotencyKey, async (tx, scope) => {
      await assertSafeCovers(tx, scope.tenant_id, siteId, value.negated());
      return { kind: CashSafeEntryKind.TO_BANK, amount: value.negated() };
    });
  }

  async countSafe(siteId: string, dto: SafeCountDto): Promise<void> {
    const counted = new Prisma.Decimal(dto.counted);
    await this.safeEntry(siteId, dto.idempotencyKey, async (tx, scope) => {
      const difference = counted.minus(
        await safeBalance(tx, scope.tenant_id, siteId),
      );
      if (!difference.isZero() && !dto.note) {
        throw refuse('CASH_SAFE_NOTE_REQUIRED', 'A difference needs a note.');
      }
      return {
        kind: CashSafeEntryKind.COUNT,
        amount: difference,
        counted,
        note: dto.note || null,
      };
    });
  }

  private async safeEntry(
    siteId: string,
    idempotencyKey: string,
    build: (
      tx: Tx,
      scope: { tenant_id: string },
    ) => Promise<
      Pick<
        Prisma.CashSafeEntryUncheckedCreateInput,
        'kind' | 'amount' | 'counted' | 'note'
      >
    >,
  ): Promise<void> {
    const { tenantId, site } = await this.sites.loadSite(siteId);
    const mode = site.legal_entity.rksv_mode;
    if (
      mode !== RksvMode.REQUIRED_ACP_TSE &&
      mode !== RksvMode.REQUIRED_ACP_RKSV
    ) {
      throw refuse('CASH_REGISTER_NOT_AVAILABLE', 'This site has no register.');
    }
    const userId = await this.actors.currentUserId(tenantId);
    const userName = await this.actors.nameOf(tenantId, userId);
    await this.prisma.$transaction(async (tx) => {
      // The same locks as a till movement, so the safe balance cannot be spent twice.
      await lockSitesBeforeFinanceSettings(tx, tenantId, [siteId]);
      await lockFinanceSettings(tx, tenantId);
      const known = await tx.cashSafeEntry.findFirst({
        where: { tenant_id: tenantId, idempotency_key: idempotencyKey },
        select: { id: true },
      });
      if (known) return;
      await tx.cashSafeEntry.create({
        data: {
          ...(await build(tx, { tenant_id: tenantId })),
          tenant_id: tenantId,
          site_id: siteId,
          user_id: userId,
          user_name: userName,
          idempotency_key: idempotencyKey,
        },
      });
    });
  }

  /** Above the limit a second person has confirmed exactly this amount; used once. */
  private async approvalFor(
    actor: RegisterActor,
    registerId: string,
    amount: Prisma.Decimal,
    approvalId: string | undefined,
    idempotencyKey: string,
  ): Promise<string | null> {
    if (actor.unlimited) return null;
    const limits = await loadCashLimits(
      this.prisma,
      actor.tenantId,
      actor.site.legal_entity_id,
    );
    if (amount.lte(limits.smallExpense)) return null;
    const confirmed =
      approvalId &&
      (await this.prisma.cashApproval.findFirst({
        where: {
          id: approvalId,
          tenant_id: actor.tenantId,
          register_id: registerId,
          action: 'EXPENSE',
          amount,
          requested_by_user_id: actor.userId,
          confirmed_at: { not: null },
        },
        select: { id: true },
      }));
    const used =
      confirmed &&
      (await this.prisma.cashMovement.findFirst({
        where: {
          tenant_id: actor.tenantId,
          approval_id: approvalId,
          // This request's own movement, also under the key of a retry.
          NOT: {
            OR: [
              { idempotency_key: idempotencyKey },
              { idempotency_key: { startsWith: `${idempotencyKey}~` } },
            ],
          },
          signing_state: { notIn: ['DRAFT', 'CANCELLED'] },
        },
        select: { id: true },
      }));
    if (!confirmed || used) {
      throw new ForbiddenException({
        code: 'CASH_APPROVAL_REQUIRED',
        message: 'A second person has to confirm this amount.',
      });
    }
    return approvalId;
  }

  private async storeVoucher(
    tenantId: string,
    file: { originalname?: string; buffer?: Buffer } | undefined,
  ) {
    const { body, type, sha256 } = readPurchaseDocument(file?.buffer);
    const key = `cash-vouchers/${tenantId}/${sha256}.${type.extension}`;
    try {
      await this.storage.publishImmutableObject({
        key,
        body,
        contentType: type.contentType,
        customMetadata: {
          tenant_id: tenantId,
          document_kind: 'CASH_VOUCHER',
        },
      });
    } catch (error) {
      // The same bytes were stored before: the object is content-addressed.
      if ((error as { code?: unknown }).code !== 412) throw error;
    }
    return {
      key,
      name: (file?.originalname ?? `voucher.${type.extension}`).slice(0, 120),
      contentType: type.contentType,
    };
  }

  /** Supervisors read every voucher of the site, others only those of a register they may work at. */
  private async assertMayReadVoucher(siteId: string, registerId: string) {
    const access = await this.actors.resolveAccess();
    const isSupervisor =
      access?.permissions.has('cash_register.safe.manage') ||
      access?.permissions.has('cash_register.approval.confirm');
    if (!isSupervisor) await this.actors.atRegister(siteId, registerId);
  }

  async voucher(siteId: string, movementId: string) {
    const { tenantId } = await this.sites.loadSite(siteId);
    const movement = await this.prisma.cashMovement.findFirst({
      where: { id: movementId, tenant_id: tenantId, site_id: siteId },
      select: {
        register_id: true,
        voucher_key: true,
        voucher_content_type: true,
        number: true,
      },
    });
    if (!movement?.voucher_key) {
      throw new NotFoundException('Voucher not found');
    }
    await this.assertMayReadVoucher(siteId, movement.register_id);
    const object = await this.storage.getPdfStream({
      key: movement.voucher_key,
    });
    const extension = movement.voucher_key.split('.').pop();
    return {
      stream: object.stream,
      contentType: movement.voucher_content_type ?? 'application/pdf',
      fileName: `Beleg-${movement.number}.${extension}`,
    };
  }
}
