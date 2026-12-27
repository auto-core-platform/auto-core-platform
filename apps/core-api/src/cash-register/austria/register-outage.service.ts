import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CashRegisterState,
  LegalEntityCountry,
  RegisterOutageKind,
  type CashRegister,
  type RegisterOutage,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CashRegisterSiteService } from '../cash-register-site.service.js';
import type {
  RegisterOutageReportDto,
  RegisterOutageReportResultDto,
} from '../dto/cash-register.dto.js';
import {
  AUSTRIAN_SETUP_ERROR_CODES,
  conflictStep,
  toSetupHttpError,
} from './austrian-setup.errors.js';
import {
  AtProviderError,
  AUSTRIAN_SETUP_PROVIDER,
  type AustrianSetupProvider,
} from './austrian-setup.types.js';
import { FiscalProviderAccountService } from './fiscal-provider-account.service.js';

function nothingToReport() {
  return conflictStep(
    AUSTRIAN_SETUP_ERROR_CODES.STATE_CONFLICT,
    'There is no outage to report for this register.',
  );
}

/**
 * AUT-4499: the report of a provider outage to FinanzOnline, due before 48 hours. Through the
 * provider while its API answers; otherwise the dealership reports by hand and records the time.
 */
@Injectable()
export class RegisterOutageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sites: CashRegisterSiteService,
    private readonly accounts: FiscalProviderAccountService,
    @Inject(AUSTRIAN_SETUP_PROVIDER)
    private readonly provider: AustrianSetupProvider,
  ) {}

  async report(
    siteId: string,
    registerId: string,
    dto: RegisterOutageReportDto,
  ): Promise<RegisterOutageReportResultDto> {
    const register = await this.austrianRegister(siteId, registerId);
    const { tenant_id: tenantId } = register;
    const outage = await this.prisma.registerOutage.findFirst({
      where: {
        tenant_id: tenantId,
        register_id: register.id,
        kind: RegisterOutageKind.PROVIDER,
        OR: [
          { ended_at: null },
          { reported_manually: true, end_reported_at: null },
        ],
      },
      orderBy: { started_at: 'desc' },
    });
    if (!outage) throw nothingToReport();
    if (dto.reportedAt) {
      await this.recordByHand(outage, new Date(dto.reportedAt));
      return { reported: true };
    }
    if (outage.ended_at || outage.reported_at) throw nothingToReport();
    return { reported: await this.reportThroughProvider(register, outage) };
  }

  private async austrianRegister(siteId: string, id: string) {
    const { tenantId: tenant_id } = await this.sites.loadSite(siteId);
    const where = {
      id,
      tenant_id,
      site_id: siteId,
      country: LegalEntityCountry.AT,
    };
    const register = await this.prisma.cashRegister.findFirst({ where });
    if (!register) throw new NotFoundException('Cash register not found');
    return register;
  }

  /** The start of the outage, or its end once the start was reported by hand. */
  private async recordByHand(outage: RegisterOutage, at: Date) {
    const earliest = outage.reported_at ? outage.ended_at : outage.started_at;
    if (!earliest) throw nothingToReport();
    if (at < earliest || at > new Date()) {
      throw new BadRequestException('The time of the report is not possible.');
    }
    await this.prisma.registerOutage.updateMany({
      where: { id: outage.id, tenant_id: outage.tenant_id },
      data: outage.reported_at
        ? { end_reported_at: at }
        : { reported_at: at, reported_manually: true },
    });
  }

  /** `false` when the provider does not answer. */
  private async reportThroughProvider(
    register: CashRegister,
    outage: RegisterOutage,
  ): Promise<boolean> {
    const { credentials } = await this.accounts.requireVerified(
      register.tenant_id,
      register.legal_entity_id,
    );
    try {
      await this.provider.setRegisterState(
        credentials,
        register.provider_register_id!,
        'OUTAGE',
      );
    } catch (error) {
      if (error instanceof AtProviderError && error.kind === 'unavailable') {
        return false;
      }
      throw toSetupHttpError(error);
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.cashRegister.updateMany({
        where: {
          id: register.id,
          tenant_id: register.tenant_id,
          state: CashRegisterState.ACTIVE,
        },
        data: { state: CashRegisterState.OUTAGE },
      });
      await tx.registerOutage.updateMany({
        where: { id: outage.id, tenant_id: register.tenant_id },
        data: { reported_at: new Date(), reported_manually: false },
      });
    });
    return true;
  }
}
