import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type CashApproval } from '@prisma/client';
import { resolveCountryPack } from '../common/country-pack/country-pack.registry.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CashActorService } from './cash-actor.service.js';
import { loadCashLimits } from './cash-register-limits.js';
import { CASH_REGISTER_ERROR_CODES } from './cash-register.errors.js';
import type {
  CashApprovalDto,
  CashApprovalPageDto,
  CashClearanceDto,
} from './dto/cash-access.dto.js';

const APPROVAL_PAGE_SIZE = 50;
const ALLOWED: CashClearanceDto = { approvalId: null };

function toDto(approval: CashApproval): CashApprovalDto {
  return {
    id: approval.id,
    action: approval.action,
    amount: approval.amount.toNumber(),
    requestedByName: approval.requested_by_name,
    confirmedByName: approval.confirmed_by_name,
    confirmedAt: approval.confirmed_at?.toISOString() ?? null,
  };
}

/** The calendar day of an instant where the register stands. */
function businessDay(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

/**
 * AUT-4575: who may do what at a register. The route's permission answers the role; this service adds the
 * register's user list, the limits and the second person. The money actions themselves (AUT-4489 to
 * AUT-4491) call it before they book.
 */
@Injectable()
export class CashAuthorizationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly actors: CashActorService,
  ) {}

  /** For actions that only need the role and the register's user list. */
  async clear(siteId: string, registerId: string): Promise<CashClearanceDto> {
    await this.actors.atRegister(siteId, registerId);
    return ALLOWED;
  }

  /** Small expense or other money in. */
  async clearExpense(
    siteId: string,
    registerId: string,
    amount: number,
  ): Promise<CashClearanceDto> {
    const actor = await this.actors.atRegister(siteId, registerId);
    if (actor.unlimited) return ALLOWED;
    const limits = await this.limitsOf(actor);
    if (new Prisma.Decimal(amount).lte(limits.smallExpense)) return ALLOWED;
    return this.request(actor, 'EXPENSE', new Prisma.Decimal(amount));
  }

  async clearClosing(
    siteId: string,
    registerId: string,
    difference: number,
  ): Promise<CashClearanceDto> {
    const actor = await this.actors.atRegister(siteId, registerId);
    const signed = new Prisma.Decimal(difference);
    if (actor.unlimited) return ALLOWED;
    const limits = await this.limitsOf(actor);
    if (signed.abs().lte(limits.countDifference)) return ALLOWED;
    return this.request(actor, 'CLOSING', signed);
  }

  /** Without the override only the own payment, on the same day, before the closing. */
  async clearCorrection(
    siteId: string,
    registerId: string,
    movementId: string,
  ): Promise<CashClearanceDto> {
    const actor = await this.actors.atRegister(siteId, registerId);
    const movement = await this.prisma.cashMovement.findFirst({
      where: {
        id: movementId,
        tenant_id: actor.tenantId,
        register_id: registerId,
      },
      select: { user_id: true, started_at: true, closing_id: true },
    });
    if (!movement) {
      throw new NotFoundException('Cash movement not found');
    }
    const { timeZone } = resolveCountryPack(actor.register.country);
    const ownToday =
      movement.user_id === actor.userId &&
      movement.closing_id === null &&
      businessDay(movement.started_at, timeZone) ===
        businessDay(new Date(), timeZone);
    if (!actor.unlimited && !ownToday) {
      throw new ForbiddenException({
        code: CASH_REGISTER_ERROR_CODES.CORRECTION_NOT_ALLOWED,
        message: 'Only the own payment of today can be corrected.',
      });
    }
    return ALLOWED;
  }

  /**
   * Requests that still wait, for the second person in their own session. Newest first: requests nobody
   * confirms stay open, and must not hide the ones asked now.
   */
  async listPending(
    siteId: string,
    registerId: string,
    cursor?: string,
  ): Promise<CashApprovalPageDto> {
    const actor = await this.actors.atRegister(siteId, registerId);
    const where = { tenant_id: actor.tenantId, register_id: registerId };
    const rows = await this.prisma.cashApproval.findMany({
      where: {
        ...where,
        confirmed_at: null,
        ...(cursor ? await this.olderThan(where, cursor) : {}),
      },
      orderBy: [{ requested_at: 'desc' }, { id: 'desc' }],
      take: APPROVAL_PAGE_SIZE + 1,
    });
    const page = rows.slice(0, APPROVAL_PAGE_SIZE);
    return {
      data: page.map(toDto),
      nextCursor:
        rows.length > APPROVAL_PAGE_SIZE ? page[page.length - 1].id : null,
    };
  }

  /** The keyset after the cursor row, which may have been confirmed meanwhile. */
  private async olderThan(
    where: { tenant_id: string; register_id: string },
    cursor: string,
  ): Promise<Prisma.CashApprovalWhereInput> {
    const last = await this.prisma.cashApproval.findFirst({
      where: { ...where, id: cursor },
      select: { id: true, requested_at: true },
    });
    if (!last) {
      throw new NotFoundException('Approval not found');
    }
    return {
      OR: [
        { requested_at: { lt: last.requested_at } },
        { requested_at: last.requested_at, id: { lt: last.id } },
      ],
    };
  }

  async confirm(
    siteId: string,
    registerId: string,
    approvalId: string,
  ): Promise<CashApprovalDto> {
    const actor = await this.actors.atRegister(siteId, registerId);
    const where = {
      id: approvalId,
      tenant_id: actor.tenantId,
      register_id: registerId,
    };
    const approval = await this.prisma.cashApproval.findFirst({ where });
    if (!approval) {
      throw new NotFoundException('Approval not found');
    }
    if (approval.requested_by_user_id === actor.userId) {
      throw new ForbiddenException({
        code: CASH_REGISTER_ERROR_CODES.APPROVAL_SAME_PERSON,
        message: 'Another person has to confirm your own action.',
      });
    }
    const { count } = await this.prisma.cashApproval.updateMany({
      where: { ...where, confirmed_at: null },
      data: {
        confirmed_by_user_id: actor.userId,
        confirmed_by_name: await this.actors.nameOf(
          actor.tenantId,
          actor.userId,
        ),
        confirmed_at: new Date(),
      },
    });
    if (count === 0) {
      throw new ConflictException({
        code: CASH_REGISTER_ERROR_CODES.APPROVAL_ALREADY_CONFIRMED,
        message: 'This has already been confirmed.',
      });
    }
    return toDto(await this.prisma.cashApproval.findFirstOrThrow({ where }));
  }

  private limitsOf(actor: {
    tenantId: string;
    site: { legal_entity_id: string };
  }) {
    return loadCashLimits(
      this.prisma,
      actor.tenantId,
      actor.site.legal_entity_id,
    );
  }

  private async request(
    actor: { tenantId: string; userId: string; register: { id: string } },
    action: CashApproval['action'],
    amount: Prisma.Decimal,
  ): Promise<CashClearanceDto> {
    const approval = await this.prisma.cashApproval.create({
      data: {
        tenant_id: actor.tenantId,
        register_id: actor.register.id,
        action,
        amount,
        requested_by_user_id: actor.userId,
        requested_by_name: await this.actors.nameOf(
          actor.tenantId,
          actor.userId,
        ),
      },
    });
    return { approvalId: approval.id };
  }
}
