import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditActorType, AuditLogAction, Prisma } from '@prisma/client';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { lockFinanceSettingsAndAssertOpen } from '../fiscal-lock.helpers.js';
import type {
  CustomerAdvancesDto,
  PayBackCustomerAdvanceDto,
} from './customer-advances.dto.js';
import { loadMemberSiteIds } from './member-site-ids.js';
import { viennaToday } from './receivables-bucket.js';
import {
  MEMBER_ROLE_SELECT,
  primaryRoleOf,
} from '../../permissions/member-roles.js';

const DAY_MS = 86_400_000;

/** AUT-2925: customer money received without an invoice that is not yet offset or paid back. */
@Injectable()
export class CustomerAdvancesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async listOpen(): Promise<CustomerAdvancesDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await loadMemberSiteIds(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const [rows, settings] = await Promise.all([
      this.prisma.customerAdvance.findMany({
        where: {
          tenant_id: tenantId,
          site_id: { in: siteIds },
          reversed_at: null,
          remaining_amount: { gt: new Prisma.Decimal(0) },
        },
        orderBy: [{ received_on: 'asc' }, { id: 'asc' }],
        include: {
          customer: {
            select: { first_name: true, last_name: true, company_name: true },
          },
        },
      }),
      this.prisma.financeSettings.findFirst({
        where: { tenant_id: tenantId },
        select: { customer_advance_due_days: true },
      }),
    ]);
    const today = Date.parse(`${viennaToday()}T00:00:00.000Z`);
    const dueDays = settings?.customer_advance_due_days ?? 30;
    return {
      items: rows.map((row) => {
        const ageDays = Math.round(
          (today - row.received_on.getTime()) / DAY_MS,
        );
        return {
          id: row.id,
          customerId: row.customer_id,
          customerName:
            row.customer.company_name ||
            `${row.customer.first_name} ${row.customer.last_name}`.trim(),
          remainingAmount: row.remaining_amount.toFixed(2),
          receivedOn: row.received_on.toISOString().slice(0, 10),
          referenceText: row.reference_text,
          ageDays,
          due: ageDays > dueDays,
        };
      }),
    };
  }

  /**
   * Pays the open rest of a credit back to the customer. A reversed offset opens a rest again, which can be paid back
   * too; `paid_back_amount` adds up, date and reference are those of the latest pay-back (each one is audited).
   */
  async payBack(id: string, dto: PayBackCustomerAdvanceDto): Promise<void> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await loadMemberSiteIds(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const actor = await this.prisma.tenantMember.findFirst({
      where: {
        tenant_id: tenantId,
        user: {
          firebaseUid: this.tenantContext.getAuthenticatedUser()?.userId ?? '',
        },
      },
      select: { user_id: true, ...MEMBER_ROLE_SELECT },
    });
    const today = new Date(`${viennaToday()}T00:00:00.000Z`);
    await this.prisma.$transaction(async (tx) => {
      const advance = await tx.customerAdvance.findFirst({
        where: { id, tenant_id: tenantId, site_id: { in: siteIds } },
      });
      if (!advance) throw new NotFoundException();
      await lockFinanceSettingsAndAssertOpen(
        tx,
        tenantId,
        today,
        advance.legal_entity_id,
      );
      const { count } = await tx.customerAdvance.updateMany({
        where: {
          id,
          tenant_id: tenantId,
          reversed_at: null,
          remaining_amount: advance.remaining_amount,
          AND: { remaining_amount: { gt: new Prisma.Decimal(0) } },
        },
        data: {
          paid_back_amount: advance.remaining_amount.plus(
            advance.paid_back_amount ?? 0,
          ),
          paid_back_on: today,
          paid_back_reference: dto.reference,
          remaining_amount: new Prisma.Decimal(0),
        },
      });
      if (count !== 1) {
        throw new ConflictException('This credit has nothing left to pay back');
      }
      await tx.auditLog.create({
        data: {
          tenant_id: tenantId,
          entity_type: 'CustomerAdvance',
          entity_id: id,
          action: AuditLogAction.UPDATE,
          actor_user_id: actor?.user_id ?? null,
          actor_role: actor ? primaryRoleOf(actor) : null,
          actor_type: AuditActorType.USER,
          after: {
            event: 'customer_advance.paid_back',
            amount: advance.remaining_amount.toFixed(2),
            reference: dto.reference,
          },
        },
      });
    });
  }
}
