import { Inject, Injectable, Optional } from '@nestjs/common';
import { CustomerBlockLevel } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { readMarketingContactFlags } from '../customer/customer-marketing-flags.js';
import { canReadCustomerData } from '../permissions/customer-read-access.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { findSiteLegalEntityId } from './customer-consent.service.js';
import type { CustomerContactHintDto } from './dto/customer-contact-hint.dto.js';

type HintRow = { customerId: string | null; siteId: string | null };

/**
 * Customer block and contact ban for the rows of the call lists (AUT-3681). The ban covers a restricted processing
 * (legacy or per company), a privacy objection and an advertising block.
 */
@Injectable()
export class CustomerContactHintService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    @Optional()
    @Inject(PermissionResolver)
    private readonly permissionResolver?: PermissionResolver,
  ) {}

  /** Answers in the order of the rows; null for a row without a customer. */
  async loadHints(
    tenantId: string,
    rows: HintRow[],
  ): Promise<Array<CustomerContactHintDto | null>> {
    const ids = [
      ...new Set(
        rows.flatMap((row) => (row.customerId ? [row.customerId] : [])),
      ),
    ];
    if (ids.length === 0) {
      return rows.map(() => null);
    }
    const [customers, restrictions, siteCompanies, canReadReason] =
      await Promise.all([
        this.prisma.customer.findMany({
          where: { tenant_id: tenantId, id: { in: ids } },
          select: {
            id: true,
            block_level: true,
            block_reason: true,
            legacy_restricted_at: true,
            custom_fields: true,
          },
        }),
        this.prisma.customerCommunicationState.findMany({
          where: {
            tenant_id: tenantId,
            customer_id: { in: ids },
            processing_status: { not: 'ACTIVE' },
            controller_legal_entity: { is_active: true },
          },
          select: { customer_id: true, controller_legal_entity_id: true },
        }),
        this.loadSiteCompanies(
          tenantId,
          rows.map((row) => row.siteId),
        ),
        canReadCustomerData(this.tenantContext, this.permissionResolver),
      ]);
    const byId = new Map(customers.map((customer) => [customer.id, customer]));

    return rows.map(({ customerId, siteId }) => {
      const customer = byId.get(customerId ?? '');
      if (!customer) {
        return null;
      }
      const company = siteCompanies.get(siteId);
      const flags = readMarketingContactFlags(customer.custom_fields);
      return {
        block_level: customer.block_level ?? CustomerBlockLevel.NONE,
        block_reason: canReadReason ? customer.block_reason : null,
        do_not_contact:
          customer.legacy_restricted_at != null ||
          flags.privacyObjection ||
          flags.mailStop ||
          restrictions.some(
            (state) =>
              state.customer_id === customer.id &&
              (!company || state.controller_legal_entity_id === company),
          ),
      };
    });
  }

  /** Company of each site; without one every company's restriction counts. */
  private async loadSiteCompanies(
    tenantId: string,
    siteIds: Array<string | null>,
  ) {
    return new Map(
      await Promise.all(
        [...new Set(siteIds)].map(
          async (siteId) =>
            [
              siteId,
              await findSiteLegalEntityId(this.prisma, tenantId, siteId),
            ] as const,
        ),
      ),
    );
  }
}
