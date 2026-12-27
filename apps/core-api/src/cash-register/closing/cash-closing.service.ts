import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  CashBusinessCase,
  CashMovementState,
  Prisma,
  type CashClosing,
  type CashRegister,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { lockSitesAndAssertActive } from '../../site/document-retarget.helpers.js';
import { CashActorService } from '../cash-actor.service.js';
import { CLOSING_LOCK_MS, countRunning, openDayBefore } from '../cash-day.js';
import { loadCashLimits } from '../cash-register-limits.js';
import {
  BOOKED_STATES,
  cashOf,
  expectedCash,
} from '../movements/cash-balance.js';
import { RegisterBookingService } from '../movements/register-booking.service.js';
import {
  RegisterContextService,
  type RegisterActor,
} from '../payment/register-context.service.js';
import { RegisterPaymentService } from '../payment/register-payment.service.js';
import type {
  CashClosingDto,
  CashClosingListDto,
  CashReportDto,
  CloseCashDayDto,
  ExplainTerminalDifferenceDto,
} from './cash-closing.dto.js';
import {
  closingTotals,
  terminalExpected,
  type ClosingTotals,
} from './closing-figures.js';

type Tx = Prisma.TransactionClient;

const ZERO = new Prisma.Decimal(0);
const LIST_SIZE = 50;
/** Still open: they block the closing and are not part of any total. */
const OPEN_STATES: CashMovementState[] = [
  CashMovementState.DRAFT,
  CashMovementState.PENDING,
];

const PERIOD_INCLUDE = {
  lines: true,
  tenders: true,
} satisfies Prisma.CashMovementInclude;

type PeriodRow = Prisma.CashMovementGetPayload<{
  include: typeof PERIOD_INCLUDE;
}>;

function refuse(code: string, message: string) {
  return new UnprocessableEntityException({ code, message });
}

function conflict(code: string, message: string) {
  return new ConflictException({ code, message });
}

function changed() {
  return conflict(
    'REGISTER_CLOSING_CHANGED',
    'The till has changed. Count again.',
  );
}

function notStarted() {
  return conflict('REGISTER_CLOSING_NOT_STARTED', 'Start the count again.');
}

function noteRequired() {
  return refuse('REGISTER_CLOSING_NOTE_REQUIRED', 'A difference needs a note.');
}

/** Counted against expected, and the terminal report against the card payments (AUT-4491). */
function readCount(dto: CloseCashDayDto, expected: Prisma.Decimal) {
  if (!new Prisma.Decimal(dto.expected).equals(expected)) throw changed();
  const counted = new Prisma.Decimal(dto.counted);
  const difference = counted.minus(expected);
  const note = dto.note?.trim() || null;
  if (!difference.isZero() && !note) throw noteRequired();
  return { counted, difference, note: difference.isZero() ? null : note };
}

function readTerminal(dto: CloseCashDayDto, card: Prisma.Decimal) {
  if (dto.terminalTotal === undefined) {
    if (!card.isZero()) {
      throw refuse(
        'REGISTER_CLOSING_TERMINAL_REQUIRED',
        'Enter the total of the card terminal.',
      );
    }
    return { terminal_total: null, terminal_difference: null };
  }
  const total = new Prisma.Decimal(dto.terminalTotal);
  const difference = total.minus(card);
  const note = dto.terminalNote?.trim() || null;
  if (!difference.isZero() && !note) throw noteRequired();
  return {
    terminal_total: total,
    terminal_difference: difference,
    terminal_note: difference.isZero() ? null : note,
  };
}

/** Number, period and opening cash of the closing after `previous`. */
function follows(previous: CashClosing | null, rows: PeriodRow[], now: Date) {
  return {
    number: (previous?.number ?? 0) + 1,
    period_start: periodStart(previous, rows) ?? now,
    period_end: now,
    opening_cash: previous?.counted_cash ?? ZERO,
  };
}

function secondPersonState(
  approval: { confirmed_at: Date | null } | null,
): CashClosingDto['secondPerson'] {
  if (!approval) return 'NOT_NEEDED';
  return approval.confirmed_at ? 'CONFIRMED' : 'OPEN';
}

