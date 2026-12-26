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
  RksvMode,
  type CashRegister,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { CASH_REGISTER_ERROR_CODES } from './cash-register.errors.js';
import { loadCashLimits } from './cash-register-limits.js';
import { CashRegisterSiteService } from './cash-register-site.service.js';
import type {
  CashRegisterDto,
  CreateCashRegisterDto,
  SiteCashRegistersDto,
} from './dto/cash-register.dto.js';

function toDto(register: CashRegister): CashRegisterDto {
  return {
    id: register.id,
    name: register.name,
    serialNumber: register.serial_number,
    env: register.env,
    state: register.state,
  };
}

function registerBlocker(entity: {
  country_iso: LegalEntityCountry;
  rksv_mode: RksvMode;
}): SiteCashRegistersDto['blocker'] {
  // Austrian registers are set up with their provider in AUT-4498.
  if (entity.country_iso !== LegalEntityCountry.DE) return 'COUNTRY';
  return entity.rksv_mode === RksvMode.REQUIRED_ACP_TSE ? null : 'MODE';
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
    });
    return {
      blocker: registerBlocker(site.legal_entity),
      registers: registers.map(toDto),
      limits: await loadCashLimits(this.prisma, tenantId, site.legal_entity_id),
    };
  }

  async create(
    siteId: string,
    dto: CreateCashRegisterDto,
  ): Promise<CashRegisterDto> {
    const { tenantId, site } = await this.sites.loadSite(siteId);
    if (!site.is_active || registerBlocker(site.legal_entity) !== null) {
      throw new UnprocessableEntityException({
        code: CASH_REGISTER_ERROR_CODES.NOT_AVAILABLE,
        message:
          'A register needs an active German site whose fiscal mode is ACP with TSE.',
      });
    }
    try {
      const register = await this.prisma.cashRegister.create({
        data: {
          tenant_id: tenantId,
          site_id: site.id,
          legal_entity_id: site.legal_entity_id,
          country: site.legal_entity.country_iso,
          name: dto.name.trim(),
          // Printed on receipts; at most 70 characters, no "/" or "_".
          serial_number: `ACP-${randomUUID().replaceAll('-', '')}`,
          // The live TSE gets its own switch (AUT-4492).
          env: FiscalRegisterEnv.TEST,
        },
      });
      return toDto(register);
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
}
