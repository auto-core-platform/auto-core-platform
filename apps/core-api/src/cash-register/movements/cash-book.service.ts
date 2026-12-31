import { Injectable, NotFoundException } from '@nestjs/common';
import {
  CashBusinessCase,
  CashCounterparty,
  CashMovementState,
  CashRegisterState,
  LegalEntityCountry,
  Prisma,
  RksvMode,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CashActorService } from '../cash-actor.service.js';
import { loadCashLimits } from '../cash-register-limits.js';
import { CashRegisterSiteService } from '../cash-register-site.service.js';
import { hasTse } from '../payment/register-context.service.js';
import { hasReceipt } from '../payment/register-payment.view.js';
import { BOOKED_STATES, expectedCash, safeBalance } from './cash-balance.js';
import type {
  CashBookDto,
  CashBookEntryDto,
  CashBookQueryDto,
} from './cash-movement.dto.js';

const LIST_SIZE = 50;

/** One more than a page, to know whether there are older rows. */
function pageAfter(cursor: string | undefined) {
  return {
    take: LIST_SIZE + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  };
}

function pageOf<Row extends { id: string }>(found: Row[]) {
  const rows = found.slice(0, LIST_SIZE);
  return {
    rows,
    nextCursor: found.length > LIST_SIZE ? rows[LIST_SIZE - 1].id : null,
  };
}

const ENTRY_INCLUDE = {
  lines: {
    include: {
      invoice: { select: { invoice_number: true } },
      credit_note: { select: { credit_number: true } },
    },
  },
  tenders: true,
  corrections: { select: { signing_state: true } },
  payments: { select: { id: true }, take: 1 },
} satisfies Prisma.CashMovementInclude;

type Entry = Prisma.CashMovementGetPayload<{ include: typeof ENTRY_INCLUDE }>;
type Line = Entry['lines'][number];

const KIND_OF_CASE: Partial<
  Record<CashBusinessCase, CashBookEntryDto['kind']>
> = {
  [CashBusinessCase.GELDTRANSIT]: 'TRANSIT',
  [CashBusinessCase.AUSZAHLUNG]: 'EXPENSE',
  [CashBusinessCase.PRIVATEINLAGE]: 'PRIVATE_DEPOSIT',
  [CashBusinessCase.PRIVATENTNAHME]: 'PRIVATE_WITHDRAWAL',
  [CashBusinessCase.EINZAHLUNG]: 'OTHER_INCOME',
  [CashBusinessCase.DIFFERENZ_SOLL_IST]: 'DIFFERENCE',
};

/** What a movement is, from the business case, the references and the direction of the first booking. */
export function entryKind(
  line: Pick<
    Line,
    'business_case' | 'old_document_number' | 'accounting_credit_note_number'
  >,
  /** Signed as first booked: a correction is read the other way round. */
  amount: Prisma.Decimal,
): CashBookEntryDto['kind'] {
  const byCase = KIND_OF_CASE[line.business_case];
  if (byCase) return byCase;
  if (line.old_document_number) {
    return line.accounting_credit_note_number ? 'OLD_PAYOUT' : 'OLD_PAYMENT';
  }
  return amount.lt(0) ? 'REFUND' : 'INVOICE_PAYMENT';
}

/** By hand, once: not a correction, not the difference of a count, not half a register transfer. */
function correctableByHand(
  movement: Entry,
  kind: CashBookEntryDto['kind'],
  corrected: boolean,
): boolean {
  return (
    movement.corrects_movement_id === null &&
    !corrected &&
    // The difference of a count is corrected by the next count.
    kind !== 'DIFFERENCE' &&
    movement.counterparty !== CashCounterparty.REGISTER &&
    (hasReceipt(movement.signing_state) ||
      movement.signing_state === CashMovementState.NOT_REQUIRED)
  );
}

/** AUT-4491: whether "Zahlart berichtigen" is offered for a correctable entry. */
function paymentKindFixable(
  movement: Entry,
  kind: CashBookEntryDto['kind'],
): boolean {
  return (
    movement.country === LegalEntityCountry.DE &&
    (kind === 'INVOICE_PAYMENT' || kind === 'OLD_PAYMENT')
  );
}