function terminalView(closing: CashClosing) {
  const difference = closing.terminal_difference;
  return {
    terminalTotal: closing.terminal_total?.toFixed(2) ?? null,
    terminalDifference: difference?.toFixed(2) ?? null,
    terminalNote: closing.terminal_note,
    terminalOpen:
      difference !== null &&
      !difference.isZero() &&
      closing.terminal_resolved_at === null,
    terminalResolutionNote: closing.terminal_resolution_note,
  };
}

/**
 * Count differences already booked in the open period: by this closing, or by an earlier try
 * whose closing was never written. They belong to the closing that ends the period.
 */
function bookedDifferences(rows: PeriodRow[]): PeriodRow[] {
  return rows.filter(
    (row) =>
      BOOKED_STATES.includes(row.signing_state) &&
      row.takes_back_closing_id === null &&
      row.lines.some(
        (line) => line.business_case === CashBusinessCase.DIFFERENZ_SOLL_IST,
      ),
  );
}

/**
 * The closing's own figures: the till holds the counted cash once the difference is booked, and
 * the difference is everything booked for it in this period.
 */
function countFigures(
  dto: CloseCashDayDto,
  till: Prisma.Decimal,
  rows: PeriodRow[],
) {
  if (!new Prisma.Decimal(dto.counted).equals(till)) throw changed();
  const differences = bookedDifferences(rows);
  const difference = cashOf(differences.flatMap((row) => row.tenders));
  const reason = differences.at(-1)?.reason ?? null;
  return {
    expected_cash: till.minus(difference),
    counted_cash: till,
    difference,
    difference_note: difference.isZero() ? null : reason,
  };
}

