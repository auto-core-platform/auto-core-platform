import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { assertCustomerNotErased } from '../../customer/customer-erased.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { lockSingleTenantTableRow } from '../../purchase/purchase-lock.helpers.js';
import { addDays, viennaToday } from './receivables-bucket.js';
import {
  receivableContactSelect,
  toReceivableContactView,
} from './receivables-contacts.js';
import type {
  ReceivableContactDto,
  RecordReceivableContactDto,
} from './receivable-contact.dto.js';

const MAX_FOLLOW_UP_DAYS = 366;

/** AUT-4207: records a collection call about the open items of a customer. */
@Injectable()
export class ReceivableContactService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async record(
    customerId: string,
    dto: RecordReceivableContactDto,
    now: Date = new Date(),
  ): Promise<ReceivableContactDto> {
    const today = viennaToday(now);
    const day = dto.followUpOn ?? null;
    if (day && (day < today || day > addDays(today, MAX_FOLLOW_UP_DAYS))) {
      throw new BadRequestException({
        code: 'RECEIVABLE_CONTACT_FOLLOW_UP_INVALID',
        message:
          'The resubmission day must be from today up to one year ahead.',
      });
    }
    const tenantId = await this.tenantContext.getTenantId();
    const firebaseUid = this.tenantContext.getAuthenticatedUser()?.userId ?? '';
    const member = await this.prisma.tenantMember.findFirst({
      where: { tenant_id: tenantId, user: { firebaseUid } },
      select: { id: true },
    });
    const row = await this.prisma.$transaction(async (tx) => {
      // The row lock orders this write against an erasure, which removes the contacts (Art. 17).
      await lockSingleTenantTableRow(tx, 'customers', tenantId, customerId);
      // The walk-in customer is not listed per customer (AUT-3368), so it is never called.
      const customer = await tx.customer.findFirst({
        where: { tenant_id: tenantId, id: customerId, is_walk_in: false },
        select: { id: true },
      });
      if (!customer) {
        throw new NotFoundException({
          code: 'RECEIVABLE_CONTACT_CUSTOMER_NOT_FOUND',
          message: 'Customer not found.',
        });
      }
      await assertCustomerNotErased(tx, tenantId, customerId);
      return tx.customerCollectionContact.create({
        data: {
          tenant_id: tenantId,
          customer_id: customerId,
          outcome: dto.outcome,
          note: dto.note || null,
          follow_up_on: day ? new Date(`${day}T00:00:00.000Z`) : null,
          actor_member_id: member?.id ?? null,
        },
        select: receivableContactSelect(tenantId),
      });
    });
    return toReceivableContactView(row);
  }
}
