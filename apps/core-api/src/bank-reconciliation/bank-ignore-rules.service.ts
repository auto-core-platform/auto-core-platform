import { Injectable, NotFoundException } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  BankIgnoreRulesDto,
  UpdateBankIgnoreRuleDto,
} from './bank-matching.dto.js';
import { loadBankAccess } from './bank-matching.query.js';

/** AUT-2925: the IBAN rules are visible, changeable and deletable. */
@Injectable()
export class BankIgnoreRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async list(): Promise<BankIgnoreRulesDto> {
    const { tenantId, legalEntityIds } = await this.scope();
    const rules = await this.prisma.bankIgnoreRule.findMany({
      where: {
        tenant_id: tenantId,
        legal_entity_id: { in: legalEntityIds },
      },
      orderBy: [{ counterparty_name: 'asc' }, { id: 'asc' }],
    });
    return {
      items: rules.map((rule) => ({
        id: rule.id,
        counterpartyName: rule.counterparty_name,
        ibanLast4: rule.iban_last4,
        isCredit: rule.is_credit,
        reason: rule.reason,
      })),
    };
  }

  async update(id: string, dto: UpdateBankIgnoreRuleDto): Promise<void> {
    const { tenantId, legalEntityIds } = await this.scope();
    const { count } = await this.prisma.bankIgnoreRule.updateMany({
      where: {
        id,
        tenant_id: tenantId,
        legal_entity_id: { in: legalEntityIds },
      },
      data: { reason: dto.reason.trim() },
    });
    if (count !== 1) throw new NotFoundException();
  }

  async remove(id: string): Promise<void> {
    const { tenantId, legalEntityIds } = await this.scope();
    const { count } = await this.prisma.bankIgnoreRule.deleteMany({
      where: {
        id,
        tenant_id: tenantId,
        legal_entity_id: { in: legalEntityIds },
      },
    });
    if (count !== 1) throw new NotFoundException();
  }

  private async scope() {
    const tenantId = await this.tenantContext.getTenantId();
    return loadBankAccess(this.prisma, this.tenantContext, tenantId);
  }
}
