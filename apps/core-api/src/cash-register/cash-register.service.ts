import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  FiscalRegisterEnv,
  LegalEntityCountry,
  Prisma,
  RegisterReceiptType,
  RksvMode,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  hasActiveSiteMembership,
  resolveCurrentUser,
} from '../site/site.authorization.js';
import { CASH_REGISTER_ERROR_CODES } from './cash-register.errors.js';
import { toCashRegisterDto } from './cash-register.mapper.js';
import type {
  CashRegisterDto,
  CreateCashRegisterDto,
  SiteCashRegistersDto,
} from './dto/cash-register.dto.js';

/** The mode in which ACP is the cash register, per country. */
const REGISTER_MODE: Partial<Record<LegalEntityCountry, RksvMode>> = {
  [LegalEntityCountry.AT]: RksvMode.REQUIRED_ACP_RKSV,
  [LegalEntityCountry.DE]: RksvMode.REQUIRED_ACP_TSE,
};

function registerBlocker(entity: {
  country_iso: LegalEntityCountry;
  rksv_mode: RksvMode;
}): SiteCashRegistersDto['blocker'] {
  const mode = REGISTER_MODE[entity.country_iso];
  if (!mode) return 'COUNTRY';
  return entity.rksv_mode === mode ? null : 'MODE';
}

@Injectable()
export class CashRegisterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async listForSite(siteId: string): Promise<SiteCashRegistersDto> {
    const { tenantId, site } = await this.loadSite(siteId);
    const registers = await this.prisma.cashRegister.findMany({
      where: { tenant_id: tenantId, site_id: siteId },
      orderBy: [{ createdAt: 'asc' }, { name: 'asc' }],
      include: this.startReceiptInclude(tenantId),
    });
    const account = await this.prisma.fiscalProviderAccount.findFirst({
      where: { tenant_id: tenantId, legal_entity_id: site.legal_entity_id },
      select: { finanzonline_verified_at: true },
    });
    return {
      blocker: registerBlocker(site.legal_entity),
      country: site.legal_entity.country_iso,
      finanzOnlineVerifiedAt:
        account?.finanzonline_verified_at?.toISOString() ?? null,
      registers: registers.map(toCashRegisterDto),
    };
  }

  async create(
    siteId: string,
    dto: CreateCashRegisterDto,
  ): Promise<CashRegisterDto> {
    const { tenantId, site } = await this.loadSite(siteId);
    this.assertCanCreate(site);
    try {
      const register = await this.prisma.cashRegister.create({
        data: {
          tenant_id: tenantId,
          site_id: site.id,
          legal_entity_id: site.legal_entity_id,
          country: site.legal_entity.country_iso,
          name: dto.name.trim(),
          // Germany: printed on receipts, at most 70 characters, no "/" or "_".
          // Austria: the provider gives the number during setup.
          serial_number:
            site.legal_entity.country_iso === LegalEntityCountry.DE
              ? `ACP-${randomUUID().replaceAll('-', '')}`
              : null,
          // Austria takes the provider's value during setup; the live TSE gets its own switch (AUT-4492).
          env: FiscalRegisterEnv.TEST,
        },
      });
      return toCashRegisterDto(register);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: CASH_REGISTER_ERROR_CODES.NAME_TAKEN,
          message: 'This site already has a register with that name.',
        });
      }
      throw error;
    }
  }

  /** The newest start receipt carries the result of the FinanzOnline check. */
  startReceiptInclude(tenantId: string) {
    return {
      receipts: {
        where: {
          tenant_id: tenantId,
          receipt_type: RegisterReceiptType.INITIALIZATION,
        },
        orderBy: { signed_at: 'desc' },
        take: 1,
        select: { check_result: true },
      },
    } satisfies Prisma.CashRegisterInclude;
  }

  /** Refuses a site that cannot have a register, or has one of another country. */
  assertCanCreate(
    site: {
      is_active: boolean;
      legal_entity: { country_iso: LegalEntityCountry; rksv_mode: RksvMode };
    },
    country?: LegalEntityCountry,
  ): void {
    if (
      !site.is_active ||
      registerBlocker(site.legal_entity) !== null ||
      (country && site.legal_entity.country_iso !== country)
    ) {
      throw new UnprocessableEntityException({
        code: CASH_REGISTER_ERROR_CODES.NOT_AVAILABLE,
        message:
          'A register needs an active site whose fiscal mode makes ACP the cash register.',
      });
    }
  }

  /** A site of another tenant, or one the member does not work at, is not found. */
  async loadSite(siteId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const site = await this.prisma.site.findFirst({
      where: { id: siteId, tenant_id: tenantId },
      select: {
        id: true,
        is_active: true,
        legal_entity_id: true,
        legal_entity: { select: { country_iso: true, rksv_mode: true } },
      },
    });
    if (!site || !(await this.worksAt(tenantId, siteId))) {
      throw new NotFoundException('Site not found');
    }
    return { tenantId, site };
  }

  private async worksAt(tenantId: string, siteId: string): Promise<boolean> {
    const role = this.tenantContext.getAuthenticatedUser()?.role;
    if (role === 'OWNER' || role === 'ADMIN') return true;
    const user = await resolveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    return (
      !!user &&
      (await hasActiveSiteMembership(this.prisma, tenantId, user.id, siteId))
    );
  }
}