/** AUT-4491: expected cash, the count and the daily closing of one register. */
@Injectable()
export class CashClosingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registers: RegisterContextService,
    private readonly actors: CashActorService,
    private readonly booking: RegisterBookingService,
    private readonly payments: RegisterPaymentService,
  ) {}

  /** The intermediate report: changes nothing. */
  async report(siteId: string, registerId: string): Promise<CashReportDto> {
    const { actor, register } = await this.registers.atRegister(
      siteId,
      registerId,
    );
    return this.reportOf(actor, register);
  }

  /** From here until the closing, or its end, nothing is booked at this register. */
  async start(siteId: string, registerId: string): Promise<CashReportDto> {
    const { actor, register } = await this.registers.atRegister(
      siteId,
      registerId,
    );
    await this.registers.assertRecordsCash(actor, register);
    await this.prisma.$transaction(async (tx) => {
      await lockSitesAndAssertActive(tx, actor.tenantId, [register.site_id]);
      const { count } = await tx.cashRegister.updateMany({
        where: {
          id: register.id,
          tenant_id: actor.tenantId,
          OR: [
            { closing_started_at: null },
            { closing_user_id: actor.userId },
            {
              closing_started_at: {
                lt: new Date(Date.now() - CLOSING_LOCK_MS),
              },
            },
          ],
        },
        data: {
          closing_started_at: new Date(),
          closing_user_id: actor.userId,
        },
      });
      if (count === 0) {
        throw conflict(
          'REGISTER_CLOSING_IN_PROGRESS',
          'The till is being counted. Wait until the day is closed.',
        );
      }
    });
    return this.reportOf(actor, register);
  }

  async cancel(siteId: string, registerId: string): Promise<void> {
    const { actor, register } = await this.registers.atRegister(
      siteId,
      registerId,
    );
    await this.prisma.cashRegister.updateMany({
      where: {
        id: register.id,
        tenant_id: actor.tenantId,
        closing_user_id: actor.userId,
      },
      data: { closing_started_at: null, closing_user_id: null },
    });
  }

  /** Difference movement and closing, with the next number of the register. */
  async close(
    siteId: string,
    registerId: string,
    dto: CloseCashDayDto,
  ): Promise<CashClosingDto> {
    const { actor, register } = await this.registers.atRegister(
      siteId,
      registerId,
    );
    const earlier = await this.prisma.cashClosing.findFirst({
      where: {
        tenant_id: actor.tenantId,
        register_id: register.id,
        idempotency_key: dto.idempotencyKey,
      },
    });
    if (earlier) {
      // The answer got lost and a new count was started: it must not keep the register locked.
      await this.cancel(siteId, registerId);
      return this.view(earlier);
    }
    await this.registers.assertRecordsCash(actor, register);
    await this.refreshLock(actor, register);
    await this.bookDifference(actor, register, dto);
    const closing = await this.prisma.$transaction((tx) =>
      this.write(tx, actor, register, dto),
    );
    return this.view(closing);
  }

  /** Newest first; `cursor` is the last closing of the page before. */
  async list(
    siteId: string,
    registerId: string,
    cursor?: string,
  ): Promise<CashClosingListDto> {
    const { actor, register } = await this.registers.atRegister(
      siteId,
      registerId,
    );
    const where = { tenant_id: actor.tenantId, register_id: register.id };
    const after = cursor
      ? await this.prisma.cashClosing.findFirst({
          where: { ...where, id: cursor },
          select: { number: true },
        })
      : null;
    const rows = await this.prisma.cashClosing.findMany({
      where: { ...where, ...(after ? { number: { lt: after.number } } : {}) },
      orderBy: { number: 'desc' },
      take: LIST_SIZE + 1,
    });
    const page = rows.slice(0, LIST_SIZE);
    return {
      data: await this.views(actor.tenantId, page),
      nextCursor: rows.length > LIST_SIZE ? page[page.length - 1].id : null,
    };
  }

  async registerOf(siteId: string, registerId: string) {
    const { actor, register } = await this.registers.atRegister(
      siteId,
      registerId,
    );
    return { tenantId: actor.tenantId, name: register.name };
  }

  async one(siteId: string, registerId: string, closingId: string) {
    const { actor, register } = await this.registers.atRegister(
      siteId,
      registerId,
    );
    const closing = await this.prisma.cashClosing.findFirst({
      where: {
        id: closingId,
        tenant_id: actor.tenantId,
        register_id: register.id,
      },
    });
    if (!closing) throw new NotFoundException('Closing not found');
    return { closing, register, actor, dto: await this.view(closing) };
  }

  /** The only thing written to a closed day: why the terminal differed. Once. */
  async explainTerminal(
    siteId: string,
    registerId: string,
    closingId: string,
    dto: ExplainTerminalDifferenceDto,
  ): Promise<CashClosingDto> {
    const { closing, actor } = await this.one(siteId, registerId, closingId);
    await this.prisma.cashClosing.updateMany({
      where: {
        id: closing.id,
        tenant_id: actor.tenantId,
        terminal_resolved_at: null,
        terminal_difference: { not: 0 },
      },
      data: {
        terminal_resolved_at: new Date(),
        terminal_resolved_name: await this.actors.nameOf(
          actor.tenantId,
          actor.userId,
        ),
        terminal_resolution_note: dto.note.trim(),
      },
    });
    return (await this.one(siteId, registerId, closingId)).dto;
  }

  private async view(closing: CashClosing): Promise<CashClosingDto> {
    return (await this.views(closing.tenant_id, [closing]))[0];
  }

  /** Names and confirmations of a whole page in one query each. */
  private async views(
    tenantId: string,
    closings: CashClosing[],
  ): Promise<CashClosingDto[]> {
    const approvalIds = closings.flatMap((row) => row.approval_id ?? []);
    const [approvals, names] = await Promise.all([
      this.prisma.cashApproval.findMany({
        where: { tenant_id: tenantId, id: { in: approvalIds } },
      }),
      this.actors.namesOf(
        tenantId,
        closings.map((row) => row.user_id),
      ),
    ]);
    return closings.map((closing) => {
      const approval =
        approvals.find((row) => row.id === closing.approval_id) ?? null;
      return {
        id: closing.id,
        number: closing.number,
        periodStart: closing.period_start.toISOString(),
        periodEnd: closing.period_end.toISOString(),
        openingCash: closing.opening_cash.toFixed(2),
        expectedCash: closing.expected_cash.toFixed(2),
        countedCash: closing.counted_cash.toFixed(2),
        difference: closing.difference.toFixed(2),
        differenceNote: closing.difference_note,
        totals: closing.totals as unknown as ClosingTotals,
        userName: names.get(closing.user_id) ?? null,
        secondPerson: secondPersonState(approval),
        confirmedByName: approval?.confirmed_by_name ?? null,
        approvalId: closing.approval_id,
        ...terminalView(closing),
      };
    });
  }

  private async reportOf(
    actor: RegisterActor,
    register: CashRegister,
  ): Promise<CashReportDto> {
    const db = this.prisma as unknown as Tx;
    const [current, previous, rows, expected, limits] = await Promise.all([
      this.prisma.cashRegister.findFirstOrThrow({
        where: { id: register.id, tenant_id: actor.tenantId },
        select: { closing_started_at: true, closing_user_id: true },
      }),
      this.previous(db, register),
      this.periodRows(db, register),
      expectedCash(db, actor.tenantId, register.id),
      loadCashLimits(this.prisma, actor.tenantId, register.legal_entity_id),
    ]);
    const names = await this.names(actor.tenantId, rows);
    const countedByOther =
      countRunning(current) && current.closing_user_id !== actor.userId;
    return {
      periodStart: periodStart(previous, rows)?.toISOString() ?? null,
      openingCash: (previous?.counted_cash ?? ZERO).toFixed(2),
      expectedCash: expected.toFixed(2),
      terminalExpected: terminalExpected(rows).toFixed(2),
      totals: closingTotals(rows, names),
      openPayments: rows
        .filter((row) => OPEN_STATES.includes(row.signing_state))
        .map((row) => ({
          id: row.id,
          number: row.number,
          own: row.user_id === actor.userId,
          userName: names.get(row.user_id) ?? null,
          waiting: row.signing_state === CashMovementState.PENDING,
        })),
      countingBy: countedByOther
        ? await this.actors.nameOf(actor.tenantId, current.closing_user_id!)
        : null,
      openDayBefore: await openDayBefore(db, register),
      differenceLimit: limits.countDifference,
      decidesAlone: actor.unlimited,
    };
  }

  private previous(db: Tx, register: CashRegister) {
    return db.cashClosing.findFirst({
      where: { tenant_id: register.tenant_id, register_id: register.id },
      orderBy: { number: 'desc' },
    });
  }

  /** Everything of the open period, drafts and cancelled ones included. */
  private periodRows(db: Tx, register: CashRegister): Promise<PeriodRow[]> {
    return db.cashMovement.findMany({
      where: {
        tenant_id: register.tenant_id,
        register_id: register.id,
        closing_id: null,
      },
      orderBy: { number: 'asc' },
      include: PERIOD_INCLUDE,
    });
  }

  private names(tenantId: string, rows: PeriodRow[]) {
    return this.actors.namesOf(
      tenantId,
      rows.map((row) => row.user_id),
    );
  }

  /** The count belongs to the person who started it, and only while it is fresh. */
  private async refreshLock(actor: RegisterActor, register: CashRegister) {
    const { count } = await this.prisma.cashRegister.updateMany({
      where: {
        id: register.id,
        tenant_id: actor.tenantId,
        closing_user_id: actor.userId,
        closing_started_at: { gte: new Date(Date.now() - CLOSING_LOCK_MS) },
      },
      data: { closing_started_at: new Date() },
    });
    if (count === 0) throw notStarted();
  }

  /**
   * `DifferenzSollIst`, the last movement of the period. Signed before the closing is written, so
   * the closing knows whether it is unsigned. A repeated request finds it again.
   */
  private async bookDifference(
    actor: RegisterActor,
    register: CashRegister,
    dto: CloseCashDayDto,
  ) {
    const db = this.prisma as unknown as Tx;
    const rows = await this.periodRows(db, register);
    this.assertNoOpenPayments(rows);
    const { difference, note } = readCount(
      dto,
      await expectedCash(db, actor.tenantId, register.id),
    );
    // Refused before anything is booked.
    readTerminal(dto, terminalExpected(rows));
    if (difference.isZero()) return;
    const tries = bookedDifferences(rows).length;
    const key = `closing:${dto.idempotencyKey}`;
    await this.booking.record({
      actor,
      idempotencyKey: tries ? `${key}#${tries + 1}` : key,
      // Under the lock: a second tab has not booked its difference meanwhile.
      check: async (tx) => {
        const till = await expectedCash(tx, actor.tenantId, register.id);
        if (!till.equals(dto.expected)) throw changed();
      },
      payload: ['closing', register.id, difference.toFixed(2), note],
      duringCount: true,
      parts: [
        {
          register,
          lines: [
            {
              business_case: CashBusinessCase.DIFFERENZ_SOLL_IST,
              vat_key: 5,
              amount: difference,
            },
          ],
          tenders: [{ kind: 'CASH', amount: difference }],
          data: { reason: note },
        },
      ],
    });
  }

  private assertNoOpenPayments(rows: PeriodRow[]) {
    if (rows.some((row) => OPEN_STATES.includes(row.signing_state))) {
      throw conflict(
        'REGISTER_CLOSING_OPEN_PAYMENTS',
        'There are unfinished payments.',
      );
    }
  }

  /** Under the site lock: no number is used twice and no movement slips in. */
  private async write(
    tx: Tx,
    actor: RegisterActor,
    register: CashRegister,
    dto: CloseCashDayDto,
  ): Promise<CashClosing> {
    await lockSitesAndAssertActive(tx, actor.tenantId, [register.site_id]);
    const { count } = await tx.cashRegister.updateMany({
      where: {
        id: register.id,
        tenant_id: actor.tenantId,
        closing_user_id: actor.userId,
      },
      data: { closing_started_at: null, closing_user_id: null },
    });
    if (count === 0) throw notStarted();
    const rows = await this.periodRows(tx, register);
    this.assertNoOpenPayments(rows);
    const booked = rows.filter((row) =>
      BOOKED_STATES.includes(row.signing_state),
    );
    if (booked.length === 0) {
      throw refuse(
        'REGISTER_CLOSING_NOTHING_TO_CLOSE',
        'There is nothing to close.',
      );
    }
    const figures = countFigures(
      dto,
      await expectedCash(tx, actor.tenantId, register.id),
      rows,
    );
    const previous = await this.previous(tx, register);
    const now = new Date();
    const closing = await tx.cashClosing.create({
      data: {
        tenant_id: actor.tenantId,
        site_id: register.site_id,
        register_id: register.id,
        ...follows(previous, rows, now),
        ...figures,
        totals: closingTotals(
          rows,
          await this.names(actor.tenantId, rows),
        ) as unknown as Prisma.InputJsonObject,
        user_id: actor.userId,
        idempotency_key: dto.idempotencyKey,
        approval_id: await this.secondPerson(
          tx,
          actor,
          register,
          figures.difference,
        ),
        ...readTerminal(dto, terminalExpected(rows)),
      },
    });
    await tx.cashMovement.updateMany({
      where: {
        tenant_id: actor.tenantId,
        id: { in: rows.map((row) => row.id) },
      },
      data: { closing_id: closing.id },
    });
    return closing;
  }

  /** Above the limit the closing goes through; the confirmation stays open until someone gives it. */
  private async secondPerson(
    tx: Tx,
    actor: RegisterActor,
    register: CashRegister,
    difference: Prisma.Decimal,
  ): Promise<string | null> {
    if (actor.unlimited || difference.isZero()) return null;
    const limits = await loadCashLimits(
      this.prisma,
      actor.tenantId,
      actor.site.legal_entity_id,
    );
    if (difference.abs().lte(limits.countDifference)) return null;
    const approval = await tx.cashApproval.create({
      data: {
        tenant_id: actor.tenantId,
        register_id: register.id,
        action: 'CLOSING',
        amount: difference,
        requested_by_user_id: actor.userId,
        requested_by_name: await this.actors.nameOf(
          actor.tenantId,
          actor.userId,
        ),
      },
    });
    return approval.id;
  }
}

/** The first period starts with the first movement; every later one where the last ended. */
function periodStart(
  previous: CashClosing | null,
  rows: PeriodRow[],
): Date | null {
  return previous?.period_end ?? rows[0]?.started_at ?? null;
}
