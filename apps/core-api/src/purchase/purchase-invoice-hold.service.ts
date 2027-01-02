import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditLogAction,
  Prisma,
  PurchaseInvoiceHoldReason,
  PurchaseInvoiceStatus,
  type PurchaseInvoiceHold,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { callerHoldsPermission } from '../permissions/customer-read-access.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { resolveCurrentUser } from '../site/site.authorization.js';
import { SiteContextService } from '../site/site-context.service.js';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import type { SetPurchaseInvoiceHoldDto } from './dto/purchase-invoice-hold.dto.js';
import {
  activeHold,
  HOLDABLE_STATUSES,
  PURCHASE_HOLD_ERROR_CODES as CODES,
} from './purchase-invoice-hold.js';
import {
  ACTIVE_REVERSALS_INCLUDE,
  openAmount,
} from './purchase-invoice-payment.helpers.js';
import {
  purchaseLegalEntityWhere,
  resolveAuthorizedPurchaseScope,
} from './purchase-legal-entity-scope.js';

const isoDay = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;

/** The note is free text and stays out of the audit trail; the bill's history shows it. */
function auditState(hold: PurchaseInvoiceHold | null) {
  if (!hold || hold.released_at) return { held: false };
  return {
    held: true,
    reason: hold.reason,
    amount: hold.amount?.toFixed(2) ?? null,
    until: isoDay(hold.hold_until),
  };
}

function checkInput(dto: SetPurchaseInvoiceHoldDto, now: Date) {
  const note = dto.note?.trim() || null;
  if (dto.reason === PurchaseInvoiceHoldReason.OTHER && !note) {
    throw new BadRequestException({
      code: CODES.NOTE_REQUIRED,
      message: 'The reason "other" needs a note.',
    });
  }
  const until = dto.until ?? null;
  if (until && until < viennaIsoDay(now)) {
    throw new BadRequestException({
      code: CODES.UNTIL_PAST,
      message: 'The end date must not be in the past.',
    });
  }
  return {
    reason: dto.reason,
    note,
    amount: dto.amount == null ? null : new Prisma.Decimal(dto.amount),
    hold_until: until ? new Date(`${until}T00:00:00.000Z`) : null,
  };
}

/** AUT-4911: sets and removes the "do not pay" mark of an incoming bill. Status, stock and bookings stay as they are. */
@Injectable()
export class PurchaseInvoiceHoldService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly permissions: PermissionResolver,
    private readonly audit: AuditService,
  ) {}

  async set(
    invoiceId: string,
    dto: SetPurchaseInvoiceHoldDto,
    now: Date = new Date(),
  ): Promise<void> {
    const data = checkInput(dto, now);
    const mayRelease = await callerHoldsPermission(
      this.tenantContext,
      this.permissions,
      'purchase.invoice.pay',
    );
    await this.write(invoiceId, now, async ({ tx, tenantId, userId, bill }) => {
      const reversed = bill.reverses_invoice_id || bill.reversals.length > 0;
      const open = openAmount(bill.total_amount, bill.payments);
      if (
        !HOLDABLE_STATUSES.includes(bill.status) ||
        reversed ||
        (bill.status === PurchaseInvoiceStatus.POSTED && !open.gt(0))
      ) {
        throw new ConflictException({
          code: CODES.NOT_HOLDABLE,
          message: 'Only a draft or an open posted bill can be held back.',
        });
      }
      if (data.amount && (data.amount.lte(0) || data.amount.gt(open))) {
        throw new BadRequestException({
          code: CODES.AMOUNT_INVALID,
          message:
            'The held amount must be positive and at most the open amount.',
        });
      }
      const before = bill.holds[0] ?? null;
      // Replacing an active mark could empty it, so it needs the same right as removing it.
      if (activeHold(bill.holds, now) && !mayRelease) {
        throw new ForbiddenException({
          code: CODES.CHANGE_NOT_ALLOWED,
          message: 'Only accounting can change or remove the mark.',
        });
      }
      await this.release(tx, tenantId, invoiceId, userId, null, now);
      const after = await tx.purchaseInvoiceHold.create({
        data: {
          ...data,
          tenant_id: tenantId,
          purchase_invoice_id: invoiceId,
          created_at: now,
          created_by_user_id: userId,
        },
      });
      return { before, after };
    });
  }

  async clear(
    invoiceId: string,
    note: string | null | undefined,
    now: Date = new Date(),
  ): Promise<void> {
    await this.write(invoiceId, now, async ({ tx, tenantId, userId, bill }) => {
      const before = bill.holds[0];
      if (!before) {
        throw new ConflictException({
          code: CODES.NOT_HELD,
          message: 'The bill is not marked.',
        });
      }
      await this.release(
        tx,
        tenantId,
        invoiceId,
        userId,
        note?.trim() || null,
        now,
      );
      return { before, after: null };
    });
  }

  private release(
    tx: Prisma.TransactionClient,
    tenantId: string,
    invoiceId: string,
    userId: string | null,
    note: string | null,
    now: Date,
  ) {
    return tx.purchaseInvoiceHold.updateMany({
      where: {
        tenant_id: tenantId,
        purchase_invoice_id: invoiceId,
        released_at: null,
      },
      data: {
        released_at: now,
        released_by_user_id: userId,
        release_note: note,
      },
    });
  }

  private async write(
    invoiceId: string,
    now: Date,
    change: (context: {
      tx: Prisma.TransactionClient;
      tenantId: string;
      userId: string | null;
      bill: BillRow;
    }) => Promise<{
      before: PurchaseInvoiceHold | null;
      after: PurchaseInvoiceHold | null;
    }>,
  ): Promise<void> {
    const tenantId = await this.tenantContext.getTenantId();
    const [user, { authorizedLegalEntityIds }] = await Promise.all([
      resolveCurrentUser(this.prisma, this.tenantContext, tenantId),
      resolveAuthorizedPurchaseScope(this.prisma, this.siteContext, tenantId),
    ]);
    const where = {
      id: invoiceId,
      tenant_id: tenantId,
      ...purchaseLegalEntityWhere(authorizedLegalEntityIds),
    };
    await this.prisma.$transaction(async (tx) => {
      // Touch-lock like a payment: both see each other's result.
      const locked = await tx.purchaseInvoice.updateMany({
        where,
        data: { updatedAt: now },
      });
      if (locked.count === 0) throw new NotFoundException('Invoice not found');
      const bill = await tx.purchaseInvoice.findFirstOrThrow({
        where,
        include: BILL_INCLUDE,
      });
      const { before, after } = await change({
        tx,
        tenantId,
        userId: user?.id ?? null,
        bill,
      });
      await this.audit.recordTenantMutation(
        {
          entityType: 'PurchaseInvoice',
          entityId: invoiceId,
          action: AuditLogAction.UPDATE,
          source: 'purchase-invoice-hold',
          before: auditState(before),
          after: auditState(after),
        },
        tx,
      );
    });
  }
}

const BILL_INCLUDE = {
  payments: {
    where: { cancelled_at: null },
    select: { amount: true, discount_amount: true },
  },
  reversals: ACTIVE_REVERSALS_INCLUDE,
  holds: { where: { released_at: null } },
} satisfies Prisma.PurchaseInvoiceInclude;

type BillRow = Prisma.PurchaseInvoiceGetPayload<{
  include: typeof BILL_INCLUDE;
}>;
