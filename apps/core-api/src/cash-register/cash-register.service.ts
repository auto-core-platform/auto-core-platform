import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  FiscalRegisterEnv,
  LegalEntityCountry,
  Prisma,
  RegisterOutageKind,
  RegisterReceiptType,
  RksvMode,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { CASH_REGISTER_ERROR_CODES } from './cash-register.errors.js';
import { toCashRegisterDto } from './cash-register.mapper.js';
import { loadCashLimits } from './cash-register-limits.js';
import { CashRegisterSiteService } from './cash-register-site.service.js';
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
    private readonly sites: CashRegisterSiteService,
  ) {}

  async listForSite(siteId: string): Promise<SiteCashRegistersDto> {
    const { tenantId, site } = await this.sites.loadSite(siteId);
    const registers = await this.prisma.cashRegister.findMany({
      where: { tenant_id: tenantId, site_id: siteId },
      orderBy: [{ createdAt: 'asc' }, { name: 'asc' }],
      include: this.receiptInclude(tenantId),
    });
    const account = await this.prisma.fiscalProviderAccount.findFirst({
      where: { tenant_id: tenantId, legal_entity_id: site.legal_entity_id },
      select: { finanzonline_verified_at: true },
    });
    const units = await this.prisma.germanTseUnit.findMany({
      where: { tenant_id: tenantId, site_id: siteId },
      select: { provider_tss_id: true, serial_number: true },
    });
    return {
      blocker: registerBlocker(site.legal_entity),
      country: site.legal_entity.country_iso,
      finanzOnlineVerifiedAt:
        account?.finanzonline_verified_at?.toISOString() ?? null,
      registers: registers.map((register) =>
        toCashRegisterDto(
          register,
          units.find(
            (unit) => unit.provider_tss_id === register.provider_unit_id,
          ),
        ),
      ),
      limits: {
        ...(await loadCashLimits(this.prisma, tenantId, site.legal_entity_id)),
        privateOwner: site.legal_entity.private_owner,
      },
    };
  }

  async create(
    siteId: string,
    dto: CreateCashRegisterDto,
  ): Promise<CashRegisterDto> {
    const { tenantId, site } = await this.sites.loadSite(siteId);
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

  /**
   * The receipts that decide the state of a register: its start and its period closes. With them the
   * provider outage that still needs attention (AUT-4499).
   */
  receiptInclude(tenantId: string) {
    return {
      receipts: {
        where: {
          tenant_id: tenantId,
          receipt_type: {
            in: [
              RegisterReceiptType.INITIALIZATION,
              RegisterReceiptType.MONTHLY_CLOSE,
              RegisterReceiptType.YEARLY_CLOSE,
            ],
          },
        },
        orderBy: { signed_at: 'desc' },
        select: { receipt_type: true, signed_at: true, check_result: true },
      },
      outages: {
        where: {
          tenant_id: tenantId,
          kind: RegisterOutageKind.PROVIDER,
          OR: [
            { ended_at: null },
            { reported_manually: true, end_reported_at: null },
          ],
        },
        orderBy: { started_at: 'desc' },
        take: 1,
        select: {
          started_at: true,
          ended_at: true,
          reported_at: true,
          reported_manually: true,
        },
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
}
