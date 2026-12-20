import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  CreateLegalEntityBankAccountDto,
  LegalEntityBankAccountDto,
} from './dto/legal-entity-bank-account.dto.js';
import {
  ibanInUseConflict,
  LEGAL_ENTITY_BANK_ACCOUNT_ERROR_CODES,
} from './legal-entity.errors.js';
import {
  isValidIban,
  normalizeCompactIdentifier,
} from './legal-entity-seller.validation.js';
import { assertTenantAdmin } from './site.authorization.js';

type IbanReader = Pick<PrismaService, 'legalEntity' | 'legalEntityBankAccount'>;

/**
 * Rejects an IBAN that already belongs to another legal entity of the tenant,
 * as its main account or as an additional account. Called at save time so the
 * conflict shows in the settings, not first at statement import.
 */
export async function assertIbanFreeForEntity(
  db: IbanReader,
  tenantId: string,
  legalEntityId: string,
  iban: string,
): Promise<void> {
  const [mainOwner, accountOwner] = await Promise.all([
    db.legalEntity.findFirst({
      where: { tenant_id: tenantId, iban, id: { not: legalEntityId } },
      select: { id: true },
    }),
    db.legalEntityBankAccount.findFirst({
      where: {
        tenant_id: tenantId,
        iban,
        legal_entity_id: { not: legalEntityId },
      },
      select: { id: true },
    }),
  ]);
  if (mainOwner || accountOwner) throw ibanInUseConflict();
}

/** Promoting an additional account to the main account must not list it twice. */
export async function dropPromotedBankAccount(
  tx: Pick<PrismaService, 'legalEntityBankAccount'>,
  tenantId: string,
  legalEntityId: string,
  iban: string | null,
): Promise<void> {
  if (!iban) return;
  await tx.legalEntityBankAccount.deleteMany({
    where: { tenant_id: tenantId, legal_entity_id: legalEntityId, iban },
  });
}

function toDto(row: {
  id: string;
  iban: string;
  label: string | null;
}): LegalEntityBankAccountDto {
  return { id: row.id, iban: row.iban, label: row.label };
}

@Injectable()
export class LegalEntityBankAccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async list(legalEntityId: string): Promise<LegalEntityBankAccountDto[]> {
    const tenantId = await this.tenantContext.getTenantId();
    await this.requireEntity(tenantId, legalEntityId);
    const rows = await this.prisma.legalEntityBankAccount.findMany({
      where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, iban: true, label: true },
    });
    return rows.map(toDto);
  }

  async add(
    legalEntityId: string,
    dto: CreateLegalEntityBankAccountDto,
  ): Promise<LegalEntityBankAccountDto> {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    await this.requireEntity(tenantId, legalEntityId);
    const iban = normalizeCompactIdentifier(dto.iban);
    if (!iban || !isValidIban(iban)) {
      throw new BadRequestException({
        code: LEGAL_ENTITY_BANK_ACCOUNT_ERROR_CODES.IBAN_INVALID,
        field: 'iban',
        message: 'The IBAN is not valid.',
      });
    }
    await assertIbanFreeForEntity(this.prisma, tenantId, legalEntityId, iban);
    const own = await this.prisma.legalEntity.findFirst({
      where: { id: legalEntityId, tenant_id: tenantId, iban },
      select: { id: true },
    });
    if (own) throw ibanInUseConflict();
    try {
      const row = await this.prisma.legalEntityBankAccount.create({
        data: {
          tenant_id: tenantId,
          legal_entity_id: legalEntityId,
          iban,
          label: dto.label?.trim() || null,
        },
        select: { id: true, iban: true, label: true },
      });
      return toDto(row);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw ibanInUseConflict();
      }
      throw error;
    }
  }

  async remove(legalEntityId: string, accountId: string): Promise<void> {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const result = await this.prisma.legalEntityBankAccount.deleteMany({
      where: {
        id: accountId,
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
      },
    });
    if (result.count !== 1) {
      throw new NotFoundException('Bank account not found');
    }
  }

  private async requireEntity(tenantId: string, id: string): Promise<void> {
    const found = await this.prisma.legalEntity.count({
      where: { tenant_id: tenantId, id },
    });
    if (found === 0) throw new NotFoundException('Legal entity not found');
  }
}