function toEntry(movement: Entry): CashBookEntryDto {
  const sum = (kind: 'CASH' | 'CARD') =>
    movement.tenders
      .filter((tender) => tender.kind === kind)
      .reduce(
        (total, tender) => total.plus(tender.amount),
        new Prisma.Decimal(0),
      )
      .toFixed(2);
  // AUT-4499: a zero receipt has no line.
  const first = movement.lines.at(0);
  const isCorrection = movement.corrects_movement_id !== null;
  const corrected = movement.corrections.some((correction) =>
    BOOKED_STATES.includes(correction.signing_state),
  );
  const references = movement.lines
    .map(
      (line) =>
        line.old_document_number ??
        line.invoice?.invoice_number ??
        line.credit_note?.credit_number,
    )
    .filter(Boolean);
  const kind = first
    ? entryKind(first, isCorrection ? first.amount.negated() : first.amount)
    : 'ZERO_RECEIPT';
  const correctable = correctableByHand(movement, kind, corrected);
  return {
    id: movement.id,
    number: movement.number,
    createdAt: movement.createdAt.toISOString(),
    state: movement.signing_state,
    kind,
    counterparty: movement.counterparty,
    cash: sum('CASH'),
    card: sum('CARD'),
    reference: references.join(', ') || null,
    reason: movement.reason,
    isCorrection,
    corrected,
    correctable,
    methodCorrectable: correctable && paymentKindFixable(movement, kind),
    hasReceipt:
      hasReceipt(movement.signing_state) && movement.request_body !== null,
    hasVoucher: movement.voucher_key !== null,
  };
}

/** AUT-4490: the cash book of a site: tills with expected cash, the safe and the latest entries. */
@Injectable()
export class CashBookService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sites: CashRegisterSiteService,
    private readonly actors: CashActorService,
  ) {}

  async overview(
    siteId: string,
    { registerId, entriesCursor, safeCursor }: CashBookQueryDto = {},
  ): Promise<CashBookDto> {
    const { tenantId, site } = await this.sites.loadSite(siteId);
    const mode = site.legal_entity.rksv_mode;
    const usesRegister =
      mode === RksvMode.REQUIRED_ACP_TSE || mode === RksvMode.REQUIRED_ACP_RKSV;
    const entity = await this.prisma.legalEntity.findFirstOrThrow({
      where: { id: site.legal_entity_id, tenant_id: tenantId },
      select: { private_owner: true },
    });
    const limits = await loadCashLimits(
      this.prisma,
      tenantId,
      site.legal_entity_id,
    );
    const registers = usesRegister ? await this.mine(tenantId, siteId) : [];
    if (registerId && !registers.some((row) => row.id === registerId)) {
      throw new NotFoundException('Cash register not found');
    }
    const selected = registerId ?? registers[0]?.id ?? null;
    const db = this.prisma as unknown as Prisma.TransactionClient;
    const [entries, safeEntries, safe] = await Promise.all([
      selected ? this.entries(tenantId, selected, entriesCursor) : [],
      this.prisma.cashSafeEntry.findMany({
        where: { tenant_id: tenantId, site_id: siteId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageAfter(safeCursor),
      }),
      safeBalance(db, tenantId, siteId),
    ]);
    const movements = pageOf(entries);
    const safeRows = pageOf(safeEntries);
    return {
      usesRegister,
      country: site.legal_entity.country_iso,
      privateAllowed: entity.private_owner,
      smallExpenseLimit: limits.smallExpense,
      registers: await Promise.all(
        registers.map(async (register) => ({
          id: register.id,
          name: register.name,
          testEnvironment: register.env === 'TEST',
          expectedCash: (await expectedCash(db, tenantId, register.id)).toFixed(
            2,
          ),
        })),
      ),
      registerId: selected,
      safeBalance: safe.toFixed(2),
      entries: movements.rows.map(toEntry),
      entriesNextCursor: movements.nextCursor,
      safeEntriesNextCursor: safeRows.nextCursor,
      safeEntries: safeRows.rows.map((entry) => ({
        id: entry.id,
        kind: entry.kind,
        amount: entry.amount.toFixed(2),
        note: entry.note,
        userName: entry.user_name,
        createdAt: entry.createdAt.toISOString(),
      })),
    };
  }

  private entries(tenantId: string, registerId: string, cursor?: string) {
    return this.prisma.cashMovement.findMany({
      where: {
        tenant_id: tenantId,
        register_id: registerId,
        signing_state: { in: BOOKED_STATES },
      },
      orderBy: { number: 'desc' },
      ...pageAfter(cursor),
      include: ENTRY_INCLUDE,
    });
  }

  /** Registers in use that this person may work at. */
  private async mine(tenantId: string, siteId: string) {
    const [userId, access] = await Promise.all([
      this.actors.currentUserId(tenantId),
      this.actors.resolveAccess(),
    ]);
    const registers = await this.prisma.cashRegister.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        state: {
          notIn: [
            CashRegisterState.PENDING_SETUP,
            CashRegisterState.DECOMMISSIONED,
          ],
        },
      },
      orderBy: [{ createdAt: 'asc' }, { name: 'asc' }],
      include: { users: { select: { user_id: true } } },
    });
    return registers.filter(
      (register) =>
        (register.country !== LegalEntityCountry.DE || hasTse(register)) &&
        this.actors.mayWorkAtRegister(
          userId,
          register.users.map((entry) => entry.user_id),
          access,
        ),
    );
  }
}
