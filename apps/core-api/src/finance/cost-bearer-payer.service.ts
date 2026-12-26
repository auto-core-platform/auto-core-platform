import { Injectable, NotFoundException } from '@nestjs/common';
import type { CostBearer } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { assertTenantAdmin } from '../site/site.authorization.js';
import { formatCustomerName } from '../agent-proposal/agent-proposal-order-summary.js';
import { assertPartsPriceGroupWrite } from '../customer/customer-price-group.helpers.js';
import type { UpsertCostBearerPayerDto } from './dto/cost-bearer-payer.dto.js';

const PAYER_SELECT = {
  id: true,
  cost_bearer: true,
  brand_id: true,
  legal_entity_id: true,
  payer_customer_id: true,
  labor_price_group_id: true,
  parts_price_group_id: true,
  payer_customer: {
    select: {
      type: true,
      company_name: true,
      first_name: true,
      last_name: true,
    },
  },
} as const;

function toResponse(row: {
  id: string;
  cost_bearer: CostBearer;
  brand_id: number | null;
  legal_entity_id: string | null;
  payer_customer_id: string;
  labor_price_group_id: string | null;
  parts_price_group_id: string | null;
  payer_customer: Parameters<typeof formatCustomerName>[0];
}) {
  const { payer_customer, ...rest } = row;
  return { ...rest, payer_name: formatCustomerName(payer_customer) };
}

/** AUT-640: who is billed for warranty/goodwill work (per make or as default). */
@Injectable()
export class CostBearerPayerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async list() {
    const tenantId = await this.tenantContext.getTenantId();
    const rows = await this.prisma.costBearerPayer.findMany({
      where: { tenant_id: tenantId },
      orderBy: [{ cost_bearer: 'asc' }, { brand_id: 'asc' }],
      select: PAYER_SELECT,
    });
    return rows.map(toResponse);
  }

  async upsert(dto: UpsertCostBearerPayerDto) {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const brandId = dto.brand_id ?? null;
    const laborPriceGroupId = dto.labor_price_group_id ?? null;
    const legalEntityId = dto.legal_entity_id ?? null;
    await this.assertCompanyBelongsToTenant(tenantId, legalEntityId);
    await this.assertReferencesBelongToTenant(
      tenantId,
      dto.payer_customer_id,
      brandId,
      laborPriceGroupId,
    );
    await assertPartsPriceGroupWrite(
      this.prisma,
      tenantId,
      dto.parts_price_group_id,
    );
    const existing = await this.prisma.costBearerPayer.findFirst({
      where: {
        tenant_id: tenantId,
        cost_bearer: dto.cost_bearer,
        brand_id: brandId,
        legal_entity_id: legalEntityId,
      },
      select: { id: true },
    });
    const data = {
      payer_customer_id: dto.payer_customer_id,
      labor_price_group_id: laborPriceGroupId,
      parts_price_group_id: dto.parts_price_group_id,
    };
    const row = existing
      ? await this.prisma.costBearerPayer.update({
          where: { id: existing.id },
          data,
          select: PAYER_SELECT,
        })
      : await this.prisma.costBearerPayer.create({
          data: {
            tenant_id: tenantId,
            cost_bearer: dto.cost_bearer,
            brand_id: brandId,
            legal_entity_id: legalEntityId,
            ...data,
          },
          select: PAYER_SELECT,
        });
    return toResponse(row);
  }

  async remove(id: string): Promise<void> {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const { count } = await this.prisma.costBearerPayer.deleteMany({
      where: { id, tenant_id: tenantId },
    });
    if (count === 0) {
      throw new NotFoundException(`Cost bearer payer ${id} not found`);
    }
  }

  private async assertCompanyBelongsToTenant(
    tenantId: string,
    legalEntityId: string | null,
  ): Promise<void> {
    if (legalEntityId === null) return;
    const company = await this.prisma.legalEntity.findFirst({
      where: { id: legalEntityId, tenant_id: tenantId },
      select: { id: true },
    });
    if (!company) throw new NotFoundException('Company not found');
  }

  private async assertReferencesBelongToTenant(
    tenantId: string,
    payerCustomerId: string,
    brandId: number | null,
    laborPriceGroupId: string | null,
  ): Promise<void> {
    const [customer, brand, group] = await Promise.all([
      this.prisma.customer.findFirst({
        where: { id: payerCustomerId, tenant_id: tenantId },
        select: { id: true },
      }),
      brandId === null
        ? Promise.resolve(true)
        : this.prisma.brand.findFirst({
            where: { id: brandId, tenant_id: tenantId },
            select: { id: true },
          }),
      laborPriceGroupId === null
        ? Promise.resolve(true)
        : this.prisma.laborPriceGroup.findFirst({
            where: { id: laborPriceGroupId, tenant_id: tenantId },
            select: { id: true },
          }),
    ]);
    if (!customer) throw new NotFoundException('Payer customer not found');
    if (!brand) throw new NotFoundException('Brand not found');
    if (!group) throw new NotFoundException('Labor price group not found');
  }
}
