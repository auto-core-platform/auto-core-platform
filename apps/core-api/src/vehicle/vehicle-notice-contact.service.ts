import { Inject, Injectable } from '@nestjs/common';
import { VehicleNoticeType } from '@prisma/client';
import { formatCustomerName } from '../agent-proposal/agent-proposal-order-summary.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { CustomerConsentService } from '../customer-consent/customer-consent.service.js';
import {
  isPhoneCallAllowed,
  type PhoneContactState,
} from '../customer-consent/phone-call-permission.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { OpenVehicleNoticeCustomerDto } from './dto/vehicle-notice.dto.js';

type ContactRow = {
  type: VehicleNoticeType;
  vehicle: { customer_id: string | null };
};

/**
 * A safety recall is no advertising, so no marketing consent or block forbids
 * the call. A campaign is a reminder and needs a grant.
 */
function isNoticeCallAllowed(
  type: VehicleNoticeType,
  state: PhoneContactState,
): boolean {
  return (
    type === VehicleNoticeType.RECALL || isPhoneCallAllowed(state, 'REMINDER')
  );
}

/** Adds the customer (name, phone, e-mail, call permission) to the rows of the open actions list. */
@Injectable()
export class VehicleNoticeContactService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(CustomerConsentService)
    private readonly consent: CustomerConsentService,
  ) {}

  async withContact<TRow extends ContactRow>(
    rows: TRow[],
    siteId: string | null,
  ): Promise<Array<TRow & { customer: OpenVehicleNoticeCustomerDto | null }>> {
    const ids = [
      ...new Set(
        rows.flatMap((row) =>
          row.vehicle.customer_id ? [row.vehicle.customer_id] : [],
        ),
      ),
    ];
    if (ids.length === 0) {
      return rows.map((row) => ({ ...row, customer: null }));
    }
    const tenantId = await this.tenantContext.getTenantId();
    const [customers, states] = await Promise.all([
      this.prisma.customer.findMany({
        where: { tenant_id: tenantId, id: { in: ids } },
        select: {
          id: true,
          type: true,
          company_name: true,
          first_name: true,
          last_name: true,
          phone: true,
          email: true,
        },
      }),
      this.consent.loadPhoneContactStateByCustomerIds(tenantId, ids, siteId),
    ]);
    const byId = new Map(customers.map((customer) => [customer.id, customer]));
    return rows.map((row) => {
      const customer = byId.get(row.vehicle.customer_id ?? '');
      if (!customer) return { ...row, customer: null };
      return {
        ...row,
        customer: {
          id: customer.id,
          name: formatCustomerName(customer) ?? '',
          phone: customer.phone?.trim() || null,
          email: customer.email?.trim() || null,
          phone_consent_allowed: isNoticeCallAllowed(
            row.type,
            states.get(customer.id) ?? 'UNKNOWN',
          ),
        },
      };
    });
  }
}
